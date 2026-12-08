/**
 * Build -310: Home's "Today across tools" card follows the day.
 *
 *   - the AI Daily Focus list drops picks that are done or deleted, keeps titles current, and asks for
 *     a new list when the saved one is from another day, when fewer than three picks are left, or when
 *     what is urgent has changed (throttled; only once the server's data has loaded)
 *   - "working on it" is never saved in prefs (a saved pending flag stuck the card on "Thinking…")
 *   - CF counts Atlas activities; Nifty's "Completed" no longer counts as open; subtasks don't count
 *
 * The SHIPPED client code runs in a vm here, like phase18 / phase20.
 */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import vm from "vm";

const read = (rel: string, enc: BufferEncoding = "utf8") => fs.readFileSync(path.join(__dirname, "..", rel), enc).replace(/\r\n/g, "\n");
const core = read("client/public/js/app-1-core.js");
const home = read("client/public/js/app-2-home-tasks.js");

function lift(src: string, name: string): string {
  let start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`${name} not found`);
  if (src.slice(start - 6, start) === "async ") start -= 6;
  const open = src.indexOf("{", src.indexOf(")", start));
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`could not read ${name}`);
}
const line = (src: string, startsWith: string) => {
  const l = src.split("\n").find((x) => x.startsWith(startsWith));
  if (!l) throw new Error(`line not found: ${startsWith}`);
  return l;
};

const TODAY = "2026-12-07";
const code = [
  line(core, "const _EXT_DONE_RE="),
  "function _isExtDone(status){ return _EXT_DONE_RE.test(String(status||'').trim().toLowerCase()); }",
  line(core, "var _luDfPendingAt=0"),
  line(core, "const _LU_DF_GAP="),
  ...["_luNameKeys", "_atlasMineMatcher", "_unifiedTasks", "_extSourceBadge", "_dfBusy", "_dfOpen", "_dfUrgentSig", "_dailyFocusLive", "_dailyFocusMaybeRefresh",
    "_dfRerender", "_refreshDailyFocusAI", "_dfClick", "_renderDailyFocusAISection"].map((n) => lift(core, n)),
  lift(home, "_isSubtaskRow"),
  lift(home, "_myNames"),
  lift(home, "_renderDailyCommandCenterCard"),
].join("\n");

function make(data: any, opts: { ready?: boolean; ai?: (input: any) => any } = {}) {
  const timers: Array<() => void> = [];
  const calls: any[] = [];
  const ctx: any = {
    console, JSON, Object, Array, String, Math, Number, Date, Buffer, Promise,
    D: { tasks: [], externalTasks: [], atlas: null, projects: [], prefs: {}, ...data },
    _ymd: () => TODAY,
    esc: (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
    _jsAttr: (s: unknown) => String(s).replace(/'/g, "\\'"),
    _tidLit: (v: unknown) => (typeof v === "number" ? String(v) : `'${String(v)}'`),
    _luCF: () => "CF", _luLSI: () => "LSI", _luWho: () => "Avery", _luSrcLegend: () => "",
    _luAccentText: (c: string) => c, _luCfOn: () => true, _icon: () => "",
    _relTime: () => "5m ago",
    _getAIConfig: () => ({ provider: "openai", configured: true }),
    _serverSyncReady: opts.ready !== false,
    curScreen: "home", renderScreen: () => {}, save: () => {},
    setTimeout: (f: () => void) => { timers.push(f); return timers.length; },
    _trpc: async (pathName: string, input: any) => { calls.push({ pathName, input, pendingSaved: JSON.stringify(ctx.D.prefs.dailyFocusAI || {}).includes("pending") }); return opts.ai ? opts.ai(input) : { result: "[]" }; },
  };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return { ctx, timers, calls };
}
const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString();

describe("AI Daily Focus picks follow the live tasks (-310)", () => {
  const tasks = [
    { id: 1, title: "Pay Contractors $1600", status: "Done" },
    { id: 2, title: "Categorize transactions (renamed)", status: "Not Started", due: TODAY },
    { id: 3, title: "Order gasket", status: "In Progress", due: "2026-12-01" },
  ];
  const picks = [
    { id: "1", title: "Pay Contractors $1600", source: "local", reason: "overdue" },
    { id: "2", title: "Categorize transactions", source: "local", reason: "myDay" },
    { id: "9", title: "Deleted task", source: "local", reason: "x" },
    { id: "ext:nifty:abc", title: "Nifty item not loaded yet", source: "nifty", reason: "y" },
    { id: "3", title: "Order gasket", source: "local", reason: "z" },
  ];
  it("drops done and deleted picks, keeps not-yet-loaded external ones, and shows current titles", () => {
    const { ctx } = make({ tasks });
    const r = ctx._dailyFocusLive({ picks });
    expect(r.done).toBe(2);
    expect(r.live.map((p: any) => p.id)).toEqual(["2", "ext:nifty:abc", "3"]);
    expect(r.live[0].title).toBe("Categorize transactions (renamed)");
  });
  it("renders only the open picks plus a done line; all done says so and offers more", () => {
    const { ctx } = make({ tasks, prefs: { dailyFocusAI: { date: TODAY, picks, generatedAt: ago(2) } } });
    const html = ctx._renderDailyFocusAISection();
    expect(html).not.toContain("Pay Contractors");
    expect(html).toContain("Categorize transactions (renamed)");
    expect(html).toContain("✓ 2 done since this list was made");
    const all = make({ tasks: tasks.map((t) => ({ ...t, status: "Done" })), prefs: { dailyFocusAI: { date: TODAY, picks: picks.filter((p) => p.source === "local" && p.id !== "9"), generatedAt: ago(2) } } });
    const html2 = all.ctx._renderDailyFocusAISection();
    expect(html2).toContain("All 3 of today");
    expect(html2).toContain("Pick more");
  });
  it("opens Atlas and Nifty picks in LevelUp, not nowhere", () => {
    const { ctx } = make({});
    expect(ctx._dfClick({ id: "atlas:42", source: "atlas" })).toBe("atlasOpenDrawer('activity','42')"); // Atlas ids are text; === must find it
    expect(ctx._dfClick({ id: "atlas:act_9", source: "atlas" })).toBe("atlasOpenDrawer('activity','act_9')");
    expect(ctx._dfClick({ id: "atlas:42", source: "atlas", atlasId: 42 })).toBe("atlasOpenDrawer('activity',42)");
    expect(ctx._dfClick({ id: "ext:nifty:Ab1", source: "nifty" })).toBe("void 0"); // no modal function in this vm
    ctx._openExternalAnnotateModal = () => {};
    expect(ctx._dfClick({ id: "ext:nifty:Ab1", source: "nifty" })).toBe("_openExternalAnnotateModal('nifty','Ab1')");
  });
});

describe("when the list is picked again (-310)", () => {
  const base = [
    { id: 1, title: "A", status: "Not Started", due: TODAY },
    { id: 2, title: "B", status: "Not Started", due: TODAY },
    { id: 3, title: "C", status: "Not Started", due: TODAY },
  ];
  const picks3 = base.map((t) => ({ id: String(t.id), title: t.title, source: "local" }));
  it("a list from another day is replaced, but not before the server's data has loaded", () => {
    const early = make({ tasks: base, prefs: { dailyFocusAI: { date: "2026-12-06", picks: picks3 } } }, { ready: false });
    early.ctx._dailyFocusMaybeRefresh();
    expect(early.timers.length).toBe(0);
    const t = make({ tasks: base, prefs: { dailyFocusAI: { date: "2026-12-06", picks: picks3 } } });
    t.ctx._dailyFocusMaybeRefresh();
    expect(t.timers.length).toBe(1);
  });
  it("most picks done: asked again, but not within 10 minutes of the last list", () => {
    const done2 = base.map((t, i) => ({ ...t, status: i < 2 ? "Done" : t.status }));
    const fresh = make({ tasks: done2, prefs: { dailyFocusAI: { date: TODAY, picks: picks3, generatedAt: ago(3) } } });
    fresh.ctx._dailyFocusMaybeRefresh();
    expect(fresh.timers.length).toBe(0);
    const old = make({ tasks: done2, prefs: { dailyFocusAI: { date: TODAY, picks: picks3, generatedAt: ago(15) } } });
    old.ctx._dailyFocusMaybeRefresh();
    expect(old.timers.length).toBe(1);
    old.ctx._dailyFocusMaybeRefresh(); // throttled
    expect(old.timers.length).toBe(1);
  });
  it("urgent tasks changed: asked again after an hour; unchanged: left alone", () => {
    const { ctx } = make({ tasks: base });
    const sig = ctx._dfUrgentSig(ctx._unifiedTasks(), TODAY);
    const same = make({ tasks: base, prefs: { dailyFocusAI: { date: TODAY, picks: picks3, generatedAt: ago(90), sig } } });
    same.ctx._dailyFocusMaybeRefresh();
    expect(same.timers.length).toBe(0);
    const more = base.concat([{ id: 4, title: "New overdue", status: "Not Started", due: "2026-12-02" }]);
    const changed = make({ tasks: more, prefs: { dailyFocusAI: { date: TODAY, picks: picks3, generatedAt: ago(90), sig } } });
    changed.ctx._dailyFocusMaybeRefresh();
    expect(changed.timers.length).toBe(1);
    const soon = make({ tasks: more, prefs: { dailyFocusAI: { date: TODAY, picks: picks3, generatedAt: ago(30), sig } } });
    soon.ctx._dailyFocusMaybeRefresh();
    expect(soon.timers.length).toBe(0);
  });
  it("never saves a pending flag, drops repeated ids, stores the urgent signature", async () => {
    const { ctx, calls } = make({ tasks: base, prefs: { dailyFocusAI: { date: TODAY, picks: picks3, pending: true } } },
      { ai: () => ({ result: '[{"id":"2","reason":"r"},{"id":"2","reason":"again"},{"id":"99","reason":"made up"},{"id":"3","reason":"s"}]' }) });
    await ctx._refreshDailyFocusAI({ force: true });
    expect(calls[0].pendingSaved).toBe(true); // the OLD saved value still carried it during the call…
    const saved = ctx.D.prefs.dailyFocusAI;
    expect(JSON.stringify(saved)).not.toContain("pending"); // …and the new one doesn't
    expect(saved.picks.map((p: any) => p.id)).toEqual(["2", "3"]);
    expect(saved.sig).toBe(ctx._dfUrgentSig(ctx._unifiedTasks(), TODAY));
    expect(ctx._dfBusy()).toBe(false);
  });
  it("a list from an older build (no urgency record) is picked again once the hour is up (-312)", () => {
    const old = make({ tasks: base, prefs: { dailyFocusAI: { date: TODAY, picks: picks3, generatedAt: ago(90) } } });
    old.ctx._dailyFocusMaybeRefresh();
    expect(old.timers.length).toBe(1);
    const recent = make({ tasks: base, prefs: { dailyFocusAI: { date: TODAY, picks: picks3, generatedAt: ago(30) } } });
    recent.ctx._dailyFocusMaybeRefresh();
    expect(recent.timers.length).toBe(0);
  });
  it("a saved pending flag from an older build doesn't stick the card on Thinking", () => {
    const { ctx } = make({ tasks: base, prefs: { dailyFocusAI: { date: TODAY, picks: picks3, pending: true } } });
    expect(ctx._renderDailyFocusAISection()).not.toContain("Thinking");
  });
  it("a background refresh that fails keeps today's list", async () => {
    const { ctx } = make({ tasks: base, prefs: { dailyFocusAI: { date: TODAY, picks: picks3, generatedAt: ago(20) } } },
      { ai: () => { throw new Error("rate limited"); } });
    await ctx._refreshDailyFocusAI({ force: true, quiet: true });
    expect(ctx.D.prefs.dailyFocusAI.picks.length).toBe(3);
    expect(ctx.D.prefs.dailyFocusAI.lastError).toBe("rate limited");
  });
});

describe("the counts on the card (-310)", () => {
  it("CF counts open Atlas activities that list you as an owner; Nifty 'Completed' isn't open; subtasks don't count", () => {
    const { ctx } = make({
      tasks: [
        { id: 1, title: "Mine", status: "Not Started", due: TODAY },
        { id: 2, title: "Sub", status: "Not Started", due: TODAY, parentTaskId: 1 },
      ],
      externalTasks: [
        { source: "nifty", externalId: "a", title: "Open one", status: "Open", due: "2026-12-01" },
        { source: "nifty", externalId: "b", title: "Closed one", status: "Completed", due: "2026-12-01" },
      ],
      creds: { userName: "Avery Lane" },
      atlas: { projects: [{ id: 7, name: "Rev 5" }], departments: [{ name: "Ops", members: [{ id: "m1", name: "Avery J. Lane" }, { id: "m2", name: "Sam Ortiz" }] }], activities: [
        { id: "1", task: "ATO package", status: "doing", dueDate: "2026-12-07T00:00:00Z", projectId: 7, owners: ["m1"] },
        { id: "2", subtask: "Old", status: "done", owners: ["m1"] },
        { id: "3", task: "Later", status: "todo", owners: [], ownerText: "Sam Ortiz and avery lane" },
        { id: "4", task: "Someone else", status: "todo", owners: ["m2"] },
        { id: "5", task: "Nobody", status: "todo", owners: [] },
      ] },
    });
    ctx._renderDailyFocusAISection = () => "";
    const html = ctx._renderDailyCommandCenterCard();
    const cells = [...html.matchAll(/font-size:18px;font-weight:700;margin-top:2px">(\d+)<\/div>\s*<div style="font-size:11px;color:var\(--t3\)">(.*?)<\/div>/g)].map((m) => [m[1], m[2].replace(/<[^>]+>/g, "")]);
    expect(cells).toEqual([["1", "1 open total"], ["1", "2 open total"], ["1", "1 overdue"]]);
  });
  it("Atlas work that isn't yours is left out, and the card says why when none is", () => {
    const atlas = { projects: [], departments: [{ name: "Ops", members: [{ id: "m2", name: "Sam Ortiz" }] }], activities: [
      { id: "4", task: "Someone else", status: "todo", owners: ["m2"] },
      { id: "5", task: "Nobody", status: "doing", owners: [], ownerText: "Averyl Laneson" },
    ] };
    const { ctx } = make({ creds: { userName: "Avery Lane" }, atlas });
    expect(ctx._unifiedTasks().filter((t: any) => t._source === "atlas")).toEqual([]);
    ctx._renderDailyFocusAISection = () => "";
    expect(ctx._renderDailyCommandCenterCard()).toContain("None of the 2 open Atlas activities lists you as an owner");
    const noName = make({ creds: {}, atlas: { ...atlas, departments: [{ name: "Ops", members: [{ id: "m2", name: "" }] }] } });
    expect(noName.ctx._unifiedTasks().filter((t: any) => t._source === "atlas")).toEqual([]);
  });
});
