/**
 * Build -306: AI spending limits and alerts — LevelUp's monthly budget on its
 * own keys, a per-workspace limit on those keys (default + overrides), an
 * own-key budget per workspace (alerts only), emails at 80 % / 100 %, and
 * "stop at the limit" that pauses only LevelUp's keys.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";

const settings = new Map<string, string>();          // system_settings
const wsSettings = new Map<string, string>();        // `${ws}|${key}`
let spendRows: Array<{ workspaceId: number; keySource: string; micros: number }> = [];
const executed: string[] = [];
const dialect = new MySqlDialect();
const fakeDb = {
  execute: vi.fn(async (q: any) => {
    const t = dialect.sqlToQuery(q);
    executed.push(t.sql);
    if (/GROUP BY workspaceId, keySource/.test(t.sql)) return [spendRows.map((r) => ({ ...r }))];
    if (/FROM workspace_settings/.test(t.sql)) {
      const key = String(t.params[0]);
      return [Array.from(wsSettings.entries()).filter(([k]) => k.endsWith("|" + key)).map(([k, v]) => ({ workspaceId: Number(k.split("|")[0]), value: v }))];
    }
    return [[]];
  }),
};
vi.mock("./db", () => ({
  getDb: vi.fn(async () => fakeDb),
  getSystemSetting: vi.fn(async (k: string) => settings.get(k)),
  setSystemSetting: vi.fn(async (k: string, v: string) => { settings.set(k, v); }),
}));
vi.mock("./_core/workspace", () => ({
  getWorkspaceSetting: vi.fn(async (ws: number, k: string) => wsSettings.get(`${ws}|${k}`)),
  setWorkspaceSetting: vi.fn(async (ws: number, k: string, v: string) => { wsSettings.set(`${ws}|${k}`, v); }),
  deleteWorkspaceSetting: vi.fn(async (ws: number, k: string) => { wsSettings.delete(`${ws}|${k}`); }),
  getWorkspace: vi.fn(async (id: number) => ({ id, name: id === 2 ? "Beta <Co>" : `WS${id}`, ownerUserId: id * 10, deletedAt: null })),
  wsIdOf: vi.fn(async (u: any) => u?.workspaceId ?? null),
}));
vi.mock("./_core/mailTrust", () => ({ operatorWorkspaceId: vi.fn(async () => 1), mailTlsOptions: () => ({ rejectUnauthorized: true }) }));

import {
  normalizeBudget, workspaceLimit, levelReached, usdOrNull, monthOf, platformBlock, assertPlatformBudget,
  checkBudgetAlerts, setBudgetConfig, setWorkspaceOverride, setOwnBudget, workspaceBudgetStatus, platformBudgetStatus,
  noteSpend, monthSpend, _resetBudgetForTests, PLATFORM_STOP_MSG, WORKSPACE_STOP_MSG, type AlertIo,
} from "./_core/aiBudget";
import { runAsMember } from "./_core/memberContext";

const $ = (usd: number) => Math.round(usd * 1e6);
beforeEach(() => {
  settings.clear(); wsSettings.clear(); spendRows = []; executed.length = 0; _resetBudgetForTests();
});

describe("the rules", () => {
  it("dollar amounts, the settings and the levels", () => {
    expect([usdOrNull(""), usdOrNull(0), usdOrNull(-3), usdOrNull("abc"), usdOrNull("12.345"), usdOrNull(5e9)]).toEqual([null, null, null, null, 12.35, 1_000_000]);
    expect(normalizeBudget(null)).toEqual({ monthlyUsd: null, perWorkspaceUsd: null, atLimit: "notify" });
    expect(normalizeBudget('{"monthlyUsd":"50","perWorkspaceUsd":5,"atLimit":"stop"}')).toEqual({ monthlyUsd: 50, perWorkspaceUsd: 5, atLimit: "stop" });
    expect(normalizeBudget({ atLimit: "explode" }).atLimit).toBe("notify");
    const cfg = normalizeBudget({ perWorkspaceUsd: 5 });
    expect([workspaceLimit(undefined, cfg), workspaceLimit("none", cfg), workspaceLimit("2.5", cfg), workspaceLimit("junk", normalizeBudget({}))]).toEqual([5, null, 2.5, null]);
    expect([levelReached($(3.99), 5), levelReached($(4), 5), levelReached($(5), 5), levelReached($(500), null)]).toEqual([0, 80, 100, 0]);
    expect(monthOf(new Date("2026-12-31T23:59:59Z"))).toEqual({ ym: "2026-12", start: "2026-12-01" });
  });
});

describe("stopping LevelUp's keys", () => {
  it("'keep going' never stops anything, however far over", async () => {
    await setBudgetConfig({ monthlyUsd: 10, perWorkspaceUsd: 1, atLimit: "notify" });
    spendRows = [{ workspaceId: 2, keySource: "platform", micros: $(50) }];
    expect(await platformBlock(2)).toBeNull();
  });
  it("'stop': LevelUp's budget stops everyone; a workspace's limit stops only that workspace", async () => {
    await setBudgetConfig({ monthlyUsd: 10, perWorkspaceUsd: 3, atLimit: "stop" });
    spendRows = [{ workspaceId: 2, keySource: "platform", micros: $(3) }, { workspaceId: 3, keySource: "platform", micros: $(1) }, { workspaceId: 3, keySource: "workspace", micros: $(99) }];
    expect(await platformBlock(2)).toEqual({ scope: "workspace", message: WORKSPACE_STOP_MSG });
    expect(await platformBlock(3)).toBeNull(); // its own-key spending doesn't count against LevelUp's limits
    await setWorkspaceOverride(2, "none");
    expect(await platformBlock(2)).toBeNull();
    await setWorkspaceOverride(3, 0.5);
    expect(await platformBlock(3)).toMatchObject({ scope: "workspace" });
    spendRows.push({ workspaceId: 4, keySource: "platform", micros: $(6) });
    _resetBudgetForTests();
    expect(await platformBlock(5)).toEqual({ scope: "platform", message: PLATFORM_STOP_MSG }); // 3 + 1 + 6 = $10 → everyone
    await expect(assertPlatformBudget(5)).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS", message: PLATFORM_STOP_MSG });
  });
  it("a new cost counts at once, before the 30-second cache runs out", async () => {
    await setBudgetConfig({ perWorkspaceUsd: 1, atLimit: "stop" });
    expect(await platformBlock(2)).toBeNull();
    noteSpend(2, "platform", $(1));
    expect(await platformBlock(2)).toMatchObject({ scope: "workspace" });
    noteSpend(7, "workspace", $(100));
    expect((await monthSpend()).byWs.get(7)).toEqual({ platform: 0, own: $(100) });
  });
  it("a limit that can't be read never stops AI", async () => {
    await setBudgetConfig({ monthlyUsd: 1, atLimit: "stop" });
    fakeDb.execute.mockRejectedValueOnce(new Error("db down"));
    expect(await platformBlock(2)).toBeNull();
  });
  it("requests on LevelUp's key are refused at the limit; a workspace's own key never is", async () => {
    // LevelUp has an OpenAI key; workspace 2 has none, workspace 3 has its own
    settings.set("platformAiKeysSet", "{}"); settings.set("platformAiProvider", "openai"); settings.set("platformAiKey_openai", "sk-platform-0000");
    wsSettings.set("3|aiKey_openai", "sk-own-1111");
    await setBudgetConfig({ perWorkspaceUsd: 1, atLimit: "stop" });
    spendRows = [{ workspaceId: 2, keySource: "platform", micros: $(2) }, { workspaceId: 3, keySource: "platform", micros: $(2) }];
    const { resolveRequestAI, callWorkspaceAI, invalidateWorkspaceAI } = await import("./_core/workspaceAI");
    invalidateWorkspaceAI();
    await expect(runAsMember({ id: 20, workspaceId: 2 }, () => resolveRequestAI({}))).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS", message: WORKSPACE_STOP_MSG });
    await expect(runAsMember({ id: 20, workspaceId: 2 }, () => callWorkspaceAI({ systemPrompt: "s", userContent: "u" }))).rejects.toThrow(WORKSPACE_STOP_MSG);
    const own = await runAsMember({ id: 30, workspaceId: 3 }, () => resolveRequestAI({}));
    expect(own).toMatchObject({ keySource: "workspace", apiKey: "sk-own-1111" });
    // and with 'keep going' the same workspace 2 gets LevelUp's key
    await setBudgetConfig({ atLimit: "notify" });
    expect(await runAsMember({ id: 20, workspaceId: 2 }, () => resolveRequestAI({}))).toMatchObject({ keySource: "platform" });
  });
});

describe("what the screens get", () => {
  it("a workspace sees its own spend, LevelUp's allowance for it and its own-key budget", async () => {
    await setBudgetConfig({ perWorkspaceUsd: 5, atLimit: "stop" });
    await setOwnBudget(2, 20);
    spendRows = [{ workspaceId: 2, keySource: "platform", micros: $(4.2) }, { workspaceId: 2, keySource: "workspace", micros: $(21) }, { workspaceId: 3, keySource: "platform", micros: $(9) }];
    const s = await workspaceBudgetStatus(2);
    expect(s.platform).toEqual({ spent: 4.2, limitUsd: 5, level: 80, atLimit: "stop", stopped: false, stopScope: null });
    expect(s.own).toEqual({ spent: 21, monthlyUsd: 20, level: 100 });
    expect(await setOwnBudget(2, null)).toBeNull();
    expect((await workspaceBudgetStatus(2)).own.monthlyUsd).toBeNull();
  });
  it("the operator sees LevelUp's spend and each workspace's limit", async () => {
    await setBudgetConfig({ monthlyUsd: 20, perWorkspaceUsd: 5 });
    await setWorkspaceOverride(4, "none"); // no spend yet, but has its own setting → listed
    spendRows = [{ workspaceId: 2, keySource: "platform", micros: $(5) }, { workspaceId: 3, keySource: "platform", micros: $(12) }, { workspaceId: 3, keySource: "typed", micros: $(1) }];
    const p = await platformBudgetStatus();
    expect(p).toMatchObject({ platformSpent: 17, level: 80, stopped: false });
    expect(p.workspaces.map((w) => [w.workspaceId, w.spent, w.override, w.limitUsd, w.level])).toEqual([[3, 12, "default", 5, 100], [2, 5, "default", 5, 100], [4, 0, "none", null, 0]]);
    await expect(setWorkspaceOverride(2, -1 as any)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("alerts", () => {
  const ledger = new Set<string>();
  const mails: Array<{ to: string; subject: string; html: string; workspaceId: number | null }> = [];
  let sendOk = true;
  const io: AlertIo = {
    claim: async (u, p) => { const k = `${u}|${p}`; if (ledger.has(k)) return false; ledger.add(k); return true; },
    release: async (u, p) => { ledger.delete(`${u}|${p}`); },
    send: async (m) => { mails.push(m); return sendOk; },
    operator: async () => ({ id: 1, email: "op@levelup.test", wsId: 1 }),
    owner: async (ws) => ({ id: ws * 10, email: `owner${ws}@x.test` }),
    wsName: async (ws) => (ws === 2 ? "Beta <Co>" : `WS${ws}`),
    ownBudgets: async () => {
      const out = new Map<number, number>();
      wsSettings.forEach((v, k) => { if (k.endsWith("|aiOwnBudget")) out.set(Number(k.split("|")[0]), JSON.parse(v).monthlyUsd); });
      return out;
    },
  };
  beforeEach(() => { ledger.clear(); mails.length = 0; sendOk = true; });
  const now = new Date("2026-12-15T12:00:00Z");

  it("80 % and 100 % emails, each once a month, to the right people", async () => {
    await setBudgetConfig({ monthlyUsd: 100, perWorkspaceUsd: 10, atLimit: "notify" });
    await setOwnBudget(3, 50);
    spendRows = [{ workspaceId: 2, keySource: "platform", micros: $(8.5) }, { workspaceId: 3, keySource: "workspace", micros: $(40) }];
    expect(await checkBudgetAlerts({ now, io })).toBe(2);
    expect(mails.map((m) => [m.to, m.subject])).toEqual([
      ["owner2@x.test", "Beta <Co> has used 80% of its AI allowance for 2026-12"],
      ["owner3@x.test", "WS3: your AI keys have used 80% of your budget for 2026-12"],
    ]);
    expect(mails[0].html).toContain("Beta &lt;Co&gt;"); // names are escaped in the mail body
    expect(mails[1].html).toContain("Nothing has been stopped");
    // nothing new → nothing sent again
    mails.length = 0;
    expect(await checkBudgetAlerts({ now, io })).toBe(0);
    // now over everything: 100 % for workspace 2 (owner + operator), LevelUp's budget at 80 %
    spendRows = [{ workspaceId: 2, keySource: "platform", micros: $(12) }, { workspaceId: 5, keySource: "platform", micros: $(70) }, { workspaceId: 3, keySource: "workspace", micros: $(60) }];
    await setWorkspaceOverride(5, "none");
    expect(await checkBudgetAlerts({ now, io })).toBe(3);
    expect(mails.map((m) => m.to).sort()).toEqual(["op@levelup.test", "op@levelup.test", "owner2@x.test", "owner3@x.test"]);
    expect(mails.find((m) => m.subject.startsWith("LevelUp has used 80% of its AI budget"))).toBeTruthy();
    expect(mails.find((m) => m.to === "op@levelup.test" && /Beta <Co> has reached its AI limit/.test(m.subject))!.html).toContain("AI keeps working");
    expect(mails.find((m) => m.to === "owner2@x.test")!.html).toContain("add your own AI key");
  });

  it("jumping straight to 100 % sends one email, and the 80 % one never follows", async () => {
    await setBudgetConfig({ monthlyUsd: 10, atLimit: "stop" });
    spendRows = [{ workspaceId: 2, keySource: "platform", micros: $(11) }];
    expect(await checkBudgetAlerts({ now, io })).toBe(1);
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: "op@levelup.test", subject: "LevelUp has reached its AI budget for 2026-12" });
    expect(mails[0].html).toContain("stopped answering until the 1st");
    expect(ledger.has("1|2026-12:p:80")).toBe(true);
    // a new month starts over
    expect(await checkBudgetAlerts({ now: new Date("2027-01-02T00:00:00Z"), io })).toBe(1);
  });

  it("a mail that does not go out is tried again on the next check", async () => {
    await setBudgetConfig({ perWorkspaceUsd: 1 });
    spendRows = [{ workspaceId: 2, keySource: "platform", micros: $(0.9) }];
    sendOk = false;
    expect(await checkBudgetAlerts({ now, io })).toBe(0);
    expect(ledger.size).toBe(0);
    sendOk = true;
    expect(await checkBudgetAlerts({ now, io })).toBe(1);
  });

  it("no limits, no emails", async () => {
    spendRows = [{ workspaceId: 2, keySource: "platform", micros: $(1000) }];
    expect(await checkBudgetAlerts({ now, io })).toBe(0);
    expect(mails).toHaveLength(0);
  });
});
