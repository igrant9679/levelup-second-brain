/**
 * Build -305: AI spending — every answered AI call is recorded with its tokens
 * and cost (reported by OpenRouter, estimated from published prices for the
 * others), per day / workspace / member / model / whose key.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const executed: Array<{ sql: string; params: unknown[] }> = [];
let fakeDb: any = null;
vi.mock("./db", () => ({
  getDb: vi.fn(async () => fakeDb),
  getSystemSetting: vi.fn(async () => null),
  setSystemSetting: vi.fn(async () => {}),
}));

import { usageDelta, openRouterIdFor, summarize, usageRange, recordAIUsage, FALLBACK_PRICES } from "./_core/aiUsage";
import { runAsMember } from "./_core/memberContext";

const dialect = new MySqlDialect();
beforeEach(() => {
  executed.length = 0;
  fakeDb = { execute: vi.fn(async (q: any) => { executed.push(dialect.sqlToQuery(q)); return [[]]; }) };
});

describe("what a call costs", () => {
  it("OpenRouter's reported cost is stored as reported", async () => {
    expect(await usageDelta({ provider: "openrouter", model: "anthropic/claude-sonnet-5.5", inputTokens: 1200, outputTokens: 300, costUsd: 0.0081 }))
      .toEqual({ inputTokens: 1200, outputTokens: 300, costMicros: 8100, estimatedMicros: 0, unpriced: 0 });
  });
  it("OpenAI / Anthropic / Google are priced from published prices, as an estimate", async () => {
    // gpt-4o-mini: $0.15 / $0.60 per million → 1000 × 0.15 + 500 × 0.6 = 450 micro-dollars
    expect(await usageDelta({ provider: "openai", model: "gpt-4o-mini", inputTokens: 1000, outputTokens: 500 }))
      .toEqual({ inputTokens: 1000, outputTokens: 500, costMicros: 450, estimatedMicros: 450, unpriced: 0 });
    expect((await usageDelta({ provider: "claude", model: "claude-haiku-4-5", inputTokens: 2000, outputTokens: 1000 })).estimatedMicros).toBe(2000 * 1 + 1000 * 5);
    expect((await usageDelta({ provider: "gemini", model: "gemini-2.5-flash", inputTokens: 1e6, outputTokens: 0 })).costMicros).toBe(300000);
  });
  it("the built-in model, an unknown model and a call with no tokens are counted as unpriced", async () => {
    expect((await usageDelta({ provider: "manus", model: "builtin", inputTokens: 500, outputTokens: 50 })).unpriced).toBe(1);
    expect((await usageDelta({ provider: "openai", model: "gpt-9", inputTokens: 500, outputTokens: 50 })).unpriced).toBe(1);
    expect((await usageDelta({ provider: "openai", model: "gpt-4o-mini" })).unpriced).toBe(1);
    expect(await usageDelta({ provider: "openai", model: "gpt-4o-mini", inputTokens: -5, outputTokens: NaN })).toMatchObject({ inputTokens: 0, outputTokens: 0, unpriced: 1 });
  });
  it("uses OpenRouter's live price for the same model when its list is loaded", async () => {
    const or = await import("./_core/openRouter");
    const spy = vi.spyOn(or, "cachedOpenRouterModels").mockReturnValue([{ id: "openai/gpt-4o-mini", name: "x", created: 0, context_length: 1, pricing: { prompt: "0.000001", completion: "0.000002" }, supported_parameters: [] } as any]);
    expect((await usageDelta({ provider: "openai", model: "gpt-4o-mini", inputTokens: 1000, outputTokens: 1000 })).costMicros).toBe(1000 * 1 + 1000 * 2);
    spy.mockRestore();
  });
  it("knows the OpenRouter ids of the models LevelUp calls directly", () => {
    expect(openRouterIdFor("claude", "claude-haiku-4-5")).toBe("anthropic/claude-haiku-4.5");
    expect(openRouterIdFor("openai", "gpt-4o-mini")).toBe("openai/gpt-4o-mini");
    expect(openRouterIdFor("gemini", "gemini-2.5-flash")).toBe("google/gemini-2.5-flash");
    expect(openRouterIdFor("manus", "builtin")).toBeNull();
    for (const k of Object.keys(FALLBACK_PRICES)) expect(k).toMatch(/^(openai|claude|gemini):/);
  });
});

describe("recording", () => {
  it("adds to the day's row for the member's workspace, never throws", async () => {
    await runAsMember({ id: 42, workspaceId: 7 }, () => recordAIUsage({ provider: "openai", model: "gpt-4o-mini", keySource: "platform", inputTokens: 1000, outputTokens: 500 }, new Date("2026-12-06T15:00:00Z")));
    expect(executed).toHaveLength(1);
    expect(executed[0].sql).toMatch(/^INSERT INTO ai_usage .* ON DUPLICATE KEY UPDATE calls = calls \+ 1/s);
    expect(executed[0].params).toEqual(["2026-12-06", 7, 42, "openai", "gpt-4o-mini", "platform", 1000, 500, 450, 450, 0]);
    fakeDb = { execute: vi.fn(async () => { throw new Error("table missing"); }) };
    await expect(recordAIUsage({ provider: "openai" })).resolves.toBeUndefined();
    fakeDb = null;
    await expect(recordAIUsage({ provider: "openai" })).resolves.toBeUndefined();
  });
  it("work done for no one is filed under workspace 0 / member 0; the built-in model is 'builtin'", async () => {
    await recordAIUsage({ provider: "manus", model: "builtin", inputTokens: 10, outputTokens: 5 }, new Date("2026-12-06T00:00:00Z"));
    expect(executed[0].params.slice(0, 6)).toEqual(["2026-12-06", 0, 0, "manus", "builtin", "builtin"]);
  });
});

describe("reading it back", () => {
  const rows = [
    { day: "2026-12-01", workspaceId: 1, userId: 2, provider: "openrouter", model: "anthropic/claude-sonnet-5.5", keySource: "workspace", calls: 10, inputTokens: 10000, outputTokens: 2000, costMicros: 90000, estimatedMicros: 0, unpricedCalls: 0 },
    { day: "2026-12-01", workspaceId: 5, userId: 9, provider: "openai", model: "gpt-4o-mini", keySource: "platform", calls: 40, inputTokens: 40000, outputTokens: 8000, costMicros: 10800, estimatedMicros: 10800, unpricedCalls: 0 },
    { day: "2026-12-02", workspaceId: 5, userId: 9, provider: "openai", model: "gpt-4o-mini", keySource: "platform", calls: 20, inputTokens: 20000, outputTokens: 4000, costMicros: 5400, estimatedMicros: 5400, unpricedCalls: 0 },
    { day: "2026-12-02", workspaceId: 6, userId: 11, provider: "manus", model: "builtin", keySource: "builtin", calls: 3, inputTokens: 0, outputTokens: 0, costMicros: 0, estimatedMicros: 0, unpricedCalls: 3 },
  ];
  const s = summarize(rows, "2026-12-01", "2026-12-06", new Map([[1, "Grant Studio"], [5, "Acme"]]));
  it("totals, by whose key paid, and LevelUp's own cost per day", () => {
    expect(s.total).toMatchObject({ calls: 73, inputTokens: 70000, outputTokens: 14000, unpricedCalls: 3 });
    expect(s.total.cost).toBeCloseTo(0.1062, 6);
    expect(s.bySource.platform).toMatchObject({ calls: 60 });
    expect(s.bySource.platform.cost).toBeCloseTo(0.0162, 6);
    expect(s.bySource.workspace.cost).toBeCloseTo(0.09, 6);
    expect(s.byDay.map((d) => [d.day, d.platformCost])).toEqual([["2026-12-01", 0.0108], ["2026-12-02", 0.0054]]);
  });
  it("workspaces sorted by what LevelUp paid for them, with their names", () => {
    expect(s.byWorkspace.map((w) => w.name)).toEqual(["Acme", "Grant Studio", "Workspace 6"]);
    expect(s.byWorkspace[0].platform).toMatchObject({ calls: 60 });
    expect(s.byWorkspace[1].own).toMatchObject({ calls: 10 });
    expect(s.byWorkspace[1].platform.calls).toBe(0);
    expect(s.byModel[0]).toMatchObject({ provider: "openrouter", calls: 10 });
  });
  it("by person (-308): one row per member, split by key, named, sorted by cost; unknown ids and background work labelled", () => {
    const more = rows.concat([
      { day: "2026-12-03", workspaceId: 5, userId: 12, provider: "openai", model: "gpt-4o-mini", keySource: "workspace", calls: 2, inputTokens: 200, outputTokens: 40, costMicros: 70, estimatedMicros: 70, unpricedCalls: 0 },
      { day: "2026-12-03", workspaceId: 5, userId: 0, provider: "openai", model: "gpt-4o-mini", keySource: "platform", calls: 1, inputTokens: 100, outputTokens: 10, costMicros: 20, estimatedMicros: 20, unpricedCalls: 0 },
    ]);
    const p = summarize(more, "2026-12-01", "2026-12-06", new Map([[1, "Grant Studio"], [5, "Acme"]]), new Map([[2, "Avery"], [9, "Blake"], [12, "Casey"]]));
    expect(p.byMember.map((m) => [m.name, m.workspaceName, m.calls])).toEqual([
      ["Avery", "Grant Studio", 10], ["Blake", "Acme", 60], ["Casey", "Acme", 2], ["Background work (no one signed in)", "Acme", 1], ["Former member #11", "Workspace 6", 3],
    ]);
    const blake = p.byMember.find((m) => m.userId === 9)!;
    expect(blake.platform.calls).toBe(60); expect(blake.own.calls).toBe(0); expect(blake.cost).toBeCloseTo(0.0162, 6);
    const casey = p.byMember.find((m) => m.userId === 12)!;
    expect(casey.own.calls).toBe(2); expect(casey.platform.calls).toBe(0);
    // the people add up to the whole
    expect(p.byMember.reduce((n, m) => n + m.calls, 0)).toBe(p.total.calls);
    // the same member id in two workspaces stays two rows
    const two = summarize([{ ...rows[0] }, { ...rows[0], workspaceId: 5 }], "2026-12-01", "2026-12-06");
    expect(two.byMember.length).toBe(2);
  });
  it("periods are UTC days", () => {
    const now = new Date("2026-12-06T23:30:00Z");
    expect(usageRange("month", now)).toEqual({ from: "2026-12-01", to: "2026-12-06" });
    expect(usageRange("last_month", now)).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(usageRange("30d", now)).toEqual({ from: "2026-11-07", to: "2026-12-06" });
    expect(usageRange("last_month", new Date("2026-01-15T00:00:00Z"))).toEqual({ from: "2025-12-01", to: "2025-12-31" });
  });
});

describe("every AI call through the shared dispatch is recorded", () => {
  const realFetch = globalThis.fetch;
  let recorded: any[] = [];
  beforeEach(async () => {
    recorded = [];
    const mod = await import("./_core/aiUsage");
    vi.spyOn(mod, "recordAIUsage").mockImplementation(async (u: any) => { recorded.push(u); });
  });
  afterEach(() => { globalThis.fetch = realFetch; vi.restoreAllMocks(); });
  const answer = (body: any) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } }));

  it("OpenAI, Anthropic and Google: model, tokens and whose key", async () => {
    const { callAIProvider, callAIProviderChat } = await import("./_core/aiProviders");
    globalThis.fetch = answer({ choices: [{ message: { content: "hi" } }], usage: { prompt_tokens: 120, completion_tokens: 30 } }) as any;
    await callAIProvider({ provider: "openai", apiKey: "sk-x", keySource: "platform", systemPrompt: "s", userContent: "u" });
    globalThis.fetch = answer({ content: [{ type: "text", text: "hi" }], usage: { input_tokens: 200, output_tokens: 40, cache_read_input_tokens: 10 } }) as any;
    await callAIProviderChat({ provider: "claude", apiKey: "sk-ant-x", keySource: "workspace", system: "s", messages: [{ role: "user", content: "u" }] });
    globalThis.fetch = answer({ candidates: [{ content: { parts: [{ text: "hi" }] } }], usageMetadata: { promptTokenCount: 300, candidatesTokenCount: 20, thoughtsTokenCount: 15 } }) as any;
    await callAIProvider({ provider: "gemini", apiKey: "AIza-x", keySource: "typed", systemPrompt: "s", userContent: "u" });
    expect(recorded).toEqual([
      { provider: "openai", model: "gpt-4o-mini", keySource: "platform", inputTokens: 120, outputTokens: 30 },
      { provider: "claude", model: "claude-haiku-4-5", keySource: "workspace", inputTokens: 210, outputTokens: 40 },
      { provider: "gemini", model: "gemini-2.5-flash", keySource: "typed", inputTokens: 300, outputTokens: 35 },
    ]);
  });

  it("OpenRouter: the cost it reported", async () => {
    const or = await import("./_core/openRouter");
    vi.spyOn(or, "openRouterChat").mockResolvedValue({ text: "hi", model: "anthropic/claude-sonnet-5.5", usage: { promptTokens: 900, completionTokens: 100, totalTokens: 1000, cost: 0.0042 } });
    const { callAIProvider } = await import("./_core/aiProviders");
    await callAIProvider({ provider: "openrouter", apiKey: "sk-or-x", keySource: "platform", systemPrompt: "s", userContent: "u" });
    expect(recorded).toEqual([{ provider: "openrouter", model: "anthropic/claude-sonnet-5.5", keySource: "platform", inputTokens: 900, outputTokens: 100, costUsd: 0.0042 }]);
  });

  it("a failed call is not recorded; the built-in answer that replaced it is, as builtin", async () => {
    const llm = await import("./_core/llm");
    vi.spyOn(llm, "invokeLLM").mockResolvedValue({ choices: [{ message: { content: "fallback" } }], usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 } } as any);
    globalThis.fetch = vi.fn(async () => new Response("bad key", { status: 401 })) as any;
    const { callAIProvider } = await import("./_core/aiProviders");
    const r = await callAIProvider({ provider: "openai", apiKey: "sk-bad", keySource: "platform", systemPrompt: "s", userContent: "u" });
    expect(r.providerUsed).toBe("manus");
    expect(recorded).toEqual([{ provider: "manus", model: "builtin", keySource: "builtin", inputTokens: 5, outputTokens: 2 }]);
  });
});
