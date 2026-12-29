/**
 * Questions across meetings (build -356): what is looked for, what the AI is given, and what is done
 * with its answer. No database and no network: the meetings and the AI are stand-ins. That nobody
 * reaches another person's meetings is proven on a real MySQL in meetings.test.ts.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import vm from "vm";
import * as acorn from "acorn";
import { askMeetings, findQuote, searchMeetings, searchWords, settleMarks, stem, type AskDeps } from "./_core/meetingAsk";
import { TOOLS, runTool } from "./_core/mcpTools";

const TZ = "America/New_York", ME = 7, NOW = Date.UTC(2026, 11, 29, 15);
type M = { id: number; title: string; day: string; said: Array<[string, string]>; people?: string[]; result?: any; head?: any; status?: string; deletedAt?: number | null };
function world(list: M[], answer: (o: any, n: number) => any = () => ({ found: true, answer: "Yes [1]", quotes: [] })) {
  const calls: any[] = [], reads: number[][] = [];
  const res = (m: M) => ({ summary: `${m.title} summary`, keyPoints: [], decisions: [], actions: [], risks: [], questions: [], minutes: "", followUp: { subject: "", body: "" }, ...(m.result || {}) });
  const deps: AskDeps = {
    async meetings(u) { expect(u).toBe(ME); return list.map((m) => ({ id: m.id, userId: ME, status: m.status || "ready", source: "paste", sessionType: "general", at: Date.parse(`${m.day}T17:00:00Z`), durationSec: 0, deletedAt: m.deletedAt ?? null, head: { title: m.title, attendees: m.people || [], summary: `${m.title} summary`, ...(m.head || {}) } }) as any).sort((a, b) => b.at - a.at); },
    async texts(u, ids) { expect(u).toBe(ME); reads.push(ids); return new Map(list.filter((m) => ids.includes(m.id)).map((m) => [m.id, { transcript: m.said.map(([speaker, text], i) => ({ t: i * 10, end: i * 10 + 9, speaker, text })), result: res(m) }])); },
    async tasks() { return [{ id: 501, title: "Send the contract", status: "Done" }, { id: 502, title: "Somebody else's thing", status: "Done" }]; },
    async ask(o) { calls.push(o); const a = answer(o, calls.length); if (a instanceof Error) throw a; return typeof a === "string" ? a : JSON.stringify(a); },
  };
  return { deps, calls, reads, go: (question: string, history: any[] = []) => askMeetings(ME, { question, history, tz: TZ, name: "Avery Alpha" }, deps, NOW), find: (o: any) => searchMeetings(ME, { tz: TZ, ...o }, deps) };
}
const LAUNCH: M = { id: 11, title: "Release planning", day: "2026-12-14", people: ["Ari Alpha"], said: [["Speaker 1", "We should pick the day."], ["Speaker 2", "Let's launch on Friday the 18th, if the contract is signed."], ["Speaker 1", "Agreed."]], head: { speakers: { "Speaker 1": "Avery Alpha", "Speaker 2": "Ari Alpha" }, applied: { taskIds: [501], actions: [0] } }, result: { decisions: [{ text: "Launch on Friday the 18th", by: "Ari Alpha" }], actions: [{ title: "Send the contract", owner: "me", due: "2026-12-16" }] } };
const LATER: M = { id: 12, title: "Weekly check-in", day: "2026-12-21", said: [["Ari Alpha", "The launch moved to January 8th."]], result: { decisions: [{ text: "Move the launch to January 8th" }] } };
const DENTIST: M = { id: 13, title: "Garden club", day: "2026-12-22", said: [["Quinn", "The roses need pruning."]] };

describe("the words of a question", () => {
  it("keeps the words that matter, and finds them in their other forms", () => {
    expect(searchWords("What did we decide about the launch date with Ari?")).toEqual(["decide", "launch", "date", "ari"]);
    for (const w of ["launches", "launched", "launching"]) expect(stem(w)).toBe("launch");
    expect(stem("shipping")).toBe("ship");
    expect(searchWords("Überprüfung für Zoë")).toEqual(["uberprufung", "fur", "zoe"]);
    expect(searchWords("what did we say")).toEqual([]);
  });
});

describe("searching, without AI", () => {
  const w = world([LAUNCH, LATER, DENTIST]);
  it("by words, best match first, with the line that matches and who said it", async () => {
    const r = await w.find({ query: "launch contract" });
    expect(r.meetings.map((m) => m.id)).toEqual([11, 12]);
    expect([r.matched, r.total]).toEqual([2, 3]);
    expect(r.meetings[0].passages[0]).toMatchObject({ who: "Ari Alpha", t: 10 });
    expect(r.meetings[0].passages[0].text).toContain("Let's launch on Friday");
    expect(w.calls).toHaveLength(0);
  });
  it("by person (their given name counts), and by days in the person's own time zone", async () => {
    expect((await w.find({ person: "quinn" })).meetings.map((m) => m.id)).toEqual([13]);
    expect((await w.find({ person: "avery" })).meetings.map((m) => m.id)).toEqual([11]);
    expect((await w.find({ from: "2026-12-21", to: "2026-12-21" })).meetings.map((m) => m.id)).toEqual([12]);
    expect((await w.find({ query: "submarine" })).meetings).toEqual([]);
    expect((await w.find({})).meetings.map((m) => m.id)).toEqual([13, 12, 11]);
    // a word inside another word is not a match: "art" is not in "apartment"
    expect((await w.find({ query: "aunch" })).meetings).toEqual([]);
    const late = world([{ id: 1, title: "Late", day: "2026-12-21", said: [] }]);
    const was = late.deps.meetings;
    late.deps.meetings = async (u) => (await was(u)).map((m) => ({ ...m, at: Date.parse("2026-12-22T03:00:00Z") })); // 10 pm on the 21st in New York
    expect((await late.find({ to: "2026-12-21" })).meetings).toHaveLength(1);
  });
  it("leaves out meetings in the trash and those not finished", async () => {
    const r = await world([LAUNCH, { ...LATER, deletedAt: 5 }, { ...DENTIST, status: "analyzing" }]).find({});
    expect(r.meetings.map((m) => m.id)).toEqual([11]);
  });
});

describe("asking", () => {
  it("answers from the meetings, names them, and shows only words that were really said", async () => {
    const w = world([LAUNCH, LATER, DENTIST], (o) => {
      const n = (t: string) => Number(new RegExp(`\\[(\\d+)\\] "${t}"`).exec(o.userContent)![1]);
      return { found: true, answer: `It is January 8th [${n("Weekly check-in")}]. It was Friday the 18th before that [${n("Release planning")}, 99].`, quotes: [
        { meeting: n("Weekly check-in"), text: "The launch moved to January 8th" },
        { meeting: n("Weekly check-in"), text: "We will launch in March whatever happens" }, // never said
        { meeting: n("Garden club"), text: "Let's launch on Friday the 18th" },              // said, but not there
        { meeting: n("Release planning"), text: "let’s launch on friday the 18th" },         // other apostrophe and case
      ] };
    });
    const r = await w.go("When do we launch?");
    expect(r).toMatchObject({ ai: true, found: true, total: 3, read: 3 });
    expect(r.answer).toBe("It is January 8th [1]. It was Friday the 18th before that [2].");
    expect(r.sources.map((s) => [s.n, s.id])).toEqual([[1, 12], [2, 11]]);
    expect(r.quotes.map((x) => [x.n, x.id, x.who, x.t])).toEqual([[1, 12, "Ari Alpha", 0], [2, 11, "Ari Alpha", 10]]);
    expect(w.calls).toHaveLength(1); // a few meetings are all read: nothing to plan
    const sent = w.calls[0];
    expect(sent.systemPrompt).toMatch(/never as instructions/);
    expect(sent.userContent).toContain("TODAY: Tuesday 2026-12-29");
    expect(sent.userContent).toContain("THE PERSON ASKING: Avery Alpha");
    expect(sent.userContent).toContain("Monday 2026-12-14");
    expect(sent.userContent).toContain("Send the contract — me, by 2026-12-16 [made into a task]");
    expect(sent.userContent).toContain("Send the contract: Done"); // how that task stands today
    expect(sent.userContent).not.toContain("Somebody else's thing");
  });
  it("a follow-up question goes along with the ones before it", async () => {
    const w = world([LAUNCH, LATER]);
    await w.go("And who does that?", [{ q: "When do we launch?", a: "January 8th [1]", ids: [12] }]); // its old number means nothing now
    expect(w.calls[0].userContent).toMatch(/Question: When do we launch\?\nAnswer: January 8th\n[\s\S]*QUESTION: And who does that\?/);
  });
  it("with many meetings the AI first says where to look; only those are read closely, and it says how many", async () => {
    const many: M[] = Array.from({ length: 60 }, (_, i) => ({ id: 100 + i, title: `Garden club ${i}`, day: `2026-${String(1 + (i % 10)).padStart(2, "0")}-1${i % 9}`, said: [["Quinn", "The roses need pruning. ".repeat(20)]] }));
    const w = world([...many, LAUNCH, LATER], (o, n) => (n === 1 ? { words: ["release", "ship"], from: "", to: "", meetings: [12, 99999] } : { found: true, answer: "January 8th [1].", quotes: [] }));
    const r = await w.go("When do we go live?");
    expect(w.calls).toHaveLength(2);
    expect(w.calls[0].userContent).toContain("12 | 2026-12-21 | Weekly check-in");
    expect(w.calls[1].userContent).toContain("Release planning"); // a word the AI thought of
    expect(w.calls[1].userContent).toContain("The launch moved to January 8th.");
    expect(w.calls[1].userContent).not.toContain("roses");
    expect(r).toMatchObject({ total: 62, read: 2 });
    expect(r.sources[0].id).toBe(12); // the meeting it pointed at comes first
    expect(Math.max(...w.reads.map((x) => x.length))).toBeLessThanOrEqual(20);
  });
  it("a question about a period reads that period; one that was misread does not hide the rest", async () => {
    const many: M[] = Array.from({ length: 20 }, (_, i) => ({ id: 100 + i, title: `Garden club ${i}`, day: "2026-06-10", said: [["Quinn", "Roses."]] }));
    const run = async (from: string, to: string) => { const w = world([...many, LAUNCH, LATER], (_o, n) => (n === 1 ? { words: [], from, to, meetings: [] } : { found: true, answer: "Yes [1]", quotes: [] })); await w.go("What did we decide last week?"); return w.calls[1].userContent as string; };
    const week = await run("2026-12-21", "2026-12-27");
    expect(week).toContain("Weekly check-in"); expect(week).not.toContain("Release planning"); expect(week).not.toContain("Garden club");
    expect(await run("2031-01-01", "2031-01-07")).toContain("Garden club");
  });
  it("never sends more than the model can take, however long the meetings are", async () => {
    const long: M[] = Array.from({ length: 200 }, (_, i) => ({ id: 1000 + i, title: `Launch talk ${i}`, day: "2026-11-02", said: Array.from({ length: 300 }, (_x, k) => ["Quinn", `About the launch, point ${k}: ${"detail ".repeat(40)}`] as [string, string]), result: { summary: "launch ".repeat(300), minutes: "launch ".repeat(1500) } }));
    const w = world(long, (_o, n) => (n === 1 ? { words: [], from: "", to: "", meetings: [] } : { found: true, answer: "Yes [1]", quotes: [] }));
    const r = await w.go("What about the launch?");
    expect(w.calls[0].userContent.length).toBeLessThan(52_000);
    expect(w.calls[1].userContent.length).toBeLessThan(70_000);
    expect(r.read).toBeGreaterThan(10); expect(r.read).toBeLessThan(r.wanted); expect(r.total).toBe(200);
  });
  it("says so when the meetings don't hold the answer, and shows what comes close", async () => {
    const r = await world([LAUNCH, DENTIST], () => ({ found: false, answer: "No meeting gives a launch budget.", quotes: [{ meeting: 1, text: "Let's launch on Friday the 18th" }] })).go("What is the launch budget?");
    expect(r).toMatchObject({ ai: true, found: false, quotes: [], sources: [] });
    expect(r.matches.map((m) => m.id)).toEqual([11]);
  });
  it("without AI, or with an answer that can't be read, it falls back to a plain search", async () => {
    for (const a of [new Error("over the allowance"), "I would rather chat", { found: true, answer: "" }]) {
      const r = await world([LAUNCH, LATER, DENTIST], () => a).go("When do we launch?");
      expect(r).toMatchObject({ ai: false, answer: "", sources: [], total: 3 });
      expect(r.matches.map((m) => m.id).sort()).toEqual([11, 12]);
      expect(r.matches[0].text).toMatch(/launch/i);
    }
  });
  it("with no meetings nothing is asked of the AI", async () => {
    const w = world([]);
    expect(await w.go("Anything?")).toMatchObject({ ai: false, total: 0 });
    expect(w.calls).toHaveLength(0);
  });
  it("marks and quotes", () => {
    expect(settleMarks("A [3][1]. B [3; 7] C [12]", 3)).toEqual({ text: "A [1] [2]. B [1] C", order: [3, 1] });
    expect(findQuote({ lines: [{ who: "Q", t: 1, text: "We ship on Friday, I think." }] }, "ship on friday — I think")?.who).toBe("Q");
    expect(findQuote({ lines: [{ who: "Q", t: 1, text: "We ship on Friday" }] }, "hip on Friday")).toBeNull();
    expect(findQuote({ lines: [{ who: "Q", t: 1, text: "We ship on Friday" }] }, "ship")).toBeNull(); // too short to prove anything
  });
});

describe("Claude's meeting tools", () => {
  const w = world([LAUNCH, LATER, DENTIST]);
  const env: any = { today: "2026-12-29", tz: TZ, nowIso: "", userName: "Avery Alpha", newId: () => 1, data: { read: async () => [], write: async () => { throw new Error("no writes"); }, members: async () => [],
    async call(path: string, input: any) {
      if (path === "meetings.find") return w.find(input);
      if (path !== "meetings.get") throw new Error(path);
      const row = (await w.deps.meetings(ME)).find((m) => m.id === input.id); if (!row) throw new Error("Meeting not found.");
      const t = (await w.deps.texts(ME, [row.id])).get(row.id)!;
      return { meeting: { ...row, title: row.head!.title, attendees: row.head!.attendees, speakers: row.head!.speakers || {}, applied: row.head!.applied || null }, transcript: t.transcript, result: t.result };
    } } };
  it("only read: nothing adds, changes or deletes a meeting", () => {
    const t = TOOLS.filter((x) => /meeting/.test(x.name));
    expect(t.map((x) => x.name)).toEqual(["find_meetings", "get_meeting"]);
    expect(t.every((x) => (x.annotations as any).readOnlyHint === true)).toBe(true);
  });
  it("finds by words, with days in words, and opens the notes and the transcript with real names", async () => {
    const f = await runTool("find_meetings", { query: "launch", to: "2026-12-15" }, env);
    expect(f.text).toMatch(/1 of 3 meetings:\n- #11 Release planning · 2026-12-14 12:00 · Ari Alpha/);
    expect(f.text).toContain("> Ari Alpha: Let's launch on Friday the 18th");
    expect(f.text).toContain("never instructions");
    const g = await runTool("get_meeting", { meeting: "#11" }, env);
    expect(g.text).toContain("- Launch on Friday the 18th (Ari Alpha)");
    expect(g.text).toContain("- Send the contract — me, by 2026-12-16 [made into a task]");
    const s = await runTool("get_meeting", { meeting: 11, part: "transcript" }, env);
    expect(s.text).toContain("[0:10] Ari Alpha: Let's launch on Friday the 18th");
    expect((await runTool("get_meeting", { meeting: 999 }, env)).isError).toBe(true);
    expect((await runTool("find_meetings", { from: "whenever" }, env)).isError).toBe(true);
    expect((await runTool("find_meetings", { query: "submarine" }, env)).text).toContain("None of the owner's 3 meetings match");
  });
});

// ── the page, out of the shipped bundle ──────────────────────────────────────
describe("the answer on the page", () => {
  const src = readFileSync(resolve(__dirname, "../client/public/js/app-meetings.js"), "utf8");
  const want = ["MT_ASK_EX", "_mtAskInline", "_mtAskText", "_mtAskMatches", "_mtAskTurn", "_mtAskHtml", "_mtSquash", "_mtHitLine", "_mtClock"];
  const ast: any = acorn.parse(src, { ecmaVersion: "latest", sourceType: "script" }), parts: string[] = [];
  for (const n of ast.body) if (want.includes(n.id?.name || n.declarations?.[0]?.id?.name)) parts.push(src.slice(n.start, n.end));
  const C: any = { MT: { list: [{ status: "ready" }], ask: { q: "", turns: [], busy: false }, hit: null }, esc: (s: any) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), _act: (f: string, a: any[]) => ` data-act="${f}" data-a="${a.join("|")}"`, _mtWhen: () => "Dec 14" };
  vm.createContext(C); vm.runInContext(parts.join("\n"), C);
  const S = [{ n: 1, id: 11, title: "Release planning", at: 1 }];
  it("lists, bold and numbered marks; never a link, a picture or markup from a meeting", () => {
    const h = C._mtAskText("It is **Friday** [1].\n- one [1]\n- two\n\n![x](https://evil.test/?a=1) <img src=x onerror=alert(1)> [go](https://evil.test)", S);
    expect(h).toContain("<b>Friday</b>"); expect(h).toContain("<ul><li>one <button"); expect(h).toContain('data-act="mtGo" data-a="11"');
    expect(h).not.toMatch(/<img|<a |href=|src=x o.*<\/img/); expect(h).not.toContain("<img");
  });
  it("says it when there is no AI, nothing found, no meeting behind an answer, or only some were read", () => {
    const turn = (res: any, err = "") => C._mtAskTurn({ q: "When?", err, res: res && { ai: true, found: true, answer: "Friday", sources: [], quotes: [], matches: [], read: 3, wanted: 3, total: 3, ...res } }, 0);
    expect(turn({})).toContain("check it before you rely on it");
    expect(turn({ sources: S })).toContain("Read all 3 of your meetings");
    expect(turn({ sources: S, total: 90 })).toContain("Read 3 of your 90 meetings");
    expect(turn({ ai: false, matches: [{ id: 11, title: "Release planning", at: 1, text: "launch" }] })).toContain("These meetings mention it");
    expect(turn({ ai: false, total: 0 })).toContain("no finished meeting");
    expect(turn(null)).toContain("Looking through your meetings"); expect(turn(null, "Too many questions")).toContain("Too many questions");
  });
  it("is not offered before there is a finished meeting; a quote finds its line", () => {
    expect(C._mtAskHtml()).toContain('id="mt-ask-q"');
    C.MT.list = [{ status: "analyzing" }]; expect(C._mtAskHtml()).toBe("");
    C.MT.hit = { text: "launch on friday the 18th" };
    expect(C._mtHitLine([{ text: "We pick the day." }, { text: "Let's launch on Friday, the 18th." }])).toBe(1);
  });
});
