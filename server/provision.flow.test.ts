/**
 * Build -300: sign-up from the membership website, end to end.
 *
 * The REAL provisioning routes (server/_core/provisionApi.ts) on a real HTTP
 * port, the REAL tRPC router, on a REAL MySQL (CI's, or an ephemeral one from
 * mysql-memory-server), signed the way the website's PHP helper signs
 * (docs/integrations/meyousocial.md):
 *
 *   secret unset / too short → every route 404, nothing made
 *   signing: good (ms and seconds), bad, wrong secret, stale, future, replayed, missing
 *   signup: a new email → new account with no password + workspace + membership,
 *           no LevelUp billing; the same externalId again → the same workspace, nothing new
 *   an email that already has an account → a new workspace on it, the account untouched
 *   sign-in links: sign in once, not twice, not after 15 minutes, a newer one cancels
 *           the older, 30 an hour (then 429; signup answers signIn: null), choose a password
 *   PUT status: suspend (members refused, owner reads only, background jobs skip it,
 *           invitations can't be accepted) and restore; seats (members + open invitations)
 *   read, 404s, LevelUp's own billing refuses the workspace, the audit log, and nothing
 *   ever logs the secret, a signature or a sign-in link.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import path from "path";
import crypto from "crypto";
import http from "http";
import express from "express";
import bcrypt from "bcryptjs";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 600_000 });
process.env.JWT_SECRET = process.env.JWT_SECRET || "provision-test-secret-0123456789abcdef";
process.env.SECRETS_KEY = process.env.SECRETS_KEY || "provision-test-secrets-key-0123456789";
process.env.OWNER_OPEN_ID = "email:op@platform.test";
process.env.APP_ORIGIN = "http://localhost:4310";
delete process.env.MEMBERSHIP_API_SECRET;
const SECRET = "mys-" + crypto.randomBytes(24).toString("hex");   // 52 characters
const CI_URL = process.env.DATABASE_URL || "";
const DB_NAME = "levelup_provision_" + crypto.randomBytes(4).toString("hex");

vi.mock("./_core/sendEmail", () => ({ sendEmail: async () => true }));

let conn: mysql.Connection;
let memServer: any = null;
let server: http.Server;
let base = "";
let appRouter: any, createContext: any, sdk: any, M: any, billing: any, W: any;
const q = async (sql: string, params: any[] = []) => (await conn.query(sql, params))[0] as any[];
const count = async (table: string) => Number((await q(`SELECT COUNT(*) AS n FROM \`${table}\``))[0].n);

// Everything the server prints during the run: none of it may carry the secret, a signature or a link.
const printed: string[] = [];
const signatures: string[] = [];
const tokens: string[] = [];

type Call = { status: number; body: any };
async function call(method: string, p: string, body: any = {}, o: { secret?: string; ts?: string | number; headers?: Record<string, string>; raw?: string } = {}): Promise<Call & { sent: { headers: Record<string, string>; text: string } }> {
  const text = o.raw ?? JSON.stringify(body);
  const ts = String(o.ts ?? Date.now());
  const sig = crypto.createHmac("sha256", o.secret ?? SECRET).update(`${ts}.${text}`).digest("hex");
  signatures.push(sig);
  const headers = o.headers ?? { "Content-Type": "application/json", "X-LevelUp-Timestamp": ts, "X-LevelUp-Signature": `sha256=${sig}` };
  const r = await fetch(base + p, { method, headers, body: method === "GET" ? undefined : text });
  const out = await r.json().catch(() => null);
  return { status: r.status, body: out, sent: { headers, text } };
}
async function replay(c: { sent: { headers: Record<string, string>; text: string } }, method: string, p: string): Promise<Call> {
  const r = await fetch(base + p, { method, headers: c.sent.headers, body: c.sent.text });
  return { status: r.status, body: await r.json().catch(() => null) };
}
const tokenOf = (url: string) => { const t = (/#([a-f0-9]{64})$/.exec(url) || [])[1]; if (t) tokens.push(t); return t; };

function reqRes(cookie?: string) {
  const headers: Record<string, any> = { host: "localhost:4310" };
  if (cookie) headers.cookie = cookie;
  const setCookies: Array<{ name: string; value: string }> = [];
  const req: any = { headers, protocol: "http", secure: false, hostname: "localhost", query: {}, socket: { remoteAddress: "127.0.0.9" }, ip: "127.0.0.9", get: (h: string) => headers[String(h).toLowerCase()] };
  const res: any = { cookie: (name: string, value: string) => { setCookies.push({ name, value }); }, clearCookie: () => {}, setHeader: () => {}, getHeader: () => undefined };
  return { req, res, setCookies };
}
async function as(openId: string | null) {
  const { COOKIE_NAME } = await import("@shared/const");
  const { req, res, setCookies } = reqRes(openId ? `${COOKIE_NAME}=${await sdk.createSessionToken(openId, { name: "t" })}` : undefined);
  return { c: appRouter.createCaller(await createContext({ req, res })), setCookies };
}
async function withCookie(cookieValue: string) {
  const { COOKIE_NAME } = await import("@shared/const");
  const { req, res } = reqRes(`${COOKIE_NAME}=${cookieValue}`);
  return appRouter.createCaller(await createContext({ req, res }));
}
const userById = async (id: number) => (await q("SELECT * FROM users WHERE id = ?", [id]))[0];
const fresh = () => { M._resetProvisionForTests(); billing.invalidateBilling(); W._resetWorkspaceCachesForTest(); };
async function auditRows(action: string, want = 1): Promise<any[]> {
  let rows: any[] = [];
  for (let i = 0; i < 40; i++) { rows = await q("SELECT * FROM audit_log WHERE action = ? ORDER BY id", [action]); if (rows.length >= want) break; await new Promise((r) => setTimeout(r, 50)); }
  return rows;
}

describe("sign-up from the membership website (real MySQL, real routes)", () => {
  beforeAll(async () => {
    for (const k of ["log", "info", "warn", "error"] as const) {
      const orig = console[k].bind(console);
      (console as any)[k] = (...a: any[]) => { printed.push(a.map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : typeof x === "string" ? x : JSON.stringify(x))).join(" ")); if (k === "error" && process.env.PROVISION_TEST_VERBOSE) orig(...a); };
    }
    let url = "";
    if (CI_URL) {
      const u = new URL(CI_URL); u.pathname = "/";
      const admin = await mysql.createConnection({ uri: u.toString() });
      await admin.query("CREATE DATABASE `" + DB_NAME + "`");
      await admin.end();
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
    conn = await mysql.createConnection({ uri: url });

    ({ appRouter } = await import("./routers"));
    ({ createContext } = await import("./_core/context"));
    ({ sdk } = await import("./_core/sdk"));
    M = await import("./_core/websiteMembership");
    billing = await import("./_core/billing");
    W = await import("./_core/workspace");
    const app = express();
    (await import("./_core/provisionApi")).registerProvisionRoutes(app);
    app.use(express.json());
    app.use((_req, res) => { res.status(200).type("html").send("<title>APP</title>"); });
    server = app.listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as any).port}`;

    // Workspace 1 (made by migration 0063): its owner (also the operator), and Nadia, who has an
    // account there with a password — she buys a membership later.
    const pw = await bcrypt.hash("nadia-password-1", 4);
    await conn.query("INSERT INTO users (openId, name, email, loginMethod, role, passwordHash, workspaceId) VALUES (?, 'Olive Operator', 'op@platform.test', 'email', 'admin', 'x', 1), ('acct:nadia', 'Nadia Novak', 'nadia@example.com', 'email', 'user', ?, 1)", [process.env.OWNER_OPEN_ID, pw]);
    await W.ensureWorkspaceBootstrap();
  }, 600_000);

  afterAll(async () => {
    try { await new Promise((r) => server?.close(() => r(null))); } catch { /* */ }
    try { await conn?.end(); } catch { /* */ }
    try { if (memServer) await memServer.stop(); } catch { /* */ }
    if (CI_URL) {
      try { const u = new URL(CI_URL); u.pathname = "/"; const admin = await mysql.createConnection({ uri: u.toString() }); await admin.query("DROP DATABASE IF EXISTS `" + DB_NAME + "`"); await admin.end(); } catch { /* */ }
    }
  }, 60_000);

  const SIGNUP = { externalId: "mp-sub-1001", email: "Maya.Lee@Example.com", name: "Maya Lee", plan: "member", seats: 2, workspaceName: "Maya Films" };
  let MAYA_WS = 0, MAYA_ID = 0;

  it("while MEMBERSHIP_API_SECRET is unset or too short, every route answers 404 and makes nothing", async () => {
    const before = [await count("users"), await count("workspaces"), await count("website_memberships"), await count("signin_links"), await count("audit_log")];
    for (const secret of [undefined, "x".repeat(31)]) {
      if (secret === undefined) delete process.env.MEMBERSHIP_API_SECRET; else process.env.MEMBERSHIP_API_SECRET = secret;
      for (const [m, p, b] of [["POST", "/api/provision/ping", {}], ["POST", "/api/provision/signup", SIGNUP], ["PUT", "/api/provision/memberships/mp-sub-1001", { status: "paused" }], ["POST", "/api/provision/memberships/mp-sub-1001/read", {}], ["POST", "/api/provision/sign-in-links", { externalId: "mp-sub-1001" }], ["GET", "/api/provision/anything", undefined]] as const) {
        const r = await call(m, p, b, { secret: secret || "whatever-the-website-thinks-it-is-000000" });
        expect(r.status, `${m} ${p}`).toBe(404);
        expect(r.body).toEqual({ error: "Not found", code: "not_found" });
      }
    }
    expect([await count("users"), await count("workspaces"), await count("website_memberships"), await count("signin_links"), await count("audit_log")]).toEqual(before);
    process.env.MEMBERSHIP_API_SECRET = SECRET;
  });

  it("signing: good (milliseconds or seconds) works; bad, wrong secret, stale, future, replayed or missing is 401", async () => {
    const ok = await call("POST", "/api/provision/ping", {});
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ ok: true, server: "levelup" });
    expect((await call("POST", "/api/provision/ping", {}, { ts: Math.floor(Date.now() / 1000) })).status).toBe(200);
    // the same request again: a replay
    const again = await replay(ok, "POST", "/api/provision/ping");
    expect(again.status).toBe(401);
    expect(again.body.code).toBe("unauthorized");
    // ...also after this process forgets it (another instance, a restart): provision_nonces remembers
    M._resetProvisionForTests();
    expect((await replay(ok, "POST", "/api/provision/ping")).status).toBe(401);
    const bad = (c: Call) => { expect(c.status).toBe(401); expect(c.body.code).toBe("unauthorized"); expect(typeof c.body.error).toBe("string"); };
    bad(await call("POST", "/api/provision/ping", {}, { secret: SECRET + "x" }));
    bad(await call("POST", "/api/provision/ping", {}, { ts: Date.now() - 6 * 60_000 }));
    bad(await call("POST", "/api/provision/ping", {}, { ts: Date.now() + 6 * 60_000 }));
    bad(await call("POST", "/api/provision/ping", {}, { headers: { "Content-Type": "application/json" } }));
    // a body changed after signing
    const c1 = await call("POST", "/api/provision/ping", { a: 1 });
    expect(c1.status).toBe(200);
    const tampered = await fetch(base + "/api/provision/ping", { method: "POST", headers: { ...c1.sent.headers, "X-LevelUp-Timestamp": String(Date.now()) }, body: c1.sent.text });
    expect(tampered.status).toBe(401);
    // a well-signed body that isn't JSON
    const nj = await call("POST", "/api/provision/ping", null, { raw: "not json" });
    expect(nj.status).toBe(400);
    expect(nj.body.code).toBe("invalid");
    // the calls the website made are in the audit log; the refused ones are not
    const pings = await auditRows("membership.ping", 3);
    expect(pings.length).toBe(3);
  });

  it("signup with a new email: a new account with no password, its workspace and membership, no LevelUp billing", async () => {
    const usersBefore = await count("users");
    const r = await call("POST", "/api/provision/signup", SIGNUP);
    expect(r.status).toBe(200);
    const b = r.body;
    expect(b.user).toMatchObject({ email: "maya.lee@example.com", created: true, needsPassword: true });
    expect(b.workspace).toMatchObject({ name: "Maya Films", created: true });
    expect(b.membership).toMatchObject({ source: "meyousocial", externalId: "mp-sub-1001", workspaceId: b.workspace.id, plan: "member", status: "active", seats: 2, email: "maya.lee@example.com" });
    expect(typeof b.membership.createdAt).toBe("number");
    expect(b.signIn.url).toMatch(/^http:\/\/localhost:4310\/\?signin-link#[a-f0-9]{64}$/);
    expect(Math.abs(b.signIn.expiresAt - (Date.now() + 15 * 60_000))).toBeLessThan(10_000);
    tokenOf(b.signIn.url);
    MAYA_WS = b.workspace.id; MAYA_ID = b.user.id;
    expect(await count("users")).toBe(usersBefore + 1);
    const login = await userById(MAYA_ID);
    expect(login).toMatchObject({ email: "maya.lee@example.com", name: "Maya Lee", workspaceId: MAYA_WS, accountId: null, role: "admin" });
    expect(login.passwordHash).toBeNull();
    expect((await q("SELECT ownerUserId FROM workspaces WHERE id = ?", [MAYA_WS]))[0].ownerUserId).toBe(MAYA_ID);
    // billed by the website: no LevelUp billing row, and LevelUp's billing refuses it
    expect(await q("SELECT * FROM workspace_billing WHERE workspaceId = ?", [MAYA_WS])).toEqual([]);
    await expect(billing.createCheckout(MAYA_WS, "solo", "month")).rejects.toThrow();
    await expect(billing.operatorSet(MAYA_WS, { mode: "trial" })).rejects.toThrow(/billed there/);
    await expect(billing.operatorSet(MAYA_WS, { mode: "comped" })).rejects.toThrow(/billed there/);
    await expect(billing.startTrial(MAYA_WS)).rejects.toThrow(/billed there/);
    expect(await q("SELECT * FROM workspace_billing WHERE workspaceId = ?", [MAYA_WS])).toEqual([]);
    const a = (await auditRows("membership.provisioned"))[0];
    expect(a.workspaceId).toBe(MAYA_WS);
    expect(JSON.parse(a.detail)).toMatchObject({ externalId: "mp-sub-1001", userCreated: true, workspaceCreated: true, signInLink: true });
  });

  it("is idempotent on externalId: the same membership again is the same workspace, nothing new", async () => {
    const n = [await count("users"), await count("workspaces"), await count("website_memberships")];
    const r = await call("POST", "/api/provision/signup", { ...SIGNUP, name: "Someone Else", workspaceName: "Another name", plan: "steward" });
    expect(r.status).toBe(200);
    expect(r.body.workspace).toEqual({ id: MAYA_WS, name: "Maya Films", created: false });
    expect(r.body.user).toMatchObject({ id: MAYA_ID, created: false });
    expect(r.body.membership.plan).toBe("member");          // a signup never changes it; PUT does
    tokenOf(r.body.signIn.url);
    expect([await count("users"), await count("workspaces"), await count("website_memberships")]).toEqual(n);
    // two at once (a webhook sent twice): still one
    // (each signed on its own: the very same signed bytes twice would be a replay)
    const t0 = Date.now();
    const two = await Promise.all([t0, t0 + 1].map((ts) => call("POST", "/api/provision/signup", { ...SIGNUP, externalId: "mp-sub-2002", email: "twice@example.com", name: "Tess Twice" }, { ts })));
    expect(two.map((x) => x.status)).toEqual([200, 200]);
    expect(two[0].body.workspace.id).toBe(two[1].body.workspace.id);
    expect(two.filter((x) => x.body.workspace.created).length).toBe(1);
    two.forEach((x) => x.body.signIn && tokenOf(x.body.signIn.url));
    expect(Number((await q("SELECT COUNT(*) AS n FROM users WHERE email = 'twice@example.com'"))[0].n)).toBe(1);
  });

  it("an email that already has an account gets a new workspace on that account; the account is untouched", async () => {
    const before = (await q("SELECT * FROM users WHERE openId = 'acct:nadia'"))[0];
    const r = await call("POST", "/api/provision/signup", { externalId: "mp-sub-3003", email: "NADIA@example.com", name: "Nadia N.", plan: "contributor", status: "active", seats: null });
    expect(r.status).toBe(200);
    expect(r.body.user).toEqual({ id: before.id, email: "nadia@example.com", created: false, needsPassword: false });
    expect(r.body.workspace).toMatchObject({ name: "Nadia's workspace", created: true });
    tokenOf(r.body.signIn.url);
    const after = (await q("SELECT * FROM users WHERE openId = 'acct:nadia'"))[0];
    for (const k of ["name", "email", "passwordHash", "workspaceId", "tokenVersion", "role", "accountId", "platformRole"]) expect(after[k], k).toEqual(before[k]);
    const ws = (await q("SELECT * FROM workspaces WHERE id = ?", [r.body.workspace.id]))[0];
    const owner = await userById(ws.ownerUserId);
    expect(owner).toMatchObject({ accountId: before.id, workspaceId: ws.id, email: "nadia@example.com", role: "admin", loginMethod: "member" });
    // her login now has both workspaces
    const mine = await W.membershipsOf(after);
    expect(mine.map((m: any) => m.workspaceId).sort()).toEqual([1, ws.id].sort());
    expect(mine.find((m: any) => m.workspaceId === ws.id).role).toBe("owner");
  });

  it("validates the body and says which fields are wrong", async () => {
    const r = await call("POST", "/api/provision/signup", { externalId: "", email: "nope", name: "", plan: "Not A Slug", status: "frozen", seats: 0 });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("invalid");
    for (const f of ["externalId", "email", "name", "plan", "status", "seats"]) expect(r.body.error).toContain(f);
    expect(await q("SELECT * FROM website_memberships WHERE externalId = ''")).toEqual([]);
  });

  it("sign-in links: sign in once to that workspace, never twice, not after 15 minutes; a newer link cancels the older", async () => {
    const l1 = await call("POST", "/api/provision/sign-in-links", { externalId: "mp-sub-1001" });
    expect(l1.status).toBe(200);
    expect(Object.keys(l1.body).sort()).toEqual(["expiresAt", "url"]);
    const t1 = tokenOf(l1.body.url)!;
    const l2 = await call("POST", "/api/provision/sign-in-links", { externalId: "mp-sub-1001" });
    const t2 = tokenOf(l2.body.url)!;
    expect(t2).not.toBe(t1);
    const pub = (await as(null)).c;
    await expect(pub.emailAuth.signInWithLink({ token: t1 })).rejects.toThrow(/expired or was already used/);   // cancelled by l2
    // the right one: a session for Maya's member row in Maya Films
    const { req, res, setCookies } = reqRes();
    const caller = appRouter.createCaller(await createContext({ req, res }));
    const used = await caller.emailAuth.signInWithLink({ token: t2 });
    expect(used).toMatchObject({ success: true, userId: MAYA_ID, workspaceId: MAYA_WS, workspaceName: "Maya Films", email: "maya.lee@example.com", needsPassword: true });
    const cookie = setCookies.find((c) => c.value)!.value;
    const me = await (await withCookie(cookie)).auth.me();
    expect(me).toMatchObject({ id: MAYA_ID, isOwner: true });
    expect(me.workspace.id).toBe(MAYA_WS);
    expect(me.billing).toMatchObject({ source: "website", status: "active", plan: "member", planName: "Member", seats: 2, locked: false, readOnly: false, membershipUrl: "https://www.meyousocial.com/membership/", siteName: "meyousocial.com" });
    // once only
    await expect(pub.emailAuth.signInWithLink({ token: t2 })).rejects.toThrow(/expired or was already used/);
    // expired after 15 minutes
    const l3 = await call("POST", "/api/provision/sign-in-links", { externalId: "mp-sub-1001" });
    const t3 = tokenOf(l3.body.url)!;
    await expect(M.consumeSignInLink(t3, Date.now() + 15 * 60_000 + 1000)).rejects.toThrow(/expired/);
    expect((await q("SELECT usedAt FROM signin_links WHERE tokenHash = ?", [crypto.createHash("sha256").update(t3).digest("hex")]))[0].usedAt).toBeNull();
    // only the hash is stored
    expect(await q("SELECT * FROM signin_links WHERE tokenHash IN (?, ?, ?)", [t1, t2, t3])).toEqual([]);
    // the account has no password yet: choose one without a current password ("Later" just skips this)
    await (await withCookie(cookie)).emailAuth.setPassword({ newPassword: "maya-password-1", confirmPassword: "maya-password-1" });
    expect((await userById(MAYA_ID)).passwordHash).toMatch(/^\$2/);
    const again = await call("POST", "/api/provision/signup", SIGNUP);
    expect(again.body.user.needsPassword).toBe(false);
    tokenOf(again.body.signIn.url);
    // and it's a real password: she can sign in with it
    const login = await (await as(null)).c.emailAuth.login({ email: "maya.lee@example.com", password: "maya-password-1" });
    expect(login.success).toBe(true);
    // an unknown membership has no link
    const none = await call("POST", "/api/provision/sign-in-links", { externalId: "mp-sub-nope" });
    expect(none.status).toBe(404);
    expect(none.body.code).toBe("not_found");
    expect((await auditRows("account.link_signin"))[0].workspaceId).toBe(MAYA_WS);
  });

  it("sign-in links: 30 an hour per account, then 429 (and signup answers signIn: null)", async () => {
    await conn.query("DELETE FROM signin_links");
    for (let i = 0; i < 30; i++) {
      const r = await call("POST", "/api/provision/sign-in-links", { externalId: "mp-sub-3003" });
      expect(r.status, `link ${i + 1}`).toBe(200);
      tokenOf(r.body.url);
    }
    const over = await call("POST", "/api/provision/sign-in-links", { externalId: "mp-sub-3003" });
    expect(over.status).toBe(429);
    expect(over.body.code).toBe("quota");
    const s = await call("POST", "/api/provision/signup", { externalId: "mp-sub-3003", email: "nadia@example.com", name: "Nadia", plan: "contributor" });
    expect(s.status).toBe(200);
    expect(s.body.signIn).toBeNull();
    // counted per account: Maya's links are not affected
    const maya = await call("POST", "/api/provision/sign-in-links", { externalId: "mp-sub-1001" });
    expect(maya.status).toBe(200);
    tokenOf(maya.body.url);
  });

  it("PUT a suspending status: members refused, the owner reads only, background jobs skip it; active restores it", async () => {
    fresh();
    // a member of Maya Films
    await conn.query("INSERT INTO users (openId, name, email, loginMethod, role, workspaceId) VALUES ('m:pat', 'Pat Member', 'pat@example.com', 'email', 'user', ?)", [MAYA_WS]);
    const pat = (await q("SELECT id FROM users WHERE openId = 'm:pat'"))[0].id;
    const mayaOpenId = (await userById(MAYA_ID)).openId;
    const owner = (await as(mayaOpenId)).c, member = (await as("m:pat")).c;
    // active: both work
    await owner.appData.load();
    await member.appData.load();
    await member.appData.save({ prefs: JSON.stringify({ hello: 1 }) });
    expect((await W.activeMemberIds()).has(pat)).toBe(true);

    for (const status of ["past_due", "paused", "cancelled", "expired"]) {
      const r = await call("PUT", "/api/provision/memberships/mp-sub-1001", { status });
      expect(r.status).toBe(200);
      expect(r.body.membership).toMatchObject({ externalId: "mp-sub-1001", status, workspaceId: MAYA_WS });
      await expect(member.appData.load(), status).rejects.toThrow(/MEMBERSHIP_SUSPENDED/);
      await expect(member.appData.save({ prefs: "{}" })).rejects.toThrow(/MEMBERSHIP_SUSPENDED/);
      await owner.appData.load();                                           // the owner can still read…
      await owner.appData.pullChanges({ known: {} });                       // …including the refresh that fetches changes
      await expect(owner.appData.save({ prefs: "{}" })).rejects.toThrow(/MEMBERSHIP_SUSPENDED/);   // …but not change anything
      await expect(owner.workspace.export()).resolves.toBeTruthy();         // …and can export
    }
    const meOwner = await owner.auth.me(), meMember = await member.auth.me();
    expect(meOwner.billing).toMatchObject({ source: "website", status: "expired", locked: false, readOnly: true, lockReason: "membership" });
    expect(meMember.billing).toMatchObject({ source: "website", status: "expired", locked: true, readOnly: false });
    expect((await W.activeMemberIds()).has(pat)).toBe(false);
    expect((await W.activeMemberIds()).has(MAYA_ID)).toBe(false);
    expect(await W.activeWorkspaceIds()).not.toContain(MAYA_WS);
    expect(await billing.isBillingLocked(MAYA_WS)).toBe(true);              // invitations can't be accepted, public links stop
    // nothing was deleted
    expect((await q("SELECT id FROM users WHERE workspaceId = ?", [MAYA_WS])).length).toBe(2);
    expect((await q("SELECT status, deletedAt FROM workspaces WHERE id = ?", [MAYA_WS]))[0]).toEqual({ status: "active", deletedAt: null });

    // restored
    const back = await call("PUT", "/api/provision/memberships/mp-sub-1001", { status: "active" });
    expect(back.body.membership.status).toBe("active");
    await member.appData.load();
    await member.appData.save({ prefs: JSON.stringify({ back: 1 }) });
    await owner.appData.save({ prefs: JSON.stringify({ back: 2 }) });
    expect((await W.activeMemberIds()).has(pat)).toBe(true);
    expect(await billing.isBillingLocked(MAYA_WS)).toBe(false);
    const upd = await auditRows("membership.updated", 5);
    expect(JSON.parse(upd[upd.length - 1].detail)).toMatchObject({ externalId: "mp-sub-1001", status: "active", was: { status: "expired" } });
    expect(upd[upd.length - 1].workspaceId).toBe(MAYA_WS);
  });

  it("PUT active after the membership ended reopens a workspace its owner had closed (-360); while it runs, nothing does", async () => {
    fresh();
    const mine = () => q("SELECT status, deletedAt FROM workspaces WHERE id = ?", [MAYA_WS]).then((r) => r[0]);
    const put = (body: any) => call("PUT", "/api/provision/memberships/mp-sub-1001", body);
    const link = async () => (await call("POST", "/api/provision/sign-in-links", { externalId: "mp-sub-1001" })).status;
    const openId = (await userById(MAYA_ID)).openId;
    await (await as(openId)).c.workspace.requestDelete({ confirmName: "Maya Films" });
    await auditRows("workspace.delete_requested");
    expect((await put({ status: "active" })).status).toBe(200);
    expect((await mine()).status).toBe("deleted"); expect(await link()).toBe(409);
    await put({ status: "expired" });
    expect((await mine()).status).toBe("deleted");
    const r = await put({ status: "active" });
    expect(r.status).toBe(200);
    expect(Object.keys(r.body)).toEqual(["membership"]); // the contract's answer, unchanged
    expect(r.body.membership).toMatchObject({ workspaceId: MAYA_WS, status: "active", endedAt: null, readOnlyUntil: null });
    expect(await mine()).toEqual({ status: "active", deletedAt: null });
    await (await as(openId)).c.appData.load();
    await (await as("m:pat")).c.appData.load();
    expect(await link()).toBe(200);
  });

  it("PUT plan, seats and email; seats count members and open invitations", async () => {
    fresh();
    const r = await call("PUT", "/api/provision/memberships/mp-sub-1001", { plan: "steward", seats: 3, email: "Maya@NewMail.example" });
    expect(r.status).toBe(200);
    expect(r.body.membership).toMatchObject({ plan: "steward", seats: 3, email: "maya@newmail.example", status: "active" });
    // the account's own sign-in email is not the membership's
    expect((await userById(MAYA_ID)).email).toBe("maya.lee@example.com");
    // 2 members + 1 open invitation = 3 seats: no more invitations, but that invitation can still be accepted
    await conn.query("INSERT INTO team_invites (invitedBy, workspaceId, email, role, token, expiresAt) VALUES (?, ?, 'invitee@example.com', 'user', ?, ?)", [MAYA_ID, MAYA_WS, "h1:" + "f".repeat(64), new Date(Date.now() + 86400e3)]);
    expect(await billing.seatCheck(MAYA_WS, { countInvites: true })).toMatchObject({ ok: false, limit: 3, used: 3, planName: "Steward", site: "meyousocial.com" });
    expect((await billing.seatCheck(MAYA_WS)).ok).toBe(true);                // accepting: members only, the invitation holds its seat
    const owner = (await as((await userById(MAYA_ID)).openId)).c;
    await expect(owner.teamInvites.create({ email: "one.more@example.com" })).rejects.toThrow(/3 seats, all taken by members and open invitations.*meyousocial\.com/);
    // no limit
    await call("PUT", "/api/provision/memberships/mp-sub-1001", { seats: null });
    expect((await billing.seatCheck(MAYA_WS, { countInvites: true })).ok).toBe(true);
    // a membership never provisioned
    const nope = await call("PUT", "/api/provision/memberships/mp-sub-unknown", { status: "active" });
    expect(nope.status).toBe(404);
    expect(nope.body).toEqual({ error: "No such membership", code: "not_found" });
    expect((await call("PUT", "/api/provision/memberships/mp-sub-1001", { status: "frozen" })).status).toBe(400);
  });

  it("read: the membership, or 404", async () => {
    const r = await call("POST", "/api/provision/memberships/mp-sub-1001/read", {});
    expect(r.status).toBe(200);
    expect(r.body.membership).toMatchObject({ source: "meyousocial", externalId: "mp-sub-1001", workspaceId: MAYA_WS, plan: "steward", status: "active", seats: null });
    const n = await call("POST", "/api/provision/memberships/nobody/read", {});
    expect(n.status).toBe(404);
    expect((await auditRows("membership.read"))[0].workspaceId).toBe(MAYA_WS);
    expect((await auditRows("membership.refused")).length).toBeGreaterThan(0);
  });

  it("never logs or stores the secret, a signature or a sign-in link", async () => {
    expect(tokens.length).toBeGreaterThan(30);
    const auditText = JSON.stringify(await q("SELECT * FROM audit_log"));
    const stored = JSON.stringify(await q("SELECT * FROM signin_links")) + JSON.stringify(await q("SELECT * FROM provision_nonces"));
    for (const hay of [printed.join("\n"), auditText, stored]) {
      expect(hay).not.toContain(SECRET);
      expect(hay).not.toContain("signin-link#");
      for (const s of signatures) expect(hay).not.toContain(s);
      for (const t of tokens) expect(hay).not.toContain(t);
    }
  });
});
