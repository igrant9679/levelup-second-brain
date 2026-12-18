/**
 * -339: sharing a project shares what is in it — its tasks (with their subtasks) and the
 * notes linked to it. Sharing a portfolio (program) shares its projects, and so theirs.
 *
 * Cast: user 1 = workspace OWNER; user 2 = Ann, a member who owns everything below;
 * user 3 = Bea, named on Ann's project P1; user 4 = Quinn, named on Ann's portfolio G1
 * (which holds project P2). Project P3 is shared with nobody.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { tasksTable, notesTable, userAppData, users, pmRecords, pmPeople } from "../drizzle/schema";

// ── in-memory DB that understands eq / ne / and ─────────────────────────────
type Row = Record<string, any>;
const store = new Map<any, Row[]>();
function rows(t: any) { if (!store.has(t)) store.set(t, []); return store.get(t)!; }
type Cmp = { col: string; op: "eq" | "ne"; value: any };
/** Flatten a drizzle eq()/ne()/and() SQL tree into column comparisons. */
function comparisons(cond: any): Cmp[] {
  const out: Cmp[] = [];
  let col: string | null = null, op: "eq" | "ne" = "eq";
  const walk = (n: any) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n.name && n.table && n.columnType) { col = n.name; op = "eq"; return; }
    if (Array.isArray(n.value) && n.value.every((x: any) => typeof x === "string")) {
      const s = n.value.join("");
      if (s.includes("<>")) op = "ne"; else if (s.includes("=")) op = "eq";
      return;
    }
    if ("value" in n && "encoder" in n) { if (col) { out.push({ col, op, value: n.value }); col = null; } return; }
    if (n.queryChunks) walk(n.queryChunks);
  };
  walk(cond);
  return out;
}
const matches = (r: Row, cs: Cmp[]) => cs.every((c) => c.op === "eq" ? String(r[c.col]) === String(c.value) : (r[c.col] != null && String(r[c.col]) !== String(c.value)));
function selectQ(cols: any) {
  let t: any, cond: any = null, lim = Infinity;
  const q: any = {
    from(x: any) { t = x; return q; },
    where(c: any) { cond = c; return q; },
    orderBy() { return q; },
    limit(n: number) { lim = n; return q; },
    then(res: any, rej: any) {
      const cs = cond ? comparisons(cond) : [];
      let out = rows(t).filter((r) => matches(r, cs)).sort((a, b) => a.id - b.id).slice(0, lim);
      if (cols) out = out.map((r) => { const o: Row = {}; for (const [k, c] of Object.entries<any>(cols)) o[k] = r[c.name]; return o; });
      return Promise.resolve(out).then(res, rej);
    },
  };
  return q;
}
const fakeDb: any = {
  select: (cols?: any) => selectQ(cols),
  update: (t: any) => ({ set: (s: any) => ({ where: (c: any) => Promise.resolve().then(() => { const cs = comparisons(c); rows(t).filter((r) => matches(r, cs)).forEach((r) => Object.assign(r, s)); return [{ affectedRows: 1 }]; }) }) }),
  insert: (t: any) => ({
    values: (v: any) => {
      const list = Array.isArray(v) ? v : [v];
      const add = () => { for (const r of list) rows(t).push({ id: rows(t).length + 100, ...r }); };
      // userAppData upsert: never adds a row here (the test seeds them)
      return { then: (a: any, b: any) => Promise.resolve().then(add).then(a, b), onDuplicateKeyUpdate: () => Promise.resolve() };
    },
  }),
  delete: () => ({ where: () => Promise.resolve() }),
  transaction: async (fn: any) => fn(fakeDb),
};

const ACCOUNTS: Row[] = [
  { id: 1, openId: "owner-oid", role: "admin", name: "Owner", email: "owner@team.test" },
  { id: 2, openId: "email:ann@team.test", role: "user", name: "Ann", email: "ann@team.test" },
  { id: 3, openId: "email:quinn@team.test", role: "user", name: "Pat Lee", email: "quinn@team.test" },
  { id: 4, openId: "email:q4@team.test", role: "user", name: "Quinn", email: "q4@team.test" },
];
vi.mock("./db", () => ({
  getDb: vi.fn(async () => fakeDb),
  getUserById: vi.fn(async (id: number) => ACCOUNTS.find((u) => u.id === id) ?? null),
  adminListAllUsers: vi.fn(async () => ACCOUNTS.map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, hasSmtp: false, lastSignedIn: null }))),
  getUserByEmail: vi.fn(async (e: string) => ACCOUNTS.find((u) => u.email === e) ?? undefined),
  updateUserName: vi.fn(async () => {}),
  updateUserEmail: vi.fn(async () => {}),
}));
// updateEmail re-issues the session cookie; no JWT secret in tests.
vi.mock("./_core/sdk", () => ({ sdk: { createSessionToken: vi.fn(async () => "tok"), authenticateRequest: vi.fn() } }));
vi.mock("./routers/appData", async (orig) => ({ ...(await orig<any>()), isOwnerCtxUser: vi.fn(async (u: any) => u?.id === 1) }));
// -345: the send ledger and the rate limiter keep their state in memory here.
const claimed = new Set<string>();
vi.mock("./_core/sendLedger", async (orig) => ({
  ...(await orig<any>()),
  claimSend: vi.fn(async (_db: any, uid: number, kind: string, period: string) => { const k = uid + "|" + kind + "|" + period; if (claimed.has(k)) return false; claimed.add(k); return true; }),
  releaseSend: vi.fn(async (_db: any, uid: number, kind: string, period: string) => { claimed.delete(uid + "|" + kind + "|" + period); }),
}));
vi.mock("./_core/rateLimit", async (orig) => ({ ...(await orig<any>()), rlHit: vi.fn(async () => true) }));


import { appDataRouter, _invalidateUserIdMap, _rowsViaSharedProjects } from "./routers/appData";
import { pmRouter } from "./routers/pm";
import { _shareNotice, diffShareLists, newShare, shareEmail } from "./_core/shareNotice";

const as = (router: any, user: any) => router.createCaller({ user, req: { headers: {} }, res: { cookie: vi.fn(), clearCookie: vi.fn() } } as any);
const OWNER = ACCOUNTS[0], BEA = ACCOUNTS[2], QUINN = ACCOUNTS[3];

const PROJECTS = [
  { id: "P1", name: "Launch", assignees: [3], assigneeNames: ["Bea"], primaryAssigneeId: 3 },
  { id: "P2", name: "Rollout" },
  { id: "P3", name: "Private" },
];
const PROGRAMS = [{ id: "G1", name: "Portfolio", projectIds: ["P2"], assignees: [4], assigneeNames: ["Quinn"] }];
function seed(projects: any[] = PROJECTS, programs: any[] = PROGRAMS) {
  store.clear();
  rows(users).push(...ACCOUNTS.map((u) => ({ ...u })));
  let tid = 0, nid = 0;
  const t = (id: string, json: any, parentTaskId: string | null = null) => ({ id: ++tid, userId: 2, taskId: id, title: id, assignedTo: null, assigneeId: null, parentTaskId, projectId: json.projectId ?? null, raw: JSON.stringify({ id, title: id, status: "Not Started", ...json }) });
  rows(tasksTable).push(
    t("tA", { projectId: "P1" }),
    t("tA-sub", {}, "tA"),
    t("tA-sub-sub", {}, "tA-sub"),
    t("tB", { linkedProjectIds: ["P1"] }),
    t("tC", { projectId: "P2" }),
    t("tD", { projectId: "P3" }),
    t("tE", {}),
  );
  const n = (id: string, json: any) => ({ id: ++nid, userId: 2, noteId: id, title: id, assigneeId: null, raw: JSON.stringify({ id, title: id, body: "x", ...json }) });
  rows(notesTable).push(
    n("nA", { linkedProjectIds: ["P1"] }),
    n("nA-edit", { linkedProjectIds: ["P1"], shareMode: "edit" }),
    n("nC", { linkedProjectIds: ["P2"] }),
    n("nD", { linkedProjectIds: ["P3"] }),
  );
  rows(userAppData).push(
    { id: 1, userId: 2, projects: JSON.stringify(projects), programs: JSON.stringify(programs), prefs: "{}" },
    { id: 2, userId: 3, projects: "[]", programs: "[]", prefs: "{}" },
    { id: 3, userId: 4, projects: "[]", programs: "[]", prefs: "{}" },
  );
}
beforeEach(() => { seed(); _invalidateUserIdMap(); });
const ids = (list: any[]) => list.map((x) => String(x.id)).sort();

describe("-339: a shared project brings its tasks and notes", () => {
  it("Bea gets every task of P1, its subtasks at any depth, and tasks linked to it — nothing else", async () => {
    const r: any = await as(appDataRouter, BEA).sharedTasksForMe();
    expect(r.ok).toBe(true);
    expect(ids(r.tasks)).toEqual(["tA", "tA-sub", "tA-sub-sub", "tB"]);
    expect(r.tasks.every((t: any) => t._viaProject === "P1" && t._sharedFromUserId === 2)).toBe(true);
  });
  it("and the notes linked to P1, view-only unless the note allows editing", async () => {
    const r: any = await as(appDataRouter, BEA).sharedNotesForMe();
    expect(ids(r.notes)).toEqual(["nA", "nA-edit"]);
    const byId = Object.fromEntries(r.notes.map((x: any) => [x.id, x]));
    expect(byId["nA"]._canEditBody).toBe(false);
    expect(byId["nA-edit"]._canEditBody).toBe(true);
    expect(byId["nA"]._viaProject).toBe("P1");
  });
  it("she can edit those tasks, but not a task of a project she isn't on", async () => {
    const me = as(appDataRouter, BEA);
    expect(await me.updateSharedTask({ ownerUserId: 2, taskId: "tA", patch: { status: "In Progress" } })).toMatchObject({ ok: true });
    expect(await me.updateSharedTask({ ownerUserId: 2, taskId: "tA-sub-sub", patch: { title: "Renamed" } })).toMatchObject({ ok: true });
    expect(await me.updateSharedTaskStatus({ ownerUserId: 2, taskId: "tB", status: "Done" })).toMatchObject({ ok: true });
    for (const taskId of ["tC", "tD", "tE"]) {
      expect(await me.updateSharedTask({ ownerUserId: 2, taskId, patch: { title: "pwned" } })).toMatchObject({ ok: false, error: "not authorized" });
      expect(await me.updateSharedTaskStatus({ ownerUserId: 2, taskId, status: "Done" })).toMatchObject({ ok: false, error: "not authorized" });
    }
    expect(rows(tasksTable).some((r) => r.title === "pwned")).toBe(false);
  });
  it("a note: title yes, body only when the note allows it, and never one outside the project", async () => {
    const me = as(appDataRouter, BEA);
    expect(await me.updateSharedNote({ ownerUserId: 2, noteId: "nA", patch: { title: "Seen" } })).toMatchObject({ ok: true });
    expect(await me.updateSharedNote({ ownerUserId: 2, noteId: "nA", patch: { bodyHtml: "<p>x</p>" } })).toMatchObject({ ok: false });
    expect(await me.updateSharedNote({ ownerUserId: 2, noteId: "nA-edit", patch: { bodyHtml: "<p>ok</p>" } })).toMatchObject({ ok: true });
    expect(await me.updateSharedNote({ ownerUserId: 2, noteId: "nD", patch: { title: "pwned" } })).toMatchObject({ ok: false, error: "not authorized" });
  });
  it("taking Bea off the project takes the tasks and notes away", async () => {
    seed([{ ...PROJECTS[0], assignees: [], primaryAssigneeId: null }, PROJECTS[1], PROJECTS[2]]);
    const me = as(appDataRouter, BEA);
    expect(((await me.sharedTasksForMe()) as any).tasks).toEqual([]);
    expect(((await me.sharedNotesForMe()) as any).notes).toEqual([]);
    expect(await me.updateSharedTask({ ownerUserId: 2, taskId: "tA", patch: { title: "late" } })).toMatchObject({ ok: false, error: "not authorized" });
  });
  it("a name on the project is not enough (ids only, F12)", async () => {
    seed([{ id: "P1", name: "Launch", assignedTo: "Pat Lee", assignee: "pat lee" }, PROJECTS[1], PROJECTS[2]], [{ ...PROGRAMS[0], assignees: [], assignedTo: "Quinn" }]);
    expect(((await as(appDataRouter, BEA).sharedTasksForMe()) as any).tasks).toEqual([]);
    expect(((await as(appDataRouter, QUINN).sharedTasksForMe()) as any).tasks).toEqual([]);
  });
});

describe("-339: a shared portfolio brings its projects, and their tasks and notes", () => {
  it("Quinn gets P2 (marked as through the portfolio), its task and its note", async () => {
    const me = as(appDataRouter, QUINN);
    const p: any = await me.sharedProjectsForMe();
    expect(ids(p.projects)).toEqual(["P2"]);
    expect(p.projects[0]._viaPortfolio).toBe(true);
    expect(ids(((await me.sharedTasksForMe()) as any).tasks)).toEqual(["tC"]);
    expect(ids(((await me.sharedNotesForMe()) as any).notes)).toEqual(["nC"]);
  });
  it("and may edit P2 and its task, not P3's", async () => {
    const me = as(appDataRouter, QUINN);
    expect(await me.updateSharedProject({ ownerUserId: 2, projectId: "P2", patch: { status: "Active" } })).toMatchObject({ ok: true });
    expect(await me.updateSharedProject({ ownerUserId: 2, projectId: "P3", patch: { name: "pwned" } })).toMatchObject({ ok: false, error: "not authorized" });
    expect(await me.updateSharedTask({ ownerUserId: 2, taskId: "tC", patch: { status: "Done" } })).toMatchObject({ ok: true });
    expect(await me.updateSharedTask({ ownerUserId: 2, taskId: "tA", patch: { status: "Done" } })).toMatchObject({ ok: false, error: "not authorized" });
  });
});

describe("-339: nothing else changes", () => {
  it("the workspace owner still sees all of Ann's tasks, with no 'through a project' mark", async () => {
    const r: any = await as(appDataRouter, OWNER).sharedTasksForMe();
    expect(r.tasks.filter((t: any) => t._sharedFromUserId === 2).length).toBe(7);
    expect(r.tasks.some((t: any) => t._viaProject)).toBe(false);
  });
  it("the helper ignores the caller's own rows and unknown owners", () => {
    const shared = new Map([[2, new Set(["P1"])]]);
    const row = (userId: number, raw: any) => ({ userId, taskId: "x", parentTaskId: null, raw: JSON.stringify(raw) });
    expect(_rowsViaSharedProjects([row(5, { projectId: "P1" })], shared).size).toBe(0);
    expect(_rowsViaSharedProjects([row(2, { projectId: "P9" })], shared).size).toBe(0);
    expect(_rowsViaSharedProjects([row(2, "not json")], shared).size).toBe(0);
  });
});

describe("-340: a shared project brings its PM workspace records, read-only and summarized", () => {
  function seedPm() {
    let id = 0;
    const rec = (projectKey: string, kind: string, title: string, data: any, extra: any = {}) =>
      ({ id: ++id, userId: 2, projectKey, kind, refType: null, refId: null, title, status: extra.status ?? null, data: JSON.stringify(data), sortOrder: extra.sortOrder ?? 0, deletedAt: extra.deletedAt ?? null });
    rows(pmRecords).push(
      rec("p:P1", "risk", "Vendor slips", { no: 1, probability: 4, impact: 3, owner: "u:3", mitigation: "Second vendor", secret: "x@y.test" }, { status: "open" }),
      rec("p:P1", "raci", "Design", { cells: { "me": "A", "u:3": "R", "p:7": "C" } }),
      rec("p:P1", "stakeholder", "Client lead", { personKey: "p:7", influence: 5, role: "Sponsor" }),
      rec("p:P1", "budgetline", "Labour", { amount: 12000, category: "Labour" }),
      rec("p:P1", "delegation", "Collect quotes", { personKey: "p:7", expectedBy: "2026-12-20", updates: [{ from: "dana@client.test", text: "on it" }] }, { status: "waiting" }),
      rec("p:P1", "report", "Week 50", { rag: "green", summary: "On track", html: "<p>full report</p>" }),
      rec("p:P1", "risk", "Deleted one", { no: 2 }, { deletedAt: new Date() }),
      rec("p:P1", "pmsettings", "", { peopleSource: "both" }),
      rec("", "template", "My template", { name: "T" }),
      rec("p:P2", "milestone", "Go live", { date: "2027-01-15" }),
      rec("p:P3", "issue", "Private issue", { no: 1 }),
      rec("g:G1", "decision", "Pick region", { no: 1, decidedBy: "me", date: "2026-12-01" }),
    );
    rows(pmPeople).push({ id: 7, userId: 2, name: "Dana Client", email: "dana@client.test", phone: "555", archived: 0 });
  }
  const titles = (r: any) => r.groups.flatMap((g: any) => g.items.map((i: any) => i.title)).sort();

  it("Bea sees P1's records — numbered, people by name, nothing deleted, no settings or templates", async () => {
    seedPm();
    const r: any = await as(pmRouter, BEA).sharedProject({ ownerUserId: 2, projectId: "P1" });
    expect(r.ok).toBe(true);
    expect(r.groups.map((g: any) => g.kind)).toEqual(["delegation", "raci", "risk", "stakeholder", "budgetline", "report"]);
    expect(titles(r)).toEqual(["Client lead", "Collect quotes", "Design", "Labour", "Vendor slips", "Week 50"]);
    const risk = r.groups.find((g: any) => g.kind === "risk").items[0];
    expect(risk.no).toBe("R-1");
    expect(risk.status).toBe("open");
    expect(risk.fields).toContainEqual({ l: "Owner", v: "Pat Lee", t: "person" });
    expect(risk.fields).toContainEqual({ l: "Mitigation", v: "Second vendor", t: "text" });
    const raci = r.groups.find((g: any) => g.kind === "raci").items[0].fields;
    expect(raci).toEqual([{ l: "Responsible", v: "Pat Lee", t: "text" }, { l: "Accountable", v: "Ann", t: "text" }, { l: "Consulted", v: "Dana Client", t: "text" }]);
    expect(r.groups.find((g: any) => g.kind === "budgetline").items[0].fields).toContainEqual({ l: "Amount", v: 12000, t: "money" });
  });
  it("only the summary leaves the server: no addresses, phones, mail threads or report HTML", async () => {
    seedPm();
    const json = JSON.stringify(await as(pmRouter, BEA).sharedProject({ ownerUserId: 2, projectId: "P1" }));
    for (const bad of ["dana@client.test", "x@y.test", "555", "on it", "full report", "peopleSource"]) expect(json).not.toContain(bad);
  });
  it("Quinn gets P2's through the portfolio, and the portfolio's own records; not P1's", async () => {
    seedPm();
    const me = as(pmRouter, QUINN);
    expect(titles(await me.sharedProject({ ownerUserId: 2, projectId: "P2" }))).toEqual(["Go live"]);
    const g: any = await me.sharedProject({ ownerUserId: 2, programId: "G1" });
    expect(g.groups[0].items[0]).toMatchObject({ title: "Pick region", no: "D-1" });
    expect(g.groups[0].items[0].fields).toContainEqual({ l: "Decided by", v: "Ann", t: "person" });
    await expect(me.sharedProject({ ownerUserId: 2, projectId: "P1" })).rejects.toThrow(/isn't shared/);
  });
  it("a project or program not shared with you is refused; the workspace owner sees any", async () => {
    seedPm();
    await expect(as(pmRouter, BEA).sharedProject({ ownerUserId: 2, projectId: "P3" })).rejects.toThrow(/isn't shared/);
    await expect(as(pmRouter, BEA).sharedProject({ ownerUserId: 2, programId: "G1" })).rejects.toThrow(/isn't shared/);
    expect(titles(await as(pmRouter, OWNER).sharedProject({ ownerUserId: 2, projectId: "P3" }))).toEqual(["Private issue"]);
  });
  it("asking for your own project returns nothing (your PM screen has it)", async () => {
    seedPm();
    expect(await as(pmRouter, { ...ACCOUNTS[1] }).sharedProject({ ownerUserId: 2, projectId: "P1" })).toEqual({ ok: true, groups: [], people: [] });
  });
});

describe("-342: teammates can change the shared PM records (checked fields only)", () => {
  function seedPm2() {
    let id = 0;
    const rec = (projectKey: string, kind: string, title: string, data: any, extra: any = {}) =>
      ({ id: ++id, userId: 2, projectKey, kind, refType: null, refId: null, title, status: extra.status ?? null, data: JSON.stringify(data), sortOrder: 0, deletedAt: extra.deletedAt ?? null });
    rows(pmRecords).push(
      rec("p:P1", "risk", "Vendor slips", { no: 1, probability: 4, impact: 3, owner: "p:7", mitigation: "Second vendor", secret: "keep me", _rev: 2 }, { status: "open" }), // 1
      rec("p:P1", "delegation", "Collect quotes", { personKey: "p:7", _rev: 1 }, { status: "waiting" }), // 2
      rec("p:P2", "milestone", "Go live", { date: "2027-01-15", _rev: 1 }), // 3
      rec("p:P3", "issue", "Private issue", { no: 1, _rev: 1 }, { status: "open" }), // 4
      rec("p:P1", "risk", "Gone", { no: 2, _rev: 1 }, { status: "open", deletedAt: new Date() }), // 5
    );
    rows(pmPeople).push({ id: 7, userId: 2, name: "Dana Client", email: "dana@client.test", archived: 0 }, { id: 8, userId: 2, name: "Not on this project", archived: 0 });
  }
  const stored = (id: number) => { const r = rows(pmRecords).find((x) => x.id === id)!; return { ...r, data: JSON.parse(r.data) }; };
  const upd = (who: any, id: number, values: any, baseRev = 2) => as(pmRouter, who).sharedRecordUpdate({ ownerUserId: 2, id, baseRev, values });

  it("the summary says what may be changed, the current values and the people to pick from", async () => {
    seedPm2();
    const r: any = await as(pmRouter, BEA).sharedProject({ ownerUserId: 2, projectId: "P1" });
    const risk = r.groups.find((g: any) => g.kind === "risk");
    expect(risk.edit.map((f: any) => f.k)).toContain("mitigation");
    expect(risk.items[0]).toMatchObject({ rev: 2, vals: { title: "Vendor slips", status: "open", probability: 4, owner: "p:7", mitigation: "Second vendor" } });
    expect(r.groups.find((g: any) => g.kind === "delegation").edit).toBeUndefined();
    const keys = r.people.map((p: any) => p.key);
    expect(keys).toEqual(expect.arrayContaining(["p:7", "u:1", "u:2", "u:3", "u:4"]));
    expect(keys).not.toContain("p:8"); // the owner's other people stay private
    expect(JSON.stringify(r)).not.toContain("dana@client.test");
  });
  it("Bea changes a risk on P1: only what she sent changes, the version moves on, her edit is noted", async () => {
    seedPm2();
    expect(await upd(BEA, 1, { status: "monitoring", mitigation: "Third vendor lined up", probability: 5, owner: "u:2" })).toEqual({ ok: true });
    const s = stored(1);
    expect(s.status).toBe("monitoring");
    expect(s.title).toBe("Vendor slips");
    expect(s.data).toMatchObject({ mitigation: "Third vendor lined up", probability: 5, owner: "u:2", impact: 3, no: 1, secret: "keep me", _rev: 3 });
    expect(s.data._sharedEdit).toMatchObject({ by: 3, rev: 3 }); // -343: the version it made = data._rev
  });
  it("a stale version is refused and nothing is written", async () => {
    seedPm2();
    expect(await upd(BEA, 1, { mitigation: "late" }, 1)).toEqual({ ok: false, conflict: true });
    expect(stored(1).data.mitigation).toBe("Second vendor");
  });
  it("bad values are refused: unknown field, wrong status, out-of-range score, someone not on the list, empty title", async () => {
    seedPm2();
    await expect(upd(BEA, 1, { secret: "x" })).rejects.toThrow(/can't be changed/);
    await expect(upd(BEA, 1, { no: 9 })).rejects.toThrow(/can't be changed/);
    await expect(upd(BEA, 1, { status: "deleted" })).rejects.toThrow(/pick one of the choices/);
    await expect(upd(BEA, 1, { probability: 9 })).rejects.toThrow(/between 1 and 5/);
    await expect(upd(BEA, 1, { owner: "p:8" })).rejects.toThrow(/pick someone/);
    await expect(upd(BEA, 1, { title: "  " })).rejects.toThrow(/title is needed/);
    await expect(upd(BEA, 1, { triggerDate: "next week" })).rejects.toThrow(/pick a date/);
    expect(stored(1).data._rev).toBe(2);
  });
  it("delegations stay the owner's; unshared, deleted and own records are refused", async () => {
    seedPm2();
    await expect(upd(BEA, 2, { title: "x" }, 1)).rejects.toThrow(/only be changed by its owner/);
    await expect(upd(BEA, 4, { title: "x" }, 1)).rejects.toThrow(/isn't shared/);
    await expect(upd(BEA, 5, { title: "x" }, 1)).rejects.toThrow(/isn't shared/);
    await expect(upd(QUINN, 1, { title: "x" })).rejects.toThrow(/isn't shared/);
    await expect(as(pmRouter, { ...ACCOUNTS[1] }).sharedRecordUpdate({ ownerUserId: 2, id: 1, baseRev: 2, values: { title: "x" } })).rejects.toThrow(/your own records/);
  });
  it("Quinn marks P2's milestone done through the portfolio; the workspace owner may change P3's", async () => {
    seedPm2();
    expect(await upd(QUINN, 3, { status: "done", date: "2027-01-20" }, 1)).toEqual({ ok: true });
    expect(stored(3)).toMatchObject({ status: "done", data: { date: "2027-01-20", _rev: 2 } });
    expect(await upd(OWNER, 4, { status: "resolved" }, 1)).toEqual({ ok: true });
    expect(stored(4).status).toBe("resolved");
  });
});

describe("-344: a shared cluster brings its projects and the tasks filed in it", () => {
  // Ann's cluster 7 holds project P3 and the task tF (with a subtask); cluster 8 is hers alone.
  // Quinn (4) is named on cluster 7 only; the portfolio G1 is not shared with anyone here.
  const CLUSTERS = [
    { id: 7, name: "Ops", icon: "⚙", color: "#3B82F6", projectIds: ["P3"], assignees: [4], assigneeNames: ["Quinn"], primaryAssigneeId: 4 },
    { id: 8, name: "Other", projectIds: [], assignees: [] },
  ];
  function seedCl(clusters: any[] = CLUSTERS) {
    seed(PROJECTS, [{ ...PROGRAMS[0], assignees: [] }]);
    rows(userAppData)[0].clusters = JSON.stringify(clusters);
    let tid = 50;
    const t = (id: string, json: any, parentTaskId: string | null = null) => ({ id: ++tid, userId: 2, taskId: id, title: id, assignedTo: null, assigneeId: null, parentTaskId, projectId: null, raw: JSON.stringify({ id, title: id, status: "Not Started", ...json }) });
    rows(tasksTable).push(t("tF", { clusterId: 7 }), t("tF-sub", {}, "tF"), t("tG", { clusterId: 8 }));
  }
  const stored = () => JSON.parse(rows(userAppData)[0].clusters);

  it("Quinn gets cluster 7 — not cluster 8 — and the owner gets both", async () => {
    seedCl();
    const r: any = await as(appDataRouter, QUINN).sharedClustersForMe();
    expect(r.ok).toBe(true);
    expect(r.clusters.map((c: any) => c.id)).toEqual([7]);
    expect(r.clusters[0]).toMatchObject({ name: "Ops", _sharedFromUserId: 2, projectIds: ["P3"] });
    expect(((await as(appDataRouter, OWNER).sharedClustersForMe()) as any).clusters.map((c: any) => c.id)).toEqual([7, 8]);
    expect(((await as(appDataRouter, BEA).sharedClustersForMe()) as any).clusters).toEqual([]);
  });
  it("its project comes marked as through the cluster, with that project's tasks and notes", async () => {
    seedCl();
    const me = as(appDataRouter, QUINN);
    const p: any = await me.sharedProjectsForMe();
    expect(ids(p.projects)).toEqual(["P3"]);
    expect(p.projects[0]._viaCluster).toBe("7");
    expect(p.projects[0]._viaPortfolio).toBeUndefined();
    const t: any = await me.sharedTasksForMe();
    expect(ids(t.tasks)).toEqual(["tD", "tF", "tF-sub"]);
    const by = Object.fromEntries(t.tasks.map((x: any) => [x.id, x]));
    expect(by["tD"]._viaProject).toBe("P3");
    expect(by["tF"]._viaCluster).toBe("7");
    expect(by["tF-sub"]._viaCluster).toBe("7");
    expect(ids(((await me.sharedNotesForMe()) as any).notes)).toEqual(["nD"]);
  });
  it("Quinn can work on those tasks and P3's PM records, nothing outside the cluster", async () => {
    seedCl();
    const me = as(appDataRouter, QUINN);
    expect(await me.updateSharedTask({ ownerUserId: 2, taskId: "tF", patch: { status: "In Progress" } })).toMatchObject({ ok: true });
    expect(await me.updateSharedTaskStatus({ ownerUserId: 2, taskId: "tF-sub", status: "Done" })).toMatchObject({ ok: true });
    expect(await me.updateSharedTask({ ownerUserId: 2, taskId: "tD", patch: { status: "Done" } })).toMatchObject({ ok: true });
    for (const taskId of ["tG", "tE", "tA"]) expect(await me.updateSharedTask({ ownerUserId: 2, taskId, patch: { title: "pwned" } })).toMatchObject({ ok: false, error: "not authorized" });
    rows(pmRecords).push({ id: 1, userId: 2, projectKey: "p:P3", kind: "issue", refType: null, refId: null, title: "Private issue", status: null, data: JSON.stringify({ no: 1 }), sortOrder: 0, deletedAt: null });
    const pm: any = await as(pmRouter, QUINN).sharedProject({ ownerUserId: 2, projectId: "P3" });
    expect(pm.groups.flatMap((g: any) => g.items.map((i: any) => i.title))).toEqual(["Private issue"]);
    await expect(as(pmRouter, QUINN).sharedProject({ ownerUserId: 2, projectId: "P1" })).rejects.toThrow(/isn't shared with you/);
  });
  it("Quinn may rename it and change who it is shared with; what is in it stays Ann's", async () => {
    seedCl();
    const me = as(appDataRouter, QUINN);
    expect(await me.updateSharedCluster({ ownerUserId: 2, clusterId: 7, patch: { name: "Operations", icon: "🛠", assignees: [4, 3], assigneeNames: ["Quinn", "Bea"], primaryAssigneeId: 4 } })).toEqual({ ok: true });
    expect(stored()[0]).toMatchObject({ id: 7, name: "Operations", icon: "🛠", color: "#3B82F6", projectIds: ["P3"], assignees: [4, 3] });
    // projectIds is not part of the patch at all
    await expect(me.updateSharedCluster({ ownerUserId: 2, clusterId: 7, patch: { projectIds: ["P1"] } as any })).resolves.toEqual({ ok: true });
    expect(stored()[0].projectIds).toEqual(["P3"]);
  });
  it("refuses a cluster not shared with Quinn, a stranger as assignee, a bad colour and your own clusters", async () => {
    seedCl();
    const me = as(appDataRouter, QUINN);
    expect(await me.updateSharedCluster({ ownerUserId: 2, clusterId: 8, patch: { name: "pwned" } })).toMatchObject({ ok: false, error: "not authorized" });
    expect(await me.updateSharedCluster({ ownerUserId: 2, clusterId: 7, patch: { assignees: [4, 99] } })).toMatchObject({ ok: false, error: "pick people from the list" });
    await expect(me.updateSharedCluster({ ownerUserId: 2, clusterId: 7, patch: { color: "red;x" } })).rejects.toThrow();
    expect(await me.updateSharedCluster({ ownerUserId: 4, clusterId: 7, patch: { name: "x" } })).toMatchObject({ ok: false });
    expect(await me.updateSharedCluster({ ownerUserId: 2, clusterId: 99, patch: { name: "x" } })).toMatchObject({ ok: false, error: "cluster not found" });
    expect(stored().map((c: any) => c.name)).toEqual(["Ops", "Other"]);
  });
  it("taking Quinn off the cluster takes it all away; a name alone never shares it", async () => {
    for (const cl of [{ ...CLUSTERS[0], assignees: [], primaryAssigneeId: null }, { ...CLUSTERS[0], assignees: undefined, primaryAssigneeId: undefined, assignedTo: "Quinn" }]) {
      seedCl([cl, CLUSTERS[1]]);
      const me = as(appDataRouter, QUINN);
      expect(((await me.sharedClustersForMe()) as any).clusters).toEqual([]);
      expect(((await me.sharedProjectsForMe()) as any).projects).toEqual([]);
      expect(((await me.sharedTasksForMe()) as any).tasks).toEqual([]);
      expect(await me.updateSharedTask({ ownerUserId: 2, taskId: "tF", patch: { title: "late" } })).toMatchObject({ ok: false, error: "not authorized" });
      expect(await me.updateSharedCluster({ ownerUserId: 2, clusterId: 7, patch: { name: "late" } })).toMatchObject({ ok: false, error: "not authorized" });
    }
  });
});

describe("-345: a teammate is emailed when something is shared with them", () => {
  const ANN = ACCOUNTS[1];
  const mails: any[] = [];
  const flush = () => new Promise((r) => setTimeout(r, 30));
  beforeEach(() => {
    mails.length = 0; claimed.clear();
    _shareNotice.enabled = true;
    _shareNotice.send = async (m: any) => { mails.push(m); return true; };
  });
  afterEach(() => { _shareNotice.enabled = false; _shareNotice.send = null; });
  const syncProject = (user: any, item: any) => as(appDataRouter, user).syncEntity({ kind: "projects", upserts: [{ id: String(item.id), raw: JSON.stringify(item), baseHash: null }], deletes: [] });

  it("works out who was added, never counting the person saving", () => {
    expect(newShare("projects", 2, { id: "P1", assignees: [3] }, { id: "P1", name: "Launch", assignees: [3, 4] }, 2)).toEqual({ kind: "projects", ownerId: 2, itemId: "P1", name: "Launch", added: [4] });
    expect(newShare("projects", 2, { id: "P1", assignees: [3] }, { id: "P1", assignees: [3], primaryAssigneeId: 3 }, 2)).toBeNull();
    expect(newShare("clusters", 2, undefined, { id: 9, name: "New", assignees: [2, 4] }, 2)?.added).toEqual([4]);
    const before = JSON.stringify([{ id: "A", assignees: [3] }, { id: "B" }]);
    const after = JSON.stringify([{ id: "A", assignees: [] }, { id: "B", name: "Bee", primaryAssigneeId: 4 }, { id: "C", name: "Sea", assignees: ["3"] }]);
    expect(diffShareLists("programs", 2, before, after, 2).map((x) => [x.itemId, x.added])).toEqual([["B", [4]], ["C", [3]]]);
    expect(diffShareLists("programs", 2, "not json", "[]", 2)).toEqual([]);
  });
  it("Ann shares a project with Quinn: one email, with a link that opens it; saving again sends nothing", async () => {
    await syncProject(ANN, { ...PROJECTS[2], assignees: [4], assigneeNames: ["Quinn"] });
    await vi.waitFor(() => expect(mails.length).toBe(1));
    expect(mails[0]).toMatchObject({ to: "q4@team.test", subject: "Ann shared the project “Private” with you", kind: "content", recipientUserId: 4 });
    expect(mails[0].html).toContain("?shared=project&amp;o=2&amp;id=P3".replace(/&amp;/g, "&"));
    expect(mails[0].html).toContain("Its tasks, the notes linked to it");
    await syncProject(ANN, { ...PROJECTS[2], name: "Private 2", assignees: [4], assigneeNames: ["Quinn"] });
    // taken off and put back the same day: still one email
    await syncProject(ANN, { ...PROJECTS[2], assignees: [] });
    await syncProject(ANN, { ...PROJECTS[2], assignees: [4] });
    await flush();
    expect(mails.length).toBe(1);
  });
  it("nobody outside the workspace list, nobody without an address, nobody who turned it off", async () => {
    rows(userAppData)[2].prefs = JSON.stringify({ notifications: { shareEmails: false } });
    await syncProject(ANN, { ...PROJECTS[2], assignees: [4, 2] });
    await flush();
    expect(mails).toEqual([]);
    rows(users).find((u) => u.id === 3)!.email = null;
    await syncProject(ANN, { ...PROJECTS[1], assignees: [3] });
    await flush();
    expect(mails).toEqual([]);
  });
  it("a whole-list save and a teammate's edit of a shared cluster notify too", async () => {
    await as(appDataRouter, ANN).save({ programs: JSON.stringify([{ ...PROGRAMS[0], assignees: [4, 3] }]) });
    await vi.waitFor(() => expect(mails.length).toBe(1));
    expect(mails[0]).toMatchObject({ to: "quinn@team.test", subject: "Ann shared the portfolio program “Portfolio” with you" });
    rows(userAppData)[0].clusters = JSON.stringify([{ id: 7, name: "Ops <b>", projectIds: [], assignees: [4] }]);
    expect(await as(appDataRouter, QUINN).updateSharedCluster({ ownerUserId: 2, clusterId: 7, patch: { assignees: [4, 3], assigneeNames: ["Quinn", "Pat Lee"] } })).toEqual({ ok: true });
    await vi.waitFor(() => expect(mails.length).toBe(2));
    expect(mails[1]).toMatchObject({ to: "quinn@team.test", subject: "Quinn shared the cluster “Ops <b>” with you" });
    expect(mails[1].html).toContain("Ops &lt;b&gt;");
    expect(mails[1].html).not.toContain("Ops <b>");
  });
  it("a refused edit and Claude's quiet saves send nothing", async () => {
    rows(userAppData)[0].clusters = JSON.stringify([{ id: 7, name: "Ops", projectIds: [], assignees: [] }]);
    expect(await as(appDataRouter, QUINN).updateSharedCluster({ ownerUserId: 2, clusterId: 7, patch: { assignees: [3] } })).toMatchObject({ ok: false });
    const { applyBlobChanges } = await import("./routers/appData");
    await applyBlobChanges(fakeDb, 2, "projects", { upserts: [{ id: "P3", raw: JSON.stringify({ ...PROJECTS[2], assignees: [4] }) }], deletes: [], quiet: true });
    await flush();
    expect(mails).toEqual([]);
  });
  it("the email text", () => {
    const m = shareEmail({ kind: "clusters", ownerId: 2, itemId: "7", name: "", added: [4] }, "", "Quinn Lee");
    expect(m.subject).toBe("A teammate shared the cluster “a cluster” with you");
    expect(m.html).toContain("Hi Quinn,");
    expect(m.html).toContain("Settings → Notifications");
  });
});
