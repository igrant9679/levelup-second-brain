/**
 * Build -355: which tasks count as "somebody else has it" on the Tasks page, on Process and in a
 * project's Waiting on. Runs the SHIPPED functions out of the bundles.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import vm from "vm";
import * as acorn from "acorn";

process.env.TZ = "America/New_York";
const JS = resolve(__dirname, "../client/public/js");
function pick(file: string, names: string[]) {
  const src = readFileSync(resolve(JS, file), "latin1");
  const ast: any = acorn.parse(src, { ecmaVersion: "latest", sourceType: "script" });
  const out = new Map<string, string>();
  for (const n of ast.body) {
    if (n.type === "FunctionDeclaration") out.set(n.id.name, src.slice(n.start, n.end));
    if (n.type === "VariableDeclaration") for (const d of n.declarations) out.set(d.id.name, src.slice(n.start, n.end));
  }
  return Buffer.from(names.map((n) => { const s = out.get(n); if (!s) throw new Error(`${n} not found in ${file}`); return s; }).join("\n"), "latin1").toString("utf8");
}
const box: any = { innerHTML: "" };
const C: any = {
  console, D: {}, PM: { records: [], people: [], loaded: true }, MSG: { list: [] }, _workspaceMembers: [],
  document: { getElementById: (id: string) => (id === "shared-tasks-section" ? box : { id }), querySelectorAll: () => [] },
  _taskFilter: (t: any) => t.status !== "Done" && t.status !== "Someday", _applyPriorityFilter: (l: any[]) => l,
  _sharedProjTag: () => "", _taskCreated: () => ({}), _msCardChips: () => "", _todayStr: "2026-12-28",
  pmPeopleSource: () => "separate", _pmMe: () => ({ name: "Avery Alpha" }),
};
vm.createContext(C);
vm.runInContext([
  pick("app-1-core.js", ["esc", "_ymd", "_pd", "_dayOf", "fmtDate", "_act"]),
  pick("app-2-home-tasks.js", ["_isSubtaskRow", "_topLevelTasks", "_myNames", "_isAssignedElsewhere", "_isDelegated", "_taskHands", "_parentText", "_userNameById", "_renderSharedTasksSection", "_sharedToMe", "_handedOpen", "_handedCss", "_handedByPerson", "_handedGroups", "_handedCard", "_handedToggle", "_sharedTaskCards", "_sharedTaskCard"]),
  pick("app-messages.js", ["_msThreadOf"]),
  pick("app-pm.js", ["pmRecs", "pmPeopleAll", "pmPerson", "pmPersonName", "_pmIsYmd", "pmTaskProjectKey", "PM_DLG_STATUS", "pmDelegations", "pmHandedTasks", "pmWaiting", "_pmDlgWho", "_pmDlgOpen", "_pmDlgLate", "_pmPersonKeyByName"]),
].join("\n"), C);

// 11 = me (Avery), 12 Ari, 13 Quinn, 14 Robin
let seq = 0;
const T = (o: any = {}) => ({ id: ++seq, title: `Task ${seq}`, status: "Not Started", priority: "Medium", ...o });
const to = (id: number, o: any = {}) => T({ assignees: [id], primaryAssigneeId: id, ...o }); // the teammate is the main person
const mine1st = (id: number, o: any = {}) => T({ assignees: [11, id], primaryAssigneeId: 11, ...o }); // me first, the teammate second
const plain = (x: any) => JSON.parse(JSON.stringify(x));
const hands = (t: any) => plain(C._taskHands(t)).map((h: any) => [h.name, h.id, h.dlg]);
const text = () => box.innerHTML.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
beforeEach(() => {
  seq = 0; box.innerHTML = "";
  C._workspaceMembers = [{ id: 11, name: "Avery Alpha" }, { id: 12, name: "Ari Alpha", email: "ari@corp.test" }, { id: 13, name: "Quinn Quill" }, { id: 14, name: "Robin Reed" }];
  C.D = { creds: { userId: 11, userName: "Avery Alpha" }, prefs: {}, tasks: [], _sharedTasks: [], contacts: [] };
  C.PM.records = []; C.MSG.list = [];
  vm.runInContext("_handedOpen=new Set()", C);
});

describe("who has a task", () => {
  it("goes by the name it is delegated to, also when I am the first on it", () => {
    expect(hands(mine1st(12, { delegatedTo: "Ari Alpha" }))).toEqual([["Ari Alpha", 12, true]]);
    expect(hands(T({ assignees: [11, 12, 13], primaryAssigneeId: 11, delegatedTo: "Quinn Quill" }))).toEqual([["Ari Alpha", 12, false], ["Quinn Quill", 13, true]]);
    expect(hands(to(12))).toEqual([["Ari Alpha", 12, true]]); // handed over without the text
    expect(hands(mine1st(12))).toEqual([["Ari Alpha", 12, false]]); // only shared
    expect(hands(T())).toEqual([]);
    expect(hands(T({ assignees: [11], primaryAssigneeId: 11 }))).toEqual([]);
  });
  it("takes several names, people without an account, an email, and a name with a comma", () => {
    expect(hands(T({ assignees: [12, 13], primaryAssigneeId: 12, delegatedTo: "Ari Alpha, Quinn Quill" }))).toEqual([["Ari Alpha", 12, true], ["Quinn Quill", 13, true]]);
    expect(hands(T({ delegatedTo: "Ari Alpha, Pat Outside" }))).toEqual([["Ari Alpha", 12, true], ["Pat Outside", null, true]]);
    expect(hands(T({ delegatedTo: "Acme, Inc" }))).toEqual([["Acme, Inc", null, true]]);
    expect(hands(T({ delegatedTo: "ari@corp.test" }))).toEqual([["Ari Alpha", 12, true]]);
    expect(hands(T({ delegatedTo: "Avery Alpha" }))).toEqual([]); // myself is nobody else
  });
  it("a name two accounts share is not guessed, and before sign-in no account is anybody", () => {
    C._workspaceMembers.push({ id: 15, name: "Ari Alpha" });
    expect(hands(T({ delegatedTo: "Ari Alpha" }))).toEqual([["Ari Alpha", null, true]]);
    expect(hands(mine1st(12, { delegatedTo: "Ari Alpha" }))).toEqual([["Ari Alpha", 12, true]]);
    C.D.creds.userId = null;
    expect(hands(T({ assignees: [11, 12], primaryAssigneeId: 11 }))).toEqual([]);
  });
});

describe("Shared & delegated on the Tasks page", () => {
  // only the first four used to be shown
  const seed = () => {
    const parent = T({ title: "Website launch" });
    const many = (n: number, f: () => any) => Array.from({ length: n }, f);
    C.D.tasks = [parent,
      ...many(4, () => to(12, { delegatedTo: "Ari Alpha" })), ...many(20, () => to(13, { delegatedTo: "Quinn Quill", parentTaskId: parent.id })),
      ...many(6, () => mine1st(12, { delegatedTo: "Ari Alpha" })), ...many(15, () => mine1st(14, { delegatedTo: "Robin Reed", parentTaskId: parent.id })),
      ...many(30, () => mine1st(13)), to(12, { status: "Done", delegatedTo: "Ari Alpha" }), T({ title: "Mine alone" })];
  };
  it("counts every open one: subtasks, and those where I am the first name", () => {
    seed(); C._renderSharedTasksSection();
    expect(text()).toContain("Shared & delegated".replace("&", "&amp;") + " 75 45 delegated · 30 shared by you");
    expect(text()).toMatch(/Quinn Quill 20 delegated · 30 shared .*Robin Reed 15 delegated .*Ari Alpha 10 delegated/);
    expect(box.innerHTML).not.toContain("hand-c"); // folded until opened
  });
  it("opens one person's list, and a subtask says which task it belongs to", () => {
    seed(); C._handedToggle("u:14");
    expect(box.innerHTML.match(/class="hand-c"/g)).toHaveLength(15);
    expect(text()).toContain("in “Website launch”");
    C._handedToggle("u:14");
    expect(box.innerHTML).not.toContain("hand-c");
  });
  it("a task two people have is under both and counted once", () => {
    C.D.tasks = [T({ assignees: [12, 13], primaryAssigneeId: 12, delegatedTo: "Ari Alpha, Quinn Quill" })];
    C._renderSharedTasksSection();
    expect(text()).toContain("1 1 delegated"); expect(text()).toContain("Ari Alpha 1 delegated"); expect(text()).toContain("Quinn Quill 1 delegated");
  });
  it("follows the filters, escapes what people typed, and is gone when nobody has anything", () => {
    C.D.tasks = [mine1st(12, { title: "<img src=x onerror=a()>", delegatedTo: "<b>Pat</b>" })];
    C._handedToggle("n:<b>pat</b>");
    expect(box.innerHTML).not.toMatch(/<img|<b>Pat/);
    C.D.tasks[0].status = "Done"; C._renderSharedTasksSection();
    expect(text()).toContain("Nothing matches the current filter");
    C.D.tasks = [T()]; C._renderSharedTasksSection();
    expect(box.innerHTML).toBe("");
  });
  it("a teammate sees a subtask given to them by itself", () => {
    const from = (o: any) => ({ ...T(o), _sharedFromUserId: 12, _shared: true, _idx: 0 });
    const parent = from({ title: "Shared parent", assignees: [11], primaryAssigneeId: 11 });
    C.D._sharedTasks = [parent, from({ title: "Sub for me", parentTaskId: parent.id, assignees: [12, 11], primaryAssigneeId: 12 }), from({ title: "Sub of theirs", parentTaskId: parent.id }),
      from({ title: "Lone subtask", parentTaskId: 999, assignees: [11], primaryAssigneeId: 11 }), { ...to(12), _delegated: true, _sharedFromUserId: 11 }];
    expect(plain(C._sharedToMe()).map((t: any) => t.title)).toEqual(["Shared parent", "Sub for me", "Lone subtask"]);
    C._renderSharedTasksSection();
    expect(text()).toContain("3 from teammates"); expect(text()).toContain("in “Shared parent”");
  });
});

describe("Waiting on, in a project", () => {
  it("lists a delegated task without a hand-off record, and not twice when there is one", () => {
    const a = mine1st(12, { delegatedTo: "Ari Alpha", projectId: 5, due: "2026-12-20" }), b = to(13, { projectId: 5, parentTaskId: a.id }), c = T({ delegatedTo: "Pat Outside", projectId: 5 });
    C.D.tasks = [a, b, c, mine1st(12, { projectId: 5 }), to(12, { projectId: 6 }), to(12, { projectId: 5, status: "Done" })];
    C.PM.records = [{ id: 1, kind: "delegation", projectKey: "p:5", refType: "task", refId: String(b.id), status: "open", data: { personKey: "u:13" } }];
    const w = plain(C.pmWaiting("p:5"));
    expect(w.map((r: any) => [String(r.refId), !!r.fromTask])).toEqual([[String(b.id), false], [String(a.id), true], [String(c.id), true]]);
    expect(w.map((r: any) => C._pmDlgWho(r))).toEqual(["Quinn Quill", "Ari Alpha", "Pat Outside"]);
    expect(C._pmDlgLate(w[1], "2026-12-28")).toBe(true);
    expect(plain(C.pmWaiting("all"))).toHaveLength(4);
    expect(plain(C.pmDelegations("p:5"))).toHaveLength(1); // what gets emailed about stays the real records
  });
  it("shows what the teammate last reported on the task", () => {
    const a = mine1st(12, { delegatedTo: "Ari Alpha", projectId: 5 }); C.D.tasks = [a];
    C.MSG.list = [{ kind: "task", taskOwnerId: 11, taskId: String(a.id), health: { health: "blocked", text: "No access yet", at: Date.parse("2026-12-27T15:00:00Z"), userId: 12 } }];
    const [r] = plain(C.pmHandedTasks("p:5"));
    expect(r.status).toBe("blocked"); expect(r.data.updates[0].text).toBe("No access yet");
  });
});
