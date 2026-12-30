/**
 * Build -358: decision notes in the weekly review. The rules live twice (the
 * email on the server, the reviews in the browser), so both run here over the
 * same notes; the shipped client code runs in a vm. The database read and a
 * whole review pass run against a small stand-in for the database.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import vm from "vm";
import { decisionsFor, decisionsHtml } from "./_core/decisionNotes";

const read = (f: string) => fs.readFileSync(path.join(__dirname, "../client/public/js", f), "utf8").replace(/\r\n/g, "\n");
const TZ = "America/New_York";
const note = (id: number, over: any = {}) => ({ id, title: `Note ${id}`, noteType: "Decision", createdAt: "2026-12-28T15:00:00.000Z", body: "", ...over });
const NOTES = [
  note(1, { title: "Which host", decision: { choice: "Stay on Railway", rationale: "Moving costs a month", context: "The bill went up", reviewDate: "2027-03-01" } }),
  note(2, { title: "Only a context", createdAt: "2026-12-27T15:00:00.000Z", decision: { context: "Two quotes came in", choice: "" } }),
  note(3, { title: "Written as text", createdAt: "2026-12-26T15:00:00.000Z", body: "## We go **weekly**\nbecause daily was too much" }),
  note(4, { title: "Too old", createdAt: "2026-11-02T15:00:00.000Z", decision: { choice: "x" } }),
  note(5, { title: "Look back", createdAt: "2026-10-01T15:00:00.000Z", decision: { choice: "Hire in Q4", rationale: "Launch", reviewDate: "2026-12-29" } }),
  note(6, { title: "Looked back already", createdAt: "2026-10-01T15:00:00.000Z", decision: { choice: "a", reviewDate: "2026-12-01", actualOutcome: "It worked" } }),
  note(7, { title: "Archived", archived: true }), note(8, { title: "Plain note", noteType: "Note", decision: { choice: "left over" } }),
  note(9, { title: "Became a decision", createdAt: "2026-01-01T15:00:00.000Z", decidedAt: "2026-12-29T15:00:00.000Z" }),
  note(10, { title: "Late evening", createdAt: "2026-12-30T02:30:00.000Z", decision: { choice: "at night", rationale: "r" } }),
  note(11, { title: "Odd day", createdAt: "2026-10-01T15:00:00.000Z", decision: { choice: "c", reviewDate: "soon" } }),
  note(12, { title: "", createdAt: null, decision: "nonsense" }), null as any,
];
const FROM = "2026-12-23", TO = "2026-12-29";
const pick = (w: any) => ({ made: w.made.map((x: any) => [Number(x.id), x.day, x.choice, x.why, x.reviewDate]), due: w.due.map((x: any) => Number(x.id)) });

function client(notes: any[]) {
  const src = read("app-3-notes.js"), a = src.indexOf("const _NOTE_TYPES="), b = src.indexOf("function startVoiceNote(");
  const esc = (s: unknown) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const ctx: any = {
    console, D: { notes }, esc, saved: [] as string[], _noteAutosaveTimer: null, _noteSaveStatus() {}, fmtDate: (d: string) => d,
    _act: (f: string, args: any[]) => ` data-act="${f}" data-a="${esc(JSON.stringify(args))}"`, save(k: string) { ctx.saved.push(k); },
    _noteRefreshOpen() {}, document: { getElementById: () => ({}) },
    _dayOf: (v: any) => !v ? "" : /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(v)),
  };
  vm.createContext(ctx);
  const t = src.indexOf("function setNoteType("), e = src.indexOf("\n}\n", t) + 3;
  vm.runInContext(src.slice(a, b) + src.slice(t, e), ctx);
  return ctx;
}

describe("which decisions belong in the week", () => {
  const w = decisionsFor(NOTES, FROM, TO, TZ);
  it("this week's, newest first, on the person's own days", () => {
    // 9: turned into a decision this week. 10: 9:30 pm on the 29th in New York.
    expect(w.made.map((x) => Number(x.id)).sort((p, q) => p - q)).toEqual([1, 2, 3, 9, 10]);
    expect(w.made.map((x) => x.day)).toEqual(["2026-12-29", "2026-12-29", "2026-12-28", "2026-12-27", "2026-12-26"]);
    expect(decisionsFor(NOTES, "2026-12-30", "2026-12-30", TZ).made).toEqual([]);
  });
  it("the reason: the one filled in, else the question, else the note's own text", () => {
    const by = (id: number) => w.made.find((x) => x.id === String(id))!;
    expect([by(1).choice, by(1).why]).toEqual(["Stay on Railway", "Moving costs a month"]);
    expect(by(2).why).toBe("Two quotes came in");
    expect(by(3).why).toBe("We go weekly because daily was too much");
    expect(by(9).why).toBe("");
  });
  it("to look back on: only when its day has come and no outcome is written", () => {
    expect(w.due.map((x) => x.id)).toEqual(["5"]);
    expect(decisionsFor(NOTES, FROM, "2026-12-28", TZ).due).toEqual([]);
  });
  it("the browser picks exactly the same", () => {
    expect(pick(client(NOTES.filter(Boolean))._decisionsFor(FROM, TO))).toEqual(pick(decisionsFor(NOTES.filter(Boolean), FROM, TO, TZ)));
  });
});

describe("what is shown", () => {
  const evil = [note(1, { title: "<img src=x onerror=1>", decision: { choice: "<b>c</b>", rationale: "\"><script>1</script>", reviewDate: "2026-12-29" } })];
  it("nothing at all without decisions; text from a note is never markup", () => {
    expect(decisionsHtml({ made: [], due: [] })).toBe("");
    const html = decisionsHtml(decisionsFor(evil, FROM, TO, TZ));
    expect(html).toContain("Decided this week"); expect(html).toContain("How did these decisions turn out?");
    expect(html).not.toMatch(/<img|<script|<b>c/);
    const c = client(evil), page = c._decisionReviewHtml(c._decisionsFor(FROM, TO)) + c._noteDecisionHtml(evil[0]);
    expect(page).not.toMatch(/<img|<script|<b>c/);
    expect(c._decisionReviewHtml({ made: [], due: [] })).toBe("");
  });
  it("a long list says how many more there are", () => {
    const many = Array.from({ length: 15 }, (_, i) => note(i + 1));
    expect(decisionsHtml(decisionsFor(many, FROM, TO, TZ))).toContain("and 3 more");
    const c = client(many); expect(c._decisionReviewHtml(c._decisionsFor(FROM, TO))).toContain("+10 more in Notes");
  });
});

describe("the note's own page", () => {
  it("shows the choice and the reason of a Decision only, and saves one field without losing the others", () => {
    const n = note(1, { decision: { choice: "A", rationale: "Because", alternatives: [{ label: "B", cons: "slow" }] } }), c = client([n, note(2, { noteType: "Note" })]);
    expect(c._noteDecisionHtml(n)).toMatch(/Because[\s\S]*Also considered[\s\S]*B · against: slow/);
    expect(c._noteDecisionHtml(c.D.notes[1])).toBe("");
    c.setNoteDecision("1", "actualOutcome", "  It held  "); c.setNoteDecision("1", "alternatives", "x"); c.setNoteDecision("1", "__proto__", "x");
    expect(n.decision).toEqual({ choice: "A", rationale: "Because", actualOutcome: "It held", alternatives: [{ label: "B", cons: "slow" }] });
    expect(c.saved).toEqual(["notes"]);
  });
  it("an older note made a Decision counts from that day, once", () => {
    const n = note(1, { noteType: "Note", createdAt: "2026-01-01T00:00:00Z" }), c = client([n]);
    c.setNoteType(1, "Decision"); const at = n.decidedAt; expect(at).toMatch(/^\d{4}-/);
    c.setNoteType(1, "Note"); c.setNoteType(1, "Decision"); expect(n.decidedAt).toBe(at);
  });
});

describe("everywhere a week is reviewed", () => {
  it("both reviews in the app, the coach and the email use it", () => {
    expect(read("app-5-life.js")).toContain("_decisionReviewHtml(_decisionsFor(weekDates[0],weekDates[6]))");
    expect(read("app-6-review.js")).toContain("${_decisionReviewHtml(decisions)}");
    expect(read("app-coach.js")).toContain("list notes with filter decisions");
    expect(read("app-agent.js")).toContain("if(f==='decisions')");
  });
});

// A whole review pass for one person.
const h = vi.hoisted(() => ({ sent: [] as any[], ai: [] as any[], notes: [] as any[], tasks: [] as any[], notesFail: false }));
vi.mock("./db", async (orig) => {
  const s = await import("../drizzle/schema");
  const rowsOf = (t: any) => t === s.users ? [{ id: 7, name: "Avery Alpha", email: "avery@example.test" }] : t === s.notesTable ? h.notes.map((n) => ({ raw: JSON.stringify(n) })) : [];
  const db = { select: () => ({ from: (t: any) => { const run = async () => { if (t === s.notesTable && h.notesFail) throw new Error("no notes"); return rowsOf(t); }; const q: any = { where: () => q, limit: () => q, then: (a: any, b: any) => run().then(a, b) }; return q; } }) };
  return { ...(await orig<any>()), getDb: async () => db };
});
vi.mock("./routers/appData", () => ({ readEntityArray: async () => h.tasks }));
vi.mock("./_core/prefsScan", () => ({ prefsRows: async () => [{ userId: 7, prefs: JSON.stringify({ weeklyReview: { enabled: true }, coach: { tz: "America/New_York" } }) }], fullRow: async (_d: any, r: any) => ({ ...r, programs: "[]" }) }));
vi.mock("./_core/recipient", () => ({ allowedRecipient: async (u: any) => u.email }));
vi.mock("./_core/sendLedger", () => ({ claimSend: async () => true, settleClaims() {}, releaseSend: async () => {} }));
vi.mock("./_core/memberContext", () => ({ setMember() {} }));
vi.mock("./_core/financeEmail", () => ({ buildMoneySectionHtml: async () => ({ html: "" }) }));
vi.mock("./_core/labels", async (orig) => { const m = await orig<any>(); return { ...m, labelsFor: async () => m.CF_LABELS }; });
vi.mock("./_core/sendEmail", () => ({ sendEmail: async (m: any) => { h.sent.push(m); return true; } }));
vi.mock("./_core/workspaceAI", () => ({ callWorkspaceAI: async (a: any) => { h.ai.push(a); return '{"reflection":"ok","picks":[]}'; } }));

describe("the weekly review email", () => {
  beforeEach(() => { h.sent = []; h.ai = []; h.notes = []; h.tasks = []; h.notesFail = false; });
  const go = async () => (await import("./_core/weeklyReviewEmail")).processWeeklyReview({ userId: 7, force: true });
  const now = () => new Date().toISOString();
  it("carries the decision, its reason, and gives both to the AI", async () => {
    h.notes = [note(1, { title: "Which host", createdAt: now(), decision: { choice: "Stay on Railway", rationale: "Moving costs a month" } })];
    expect(await go()).toMatchObject({ sent: 1, errors: 0 }); // a week with only a decision is not an empty week
    expect(h.sent[0].html).toMatch(/Decided this week[\s\S]*Which host[\s\S]*Stay on Railway[\s\S]*Moving costs a month/);
    expect(h.sent[0].text).toContain("1 decided");
    expect(JSON.parse(h.ai[0].userContent).decisions).toEqual([{ t: "Which host", decided: "Stay on Railway", why: "Moving costs a month" }]);
  });
  it("looks as before without decisions, and an empty week is still skipped", async () => {
    expect(await go()).toMatchObject({ sent: 0, skipped: 1 });
    h.tasks = [{ id: 1, title: "Open one", status: "In Progress" }];
    expect(await go()).toMatchObject({ sent: 1 });
    expect(h.sent[0].html).not.toMatch(/Decided this week|turn out/); expect(h.sent[0].text).not.toContain("decided");
  });
  it("still goes out when the notes can't be read", async () => {
    h.notesFail = true; h.tasks = [{ id: 1, title: "Open one", status: "In Progress" }];
    expect(await go()).toMatchObject({ sent: 1, errors: 0 });
  });
});
