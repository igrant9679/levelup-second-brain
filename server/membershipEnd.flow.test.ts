/**
 * Build -357: what happens after a website membership ends, on a REAL MySQL.
 *
 *   the end date: cancelled / expired set it, past_due / paused never do, a renewal clears it,
 *     a repeated status doesn't move it, an ended row with no date is never due and gets today
 *   the operator's list: read-only for 30 days, then due; workspace 1 never listed; operator only
 *   the owner's emails: at the end and 7 days before, once each, retried when mail fails,
 *     none for a pause, a renewal or a closed workspace
 *   the operator's delete: only a due workspace, by its exact name; files, data, keys and help chats
 *     go, other workspaces don't; a file that can't go puts it back; a renewal and a delete never
 *     overlap; the owner is emailed; a member who comes back starts empty
 *   the timer's delete of a closed workspace (-359): its owner is emailed once when the membership had
 *     ended, and only after the delete; a file that can't go stops that one until the next run
 *   a renewal reopens a closed workspace (-360): only coming back from ended, only one its owner closed (or
 *     nobody knows who), as it was left; never at the same time as a delete, nor after one has begun
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import path from "path";
import crypto from "crypto";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 600_000 });
process.env.JWT_SECRET = process.env.JWT_SECRET || "membership-end-secret-0123456789abcdef";
process.env.SECRETS_KEY = process.env.SECRETS_KEY || "membership-end-secrets-key-0123456789";
process.env.OWNER_OPEN_ID = "email:op@platform.test";
process.env.APP_ORIGIN = "http://localhost:4310";
const CI_URL = process.env.DATABASE_URL || "";
const DB_NAME = "levelup_memend_" + crypto.randomBytes(4).toString("hex");
const DAY = 86400e3;

const mail: Array<{ to: string; subject: string; html: string; workspaceId: any; kind: any }> = [];
let mailWorks: boolean | "throws" = true;
vi.mock("./_core/sendEmail", () => ({ sendEmail: async (p: any) => { if (mailWorks === "throws") throw new Error("mail server is down"); if (!mailWorks) return false; mail.push(p); return true; } }));
// LevelUp's own storage, as a list: what a purge asked it to delete, and what it refuses to
const storageGone: string[] = [];
let storageRefuses: string | null = null;
let storageWaits: Promise<void> | null = null;
vi.mock("./storage", async (orig) => ({ ...(await orig<any>()), storageDeletePlatform: async (_b: string, ref: string) => { if (storageWaits) await storageWaits; if (ref === storageRefuses) return false; storageGone.push(ref); return true; } }));

let conn: mysql.Connection;
let memServer: any = null;
let M: any, E: any, W: any, appRouter: any, createContext: any, sdk: any;
const q = async (s: string, p: any[] = []) => (await conn.query(s, p))[0] as any[];
const fresh = () => { M._resetProvisionForTests(); W._resetWorkspaceCachesForTest(); };
const row = async (ws: number) => (await q("SELECT * FROM website_memberships WHERE workspaceId = ?", [ws]))[0];
/** Move an ended membership's end `days` into the past. */
const endedAgo = async (ws: number, days: number) => { await conn.query("UPDATE website_memberships SET endedAt = ? WHERE workspaceId = ?", [new Date(Date.now() - days * DAY), ws]); fresh(); };
const set = async (ext: string, status: string) => { const r = await M.updateMembership("meyousocial", ext, { status }); fresh(); return r.after; };
let n = 0;
async function member(status = "active") {
  const ext = `mys-u${++n}`, email = `m${n}@example.com`;
  const r = await M.provision({ source: "meyousocial", externalId: ext, email, name: `Member ${n}`, plan: "member", status, seats: 3, workspaceName: `Space ${n}` });
  fresh();
  return { ext, email, ws: r.workspace.id as number, name: `Space ${n}`, ownerId: r.ownerMemberId as number };
}
async function as(openId: string) {
  const { COOKIE_NAME } = await import("@shared/const");
  const headers: Record<string, any> = { host: "localhost:4310", cookie: `${COOKIE_NAME}=${await sdk.createSessionToken(openId, { name: "t" })}` };
  const req: any = { headers, protocol: "http", secure: false, hostname: "localhost", query: {}, socket: { remoteAddress: "127.0.0.9" }, ip: "127.0.0.9", get: (h: string) => headers[String(h).toLowerCase()] };
  const res: any = { cookie: () => {}, clearCookie: () => {}, setHeader: () => {}, getHeader: () => undefined };
  return appRouter.createCaller(await createContext({ req, res }));
}

describe("after a website membership ends (real MySQL)", () => {
  beforeAll(async () => {
    let url = "";
    if (CI_URL) {
      const u = new URL(CI_URL); u.pathname = "/";
      const admin = await mysql.createConnection({ uri: u.toString() });
      await admin.query("CREATE DATABASE `" + DB_NAME + "`"); await admin.end();
      u.pathname = "/" + DB_NAME; url = u.toString();
    } else {
      const { createDB } = await import("mysql-memory-server");
      memServer = await createDB({ version: "8.0.x", dbName: DB_NAME, logLevel: "ERROR" } as any);
      url = `mysql://${memServer.username}@127.0.0.1:${memServer.port}/${memServer.dbName}`;
    }
    const mconn = await mysql.createConnection({ uri: url, multipleStatements: true });
    await migrate(drizzle(mconn), { migrationsFolder: path.join(__dirname, "../drizzle") });
    await mconn.end();
    process.env.DATABASE_URL = url;
    conn = await mysql.createConnection({ uri: url, timezone: "Z" }); // the app stores UTC
    ({ appRouter } = await import("./routers"));
    ({ createContext } = await import("./_core/context"));
    ({ sdk } = await import("./_core/sdk"));
    M = await import("./_core/websiteMembership");
    E = await import("./_core/membershipEnd");
    W = await import("./_core/workspace");
    await conn.query("INSERT INTO users (openId, name, email, loginMethod, role, passwordHash, workspaceId) VALUES (?, 'Olive Operator', 'op@platform.test', 'email', 'admin', 'x', 1)", [process.env.OWNER_OPEN_ID]);
    await W.ensureWorkspaceBootstrap();
  }, 600_000);

  afterAll(async () => {
    try { await conn?.end(); } catch { /* */ }
    try { if (memServer) await memServer.stop(); } catch { /* */ }
    if (CI_URL) {
      try { const u = new URL(CI_URL); u.pathname = "/"; const admin = await mysql.createConnection({ uri: u.toString() }); await admin.query("DROP DATABASE IF EXISTS `" + DB_NAME + "`"); await admin.end(); } catch { /* */ }
    }
  });
  beforeEach(async () => { mail.length = 0; mailWorks = true; storageGone.length = 0; storageRefuses = null; storageWaits = null; await conn.query("UPDATE website_memberships SET status = 'active', endedAt = NULL"); fresh(); });

  it("cancelled and expired set the end date; past_due and paused never do; a renewal clears it", async () => {
    const a = await member();
    expect((await row(a.ws)).endedAt).toBeNull();
    for (const s of ["past_due", "paused"]) { expect((await set(a.ext, s)).endedAt).toBeNull(); expect(M.readOnlyFrom(await M.membershipOfWorkspace(a.ws))).toBeNull(); }
    for (const s of ["cancelled", "expired"]) {
      const m = await set(a.ext, s);
      expect(Math.abs(m.endedAt.getTime() - Date.now())).toBeLessThan(5_000);
      expect(M.readOnlyFrom(m).until.getTime() - m.endedAt.getTime()).toBe(30 * DAY);
      expect((await set(a.ext, "active")).endedAt).toBeNull();
    }
    // a pause after an ending is not an ending either
    await set(a.ext, "expired");
    expect((await set(a.ext, "past_due")).endedAt).toBeNull();
    // a membership that arrives already ended has its date from the start
    const b = await member("expired");
    expect((await row(b.ws)).endedAt).not.toBeNull();
  });

  it("the date stays put: a repeated status or a plan change doesn't move it; cancelled then expired counts from the expiry", async () => {
    const a = await member();
    await set(a.ext, "expired"); await endedAgo(a.ws, 12);
    const was = (await row(a.ws)).endedAt.getTime();
    await set(a.ext, "expired");
    expect((await row(a.ws)).endedAt.getTime()).toBe(was);
    await set(a.ext, "cancelled");
    expect((await row(a.ws)).endedAt.getTime()).toBe(was);
    await M.updateMembership("meyousocial", a.ext, { plan: "steward", seats: 1 });
    expect((await row(a.ws)).endedAt.getTime()).toBe(was);
    await set(a.ext, "expired");
    expect(Date.now() - (await row(a.ws)).endedAt.getTime()).toBeLessThan(5_000);
  });

  it("memberships that ended before the date existed: never due without one, and the first pass gives them today", async () => {
    const a = await member(), b = await member();
    await conn.query("UPDATE website_memberships SET status = 'expired', endedAt = NULL, createdAt = '2026-01-01', updatedAt = '2026-02-01' WHERE workspaceId = ?", [a.ws]);
    await conn.query("UPDATE website_memberships SET status = 'past_due', endedAt = NULL WHERE workspaceId = ?", [b.ws]);
    fresh();
    let list = await E.endedMemberships();
    expect(list.due).toEqual([]);
    expect(list.readOnly.find((x: any) => x.workspaceId === a.ws)).toMatchObject({ endedAt: null, until: null });
    await E.sweepMembershipNotices();
    expect(Date.now() - (await row(a.ws)).endedAt.getTime()).toBeLessThan(5_000);
    expect((await row(b.ws)).endedAt).toBeNull();
    fresh(); list = await E.endedMemberships();
    expect(list.due).toEqual([]);
    expect(mail.map((m) => m.to)).toEqual([a.email]);
  });

  it("the operator's list: read-only for 30 days, then due; not a paused or renewed one; never workspace 1; nobody else sees it", async () => {
    const a = await member(), b = await member(), c = await member(), d = await member();
    await set(a.ext, "expired"); await endedAgo(a.ws, 29.9);
    await set(b.ext, "cancelled"); await endedAgo(b.ws, 30.1);
    await set(c.ext, "past_due"); await conn.query("UPDATE website_memberships SET updatedAt = '2026-01-01' WHERE workspaceId = ?", [c.ws]);
    await set(d.ext, "expired"); await endedAgo(d.ws, 90); await set(d.ext, "active");
    await conn.query("INSERT INTO website_memberships (externalId, workspaceId, loginId, plan, status, email, endedAt) VALUES ('odd', 1, 1, 'member', 'expired', 'op@platform.test', '2026-01-01')");
    fresh();
    const op = await as(process.env.OWNER_OPEN_ID!);
    const list = await op.workspace.opEnded();
    expect(list.readOnly.map((x: any) => x.workspaceId)).toEqual([a.ws]);
    expect(list.due.map((x: any) => x.workspaceId)).toEqual([b.ws]);
    expect(list.due[0]).toMatchObject({ name: b.name, status: "cancelled", planName: "Member", closed: false, owner: { email: b.email }, siteEmail: null });
    await conn.query("DELETE FROM website_memberships WHERE externalId = 'odd'"); fresh();
    const owner = await as((await q("SELECT openId FROM users WHERE id = ?", [a.ownerId]))[0].openId);
    await expect(owner.workspace.opEnded()).rejects.toMatchObject({ code: "FORBIDDEN" });
    // listing deletes nothing, and past the 30 days the owner can still read and export until a person acts
    const late = await as((await q("SELECT openId FROM users WHERE id = ?", [b.ownerId]))[0].openId);
    await late.appData.load();
    await expect(late.workspace.export()).resolves.toBeTruthy();
    const { purgeDeletedWorkspaces } = await import("./_core/workspaceAdmin");
    expect(await purgeDeletedWorkspaces()).toBe(0);
    expect((await q("SELECT id FROM workspaces WHERE id = ?", [b.ws])).length).toBe(1);
  });

  it("the owner is emailed when it ends and 7 days before it is listed, once each, with the right date", async () => {
    const a = await member();
    await E.sweepMembershipNotices(); expect(mail).toEqual([]);
    await set(a.ext, "past_due"); await E.sweepMembershipNotices(); expect(mail).toEqual([]);
    await set(a.ext, "expired");
    const until = E.longDay(new Date((await row(a.ws)).endedAt.getTime() + 30 * DAY));
    await E.sweepMembershipNotices(); await E.sweepMembershipNotices();
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ to: a.email, workspaceId: a.ws, kind: "account", subject: `${a.name} is read-only until ${until}` });
    const at = (days: number) => new Date(Date.now() + days * DAY);
    await E.sweepMembershipNotices(at(22)); expect(mail).toHaveLength(1);
    await E.sweepMembershipNotices(at(23.1)); await E.sweepMembershipNotices(at(24));
    expect(mail).toHaveLength(2);
    expect(mail[1].subject).toBe(`${a.name} will be listed for deletion on ${until}`);
    await E.sweepMembershipNotices(at(31)); expect(mail).toHaveLength(2);
  });

  it("mail that didn't go is tried again; a renewal stops the emails; a closed workspace gets none; names are escaped", async () => {
    const a = await member(), b = await member();
    await set(a.ext, "expired");
    mailWorks = false; expect(await E.sweepMembershipNotices()).toBe(0);
    mailWorks = true; expect(await E.sweepMembershipNotices()).toBe(1);
    await set(a.ext, "active"); mail.length = 0;
    await E.sweepMembershipNotices(new Date(Date.now() + 25 * DAY)); expect(mail).toEqual([]);
    await set(b.ext, "expired");
    await conn.query("UPDATE workspaces SET status = 'deleted', deletedAt = NOW() WHERE id = ?", [b.ws]); fresh();
    await E.sweepMembershipNotices(); expect(mail).toEqual([]);
    expect(E.endedMail({ workspace: "<b>x", until: new Date(), site: { url: "https://x.test", name: "x.test" } }).html).not.toContain("<b>x</b>");
  });

  it("the owner's screens get the last day; the website reads both dates", async () => {
    const a = await member();
    await set(a.ext, "expired");
    const m = await M.membershipOfWorkspace(a.ws);
    expect(await M.websiteBillingView(a.ws, true)).toMatchObject({ ended: true, readOnly: true, readOnlyUntil: M.readOnlyFrom(m).until.toISOString() });
    expect(M.membershipDto(m)).toMatchObject({ endedAt: m.endedAt.getTime(), readOnlyUntil: m.endedAt.getTime() + 30 * DAY });
    const p = await set(a.ext, "paused");
    expect(await M.websiteBillingView(a.ws, true)).toMatchObject({ ended: false, readOnly: true, readOnlyUntil: null });
    expect(M.membershipDto(p)).toMatchObject({ endedAt: null, readOnlyUntil: null });
  });

  // ── the operator's delete ─────────────────────────────────────────────────
  const operator = () => as(process.env.OWNER_OPEN_ID!);
  const wsRow = async (ws: number) => (await q("SELECT * FROM workspaces WHERE id = ?", [ws]))[0];
  /** Every table's rows for a workspace or its members, by table: read straight from the database. */
  async function rowsOfWorkspace(ws: number, memberIds: number[]): Promise<Record<string, number>> {
    const cols = await q("SELECT TABLE_NAME t, COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME IN ('workspaceId','userId')");
    const out: Record<string, number> = {};
    for (const { t, c } of cols) {
      const [{ n: k }] = await q(`SELECT COUNT(*) n FROM \`${t}\` WHERE \`${c}\` IN (?)`, [c === "workspaceId" ? [ws] : memberIds]);
      if (Number(k)) out[`${t}.${c}`] = Number(k);
    }
    return out;
  }
  /** A member's workspace with a task, a stored key, a help chat, one file of LevelUp's and one in the customer's own store. */
  async function filled() {
    const a = await member();
    await conn.query("INSERT INTO tasks (userId, taskId, title) VALUES (?, ?, 'Sample task')", [a.ownerId, `t${a.ws}`]);
    await conn.query("INSERT INTO workspace_settings (workspaceId, `key`, value) VALUES (?, 'aiKey_openai', 'sealed-sample')", [a.ws]);
    const c: any = await conn.query("INSERT INTO ai_help_conversations (userId) VALUES (?)", [a.ownerId]);
    const chat = Number(c[0].insertId);
    await conn.query("INSERT INTO ai_help_messages (conversationId, role, body) VALUES (?, 'user', 'a private question')", [chat]);
    for (const [i, store] of ["platform", "platform", "own"].entries())
      await conn.query("INSERT INTO files (publicId, workspaceId, ownerUserId, store, backend, ref, name) VALUES (?, ?, ?, ?, 's3', ?, 'f.txt')", [`p${a.ws}x${i}`, a.ws, a.ownerId, store, `ws${a.ws}/f${i}`]);
    fresh();
    return { ...a, chat };
  }
  const due = async () => { const a = await filled(); await set(a.ext, "expired"); await endedAgo(a.ws, 30.1); return a; };

  it("delete: files, data, keys, help chats and sign-in go; another workspace isn't touched; the owner is emailed; it is on record", async () => {
    const a = await due(), other = await filled();
    const before = await rowsOfWorkspace(other.ws, [other.ownerId]);
    const op = await operator();
    const r = await op.workspace.opDeleteEnded({ workspaceId: a.ws, confirmName: ` ${a.name} ` });
    expect(r).toMatchObject({ ok: true, name: a.name, files: 2, emailedTo: a.email });
    expect(storageGone).toEqual([`ws${a.ws}/f0`, `ws${a.ws}/f1`]); // never the one in the customer's own store
    expect(await rowsOfWorkspace(a.ws, [a.ownerId])).toEqual({});
    expect(await wsRow(a.ws)).toBeUndefined();
    expect(await q("SELECT id FROM users WHERE email = ?", [a.email])).toEqual([]);
    expect(await q("SELECT id FROM ai_help_messages WHERE conversationId = ?", [a.chat])).toEqual([]);
    expect((await q("SELECT id FROM ai_help_messages WHERE conversationId = ?", [other.chat])).length).toBe(1);
    expect(await rowsOfWorkspace(other.ws, [other.ownerId])).toEqual(before);
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ to: a.email, kind: "account", workspaceId: null, subject: `${a.name} has been deleted` });
    expect(mail[0].html).toContain("so it was deleted too");
    const log = await q("SELECT * FROM audit_log WHERE action = 'workspace.membership_delete' AND targetId = ?", [String(a.ws)]);
    expect(log).toHaveLength(1);
    expect(log[0].workspaceId).toBe(1);
    expect((await op.workspace.opEnded()).due.map((x: any) => x.workspaceId)).not.toContain(a.ws);
    // the website's next call finds nothing, and a sign-up makes a new, empty workspace
    await expect(M.updateMembership("meyousocial", a.ext, { status: "active" })).rejects.toMatchObject({ status: 404 });
    const again = await M.provision({ source: "meyousocial", externalId: a.ext, email: a.email, name: "Back Again", plan: "member", status: "active", seats: 3, workspaceName: "Second start" });
    expect(again.workspace.id).not.toBe(a.ws);
    expect(await q("SELECT id FROM tasks WHERE userId = ?", [again.ownerMemberId])).toEqual([]);
  });

  it("delete: refused for a wrong name, before the 30 days, paused, renewed, never ended, workspace 1, and anyone but the operator", async () => {
    const a = await due(), op = await operator();
    const no = async (ws: number, name: string, why: RegExp) => { await expect(op.workspace.opDeleteEnded({ workspaceId: ws, confirmName: name })).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringMatching(why) }); };
    await no(a.ws, a.name.toLowerCase(), /exact name/); await no(a.ws, "", /exact name/);
    await endedAgo(a.ws, 29.9); await no(a.ws, a.name, /30 read-only days/);
    for (const s of ["past_due", "paused", "active"]) { await set(a.ext, s); await conn.query("UPDATE website_memberships SET endedAt = '2026-01-01' WHERE workspaceId = ?", [a.ws]); fresh(); await no(a.ws, a.name, /hasn't ended/); }
    await conn.query("UPDATE website_memberships SET status = 'expired', endedAt = NULL WHERE workspaceId = ?", [a.ws]); fresh();
    await no(a.ws, a.name, /isn't known yet/);
    await conn.query("INSERT INTO website_memberships (externalId, workspaceId, loginId, plan, status, email, endedAt) VALUES ('odd', 1, 1, 'member', 'expired', 'op@platform.test', '2026-01-01')"); fresh();
    await expect(E.deleteEndedWorkspace({ workspaceId: 1, confirmName: String((await wsRow(1)).name), operatorWorkspaceId: null })).rejects.toThrow(/platform's own/);
    await conn.query("DELETE FROM website_memberships WHERE externalId = 'odd'"); fresh();
    await no(1, String((await wsRow(1)).name), /platform's own/);
    const { purgeWorkspace } = await import("./_core/workspaceAdmin");
    await expect(purgeWorkspace(1)).rejects.toThrow(/never deleted/);
    await endedAgo(a.ws, 40);
    const { deleteEndedWorkspace } = E;
    await expect(deleteEndedWorkspace({ workspaceId: a.ws, confirmName: a.name, operatorWorkspaceId: a.ws })).rejects.toThrow(/platform's own/);
    const owner = await as((await q("SELECT openId FROM users WHERE id = ?", [a.ownerId]))[0].openId);
    await expect(owner.workspace.opDeleteEnded({ workspaceId: a.ws, confirmName: a.name })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(storageGone).toEqual([]); expect(mail).toEqual([]);
    expect(await wsRow(a.ws)).toMatchObject({ status: "active", deletedAt: null });
    expect((await q("SELECT id FROM tasks WHERE userId = ?", [a.ownerId])).length).toBe(1);
  });

  it("delete: a file that can't be deleted stops it before the data; the owner can open it again, and a second try finishes", async () => {
    const a = await due(), op = await operator();
    const before = await rowsOfWorkspace(a.ws, [a.ownerId]);
    storageRefuses = `ws${a.ws}/f1`;
    await expect(op.workspace.opDeleteEnded({ workspaceId: a.ws, confirmName: a.name })).rejects.toMatchObject({ message: expect.stringMatching(/1 of its 2 files are already gone.*data was not touched.*open to its owner again/) });
    expect(await rowsOfWorkspace(a.ws, [a.ownerId])).toEqual(before);
    expect(await wsRow(a.ws)).toMatchObject({ status: "active", deletedAt: null });
    expect(mail).toEqual([]);
    const owner = await as((await q("SELECT openId FROM users WHERE id = ?", [a.ownerId]))[0].openId);
    await owner.appData.load();
    storageRefuses = null;
    await op.workspace.opDeleteEnded({ workspaceId: a.ws, confirmName: a.name });
    expect(await rowsOfWorkspace(a.ws, [a.ownerId])).toEqual({});
    // one its owner had already closed stays closed when a file can't go, and can be deleted all the same
    const b = await due();
    await conn.query("UPDATE workspaces SET status = 'deleted', deletedAt = '2026-12-01 00:00:00' WHERE id = ?", [b.ws]); fresh();
    storageRefuses = `ws${b.ws}/f0`;
    const e = await op.workspace.opDeleteEnded({ workspaceId: b.ws, confirmName: b.name }).catch((x: any) => x);
    expect(e.message).toMatch(/could not be deleted/); expect(e.message).not.toMatch(/open to its owner/);
    expect(await wsRow(b.ws)).toMatchObject({ status: "deleted", deletedAt: new Date("2026-12-01T00:00:00Z") });
    storageRefuses = null;
    await op.workspace.opDeleteEnded({ workspaceId: b.ws, confirmName: b.name });
    expect(await wsRow(b.ws)).toBeUndefined();
  });

  it("delete: one that stops half-way stays closed and on the list, and trying again finishes it", async () => {
    const a = await due(), op = await operator();
    await conn.query("CREATE TRIGGER stop_ws BEFORE DELETE ON website_memberships FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'no'");
    try { await expect(op.workspace.opDeleteEnded({ workspaceId: a.ws, confirmName: a.name })).rejects.toMatchObject({ message: expect.stringMatching(/stopped part-way/) }); }
    finally { await conn.query("DROP TRIGGER stop_ws"); }
    fresh();
    expect((await wsRow(a.ws)).status).toBe("deleted"); expect(mail).toEqual([]);
    expect((await op.workspace.opEnded()).due.find((x: any) => x.workspaceId === a.ws)).toMatchObject({ closed: true });
    await op.workspace.opDeleteEnded({ workspaceId: a.ws, confirmName: a.name });
    expect(await wsRow(a.ws)).toBeUndefined();
    // the owner's row went the first time: the address is the membership's
    expect(mail.map((m) => m.to)).toEqual([a.email]);
  });

  it("delete: a sign-in that also belongs to another workspace is kept, and the email says so", async () => {
    const a = await due(), b = await member();
    const [login] = await q("SELECT * FROM users WHERE id = ?", [a.ownerId]);
    await conn.query("INSERT INTO users (openId, name, email, loginMethod, role, workspaceId, accountId) VALUES (?, 'Also here', ?, 'email', 'user', ?, ?)", [`member:${a.ownerId}:${b.ws}`, a.email, b.ws, a.ownerId]);
    await (await operator()).workspace.opDeleteEnded({ workspaceId: a.ws, confirmName: a.name });
    const left = await q("SELECT * FROM users WHERE id = ?", [a.ownerId]);
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ workspaceId: 0, passwordHash: login.passwordHash, openId: login.openId });
    expect((await q("SELECT id FROM users WHERE accountId = ? AND workspaceId = ?", [a.ownerId, b.ws])).length).toBe(1);
    expect(await q("SELECT id FROM tasks WHERE userId = ?", [a.ownerId])).toEqual([]);
    expect(mail[0].html).toContain("still works for your other workspaces");
  });

  it("delete: when the email doesn't go, it is still deleted and the operator is told whom to tell", async () => {
    const a = await due(); mailWorks = false;
    const r = await (await operator()).workspace.opDeleteEnded({ workspaceId: a.ws, confirmName: a.name });
    expect(r).toMatchObject({ ok: true, emailedTo: null, ownerEmail: a.email });
    expect(await wsRow(a.ws)).toBeUndefined();
  });

  it("delete and renewal never overlap: a renewal during a delete waits, then finds it gone; a renewal first saves it", async () => {
    const a = await due(), op = await operator();
    let release!: () => void; storageWaits = new Promise((r) => { release = r; });
    const deleting = op.workspace.opDeleteEnded({ workspaceId: a.ws, confirmName: a.name });
    for (let i = 0; i < 100 && (await wsRow(a.ws)).status !== "deleted"; i++) await new Promise((r) => setTimeout(r, 50));
    expect((await wsRow(a.ws)).status).toBe("deleted");
    let settled = false;
    const renewal = M.updateMembership("meyousocial", a.ext, { status: "active" }).then(() => "renewed", (e: any) => e.status).finally(() => { settled = true; });
    await new Promise((r) => setTimeout(r, 400));
    expect(settled).toBe(false);
    expect((await row(a.ws)).status).toBe("expired");
    release(); await deleting;
    expect(await renewal).toBe(404);
    expect(await wsRow(a.ws)).toBeUndefined();
    // the other way round
    storageWaits = null;
    const b = await due();
    await M.updateMembership("meyousocial", b.ext, { status: "active" }); // (the caches are not reset here on purpose)
    await expect(op.workspace.opDeleteEnded({ workspaceId: b.ws, confirmName: b.name })).rejects.toThrow(/hasn't ended/);
    expect((await wsRow(b.ws)).status).toBe("active");
  });

  // ── the timer's delete of a closed workspace (-359) ───────────────────────
  const timer = async (now?: Date) => (await import("./_core/workspaceAdmin")).purgeDeletedWorkspaces(now);
  const closedAgo = async (ws: number, days: number) => { const at = new Date(Date.now() - days * DAY); at.setMilliseconds(0); await conn.query("UPDATE workspaces SET status = 'deleted', deletedAt = ? WHERE id = ?", [at, ws]); fresh(); return at; };
  /** Closed 31 days ago; its membership ended `ended` days ago. */
  const closedMember = async (ended = 40) => { const a = await filled(); await set(a.ext, "expired"); await endedAgo(a.ws, ended); return { ...a, closedAt: await closedAgo(a.ws, 31) }; };
  const errors = () => { const seen: string[] = []; const spy = vi.spyOn(console, "error").mockImplementation((...x: any[]) => { seen.push(x.map(String).join(" ")); }); return { seen, done: () => spy.mockRestore() }; };

  it("timer: a closed workspace whose membership ended is deleted after 30 days, and its owner gets one true email", async () => {
    const a = await closedMember(), other = await filled();
    const before = await rowsOfWorkspace(other.ws, [other.ownerId]);
    await closedAgo(a.ws, 29.9); await timer();
    expect((await wsRow(a.ws)).status).toBe("deleted"); expect(mail).toEqual([]);
    const closedAt = await closedAgo(a.ws, 30.1);
    expect(await timer()).toBe(1);
    expect(await rowsOfWorkspace(a.ws, [a.ownerId])).toEqual({});
    expect(await wsRow(a.ws)).toBeUndefined();
    expect(storageGone).toEqual([`ws${a.ws}/f0`, `ws${a.ws}/f1`]);
    expect(await rowsOfWorkspace(other.ws, [other.ownerId])).toEqual(before);
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ to: a.email, kind: "account", workspaceId: null, subject: `${a.name} has been deleted` });
    expect(mail[0].html).toBe(`<p><b>${a.name}</b> was deleted from LevelUp on ${E.longDay(new Date())}. It was closed on ${E.longDay(closedAt)}, a closed workspace is deleted once 30 days have passed, and its membership had ended. Everything in it, its files in LevelUp’s storage and the keys stored in it are gone.</p>`
      + "<p>Encrypted backups can still hold a copy until they are deleted in turn, a year at most.</p>"
      + "<p>Your LevelUp sign-in belonged to this workspace only, so it was deleted too. You can join again at any time on <a href=\"https://www.meyousocial.com/membership/\">meyousocial.com</a>; you would start with a new, empty workspace.</p>"
      + "<p>You get this because you owned this workspace.</p>");
    expect(await timer()).toBe(0); expect(mail).toHaveLength(1);
  });

  it("timer: closed first and ended later counts too, also without a known end date; a kept sign-in is said", async () => {
    const a = await closedMember(0), b = await closedMember(), c = await member();
    await conn.query("UPDATE website_memberships SET status = 'cancelled', endedAt = NULL WHERE workspaceId = ?", [b.ws]);
    await conn.query("INSERT INTO users (openId, name, email, loginMethod, role, workspaceId, accountId) VALUES (?, 'Also here', ?, 'email', 'user', ?, ?)", [`member:${b.ownerId}:${c.ws}`, b.email, c.ws, b.ownerId]);
    fresh();
    await timer();
    expect(mail.map((m) => m.to).sort()).toEqual([a.email, b.email].sort());
    expect(mail.find((m) => m.to === b.email)!.html).toContain("still works for your other workspaces");
    expect(await wsRow(a.ws)).toBeUndefined(); expect(await wsRow(b.ws)).toBeUndefined();
  });

  it("timer: closed after a renewal, or unpaid or paused, or never a website membership: deleted as before, no email, and a file that can't go doesn't stop it", async () => {
    for (const s of ["active", "past_due", "paused", null]) {
      const a = await closedMember();
      if (s) { await set(a.ext, s); await closedAgo(a.ws, 31); } else { await conn.query("DELETE FROM website_memberships WHERE workspaceId = ?", [a.ws]); fresh(); }
      storageRefuses = `ws${a.ws}/f0`; storageGone.length = 0;
      const e = errors(); try { await timer(); } finally { e.done(); }
      expect(await wsRow(a.ws), String(s)).toBeUndefined();
      expect(storageGone).toEqual([`ws${a.ws}/f1`]);
    }
    expect(mail).toEqual([]);
  });

  it("timer: a renewal or a reopening that lands just before the delete is what counts", async () => {
    const { withNamedLock } = await import("./_core/dbLock");
    const a = await closedMember(), b = await closedMember();
    for (const [x, sqlNow] of [[a, "UPDATE website_memberships SET status = 'active', endedAt = NULL WHERE workspaceId = ?"], [b, "UPDATE workspaces SET status = 'active', deletedAt = NULL WHERE id = ?"]] as const) {
      const cutoff = new Date(Date.now() - 30 * DAY);
      let run!: Promise<string>;
      await withNamedLock(M.membershipLock(x.ws), 5, async () => {
        run = E.purgeClosedMember(x.ws, cutoff);
        await new Promise((r) => setTimeout(r, 500)); // it has read the membership once and waits for the lock
        await conn.query(sqlNow, [x.ws]);
      });
      expect(await run).toBe(x === a ? "deleted" : "kept");
    }
    expect(await wsRow(a.ws)).toBeUndefined();
    expect((await wsRow(b.ws)).status).toBe("active");
    expect((await q("SELECT id FROM tasks WHERE userId = ?", [b.ownerId])).length).toBe(1);
    expect(mail).toEqual([]);
  });

  it("timer: the owner's own address first, else the membership's; with neither it is deleted and logged", async () => {
    const a = await closedMember(), b = await closedMember();
    await conn.query("UPDATE users SET email = NULL WHERE id IN (?)", [[a.ownerId, b.ownerId]]);
    await conn.query("UPDATE website_memberships SET email = '' WHERE workspaceId = ?", [b.ws]); fresh();
    const e = errors(); try { await timer(); } finally { e.done(); }
    expect(await wsRow(a.ws)).toBeUndefined(); expect(await wsRow(b.ws)).toBeUndefined();
    expect(mail.map((m) => m.to)).toEqual([a.email]);
    expect(e.seen.filter((x) => x.includes("no address"))).toEqual([expect.stringContaining(`workspace ${b.ws} `)]);
  });

  it("timer: a file that can't be deleted stops it before the data, without an email; the next run finishes it", async () => {
    const a = await closedMember(), next = await closedMember();
    const before = await rowsOfWorkspace(a.ws, [a.ownerId]);
    storageRefuses = `ws${a.ws}/f1`;
    const e = errors(); try { await timer(); } finally { e.done(); }
    expect(await rowsOfWorkspace(a.ws, [a.ownerId])).toEqual(before);
    expect(await wsRow(a.ws)).toMatchObject({ status: "deleted", deletedAt: a.closedAt });
    expect(e.seen.join("\n")).toContain(`closed workspace ${a.ws}: file purge failed, so its data was not touched`);
    expect(mail.map((m) => m.to)).toEqual([next.email]); // the others still go
    storageRefuses = null; await timer();
    expect(await wsRow(a.ws)).toBeUndefined();
    expect(mail.map((m) => m.to)).toEqual([next.email, a.email]);
  });

  it("timer: a delete that stops half-way sends nothing; the next run finishes it and sends one email", async () => {
    const a = await closedMember();
    await conn.query("CREATE TRIGGER stop_ws BEFORE DELETE ON website_memberships FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'no'");
    const e = errors(); try { expect(await timer()).toBe(0); } finally { e.done(); await conn.query("DROP TRIGGER stop_ws"); }
    expect((await wsRow(a.ws)).status).toBe("deleted"); expect(mail).toEqual([]);
    expect(await timer()).toBe(1);
    expect(await wsRow(a.ws)).toBeUndefined();
    expect(mail.map((m) => m.to)).toEqual([a.email]);
  });

  it("timer: an email that fails is logged and undoes nothing", async () => {
    for (const how of [false, "throws"] as const) {
      const a = await closedMember(); mailWorks = how;
      const e = errors(); let gone = 0; try { gone = await timer(); } finally { e.done(); }
      expect(gone).toBe(1); expect(await wsRow(a.ws)).toBeUndefined();
      expect(e.seen.join("\n")).toContain(`closed workspace ${a.ws} was deleted, but the email to its owner did not go`);
      expect(e.seen.join("\n")).not.toContain(a.email);
    }
    expect(mail).toEqual([]);
  });

  it("timer: two runs at once, or the operator at the same time, send one email", async () => {
    const a = await closedMember();
    let release!: () => void; storageWaits = new Promise((r) => { release = r; });
    const both = Promise.all([timer(), timer()]);
    await new Promise((r) => setTimeout(r, 600)); expect(mail).toEqual([]);
    release(); await both;
    expect(await wsRow(a.ws)).toBeUndefined(); expect(mail.map((m) => m.to)).toEqual([a.email]);
    // the operator first, the timer waiting for it; then the other way round
    for (const operatorFirst of [true, false]) {
      mail.length = 0;
      const b = await closedMember(), op = await operator();
      storageWaits = new Promise((r) => { release = r; });
      const byHand = () => op.workspace.opDeleteEnded({ workspaceId: b.ws, confirmName: b.name }).then(() => "deleted", (x: any) => x.message);
      const first = operatorFirst ? byHand() : timer();
      await new Promise((r) => setTimeout(r, 400));
      const second = operatorFirst ? timer() : byHand();
      await new Promise((r) => setTimeout(r, 400));
      release(); const [r1, r2] = await Promise.all([first, second]);
      expect(operatorFirst ? r1 : r2).toEqual(operatorFirst ? "deleted" : expect.stringMatching(/isn't there any more/));
      expect(await wsRow(b.ws)).toBeUndefined();
      expect(mail.map((m) => m.to)).toEqual([b.email]);
    }
  });

  it("timer: a live Stripe subscription still makes it wait, no lock means no delete, and workspace 1 never goes", async () => {
    const a = await closedMember();
    await conn.query("INSERT INTO workspace_billing (workspaceId, plan, status, stripeSubscriptionId) VALUES (?, 'solo', 'active', 'sub_sample')", [a.ws]);
    const { _setLockProviderForTests } = await import("./_core/dbLock");
    const one = await wsRow(1);
    await conn.query("INSERT INTO website_memberships (externalId, workspaceId, loginId, plan, status, email, endedAt) VALUES ('odd', 1, 1, 'member', 'expired', 'op@platform.test', '2026-01-01')");
    await conn.query("UPDATE workspaces SET status = 'deleted', deletedAt = '2026-01-01' WHERE id = 1"); fresh();
    const e = errors();
    try {
      await timer(); expect((await wsRow(a.ws)).status).toBe("deleted");
      await conn.query("DELETE FROM workspace_billing WHERE workspaceId = ?", [a.ws]);
      _setLockProviderForTests(async () => null);
      await timer(); expect((await wsRow(a.ws)).status).toBe("deleted");
      _setLockProviderForTests(null);
      expect(await E.purgeClosedMember(1, new Date())).toBe("kept");
      expect(storageGone).toEqual([]); expect(mail).toEqual([]);
      await timer(); expect(await wsRow(a.ws)).toBeUndefined();
      expect(await wsRow(1)).toBeTruthy(); expect(mail.map((m) => m.to)).toEqual([a.email]);
    } finally {
      e.done(); _setLockProviderForTests(null);
      await conn.query("DELETE FROM website_memberships WHERE externalId = 'odd'");
      await conn.query("UPDATE workspaces SET status = ?, deletedAt = ? WHERE id = 1", [one.status, one.deletedAt]); fresh();
    }
  });

  // ── a renewal reopens a closed workspace (-360) ───────────────────────────
  const openIdOf = async (id: number) => (await q("SELECT openId FROM users WHERE id = ?", [id]))[0].openId as string;
  /** Wait for an audit entry (they are written after the answer has gone). */
  const logged = async (action: string, col: "workspaceId" | "targetId", ws: number, want = 1) => {
    for (let i = 0; i < 60; i++) { if ((await q(`SELECT id FROM audit_log WHERE action = ? AND ${col} = ?`, [action, String(ws)])).length >= want) return; await new Promise((r) => setTimeout(r, 50)); }
    throw new Error(`no ${action} for ${ws}`);
  };
  type Space = { ws: number; name: string; ownerId: number };
  /** The owner's own Close button, then the clock moved on `days` days. */
  const ownerCloses = async (a: Space, days = 5, times = 1) => { await (await as(await openIdOf(a.ownerId))).workspace.requestDelete({ confirmName: a.name }); await logged("workspace.delete_requested", "workspaceId", a.ws, times); return closedAgo(a.ws, days); };
  const operatorCloses = async (a: Space, days = 5, times = 1) => { await (await operator()).workspace.opDelete({ workspaceId: a.ws, confirmName: a.name }); await logged("workspace.operator_delete", "targetId", a.ws, times); return closedAgo(a.ws, days); };
  /** Everything stored for a workspace, row by row, except what reopening is meant to change and the log. */
  const contents = async (a: Space, people: number[]) => {
    const out: Record<string, any> = {};
    for (const k of Object.keys(await rowsOfWorkspace(a.ws, people))) {
      const [table, col] = k.split("."); if (["audit_log", "website_memberships"].includes(table)) continue;
      out[k] = await q(`SELECT * FROM \`${table}\` WHERE \`${col}\` IN (?)`, [col === "workspaceId" ? [a.ws] : people]);
    }
    const { status: _s, deletedAt: _d, updatedAt: _u, ...ws } = await wsRow(a.ws);
    return { ...out, ws };
  };
  const isOpen = async (ws: number) => { const w = await wsRow(ws); return !!w && w.status === "active" && w.deletedAt === null; };

  it("renewal: closed, then ended, then renewed: open again as it was left, usable, never deleted, no email", async () => {
    const a = await filled();
    // a teammate, and a second membership-free workspace is not touched
    const t: any = await conn.query("INSERT INTO users (openId, name, email, loginMethod, role, passwordHash, workspaceId) VALUES (?, 'Tess Teammate', ?, 'email', 'user', 'x', ?)", [`email:t${a.ws}`, `t${a.ws}@example.com`, a.ws]);
    const people = [a.ownerId, Number(t[0].insertId)], other = await filled(); fresh();
    const before = await contents(a, people);
    await ownerCloses(a, 25);
    await expect((await as(await openIdOf(a.ownerId))).appData.load()).rejects.toThrow();
    await set(a.ext, "expired"); await endedAgo(a.ws, 2);
    const m = await M.updateMembership("meyousocial", a.ext, { status: "active", plan: "steward" }); // (no cache reset: it must apply at once)
    expect(m.after).toMatchObject({ status: "active", plan: "steward", endedAt: null });
    expect(await isOpen(a.ws)).toBe(true);
    expect(await contents(a, people)).toEqual(before);
    for (const id of people) await (await as(await openIdOf(id))).appData.load(); // owner and teammate are in
    expect((await W.activeMemberIds()).has(a.ownerId)).toBe(true); // and background jobs see it again
    fresh(); await timer(new Date(Date.now() + 60 * DAY));
    expect(await isOpen(a.ws)).toBe(true); expect(await isOpen(other.ws)).toBe(true);
    expect(storageGone).toEqual([]); expect(mail).toEqual([]);
    expect(await q("SELECT workspaceId, actorUserId, detail FROM audit_log WHERE action = 'workspace.reopened' AND targetId = ?", [String(a.ws)])).toEqual([{ workspaceId: null, actorUserId: null, detail: '{"why":"membership renewed"}' }]);
  });

  it("renewal: ended, then closed by its owner, then renewed: open again, from cancelled as from expired, even past day 30", async () => {
    for (const [status, days] of [["expired", 3], ["cancelled", 31]] as const) {
      const a = await filled();
      await set(a.ext, status); await endedAgo(a.ws, days + 1);
      await ownerCloses(a, days);
      await set(a.ext, "active");
      expect(await isOpen(a.ws), status).toBe(true);
      await timer(); expect(await isOpen(a.ws), status).toBe(true);
    }
  });

  it("renewal: closed while the membership runs stays closed, whatever routine updates arrive, and is deleted on its day", async () => {
    const a = await filled(); const closedAt = await ownerCloses(a, 20);
    const routine = [{ status: "active" }, { status: "active", plan: "founder", seats: 9 }, { email: "new@example.com" }, { status: "past_due" }, { status: "active" }, { status: "paused" }, { status: "active" }];
    for (const p of routine) { await M.updateMembership("meyousocial", a.ext, p); expect(await wsRow(a.ws), JSON.stringify(p)).toMatchObject({ status: "deleted", deletedAt: closedAt }); }
    // ended, and an update that isn't a renewal: still closed
    await set(a.ext, "expired");
    for (const p of [{ plan: "member" }, { status: "expired" }, { status: "cancelled" }, { status: "past_due" }]) { await M.updateMembership("meyousocial", a.ext, p); expect((await wsRow(a.ws)).status).toBe("deleted"); }
    await set(a.ext, "active"); // from past_due: a payment that came through, not a return from ended
    expect(await wsRow(a.ws)).toMatchObject({ status: "deleted", deletedAt: closedAt });
    fresh(); await timer(new Date(Date.now() + 11 * DAY));
    expect(await wsRow(a.ws)).toBeUndefined(); expect(mail).toEqual([]);
  });

  it("renewal: one the operator closed stays closed and is logged; the newest closing decides; a suspended one stays suspended", async () => {
    const a = await filled(), op = await operator();
    await ownerCloses(a); await operatorCloses(a, 5); // (closed again by the operator)
    await set(a.ext, "expired");
    let e = errors(); try { await set(a.ext, "active"); } finally { e.done(); }
    expect((await wsRow(a.ws)).status).toBe("deleted"); expect((await row(a.ws)).status).toBe("active");
    expect(e.seen.join("\n")).toContain(`workspace ${a.ws} stays closed although its membership was renewed: the operator closed it`);
    // the operator restores it (renaming it later says nothing about closing), its owner closes it: the owner's closing counts now
    await op.workspace.opUpdate({ workspaceId: a.ws, status: "active" }); await logged("workspace.operator_update", "targetId", a.ws);
    await ownerCloses(a, 5, 2);
    await op.workspace.opUpdate({ workspaceId: a.ws, quotas: { ai: 5 } }); await logged("workspace.operator_update", "targetId", a.ws, 2);
    await set(a.ext, "expired"); await set(a.ext, "active");
    expect(await isOpen(a.ws)).toBe(true);
    // the other way round: reopened, then closed by the operator
    await operatorCloses(a, 5, 2); await set(a.ext, "expired");
    e = errors(); try { await set(a.ext, "active"); } finally { e.done(); }
    expect((await wsRow(a.ws)).status).toBe("deleted");
    // suspended is not closed
    const b = await member(); await set(b.ext, "expired");
    await op.workspace.opUpdate({ workspaceId: b.ws, status: "suspended" }); fresh();
    await set(b.ext, "active"); expect((await wsRow(b.ws)).status).toBe("suspended");
    // the operator closed another workspace: that says nothing about this one
    const c = await member(); await ownerCloses(c); await operatorCloses(await member()); await set(c.ext, "expired"); await set(c.ext, "active");
    expect(await isOpen(c.ws)).toBe(true); expect(mail).toEqual([]);
  });

  it("renewal: when the log doesn't say who closed it, it opens; when the log can't be read, nothing changes and the website asks again", async () => {
    const a = await filled(); await closedAgo(a.ws, 5); await set(a.ext, "expired");
    await conn.query("RENAME TABLE audit_log TO audit_log_away");
    const e = errors();
    try { await expect(M.updateMembership("meyousocial", a.ext, { status: "active" })).rejects.toThrow(); }
    finally { e.done(); await conn.query("RENAME TABLE audit_log_away TO audit_log"); }
    fresh(); expect((await wsRow(a.ws)).status).toBe("deleted"); expect((await row(a.ws)).status).toBe("expired");
    await set(a.ext, "active"); expect(await isOpen(a.ws)).toBe(true);
  });

  it("renewal: the reopening and the renewal are stored together or not at all", async () => {
    const a = await filled(); await ownerCloses(a); await set(a.ext, "expired");
    await conn.query("CREATE TRIGGER stop_m BEFORE UPDATE ON website_memberships FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'no'");
    try { await expect(M.updateMembership("meyousocial", a.ext, { status: "active" })).rejects.toThrow(); } finally { await conn.query("DROP TRIGGER stop_m"); }
    fresh(); expect((await wsRow(a.ws)).status).toBe("deleted"); expect((await row(a.ws)).status).toBe("expired");
    await set(a.ext, "active"); expect(await isOpen(a.ws)).toBe(true);
  });

  it("renewal: the same message twice, one after the other or at once; closing it again afterwards holds", async () => {
    const a = await filled(); await ownerCloses(a); await set(a.ext, "expired");
    const go = () => M.updateMembership("meyousocial", a.ext, { status: "active" });
    await Promise.all([go(), go()]); await go();
    expect(await isOpen(a.ws)).toBe(true);
    expect(await q("SELECT id FROM audit_log WHERE action = 'workspace.reopened' AND targetId = ?", [String(a.ws)])).toHaveLength(1);
    fresh(); const closedAt = await ownerCloses(a, 5, 2);
    await go(); await go();
    expect(await wsRow(a.ws)).toMatchObject({ status: "deleted", deletedAt: closedAt });
  });

  it("renewal and the timer: first the renewal, and it stays; first the timer, and the renewal waits and finds it gone", async () => {
    const { withNamedLock } = await import("./_core/dbLock");
    const closed = async () => { const a = await filled(); await ownerCloses(a, 31); await set(a.ext, "expired"); await endedAgo(a.ws, 1); return a; };
    // the timer has already picked it and waits for the lock while the renewal is stored
    const a = await closed(); let run!: Promise<string>;
    await withNamedLock(M.membershipLock(a.ws), 5, async () => {
      run = E.purgeClosedMember(a.ws, new Date(Date.now() - 30 * DAY));
      await new Promise((r) => setTimeout(r, 300));
    }).then(() => set(a.ext, "active").catch((e: any) => e.status));
    // whichever got the lock, it is whole or gone: never open and empty
    const outcome = await run;
    if (outcome === "kept") { expect(await isOpen(a.ws)).toBe(true); expect((await q("SELECT id FROM tasks WHERE userId = ?", [a.ownerId])).length).toBe(1); }
    else expect(await wsRow(a.ws)).toBeUndefined();
    mail.length = 0; storageGone.length = 0;
    // the renewal first, for certain
    const b = await closed(); await M.updateMembership("meyousocial", b.ext, { status: "active" });
    await timer(); expect(await isOpen(b.ws)).toBe(true); expect(storageGone).toEqual([]);
    // the timer first, for certain
    const c = await closed(); let release!: () => void; storageWaits = new Promise((r) => { release = r; });
    const deleting = timer(); await new Promise((r) => setTimeout(r, 500));
    let settled = false;
    const renewal = M.updateMembership("meyousocial", c.ext, { status: "active" }).then(() => "renewed", (e: any) => e.status).finally(() => { settled = true; });
    await new Promise((r) => setTimeout(r, 400)); expect(settled).toBe(false);
    release(); await deleting;
    expect(await renewal).toBe(404); expect(await wsRow(c.ws)).toBeUndefined();
    expect(await rowsOfWorkspace(c.ws, [c.ownerId])).toEqual({}); expect(mail.map((x) => x.to)).toEqual([c.email]);
  });

  it("renewal and the operator's delete: the same, either way round", async () => {
    const op = await operator();
    const closed = async () => { const a = await filled(); await ownerCloses(a, 5); await set(a.ext, "expired"); await endedAgo(a.ws, 30.1); return a; };
    const a = await closed(); await M.updateMembership("meyousocial", a.ext, { status: "active" });
    await expect(op.workspace.opDeleteEnded({ workspaceId: a.ws, confirmName: a.name })).rejects.toThrow(/hasn't ended/);
    expect(await isOpen(a.ws)).toBe(true);
    const b = await closed(); let release!: () => void; storageWaits = new Promise((r) => { release = r; });
    const deleting = op.workspace.opDeleteEnded({ workspaceId: b.ws, confirmName: b.name }); await new Promise((r) => setTimeout(r, 500));
    const renewal = M.updateMembership("meyousocial", b.ext, { status: "active" }).then(() => "renewed", (e: any) => e.status);
    await new Promise((r) => setTimeout(r, 300)); release(); await deleting;
    expect(await renewal).toBe(404); expect(await wsRow(b.ws)).toBeUndefined();
  });

  it("renewal after the delete: 404, and signing up again makes a new, empty workspace that has nothing to do with the old one", async () => {
    const a = await filled(); await ownerCloses(a, 31); await set(a.ext, "expired"); await timer();
    expect(await wsRow(a.ws)).toBeUndefined();
    await expect(M.updateMembership("meyousocial", a.ext, { status: "active" })).rejects.toMatchObject({ status: 404 });
    const r = await M.provision({ source: "meyousocial", externalId: a.ext, email: a.email, name: "Back again", plan: "member", status: "active", seats: 1 });
    expect(r.workspace).toMatchObject({ created: true }); expect(r.workspace.id).not.toBe(a.ws);
    expect(await q("SELECT id FROM tasks WHERE userId = ?", [r.ownerMemberId])).toEqual([]);
  });

  it("renewal: a delete that stopped half-way isn't opened half-empty; one stopped by a file, with its data whole, is", async () => {
    const a = await filled(); await ownerCloses(a, 31); await set(a.ext, "expired");
    await conn.query("CREATE TRIGGER stop_ws BEFORE DELETE ON website_memberships FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'no'");
    let e = errors(); try { await timer(); } finally { e.done(); await conn.query("DROP TRIGGER stop_ws"); }
    fresh(); expect((await wsRow(a.ws)).status).toBe("deleted");
    e = errors(); try { await set(a.ext, "active"); } finally { e.done(); }
    expect((await wsRow(a.ws)).status).toBe("deleted"); expect(e.seen.join("\n")).toContain("deleting it had already begun");
    await timer(); expect(await wsRow(a.ws)).toBeUndefined(); // the next run finishes it
    // the same from the operator's side, for one nobody had closed
    const b = await due(), op = await operator();
    await conn.query("CREATE TRIGGER stop_ws BEFORE DELETE ON website_memberships FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'no'");
    e = errors(); try { await expect(op.workspace.opDeleteEnded({ workspaceId: b.ws, confirmName: b.name })).rejects.toThrow(/part-way/); fresh(); } finally { await conn.query("DROP TRIGGER stop_ws"); }
    try { await set(b.ext, "active"); } finally { e.done(); }
    expect((await wsRow(b.ws)).status).toBe("deleted");
    const c = await filled(); await ownerCloses(c, 31); await set(c.ext, "expired"); storageRefuses = `ws${c.ws}/f1`;
    e = errors(); try { await timer(); } finally { e.done(); }
    await set(c.ext, "active");
    expect(await isOpen(c.ws)).toBe(true); expect((await q("SELECT id FROM tasks WHERE userId = ?", [c.ownerId])).length).toBe(1);
  });

  it("renewal: without the lock a return from ended changes nothing (409, the website asks again); a routine update still goes through", async () => {
    const { _setLockProviderForTests } = await import("./_core/dbLock");
    const a = await filled(); await ownerCloses(a); await set(a.ext, "expired");
    const b = await member();
    _setLockProviderForTests(async () => null);
    try {
      await expect(M.updateMembership("meyousocial", a.ext, { status: "active" })).rejects.toMatchObject({ status: 409 });
      expect((await M.updateMembership("meyousocial", b.ext, { status: "active", plan: "founder" })).after.plan).toBe("founder");
    } finally { _setLockProviderForTests(null); }
    fresh(); expect((await wsRow(a.ws)).status).toBe("deleted"); expect((await row(a.ws)).status).toBe("expired");
  });

  it("the website's signup: repeated for a closed one it is 409, a new id makes a second workspace and leaves the closed one", async () => {
    const a = await filled(); await ownerCloses(a, 31); await set(a.ext, "expired");
    const signup = (externalId: string) => M.provision({ source: "meyousocial", externalId, email: a.email, name: "Back again", plan: "member", status: "active", seats: 1 });
    await expect(signup(a.ext)).rejects.toMatchObject({ status: 409 });
    expect((await wsRow(a.ws)).status).toBe("deleted"); expect((await row(a.ws)).status).toBe("expired");
    const r = await signup(`${a.ext}-new`);
    expect(r.workspace.id).not.toBe(a.ws); expect((await wsRow(a.ws)).status).toBe("deleted");
    await timer();
    expect(await wsRow(a.ws)).toBeUndefined(); expect(await isOpen(r.workspace.id)).toBe(true);
    // once the renewal has reopened one, the repeated signup answers with that workspace again
    const b = await filled(); await ownerCloses(b); await set(b.ext, "expired"); await set(b.ext, "active");
    expect((await M.provision({ source: "meyousocial", externalId: b.ext, email: b.email, name: "B", plan: "member", status: "active" })).workspace).toMatchObject({ id: b.ws, created: false });
  });
});
