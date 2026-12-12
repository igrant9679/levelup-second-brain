/**
 * Build -237: two-way Outlook calendar. The SHIPPED client code (app-part2's
 * pull + push queue, app-5-life's calendar helpers) runs in a vm with a fake
 * server; the Graph mapping helpers are checked directly.
 */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import vm from "vm";
import { graphWritable, ruleToGraph, graphEventBody, graphEventOut } from "./_core/outlookCalendar";

const JS = path.join(__dirname, "../client/public/js");
const read = (f: string, enc: BufferEncoding = "utf8") => fs.readFileSync(path.join(JS, f), enc).replace(/\r\n/g, "\n");
const CORE = read("app-1-core.js", "latin1"), LIFE = read("app-5-life.js"), P2 = read("app-part2.js");
function grab(src: string, name: string): string {
  let i = src.indexOf(`function ${name}(`);
  if (i < 0) throw new Error("missing " + name);
  if (src.slice(i - 6, i) === "async ") i -= 6;
  const rest = src.slice(i + 1);
  const m = rest.match(/\n(?=(?:async )?function |const |let |var |\/\/|\/\*|try\{|document\.|setInterval)/);
  return src.slice(i, m ? i + 1 + (m.index as number) : src.length);
}
const line = (src: string, p: string) => { const i = src.indexOf(p); if (i < 0) throw new Error("missing " + p); return src.slice(i, src.indexOf("\n", i)); };
const CLIENT = [
  grab(CORE, "_pd"), grab(CORE, "_ymd"),
  line(LIFE, "const _CAL_FREQS="), line(LIFE, "const _calLastMemo="), line(LIFE, "const _CAL_DOW="), line(LIFE, "const _CAL_EV_FIELDS="), line(LIFE, "const _calIsAllDay="), line(LIFE, "const _CAL_SRC_COLORS="),
  ...["_calDn", "_calYmdOf", "_calRule", "_calRuleHits", "_calRuleLast", "_calNaturalOn", "_calOccurrence", "_calSeriesOn", "_calLocalOn",
    "_calLocalEventsOn", "_calLocalBetween", "_calResolve", "_calApplyEdit", "_calEvMins", "_calMoveEvent", "_calAfterMove", "_calCanMove",
    "_calIsExt", "_calAcct", "_calKey", "_calProv", "_calSrcPrefs", "_calSources", "_calAssignColors", "_calShownRows"].map((n) => grab(LIFE, n)),
  grab(P2, "_luHash"), line(P2, "let _calPushBusy="), line(P2, "let _calAcctsCache="), line(P2, "let _calAcctErr="), line(P2, "let _calSyncTail="), line(P2, "const _calSyncWaiting="), line(P2, "let _calQSeq="), grab(P2, "_calQOp"),
  ...["_calExtId", "_calPushQ", "_calSetPushQ", "_calQueuePush", "_calRekey", "_calOutlookPayload",
    "_calPushPending", "_calAccounts", "_calAutoSync", "_calForgetAccount", "syncOAuthCalendar", "_calSyncOne"].map((n) => grab(P2, n)),
].join("\n");

type Call = { path: string; input: any };
function device(graph: any[] | Record<string, any>, opts: { readOnly?: boolean; onWrite?: (input: any, ctx: any) => Promise<void> | void } = {}) {
  const store: Record<string, string> = {};
  const calls: Call[] = [];
  const toasts: any[] = [];
  const ctx: any = {
    console, Intl, setTimeout: (f: any) => { ctx._later.push(f); return 0; }, _later: [] as any[],
    localStorage: { getItem: (k: string) => (k in store ? store[k] : null), setItem: (k: string, v: string) => { store[k] = String(v); }, removeItem: (k: string) => { delete store[k]; } },
    D: { prefs: {}, notes: [] as any[] }, curScreen: "home", window: {} as any,
    save: () => {}, toast: (t: any) => toasts.push(t), renderCal: () => {}, _calPersist: () => {},
    async _trpc(p: string, input: any) {
      calls.push({ path: p, input: JSON.parse(JSON.stringify(input ?? null)) });
      if (p === "oauthSync.syncCalendar" && !Array.isArray(graph) && typeof graph[input.provider] === "string") throw new Error(graph[input.provider]);
      if (p === "oauthSync.syncCalendar") return { events: Array.isArray(graph) ? graph : graph[input.provider], window: { from: input.fromISO, to: input.toISO } };
      if (p === "oauthSync.accounts") return { accounts: Object.keys(Array.isArray(graph) ? { microsoft: 1 } : graph).map((slot) => ({ slot, email: slot + "@x.test", can: { calendar: true } })) };
      if (p === "oauthSync.calendarWrite") {
        if (opts.onWrite) await opts.onWrite(input, ctx);
        if (opts.readOnly && input.op !== "create") return { ok: false, readOnly: true, error: "has attendees" };
        if (input.op === "create") return { ok: true, id: "NEW-" + input.event.title, webLink: "https://outlook.office.com/x" };
        return { ok: true, id: input.extId };
      }
      throw new Error("unexpected " + p);
    },
  };
  vm.createContext(ctx);
  vm.runInContext(CLIENT + "\nvar _calEvents=[];", ctx);
  return { ctx, calls, toasts, store, run: (code: string) => vm.runInContext(code, ctx) };
}
const iso = (ymd: string, hm: string) => new Date(`${ymd}T${hm}:00`).toISOString();
const D1 = (() => { const d = new Date(); d.setDate(d.getDate() + 2); const p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; })();
const GRAPH = [
  { id: "AAA-dentist", title: "Dentist", start: iso(D1, "09:00"), end: iso(D1, "10:00"), location: "", notes: "", isAllDay: 0, editable: true },
  { id: "BBB-board", title: "Board meeting", start: iso(D1, "14:00"), end: iso(D1, "15:30"), location: "Room 1", notes: "", isAllDay: 0, editable: false, attendees: ["Pat"] },
];

describe("Graph mapping", () => {
  it("only organiser events with no attendees are writable", () => {
    expect(graphWritable({ isOrganizer: true, attendees: [] })).toBe(true);
    expect(graphWritable({ isOrganizer: true, attendees: [{ emailAddress: { address: "pat@x.com" } }] })).toBe(false);
    expect(graphWritable({ isOrganizer: false, attendees: [] })).toBe(false);
    expect(graphEventOut({ id: "1", start: { dateTime: "2026-10-28T13:00:00.0000000", timeZone: "UTC" }, end: { dateTime: "2026-10-28T14:00:00.0000000", timeZone: "UTC" }, isOrganizer: true }).start).toBe("2026-10-28T13:00:00.000Z");
  });
  it("maps repeat rules to Graph recurrence and never sends attendees", () => {
    expect(ruleToGraph({ freq: "weekly", interval: 2, byDay: [1, 3], count: 6, startDate: "2026-10-26" }, "America/New_York"))
      .toEqual({ pattern: { interval: 2, firstDayOfWeek: "sunday", type: "weekly", daysOfWeek: ["monday", "wednesday"] }, range: { startDate: "2026-10-26", recurrenceTimeZone: "America/New_York", type: "numbered", numberOfOccurrences: 6 } });
    expect(ruleToGraph({ freq: "monthly", startDate: "2026-01-31", until: "2026-12-31" }, "UTC").pattern).toMatchObject({ type: "absoluteMonthly", dayOfMonth: 31 });
    const b = graphEventBody({ title: "Focus", start: "2026-10-28T09:00:00", end: "2026-10-28T10:00:00" }, "America/New_York", true);
    expect(b).not.toHaveProperty("attendees");
    expect(b.start).toEqual({ dateTime: "2026-10-28T09:00:00", timeZone: "America/New_York" });
  });
});

describe("pull", () => {
  it("adds Outlook events on shared ids, merges duplicates, keeps note links", async () => {
    const d = device(GRAPH);
    // two older copies of the same event (random ids from two devices) + a note linked to one
    d.run(`_calEvents.push({id:0.123,source:'microsoft',extId:'AAA-dentist',title:'Dentist',dateStr:'${D1}',hour:9},{id:0.456,source:'microsoft',extId:'AAA-dentist',title:'Dentist',dateStr:'${D1}',hour:9});D.notes.push({id:1,meetings:[{id:0.123,title:'Dentist'}]});`);
    await d.ctx.syncOAuthCalendar("microsoft", { silent: true });
    const rows = JSON.parse(JSON.stringify(d.ctx._calEvents));
    expect(rows.length).toBe(2);
    const dent = rows.find((r: any) => r.extId === "AAA-dentist");
    expect(dent.id).toBe(d.ctx._calExtId("microsoft", "AAA-dentist"));
    expect(dent.editable).toBe(true);
    expect(rows.find((r: any) => r.extId === "BBB-board").editable).toBe(false);
    expect(d.ctx.D.notes[0].meetings[0].id).toBe(dent.id);
    // the window asked for: 7 days back → ~120 ahead
    const inp = d.calls.find((c) => c.path === "oauthSync.syncCalendar")!.input;
    expect((new Date(inp.toISO).getTime() - new Date(inp.fromISO).getTime()) / 86400000).toBeGreaterThan(120);
  });
  it("drops an event Outlook no longer returns, but never one still going out", async () => {
    const d = device([GRAPH[1]]);
    d.run(`_calEvents.push({id:_calExtId('microsoft','AAA-dentist'),source:'microsoft',extId:'AAA-dentist',title:'Dentist',dateStr:'${D1}',hour:9,editable:true},{id:_calExtId('microsoft','CCC'),source:'microsoft',extId:'CCC',title:'Moved here',dateStr:'${D1}',hour:11,editable:true});_calSetPushQ({[_calExtId('microsoft','CCC')]:'update'});`);
    d.run("_calPushBusy=true"); // keep the queue from flushing during the pull
    await d.ctx.syncOAuthCalendar("microsoft", { silent: true });
    const titles = d.ctx._calEvents.map((r: any) => r.title).sort();
    expect(titles).toEqual(["Board meeting", "Moved here"]);
  });
});

describe("push", () => {
  it("a moved event goes back to Outlook with local wall-clock times", async () => {
    const d = device(GRAPH);
    await d.ctx.syncOAuthCalendar("microsoft", { silent: true });
    const id = d.ctx._calExtId("microsoft", "AAA-dentist");
    d.ctx._calMoveEvent(id, D1, 13 * 60 + 30, 14 * 60 + 30);
    d.ctx._calAfterMove(id);
    await d.ctx._calPushPending();
    const w = d.calls.filter((c) => c.path === "oauthSync.calendarWrite");
    expect(w.length).toBe(1);
    expect(w[0].input).toMatchObject({ op: "update", extId: "AAA-dentist", event: { start: `${D1}T13:30:00`, end: `${D1}T14:30:00`, isAllDay: false } });
    expect(d.ctx._calPushQ()).toEqual({});
  });
  it("a meeting with attendees cannot be moved here", async () => {
    const d = device(GRAPH);
    await d.ctx.syncOAuthCalendar("microsoft", { silent: true });
    const row = d.ctx._calEvents.find((r: any) => r.extId === "BBB-board");
    expect(d.ctx._calCanMove(row)).toBe(false);
    d.ctx._calAfterMove(row.id);
    expect(d.ctx._calPushQ()).toEqual({});
  });
  it("if Outlook refuses (attendees added there), the row turns read-only and the queue clears", async () => {
    const d = device(GRAPH, { readOnly: true });
    await d.ctx.syncOAuthCalendar("microsoft", { silent: true });
    const row = d.ctx._calEvents.find((r: any) => r.extId === "AAA-dentist");
    d.ctx._calQueuePush(row, "update");
    await d.ctx._calPushPending();
    expect(row.editable).toBe(false);
    expect(d.ctx._calPushQ()).toEqual({});
    expect(d.toasts.some((t) => t && t.title === "Calendar not updated")).toBe(true);
  });
  it("edits made while a send is out are not lost (-257)", async () => {
    let first = true;
    const d: any = device(GRAPH, {
      // while the first update is on its way, move this event again and the other one too
      onWrite: (input: any, ctx: any) => {
        if (!first) return; first = false;
        const a = ctx._calEvents.find((r: any) => r.extId === "AAA-dentist"), b = ctx._calEvents.find((r: any) => r.extId === "BBB-board");
        a.start = "11:00"; a.end = "12:00"; a.hour = 11; a.endHour = 12;
        ctx._calQueuePush(a, "update");
        b.editable = true; b.start = "16:00"; b.end = "17:00"; b.hour = 16; b.endHour = 17;
        ctx._calQueuePush(b, "update");
      },
    });
    await d.ctx.syncOAuthCalendar("microsoft", { silent: true });
    const a = d.ctx._calEvents.find((r: any) => r.extId === "AAA-dentist");
    a.start = "10:00"; a.end = "11:00"; a.hour = 10; a.endHour = 11;
    d.ctx._calQueuePush(a, "update");
    d.ctx._later.length = 0;
    await d.ctx._calPushPending();
    // the pass re-runs itself for what arrived while it was out
    while (d.ctx._later.length) await d.ctx._later.shift()();
    await new Promise((r) => setImmediate(r));
    const writes = d.calls.filter((c: any) => c.path === "oauthSync.calendarWrite").map((c: any) => c.input.extId + "@" + c.input.event.start.slice(11, 16));
    expect(writes).toContain("AAA-dentist@10:00");
    expect(writes).toContain("AAA-dentist@11:00"); // the second move of the same event went out
    expect(writes).toContain("BBB-board@16:00");   // the other event's move went out
    expect(d.ctx._calPushQ()).toEqual({});
  });
  it("delete hides at once and removes after Outlook confirms", async () => {
    const d = device(GRAPH);
    await d.ctx.syncOAuthCalendar("microsoft", { silent: true });
    const row = d.ctx._calEvents.find((r: any) => r.extId === "AAA-dentist");
    d.run("_calPushBusy=true");
    d.ctx._calQueuePush(row, "delete");
    expect(d.ctx._calLocalEventsOn(d.ctx._pd(D1)).map((e: any) => e.title)).toEqual(["Board meeting"]);
    d.run("_calPushBusy=false");
    await d.ctx._calPushPending();
    expect(d.ctx._calEvents.some((r: any) => r.extId === "AAA-dentist")).toBe(false);
  });
  it("a new repeating event is created in Outlook as a series, then Outlook's occurrences replace it", async () => {
    const graph: any[] = [];
    const d = device(graph);
    d.run(`_calEvents.push({id:777,title:'Gym',dateStr:'${D1}',start:'07:00',end:'08:00',hour:7,endHour:8,rrule:{freq:'weekly',interval:1,byDay:[new Date(_calDn('${D1}')*86400000).getUTCDay()]},source:'microsoft',editable:true});`);
    d.ctx._calQueuePush(d.ctx._calEvents[0], "create");
    await d.ctx._calPushPending();
    const w = d.calls.find((c) => c.path === "oauthSync.calendarWrite")!.input;
    expect(w.op).toBe("create");
    expect(w.event.recurrence).toMatchObject({ freq: "weekly", interval: 1, startDate: D1 });
    expect(d.ctx._calEvents[0].extId).toBe("NEW-Gym");
    // Outlook now returns the occurrences of that series
    graph.push({ id: "occ1", seriesMasterId: "NEW-Gym", title: "Gym", start: iso(D1, "07:00"), end: iso(D1, "08:00"), isAllDay: 0, editable: true });
    await d.ctx.syncOAuthCalendar("microsoft", { silent: true });
    const rows = JSON.parse(JSON.stringify(d.ctx._calEvents));
    expect(rows.length).toBe(1);
    expect(rows[0].extId).toBe("occ1");
  });
});

// ── Several accounts (build -325) ──
const D2 = (() => { const [y, m, d] = D1.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + 2)).toISOString().slice(0, 10); })();
const D5 = (() => { const [y, m, d] = D1.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + 5)).toISOString().slice(0, 10); })();
const plain = (v: any) => JSON.parse(JSON.stringify(v));
const acct = (key: string, o: any) => ({ location: "", notes: "", isAllDay: 0, editable: true, calKey: key, calName: key + "-name", ...o });
const three = () => ({
  microsoft: [acct("microsoft", { id: "m1", title: "Stand-up", start: iso(D1, "09:00"), end: iso(D1, "09:30"), editable: false })],
  microsoft2: [acct("microsoft2", { id: "s1", title: "Stand-up", start: iso(D1, "09:00"), end: iso(D1, "09:30") }), acct("microsoft2", { id: "s2", title: "Payroll", start: iso(D1, "11:00"), end: iso(D1, "12:00") })],
  google: [
    acct("google", { id: "me|g1", title: "Dentist", start: iso(D1, "15:00"), end: iso(D1, "16:00") }),
    acct("google|fam", { id: "fam|g2", title: "Trip", start: D1, end: D5, isAllDay: 1, calName: "Family", calColor: "#ff8800" }),
    acct("google", { id: "me|g3", title: "Night shift", start: iso(D1, "22:00"), end: iso(D2, "02:00") }),
  ],
});
describe("several accounts", () => {
  const all = async (d: any) => { for (const s of ["microsoft", "microsoft2", "google"]) await d.ctx.syncOAuthCalendar(s, { silent: true }); };
  const on = (d: any, ymd: string) => plain(d.ctx._calLocalEventsOn(d.ctx._pd(ymd)));

  it("one page: each calendar in its own color, a meeting in two accounts shown once", async () => {
    const d = device(three()); await all(d);
    expect(d.ctx._calEvents.length).toBe(6);
    const day = on(d, D1);
    expect(day.map((e: any) => e.title).sort()).toEqual(["Dentist", "Night shift", "Payroll", "Stand-up", "Trip"]);
    const su = day.find((e: any) => e.title === "Stand-up");
    expect(su).toMatchObject({ acct: "microsoft2", editable: true, _also: ["microsoft-name"] }); // the copy that can be changed
    const colors = plain(d.ctx.D.prefs.calSources.colors);
    expect(Object.keys(colors).sort()).toEqual(["google", "google|fam", "microsoft", "microsoft2"]);
    expect(new Set(Object.values(colors)).size).toBe(4);
    expect(colors["google|fam"]).toBe("#ff8800"); // Google's own color for an extra calendar
    expect(day.find((e: any) => e.title === "Trip").color).toBe("#ff8800");
  });
  it("hiding a calendar hides only that one, and its copy of a shared meeting gives way", async () => {
    const d = device(three()); await all(d);
    d.ctx.D.prefs.calSources.hidden = ["microsoft2"];
    const day = on(d, D1);
    expect(day.map((e: any) => e.title).sort()).toEqual(["Dentist", "Night shift", "Stand-up", "Trip"]);
    expect(day.find((e: any) => e.title === "Stand-up").acct).toBe("microsoft");
  });
  it("syncing one account never removes another's events", async () => {
    const g: any = three(), d = device(g); await all(d);
    g.microsoft2 = [];
    await d.ctx.syncOAuthCalendar("microsoft2", { silent: true });
    expect(plain(d.ctx._calEvents).map((e: any) => e.extId).sort()).toEqual(["fam|g2", "m1", "me|g1", "me|g3"]);
  });
  it("changes go back to the account they came from, with the real length kept", async () => {
    const d = device(three()); await all(d);
    const id = (x: string) => d.ctx._calEvents.find((e: any) => e.extId === x).id;
    for (const x of ["s2", "me|g3"]) { d.ctx._calMoveEvent(id(x), D2, 20 * 60, 21 * 60); d.ctx._calQueuePush(d.ctx._calResolve(id(x)).row, "update"); }
    const trip = d.ctx._calEvents.find((e: any) => e.extId === "fam|g2"); trip.dateStr = D2; d.ctx._calQueuePush(trip, "update");
    await d.ctx._calPushPending();
    const w = Object.fromEntries(d.calls.filter((c) => c.path === "oauthSync.calendarWrite").map((c) => [c.input.extId, c.input]));
    expect(w["s2"]).toMatchObject({ provider: "microsoft2", event: { start: D2 + "T20:00:00", end: D2 + "T21:00:00" } });
    expect(w["me|g3"].provider).toBe("google");
    expect(new Date(w["me|g3"].event.end).getTime() - new Date(w["me|g3"].event.start).getTime()).toBe(new Date(iso(D2, "02:00")).getTime() - new Date(iso(D1, "22:00")).getTime());
    expect(w["fam|g2"].event).toMatchObject({ isAllDay: true, start: D2 + "T00:00:00", end: d.ctx._calYmdOf(d.ctx._calDn(D2) + 5) + "T00:00:00" });
  });
  it("a trip shows on each of its days; only the first can be dragged", async () => {
    const d = device(three()); await all(d);
    const mid = on(d, D2).find((e: any) => e.title === "Trip");
    expect(d.ctx._calCanMove(mid)).toBe(false);
    expect(d.ctx._calCanMove(on(d, D1).find((e: any) => e.title === "Trip"))).toBe(true);
    expect(on(d, D5).some((e: any) => e.title === "Trip")).toBe(false); // the end date is not a day of it
  });
  it("an account that needs a new sign-in says so and does not stop the others", async () => {
    const g: any = three(); g.microsoft2 = "microsoft2@x.test needs you to sign in again: Settings → Accounts → Reconnect.";
    const d = device(g);
    d.store.lu_session = "1";
    await d.ctx._calAutoSync();
    expect(d.run("JSON.stringify(Object.keys(_calAcctErr))")).toBe('["microsoft2"]');
    expect(plain(d.ctx._calEvents).some((e: any) => e.extId === "me|g1")).toBe(true);
    g.microsoft2 = three().microsoft2;
    await d.ctx._calAutoSync(true);
    expect(d.run("JSON.stringify(_calAcctErr)")).toBe("{}");
  });
  it("disconnecting takes away that account's events, colors and waiting changes only", async () => {
    const d = device(three()); await all(d);
    d.run("_calPushBusy=true");
    d.ctx._calQueuePush(d.ctx._calEvents.find((e: any) => e.extId === "me|g1"), "update");
    d.ctx._calForgetAccount("google");
    expect(plain(d.ctx._calEvents).map((e: any) => e.acct).sort()).toEqual(["microsoft", "microsoft2", "microsoft2"]);
    expect(d.ctx._calPushQ()).toEqual({});
    expect(Object.keys(d.ctx.D.prefs.calSources.colors).sort()).toEqual(["microsoft", "microsoft2"]);
  });
  it("a new event goes to the chosen account; rows from before -325 still belong to the first one", async () => {
    const d = device(three());
    d.run(`_calEvents.push({id:9,title:'Plan',dateStr:'${D1}',start:'10:00',end:'10:30',hour:10,source:'google',acct:'google',calKey:'google',editable:true},{id:'ms:old',source:'microsoft',extId:'m1',title:'Stand-up',dateStr:'${D1}',hour:9});`);
    d.ctx._calQueuePush(d.ctx._calEvents[0], "create");
    await d.ctx._calPushPending();
    expect(d.calls.find((c) => c.path === "oauthSync.calendarWrite")!.input).toMatchObject({ provider: "google", op: "create" });
    expect(d.ctx._calEvents[0].id).toMatch(/^google:/);
    await d.ctx.syncOAuthCalendar("microsoft", { silent: true });
    expect(plain(d.ctx._calEvents).filter((e: any) => e.extId === "m1").length).toBe(1);
  });
});
