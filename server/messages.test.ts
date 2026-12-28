/**
 * Team updates and messages (build -354).
 *
 * Runs on a REAL MySQL with every migration applied, through the app's own procedures: who can read
 * and write in a task's conversation, what a status update does (requests, rhythm, hand-off, Done),
 * that direct and group messages belong to the people in them, and what goes out by push and email.
 * Pushes and emails are caught here; nothing reaches the network.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import path from "path";
import crypto from "crypto";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { cleanBody, nextDue } from "./_core/chatStore";
import { _chat, _forgetOpen, delegateReplied, inQuietHours, sentence } from "./_core/chatEvents";
import { _chatMail, askForUpdates, emailUnread, unreadEmail } from "./_core/chatJob";

vi.hoisted(() => {
  process.env.JWT_SECRET ||= "messages-test-secret-0123456789abcdef";
  process.env.SECRETS_KEY ||= "messages-test-secrets-key-0123456789";
});
vi.setConfig({ testTimeout: 120_000, hookTimeout: 600_000 });
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: async () => { throw new Error("mail is disabled in this test"); }, close() {} }) } }));
const CI_URL = process.env.DATABASE_URL || "";
const DB_NAME = "levelup_msg_" + crypto.randomBytes(4).toString("hex");

describe("messages (pure)", () => {
  it("the next update is due a rhythm later, never on a weekend", () => {
    expect(nextDue("2026-12-28", 1)).toBe("2026-12-29"); // Monday → Tuesday
    expect(nextDue("2027-01-01", 1)).toBe("2027-01-04"); // Friday → Monday
    expect(nextDue("2026-12-28", 7)).toBe("2027-01-04");
    expect(nextDue("2026-12-28", 0)).toBeNull();
  });
  it("text is kept as typed, without control characters, and never looks encrypted", () => {
    expect(cleanBody("  a\r\nb\u0000c\t ")).toBe("a\nbc");
    expect(cleanBody("enc:v1:AAAA")).toBe(" enc:v1:AAAA");
  });
  it("quiet hours run on the person's own clock, across midnight", () => {
    const p = { coach: { tz: "America/New_York" }, notifications: { quietHours: true, quietStart: "22:00", quietEnd: "07:00" } };
    expect(inQuietHours(p, new Date("2026-12-28T04:00:00Z"))).toBe(true);  // 23:00
    expect(inQuietHours(p, new Date("2026-12-28T17:00:00Z"))).toBe(false); // 12:00
    expect(inQuietHours({}, new Date("2026-12-28T04:00:00Z"))).toBe(false);
  });
  it("an email quotes task updates, only announces direct messages, and escapes what people typed", () => {
    const task = unreadEmail([{ threadId: 4, kind: "task", title: "Plan <b>", lines: [{ name: "Ari", text: sentence({ kind: "status", body: "nearly <i>there</i>", data: { health: "at_risk", date: "2027-01-05" } }) }], more: 0 }], 1);
    expect(task.subject).toBe("Ari on “Plan <b>”");
    expect(task.html).toContain("says it is at risk, expected Jan 5: nearly &lt;i&gt;there&lt;/i&gt;");
    expect(task.html).not.toContain("<i>there");
    const dm = unreadEmail([{ threadId: 5, kind: "direct", title: "", lines: [{ name: "Ari", text: "the secret plan" }], more: 1 }], 2);
    expect(dm.subject).toBe("Ari sent you a message");
    expect(dm.html).toContain("2 new messages");
    expect(dm.html).not.toContain("secret plan");
  });
});

type Member = { id: number; openId: string; email: string; name: string; ws: number };
describe("messages on a real database", () => {
  const P: Record<string, Member> = {};
  let conn: mysql.Connection, mem: any = null, appRouter: any, createContext: any, sdk: any;
  let pushes: Array<{ to: number; title: string; body: string; url: string }> = [], mails: any[] = [];
  const q = async (s: string, p: any[] = []) => (await conn.query(s, p))[0] as any[];

  async function as(m: Member) {
    const { COOKIE_NAME } = await import("@shared/const");
    const headers: any = { host: "levelup.test", "x-forwarded-proto": "https", cookie: `${COOKIE_NAME}=${await sdk.createSessionToken(m.openId, { name: m.name })}` };
    const req: any = { headers, protocol: "https", secure: true, hostname: "levelup.test", query: {}, socket: { remoteAddress: "127.0.0.1" }, ip: "127.0.0.1", get: (h: string) => headers[h.toLowerCase()] };
    return appRouter.createCaller(await createContext({ req, res: { cookie() {}, clearCookie() {}, setHeader() {}, getHeader() {} } as any }));
  }
  async function addMember(key: string, ws: number, name: string, role: "user" | "admin"): Promise<Member> {
    const email = `${key.toLowerCase()}@corp.test`, openId = `email:${email}`;
    await conn.query("INSERT INTO users (openId, name, email, loginMethod, role, workspaceId, passwordHash) VALUES (?,?,?,?,?,?,?)", [openId, name, email, "email", role, ws, "x"]);
    const [row] = await q("SELECT id FROM users WHERE openId = ?", [openId]);
    return (P[key] = { id: Number(row.id), openId, email, name, ws });
  }
  let nextId = 9000;
  /** A task of `owner`, assigned to these people, as the owner's browser saves it. */
  async function task(owner: Member, to: Member[], extra: any = {}): Promise<{ ownerUserId: number; taskId: string }> {
    const id = ++nextId;
    const raw = { id, title: `Task ${id}`, status: "In Progress", ...(to.length ? { assignees: to.map((m) => m.id), assigneeNames: to.map((m) => m.name), primaryAssigneeId: to[0].id } : {}), ...extra };
    await (await as(owner)).appData.syncEntity({ kind: "tasks", deletes: [], upserts: [{ id: String(id), raw: JSON.stringify(raw) }] });
    // the "assigned to you" push goes out after the save has returned: let it land here, not in the test's own count
    for (let i = 0; i < 80 && !to.filter((m) => m.id !== owner.id).every((m) => pushes.some((p) => p.to === m.id && String(p.title).includes(String(id)))); i++) await new Promise((r) => setTimeout(r, 25));
    return { ownerUserId: owner.id, taskId: String(id) };
  }
  const settle = async (f: () => Promise<boolean>) => { for (let i = 0; i < 100; i++) { if (await f()) return; await new Promise((r) => setTimeout(r, 25)); } throw new Error("never happened"); };
  const no = async (p: Promise<unknown>, re: RegExp) => expect(await p.then(() => "it worked", (e) => String(e.message))).toMatch(re);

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
    process.env.DATABASE_URL = url;
    conn = await mysql.createConnection({ uri: url });
    ({ appRouter } = await import("./routers"));
    ({ createContext } = await import("./_core/context"));
    ({ sdk } = await import("./_core/sdk"));
    await addMember("boss", 1, "Avery Alpha", "admin");
    await addMember("ari", 1, "Ari Alpha", "user");
    await addMember("ada", 1, "Ada Alpha", "user");
    await addMember("adm", 1, "Alex Admin", "admin");
    const { ensureWorkspaceBootstrap, invalidateWorkspace } = await import("./_core/workspace");
    await ensureWorkspaceBootstrap();
    const wsB = (await (await import("./_core/workspaceAdmin")).createWorkspace({ name: "Beta Corp", createdBy: P.boss.id })).id;
    await addMember("other", wsB, "Blake Beta", "admin");
    await conn.query("UPDATE workspaces SET ownerUserId = ? WHERE id = ?", [P.other.id, wsB]);
    invalidateWorkspace();
    _chat.enabled = true;
    _chat.push = async (to, p) => { pushes.push({ to, ...p }); };
    _chatMail.send = async (p: any) => { mails.push(p); return true; };
  });
  beforeEach(async () => { pushes = []; mails = []; _forgetOpen(); await conn.query("DELETE FROM rate_limits"); (await import("./_core/rateLimit"))._resetRateLimits(); });
  afterAll(async () => {
    _chat.enabled = false; _chat.push = null; _chatMail.send = null;
    try { const { getDb } = await import("./db"); const d: any = await getDb(); await (d?.$client as any)?.end?.(); } catch { /* */ }
    if (CI_URL) await conn?.query("DROP DATABASE `" + DB_NAME + "`").catch(() => {});
    await conn?.end().catch(() => {});
    if (mem) await mem.stop();
  });

  it("assigning a task tells the teammate, once", async () => {
    const t = await task(P.ari, [P.ada]);
    const ada = await as(P.ada);
    await settle(async () => pushes.length > 0);
    expect(pushes[0]).toMatchObject({ to: P.ada.id, title: `Task ${t.taskId}`, body: "Ari Alpha assigned this to you" });
    const l = await ada.messages.list();
    expect(l.unread).toBe(1);
    expect(l.threads[0]).toMatchObject({ kind: "task", taskId: t.taskId, taskOwnerId: P.ari.id, unread: 1, last: { kind: "event" } });
    // saving it again says nothing more
    await (await as(P.ari)).appData.syncEntity({ kind: "tasks", deletes: [], upserts: [{ id: t.taskId, raw: JSON.stringify({ id: Number(t.taskId), title: "Renamed", status: "In Progress", assignees: [P.ada.id] }) }] });
    await new Promise((r) => setTimeout(r, 150));
    expect((await ada.messages.list()).unread).toBe(1);
    expect((await ada.messages.list()).threads[0].title).toBe("Renamed");
  });

  it("a teammate reports how it is going and asks; the owner answers", async () => {
    const t = await task(P.ari, [P.ada]);
    const ari = await as(P.ari), ada = await as(P.ada);
    await settle(async () => (await ada.messages.list()).threads.some((x: any) => x.taskId === t.taskId));
    pushes = [];
    const a = await ada.messages.post({ target: t, kind: "status", health: "at_risk", date: "2027-01-08", text: "Waiting on the numbers" });
    expect(a.messages.at(-1)).toMatchObject({ kind: "status", userId: P.ada.id, body: "Waiting on the numbers", data: { health: "at_risk", date: "2027-01-08" } });
    // (the "assigned to you" push to Ada may still be on its way: only the owner's count here)
    const toAri = () => pushes.filter((p) => p.to === P.ari.id);
    await settle(async () => toAri().length > 0);
    await new Promise((r) => setTimeout(r, 100));
    expect(toAri()).toHaveLength(1);
    expect(toAri()[0]).toMatchObject({ to: P.ari.id, body: "Ada Alpha says it is at risk, expected Jan 8: Waiting on the numbers" });
    const ask = await ada.messages.post({ target: t, kind: "question", text: "Which client is this for?" });
    const mine = (await ari.messages.list()).threads.find((x: any) => x.taskId === t.taskId);
    expect(mine).toMatchObject({ unread: 2, open: 1, health: { health: "at_risk", date: "2027-01-08" }, task: { done: false } });
    // the asker can't answer it themselves by writing on; the owner's reply closes it
    await ada.messages.post({ target: t, text: "Sorry, one more thing", replyTo: ask.posted });
    expect((await ari.messages.open({ target: t })).open).toHaveLength(1);
    const r = await ari.messages.post({ target: { threadId: mine.id }, text: "The harbour project", replyTo: ask.posted });
    expect(r.open).toHaveLength(0);
    expect(r.messages.find((m: any) => m.id === ask.posted).data).toMatchObject({ open: false, answeredBy: P.ari.id });
    // reading clears the badge, and only one's own
    const seen = await ari.messages.read({ threadId: mine.id, lastId: r.posted });
    expect((await ari.messages.list()).threads.find((x: any) => x.id === mine.id).unread).toBe(0);
    expect(typeof seen.unread).toBe("number");
    expect((await ada.messages.list()).threads.find((x: any) => x.id === mine.id).unread).toBeGreaterThan(0);
  });

  it("only who can see the task can read or write; the workspace owner can, an admin and another workspace can't", async () => {
    const t = await task(P.ari, [P.ada]);
    await (await as(P.ada)).messages.post({ target: t, text: "MARK-PRIVATE" });
    const [th] = await q("SELECT id FROM chat_threads WHERE ref = ?", [`task:${t.ownerUserId}:${t.taskId}`]);
    for (const who of [P.adm, P.other]) {
      const c = await as(who);
      await no(c.messages.open({ target: t }), /isn't yours|No such person/);
      await no(c.messages.open({ target: { threadId: th.id } }), /isn't yours/);
      await no(c.messages.post({ target: t, text: "hello" }), /isn't yours|No such person/);
      await no(c.messages.mute({ threadId: th.id, muted: true }), /isn't yours/);
      expect(JSON.stringify(await c.messages.list())).not.toContain("MARK-PRIVATE");
    }
    const boss = await as(P.boss);
    expect((await boss.messages.open({ target: t })).messages.at(-1).body).toBe("MARK-PRIVATE");
    // looking doesn't sign the owner up for alerts; writing does
    expect((await boss.messages.list()).threads.some((x: any) => x.id === th.id)).toBe(false);
    await boss.messages.post({ target: t, text: "Looks good" });
    expect((await boss.messages.list()).threads.some((x: any) => x.id === th.id)).toBe(true);
    // stored encrypted
    const raw = await q("SELECT body FROM chat_messages WHERE threadId = ?", [th.id]);
    expect(JSON.stringify(raw)).not.toContain("MARK-PRIVATE");
  });

  it("a teammate taken off the task no longer reads it, and stops being counted", async () => {
    const t = await task(P.ari, [P.ada]);
    const ari = await as(P.ari), ada = await as(P.ada);
    await ari.messages.post({ target: t, text: "Before" });
    expect((await ada.messages.list()).threads.some((x: any) => x.taskId === t.taskId)).toBe(true);
    const was = (await ada.messages.stamp()).unread;
    await ari.appData.syncEntity({ kind: "tasks", deletes: [], upserts: [{ id: t.taskId, raw: JSON.stringify({ id: Number(t.taskId), title: "x", status: "In Progress", assignees: [], primaryAssigneeId: null }) }] });
    await no(ada.messages.open({ target: t }), /isn't yours/);
    expect((await ada.messages.list()).threads.some((x: any) => x.taskId === t.taskId)).toBe(false);
    expect((await ada.messages.stamp()).unread).toBeLessThan(was);
    pushes = [];
    await ari.messages.post({ target: t, text: "After" });
    await new Promise((r) => setTimeout(r, 100));
    expect(pushes.filter((p) => p.to === P.ada.id)).toEqual([]);
  });

  it("a shared project opens the conversations of its tasks", async () => {
    const pid = ++nextId;
    const t = await task(P.ari, [], { projectId: pid });
    const ari = await as(P.ari), ada = await as(P.ada);
    await ari.appData.syncEntity({ kind: "projects", deletes: [], upserts: [{ id: String(pid), raw: JSON.stringify({ id: pid, name: "Harbour" }), baseHash: null }] });
    await no(ada.messages.open({ target: t }), /isn't yours/);
    const cur = JSON.stringify({ id: pid, name: "Harbour" });
    const { _itemHash } = await import("./routers/appData");
    const r = await ari.appData.syncEntity({ kind: "projects", deletes: [], upserts: [{ id: String(pid), raw: JSON.stringify({ id: pid, name: "Harbour", assignees: [P.ada.id] }), baseHash: _itemHash(cur) }] });
    expect(JSON.stringify(r)).not.toMatch(/conflict":true/);
    await ada.messages.post({ target: t, kind: "question", text: "Where do I start?" });
    await settle(async () => pushes.some((p) => p.to === P.ari.id && /asks: Where do I start/.test(p.body)));
    // somebody who once wrote stops hearing about it when the project is no longer theirs
    await ari.appData.syncEntity({ kind: "projects", deletes: [{ id: String(pid) }], upserts: [] });
    pushes = [];
    await ari.messages.post({ target: t, text: "Here" });
    await new Promise((x) => setTimeout(x, 100));
    expect(pushes.filter((p) => p.to === P.ada.id)).toEqual([]);
    await no(ada.messages.open({ target: t }), /isn't yours/);
  });

  it("a hand-off that already went by email isn't emailed again", async () => {
    await conn.query("UPDATE chat_members SET emailedId = 1000000 WHERE userId = ?", [P.ada.id]);
    const t = await task(P.ari, [P.ada]);
    const ari = await as(P.ari);
    await ari.messages.post({ target: t, kind: "handoff", to: P.ada.id, text: "MARK-SENT", emailed: true });
    await emailUnread(Date.now() + 2 * 3_600_000);
    expect(mails.filter((m) => m.recipientUserId === P.ada.id && m.html.includes("MARK-SENT"))).toEqual([]);
    await no(ari.messages.post({ target: t, kind: "handoff", to: P.adm.id }), /somebody the task is assigned to/);
  });

  it("old comments on a task stay with its owner", async () => {
    const t = await task(P.ari, [P.ada], { comments: [{ id: 1, author: "Ari", text: "MARK-OLD-COMMENT" }] });
    expect(JSON.stringify(await (await as(P.ada)).appData.sharedTasksForMe())).not.toContain("MARK-OLD-COMMENT");
    const [row] = await q("SELECT raw FROM tasks WHERE taskId = ?", [t.taskId]);
    expect(row.raw).toContain("MARK-OLD-COMMENT");
  });

  it("'Finished' marks the task done, answers the request and goes into the hand-off", async () => {
    const ari = await as(P.ari), ada = await as(P.ada);
    const t = await task(P.ari, [P.ada]);
    await settle(async () => (await ada.messages.list()).threads.some((x: any) => x.taskId === t.taskId));
    const rec: any = await ari.pm.recordUpsert({ kind: "delegation", projectKey: "", refType: "task", refId: t.taskId, title: "x", status: "open", data: { personKey: `u:${P.ada.id}`, personName: "Ada Alpha", updates: [] } });
    const h = await ari.messages.post({ target: t, kind: "handoff", to: P.ada.id, text: "Two pages is enough" });
    // the bare "assigned this to you" gives way to the hand-off with its instructions
    expect(h.messages.map((m: any) => m.kind)).toEqual(["handoff"]);
    await no(ada.messages.post({ target: t, kind: "ask" }), /Only the task's owner/);
    await ari.messages.post({ target: t, kind: "ask", text: "How far are you?" });
    await ada.messages.post({ target: t, kind: "status", health: "on_track", date: "2027-01-06", text: "Half way" });
    let [r] = await q("SELECT status, data FROM pm_records WHERE id = ?", [rec.id ?? rec.record?.id]);
    expect(r.status).toBe("on_track");
    expect(JSON.parse(r.data)).toMatchObject({ expectedBy: "2027-01-06", confidence: "on_track", updates: [{ by: "delegate", text: "Half way", status: "on_track" }] });
    const d = await ada.messages.post({ target: t, kind: "status", health: "done", text: "Sent" });
    expect(d).toMatchObject({ taskStatus: "Done", statusError: "", open: [], task: { done: true } });
    [r] = await q("SELECT status FROM pm_records WHERE id = ?", [rec.id ?? rec.record?.id]);
    expect(r.status).toBe("done");
    const [row] = await q("SELECT status, raw FROM tasks WHERE taskId = ?", [t.taskId]);
    expect(row.status).toBe("Done");
    expect(JSON.parse(row.raw).completedAt).toBeTruthy();
    // no second line "changed the status to Done"
    await new Promise((x) => setTimeout(x, 100));
    expect((await ari.messages.open({ target: t })).messages.map((m: any) => m.kind)).toEqual(["handoff", "ask", "status", "status"]);
  });

  it("the old status drop-down still works, and the owner hears of it", async () => {
    const t = await task(P.ari, [P.ada], { status: "Not Started" });
    const ari = await as(P.ari), ada = await as(P.ada);
    expect(await ada.appData.updateSharedTaskStatus({ ...t, status: "In Progress" })).toMatchObject({ ok: true });
    await settle(async () => (await ari.messages.open({ target: t })).messages.some((m: any) => m.data.status === "In Progress"));
    // the same status again is no news
    await ada.appData.updateSharedTask({ ...t, patch: { status: "In Progress", notes: "hi" } });
    await new Promise((x) => setTimeout(x, 100));
    expect((await ari.messages.open({ target: t })).messages.filter((m: any) => m.data.status)).toHaveLength(1);
  });

  it("an emailed answer to a hand-off is in the task's conversation, without a second alert", async () => {
    const t = await task(P.ari, [P.ada]);
    await settle(async () => (await (await as(P.ada)).messages.list()).threads.some((x: any) => x.taskId === t.taskId));
    pushes = [];
    const db = await (await import("./db")).getDb();
    await delegateReplied(db, { userId: P.ari.id, refType: "task", refId: t.taskId }, `u:${P.ada.id}`, "Blocked, no access", { status: "blocked", eta: null });
    const v = await (await as(P.ari)).messages.open({ target: t });
    expect(v.messages.at(-1)).toMatchObject({ kind: "status", userId: P.ada.id, body: "Blocked, no access", data: { health: "blocked", via: "email" } });
    expect(pushes).toEqual([]);
    expect(await emailUnread(Date.now() + 2 * 3_600_000)).toBeGreaterThanOrEqual(0);
    expect(mails.some((m) => m.recipientUserId === P.ari.id && m.html.includes("no access"))).toBe(false);
  });

  it("the rhythm: asked on the day in working hours, once; an update moves it on", async () => {
    const t = await task(P.ari, [P.ada]);
    const ari = await as(P.ari), ada = await as(P.ada);
    await no(ada.messages.rhythm({ ...t, everyDays: 7 }), /Only the task's owner/);
    const v = await ari.messages.rhythm({ ...t, everyDays: 7 });
    expect(v.thread).toMatchObject({ everyDays: 7 });
    await conn.query("UPDATE chat_threads SET dueDay = '2027-01-04' WHERE id = ?", [v.thread.id]);
    const count = async () => (await ari.messages.open({ target: t })).messages.filter((m: any) => m.kind === "ask").length;
    await askForUpdates(new Date("2027-01-03T17:00:00Z")); expect(await count()).toBe(0); // the day before (a Sunday)
    await askForUpdates(new Date("2027-01-04T11:00:00Z")); expect(await count()).toBe(0); // 6 in the morning
    await askForUpdates(new Date("2027-01-04T15:00:00Z")); expect(await count()).toBe(1);
    await askForUpdates(new Date("2027-01-04T15:05:00Z")); await askForUpdates(new Date("2027-01-05T15:00:00Z")); expect(await count()).toBe(1);
    await askForUpdates(new Date("2027-01-11T15:00:00Z")); expect(await count()).toBe(2); // still nothing a week later
    expect((await ari.messages.open({ target: t })).open).toHaveLength(1);
    const after = await ada.messages.post({ target: t, kind: "status", health: "on_track" });
    expect(after.open).toHaveLength(0);
    const [row] = await q("SELECT dueDay, askedDay FROM chat_threads WHERE id = ?", [v.thread.id]);
    expect(row.askedDay).toBeNull();
    expect(row.dueDay > new Date().toISOString().slice(0, 10)).toBe(true);
    // a finished task is not asked about
    await ada.messages.post({ target: t, kind: "status", health: "done" });
    await conn.query("UPDATE chat_threads SET dueDay = '2027-02-01' WHERE id = ?", [v.thread.id]);
    const n = await count(); await askForUpdates(new Date("2027-02-01T15:00:00Z")); expect(await count()).toBe(n);
  });

  it("direct and group messages belong to the people in them: not the workspace owner, not the export", async () => {
    const ari = await as(P.ari), ada = await as(P.ada), boss = await as(P.boss);
    const { threadId } = await ari.messages.start({ to: [P.ada.id] });
    expect((await ada.messages.start({ to: [P.ari.id] })).threadId).toBe(threadId); // the same conversation from either side
    await ari.messages.post({ target: { threadId }, text: "MARK-DIRECT" });
    await settle(async () => pushes.length === 1);
    expect(pushes[0]).toMatchObject({ to: P.ada.id, title: "Ari Alpha", body: "Sent you a message" });
    expect((await ada.messages.open({ target: { threadId } })).messages.at(-1).body).toBe("MARK-DIRECT");
    await no(boss.messages.open({ target: { threadId } }), /isn't yours/);
    await no(boss.messages.post({ target: { threadId }, text: "hi" }), /isn't yours/);
    await no(ari.messages.post({ target: { threadId }, kind: "status", health: "done" }), /Only a task/);
    await no(ari.messages.start({ to: [P.other.id] }), /isn't in this workspace/);
    await no(ari.messages.start({ to: [P.ari.id] }), /other than yourself/);
    const g = await ari.messages.start({ to: [P.ada.id, P.adm.id], title: "Launch" });
    await ari.messages.post({ target: { threadId: g.threadId }, text: "MARK-GROUP" });
    await no(boss.messages.open({ target: { threadId: g.threadId } }), /isn't yours/);
    await (await as(P.adm)).messages.leave({ threadId: g.threadId });
    await no((await as(P.adm)).messages.open({ target: { threadId: g.threadId } }), /isn't yours/);
    await no(ada.messages.leave({ threadId }), /Only a group/);
    // the owner's download has the task updates, never these
    const t = await task(P.ari, [P.ada]); await ada.messages.post({ target: t, text: "MARK-TASKLINE" });
    const dump = await (await import("./_core/workspaceAdmin")).dumpWorkspace(1), s = JSON.stringify(dump);
    expect(s).toContain("MARK-TASKLINE");
    expect(s).not.toMatch(/MARK-DIRECT|MARK-GROUP/);
    expect(Object.keys(dump.tables).filter((x) => x.startsWith("chat_"))).toEqual([]);
    // the nightly backup keeps them, unreadable without the key
    const b = await (await import("./_core/backup")).dumpAllTables();
    expect(b.tables.chat_messages.count).toBeGreaterThan(0);
    expect(JSON.stringify(b.tables.chat_messages)).not.toMatch(/MARK-/);
  });

  it("you change and delete only what you wrote", async () => {
    const t = await task(P.ari, [P.ada]);
    const ari = await as(P.ari), ada = await as(P.ada);
    const p = await ada.messages.post({ target: t, kind: "question", text: "Whn?" });
    await no(ari.messages.edit({ messageId: p.posted, text: "x" }), /only change what you wrote/);
    await no(ari.messages.remove({ messageId: p.posted }), /only change what you wrote/);
    await no((await as(P.other)).messages.edit({ messageId: p.posted, text: "x" }), /isn't yours/);
    expect((await ada.messages.edit({ messageId: p.posted, text: "When?" })).messages.at(-1)).toMatchObject({ body: "When?", editedAt: expect.any(Number) });
    expect((await ari.messages.settle({ messageId: p.posted })).open).toHaveLength(0);
    const r = await ada.messages.remove({ messageId: p.posted });
    expect(r.messages.at(-1)).toMatchObject({ body: "", deletedAt: expect.any(Number) });
    const [row] = await q("SELECT body FROM chat_messages WHERE id = ?", [p.posted]);
    expect(row.body).toBeNull();
  });

  it("one email about what waits unread, not while it is being read, not when switched off", async () => {
    await conn.query("UPDATE chat_members SET emailedId = 1000000 WHERE userId IN (?,?)", [P.ada.id, P.ari.id]);
    const ari = await as(P.ari);
    const t = await task(P.ari, [P.ada]);
    await settle(async () => (await (await as(P.ada)).messages.list()).threads.some((x: any) => x.taskId === t.taskId));
    await ari.messages.post({ target: t, text: "MARK-MAIL please look" });
    const { threadId } = await ari.messages.start({ to: [P.ada.id] });
    await conn.query("UPDATE chat_members SET emailedId = lastReadId WHERE threadId = ?", [threadId]);
    await ari.messages.post({ target: { threadId }, text: "MARK-NEVER-MAILED" });
    const mine = () => mails.filter((m) => m.recipientUserId === P.ada.id);
    await emailUnread(Date.now() + 60_000); expect(mine()).toHaveLength(0); // too soon
    await emailUnread(Date.now() + 11 * 60_000);
    expect(mine()).toHaveLength(1);
    expect(mine()[0]).toMatchObject({ to: P.ada.email, kind: "content", workspaceId: 1 });
    expect(mine()[0].html).toContain("MARK-MAIL please look");
    expect(mine()[0].html).not.toContain("MARK-NEVER-MAILED");
    await emailUnread(Date.now() + 30 * 60_000); expect(mine()).toHaveLength(1); // once
    await (await as(P.ada)).appData.syncEntity({ kind: "prefs", deletes: [], upserts: [{ id: "notifications", raw: JSON.stringify({ id: "notifications", v: { messageEmails: false, messageAlerts: false } }) }] });
    pushes = [];
    await ari.messages.post({ target: t, text: "again" });
    await emailUnread(Date.now() + 11 * 60_000); expect(mine()).toHaveLength(1);
    expect(pushes).toEqual([]);
  });

  it("no push to somebody who has LevelUp open, or who muted it", async () => {
    const t = await task(P.ari, [P.adm]);
    const ari = await as(P.ari), adm = await as(P.adm);
    await settle(async () => pushes.some((p) => p.to === P.adm.id));
    pushes = [];
    await adm.messages.stamp();
    const v = await ari.messages.post({ target: t, text: "one" });
    await new Promise((x) => setTimeout(x, 100)); expect(pushes).toEqual([]);
    _forgetOpen();
    await ari.messages.post({ target: t, text: "two" });
    await settle(async () => pushes.length === 1);
    await adm.messages.mute({ threadId: v.thread.id, muted: true });
    const n = (await adm.messages.stamp()).unread; _forgetOpen();
    await ari.messages.post({ target: t, text: "three" });
    await new Promise((x) => setTimeout(x, 100)); expect(pushes).toHaveLength(1);
    expect((await adm.messages.stamp()).unread).toBe(n);
  });

  it("the conversation follows a task to its new owner, and is gone when the task is", async () => {
    const t = await task(P.ari, [P.ada]);
    await (await as(P.ada)).messages.post({ target: t, text: "MARK-MOVED" });
    const boss = await as(P.boss);
    expect(await boss.appData.transferItemOwnership({ ownerUserId: P.ari.id, kind: "tasks", itemId: t.taskId })).toMatchObject({ ok: true });
    const now = { ownerUserId: P.boss.id, taskId: t.taskId };
    expect((await boss.messages.open({ target: now })).messages.some((m: any) => m.body === "MARK-MOVED")).toBe(true);
    expect((await (await as(P.ada)).messages.open({ target: now })).messages.some((m: any) => m.body === "MARK-MOVED")).toBe(true);
    await boss.appData.syncEntity({ kind: "tasks", upserts: [], deletes: [{ id: t.taskId }] });
    await no((await as(P.ada)).messages.open({ target: now }), /isn't yours/);
    expect((await (await as(P.ada)).messages.list()).threads.some((x: any) => x.taskId === t.taskId)).toBe(false);
  });

  it("Claude reads what was said on the owner's task and has no way to write to anybody", async () => {
    const t = await task(P.boss, [P.ada]);
    await (await as(P.ada)).messages.post({ target: t, kind: "question", text: "MARK-CLAUDE which one?" });
    const { ownerData, MCP_CALLS } = await import("./_core/mcp"), { runTool } = await import("./_core/mcpTools"), { getUserById } = await import("./db");
    const out = await runTool("get_task", { task: t.taskId }, { ...(await ownerData(await getUserById(P.boss.id))), nowIso: new Date().toISOString(), newId: () => 1 });
    expect(out.text).toMatch(/Ada Alpha asks: MARK-CLAUDE which one\? \(not answered yet\)/);
    expect(Array.from(MCP_CALLS).filter((x) => x.startsWith("messages."))).toEqual(["messages.open"]);
  });
});
