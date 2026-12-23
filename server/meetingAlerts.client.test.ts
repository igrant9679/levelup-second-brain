/**
 * Build -350: the "a meeting is ready" alert, and meetings in the main search.
 * Runs the SHIPPED functions out of the bundle (like meetings.client.test.ts).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import vm from "vm";
import * as acorn from "acorn";

process.env.TZ = "America/New_York";
const JS = resolve(__dirname, "../client/public/js");
function pick(file: string, names: string[]) {
  const src = readFileSync(resolve(JS, file), "utf8");
  const ast: any = acorn.parse(src, { ecmaVersion: "latest", sourceType: "script" });
  const out = new Map<string, string>();
  for (const n of ast.body) {
    if (n.type === "FunctionDeclaration") out.set(n.id.name, src.slice(n.start, n.end));
    if (n.type === "VariableDeclaration") for (const d of n.declarations) out.set(d.id.name, src.slice(n.start, n.end));
  }
  return names.map((n) => { const s = out.get(n); if (!s) throw new Error(`${n} not found in ${file}`); return s; }).join("\n");
}

const store = new Map<string, string>();
let toasts: any[] = [], went: any[] = [], calls: string[] = [], quiet = false, stamp = "1:1", serverList: any[] = [];
const C: any = {
  console, setTimeout: (f: any) => f(), document: { visibilityState: "visible" }, curScreen: "home",
  D: {}, localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
  toast: (o: any) => toasts.push(o), nav: (s: string) => { went.push(s); C.curScreen = s; }, isInQuietHours: () => quiet,
  updateSidebarBadges: () => {}, markNotifsReadInStorage: (ids: string[]) => went.push(ids), toggleNotifPanel: () => {}, invalidateSearchIndex: () => calls.push("reindex"),
  mtRender: () => {}, _mtLoadDetail: () => {}, _mtArm: () => {}, _shareAgo: () => "Just now", _mtProjects: () => [{ id: 12, name: "Launch" }],
  _trpc: async (p: string) => { calls.push(p); return p === "meetings.stamp" ? { stamp } : { meetings: serverList }; },
};
vm.createContext(C);
vm.runInContext(pick("app-part2.js", ["semanticScore"]) + "\n" + pick("app-meetings.js", [
  "MT", "MT_WORKING", "MT_TYPES", "MT_BELL_MS", "_mtTypeLabel", "_mtWhen", "_mtLen", "_mtProjectName", "_mtOnPage", "_mtWorkingIds", "mtLoad", "mtOpen",
  "_mtMe", "_mtSeen", "_mtNewIn", "_mtNoticeOn", "_mtNoticeId", "_mtNoticeTitle", "_mtNoticeText", "_mtNoticeCheck", "_mtNoticeFlush", "_mtNoticeItems", "_mtNoticeRead", "_mtBell", "_mtWatch", "mtGo", "_mtSearchItems",
]), C);

const m = (id: number, o: any = {}) => ({ id, status: "ready", source: "hedy", sessionType: "general", at: Date.parse("2026-12-23T17:22:00Z"), durationSec: 240, title: `Meeting ${id}`, summary: "", attendees: [], projectId: null, applied: null, error: null, ...o });
const arrive = async (list: any[]) => { serverList = list; await C.mtLoad(true); };
beforeEach(() => {
  store.clear(); toasts = []; went = []; calls = []; quiet = false; C.curScreen = "home"; C.D = { creds: { userId: 11 }, prefs: {} };
  Object.assign(C.MT, { list: [], loaded: false, loading: null, err: "", open: null, hold: [], holdAt: 0, stamp: "" });
});

describe("a meeting is ready (-350)", () => {
  it("the first look on a browser is old news; the next one to finish is told once and stays in the bell for a week", async () => {
    await arrive([m(1)]);
    expect(toasts).toEqual([]);
    expect(C._mtNoticeItems(Date.now())).toEqual([]);
    await arrive([m(2, { title: "Kickoff" }), m(1)]);
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({ type: "info", title: "🎙 New meeting from Hedy", msg: "“Kickoff”" });
    await arrive([m(2, { title: "Kickoff" }), m(1)]);
    expect(toasts).toHaveLength(1);
    expect(C._mtNoticeItems(Date.now()).map((n: any) => n.id)).toEqual(["mt-2"]);
    expect(C._mtNoticeItems(Date.now() + 8 * 864e5)).toEqual([]);
    toasts[0].actions[0].onClick();
    expect(C.curScreen).toBe("meetings");
    expect(C.MT.open).toBe(2);
    expect(went).toContainEqual(["mt-2", "mt-2-f"]); // opening it marks it read
  });
  it("a browser with no meetings at all still tells the very first one", async () => {
    await arrive([]);
    await arrive([m(1)]);
    expect(toasts).toHaveLength(1);
  });
  it("one still being worked on is told when it finishes, even if the first look saw it", async () => {
    await arrive([m(1, { status: "analyzing" })]);
    expect(toasts).toEqual([]);
    await arrive([m(1, { source: "audio" })]);
    expect(toasts.map((t) => t.title)).toEqual(["🎙 Your meeting is ready"]);
  });
  it("one that could not be written up says so and why, and is told again when a retry works; reading a ready one again is not news", async () => {
    await arrive([]);
    await arrive([m(1, { status: "failed", error: "Too short." })]);
    expect(toasts[0]).toMatchObject({ type: "warning", title: "🎙 A meeting could not be written up", msg: "“Meeting 1”: Too short." });
    await arrive([m(1)]);
    expect(toasts).toHaveLength(2);
    await arrive([m(1, { status: "analyzing" })]);
    await arrive([m(1)]);
    expect(toasts).toHaveLength(2);
  });
  it("undoing a delete, and a meeting already filed elsewhere, are not news", async () => {
    await arrive([m(1)]);
    await arrive([]);
    await arrive([m(1)]);
    await arrive([m(1), m(2, { applied: { at: 5 } })]);
    expect(toasts).toEqual([]);
    expect(C._mtNoticeItems(Date.now())).toEqual([]);
  });
  it("several arriving together are told once, when the last is done", async () => {
    await arrive([]);
    await arrive([m(1), m(2, { status: "analyzing" }), m(3, { status: "queued" })]);
    await arrive([m(1), m(2), m(3, { status: "analyzing" })]);
    expect(toasts).toEqual([]);
    expect(C._mtNoticeItems(Date.now())).toHaveLength(2); // the bell does not wait
    await arrive([m(1), m(2), m(3)]);
    expect(toasts.map((t) => t.title)).toEqual(["🎙 3 meetings are ready"]);
  });
  it("one stuck behind them does not hold the news back for ever", async () => {
    await arrive([]);
    await arrive([m(1), m(2, { status: "analyzing" })]);
    expect(toasts).toEqual([]);
    C.MT.holdAt -= 181_000;
    await C._mtWatch();
    expect(toasts).toHaveLength(1);
  });
  it("no toast on the Meetings page, in quiet hours or when switched off; the switch empties the bell too", async () => {
    await arrive([]);
    C.curScreen = "meetings"; await arrive([m(1)]);
    C.curScreen = "home"; quiet = true; await arrive([m(1), m(2)]); quiet = false;
    expect(toasts).toEqual([]);
    expect(C._mtNoticeItems(Date.now())).toHaveLength(2);
    C.D.prefs = { notifications: { meetingAlerts: false } }; await arrive([m(1), m(2), m(3)]);
    expect(toasts).toEqual([]);
    expect(C._mtNoticeItems(Date.now())).toEqual([]);
  });
  it("what one account saw is not another's, and signed out nothing is asked or kept", async () => {
    await arrive([]);
    C.D.creds.userId = 12; await arrive([m(9)]);
    expect(toasts).toEqual([]);
    C.D = { prefs: {} }; calls = []; store.clear();
    await C._mtWatch(); C._mtNoticeCheck();
    expect(calls).toEqual([]);
    expect(store.size).toBe(0);
  });
  it("the list is read again only when the mark moved", async () => {
    stamp = "1:5"; await C._mtWatch();
    expect(calls.filter((c) => c === "meetings.list")).toHaveLength(1);
    await C._mtWatch(); await C._mtWatch(); await C._mtWatch();
    expect(calls.filter((c) => c === "meetings.list")).toHaveLength(2); // once to learn the mark, then not again
    stamp = "2:6"; await C._mtWatch();
    expect(calls.filter((c) => c === "meetings.list")).toHaveLength(3);
    expect(calls).toContain("reindex");
  });
});

describe("meetings in the main search (-350)", () => {
  it("are found by title, summary, people, project, kind and Hedy", async () => {
    await arrive([m(2, { title: "Pricing review", summary: "Agreed the annual tier.", attendees: ["Dana Lee"], projectId: 12, sessionType: "client" }), m(1, { source: "paste" })]);
    const rows = C._mtSearchItems();
    expect(rows.map((r: any) => r.label)).toEqual(["Meeting 1", "Pricing review"]); // oldest first: a new one goes last
    const hits = (q: string) => rows.filter((r: any) => C.semanticScore(r, [q]) > 0).map((r: any) => r.label);
    for (const q of ["pricing", "annual", "dana", "launch", "client", "hedy"]) expect(hits(q), q).toEqual(["Pricing review"]);
    expect(rows[1].type).toBe("Meeting");
    expect(rows[1].meta).toMatch(/4 min · Launch$/);
    rows[1].action();
    expect(C.MT.open).toBe(2);
    expect(C.curScreen).toBe("meetings");
  });
});
