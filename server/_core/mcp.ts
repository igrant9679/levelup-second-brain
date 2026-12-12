/**
 * LevelUp for Claude (build -319): a remote MCP server for the OWNER only, so Claude (Claude Duet, the
 * Claude apps, Claude Code) can plan the owner's day and work in their LevelUp account. The owner's
 * decision (2026-12-11): members do not get this; only the owner, for their own tasks.
 *
 *   GET  /.well-known/oauth-protected-resource      where to sign in (RFC 9728)
 *   GET  /.well-known/oauth-authorization-server    the sign-in endpoints (RFC 8414)
 *   POST /api/mcp/oauth/register                    dynamic client registration (RFC 7591), stateless
 *   GET  /api/mcp/oauth/authorize                   the consent page (needs a LevelUp sign-in as the owner)
 *   POST /api/mcp/oauth/approve                     Allow / Cancel from that page
 *   POST /api/mcp/oauth/token                       code (PKCE S256) or refresh token → access token
 *   POST /mcp                                       MCP over Streamable HTTP, JSON answers (no stream)
 *
 * Owner only, checked twice: the consent page and EVERY call require `fleetAllowed` (the owner of the
 * platform operator's workspace, the same gate as Mission Control's Fleet), read fresh. Nothing is stored
 * for a connection: client ids, codes and tokens are HMAC-signed values (key derived from JWT_SECRET
 * with its own label); a token names the user, the workspace and the workspace's `mcpEpoch`, so
 * "Sign Claude out" (Fleet page, fleet.mcpSignOut) ends every token at once. Redirects go only to
 * Claude's own addresses (claude.ai / claude.com) and loopback (Claude Code, the desktop app).
 * The issuer is appOrigin(), never the request's Host. Writes are recorded in the audit log
 * ("mcp.<tool>"), with ids only. The tools are mcpTools.ts.
 */
import crypto from "crypto";
import type { Express } from "express";
import { appOrigin } from "./appOrigin";
import { blocked, hit, clientIp } from "./rateLimit";
import { TOOLS, TOOL_NAMES, runTool, type McpData } from "./mcpTools";

export const CODE_MS = 5 * 60e3;
export const ACCESS_MS = 60 * 60e3;
export const REFRESH_MS = 30 * 86400e3;
export const PROTOCOLS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const P = "/api/mcp/oauth";

/** Only Claude's own callbacks, and loopback for Claude Code / the desktop app. */
export function redirectOk(uri: unknown): boolean {
  let u: URL;
  try { u = new URL(String(uri)); } catch { return false; }
  if (u.username || u.password || u.hash) return false;
  if (u.protocol === "https:" && ["claude.ai", "claude.com"].includes(u.hostname)) return true;
  return u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
}
export const pkceOk = (verifier: unknown, challenge: unknown) =>
  typeof verifier === "string" && /^[A-Za-z0-9\-._~]{43,128}$/.test(verifier) && crypto.createHash("sha256").update(verifier).digest("base64url") === challenge;

/** Signed, self-contained values: "<kind>.<body>.<mac>"; `x` (ms) is an expiry. */
export function signer(secret: string) {
  const mac = (s: string) => crypto.createHmac("sha256", `levelup-mcp:${secret}`).update(s).digest("base64url");
  const make = (kind: string, obj: Record<string, unknown>) => {
    const body = Buffer.from(JSON.stringify(obj)).toString("base64url");
    return `${kind}.${body}.${mac(`${kind}.${body}`)}`;
  };
  const read = (kind: string, v: unknown): any | null => {
    const parts = String(v || "").split(".");
    if (parts.length !== 3 || parts[0] !== kind) return null;
    const a = Buffer.from(parts[2]), b = Buffer.from(mac(`${parts[0]}.${parts[1]}`));
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      const j = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      return typeof j.x === "number" && j.x < Date.now() ? null : j;
    } catch { return null; }
  };
  return { make, read };
}
const clientKey = (cid: string) => crypto.createHash("sha256").update(cid).digest("base64url").slice(0, 16);
const esc = (t: unknown) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export interface McpDeps {
  secret(): string;
  origin(): string;
  /** the signed-in LevelUp user of this browser request, or null */
  sessionUser(req: any): Promise<any | null>;
  loadUser(id: number): Promise<any | null>;
  allowed(user: any): Promise<boolean>;
  wsOf(user: any): Promise<number | null>;
  /** the workspace's "mcpEpoch": Sign Claude out raises it */
  epoch(user: any): Promise<string>;
  data(user: any): Promise<{ data: McpData; today: string; tz?: string; userName: string }>;
  audit(user: any, req: any, action: string, target: { targetType: string; targetId: string }): Promise<void>;
}

const defaultDeps: McpDeps = {
  secret: () => String(process.env.JWT_SECRET || ""),
  origin: appOrigin,
  async sessionUser(req) {
    const { sdk } = await import("./sdk");
    return sdk.authenticateRequest(req).catch(() => null);
  },
  async loadUser(id) {
    const { getUserById } = await import("../db");
    return (await getUserById(id)) ?? null;
  },
  async allowed(user) {
    const { fleetAllowed } = await import("./fleetStore");
    return fleetAllowed(user);
  },
  async wsOf(user) {
    const { wsIdOf } = await import("./workspace");
    return wsIdOf(user);
  },
  async epoch(user) {
    const { getSettingFor } = await import("./workspace");
    return (await getSettingFor(user, "mcpEpoch").catch(() => undefined)) || "1";
  },
  async data(user) { return ownerData(user); },
  async audit(user, req, action, target) {
    const { audit } = await import("./audit");
    await audit({ user, req }, action, target);
  },
};

/** The owner's own data, read and written the way the app's per-item sync does. */
export async function ownerData(user: any): Promise<{ data: McpData; today: string; tz: string; userName: string }> {
  const { getDb } = await import("../db");
  const { eq } = await import("drizzle-orm");
  const { tasksTable, notesTable, userAppData } = await import("../../drizzle/schema");
  const { applyEntityChanges, applyBlobChanges, _itemHash } = await import("../routers/appData");
  const { userTz, userNow } = await import("./userTime");
  const db: any = await getDb();
  if (!db) throw new Error("LevelUp's database isn't available right now.");
  const uid = Number(user.id);
  const rows = async (table: any) => {
    const r = await db.select({ raw: table.raw }).from(table).where(eq(table.userId, uid)); // tenancy: the owner's own rows
    return r.map((x: any) => { try { return { item: JSON.parse(String(x.raw)), raw: String(x.raw) }; } catch { return null; } }).filter((x: any) => x && x.item && x.item.id != null);
  };
  const column = async (col: string) => {
    const [r] = await db.select({ v: (userAppData as any)[col] }).from(userAppData).where(eq(userAppData.userId, uid)).limit(1); // tenancy: the owner's own row
    try { return r?.v ? JSON.parse(String(r.v)) : null; } catch { return null; }
  };
  const prefs = await column("prefs");
  const data: McpData = {
    readTasks: () => rows(tasksTable),
    readNotes: () => rows(notesTable),
    async readList(col) { const v = await column(col); return Array.isArray(v) ? v : []; },
    async write(kind, items) {
      const r = await applyEntityChanges(db, uid, kind, {
        upserts: items.map((i) => ({ id: String(i.item.id), raw: JSON.stringify(i.item), baseHash: i.baseRaw != null ? _itemHash(i.baseRaw) : null })),
        deletes: [],
      });
      return { conflicts: r.conflicts.map((c: any) => String(c.id)) };
    },
    async writeGoals(items) {
      await applyBlobChanges(db, uid, "goals", { upserts: items.map((i) => ({ id: String(i.item.id), raw: JSON.stringify(i.item), baseHash: _itemHash(JSON.stringify(i.base)) })), deletes: [] });
    },
  };
  return { data, today: userNow(userTz(prefs)).ymd, tz: userTz(prefs), userName: String(user.name || user.email || "Owner") };
}

export function newIdAbove(taken: Iterable<unknown>, now = Date.now()): number {
  let m = 0;
  Array.from(taken).forEach((v) => { const n = Number(v); if (Number.isFinite(n) && n > m) m = n; });
  return Math.max(m + 1, now);
}

const INSTRUCTIONS = "LevelUp is the owner's second brain: tasks (with a four-quadrant priority matrix), My Day, projects, goals, notes and calendar. Use `today` to start planning a day, `find_tasks` / `get_task` to look things up, and the write tools to add, change or complete tasks and add notes. Every task and note line starts with its id: pass ids back rather than titles when you can. Dates are the owner's local days. Nothing can be deleted from here.";

export function registerMcpRoutes(app: Express, deps: Partial<McpDeps> = {}) {
  const D: McpDeps = { ...defaultDeps, ...deps };
  const S = () => signer(D.secret());
  const base = () => D.origin();
  const waits = new Map<string, any>();
  const used = new Map<string, number>();
  const limited = (key: string, n: number) => { if (blocked(key, n, 15 * 60e3)) return true; hit(key, n, 15 * 60e3); return false; };
  const oauthErr = (res: any, status: number, error: string, description: string) => res.status(status).set("Cache-Control", "no-store").json({ error, error_description: description });
  const page = (res: any, status: number, title: string, body: string) => {
    res.status(status).set({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' https://claude.ai https://claude.com http://localhost:* http://127.0.0.1:*; base-uri 'none'; frame-ancestors 'none'" });
    res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>
<style>body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;background:#f6f7fb;color:#151a2d;display:grid;place-items:center;min-height:100vh;padding:16px;box-sizing:border-box}
@media (prefers-color-scheme:dark){body{background:#11131c;color:#eceef7}.card{background:#1a1d2a!important;border-color:#2c3042!important}.ghost{color:#eceef7!important;border-color:#3a3f55!important}a{color:#9db4ff}}
.card{max-width:32rem;background:#fff;border:1px solid #e2e5ef;border-radius:14px;padding:24px}h1{font-size:19px;margin:0 0 10px}p,li{margin:0 0 10px}ul{padding-left:20px}
.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}button,.btn{font:inherit;font-weight:600;border-radius:9px;padding:9px 14px;cursor:pointer;border:1px solid #3b5bdb;background:#3b5bdb;color:#fff;text-decoration:none}.ghost{background:transparent;color:#151a2d;border-color:#d3d7e4}</style></head><body><main class="card">${body}</main></body></html>`);
  };
  const back = (res: any, redirectUri: string, params: Record<string, unknown>) => {
    const u = new URL(redirectUri);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") u.searchParams.set(k, String(v));
    res.set("Cache-Control", "no-store").redirect(302, u.toString());
  };

  const meta = () => ({
    issuer: base(),
    authorization_endpoint: `${base()}${P}/authorize`,
    token_endpoint: `${base()}${P}/token`,
    registration_endpoint: `${base()}${P}/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["levelup"],
  });
  const resourceMeta = () => ({ resource: `${base()}/mcp`, authorization_servers: [base()], scopes_supported: ["levelup"], bearer_methods_supported: ["header"], resource_name: "LevelUp" });
  for (const p of ["/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"]) app.get(p, (_req, res) => { res.set({ "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" }).json(meta()); });
  for (const p of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) app.get(p, (_req, res) => { res.set({ "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" }).json(resourceMeta()); });

  app.post(`${P}/register`, (req, res) => {
    if (limited(`mcpreg:${clientIp(req)}`, 30)) return oauthErr(res, 429, "invalid_request", "too many registrations");
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.map(String).slice(0, 5) : [];
    if (!uris.length || !uris.every(redirectOk)) return oauthErr(res, 400, "invalid_redirect_uri", "Only Claude's own sign-in addresses (claude.ai, claude.com) and this computer's loopback can connect to LevelUp.");
    const name = String(b.client_name || "Claude").replace(new RegExp("[^\\p{L}\\p{N} .,()'&-]", "gu"), "").slice(0, 60) || "Claude";
    const client_id = S().make("lc", { n: name, r: uris, at: Date.now() });
    res.status(201).set("Cache-Control", "no-store").json({ client_id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: uris, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" });
  });

  app.get(`${P}/authorize`, async (req, res) => {
    let q: any = { ...req.query };
    if (q.rid) {
      q = waits.get(String(q.rid));
      if (!q) return page(res, 400, "Start again", "<h1>That sign-in expired</h1><p>Start connecting again from Claude.</p>");
    }
    const client = S().read("lc", q.client_id);
    // an unknown client or a redirect address it didn't register: never redirect (RFC 6749 4.1.2.1)
    if (!client || !client.r?.includes(q.redirect_uri) || !redirectOk(q.redirect_uri)) return page(res, 400, "Can't connect", "<h1>This connection request isn't valid</h1><p>Start connecting again from Claude's own settings.</p>");
    if (q.response_type !== "code") return back(res, q.redirect_uri, { error: "unsupported_response_type", state: q.state });
    if (q.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(String(q.code_challenge || ""))) return back(res, q.redirect_uri, { error: "invalid_request", error_description: "PKCE S256 is required", state: q.state });
    const user = await D.sessionUser(req);
    if (!user) {
      const rid = crypto.randomBytes(9).toString("base64url");
      waits.set(rid, q);
      if (waits.size > 200) waits.delete(waits.keys().next().value as string);
      setTimeout(() => waits.delete(rid), 30 * 60e3).unref?.();
      return page(res, 200, "Sign in to LevelUp", `<h1>Sign in to LevelUp first</h1><p>To connect ${esc(client.n)}, sign in to LevelUp in this browser as the owner, then come back to this tab.</p>
<div class="row"><a class="btn" href="/" target="_blank" rel="noopener">Sign in to LevelUp</a><a class="btn ghost" href="${P}/authorize?rid=${rid}">I've signed in: continue</a></div>`);
    }
    if (!(await D.allowed(user).catch(() => false))) return page(res, 403, "Owner only", "<h1>Only the owner can connect Claude</h1><p>LevelUp for Claude is available to the owner's own account only.</p>");
    const ticket = S().make("ok", { q, u: Number(user.id), x: Date.now() + 10 * 60e3 });
    page(res, 200, "Connect Claude to LevelUp", `<h1>Connect ${esc(client.n)} to LevelUp?</h1>
<p>Signed in as <b>${esc(user.name || user.email || "you")}</b>. ${esc(client.n)} will be able to:</p>
<ul><li>read your tasks, My Day, projects, goals, notes and calendar;</li><li>add and change tasks (including marking them done) and add notes.</li></ul>
<p>It can't delete anything, and it can't see Money. It answers to <b>${esc(new URL(q.redirect_uri).host)}</b>. Sign it out any time: Fleet page → LevelUp for Claude → Sign Claude out.</p>
<form method="post" action="${P}/approve" class="row"><input type="hidden" name="t" value="${esc(ticket)}"><button name="yes" value="1">Allow</button><button class="ghost" name="yes" value="0">Cancel</button></form>`);
  });

  app.post(`${P}/approve`, async (req, res) => {
    const o = req.headers.origin;
    if (o && o !== base()) return page(res, 403, "Refused", "<h1>Refused</h1>");
    const t = S().read("ok", req.body?.t);
    if (!t) return page(res, 400, "Expired", "<h1>That took too long</h1><p>Start connecting again from Claude.</p>");
    const q = t.q;
    if (String(req.body?.yes) !== "1") return back(res, q.redirect_uri, { error: "access_denied", state: q.state });
    const user = await D.sessionUser(req);
    if (!user || Number(user.id) !== t.u || !(await D.allowed(user).catch(() => false))) return page(res, 403, "Sign in again", "<h1>Sign in again</h1><p>Start connecting again from Claude.</p>");
    const code = S().make("cd", { c: clientKey(String(q.client_id)), r: q.redirect_uri, ch: q.code_challenge, u: t.u, n: crypto.randomBytes(8).toString("hex"), x: Date.now() + CODE_MS });
    await D.audit(user, req, "mcp.connect", { targetType: "mcp", targetId: String(new URL(q.redirect_uri).host) }).catch(() => {});
    back(res, q.redirect_uri, { code, state: q.state, iss: base() });
  });

  app.post(`${P}/token`, async (req, res) => {
    if (limited(`mcptok:${clientIp(req)}`, 60)) return oauthErr(res, 429, "invalid_request", "too many tries");
    const b = req.body && typeof req.body === "object" ? req.body : {};
    const client = S().read("lc", b.client_id);
    if (!client) return oauthErr(res, 401, "invalid_client", "unknown client");
    const ck = clientKey(String(b.client_id));
    const issue = async (u: number) => {
      const user = await D.loadUser(u).catch(() => null);
      if (!user || !(await D.allowed(user).catch(() => false))) return oauthErr(res, 400, "invalid_grant", "this account can't use LevelUp for Claude");
      const w = await D.wsOf(user);
      const e = await D.epoch(user);
      res.set({ "Cache-Control": "no-store", Pragma: "no-cache" }).json({
        access_token: S().make("at", { c: ck, u, w, e, x: Date.now() + ACCESS_MS }), token_type: "Bearer", expires_in: ACCESS_MS / 1000,
        refresh_token: S().make("rt", { c: ck, u, w, e, n: crypto.randomBytes(6).toString("hex"), x: Date.now() + REFRESH_MS }), scope: "levelup",
      });
    };
    if (b.grant_type === "authorization_code") {
      const c = S().read("cd", b.code);
      if (!c || c.c !== ck || c.r !== b.redirect_uri || used.has(c.n)) return oauthErr(res, 400, "invalid_grant", "that code isn't valid");
      if (!pkceOk(b.code_verifier, c.ch)) return oauthErr(res, 400, "invalid_grant", "PKCE check failed");
      used.set(c.n, c.x);
      used.forEach((x, k) => { if (x < Date.now()) used.delete(k); });
      return issue(c.u);
    }
    if (b.grant_type === "refresh_token") {
      const r = S().read("rt", b.refresh_token);
      if (!r || r.c !== ck) return oauthErr(res, 400, "invalid_grant", "connect again");
      const user = await D.loadUser(r.u).catch(() => null);
      if (!user || r.e !== (await D.epoch(user))) return oauthErr(res, 400, "invalid_grant", "signed out: connect again");
      return issue(r.u);
    }
    return oauthErr(res, 400, "unsupported_grant_type", "authorization_code or refresh_token");
  });

  const unauthorized = (res: any, bad: boolean) => res.status(401).set({ "WWW-Authenticate": `Bearer resource_metadata="${base()}/.well-known/oauth-protected-resource"${bad ? ', error="invalid_token"' : ""}`, "Cache-Control": "no-store" }).json({ error: "invalid_token" });
  app.all("/mcp", async (req, res) => {
    const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ""));
    const tok = m && S().read("at", m[1].trim());
    if (!tok) return unauthorized(res, !!m);
    const user = await D.loadUser(tok.u).catch(() => null);
    if (!user || !(await D.allowed(user).catch(() => false)) || tok.e !== (await D.epoch(user))) return unauthorized(res, true);
    if (req.method === "DELETE") return res.status(204).end();
    if (req.method !== "POST") return res.status(405).set("Allow", "POST").end();
    const msg = req.body;
    if (msg == null || typeof msg !== "object") return res.status(400).json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    let ctx: Awaited<ReturnType<McpDeps["data"]>> | null = null;
    const one = async (r: any) => {
      if (!r || r.jsonrpc !== "2.0" || typeof r.method !== "string") return { jsonrpc: "2.0", id: r?.id ?? null, error: { code: -32600, message: "Invalid request" } };
      if (r.id === undefined || r.id === null) return null; // a notification
      const ok = (result: unknown) => ({ jsonrpc: "2.0", id: r.id, result });
      if (r.method === "initialize") {
        const want = r.params?.protocolVersion;
        return ok({ protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: "levelup", title: "LevelUp", version: "1.0.0" }, instructions: INSTRUCTIONS });
      }
      if (r.method === "ping") return ok({});
      if (r.method === "tools/list") return ok({ tools: TOOLS });
      if (r.method === "tools/call") {
        const name = String(r.params?.name ?? "");
        if (!TOOL_NAMES.has(name)) return { jsonrpc: "2.0", id: r.id, error: { code: -32602, message: `Unknown tool: ${name.slice(0, 60)}` } };
        try {
          ctx = ctx || (await D.data(user));
          const out = await runTool(name, r.params?.arguments ?? {}, { ...ctx, nowIso: new Date().toISOString(), newId: (t) => newIdAbove(t) });
          if (out.changed) await D.audit(user, req, `mcp.${name}`, { targetType: out.changed.kind, targetId: out.changed.id }).catch(() => {});
          return ok({ content: [{ type: "text", text: out.text }], isError: !!out.isError });
        } catch (e) {
          console.error("[mcp]", name, (e as Error)?.message);
          return ok({ content: [{ type: "text", text: `LevelUp couldn't do that: ${String((e as Error)?.message || e).slice(0, 300)}` }], isError: true });
        }
      }
      return { jsonrpc: "2.0", id: r.id, error: { code: -32601, message: "Method not found" } };
    };
    res.set("Cache-Control", "no-store");
    if (Array.isArray(msg)) {
      const out: any[] = [];
      for (const r of msg.slice(0, 20)) { const o = await one(r); if (o) out.push(o); } // in order: a later call may read an earlier write
      return out.length ? res.json(out) : res.status(202).end();
    }
    const out = await one(msg);
    return out ? res.json(out) : res.status(202).end();
  });
}
