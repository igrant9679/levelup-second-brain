/**
 * AI spending (build -305).
 *
 * Until now LevelUp counted AI CALLS per day (usage_counters, for the daily
 * allowance) but never tokens or dollars — although OpenRouter reports the cost
 * of every answer and the other providers report tokens. This records every
 * answered AI call in ai_usage (daily running totals), so the operator can see
 * what AI costs, per workspace and per model, and above all what LevelUp pays
 * on its OWN keys for workspaces that have none.
 *
 *   recordAIUsage({ provider, model, keySource, inputTokens, outputTokens, costUsd })
 *
 * is called by the shared dispatch (aiProviders.ts callAIProvider /
 * callAIProviderChat) after every answer, never throws, and never delays the
 * answer (the write is not awaited by callers that don't want to). The
 * workspace and member come from memberContext (the request's member, or the
 * member a background job set).
 *
 * Cost:
 *   - OpenRouter reports it (usage.cost) → stored as reported.
 *   - OpenAI / Anthropic / Google report tokens only → priced from OpenRouter's
 *     public model list when it is already loaded (it lists these same models
 *     at the providers' own prices), else from the small table below → stored
 *     as ESTIMATED (estimatedMicros), so screens can say "about".
 *   - the built-in model, or a model with no known price → counted in
 *     unpricedCalls.
 * Money is kept in micro-dollars (integers): $1 = 1,000,000.
 */
import { sql } from "drizzle-orm";
import { getDb } from "../db";

export type KeySource = "platform" | "workspace" | "typed" | "builtin" | "unknown";

export type UsageInput = {
  provider: string;
  model?: string | null;
  keySource?: KeySource;
  inputTokens?: number | null;
  outputTokens?: number | null;
  /** Reported by the provider (OpenRouter), USD. */
  costUsd?: number | null;
};

/**
 * Prices (USD per million tokens) of the models LevelUp calls directly, used
 * only when OpenRouter's model list isn't loaded. Published list prices as of
 * 2026-12; anything priced from here is stored as an estimate.
 */
export const FALLBACK_PRICES: Record<string, { inPerM: number; outPerM: number }> = {
  "openai:gpt-4o-mini": { inPerM: 0.15, outPerM: 0.6 },
  "claude:claude-haiku-4-5": { inPerM: 1, outPerM: 5 },
  "gemini:gemini-2.5-flash": { inPerM: 0.3, outPerM: 2.5 },
};

/** The id OpenRouter lists the same model under. */
export function openRouterIdFor(provider: string, model: string): string | null {
  const m = String(model || "").trim();
  if (!m) return null;
  if (provider === "openai") return `openai/${m}`;
  if (provider === "gemini") return `google/${m}`;
  if (provider === "claude") return `anthropic/${m.replace(/-(\d+)-(\d+)$/, "-$1.$2")}`;
  return null;
}

async function priceFor(provider: string, model: string): Promise<{ inPerM: number; outPerM: number } | null> {
  try {
    const orId = openRouterIdFor(provider, model);
    if (orId) {
      const { cachedOpenRouterModels, perMillion } = await import("./openRouter");
      const hit = (cachedOpenRouterModels() || []).find((x) => x.id === orId);
      const i = hit ? perMillion(hit.pricing?.prompt) : null, o = hit ? perMillion(hit.pricing?.completion) : null;
      if (i != null && o != null) return { inPerM: i, outPerM: o };
    }
  } catch { /* table below */ }
  return FALLBACK_PRICES[`${provider}:${model}`] || null;
}

const toInt = (v: unknown) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? n : 0; };

/** What one call adds to the day's row (pure apart from the price lookup). */
export async function usageDelta(u: UsageInput): Promise<{ inputTokens: number; outputTokens: number; costMicros: number; estimatedMicros: number; unpriced: number }> {
  const inputTokens = toInt(u.inputTokens), outputTokens = toInt(u.outputTokens);
  const reported = Number(u.costUsd);
  if (u.costUsd != null && Number.isFinite(reported) && reported >= 0) {
    return { inputTokens, outputTokens, costMicros: Math.round(reported * 1e6), estimatedMicros: 0, unpriced: 0 };
  }
  const price = u.provider === "manus" ? null : await priceFor(u.provider, String(u.model || ""));
  if (!price || (!inputTokens && !outputTokens)) return { inputTokens, outputTokens, costMicros: 0, estimatedMicros: 0, unpriced: 1 };
  const micros = Math.round(inputTokens * price.inPerM + outputTokens * price.outPerM); // tokens × $/M = micro-dollars
  return { inputTokens, outputTokens, costMicros: micros, estimatedMicros: micros, unpriced: 0 };
}

/** Record one answered AI call. Never throws. */
export async function recordAIUsage(u: UsageInput, at: Date = new Date()): Promise<void> {
  try {
    const db: any = await getDb();
    if (!db) return;
    const { currentMemberId, currentWorkspaceId } = await import("./memberContext");
    const userId = currentMemberId() || 0;
    const ws = userId ? await currentWorkspaceId() : undefined;
    const workspaceId = typeof ws === "number" && ws > 0 ? ws : 0;
    const d = await usageDelta(u);
    const day = at.toISOString().slice(0, 10);
    const provider = String(u.provider || "unknown").slice(0, 16);
    const model = String(u.model || "").slice(0, 120);
    const keySource = String(u.keySource || (u.provider === "manus" ? "builtin" : "unknown")).slice(0, 12);
    await db.execute(sql`INSERT INTO ai_usage (day, workspaceId, userId, provider, model, keySource, calls, inputTokens, outputTokens, costMicros, estimatedMicros, unpricedCalls)
      VALUES (${day}, ${workspaceId}, ${userId}, ${provider}, ${model}, ${keySource}, 1, ${d.inputTokens}, ${d.outputTokens}, ${d.costMicros}, ${d.estimatedMicros}, ${d.unpriced})
      ON DUPLICATE KEY UPDATE calls = calls + 1, inputTokens = inputTokens + VALUES(inputTokens), outputTokens = outputTokens + VALUES(outputTokens),
        costMicros = costMicros + VALUES(costMicros), estimatedMicros = estimatedMicros + VALUES(estimatedMicros), unpricedCalls = unpricedCalls + VALUES(unpricedCalls)`);
    // -306: the limits see the new cost at once (and the alerts look soon after)
    if (d.costMicros > 0) (await import("./aiBudget")).noteSpend(workspaceId, keySource, d.costMicros);
  } catch (e) {
    console.warn("[ai-usage] could not record:", String((e as Error)?.message || e).slice(0, 160));
  }
}

// ── reading it back ──────────────────────────────────────────────────────────

export type UsageTotals = { calls: number; inputTokens: number; outputTokens: number; cost: number; estimated: number; unpricedCalls: number };
export type UsageSummary = {
  from: string; to: string;
  total: UsageTotals;
  bySource: Record<string, UsageTotals>;
  byWorkspace: Array<UsageTotals & { workspaceId: number; name: string; platform: UsageTotals; own: UsageTotals }>;
  byModel: Array<UsageTotals & { provider: string; model: string }>;
  /** One row per person (workspace + member row) — -308. userId 0 = background work started by no one. */
  byMember: Array<UsageTotals & { workspaceId: number; userId: number; name: string; workspaceName: string; platform: UsageTotals; own: UsageTotals }>;
  byDay: Array<UsageTotals & { day: string; platformCost: number }>;
};

const zero = (): UsageTotals => ({ calls: 0, inputTokens: 0, outputTokens: 0, cost: 0, estimated: 0, unpricedCalls: 0 });
function add(t: UsageTotals, r: any): void {
  t.calls += Number(r.calls) || 0;
  t.inputTokens += Number(r.inputTokens) || 0;
  t.outputTokens += Number(r.outputTokens) || 0;
  t.cost += (Number(r.costMicros) || 0) / 1e6;
  t.estimated += (Number(r.estimatedMicros) || 0) / 1e6;
  t.unpricedCalls += Number(r.unpricedCalls) || 0;
}
const round = (t: UsageTotals): UsageTotals => ({ ...t, cost: Math.round(t.cost * 1e6) / 1e6, estimated: Math.round(t.estimated * 1e6) / 1e6 });

/** "YYYY-MM-DD" range for a named period, UTC. */
export function usageRange(period: string, now: Date = new Date()): { from: string; to: string } {
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const y = now.getUTCFullYear(), m = now.getUTCMonth();
  if (period === "last_month") return { from: ymd(new Date(Date.UTC(y, m - 1, 1))), to: ymd(new Date(Date.UTC(y, m, 0))) };
  if (period === "30d") return { from: ymd(new Date(now.getTime() - 29 * 86400e3)), to: ymd(now) };
  if (period === "90d") return { from: ymd(new Date(now.getTime() - 89 * 86400e3)), to: ymd(now) };
  return { from: ymd(new Date(Date.UTC(y, m, 1))), to: ymd(now) }; // this month
}

/** Fold raw rows into a summary (pure; exported for tests). */
export function summarize(rows: any[], from: string, to: string, names: Map<number, string> = new Map(), people: Map<number, string> = new Map()): UsageSummary {
  const total = zero();
  const bySource: Record<string, UsageTotals> = {};
  const ws = new Map<number, UsageTotals & { workspaceId: number; name: string; platform: UsageTotals; own: UsageTotals }>();
  const models = new Map<string, UsageTotals & { provider: string; model: string }>();
  const days = new Map<string, UsageTotals & { day: string; platformCost: number }>();
  const mem = new Map<string, UsageTotals & { workspaceId: number; userId: number; name: string; workspaceName: string; platform: UsageTotals; own: UsageTotals }>();
  for (const r of rows) {
    add(total, r);
    const src = String(r.keySource || "unknown");
    add((bySource[src] ||= zero()), r);
    const wid = Number(r.workspaceId) || 0;
    let w = ws.get(wid);
    if (!w) { w = { ...zero(), workspaceId: wid, name: names.get(wid) || (wid ? `Workspace ${wid}` : "No workspace (system)"), platform: zero(), own: zero() }; ws.set(wid, w); }
    add(w, r);
    if (src === "platform") add(w.platform, r);
    else if (src === "workspace" || src === "typed") add(w.own, r);
    const mk = `${r.provider}|${r.model}`;
    let mo = models.get(mk);
    if (!mo) { mo = { ...zero(), provider: String(r.provider), model: String(r.model || "") }; models.set(mk, mo); }
    add(mo, r);
    const dk = String(r.day);
    let dd = days.get(dk);
    if (!dd) { dd = { ...zero(), day: dk, platformCost: 0 }; days.set(dk, dd); }
    add(dd, r);
    if (src === "platform") dd.platformCost += (Number(r.costMicros) || 0) / 1e6;
    const uid = Number(r.userId) || 0;
    const pk = `${wid}|${uid}`;
    let pm = mem.get(pk);
    if (!pm) {
      pm = { ...zero(), workspaceId: wid, userId: uid, workspaceName: w.name, platform: zero(), own: zero(),
        name: uid ? (people.get(uid) || `Former member #${uid}`) : "Background work (no one signed in)" };
      mem.set(pk, pm);
    }
    add(pm, r);
    if (src === "platform") add(pm.platform, r);
    else if (src === "workspace" || src === "typed") add(pm.own, r);
  }
  for (const k of Object.keys(bySource)) bySource[k] = round(bySource[k]);
  return {
    from, to,
    total: round(total),
    bySource,
    byWorkspace: Array.from(ws.values()).map((w) => ({ ...round(w), workspaceId: w.workspaceId, name: w.name, platform: round(w.platform), own: round(w.own) }))
      .sort((a, b) => b.platform.cost - a.platform.cost || b.cost - a.cost || b.calls - a.calls),
    byModel: Array.from(models.values()).map((m) => ({ ...round(m), provider: m.provider, model: m.model })).sort((a, b) => b.cost - a.cost || b.calls - a.calls),
    byMember: Array.from(mem.values()).map((m) => ({ ...round(m), workspaceId: m.workspaceId, userId: m.userId, name: m.name, workspaceName: m.workspaceName, platform: round(m.platform), own: round(m.own) }))
      .sort((a, b) => b.cost - a.cost || b.calls - a.calls || a.name.localeCompare(b.name)),
    byDay: Array.from(days.values()).map((d) => ({ ...round(d), day: d.day, platformCost: Math.round(d.platformCost * 1e6) / 1e6 })).sort((a, b) => a.day.localeCompare(b.day)),
  };
}

/**
 * Display names for the people in these rows: the member row's name, else its
 * login's name or address (a further workspace's member row may have neither).
 */
async function personNames(rows: any[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const ids = Array.from(new Set(rows.map((x: any) => Number(x.userId)).filter((n: number) => Number.isInteger(n) && n > 0)));
  if (!ids.length) return out;
  try {
    const db: any = await getDb();
    if (!db) return out;
    // tenancy: only the ids already in this (scoped) usage summary
    const r = await db.execute(sql`SELECT id, name, email, accountId FROM users WHERE id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`);
    const us = rowsOf(r);
    const logins = Array.from(new Set(us.filter((u: any) => !String(u.name || "").trim() && Number(u.accountId) > 0).map((u: any) => Number(u.accountId))));
    const loginName = new Map<number, string>();
    if (logins.length) {
      // tenancy: the login rows of those same members (name / address only)
      const lr = rowsOf(await db.execute(sql`SELECT id, name, email FROM users WHERE id IN (${sql.join(logins.map((i) => sql`${i}`), sql`, `)})`));
      for (const l of lr) loginName.set(Number(l.id), String(l.name || "").trim() || String(l.email || "").trim());
    }
    for (const u of us) {
      const n = String(u.name || "").trim() || loginName.get(Number(u.accountId)) || String(u.email || "").trim();
      if (n) out.set(Number(u.id), n);
    }
  } catch { /* ids only */ }
  return out;
}

const rowsOf = (r: any): any[] => (Array.isArray(r?.[0]) ? r[0] : Array.isArray(r) ? r : []);

/** Usage between two days. `workspaceId` given → that workspace only; omitted → every workspace (operator). */
export async function usageSummary(o: { from: string; to: string; workspaceId?: number }): Promise<UsageSummary> {
  const from = /^\d{4}-\d{2}-\d{2}$/.test(o.from) ? o.from : usageRange("month").from;
  const to = /^\d{4}-\d{2}-\d{2}$/.test(o.to) ? o.to : usageRange("month").to;
  const db: any = await getDb();
  if (!db) return summarize([], from, to);
  const one = o.workspaceId != null;
  const r = one
    ? await db.execute(sql`SELECT * FROM ai_usage WHERE workspaceId = ${Number(o.workspaceId) || -1} AND day >= ${from} AND day <= ${to}`)
    // tenancy: operator only — every workspace's AI spending, rolled up (routers/aiSettings.ts platformUsage)
    : await db.execute(sql`SELECT * FROM ai_usage WHERE day >= ${from} AND day <= ${to}`);
  const rows = rowsOf(r);
  const names = new Map<number, string>();
  try {
    const ids = Array.from(new Set(rows.map((x: any) => Number(x.workspaceId)).filter((n: number) => n > 0)));
    if (ids.length) {
      const { getWorkspace } = await import("./workspace");
      for (const id of ids) { const w: any = await getWorkspace(id); if (w?.name) names.set(id, String(w.name)); }
    }
  } catch { /* ids only */ }
  return summarize(rows, from, to, names, await personNames(rows));
}

/**
 * Speech turned into text (build -347): one row a day per workspace and member beside the AI
 * calls, so the spending pages show it. Priced per minute from a published rate, so it is stored
 * as an estimate. `calls` counts recordings; the token columns stay 0. Never throws.
 */
export async function recordSpeechUsage(o: { userId: number; workspaceId: number; minutes: number; keySource: KeySource; model: string; usdPerMinute: number }, at: Date = new Date()): Promise<void> {
  try {
    const db: any = await getDb();
    if (!db) return;
    const micros = Math.max(0, Math.round(Math.max(0, o.minutes) * Math.max(0, o.usdPerMinute) * 1e6));
    const day = at.toISOString().slice(0, 10);
    await db.execute(sql`INSERT INTO ai_usage (day, workspaceId, userId, provider, model, keySource, calls, inputTokens, outputTokens, costMicros, estimatedMicros, unpricedCalls)
      VALUES (${day}, ${Number(o.workspaceId) || 0}, ${Number(o.userId) || 0}, ${"deepgram"}, ${String(o.model || "").slice(0, 120)}, ${String(o.keySource).slice(0, 12)}, 1, 0, 0, ${micros}, ${micros}, 0)
      ON DUPLICATE KEY UPDATE calls = calls + 1, costMicros = costMicros + VALUES(costMicros), estimatedMicros = estimatedMicros + VALUES(estimatedMicros)`);
    if (micros > 0) (await import("./aiBudget")).noteSpend(Number(o.workspaceId) || 0, String(o.keySource), micros);
  } catch (e) {
    console.warn("[ai-usage] could not record speech:", String((e as Error)?.message || e).slice(0, 160));
  }
}
