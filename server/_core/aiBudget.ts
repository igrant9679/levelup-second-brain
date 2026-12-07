/**
 * AI spending limits and alerts (build -306), on top of the spending recorded
 * since -305 (ai_usage).
 *
 * Three limits, all per calendar month (UTC) and in US dollars:
 *
 *   1. LevelUp's monthly budget — what LevelUp may spend on its OWN keys
 *      (keySource "platform") across every workspace. Operator only.
 *      system_settings `aiBudget` = { monthlyUsd, perWorkspaceUsd, atLimit }.
 *   2. A per-workspace limit on LevelUp's keys — `perWorkspaceUsd` is the
 *      default for every workspace; workspace_settings `aiPlatformLimitUsd`
 *      overrides it for one workspace ("none" = no limit). Operator only.
 *   3. A workspace's own-key budget — workspace_settings `aiOwnBudget`
 *      = { monthlyUsd }: what its own keys may cost. Set by its owner / admins.
 *      ALERTS ONLY: it is their money and their key, so LevelUp never stops it.
 *
 * At 80 % and 100 % of each limit one email goes out (send ledger kind
 * `aibudget`, so once per month per level whatever the number of servers):
 * LevelUp's budget → the operator; a workspace limit → that workspace's owner
 * (and the operator at 100 %); an own-key budget → that workspace's owner.
 *
 * What happens at 100 % of limits 1 and 2 is the operator's choice (`atLimit`):
 *   "notify" (default) — the emails only; AI keeps working;
 *   "stop"   — LevelUp's keys stop answering for the rest of the month (for
 *              everyone at limit 1, for that workspace at limit 2). A workspace
 *              with its own key is never affected. The message tells people to
 *              add their own key in Settings → AI Features.
 * Costs are what -305 records (OpenRouter's reported cost, otherwise worked out
 * from published prices), so a limit can be passed by the cost of the calls
 * already running when it is reached.
 */
import { sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { getDb } from "../db";

export type AtLimit = "notify" | "stop";
export type BudgetConfig = { monthlyUsd: number | null; perWorkspaceUsd: number | null; atLimit: AtLimit };
export type Level = 0 | 80 | 100;

export const BUDGET_KEY = "aiBudget";
export const WS_LIMIT_KEY = "aiPlatformLimitUsd";
export const OWN_BUDGET_KEY = "aiOwnBudget";
const MAX_USD = 1_000_000;

/** A positive dollar amount, or null. */
export function usdOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(MAX_USD, Math.round(n * 100) / 100);
}

export function normalizeBudget(raw: unknown): BudgetConfig {
  let o: any = raw;
  if (typeof raw === "string") { try { o = JSON.parse(raw); } catch { o = null; } }
  o = o && typeof o === "object" ? o : {};
  return { monthlyUsd: usdOrNull(o.monthlyUsd), perWorkspaceUsd: usdOrNull(o.perWorkspaceUsd), atLimit: o.atLimit === "stop" ? "stop" : "notify" };
}

/** A workspace's limit on LevelUp's keys: its own override ("none" = no limit), else the default. */
export function workspaceLimit(override: string | null | undefined, cfg: BudgetConfig): number | null {
  const v = String(override ?? "").trim();
  if (v === "none") return null;
  if (v) return usdOrNull(v);
  return cfg.perWorkspaceUsd;
}

/** How far into a limit a spend is: 0, 80 or 100 (%). No limit → 0. */
export function levelReached(spentMicros: number, limitUsd: number | null): Level {
  if (!limitUsd || limitUsd <= 0) return 0;
  const spent = (Number(spentMicros) || 0) / 1e6;
  if (spent >= limitUsd) return 100;
  if (spent >= limitUsd * 0.8) return 80;
  return 0;
}

/** "YYYY-MM" and the month's first day, UTC. */
export function monthOf(now: Date = new Date()): { ym: string; start: string } {
  const ym = now.toISOString().slice(0, 7);
  return { ym, start: `${ym}-01` };
}

// ── settings ─────────────────────────────────────────────────────────────────

export async function budgetConfig(): Promise<BudgetConfig> {
  try {
    const { getSystemSetting } = await import("../db");
    return normalizeBudget(await getSystemSetting(BUDGET_KEY));
  } catch { return normalizeBudget(null); }
}

export async function setBudgetConfig(input: Partial<BudgetConfig>): Promise<BudgetConfig> {
  const cur = await budgetConfig();
  const next = normalizeBudget({ ...cur, ...input });
  const { setSystemSetting } = await import("../db");
  await setSystemSetting(BUDGET_KEY, JSON.stringify(next));
  _cache = null;
  return next;
}

/** The workspace's own override: a dollar amount, "none", or undefined (the default applies). */
export async function workspaceOverride(wsId: number): Promise<string | undefined> {
  if (!(wsId > 0)) return undefined;
  const { getWorkspaceSetting } = await import("./workspace");
  const v = String((await getWorkspaceSetting(wsId, WS_LIMIT_KEY)) ?? "").trim();
  return v === "none" ? "none" : usdOrNull(v) != null ? String(usdOrNull(v)) : undefined;
}

/** "default" clears the override; "none" = no limit; a number = that limit. */
export async function setWorkspaceOverride(wsId: number, limit: "default" | "none" | number): Promise<void> {
  const ws = await import("./workspace");
  if (limit === "default") await ws.deleteWorkspaceSetting(wsId, WS_LIMIT_KEY);
  else if (limit === "none") await ws.setWorkspaceSetting(wsId, WS_LIMIT_KEY, "none");
  else {
    const n = usdOrNull(limit);
    if (n == null) throw new TRPCError({ code: "BAD_REQUEST", message: "Enter an amount above $0, or choose no limit." });
    await ws.setWorkspaceSetting(wsId, WS_LIMIT_KEY, String(n));
  }
  _cache = null;
}

export async function ownBudget(wsId: number): Promise<number | null> {
  if (!(wsId > 0)) return null;
  const { getWorkspaceSetting } = await import("./workspace");
  return normalizeOwn(await getWorkspaceSetting(wsId, OWN_BUDGET_KEY));
}
function normalizeOwn(raw: unknown): number | null {
  let o: any = raw;
  if (typeof raw === "string") { try { o = JSON.parse(raw); } catch { o = null; } }
  return usdOrNull(o?.monthlyUsd);
}

export async function setOwnBudget(wsId: number, monthlyUsd: number | null): Promise<number | null> {
  const ws = await import("./workspace");
  const n = usdOrNull(monthlyUsd);
  if (n == null) await ws.deleteWorkspaceSetting(wsId, OWN_BUDGET_KEY);
  else await ws.setWorkspaceSetting(wsId, OWN_BUDGET_KEY, JSON.stringify({ monthlyUsd: n }));
  return n;
}

// ── this month's spending ────────────────────────────────────────────────────

export type MonthSpend = { ym: string; platform: number; byWs: Map<number, { platform: number; own: number }> };
let _cache: { at: number; v: MonthSpend } | null = null;
const CACHE_MS = 30_000;

const rowsOf = (r: any): any[] => (Array.isArray(r?.[0]) ? r[0] : Array.isArray(r) ? r : []);

/** Micro-dollars spent this month: on LevelUp's keys in all, and per workspace on LevelUp's / its own keys. */
export async function monthSpend(fresh = false, now: Date = new Date()): Promise<MonthSpend> {
  const { ym, start } = monthOf(now);
  if (!fresh && _cache && _cache.v.ym === ym && Date.now() - _cache.at < CACHE_MS) return _cache.v;
  const v: MonthSpend = { ym, platform: 0, byWs: new Map() };
  const db: any = await getDb();
  if (db) {
    // tenancy: platform — month totals per workspace (amounts only), for the limits in this file
    const r = await db.execute(sql`SELECT workspaceId, keySource, SUM(costMicros) AS micros FROM ai_usage WHERE day >= ${start} GROUP BY workspaceId, keySource`);
    for (const row of rowsOf(r)) {
      const ws = Number(row.workspaceId) || 0, m = Number(row.micros) || 0, src = String(row.keySource || "");
      const e = v.byWs.get(ws) || { platform: 0, own: 0 };
      if (src === "platform") { e.platform += m; v.platform += m; }
      else if (src === "workspace" || src === "typed") e.own += m;
      v.byWs.set(ws, e);
    }
  }
  _cache = { at: Date.now(), v };
  return v;
}

/** recordAIUsage tells us about each new cost, so the limits don't wait for the cache. */
export function noteSpend(workspaceId: number, keySource: string, micros: number): void {
  if (!(micros > 0)) return;
  if (_cache && _cache.v.ym === monthOf().ym) {
    const e = _cache.v.byWs.get(workspaceId) || { platform: 0, own: 0 };
    if (keySource === "platform") { e.platform += micros; _cache.v.platform += micros; }
    else if (keySource === "workspace" || keySource === "typed") e.own += micros;
    _cache.v.byWs.set(workspaceId, e);
  }
  if (keySource === "platform" || keySource === "workspace" || keySource === "typed") scheduleAlertCheck();
}

// ── stopping LevelUp's keys ──────────────────────────────────────────────────

export type Block = { scope: "platform" | "workspace"; message: string } | null;

export const PLATFORM_STOP_MSG = "LevelUp’s AI allowance for this month is used up. To keep using AI now, add your own AI key in Settings → AI Features.";
export const WORKSPACE_STOP_MSG = "This workspace’s AI allowance on LevelUp’s key is used up for this month. To keep using AI now, add your own AI key in Settings → AI Features.";

/** Whether LevelUp's keys may answer for this workspace right now. Only "stop" ever blocks. */
export async function platformBlock(wsId: number | null | undefined): Promise<Block> {
  try {
    const cfg = await budgetConfig();
    if (cfg.atLimit !== "stop") return null;
    const w = Number(wsId) || 0;
    const limit = w > 0 ? workspaceLimit(await workspaceOverride(w), cfg) : null;
    if (!cfg.monthlyUsd && !limit) return null;
    const s = await monthSpend();
    if (levelReached(s.platform, cfg.monthlyUsd) === 100) return { scope: "platform", message: PLATFORM_STOP_MSG };
    if (limit && levelReached(s.byWs.get(w)?.platform || 0, limit) === 100) return { scope: "workspace", message: WORKSPACE_STOP_MSG };
    return null;
  } catch (e) {
    // A limit that can't be read never stops AI.
    console.warn("[ai-budget] could not check the limits:", String((e as Error)?.message || e).slice(0, 160));
    return null;
  }
}

/** For requests: throws the message people see. */
export async function assertPlatformBudget(wsId: number | null | undefined): Promise<void> {
  const b = await platformBlock(wsId);
  if (b) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: b.message });
}

// ── what the screens show ────────────────────────────────────────────────────

const usd = (micros: number) => Math.round((Number(micros) || 0) / 1e4) / 100;

/** Settings → AI Features, for the workspace's owner / admins. */
export async function workspaceBudgetStatus(wsId: number) {
  const cfg = await budgetConfig();
  const s = await monthSpend();
  const e = s.byWs.get(wsId) || { platform: 0, own: 0 };
  const limit = workspaceLimit(await workspaceOverride(wsId), cfg);
  const own = await ownBudget(wsId);
  const block = await platformBlock(wsId);
  return {
    month: s.ym,
    platform: { spent: usd(e.platform), limitUsd: limit, level: levelReached(e.platform, limit), atLimit: cfg.atLimit, stopped: !!block, stopScope: block?.scope || null },
    own: { spent: usd(e.own), monthlyUsd: own, level: levelReached(e.own, own) },
  };
}

/** Platform console → AI spending: the budget and every workspace that spent or has its own limit. */
export async function platformBudgetStatus() {
  const cfg = await budgetConfig();
  const s = await monthSpend(true);
  const ids = new Set<number>();
  s.byWs.forEach((e, id) => { if (id > 0 && e.platform > 0) ids.add(id); });
  const db: any = await getDb();
  if (db) {
    try {
      // tenancy: operator only — which workspaces have their own limit on LevelUp's key
      const r = await db.execute(sql`SELECT workspaceId FROM workspace_settings WHERE \`key\` = ${WS_LIMIT_KEY}`);
      for (const row of rowsOf(r)) { const id = Number(row.workspaceId); if (id > 0) ids.add(id); }
    } catch { /* spenders only */ }
  }
  const { getWorkspace } = await import("./workspace");
  const workspaces: Array<{ workspaceId: number; name: string; spent: number; override: string; limitUsd: number | null; level: Level }> = [];
  for (const id of Array.from(ids)) {
    const w: any = await getWorkspace(id);
    if (!w || w.deletedAt) continue;
    const ov = await workspaceOverride(id);
    const limit = workspaceLimit(ov, cfg);
    const spent = s.byWs.get(id)?.platform || 0;
    workspaces.push({ workspaceId: id, name: String(w.name || `Workspace ${id}`), spent: usd(spent), override: ov ?? "default", limitUsd: limit, level: levelReached(spent, limit) });
  }
  workspaces.sort((a, b) => b.spent - a.spent || a.name.localeCompare(b.name));
  return { config: cfg, month: s.ym, platformSpent: usd(s.platform), level: levelReached(s.platform, cfg.monthlyUsd), stopped: cfg.atLimit === "stop" && levelReached(s.platform, cfg.monthlyUsd) === 100, workspaces };
}

// ── alerts ───────────────────────────────────────────────────────────────────

let _timer: ReturnType<typeof setTimeout> | null = null;
let _lastCheck = 0;
function scheduleAlertCheck(): void {
  if (_timer || process.env.VITEST) return;
  const wait = Math.max(5_000, 60_000 - (Date.now() - _lastCheck));
  _timer = setTimeout(() => {
    _timer = null;
    void import("./lifecycle").then(({ job }) => job("ai-budget", () => checkBudgetAlerts())).catch(() => { /* next tick */ });
  }, wait);
  (_timer as any).unref?.();
}

type Mail = { to: string; subject: string; html: string; workspaceId: number | null };
export type AlertIo = {
  claim: (userId: number, period: string) => Promise<boolean>;
  release: (userId: number, period: string) => Promise<void>;
  send: (m: Mail) => Promise<boolean>;
  operator: () => Promise<{ id: number; email: string | null; wsId: number | null } | null>;
  owner: (wsId: number) => Promise<{ id: number; email: string | null } | null>;
  wsName: (wsId: number) => Promise<string>;
  ownBudgets: () => Promise<Map<number, number>>;
};

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as any)[c]);
const money = (u: number) => `$${u.toFixed(2)}`;

async function realIo(): Promise<AlertIo> {
  const db: any = await getDb();
  const { claimSend, releaseSend } = await import("./sendLedger");
  return {
    claim: (userId, period) => claimSend(db, userId, "aibudget", period),
    release: (userId, period) => releaseSend(db, userId, "aibudget", period),
    send: async (m) => {
      const { sendEmail } = await import("./sendEmail");
      return sendEmail({ to: m.to, subject: m.subject, html: m.html, kind: "account", workspaceId: m.workspaceId, senderUserId: null } as any);
    },
    operator: async () => {
      const { users } = await import("../../drizzle/schema");
      const { and, eq, isNull } = await import("drizzle-orm");
      // tenancy: operator — the platform operator's own login row (for its alerts)
      const [u] = await db.select({ id: users.id, email: users.email }).from(users).where(and(eq(users.platformRole, "operator"), isNull(users.accountId))).limit(1);
      if (!u) return null;
      const { operatorWorkspaceId } = await import("./mailTrust");
      return { id: Number(u.id), email: u.email || null, wsId: await operatorWorkspaceId() };
    },
    owner: async (wsId) => { const { ownerContact } = await import("./billing"); const o = await ownerContact(wsId); return o ? { id: o.id, email: o.email } : null; },
    wsName: async (wsId) => { const { getWorkspace } = await import("./workspace"); return String((await getWorkspace(wsId))?.name || `Workspace ${wsId}`); },
    ownBudgets: async () => {
      const out = new Map<number, number>();
      // tenancy: platform — which workspaces set a budget for their own keys (amount only)
      const r = await db.execute(sql`SELECT workspaceId, value FROM workspace_settings WHERE \`key\` = ${OWN_BUDGET_KEY}`);
      for (const row of rowsOf(r)) { const n = normalizeOwn(row.value); if (n && Number(row.workspaceId) > 0) out.set(Number(row.workspaceId), n); }
      return out;
    },
  };
}

/**
 * Claim the level (and, at 100 %, the 80 % level too, so it never follows
 * late), send, and give the claim back if the mail did not go so the next
 * check tries again.
 */
async function alertOnce(io: AlertIo, userId: number, key: string, level: Level, mails: Mail[]): Promise<boolean> {
  const period = `${key}:${level}`;
  if (!(await io.claim(userId, period))) return false;
  if (level === 100) await io.claim(userId, `${key}:80`);
  let ok = mails.length > 0;
  for (const m of mails) { if (!m.to) continue; ok = (await io.send(m)) && ok; }
  if (!ok) { await io.release(userId, period); if (level === 100) await io.release(userId, `${key}:80`); }
  return ok;
}

/** Look at every limit and send what is due. Returns the number of alerts sent. */
export async function checkBudgetAlerts(o: { now?: Date; io?: AlertIo } = {}): Promise<number> {
  _lastCheck = Date.now();
  const now = o.now || new Date();
  const io = o.io || (await realIo());
  const cfg = await budgetConfig();
  const s = await monthSpend(true, now);
  const { appOrigin } = await import("./appOrigin");
  const app = appOrigin();
  let sent = 0;
  const op = await io.operator().catch(() => null);
  const stopping = cfg.atLimit === "stop";

  // 1. LevelUp's own budget → the operator
  const pl = levelReached(s.platform, cfg.monthlyUsd);
  if (pl && op?.email) {
    const subject = pl === 100 ? `LevelUp has reached its AI budget for ${s.ym}` : `LevelUp has used 80% of its AI budget for ${s.ym}`;
    const html = `<p>AI on LevelUp’s own keys has cost <b>${money(usd(s.platform))}</b> this month, against a budget of <b>${money(cfg.monthlyUsd!)}</b>.</p>`
      + (pl === 100 ? (stopping ? `<p>LevelUp’s keys have stopped answering until the 1st. Workspaces with their own AI key are not affected; the others are asked to add one.</p>` : `<p>AI keeps working — your setting is to be told only. You can raise the budget or switch it to stop at the limit.</p>`) : "")
      + `<p><a href="${app}/?console=ai-spend">Open AI spending</a></p>`;
    if (await alertOnce(io, op.id, `${s.ym}:p`, pl, [{ to: op.email, subject, html, workspaceId: op.wsId }])) sent++;
  }

  // 2. per-workspace limits on LevelUp's keys → the workspace's owner (+ the operator at 100 %)
  for (const [wsId, e] of Array.from(s.byWs.entries())) {
    if (!(wsId > 0) || !(e.platform > 0)) continue;
    const limit = workspaceLimit(await workspaceOverride(wsId).catch(() => undefined), cfg);
    const lv = levelReached(e.platform, limit);
    if (!lv) continue;
    const owner = await io.owner(wsId).catch(() => null);
    if (!owner) continue;
    const name = await io.wsName(wsId);
    const subject = lv === 100 ? `${name} has reached its AI allowance for ${s.ym}` : `${name} has used 80% of its AI allowance for ${s.ym}`;
    const html = `<p>AI in <b>${esc(name)}</b> on LevelUp’s shared key has cost <b>${money(usd(e.platform))}</b> this month, against an allowance of <b>${money(limit!)}</b>.</p>`
      + (lv === 100 && stopping ? `<p>LevelUp’s key has stopped answering for this workspace until the 1st. To keep using AI now, add your own AI key in Settings → AI Features.</p>`
        : `<p>To avoid running out, you can add your own AI key in Settings → AI Features — your own key isn’t counted against this allowance.</p>`)
      + `<p><a href="${app}/">Open LevelUp</a></p>`;
    const mails: Mail[] = [];
    if (owner.email) mails.push({ to: owner.email, subject, html, workspaceId: wsId });
    if (lv === 100 && op?.email && op.email !== owner.email) {
      mails.push({ to: op.email, subject: `${name} has reached its AI limit on LevelUp’s key (${s.ym})`, workspaceId: op.wsId,
        html: `<p><b>${esc(name)}</b> has spent <b>${money(usd(e.platform))}</b> on LevelUp’s key this month (limit ${money(limit!)}). ${stopping ? "LevelUp’s key has stopped answering for it." : "AI keeps working — your setting is to be told only."}</p><p><a href="${app}/?console=ai-spend">Open AI spending</a></p>` });
    }
    if (await alertOnce(io, owner.id, `${s.ym}:w${wsId}`, lv, mails)) sent++;
  }

  // 3. own-key budgets → the workspace's owner (alerts only)
  const budgets = await io.ownBudgets().catch(() => new Map<number, number>());
  for (const [wsId, monthlyUsd] of Array.from(budgets.entries())) {
    const spent = s.byWs.get(wsId)?.own || 0;
    const lv = levelReached(spent, monthlyUsd);
    if (!lv) continue;
    const owner = await io.owner(wsId).catch(() => null);
    if (!owner?.email) continue;
    const name = await io.wsName(wsId);
    const subject = lv === 100 ? `${name}: your AI keys have reached your budget for ${s.ym}` : `${name}: your AI keys have used 80% of your budget for ${s.ym}`;
    const html = `<p>AI on <b>${esc(name)}</b>’s own keys has cost about <b>${money(usd(spent))}</b> this month, against the budget of <b>${money(monthlyUsd)}</b> you set.</p>`
      + `<p>Nothing has been stopped — the budget only sends these emails. Your AI provider’s own bill is the exact figure.</p><p><a href="${app}/">Open LevelUp</a> → Settings → AI Features</p>`;
    if (await alertOnce(io, owner.id, `${s.ym}:o${wsId}`, lv, [{ to: owner.email, subject, html, workspaceId: wsId }])) sent++;
  }
  return sent;
}

/** Every 30 minutes, so an alert is never lost to a restart or another server. */
export function startAIBudgetJob(): void {
  const tick = () => { void import("./lifecycle").then(({ job }) => job("ai-budget", () => checkBudgetAlerts())).catch((e) => console.error("[ai-budget] tick failed:", e)); };
  setTimeout(tick, 4 * 60 * 1000);
  setInterval(tick, 30 * 60 * 1000);
}

/** For tests only. */
export function _resetBudgetForTests(): void { _cache = null; _lastCheck = 0; if (_timer) { clearTimeout(_timer); _timer = null; } }
