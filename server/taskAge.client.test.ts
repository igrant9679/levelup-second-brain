/**
 * Builds -322 and -324: when a task was created, and the "Getting old" list.
 * Runs the SHIPPED functions out of the bundles (like phase14.client.test.ts).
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
const C: any = { D: { tasks: [], prefs: {}, creds: { userId: 1 } }, _todayStr: "2026-12-12", _serverSyncReady: true, base: {}, console };
vm.createContext(C);
vm.runInContext([
  pick("app-1-core.js", ["esc", "_pd", "_ymd", "_dayOf", "fmtDate"]),
  pick("app-2-home-tasks.js", ["_taskCreated", "_taskCreatedTip", "_taskCreatedChip"]),
  pick("app-6-review.js", ["_staleLast", "_staleDays", "_isStaleTask"]),
  pick("app-part2.js", ["_luTaskShape", "_luTaskSig", "_luStampTaskEdits"]),
  "function _luBaseGet(){return base;} function _isAssignedElsewhere(t){return t.assignedTo==='Other';}",
].join("\n"), C);

describe("when a task was created (-322)", () => {
  it("an evening task keeps its own local day and time", () => {
    const c = C._taskCreated({ id: 1, createdAt: "2026-12-04T03:30:00.000Z" });
    expect(c.est).toBe(false);
    expect(C._taskCreatedChip({ id: 1, createdAt: "2026-12-04T03:30:00.000Z" }, "Created")).toMatch(/🕒 Created 12\/03\/2026/);
    expect(C._taskCreatedTip(c)).toMatch(/12\/03\/2026 at 10:30/);
  });
  it("a bare day shows no time; a clock-style id is marked ~; unknown and connected-app rows show nothing", () => {
    expect(C._taskCreatedTip(C._taskCreated({ id: 1, createdAt: "2026-11-02" }))).toBe("Created 11/02/2026");
    expect(C._taskCreatedChip({ id: Date.UTC(2026, 9, 20, 16) }, "Created")).toContain("~10/20/2026");
    expect(C._taskCreatedChip({ id: 5 }, "Created")).toBe("");
    expect(C._taskCreated({ id: 5, _source: "nifty", createdAt: "2026-11-02" }).iso).toBe("");
  });
  describe("stamping a new task that came without a date", () => {
    beforeEach(() => { C.base = {}; C._serverSyncReady = true; });
    it("stamps once, and only a task the server has never confirmed", () => {
      C.base = { 5: "hash" };
      C.D.tasks = [{ id: 5, title: "Old" }, { id: 77, title: "Quick capture" }];
      C._luStampTaskEdits();
      const first = C.D.tasks[1].createdAt;
      expect(first).toBeTruthy();
      expect(C.D.tasks[0].createdAt).toBeUndefined();
      C.D.tasks[1].title = "Edited";
      C._luStampTaskEdits();
      expect(C.D.tasks[1].createdAt).toBe(first);
      expect(C.D.tasks[1].updatedAt).toBeTruthy();
    });
    it("does nothing before the server's list has loaded", () => {
      C._serverSyncReady = false;
      C.D.tasks = [{ id: 78, title: "Early" }];
      C._luStampTaskEdits();
      expect(C.D.tasks[0].createdAt).toBeUndefined();
    });
  });
});

describe("Getting old (-324)", () => {
  const old = { id: 1, status: "Not Started", createdAt: "2026-09-01" };
  const stale = (o: any, cut: any = 30) => C._isStaleTask({ ...old, ...o }, cut);
  it("counts whole days since the latest of created, changed and kept", () => {
    expect(C._staleDays(old)).toBe(102);
    expect(C._staleDays({ ...old, updatedAt: "2026-12-02T15:00:00.000Z" })).toBe(10);
    expect(C._staleDays({ ...old, updatedAt: "2026-10-01", reviewedAt: "2026-12-11" })).toBe(1);
    expect(C._staleDays({ id: 5 })).toBeNull();
  });
  it("uses the chosen age exactly", () => {
    expect(stale({ createdAt: "2026-11-12" })).toBe(true); // 30 days
    expect(stale({ createdAt: "2026-11-13" })).toBe(false);
    expect(stale({}, 90)).toBe(true);
    expect(stale({ createdAt: "2026-11-01" }, 60)).toBe(false);
  });
  it("leaves out whatever has been decided about", () => {
    for (const o of [{ status: "Done" }, { status: "Someday" }, { status: "Delegated" }, { delegatedTo: "Sam" }, { myDay: true }, { assignedTo: "Other" }, { snoozeUntil: "2026-12-20" }, { due: "2026-12-12" }, { due: "2027-01-05" }]) expect(stale(o), JSON.stringify(o)).toBe(false);
    expect(stale({ due: "2026-10-01" })).toBe(true); // long overdue still counts
    expect(stale({ snoozeUntil: "2026-10-01" })).toBe(true);
  });
  it("tasks with no date at all are only in their own list", () => {
    const t = { id: 5, status: "Not Started" };
    expect(C._isStaleTask(t, 30)).toBe(false);
    expect(C._isStaleTask(t, "none")).toBe(true);
    expect(stale({}, "none")).toBe(false);
  });
});
