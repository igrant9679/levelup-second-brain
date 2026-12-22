/**
 * Build -347: what "File into LevelUp" makes from a meeting.
 * Runs the SHIPPED functions out of the bundle (like taskAge.client.test.ts).
 */
import { describe, it, expect } from "vitest";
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
const C: any = { console };
vm.createContext(C);
vm.runInContext([
  pick("app-1-core.js", ["_ymd"]),
  pick("app-meetings.js", ["MT_TYPES", "_mtTypeLabel", "_mtOwnerMatch", "_mtNoteMd", "_mtBuildApply", "_mtHm", "_mtTimed", "_mtUpcoming", "_mtAttendees", "_mtPrepNote"]),
].join("\n"), C);

const MEMBERS = [
  { name: "Avery Alpha", userId: 11 },
  { name: "Ari Alpha", userId: 12 },
  { name: "Sam Stone", userId: 13 },
  { name: "Sam Rivers", userId: 14 },
  { name: "Dana Dune", userId: 15 },
  { name: "Dana Dune", userId: 16 },   // two accounts with one name
  { name: "No Account" },              // on the team list but never signed up
];
const ME = "Avery Alpha";

describe("who a name in a meeting is (-347)", () => {
  const who = (n: string) => C._mtOwnerMatch(n, MEMBERS, ME);
  it("a teammate only when exactly one account has that name", () => {
    expect(who("Ari Alpha")).toEqual({ kind: "member", userId: 12, name: "Ari Alpha" });
    expect(who("  ari alpha ")).toEqual({ kind: "member", userId: 12, name: "Ari Alpha" });
    expect(who("Ari")).toEqual({ kind: "member", userId: 12, name: "Ari Alpha" });
  });
  it("a name two accounts share, or a first name two people share, never picks one of them", () => {
    expect(who("Dana Dune")).toEqual({ kind: "outside", name: "Dana Dune" });
    expect(who("Sam")).toEqual({ kind: "outside", name: "Sam" });
    expect(who("Dana")).toEqual({ kind: "outside", name: "Dana" });
  });
  it("me, an outsider, someone without an account, and nobody", () => {
    expect(who("Avery Alpha").kind).toBe("me");
    expect(who("Avery").kind).toBe("me");
    expect(who("me").kind).toBe("me");
    expect(who("Pat Client")).toEqual({ kind: "outside", name: "Pat Client" });
    expect(who("No Account")).toEqual({ kind: "outside", name: "No Account" });
    expect(who("")).toEqual({ kind: "none", name: "" });
    expect(who("Speaker 2")).toEqual({ kind: "outside", name: "Speaker 2" });
  });
});

describe("filing a meeting into LevelUp (-347)", () => {
  const M = { id: 7, title: "Release planning", at: new Date(2026, 11, 21, 22, 30).getTime(), sessionType: "project", attendees: ["Avery Alpha", "Pat Client"], eventRef: { id: "ev-9", title: "Release planning", date: "2026-12-21" } };
  const R = {
    summary: "We agreed to ship on Friday.", keyPoints: ["Ship on Friday"],
    decisions: [{ text: "Ship the release on Friday", by: "Avery Alpha" }, { text: "Skip the beta" }],
    actions: [{ title: "Send the contract", owner: "Ari Alpha", due: "2026-12-28", notes: "the signed copy" }, { title: "Review the copy", owner: "Pat Client" }, { title: "Book the room", owner: "" }],
    risks: [{ text: "The client may delay sign-off" }], questions: ["Who tests it?"], minutes: "## Release\n- Ship on Friday", followUp: { subject: "s", body: "b" },
  };
  const ENV = { now: "2026-12-22T03:31:00.000Z", meName: ME, noteId: 41, firstTaskId: 900, folderId: 3 };
  const picks = (o: any = {}) => ({ note: true, projectId: 5, projectName: "Spring release", decisions: [0, 1], risks: [0],
    actions: [
      { i: 0, title: "Send the signed contract", due: "2026-12-29", owner: { kind: "member", userId: 12, name: "Ari Alpha" } },
      { i: 1, title: "", due: "", owner: { kind: "outside", name: "Pat Client" } },
      { i: 2, title: "Book the room", due: "", owner: { kind: "me" } },
    ], ...o });

  it("makes a meeting note on the meeting's own local day, linked to the event, the project and the tasks", () => {
    const b = C._mtBuildApply(M, R, picks(), ENV);
    expect(b.note).toMatchObject({ id: 41, title: "Release planning — 2026-12-21", noteType: "Meeting", source: "Meeting", tags: ["meeting"], folderId: 3, meetingId: 7,
      meetings: [{ id: "ev-9", title: "Release planning", date: "2026-12-21" }], linkedProjectIds: [5], linkedTaskIds: [900, 901, 902], createdBy: ME });
    expect(b.note._md).toContain("## Summary\n\nWe agreed to ship on Friday.");
    expect(b.note._md).toContain("- Ship the release on Friday (Avery Alpha)");
    expect(b.note._md).toContain("- [ ] Send the contract — Ari Alpha, by 2026-12-28");
    expect(b.note._md).toContain("## Risks and worries");
    expect(b.note._md).toContain("## Detailed notes\n\n## Release");
    expect(b.note._md).toContain("**Project review** · Avery Alpha, Pat Client");
  });
  it("a teammate's task is assigned by account id, an outsider's is noted as waiting on them, mine is left with me", () => {
    const b = C._mtBuildApply(M, R, picks(), ENV);
    expect(b.tasks.map((t: any) => t.id)).toEqual([900, 901, 902]);
    const [a, o, mine] = b.tasks;
    expect(a).toMatchObject({ title: "Send the signed contract", due: "2026-12-29", assignees: [12], primaryAssigneeId: 12, assigneeNames: ["Ari Alpha"], assignedTo: "Ari Alpha", delegatedTo: null,
      projectId: 5, project: "Spring release", linkedNoteIds: [41], status: "Not Started", meetingId: 7, tags: ["meeting"] });
    expect(a.notes).toBe("the signed copy\nFrom the meeting: Release planning (2026-12-21)");
    // an empty box falls back to the AI's wording
    expect(o).toMatchObject({ title: "Review the copy", delegatedTo: "Pat Client", assignedTo: null });
    expect(o.assignees).toBeUndefined();
    expect(o.primaryAssigneeId).toBeUndefined();
    expect(mine).toMatchObject({ title: "Book the room", assignedTo: null, delegatedTo: null });
    expect(mine.assignees).toBeUndefined();
  });
  it("decisions and risks carry which line they were, for the project's logs", () => {
    const b = C._mtBuildApply(M, R, picks(), ENV);
    expect(b.decisions).toEqual([{ i: 0, title: "Ship the release on Friday", by: "Avery Alpha", date: "2026-12-21" }, { i: 1, title: "Skip the beta", by: "", date: "2026-12-21" }]);
    expect(b.risks).toEqual([{ i: 0, title: "The client may delay sign-off" }]);
  });
  it("a second filing makes no second note, and links the new tasks to the first one", () => {
    const b = C._mtBuildApply(M, R, picks({ note: false, existingNoteId: 41, decisions: [], risks: [], actions: [{ i: 2, title: "Book the room", due: "", owner: { kind: "none" } }] }), ENV);
    expect(b.note).toBeNull();
    expect(b.tasks).toHaveLength(1);
    expect(b.tasks[0].linkedNoteIds).toEqual([41]);
    expect(b.decisions).toEqual([]);
  });
  it("with no project and no note, tasks stand on their own", () => {
    const b = C._mtBuildApply({ ...M, eventRef: null }, R, picks({ note: false, projectId: null, projectName: "", decisions: [], risks: [] }), ENV);
    expect(b.tasks[0]).toMatchObject({ projectId: null, project: "", linkedNoteIds: [] });
    const n = C._mtBuildApply({ ...M, eventRef: null }, R, picks({ projectId: null, actions: [] }), { ...ENV, folderId: null });
    expect(n.note.meetings).toEqual([]);
    expect(n.note.linkedProjectIds).toBeUndefined();
    expect("folderId" in n.note).toBe(false);
  });
});

describe("before a meeting (-348)", () => {
  it("Coming up: timed events from now to the day after tomorrow, soonest first; all-day and finished ones left out", () => {
    const now = new Date(2026, 11, 22, 10, 0);
    const days: Record<string, any[]> = {
      "2026-12-22": [{ id: 1, title: "Standup", hour: 9, minute: 0 }, { id: 2, title: "Just started", hour: 9, minute: 45 }, { id: 3, title: "Holiday", hour: 8, isAllDay: 1 }, { id: 4, title: "Review", hour: 15, minute: 30 }],
      "2026-12-23": [{ id: 5, title: "Client call", hour: 11, minute: 5 }],
      "2026-12-24": [{ id: 6, title: "Trip", _cont: true, hour: 0 }, { id: 7, title: "Planning", hour: 8, minute: 0 }],
      "2026-12-25": [{ id: 8, title: "Too far", hour: 9, minute: 0 }],
    };
    C._mtDayEvents = (day: string) => days[day] || [];
    const up = C._mtUpcoming(now);
    expect(up.map((u: any) => [u.ev.title, u.day, u.start])).toEqual([
      ["Just started", "2026-12-22", "09:45"], ["Review", "2026-12-22", "15:30"], ["Client call", "2026-12-23", "11:05"], ["Planning", "2026-12-24", "08:00"],
    ]);
  });
  it("an event's people, whatever shape a calendar gives them", () => {
    expect(C._mtAttendees({ attendees: ["Dana Lee", { name: "Pat" }, { displayName: "Sam" }, { email: "kim@x.test" }, "", null] })).toEqual(["Dana Lee", "Pat", "Sam", "kim@x.test"]);
    expect(C._mtAttendees({})).toEqual([]);
  });
  it("a saved brief is a meeting note linked to the event and the project", () => {
    const n = C._mtPrepNote({ id: "ev-1", title: "Weekly sync", date: "2026-12-23" }, "## x", { id: 12, name: "Launch" }, { noteId: 50, now: "2026-12-22T15:00:00.000Z", meName: "Avery Alpha", folderId: 3 });
    expect(n).toMatchObject({ id: 50, title: "Prep — Weekly sync — 2026-12-23", noteType: "Meeting", tags: ["meeting", "prep"], meetings: [{ id: "ev-1", title: "Weekly sync", date: "2026-12-23" }], linkedProjectIds: [12], folderId: 3 });
    expect(C._mtPrepNote({ id: "e", title: "t", date: "2026-12-23" }, "", null, { noteId: 1, now: "", meName: "" }).linkedProjectIds).toBeUndefined();
  });
});
