/**
 * -315 "Fix sharing": items shared by NAME before -273 become visible to the
 * named teammate once the owner converts the name to an account id.
 *
 * Cast: 1 = workspace owner; 2 = Ann (owns the items); 3 = Pat Lee;
 * 4 and 5 = two accounts both named "Sam Twin" (ambiguous).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { userAppData, users } from "../drizzle/schema";
import { planSharingFix, planReportsFix, sharingIndex } from "./_core/sharingFix";

// ── minimal in-memory DB (eq only), as in phase13.identity ──────────────────
type Row = Record<string, any>;
const store = new Map<any, Row[]>();
function rows(t: any) { if (!store.has(t)) store.set(t, []); return store.get(t)!; }
type Cmp = { col: string; value: any };
function comparisons(cond: any): Cmp[] {
  const out: Cmp[] = [];
  let col: string | null = null;
  const walk = (n: any) => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n.name && n.table && n.columnType) { col = n.name; return; }
    if ("value" in n && "encoder" in n) { if (col) { out.push({ col, value: n.value }); col = null; } return; }
    if (n.queryChunks) walk(n.queryChunks);
  };
  walk(cond);
  return out;
}
const matches = (r: Row, cs: Cmp[]) => cs.every((c) => String(r[c.col]) === String(c.value));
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
      if (cols) out = out.map((r) => { const o: Row = {}; for (const [k, c] of Object.entries<any>(cols)) o[k] = c && c.name ? r[c.name] : undefined; return o; });
      return Promise.resolve(out).then(res, rej);
    },
  };
  return q;
}
const writes: Array<{ userId: any; set: any }> = [];
const fakeDb: any = {
  select: (cols?: any) => selectQ(cols),
  update: (t: any) => ({ set: (s: any) => ({ where: (c: any) => Promise.resolve().then(() => { const cs = comparisons(c); writes.push({ userId: cs[0]?.value, set: s }); rows(t).filter((r) => matches(r, cs)).forEach((r) => Object.assign(r, s)); return [{ affectedRows: 1 }]; }) }) }),
  insert: () => ({ values: () => ({ then: (a: any, b: any) => Promise.resolve().then(a, b), onDuplicateKeyUpdate: () => Promise.resolve() }) }),
  delete: () => ({ where: () => Promise.resolve() }),
  transaction: async (fn: any) => fn(fakeDb),
};

const ACCOUNTS: Row[] = [
  { id: 1, openId: "owner-oid", role: "admin", name: "Owner", email: "owner@team.test" },
  { id: 2, openId: "acct:ann", role: "user", name: "Ann", email: "ann@team.test" },
  { id: 3, openId: "acct:pat", role: "user", name: "Pat Lee", email: "pat@team.test" },
  { id: 4, openId: "acct:s1", role: "user", name: "Sam Twin", email: "sam1@team.test" },
  { id: 5, openId: "acct:s2", role: "user", name: "Sam Twin", email: "sam2@team.test" },
];
vi.mock("./db", () => ({
  getDb: vi.fn(async () => fakeDb),
  getUserById: vi.fn(async (id: number) => ACCOUNTS.find((u) => u.id === id) ?? null),
  adminListAllUsers: vi.fn(async () => ACCOUNTS.map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role }))),
}));
vi.mock("./routers/appData", async (orig) => ({ ...(await orig<any>()), isOwnerCtxUser: vi.fn(async (u: any) => u?.id === 1) }));

import { appDataRouter, _clearBlobCache } from "./routers/appData";
const as = (user: any) => appDataRouter.createCaller({ user, req: { headers: {} }, res: { cookie: vi.fn(), clearCookie: vi.fn() } } as any);
const OWNER = ACCOUNTS[0], ANN = ACCOUNTS[1], PAT = ACCOUNTS[2];

const legacy = (k: string) => [
  { id: k + "-pat", name: "For Pat", assignedTo: "Pat Lee" },
  { id: k + "-mail", name: "By email", assignee: "PAT@team.test" },
  { id: k + "-twin", name: "For a twin", assignedTo: "Sam Twin" },
  { id: k + "-ghost", name: "For nobody", assignedTo: "Old Contractor" },
  { id: k + "-self", name: "Own", assignedTo: "Ann" },
  { id: k + "-ids", name: "Already ids", assignees: [4], assigneeNames: ["Sam Twin"], primaryAssigneeId: 4, assignedTo: "Pat Lee" },
  { id: k + "-none", name: "Not shared" },
];
function seed() {
  store.clear(); writes.length = 0; _clearBlobCache();
  rows(users).push(...ACCOUNTS.map((u) => ({ ...u })));
  rows(userAppData).push(
    { id: 1, userId: 2, projects: JSON.stringify(legacy("proj")), programs: JSON.stringify(legacy("prog")), mindmaps: JSON.stringify(legacy("mm")), sheets: JSON.stringify(legacy("sh")), decks: JSON.stringify(legacy("dk")), prefs: JSON.stringify({ darkMode: false, savedReports: legacy("rep") }), updatedAt: new Date(0) },
    { id: 2, userId: 3, projects: "[]", programs: null, mindmaps: "[]", sheets: "[]", decks: "[]", prefs: "{}", updatedAt: new Date(0) },
  );
}
beforeEach(seed);

describe("planner (pure)", () => {
  const people = ACCOUNTS.map((a) => ({ id: a.id, name: a.name, email: a.email }));
  it("converts unique names and emails, leaves ambiguous / unknown / owner / id items alone", () => {
    const r = planSharingFix("projects", 2, legacy("p"), people);
    const by = (id: string) => r.next!.find((x: any) => x.id === id);
    expect(by("p-pat")).toMatchObject({ assignees: [3], assigneeNames: ["Pat Lee"], primaryAssigneeId: 3, assignedTo: "Pat Lee" });
    expect(by("p-mail")).toMatchObject({ assignees: [3], primaryAssigneeId: 3 });
    expect(by("p-twin").assignees).toBeUndefined();
    expect(by("p-ghost").assignees).toBeUndefined();
    expect(by("p-self").assignees).toBeUndefined();
    expect(by("p-ids")).toEqual(legacy("p").find((x) => x.id === "p-ids"));
    expect(by("p-none")).toEqual({ id: "p-none", name: "Not shared" });
    expect(r.fixes.map((f) => f.itemId).sort()).toEqual(["p-mail", "p-pat"]);
    expect(r.skips.map((s) => [s.itemId, s.reason]).sort()).toEqual([["p-ghost", "no_account"], ["p-twin", "ambiguous"]]);
  });
  it("an item naming several people converts only when all of them resolve", () => {
    const list = [{ id: "a", name: "Both", assignedTo: ["Pat Lee", "Ann"] }, { id: "b", name: "Half", assignedTo: ["Pat Lee", "Old Contractor"] }];
    const r = planSharingFix("sheets", 1, list, people);
    expect(r.next![0]).toMatchObject({ assignees: [3, 2], primaryAssigneeId: 3 });
    expect(r.next![1].assignees).toBeUndefined();
    expect(r.fixes.every((f) => f.itemId === "a")).toBe(true);
  });
  it("nothing to change → next is null; reports keep other prefs", () => {
    expect(planSharingFix("decks", 2, [{ id: 1, name: "x" }], people).next).toBeNull();
    expect(planSharingFix("decks", 2, "not a list", people).next).toBeNull();
    const rp = planReportsFix(2, { darkMode: true, savedReports: [{ id: "r", name: "R", assignedTo: "Pat Lee" }] }, people, sharingIndex(people));
    expect(rp.nextPrefs).toMatchObject({ darkMode: true, savedReports: [{ id: "r", assignees: [3] }] });
    expect(planReportsFix(2, null, people).nextPrefs).toBeNull();
  });
});

describe("appData.fixSharingIds", () => {
  it("is the workspace owner's only", async () => {
    await expect(as(ANN).fixSharingIds({ apply: false })).rejects.toThrow(/owner/i);
    await expect(as(PAT).fixSharingIds({ apply: true })).rejects.toThrow(/owner/i);
    expect(writes.length).toBe(0);
  });
  it("preview changes nothing and lists what it would do", async () => {
    const before = JSON.stringify(rows(userAppData));
    const r: any = await as(OWNER).fixSharingIds({ apply: false });
    expect(JSON.stringify(rows(userAppData))).toBe(before);
    expect(writes.length).toBe(0);
    expect(r.applied).toBe(false);
    expect(r.itemsToFix).toBe(12); // 2 per kind × 6 kinds
    expect(r.totalSkips).toBe(12);
    expect(r.fixes[0]).toMatchObject({ ownerId: 2, ownerName: "Ann", toId: 3, toName: "Pat Lee" });
    expect(new Set(r.skips.map((s: any) => s.reason))).toEqual(new Set(["ambiguous", "no_account"]));
  });
  it("apply converts names to ids; the teammate then sees the items; a second run changes nothing", async () => {
    const before: any = await as(PAT).sharedProjectsForMe();
    expect(before.projects.length).toBe(0);
    const r: any = await as(OWNER).fixSharingIds({ apply: true });
    expect(r.applied).toBe(true);
    expect(r.itemsChanged).toBe(12);
    const row = rows(userAppData).find((x) => x.userId === 2)!;
    for (const col of ["projects", "programs", "mindmaps", "sheets", "decks"]) {
      const list = JSON.parse(row[col]);
      expect(list.find((x: any) => x.id.endsWith("-pat")).assignees).toEqual([3]);
      expect(list.find((x: any) => x.id.endsWith("-twin")).assignees).toBeUndefined();
    }
    const prefs = JSON.parse(row.prefs);
    expect(prefs.darkMode).toBe(false);
    expect(prefs.savedReports.find((x: any) => x.id === "rep-mail").primaryAssigneeId).toBe(3);
    _clearBlobCache();
    const after: any = await as(PAT).sharedProjectsForMe();
    expect(after.projects.map((p: any) => p.id).sort()).toEqual(["proj-mail", "proj-pat"]);
    const reps: any = await as(PAT).sharedReportsForMe();
    expect((reps.reports || []).map((p: any) => p.id).sort()).toEqual(["rep-mail", "rep-pat"]);
    writes.length = 0;
    const again: any = await as(OWNER).fixSharingIds({ apply: true });
    expect(again.itemsToFix).toBe(0);
    expect(again.itemsChanged).toBe(0);
    expect(writes.length).toBe(0);
  });
});
