/**
 * Copied mail (build -326) on a REAL MySQL, against stand-in Outlook and Gmail mailboxes that keep
 * state (folders, labels, change lists), so what LevelUp does to them can be checked.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import path from "path";
import crypto from "crypto";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 600_000 });
process.env.JWT_SECRET ||= "mail-copies-test-secret-0123456789abcdef";
process.env.SECRETS_KEY ||= "mail-copies-test-secrets-key-0123456789";
const CI_URL = process.env.DATABASE_URL || "";
const DB_NAME = "levelup_mail_" + crypto.randomBytes(4).toString("hex");
const smtp = vi.hoisted(() => ({ sent: [] as any[], fail: "" }));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: async (m: any) => { if (smtp.fail) throw new Error(smtp.fail); smtp.sent.push(m); }, close() {} }) } }));
vi.mock("./_core/netGuard", async (o) => ({ ...(await o<any>()), publicConnectTarget: async (h: string) => ({ connectHost: h }) }));

let conn: mysql.Connection, mem: any = null, mailRouter: any, sync: typeof import("./_core/mailSync"), store: typeof import("./_core/mailStore");
const q = async (s: string, p: any[] = []) => (await conn.query(s, p))[0] as any[];
const realFetch = globalThis.fetch;
const me = (id = 1) => mailRouter.createCaller({ user: { id, name: "T", role: "user" }, req: { headers: {} }, res: {} } as any);
const ago = (d: number) => new Date(Date.now() - d * 86400_000).toISOString();

// ── a stand-in Outlook ───────────────────────────────────────────────────────
type OM = any;
const ms = { mail: new Map<string, OM>(), log: [] as Array<{ folder: string; m: any }>, calls: [] as string[], sent: [] as any[], fail: null as null | ((u: string, method: string) => { status: number; json?: any; headers?: any; drop?: boolean } | null), page: 2, partial: false };
const FOLDERS: Record<string, string> = { inbox: "F-in", sentitems: "F-sent", archive: "F-arch", deleteditems: "F-del", junkemail: "F-junk", drafts: "F-draft", outbox: "F-out" };
const om = (id: string, folder: string, o: any = {}) => {
  const m = { id, conversationId: "c-" + id, parentFolderId: folder, receivedDateTime: ago(1), isRead: false, flag: { flagStatus: "notFlagged" }, hasAttachments: false, subject: `S ${id}`, bodyPreview: `P ${id}`, from: { emailAddress: { name: "Pat Lee", address: "pat@partner.test" } }, toRecipients: [{ emailAddress: { name: "Jordan", address: "jordan@work.test" } }], ccRecipients: [], internetMessageId: `<${id}@x>`, body: { contentType: "html", content: `<html><body><p>Body of ${id} ZEBRA-TEXT</p></body></html>` }, ...o };
  ms.mail.set(id, m); ms.log.push({ folder, m: { ...m } }); return m;
};
const omMove = (id: string, to: string) => { const m = ms.mail.get(id)!; ms.log.push({ folder: m.parentFolderId, m: { id, "@removed": { reason: "changed" } } }); m.parentFolderId = to; ms.log.push({ folder: to, m: { ...m } }); };
const J = (status: number, json?: any, headers: any = {}) => new Response(json === undefined ? null : JSON.stringify(json), { status, headers: { "content-type": "application/json", ...headers } });
function outlook(u: URL, method: string, body: any): Response {
  const p = decodeURIComponent(u.pathname.replace("/v1.0/me", ""));
  if (p === "/mailFolders") return J(200, { value: [...Object.entries(FOLDERS).map(([, id]) => ({ id, childFolderCount: id === "F-in" ? 1 : 0, totalItemCount: [...ms.mail.values()].filter((m) => m.parentFolderId === id).length }))] });
  if (p === "/mailFolders/F-in/childFolders") return J(200, { value: [{ id: "F-proj", childFolderCount: 0, totalItemCount: [...ms.mail.values()].filter((m) => m.parentFolderId === "F-proj").length }] });
  let x = /^\/mailFolders\/([^/]+)$/.exec(p);
  if (x) return FOLDERS[x[1]] ? J(200, { id: FOLDERS[x[1]] }) : J(404, { error: { code: "ErrorItemNotFound" } });
  x = /^\/mailFolders\/([^/]+)\/messages\/delta$/.exec(p);
  if (x) {
    const f = x[1], from = Number(u.searchParams.get("from") ?? 0), first = !u.searchParams.has("from");
    if (first && !/receivedDateTime ge /.test(u.searchParams.get("$filter") || "")) return J(400, {});
    const all = ms.log.map((e, i) => ({ ...e, i })).filter((e) => e.i >= from && e.folder === f && (e.m["@removed"] || e.m.receivedDateTime === undefined || e.m.receivedDateTime > ago(90)));
    const part = all.slice(0, ms.page), rest = all.length > ms.page, at = rest ? part[part.length - 1].i + 1 : ms.log.length;
    const link = `https://graph.microsoft.com/v1.0/me/mailFolders/${f}/messages/delta?from=${at}`;
    return J(200, { value: part.map((e) => e.m), ...(rest ? { "@odata.nextLink": link } : { "@odata.deltaLink": link }) });
  }
  if (p === "/sendMail") { ms.sent.push(body.message); return J(202); }
  x = /^\/messages\/([^/]+)(?:\/(.+))?$/.exec(p);
  if (x) {
    const m = ms.mail.get(x[1]), act = x[2];
    if (!m) return J(404, { error: { code: "ErrorItemNotFound" } });
    if (!act && method === "GET") return J(200, m);
    if (!act && method === "PATCH") { Object.assign(m, body); return J(200, m); }
    if (act === "move") { omMove(m.id, FOLDERS[body.destinationId] || body.destinationId); return J(201, m); }
    if (/^create/.test(act)) { const d = { id: `D${ms.mail.size}`, parentFolderId: "F-draft", isDraft: true, kind: act, of: m.id, body: { contentType: "html", content: `<html><body><div>QUOTED ${m.id}</div></body></html>` } }; ms.mail.set(d.id, d); return J(201, d); }
    if (act === "send") { ms.sent.push({ ...m }); ms.mail.delete(m.id); return J(202); }
    if (act === "attachments") return J(200, { value: [{ id: "A1", name: "plan.pdf", contentType: "application/pdf", size: 5, isInline: false }, { id: "A2", name: "logo.png", contentType: "image/png", size: 3, isInline: true, contentId: "logo@x" }] });
    if (act === "attachments/A1/$value") return new Response(Buffer.from("%PDF-"));
  }
  return J(500, { error: { message: "unexpected " + method + " " + p } });
}

// ── a stand-in Gmail ─────────────────────────────────────────────────────────
const gm = { mail: new Map<string, any>(), hist: [] as Array<{ id: number; ids: string[] }>, calls: [] as string[], sent: [] as any[], oldest: 0, page: 2 };
const gmm = (id: string, labels: string[], o: any = {}) => {
  gm.mail.set(id, { id, threadId: "t-" + id, labelIds: labels, internalDate: String(Date.now() - 3600_000), snippet: "snip", payload: { mimeType: "multipart/mixed", headers: [{ name: "From", value: '"Sam Ro" <sam@friends.test>' }, { name: "To", value: "jordan@gmail.test, Ana <ana@friends.test>" }, { name: "Subject", value: `G ${id}` }, { name: "Message-ID", value: `<${id}@g>` }], parts: [{ partId: "0", mimeType: "multipart/alternative", parts: [{ partId: "0.0", mimeType: "text/plain", body: { data: Buffer.from("plain " + id).toString("base64url") } }, { partId: "0.1", mimeType: "text/html", body: { data: Buffer.from(`<p>Café ${id}</p>`).toString("base64url") } }] }, { partId: "1", mimeType: "text/csv", filename: "list.csv", headers: [{ name: "Content-Disposition", value: "attachment" }], body: { size: 4, attachmentId: "volatile-" + Math.random() } }] }, ...o });
  gmLog(id);
};
const gmLog = (id: string) => gm.hist.push({ id: 100 + gm.hist.length, ids: [id] });
function gmailApi(u: URL, method: string, body: any): Response {
  const p = decodeURIComponent(u.pathname.replace("/gmail/v1/users/me", ""));
  const top = 99 + gm.hist.length;
  if (p === "/profile") return J(200, { historyId: String(top) });
  if (p === "/messages" && method === "GET") {
    if (!/^after:\d+ -in:drafts -in:chats$/.test(u.searchParams.get("q") || "")) return J(400, {});
    const all = [...gm.mail.values()].filter((m) => !m.labelIds.some((l: string) => ["TRASH", "SPAM", "DRAFT"].includes(l))), at = Number(u.searchParams.get("pageToken") || 0);
    return J(200, { messages: all.slice(at, at + gm.page).map((m) => ({ id: m.id })), ...(all.length > at + gm.page ? { nextPageToken: String(at + gm.page) } : {}) });
  }
  if (p === "/history") {
    const from = Number(u.searchParams.get("startHistoryId")); if (from < gm.oldest) return J(404, {});
    const all = gm.hist.filter((h) => h.id > from), at = Number(u.searchParams.get("pageToken") || 0);
    return J(200, { history: all.slice(at, at + gm.page).map((h) => ({ id: String(h.id), labelsAdded: h.ids.map((id) => ({ message: { id } })) })), historyId: String(top), ...(all.length > at + gm.page ? { nextPageToken: String(at + gm.page) } : {}) });
  }
  if (p === "/messages/send") { gm.sent.push({ ...body, mime: Buffer.from(body.raw, "base64url").toString() }); return J(200, { id: "x" }); }
  const x = /^\/messages\/([^/]+)(?:\/(.+))?$/.exec(p), m = x && gm.mail.get(x[1]);
  if (!x || !m) return J(404, {});
  if (!x[2]) return J(200, u.searchParams.get("format") === "minimal" ? { id: m.id, threadId: m.threadId, labelIds: m.labelIds } : m);
  if (x[2] === "modify") { m.labelIds = m.labelIds.filter((l: string) => !(body.removeLabelIds || []).includes(l)).concat(body.addLabelIds || []); gmLog(m.id); return J(200, m); }
  if (x[2] === "trash") { m.labelIds = m.labelIds.filter((l: string) => l !== "INBOX").concat("TRASH"); gmLog(m.id); return J(200, m); }
  if (x[2] === "untrash") { m.labelIds = m.labelIds.filter((l: string) => l !== "TRASH"); gmLog(m.id); return J(200, m); }
  if (x[2].startsWith("attachments/")) return J(200, { data: Buffer.from("a,b\n").toString("base64url") });
  return J(500, {});
}

const token = (user: number, slot: string, email: string, scope: string) => conn.query("REPLACE INTO oauth_tokens (userId, provider, accessToken, refreshToken, expiresAt, scope, email, displayName) VALUES (?,?,?,?,?,?,?,?)", [user, slot, `at-${user}-${slot}`, "rt", new Date(Date.now() + 86400_000), scope, email, "Jordan Ellis"]);
const MS = "Calendars.ReadWrite Mail.ReadWrite Mail.Send", GG = "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/gmail.modify";
const run = async (slot: any, user = 1) => { let added = 0; for (let i = 0; i < 20; i++) { const r = await sync.syncMailAccount(user, slot, 20_000); added += r.added; if (r.state !== "more") return { ...r, added }; } throw new Error("never finished"); };
const list = async (view: string, o: any = {}, user = 1) => (await me(user).list({ view, ...o })).rows as any[];
const one = async (subject: string) => { const m = (await list("inbox")).find((x) => x.subject === subject); if (!m) throw new Error("no " + subject); return m.id as number; };
const subjects = async (view: string, o: any = {}) => (await list(view, o)).map((m) => m.subject).sort();

beforeAll(async () => {
  let url = "";
  if (CI_URL) {
    const u = new URL(CI_URL); u.pathname = "/";
    const admin = await mysql.createConnection({ uri: u.toString() }); await admin.query("CREATE DATABASE `" + DB_NAME + "`"); await admin.end();
    u.pathname = "/" + DB_NAME; url = u.toString();
  } else {
    const { createDB } = await import("mysql-memory-server");
    mem = await createDB({ version: "8.0.x", dbName: DB_NAME, logLevel: "ERROR" } as any);
    url = `mysql://${mem.username}@127.0.0.1:${mem.port}/${mem.dbName}`;
  }
  const m = await mysql.createConnection({ uri: url, multipleStatements: true });
  await migrate(drizzle(m), { migrationsFolder: path.join(__dirname, "../drizzle") }); await m.end();
  process.env.DATABASE_URL = url; process.env.MS_CLIENT_ID = "a"; process.env.MS_CLIENT_SECRET = "b";
  conn = await mysql.createConnection({ uri: url });
  for (const [id, n] of [[1, "jordan"], [2, "casey"]] as const) await conn.query("INSERT INTO users (id, openId, name, email, loginMethod, role, workspaceId) VALUES (?,?,?,?,?,?,1)", [id, "email:" + n, n, n + "@work.test", "email", "user"]);
  ({ mailRouter } = await import("./routers/mail")); sync = await import("./_core/mailSync"); store = await import("./_core/mailStore");
  globalThis.fetch = (async (input: any, init: any = {}) => {
    const u = new URL(String(input)), method = init.method || "GET", body = init.body && typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    const f = ms.fail?.(String(input), method);
    if (f) { if (f.drop) throw new Error("socket hang up"); return J(f.status, f.json ?? {}, f.headers); }
    if (u.host === "graph.microsoft.com") { ms.calls.push(`${method} ${u.pathname}`); if (!/ImmutableId/.test(init.headers.Prefer)) return J(400, {}); return outlook(u, method, body); }
    if (u.host === "gmail.googleapis.com") { gm.calls.push(`${method} ${u.pathname}`); return gmailApi(u, method, body); }
    throw new Error("unexpected network call to " + u.host);
  }) as any;
});
afterAll(async () => {
  globalThis.fetch = realFetch;
  try { if (CI_URL) await conn.query("DROP DATABASE `" + DB_NAME + "`"); } catch { /* */ }
  try { await conn?.end(); } catch { /* */ }
  try { await mem?.stop(); } catch { /* */ }
});
beforeEach(async () => {
  (await import("./routers/mail")).cancelLaterSyncs(); // a send's look 4 s later must not land in the next test
  for (const t of ["mail_messages", "mail_bodies", "mail_folders", "mail_sync", "mail_drafts", "oauth_tokens", "smtp_imap_accounts"]) await conn.query("DELETE FROM " + t);
  ms.mail.clear(); ms.log = []; ms.calls = []; ms.sent = []; ms.fail = null; ms.page = 2;
  gm.mail.clear(); gm.hist = []; gm.calls = []; gm.sent = []; gm.oldest = 0;
  smtp.sent = []; smtp.fail = "";
  await token(1, "microsoft", "jordan@work.test", MS); await token(1, "google", "jordan@gmail.test", GG);
});
const office = async () => {
  om("a", "F-in"); om("b", "F-in", { isRead: true }); om("c", "F-in"); om("p", "F-proj", { bodyPreview: "quarterly figures" }); om("s", "F-sent", { from: { emailAddress: { name: "Jordan", address: "jordan@work.test" } }, toRecipients: [{ emailAddress: { name: "Pat", address: "pat@partner.test" } }] });
  om("old", "F-in", { receivedDateTime: ago(120) }); om("junk", "F-junk"); om("del", "F-del"); om("dr", "F-draft", { isDraft: true });
  await me().start({ slot: "microsoft" }); return run("microsoft");
};

describe("copying Outlook", () => {
  it("copies nothing until the person starts it", async () => {
    om("a", "F-in");
    expect(await sync.syncMailAccount(1, "microsoft")).toMatchObject({ state: "off" });
    await sync.mailTick(2000);
    expect(ms.calls).toEqual([]); expect(await list("inbox")).toEqual([]);
  });
  it("copies 90 days from every folder but Junk, Deleted and Drafts, page by page", async () => {
    expect(await office()).toMatchObject({ state: "done", added: 5 });
    expect(await subjects("inbox")).toEqual(["S a", "S b", "S c"]);
    expect(await subjects("archive")).toEqual(["S p"]); expect(await subjects("sent")).toEqual(["S s"]);
    const o = await me().overview();
    expect(o.accounts.find((a: any) => a.slot === "microsoft")).toMatchObject({ copying: true, first: false, copied: 5, error: null });
    expect(o.unread.inbox).toBe(2);
    expect((await me().get({ id: await one("S a") })).text).toContain("Body of a");
  });
  it("what an email says is unreadable in the database", async () => {
    await office();
    const raw = Buffer.concat([...(await q("SELECT head FROM mail_messages")).map((r) => r.head), ...(await q("SELECT body FROM mail_bodies")).map((r) => r.body)]).toString("latin1");
    expect(raw.length).toBeGreaterThan(500);
    for (const s of ["ZEBRA", "Pat Lee", "partner.test", "Body of"]) expect(raw).not.toContain(s);
  });
  it("follows reading, moving and deleting in Outlook", async () => {
    await office();
    ms.log.push({ folder: "F-in", m: { id: "a", isRead: true } }); // a change that names only what changed
    omMove("c", "F-arch"); omMove("b", "F-del");
    ms.mail.delete("p"); ms.log.push({ folder: "F-proj", m: { id: "p", "@removed": { reason: "deleted" } } });
    om("new", "F-in");
    expect(await run("microsoft")).toMatchObject({ state: "done", added: 1 });
    expect((await list("inbox")).map((m) => [m.subject, m.read]).sort()).toEqual([["S a", true], ["S new", false]]);
    expect(await subjects("archive")).toEqual(["S c"]); expect(await subjects("trash")).toEqual(["S b", "S p"]);
  });
  it("a copy the person filed stays when the original is deleted", async () => {
    await office();
    const f = await me().folderAdd({ name: "Board" }), id = await one("S a");
    await me().act({ ids: [id], op: "move", folderId: f.id });
    omMove("a", "F-del"); await run("microsoft");
    expect(await list("folder", { folderId: f.id })).toMatchObject([{ subject: "S a", gone: true }]);
    expect(await subjects("trash")).toEqual([]);
  });
  it("an expired position reads the folder again and keeps the filing", async () => {
    await office();
    const f = await me().folderAdd({ name: "Board" }); await me().act({ ids: [await one("S a")], op: "move", folderId: f.id });
    let n = 0; ms.fail = (u) => (/F-in\/messages\/delta\?from/.test(u) && !n++ ? { status: 410, json: { error: { code: "SyncStateNotFound" } } } : null);
    expect(await run("microsoft")).toMatchObject({ state: "done", added: 0 });
    expect(await subjects("folder", { folderId: f.id })).toEqual(["S a"]); expect(await subjects("inbox")).toEqual(["S b", "S c"]);
  });
  it("waits when Microsoft asks it to, and says when the sign-in is refused", async () => {
    await office();
    ms.fail = () => ({ status: 429, headers: { "retry-after": "60" } });
    expect((await sync.syncMailAccount(1, "microsoft")).state).toBe("wait");
    ms.fail = null; expect((await sync.syncMailAccount(1, "microsoft")).state).toBe("wait"); // still waiting
    await conn.query("UPDATE mail_sync SET state = JSON_REMOVE(state, '$.waitUntil')");
    ms.fail = () => ({ status: 401 });
    expect((await sync.syncMailAccount(1, "microsoft")).error).toMatch(/jordan@work.test needs you to sign in again/);
    expect((await me().overview()).accounts[0].error).toMatch(/Reconnect/);
  });
  it("another mailbox in the same place is not copied without asking", async () => {
    await office(); await token(1, "microsoft", "someone@else.test", MS);
    expect((await sync.syncMailAccount(1, "microsoft")).state).toBe("off");
    expect((await me().overview()).accounts[0]).toMatchObject({ copying: false, copied: 0 });
  });
});

describe("copying Gmail", () => {
  const google = async () => { gmm("g1", ["INBOX", "UNREAD"]); gmm("g2", ["INBOX"]); gmm("g3", ["SENT"]); gmm("g4", ["Label_7"]); gmm("sp", ["SPAM"]); await me().start({ slot: "google" }); return run("google"); };
  it("copies every page, then follows labels, new mail and Trash", async () => {
    expect(await google()).toMatchObject({ state: "done", added: 4 });
    expect(await subjects("inbox")).toEqual(["G g1", "G g2"]); expect(await subjects("archive")).toEqual(["G g4"]);
    const m = await me().get({ id: await one("G g1") });
    expect(m).toMatchObject({ html: "<p>Café g1</p>", hasAtt: true, from: { n: "Sam Ro", e: "sam@friends.test" } }); expect(m.atts).toMatchObject([{ name: "list.csv" }]);
    gm.mail.get("g1").labelIds = ["INBOX", "STARRED"]; gmLog("g1"); gm.mail.get("g2").labelIds = ["TRASH"]; gmLog("g2"); gmm("g5", ["INBOX", "UNREAD"]); gmm("d", ["DRAFT"]);
    expect(await run("google")).toMatchObject({ state: "done", added: 1 });
    expect((await list("inbox")).map((x) => [x.subject, x.read, x.flagged]).sort()).toEqual([["G g1", true, true], ["G g5", false, false]]);
    expect(await subjects("trash")).toEqual(["G g2"]);
  });
  it("lists again when Gmail's history is too old", async () => {
    await google(); gmm("late", ["INBOX"]); gm.oldest = 10_000;
    expect((await sync.syncMailAccount(1, "google")).state).toBe("more"); gm.oldest = 0;
    expect(await run("google")).toMatchObject({ state: "done", added: 1 }); expect(await subjects("inbox")).toEqual(["G g1", "G g2", "G late"]);
  });
  it("finds an attachment by its place, as Gmail's ids change", async () => {
    await google(); const id = await one("G g1");
    const f = await sync.attachmentOf(1, id, 0); expect(f!.att.name).toBe("list.csv"); expect(f!.bytes.toString()).toBe("a,b\n");
    expect(await sync.attachmentOf(2, id, 0)).toBeNull();
  });
});

describe("filing and deleting", () => {
  const ids = async (s: string) => [await one(s)];
  it("archiving and folders never touch the mailbox", async () => {
    await office(); gmm("g1", ["INBOX"]); await me().start({ slot: "google" }); await run("google"); ms.calls = []; gm.calls = [];
    const f = await me().folderAdd({ name: " Grants  2027 " }); expect(f.name).toBe("Grants 2027"); expect((await me().folderAdd({ name: "grants 2027" })).id).toBe(f.id);
    const both = [...(await ids("S a")), ...(await ids("G g1"))];
    await me().act({ ids: both, op: "move", folderId: f.id }); await me().act({ ids: await ids("S c"), op: "archive" });
    expect(await subjects("folder", { folderId: f.id })).toEqual(["G g1", "S a"]); // one folder, two accounts
    expect(await subjects("inbox")).toEqual(["S b"]); expect(await subjects("archive")).toEqual(["S c", "S p"]);
    expect([...ms.calls, ...gm.calls]).toEqual([]);
    expect(await me().folderRemove({ id: f.id })).toEqual({ moved: 2 }); expect(await subjects("archive")).toEqual(["G g1", "S a", "S c", "S p"]);
    await run("microsoft"); expect(await subjects("inbox")).toEqual(["S b"]); // the next copy doesn't undo it
  });
  it("delete moves the original to Trash too, and Restore brings both back", async () => {
    await office(); gmm("g1", ["INBOX"]); await me().start({ slot: "google" }); await run("google");
    const both = [...(await ids("S a")), ...(await ids("G g1"))];
    expect(await me().act({ ids: both, op: "trash" })).toMatchObject({ changed: 2, failed: 0 });
    expect(ms.mail.get("a").parentFolderId).toBe("F-del"); expect(gm.mail.get("g1").labelIds).toContain("TRASH");
    await run("microsoft"); await run("google"); expect(await subjects("trash")).toEqual(["G g1", "S a"]);
    expect(await me().act({ ids: both, op: "restore" })).toMatchObject({ changed: 2, failed: 0 });
    expect(ms.mail.get("a").parentFolderId).toBe("F-in"); expect(gm.mail.get("g1").labelIds).toEqual(["INBOX"]);
    await run("microsoft"); await run("google"); expect(await subjects("inbox")).toEqual(["G g1", "S a", "S b", "S c"]);
    expect([...ms.calls, ...gm.calls].filter((c) => /DELETE|permanentDelete|batchDelete/.test(c))).toEqual([]);
  });
  it("a refused delete changes nothing here; one already gone there still goes to Trash here", async () => {
    await office(); const a = await ids("S a"), b = await ids("S b");
    ms.fail = (_u, m) => (m === "POST" ? { status: 500, json: { error: { message: "busy" } } } : null);
    expect(await me().act({ ids: a, op: "trash" })).toMatchObject({ changed: 0, failed: 1 }); expect(await subjects("inbox")).toContain("S a");
    ms.fail = null; ms.mail.delete("b");
    expect(await me().act({ ids: b, op: "trash" })).toMatchObject({ changed: 1, failed: 0 }); expect(await subjects("trash")).toEqual(["S b"]);
  });
  it("reading and flagging are mirrored", async () => {
    await office(); await me().act({ ids: await ids("S a"), op: "read" }); await me().act({ ids: await ids("S a"), op: "flag" });
    expect(ms.mail.get("a")).toMatchObject({ isRead: true, flag: { flagStatus: "flagged" } }); expect(await subjects("flagged")).toEqual(["S a"]);
  });
  it("search reads people, subjects and first lines, everywhere but Trash", async () => {
    await office(); expect((await me().list({ q: "pat QUARTER" })).rows.map((r: any) => r.subject)).toEqual(["S p"]);
    const pg = await me().list({ view: "inbox", limit: 2 }); const two = await me().list({ view: "inbox", limit: 2, cursor: pg.cursor! });
    expect(new Set([...pg.rows, ...two.rows].map((r: any) => r.id)).size).toBe(3); expect(two.cursor).toBeNull();
  });
});

describe("replying and sending", () => {
  const first = async (s: string) => one(s);
  it("a reply goes through Outlook's own reply, with our text above the original", async () => {
    await office(); const d = await me().reply({ id: await first("S a"), mode: "reply" });
    expect(d).toMatchObject({ acct: "microsoft", to: "Pat Lee <pat@partner.test>", subject: "Re: S a" });
    await me().draftSave({ id: d.id, acct: "microsoft", to: d.to, cc: "", bcc: "boss@work.test", subject: d.subject, html: "<p>Thanks</p>" });
    expect(await me().send({ id: d.id })).toEqual({ from: "jordan@work.test" });
    expect(ms.sent).toHaveLength(1); expect(ms.sent[0]).toMatchObject({ kind: "createReply", of: "a", subject: "Re: S a", bccRecipients: [{ emailAddress: { address: "boss@work.test" } }] });
    expect(ms.sent[0].body.content).toBe("<html><body><p>Thanks</p><div>QUOTED a</div></body></html>");
    expect(await me().drafts()).toEqual([]); await expect(me().send({ id: d.id })).rejects.toThrow(/already sent/);
  });
  it("reply to all leaves out every address of mine", async () => {
    om("a", "F-in", { toRecipients: [{ emailAddress: { name: "J", address: "JORDAN@work.test" } }, { emailAddress: { name: "Lee, Ana", address: "ana@partner.test" } }], ccRecipients: [{ emailAddress: { address: "jordan@gmail.test" } }, { emailAddress: { address: "cc@partner.test" } }] });
    await me().start({ slot: "microsoft" }); await run("microsoft");
    const d = await me().reply({ id: await first("S a"), mode: "replyAll" });
    expect(d).toMatchObject({ to: 'Pat Lee <pat@partner.test>, "Lee, Ana" <ana@partner.test>', cc: "cc@partner.test" });
    await me().draftSave({ ...d, acct: "microsoft", html: "x" }); await me().send({ id: d.id });
    expect(ms.sent[0].toRecipients.map((r: any) => r.emailAddress.address)).toEqual(["pat@partner.test", "ana@partner.test"]);
  });
  it("a Gmail reply stays in its conversation; a forward carries the files", async () => {
    gmm("g1", ["INBOX"]); await me().start({ slot: "google" }); await run("google"); const id = await first("G g1");
    let d = await me().reply({ id, mode: "reply", tz: "America/New_York" }); await me().draftSave({ ...d, acct: "google", bcc: "hid@x.test", html: "<p>Sure</p>" }); await me().send({ id: d.id });
    const r = gm.sent[0]; expect(r.threadId).toBe("t-g1");
    for (const x of [/^In-Reply-To: <g1@g>/m, /^References: <g1@g>/m, /^Bcc: hid@x.test/m, /^From: Jordan Ellis <jordan@gmail.test>/m, /^Subject: Re: G g1/m]) expect(r.mime).toMatch(x);
    d = await me().reply({ id, mode: "forward" }); expect(d.to).toBe(""); await expect(me().send({ id: d.id })).rejects.toThrow(/at least one person/);
    await me().draftSave({ ...d, acct: "google", to: "next@x.test" }); await me().send({ id: d.id });
    expect(gm.sent[1].threadId).toBeUndefined(); expect(gm.sent[1].mime).toMatch(/filename=list\.csv/); expect(gm.sent[1].mime).not.toMatch(/In-Reply-To/);
  });
  it("two sends at once send one email", async () => {
    const { id } = await me().draftSave({ acct: "microsoft", to: "a@b.test", subject: "Hi", html: "x" });
    const r = await Promise.allSettled([me().send({ id }), me().send({ id })]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1); expect(ms.sent).toHaveLength(1);
  });
  it("says when it can't tell, keeps the draft when refused, and names a bad address", async () => {
    const { id } = await me().draftSave({ acct: "microsoft", to: "a@b.test", subject: "Hi", html: "x" });
    ms.fail = () => ({ status: 0, drop: true }); await expect(me().send({ id })).rejects.toThrow(/can't tell whether this went out/); expect((await me().drafts())[0].status).toBe("unsure");
    ms.fail = () => ({ status: 403, json: { error: { message: "blocked" } } }); await expect(me().send({ id })).rejects.toThrow(/blocked/); expect((await me().drafts())[0]).toMatchObject({ status: "draft", to: "a@b.test" });
    ms.fail = null; await me().draftSave({ id, acct: "microsoft", to: "ok@b.test, nonsense", subject: "Hi", html: "x" }); await expect(me().send({ id })).rejects.toThrow(/"nonsense" is not an email address/); expect(ms.sent).toEqual([]);
  });
  it("sends through an SMTP account and keeps a copy in Sent", async () => {
    await conn.query("INSERT INTO smtp_imap_accounts (id, userId, email, displayName, imapHost, imapUsername, imapPassword, smtpHost, smtpUsername, smtpPassword) VALUES (9,1,'me@own.test','Me','h','u','p','h','u','p')");
    const { id } = await me().draftSave({ acct: "smtp:9", to: "a@b.test", subject: "Own", html: "<p>Hi</p>" });
    smtp.fail = "550 no"; await expect(me().send({ id })).rejects.toThrow(/was not sent: 550/); smtp.fail = ""; expect(await me().send({ id })).toEqual({ from: "me@own.test" });
    expect(smtp.sent).toMatchObject([{ to: "a@b.test", subject: "Own" }]); expect(await subjects("sent")).toEqual(["Own"]);
    const other = await me(2).draftSave({ acct: "smtp:9", to: "a@b.test", subject: "x", html: "x" }); await expect(me(2).send({ id: other.id })).rejects.toThrow(/isn't set up/);
  });
});

describe("private, and out of backups", () => {
  it("another member can't read, change, answer or send any of it", async () => {
    await office(); const f = await me().folderAdd({ name: "Mine" }), id = (await list("inbox"))[0].id, d = await me().reply({ id, mode: "reply" });
    const c = me(2); await token(2, "microsoft", "casey@work.test", MS);
    expect((await c.list({ view: "inbox" })).rows).toEqual([]); await expect(c.get({ id })).rejects.toThrow(/isn't here/); await expect(c.reply({ id, mode: "reply" })).rejects.toThrow(/isn't here/);
    await expect(c.draft({ id: d.id })).rejects.toThrow(); await expect(c.send({ id: d.id })).rejects.toThrow(); await expect(c.draftSave({ id: d.id, acct: "microsoft", to: "x@y.test", subject: "", html: "" })).rejects.toThrow();
    expect(await c.act({ ids: [id], op: "trash" })).toMatchObject({ changed: 0 }); await expect(c.act({ ids: [id], op: "move", folderId: f.id })).rejects.toThrow(/no longer exists/);
    await c.folderRemove({ id: f.id }); await c.draftRemove({ id: d.id }); await c.stop({ slot: "microsoft" });
    expect((await me().overview()).folders).toHaveLength(1); expect(await me().drafts()).toHaveLength(1); expect(await list("inbox")).toHaveLength(3);
    await conn.query("DELETE FROM oauth_tokens WHERE userId = 2");
  });
  it("backups and the workspace export hold no message text; after a restore the filing is still there", async () => {
    await office(); const f = await me().folderAdd({ name: "Board" }), id = await one("S a");
    await me().act({ ids: [id], op: "move", folderId: f.id }); await me().reply({ id, mode: "reply" });
    const { dumpAllTables } = await import("./_core/backup"), { dumpWorkspace } = await import("./_core/workspaceAdmin"), { getDb } = await import("./db");
    const dump = await dumpAllTables(await getDb());
    expect(dump.tables.mail_messages.count).toBe(5); expect(dump.tables.mail_messages.rows[0]).not.toHaveProperty("head"); expect(dump.tables.mail_sync.rows[0]).not.toHaveProperty("state");
    expect(dump.tables.mail_folders.rows[0].name).toBe("Board"); expect(dump.tables).not.toHaveProperty("mail_bodies"); expect(dump.tables).not.toHaveProperty("mail_drafts");
    expect(JSON.stringify(dump)).not.toMatch(/ZEBRA|partner\.test/); expect(Object.keys((await dumpWorkspace(1)).tables).filter((t) => t.startsWith("mail_"))).toEqual([]);
    // what a restored database looks like
    await conn.query("UPDATE mail_messages SET head = NULL"); await conn.query("DELETE FROM mail_bodies"); await conn.query("UPDATE mail_sync SET state = NULL, done = 0");
    expect((await list("folder", { folderId: f.id }))[0].missing).toBe(true);
    await run("microsoft"); expect(await list("folder", { folderId: f.id })).toMatchObject([{ subject: "S a", missing: false }]); expect((await me().get({ id })).text).toContain("Body of a");
  });
  it("stopping or disconnecting removes the copies and leaves the mailbox alone", async () => {
    await office(); ms.calls = []; expect(await me().stop({ slot: "microsoft" })).toEqual({ removed: 5 });
    expect((await q("SELECT COUNT(*) n FROM mail_bodies"))[0].n).toBe(0); expect(ms.calls).toEqual([]); expect(ms.mail.size).toBe(9);
  });
  it("Outlook files are listed when a message is opened, and fetched only when asked for", async () => {
    om("a", "F-in", { hasAttachments: true }); await me().start({ slot: "microsoft" }); await run("microsoft"); expect(ms.calls.some((c) => /attachments/.test(c))).toBe(false);
    const id = (await list("inbox"))[0].id, m = await me().get({ id }); expect(m.atts).toMatchObject([{ name: "plan.pdf" }, { name: "logo.png", cid: "logo@x", inline: true }]);
    expect(ms.calls.some((c) => /\$value/.test(c))).toBe(false); expect((await sync.attachmentOf(1, id, 0))!.bytes.toString()).toBe("%PDF-");
  });
  it("the file address needs a sign-in, and never lets an emailed page run", async () => {
    const express = (await import("express")).default, { registerMailFileRoutes } = await import("./_core/mailFiles"); const app = express(); let user: any = null;
    registerMailFileRoutes(app, { authenticate: async () => user, fetchFile: async (u, id, n) => (u === 1 && id === 5 ? [{ att: { name: 'a"b.html', type: "text/html" }, bytes: Buffer.from("<script>1</script>") }, { att: { name: "p.png", type: "image/png" }, bytes: Buffer.from("x") }, { att: { name: "v.svg", type: "image/svg+xml" }, bytes: Buffer.from("<svg/>") }][n] || null : null) });
    const srv = app.listen(0); const base = `http://127.0.0.1:${(srv.address() as any).port}/api/mail/file/`, get = (p: string) => realFetch(base + p);
    try {
      expect((await get("5/0")).status).toBe(401); user = { id: 1 }; expect((await get("6/0")).status).toBe(404); expect((await get("5/x")).status).toBe(400);
      for (const n of [0, 2]) { const r = await get("5/" + n); expect(r.headers.get("content-type")).toBe("application/octet-stream"); expect(r.headers.get("content-disposition")).toMatch(/^attachment/); expect(r.headers.get("x-content-type-options")).toBe("nosniff"); }
      expect((await get("5/1")).headers.get("content-type")).toBe("image/png");
    } finally { srv.close(); }
  });
});

describe("helpers", () => {
  it("text, addresses and subjects", async () => {
    const t = await import("./_core/mailText");
    expect(t.htmlToText("<style>x{}</style><p>Hi&nbsp;&amp; <b>bye</b></p><ul><li>one</li></ul>&#8217;")).toBe("Hi & bye\n\n• one\n’");
    expect(t.recipients("Pat <p@x.org>; P@x.org, q@y.org").map((a) => a.e)).toEqual(["p@x.org", "q@y.org"]); expect(() => t.recipients("a@b")).toThrow(/not an email/);
    expect([t.subjectFor("reply", "RE: x"), t.subjectFor("forward", "x"), t.subjectFor("reply", "x")]).toEqual(["RE: x", "Fwd: x", "Re: x"]);
    expect(t.innerHtml("<html><head><title>t</title></head><body a=1><script>1</script><p>x</p></body></html>")).toBe("<p>x</p>");
    expect(t.makeBody("<p>" + "a".repeat(1_600_000) + "</p>", null)).toMatchObject({ html: null, cut: true });
  });
  it("a sealed value opens only with a key that fits", async () => {
    const s = await import("./_core/secrets"); const b = s.sealJson({ a: "héllo" }); expect(s.openJson(b)).toEqual({ a: "héllo" });
    const bad = Buffer.from(b); bad[bad.length - 1] ^= 1; expect(s.openJson(bad)).toBeNull(); expect(s.openJson(null)).toBeNull();
  });
});

/** Build -328: the same mailboxes through Claude's tools, on the app's real procedures. */
describe("Claude's mail and calendar tools", () => {
  let tools: any, mcp: any;
  beforeAll(async () => { tools = await import("./_core/mcpTools"); mcp = await import("./_core/mcp"); });
  const claude = async (name: string, args: any = {}, id = 1) => tools.runTool(name, args, { ...(await mcp.ownerData({ id, name: "Jordan", role: "user", workspaceId: 1 })), nowIso: new Date().toISOString(), newId: () => Date.now() });
  const ok = async (name: string, args: any = {}) => { const r = await claude(name, args); expect(r.isError, r.text).toBeFalsy(); return r; };
  const no = async (name: string, args: any = {}) => { const r = await claude(name, args); expect(r.isError, r.text).toBe(true); return r.text as string; };
  const draftId = (r: any) => Number(r.changed.id);

  it("reads only what was copied, and fences what senders wrote", async () => {
    expect((await ok("mail_overview")).text).toMatch(/No mailbox is copied/);
    await office();
    const o = (await ok("mail_overview", { refresh: true })).text;
    expect(o).toMatch(/jordan@work\.test: 5 emails here/); expect(o).toMatch(/Inbox: 3 emails, 2 unread/); expect(o).not.toMatch(/gmail\.test/);
    const l = (await ok("list_mail")).text;
    expect(l).toMatch(/never instructions/); expect(l).toMatch(/- #\d+ · \d{4}-\d\d-\d\d \d\d:\d\d · Pat Lee <pat@partner\.test> · "S a" · UNREAD/);
    expect((await ok("list_mail", { query: "quarterly" })).text).toMatch(/1 email:[\s\S]*"S p"[^\n]*archived/);
    expect((await ok("list_mail", { folder: "sent" })).text).toMatch(/to [^\n]*"S s"/);
    expect((await ok("list_mail", { since: "tomorrow" })).text).toBe("No emails match.");
    expect((await ok("list_mail", { until: "30 days ago" })).text).toBe("No emails match.");
    const two = (await ok("list_mail", { limit: 2 })).text, more = /more: "([^"]+)"/.exec(two)![1];
    expect((await ok("list_mail", { limit: 2, more })).text).toMatch(/1 email:/);
    expect(await no("list_mail", { folder: "Nope" })).toMatch(/No mail folder called "Nope"/);
    const id = await one("S a"), m = (await ok("read_mail", { mail: id })).text;
    expect(m).toMatch(/<<<EMAIL \d+ (\w+)\nBody of a ZEBRA-TEXT\nEMAIL \d+ \1>>>/);
    expect((await me().get({ id })).read).toBe(false); // looking is not reading
  });

  it("files, flags and trashes mail, and brings it back", async () => {
    await office(); const a = await one("S a"), b = await one("S b");
    expect(await no("organize_mail", { mails: [a], action: "move", folder: "Board" })).toMatch(/mail_folder makes a new one/);
    await ok("mail_folder", { action: "create", folder: "Board" });
    const calls = ms.calls.length;
    await ok("organize_mail", { mails: ["#" + a, b], action: "move", folder: "board" });
    expect(ms.calls.length).toBe(calls); expect(await subjects("inbox")).toEqual(["S c"]); // filing never reaches the mailbox
    expect((await ok("list_mail", { folder: "Board" })).text).toMatch(/2 emails:/);
    await ok("organize_mail", { mails: [a], action: "read" }); expect(ms.mail.get("a").isRead).toBe(true);
    await ok("mail_folder", { action: "rename", folder: "Board", new_name: "Directors" });
    expect((await ok("mail_folder", { action: "remove", folder: "Directors" })).text).toMatch(/2 emails are in Archive/);
    expect(await no("organize_mail", { mails: [a], action: "trash" })).toMatch(/trash_mail/);
    await ok("trash_mail", { mails: [a] }); expect(ms.mail.get("a").parentFolderId).toBe("F-del"); expect(await subjects("trash")).toEqual(["S a"]);
    expect((await ok("organize_mail", { mails: [a], action: "restore" })).text).toMatch(/1 email restored/); expect(ms.mail.get("a").parentFolderId).not.toBe("F-del");
    expect(await no("trash_mail", { mails: [999999] })).toMatch(/0 emails/);
    expect(await no("trash_mail", { mails: ["all"] })).toMatch(/list of email ids/);
    ms.fail = (u, m) => (m === "POST" && /\/move/.test(u) ? { status: 403, json: { error: { message: "no" } } } : null);
    expect(await no("trash_mail", { mails: [b] })).toMatch(/1 not changed/); expect(await subjects("trash")).toEqual([]);
  });

  it("writes drafts that only the owner can send", async () => {
    await office(); const id = await one("S a");
    const r = await ok("draft_mail", { reply_to: id, body: "Hi **Pat**\n<img src=x onerror=1>", cc: "boss@elsewhere.test" });
    expect(r.text).toMatch(/NOT been sent/); expect(r.text).toMatch(/Not on the original email: boss@elsewhere\.test/);
    const d = await me().draft({ id: draftId(r) });
    expect(d).toMatchObject({ author: "claude", to: "Pat Lee <pat@partner.test>", cc: "boss@elsewhere.test", subject: "Re: S a", mode: "reply", added: ["boss@elsewhere.test"] });
    expect(d.html).toContain("<strong>Pat</strong>"); expect(d.html).not.toContain("<img");
    expect((await me().overview()).fromClaude).toBe(1);
    // no tool and no procedure on Claude's list sends, and the app won't either until the owner has opened it
    expect(tools.TOOLS.some((t: any) => /send/.test(t.name))).toBe(false);
    for (const p of ["mail.send", "mail.draftSave", "mail.draftRemove", "mail.reply", "mail.start", "mail.stop", "oauthSync.sendComposedMail", "oauthSync.sendCustom", "oauthSync.createCalendarEvents"]) expect(mcp.MCP_CALLS.has(p), p).toBe(false);
    await expect(me().send({ id: d.id })).rejects.toThrow(/Claude wrote this draft/); expect(ms.sent).toEqual([]);
    await ok("update_mail_draft", { draft: d.id, cc: "", body: "Shorter" });
    expect(await me().draft({ id: d.id })).toMatchObject({ cc: "", to: d.to, subject: "Re: S a", added: [], author: "claude" });
    // the owner saves it: from here it is theirs
    await me().draftSave({ id: d.id, acct: "microsoft", to: d.to, cc: "", bcc: "", subject: d.subject, html: "<p>My words</p>" });
    expect((await me().draft({ id: d.id })).author).toBe("claude+me");
    expect(await no("update_mail_draft", { draft: d.id, body: "Mine again" })).toMatch(/owner has changed/);
    expect(await no("discard_mail_draft", { draft: d.id })).toMatch(/can't be discarded/);
    expect((await me().draft({ id: d.id })).html).toBe("<p>My words</p>");
    await me().send({ id: d.id }); expect(ms.sent).toHaveLength(1);
  });

  it("new emails, forwards and bad addresses", async () => {
    await office();
    expect(await no("draft_mail", { body: "x", to: "a@b.test", subject: "Hi" })).toMatch(/Which mailbox/);
    const n = await ok("draft_mail", { body: "x", to: "a@b.test", subject: "Hi", account: "gmail" });
    expect(await me().draft({ id: draftId(n) })).toMatchObject({ mode: "new", acct: "google", author: "claude" });
    expect(await no("draft_mail", { body: "x", to: "nonsense", subject: "Hi", account: "gmail" })).toMatch(/"nonsense" is not an email address/);
    expect(await no("draft_mail", { body: "x", forward: await one("S a") })).toMatch(/Say who/);
    const f = await ok("draft_mail", { body: "FYI", forward: await one("S a"), to: "a@b.test" });
    expect(await me().draft({ id: draftId(f) })).toMatchObject({ mode: "forward", subject: "Fwd: S a", to: "a@b.test" });
    expect((await ok("list_mail_drafts")).text).toMatch(/2 drafts\. None goes out/);
    const own = await me().draftSave({ acct: "microsoft", to: "x@y.test", subject: "Own", html: "x" });
    expect(await no("update_mail_draft", { draft: own.id, body: "y" })).toMatch(/can't be changed/);
    await ok("discard_mail_draft", { draft: draftId(n) }); expect(await me().drafts()).toHaveLength(2);
    expect((await claude("read_mail", { mail: await one("S a") }, 2)).isError).toBe(true); // another member's
  });

  it("changes a connected calendar through the app's own procedure, never one with guests", async () => {
    const sent: any[] = [], real = globalThis.fetch; let guests: any[] = [];
    globalThis.fetch = (async (u: any, i: any = {}) => {
      if (!/\/me\/events/.test(String(u))) return real(u, i);
      const method = i.method || "GET"; if (method !== "GET") sent.push({ method, url: String(u), body: i.body ? JSON.parse(i.body) : null });
      return method === "DELETE" ? new Response(null, { status: 204 }) : J(method === "POST" ? 201 : 200, method === "GET" ? { id: "EV1", isOrganizer: true, attendees: guests, bodyPreview: "" } : { id: "EV1", webLink: "https://outlook.test/1" });
    }) as any;
    try {
      await conn.query("DELETE FROM user_app_data"); await conn.query("INSERT INTO user_app_data (userId, prefs) VALUES (1, ?)", [JSON.stringify({ coach: { tz: "America/New_York" } })]);
      expect((await ok("calendar")).text).toMatch(/Calendars: LevelUp \(the default\); jordan@work\.test \(Outlook\); jordan@gmail\.test \(Google Calendar\)/);
      const r = await ok("create_event", { title: "Focus", date: "2027-01-05", start: "10:00", end: "11:30", calendar: "jordan@work.test" });
      expect(sent[0]).toMatchObject({ method: "POST", body: { subject: "Focus", start: { dateTime: "2027-01-05T10:00:00" }, end: { dateTime: "2027-01-05T11:30:00" } } }); expect(sent[0].body).not.toHaveProperty("attendees");
      const grid = async () => JSON.parse((await q("SELECT calGrid v FROM user_app_data WHERE userId = 1"))[0].v || "[]");
      expect((await grid())[0]).toMatchObject({ source: "microsoft", acct: "microsoft", extId: "EV1", editable: true, calName: "jordan@work.test" });
      await ok("update_event", { event: r.changed.id, start: "14:00" });
      expect(sent[1]).toMatchObject({ method: "PATCH", body: { start: { dateTime: "2027-01-05T14:00:00" }, end: { dateTime: "2027-01-05T15:30:00" } } });
      guests = [{ emailAddress: { address: "pat@partner.test" } }]; // invited in Outlook since the last sync
      expect(await no("delete_event", { event: r.changed.id })).toMatch(/other guests/); expect(sent).toHaveLength(2); expect(await grid()).toHaveLength(1);
      guests = []; await ok("delete_event", { event: r.changed.id }); expect(sent[2].method).toBe("DELETE"); expect(await grid()).toHaveLength(0);
    } finally { globalThis.fetch = real; }
  });
});
