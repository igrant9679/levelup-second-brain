/** LevelUp for Claude, the whole app (build -327): subtasks, every task field, every other object, the trash. */
import { describe, it, expect } from "vitest";
import { runTool, mdToHtml, htmlToMd, TOOLS } from "./_core/mcpTools";
import { TYPES, publicName, norm } from "./_core/mcpFields";
import { habitStreak, localMoment, TRASH_MAX } from "./_core/mcpObjects";
import { memory, task, TODAY } from "./mcpMemory";

type M = ReturnType<typeof memory>;
const run = (m: M, name: string, a: any) => runTool(name, a, m.env());
const ok = async (m: M, name: string, a: any) => { const r = await run(m, name, a); expect(r.isError, r.text).toBeFalsy(); return r; };
const bad = async (m: M, name: string, a: any) => { const r = await run(m, name, a); expect(r.isError, r.text).toBe(true); return r.text; };

describe("Markdown in, safe HTML out", () => {
  it("never lets markup through, and reads back as it was written", () => {
    expect(mdToHtml('<img src=x onerror="alert(1)"> & **bold** `a<b`')).toBe("<p>&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; <strong>bold</strong> <code>a&lt;b</code></p>");
    expect(mdToHtml("[go](javascript:alert(1))")).not.toContain("<a");
    expect(mdToHtml('[x](https://a.test/"onmouseover=alert(1))')).not.toMatch(/<a[^>]*onmouseover=/);
    expect(mdToHtml("# Plan\n- one\n- two\n\n1. first\n\ntext")).toBe("<h1>Plan</h1><ul><li>one</li><li>two</li></ul><ol><li>first</li></ol><p>text</p>");
    expect(mdToHtml("[**docs** `x`](https://a.test/b)")).toContain('<a href="https://a.test/b" target="_blank" rel="noopener"><strong>docs</strong> <code>x</code></a>');
    expect(htmlToMd(mdToHtml("**Call** [the bank](https://bank.test/x)\n- one\n- two"))).toMatch(/\*\*Call\*\* \[the bank\]\(https:\/\/bank\.test\/x\)\n+- one\n- two/);
  });
});

describe("subtasks", () => {
  const seed = () => memory({ tasks: [task({ id: 1, title: "Move house", subtasks: [{ id: 1, title: "Boxes", done: false }, { id: 2, title: "Van", done: false, descHtml: "<p>Ask <b>Sam</b></p>" }, { id: 3, title: "Keys", done: true }] })] });
  const subs = (m: M) => m.get("tasks", 1).subtasks;
  it("adds them with descriptions, and the older titles-only call still works", async () => {
    const m = seed();
    const r = await ok(m, "add_subtasks", { task: 1, subtasks: [{ title: "Insurance", description: "Compare **three** quotes\n- one\n- two" }, "Post"] });
    expect(subs(m)[3]).toEqual({ id: 4, title: "Insurance", done: false, descHtml: "<p>Compare <strong>three</strong> quotes</p><ul><li>one</li><li>two</li></ul>" });
    expect(subs(m)[4]).toEqual({ id: 5, title: "Post", done: false });
    expect(r.text).toMatch(/#4 Insurance\n {4}Compare \*\*three\*\* quotes/);
    await ok(m, "add_subtasks", { task: 1, titles: ["First"], position: 1 });
    expect(subs(m)[0]).toMatchObject({ id: 6, title: "First" });
    await bad(m, "add_subtasks", { task: 1, subtasks: [{ description: "no title" }] });
  });
  it("shows ids and descriptions, and edits, ticks and reorders by id", async () => {
    const m = seed();
    expect((await ok(m, "get_task", { task: 1 })).text).toMatch(/- \[ \] #2 Van\n {4}Ask \*\*Sam\*\*/);
    await ok(m, "update_subtask", { task: 1, subtask: 2, title: "Rent a van", description: "From <Saturday>" });
    expect(subs(m)[1]).toMatchObject({ id: 2, title: "Rent a van", descHtml: "<p>From &lt;Saturday&gt;</p>", done: false });
    await ok(m, "update_subtask", { task: 1, subtask: "2", done: true, position: 1 });
    expect(subs(m).map((s: any) => s.id)).toEqual([2, 1, 3]);
    expect(subs(m)[0].done).toBe(true);
    await ok(m, "complete_subtasks", { task: 1, subtasks: [1, 2, 3], done: false });
    expect(subs(m).every((s: any) => !s.done)).toBe(true);
    await ok(m, "reorder_subtasks", { task: 1, order: [3] });
    expect(subs(m).map((s: any) => s.id)).toEqual([3, 2, 1]);
    expect(await bad(m, "update_subtask", { task: 1, subtask: 99, done: true })).toMatch(/subtasks: #3 Keys/);
    await ok(m, "update_subtask", { task: 1, subtask: 2, description: "" });
    expect(subs(m)[1].descHtml).toBeUndefined();
  });
  it("keeps a picture in a description, and takes a subtask to the trash and back", async () => {
    const m = memory({ tasks: [task({ id: 1, title: "T", subtasks: [{ id: 7, title: "A", done: false, descHtml: '<img src="/api/files/1">' }, { id: 8, title: "B", done: false }] })] });
    expect(await bad(m, "update_subtask", { task: 1, subtask: 7, description: "new" })).toMatch(/picture/);
    await ok(m, "update_subtask", { task: 1, subtask: 7, add_description: "more" });
    expect(subs(m)[0].descHtml).toBe('<img src="/api/files/1"><p>more</p>');
    const r = await ok(m, "remove_subtask", { task: 1, subtask: 7 });
    expect(subs(m)).toHaveLength(1);
    await ok(m, "restore_item", { id: /restore_item "([^"]+)"/.exec(r.text)![1] });
    expect(subs(m).map((s: any) => s.id)).toEqual([8, 7]);
    expect(m.all("coachTrash")).toHaveLength(0);
  });
});

describe("every task field", () => {
  const world = () => memory({ tasks: [task({ id: 1, title: "Base" }), task({ id: 2, title: "Other" })], projects: [{ id: 7, name: "Website" }], clusters: [{ id: 8, name: "Ops", projectIds: [] }], goals: [{ id: 9, title: "Launch", linkedTaskIds: [] }], notes: [{ id: 20, title: "Brief" }], opportunities: [{ id: 30, name: "Acme", linkedTaskIds: [] }], journal: [{ id: 40, title: "Day" }], bookmarks: [] } as any);
  const all = {
    title: "Full", notes: "Line **one**", due: "2026-12-20", start_date: "2026-12-12", priority: "high", status: "in progress", my_day: true, project: "Website", cluster: "Ops", goal: "Launch", parent_task: 1, tags: ["a", "#b"], start_time: "9am", end_time: "10:30",
    estimated_minutes: 45, actual_minutes: 10, energy: "high", context: "Deep Work", location: "Office", smart_list: "do next", pi: "immersive", recurring: "Weekly", repeat_rule: { interval: 2, by_day: ["Mon", 3], count: 5 }, shared_with: ["robin"], delegated_to: "Sam", snooze_until: "tomorrow",
    reminder: "2026-12-19T08:30", is_work: false, scope: { business: true }, title_color: "#ff0000", sort_order: 3, waits_on: [2], blocked_by: 2, deal: "Acme", linked_projects: [7], linked_goals: [9], linked_tasks: [2], linked_notes: ["Brief"], linked_journal_entries: [40], linked_bookmarks: [5], subtasks: [{ title: "s", description: "d" }], comment: "Started",
  };
  it("sets each one when creating, the way the app stores it, and reads it back", async () => {
    const m = world();
    const r = await ok(m, "create_task", all);
    expect(r.text).toMatch(/Robin Vale can now see this task/);
    const t = m.find("tasks", "title", "Full");
    expect(t).toMatchObject({ notes: "Line **one**", notesHtml: "<p>Line <strong>one</strong></p>", due: "2026-12-20", endDate: "2026-12-20", startDate: "2026-12-12", priority: "High", status: "In Progress", myDay: true, projectId: 7, project: "Website", clusterId: 8, linkedGoalId: 9, parentTaskId: 1, tags: ["a", "b"], startTime: "09:00", endTime: "10:30", estimatedMins: 45, actualMins: 10, energy: "high", context: "Deep Work", location: "Office", smartList: "Do Next", pi: "Immersive", recurring: "Weekly", assignees: [2], primaryAssigneeId: 2, assignedTo: "Robin Vale", assigneeNames: ["Robin Vale"], delegatedTo: "Sam", snoozeUntil: "2026-12-12", reminder: "2026-12-19T08:30", isWorkTask: false, scope: { personal: false, business: true }, titleColor: "#ff0000", sortOrder: 3, predecessorIds: [2], blockedBy: 2, linkedOpportunityId: 30, linkedProjectIds: [7], linkedGoalIds: [9], linkedTaskIds: [2], linkedNoteIds: [20], linkedJournalIds: [40], linkedBookmarkIds: [5] });
    expect(JSON.parse(t.recurrenceRule)).toEqual({ freq: "weekly", interval: 2, byDay: [1, 3], count: 5 });
    expect(t.subtasks[0]).toMatchObject({ title: "s", descHtml: "<p>d</p>" });
    expect(t.comments[0]).toMatchObject({ author: "Owner", text: "Started" });
    expect(Object.keys(t).some((k) => k.startsWith("_"))).toBe(false);
    // the other side of each link
    expect(m.get("notes", 20).linkedTaskIds).toEqual([t.id]);
    expect(m.get("opportunities", 30).linkedTaskIds).toEqual([t.id]);
    const text = (await ok(m, "get_task", { task: t.id })).text;
    for (const s of ["cluster: #8 Ops", "goal: #9 Launch", "waits_on: #2 Other", "deal: #30 Acme", "linked_notes: #20 Brief", "reminder: 2026-12-19T08:30", "shared_with: Robin Vale", "Comments (1)", "energy: high"]) expect(text).toContain(s);
  });
  it("offers every settable field in the tool itself", () => {
    const p = Object.keys((TOOLS.find((t) => t.name === "update_task")!.inputSchema as any).properties);
    const def = TYPES.find((t) => t.type === "task")!;
    for (const [k, f] of Object.entries(def.fields)) if (f.k !== "ro" && !f.createOnly) expect(p).toContain(publicName(k, f));
    expect(Object.keys(all).every((k) => p.includes(k) || k === "subtasks")).toBe(true);
  });
  it("changes notes where the app shows them, adds to lists in place, and clears", async () => {
    const m = memory({ tasks: [task({ id: 1, title: "A", notes: "old", notesHtml: "<p>old</p>", tags: ["x"], projectId: 7, project: "Website", clusterId: 8 })], projects: [{ id: 7, name: "Website" }], clusters: [{ id: 8, name: "Ops" }] });
    await ok(m, "update_task", { task: 1, notes: "new" });
    expect(m.get("tasks", 1)).toMatchObject({ notes: "new", notesHtml: "<p>new</p>" });
    await ok(m, "update_task", { task: 1, add: { tags: ["y"], notes: "second" }, remove: { tags: ["x"] } });
    expect(m.get("tasks", 1)).toMatchObject({ notes: "new\n\nsecond", notesHtml: "<p>new</p><p>second</p>", tags: ["y"] });
    await ok(m, "update_task", { task: 1, project: "", cluster: "", due: "" });
    expect(m.get("tasks", 1)).toMatchObject({ projectId: null, project: "", due: "" });
    expect("clusterId" in m.get("tasks", 1)).toBe(false);
    expect(await bad(m, "update_task", { task: 1, colour: "red" })).toMatch(/no field "colour".*Its fields:.*due/);
    expect(await bad(m, "update_task", { task: 1, completed_at: "2026-01-01" })).toMatch(/kept by the app/);
    expect(await bad(m, "update_task", { task: 1, shared_with: ["Stranger"] })).toMatch(/Members: Owner, Robin Vale/);
    expect(await bad(m, "update_task", { task: 1, parent_task: 1 })).toMatch(/under itself/);
    expect(await bad(m, "update_task", { task: 1, repeat_rule: { interval: 2 } })).toMatch(/needs recurring/);
  });
  it("sets a project's custom fields, checked by their type", async () => {
    const m = memory({ tasks: [task({ id: 1, title: "A", projectId: 7 })], projects: [{ id: 7, name: "Website" }] }, { "customFields.listForProject": () => [{ id: 4, name: "Stage", type: "select", options: '["Draft","Live"]' }], "customFields.getValuesForTask": () => ({ "4": "Live" }) });
    await ok(m, "update_task", { task: 1, custom_fields: { stage: "live" } });
    expect(m.called.find((c) => c.path === "customFields.setValue")!.input).toEqual({ taskId: "1", fieldId: 4, value: "Live" });
    expect(await bad(m, "update_task", { task: 1, custom_fields: { stage: "lost" } })).toMatch(/one of: Draft, Live/);
    expect((await ok(m, "get_task", { task: 1 })).text).toMatch(/- Stage: Live/);
  });
});

describe("projects, clusters, portfolios, ideas, goals, notes", () => {
  it("creates a project, puts it in a cluster and a portfolio, and renames it everywhere", async () => {
    const m = memory();
    await ok(m, "create_item", { type: "project", fields: { name: "Website", description: "New site", due: "2027-01-31", status: "planned", milestones: ["Design", { label: "Launch", due: "2027-01-30" }], color: "#ff8800", quarter: "q1" } });
    const p = m.all("projects")[0];
    expect(p).toMatchObject({ name: "Website", desc: "New site", due: "2027-01-31", status: "Planned", quarter: "Q1", year: 2026, pct: 0, owner: "Owner", createdBy: "Owner", milestones: [{ id: 1, label: "Design", due: "", done: false }, { id: 2, label: "Launch", due: "2027-01-30", done: false }] });
    await ok(m, "create_item", { type: "portfolio", fields: { name: "2027", projects: ["Website"] } });
    await ok(m, "create_item", { type: "Cluster", fields: { name: "Marketing" } });
    await ok(m, "update_item", { type: "cluster", id: "Marketing", add: { projects: [p.id] } });
    expect(m.all("programs")[0]).toMatchObject({ name: "2027", projectIds: [p.id], status: "Active", icon: "📊" });
    expect(m.all("clusters")[0].projectIds).toEqual([p.id]);
    await ok(m, "create_task", { title: "Wireframe", project: "Website" });
    await ok(m, "update_item", { type: "project", id: p.id, fields: { name: "New website", progress: 40, due: "" } });
    expect(m.all("tasks")[0].project).toBe("New website");
    expect(m.get("projects", p.id)).toMatchObject({ pct: 40, pctManual: true, due: "TBD" });
    const g = (await ok(m, "get_item", { type: "project", id: p.id })).text;
    expect(g).toMatch(/progress: 40/); expect(g).toMatch(/tasks \(1\):\n- #\d+ Wireframe/);
    expect((await ok(m, "list_items", { type: "portfolio", where: { projects: "New website" } })).text).toMatch(/^1 portfolio:/);
    expect((await ok(m, "list_items", { type: "project", where: { status: "Active" } })).text).toMatch(/No project matches/);
  });
  it("moves an idea through its stages by the app's rules", async () => {
    const m = memory({ goals: [{ id: 9, title: "Launch" }] });
    await ok(m, "create_item", { type: "idea", fields: { title: "Podcast", idea_type: "content", ice_impact: 8, goal: "Launch", description: "Talk" } });
    const id = m.all("ideas")[0].id;
    expect(m.all("ideas")[0]).toMatchObject({ stage: "spark", spark_at: "2026-12-11T15:00:00.000Z", goal_id: 9, descriptionHtml: "<p>Talk</p>" });
    expect(await bad(m, "update_item", { type: "idea", id, fields: { verdict_outcome: "parked" } })).toMatch(/parked_review_date/);
    expect(await bad(m, "update_item", { type: "idea", id, fields: { ice_ease: 11 } })).toMatch(/1 up to 10/);
    await ok(m, "update_item", { type: "idea", id, fields: { verdict_outcome: "killed", kill_reason: "No time" } });
    expect(m.get("ideas", id)).toMatchObject({ stage: "verdict", verdict_outcome: "killed", verdict_at: "2026-12-11T15:00:00.000Z" });
  });
  it("sets a goal's fields, follows its milestones, and logs a check-in", async () => {
    const m = memory();
    await ok(m, "create_item", { type: "goal", fields: { title: "Run 10k", category: "Health", due: "2027-03-01", description: "Slowly", milestones: ["5k", "8k"], target_number: 10, unit: "km" } });
    const id = m.all("goals")[0].id;
    expect(m.get("goals", id)).toMatchObject({ dueDate: "2027-03-01", descriptionHtml: "<p>Slowly</p>", targetNumber: 10, unit: "km", pct: 0 });
    await ok(m, "update_item", { type: "goal", id, fields: { milestones: [{ label: "5k", done: true }, "8k"] } });
    expect(m.get("goals", id).pct).toBe(50);
    await ok(m, "goal_checkin", { goal: id, progress_note: "Ran 6k", percent: 60, next: "7k" });
    expect(m.get("goals", id)).toMatchObject({ pct: 60, pctManual: true });
    expect(m.get("goals", id).checkIns[0]).toMatchObject({ progress: "Ran 6k", next: "7k", pct: 60, date: "Dec 11, 2026" });
    expect(m.all("journal")[0]).toMatchObject({ type: "goal-checkin", date: TODAY });
  });
  it("changes a note without wiping pictures, and files it in a folder", async () => {
    const m = memory({ notes: [{ id: 1, title: "Trip", body: "x", bodyHtml: '<p>x</p><img src="/api/files/a">' }, { id: 2, title: "Plain", body: "old", bodyHtml: "<p>old</p>" }] });
    expect(await bad(m, "update_note", { note: 1, body: "gone" })).toMatch(/picture/);
    await ok(m, "update_note", { note: 1, add: { body: "more" } });
    expect(m.get("notes", 1).bodyHtml).toBe('<p>x</p><img src="/api/files/a"><p>more</p>');
    await ok(m, "update_note", { note: 2, body: "# New", starred: true, note_type: "decision", decision: { choice: "Go" } });
    expect(m.get("notes", 2)).toMatchObject({ body: "# New", bodyHtml: "", starred: true, favorite: true, noteType: "Decision", decision: { choice: "Go" } });
    await ok(m, "create_item", { type: "note_folder", fields: { name: "Travel" } });
    await ok(m, "update_item", { type: "note", id: 1, fields: { folder: "Travel" } });
    expect(m.get("notes", 1).folderId).toBe(1);
    expect((await ok(m, "get_note", { note: 1 })).text).toContain("folder: #1 Travel");
  });
});

describe("the rest of the app", () => {
  it("creates one of every stored type and reads it back", async () => {
    const m = memory({ tasks: [task({ id: 1, title: "T" })], "fin.categories": [{ id: "c1", name: "Food", kind: "expense", group: "Living" }], "fin.accounts": [] });
    const make: Record<string, any> = {
      habit: { title: "Read", cadence: "3x/week" }, journal: { title: "Friday", body: "Good day", diary: "Long **text**", date: "yesterday", sleep: 7.5 }, contact: { name: "Robin Vale, PMP", company: "Vale Ltd", email: "robin@vale.test" },
      deal: { name: "Vale renewal", stage: "Qualified", value: 5000 }, event: { title: "Review", date: "monday", start: "2pm", repeat: { freq: "weekly", count: 4 } }, mindmap: { title: "Plan", branches: [{ text: "A", children: ["a1"] }, "B"] },
      sheet: { title: "Costs", columns: ["Item", { name: "Price", type: "number" }], rows: [["Paint", 20], { cells: { item: "Brush", price: 5 } }] }, deck: { title: "Pitch", slides: [{ title: "Why", bullets: ["One", "Two"] }] },
      transaction: { payee: "Grocer", amount: -42.5, category: "Food" }, bill: { name: "Rent", amount: 900, due_day: 1 }, money_account: { name: "Cash", type: "cash", balance: 50 }, budget_category: { name: "Fun", budget: 100 }, savings_goal: { name: "Trip", target: 1000 }, income_stream: { name: "Salary", expected: 3000 }, investment: { name: "Fund", value: 10 }, payee_rule: { match: "grocer", category: "Food" },
    };
    for (const [type, fields] of Object.entries(make)) {
      const r = await ok(m, "create_item", { type, fields });
      const id = r.changed!.id;
      expect((await ok(m, "get_item", { type, id })).text).toContain(`#${id}`);
      expect((await ok(m, "list_items", { type })).text).toContain(`#${id}`);
    }
    expect(m.all("contacts")[0].name).toBe("Robin Vale"); // no credential suffix
    expect(m.all("opportunities")[0]).toMatchObject({ stage: "Qualified", status: "open", value: 5000 });
    expect(m.all("calGrid")[0]).toMatchObject({ dateStr: "2026-12-14", day: 0, start: "14:00", time: "14:00", end: "15:00", hour: 14, minute: 0, endHour: 15, rrule: { freq: "weekly", interval: 1, count: 4, byDay: [1] } });
    expect(m.all("mindmaps")[0].nodes).toHaveLength(4);
    expect(m.all("sheets")[0].rows.map((r: any) => Object.values(r.cells))).toEqual([["Paint", 20], ["Brush", 5]].map((r) => r.map((v) => expect.anything())));
    expect(m.all("decks")[0].slides[0].elements.length).toBe(2);
    expect(m.all("journal")[0]).toMatchObject({ date: "2026-12-10", diaryBody: "<p>Long <strong>text</strong></p>" });
    expect(m.all("fin.transactions")[0]).toMatchObject({ amount: -42.5, catId: "c1", date: TODAY });
    expect(m.find("fin.categories", "name", "Fun").budget).toBe(100);
  });
  it("edits single cells, closes a deal, moves an event and refuses outside calendars", async () => {
    const m = memory({ sheets: [{ id: 1, title: "S", columns: [{ id: 1, name: "Item", type: "text" }], rows: [{ id: 5, cells: { 1: "a" } }] }], opportunities: [{ id: 2, name: "D", stage: "Lead", status: "open" }, { id: 3, name: "X", stage: "Lead", source: "atlas" }], calGrid: [{ id: 4, title: "E", dateStr: TODAY, start: "09:00", end: "10:30" }, { id: 6, title: "Out", dateStr: TODAY, start: "09:00", end: "10:00", source: "microsoft", calName: "Work" }] });
    await ok(m, "update_item", { type: "sheet", id: 1, fields: { cells: [{ row: 5, column: "item", value: "b" }] }, add: { rows: [["c"]] } });
    expect(m.get("sheets", 1).rows.map((r: any) => r.cells[1])).toEqual(["b", "c"]);
    expect(await bad(m, "update_item", { type: "sheet", id: 1, fields: { cells: [{ row: 5, column: "Nope", value: "b" }] } })).toMatch(/Columns: Item/);
    await ok(m, "update_item", { type: "deal", id: 2, fields: { stage: "closed won" } });
    expect(m.get("opportunities", 2)).toMatchObject({ status: "won", wonAt: "2026-12-11T15:00:00.000Z" });
    expect(await bad(m, "update_item", { type: "deal", id: 3, fields: { value: 1 } })).toMatch(/Atlas/);
    await ok(m, "update_item", { type: "event", id: 4, fields: { start: "13:00" } });
    expect(m.get("calGrid", 4)).toMatchObject({ start: "13:00", end: "14:30", hour: 13 });
    expect(await bad(m, "update_item", { type: "event", id: 6, fields: { title: "Z" } })).toMatch(/Outlook/);
    expect(await bad(m, "delete_item", { type: "event", id: 6 })).toMatch(/Outlook/);
  });
  it("logs habits and works out the streak like the app", async () => {
    const m = memory({ habits: [{ id: 1, title: "Read", cadence: "Daily", completedDates: ["2026-12-09", "2026-12-10"] }] });
    expect((await ok(m, "log_habit", { habit: "read" })).text).toMatch(/Streak: 3/);
    expect(m.get("habits", 1)).toMatchObject({ doneToday: true, streak: 3 });
    expect((await ok(m, "log_habit", { habit: 1, date: "2026-12-09", action: "clear" })).text).toMatch(/Streak: 2/);
    expect(habitStreak({ cadence: "Weekdays", completedDates: ["2026-12-04", "2026-12-07"] }, "2026-12-08")).toBe(2); // the weekend doesn't break it
    expect(habitStreak({ cadence: "2x/week", completedDates: ["2026-11-30", "2026-12-02", "2026-12-07", "2026-12-08"] }, TODAY)).toBe(2);
    await bad(m, "log_habit", { habit: 1, date: "tomorrow" });
  });
  it("marks a bill paid without moving money, and keeps bank-kept facts", async () => {
    const bill = { id: "b1", name: "Power", amount: 80, freq: "monthly", dueDay: 10, catId: "c", active: true };
    const m = memory({ "fin.bills": [bill], "fin.accounts": [{ id: "a", name: "Cash", type: "cash", balance: 1 }] });
    expect((await ok(m, "pay_bill", { bill: "power" })).text).toMatch(/no money moved/i);
    expect(m.all("fin.transactions")).toEqual([expect.objectContaining({ amount: -80, recurringBillId: "b1", date: TODAY })]);
    const b = memory({ "fin.bills": [bill], "fin.accounts": [{ id: "a", name: "Bank", bankId: "SECRET-BANK-REF", balance: 1 }], "fin.transactions": [{ id: "t", payee: "POWER CO", amount: -82, date: "2026-12-09", bankTxId: "x" }] });
    expect((await ok(b, "pay_bill", { bill: "b1" })).text).toMatch(/Linked to the bank charge of 2026-12-09/);
    expect(b.all("fin.transactions")).toHaveLength(1);
    expect(await bad(b, "update_item", { type: "money_account", id: "a", fields: { balance: 5 } })).toMatch(/from the bank/);
    expect((await ok(b, "get_item", { type: "money_account", id: "a" })).text).not.toContain("SECRET-BANK-REF");
  });
  it("works with what lives in the app's own tables", async () => {
    const m = memory({ tasks: [task({ id: 1, title: "T" })] }, { "bookmarks.create": (b) => ({ id: 3, title: b.title }), "pm.bootstrap": () => ({ people: [], records: [{ id: 5, kind: "risk", title: "Late", data: { a: 1, _rev: 2 }, projectKey: "" }] }), "pm.recordUpsert": (r) => ({ id: r.id || 9, conflict: r.baseRev === 1 }), "timeEntries.running": () => ({ taskId: "1", startedAt: "2026-12-11T14:00:00Z" }), "automations.list": () => [{ id: 2, name: "R", enabled: 1 }] });
    expect((await ok(m, "create_item", { type: "bookmark", fields: { url: "example.test/a", title: "A" } })).text).toMatch(/#3/);
    expect(m.called.find((c) => c.path === "bookmarks.create")!.input.url).toBe("https://example.test/a");
    expect(await bad(m, "create_item", { type: "bookmark", fields: { url: "javascript:alert(1)" } })).toMatch(/web address/);
    await ok(m, "update_item", { type: "pm_record", id: 5, fields: { data: { b: 2 } } });
    expect(m.called.filter((c) => c.path === "pm.recordUpsert").pop()!.input).toMatchObject({ id: 5, kind: "risk", data: { a: 1, b: 2 }, baseRev: 2 });
    await ok(m, "delete_item", { type: "risk", id: 5 });
    expect(m.called.pop()!.path).toBe("pm.recordDelete");
    expect((await ok(m, "track_time", { action: "status" })).text).toMatch(/#1 T since/);
    await ok(m, "create_item", { type: "time_entry", fields: { task: 1, minutes: 30, started_at: "2026-12-11T09:00" } });
    expect(m.called.pop()!.input).toMatchObject({ taskId: "1", startedAt: "2026-12-11T14:00:00.000Z", durationMins: 30 });
    expect(await bad(m, "delete_item", { type: "automation", id: 2 })).toMatch(/Switch it off/);
    expect(localMoment("2026-07-01T09:00", "America/New_York")).toBe("2026-07-01T13:00:00.000Z");
  });
});

describe("deleting only ever goes to a trash", () => {
  it("takes a task, the tasks under it and its links, and puts them all back", async () => {
    const m = memory({
      tasks: [task({ id: 1, title: "Parent", linkedGoalId: 9 }), task({ id: 2, title: "Child", parentTaskId: "1" }), task({ id: 3, title: "After", predecessorIds: [1], linkedTaskIds: [1, 4] }), task({ id: 4, title: "Z", linkedGoalId: 9, status: "Done" })],
      goals: [{ id: 9, title: "G", pct: 50, linkedTaskIds: [1] }], notes: [{ id: 5, title: "N", linkedTaskIds: [1] }], calGrid: [{ id: 6, title: "Block", _planned: true, linkedTaskId: 1 }, { id: 7, title: "Keep", linkedTaskId: 1 }],
    });
    const before = JSON.stringify([m.all("tasks"), m.all("goals"), m.all("notes")].map((l) => l.sort((a, b) => a.id - b.id)));
    const r = await ok(m, "delete_item", { type: "task", id: 1 });
    expect(r.text).toMatch(/1 task under it went too/);
    expect(m.all("tasks").map((t) => t.id)).toEqual([3, 4]);
    expect(m.get("tasks", 3)).toMatchObject({ predecessorIds: [], linkedTaskIds: [4] });
    expect(m.get("notes", 5).linkedTaskIds).toEqual([]);
    expect(m.all("calGrid").map((e) => e.id)).toEqual([7]);
    expect(m.get("goals", 9).pct).toBe(100);
    expect((await ok(m, "list_items", { type: "trash" })).text).toMatch(/task "Parent"/);
    await ok(m, "restore_item", { id: m.all("coachTrash")[0].id });
    const sorted = (l: any[]) => l.sort((a, b) => a.id - b.id).map((t) => ({ ...t, linkedTaskIds: t.linkedTaskIds && [...t.linkedTaskIds].sort() }));
    expect(JSON.stringify([sorted(m.all("tasks")), sorted(m.all("goals")), sorted(m.all("notes"))])).toBe(JSON.stringify(JSON.parse(before).map(sorted)));
    expect(m.all("calGrid")).toHaveLength(2);
    expect(m.all("coachTrash")).toHaveLength(0);
  });
  it("leaves a project's tasks in place and gives them back on restore", async () => {
    const m = memory({ projects: [{ id: 7, name: "Web" }], programs: [{ id: 1, name: "P", projectIds: [7, 8] }], tasks: [task({ id: 1, title: "T", projectId: 7, project: "Web" })] });
    await ok(m, "delete_item", { type: "project", id: 7 });
    expect(m.get("tasks", 1)).toMatchObject({ projectId: null, project: "" });
    expect(m.get("programs", 1).projectIds).toEqual([8]);
    await ok(m, "restore_item", { id: m.all("coachTrash")[0].id });
    expect(m.get("tasks", 1)).toMatchObject({ projectId: 7, project: "Web" });
    expect(m.get("programs", 1).projectIds).toEqual([8, 7]);
  });
  it("never pushes older trash out, never deletes what has no trash, and needs a clear match", async () => {
    const m = memory({ ideas: [{ id: 1, title: "Alpha one" }, { id: 2, title: "Alpha two" }], noteFolders: [{ id: 1, name: "F" }], coachTrash: Array.from({ length: TRASH_MAX }, (_x, i) => ({ id: `ct_${i}`, ent: "idea", item: {} })) });
    expect(await bad(m, "delete_item", { type: "idea", id: 1 })).toMatch(/trash is full/);
    expect(await bad(m, "delete_item", { type: "idea", id: "alpha" })).toMatch(/Several/);
    expect(await bad(m, "delete_item", { type: "note_folder", id: 1 })).toMatch(/only be deleted in the app/);
    expect(m.all("ideas")).toHaveLength(2);
    expect(m.all("coachTrash")).toHaveLength(TRASH_MAX);
  });
  it("saves nothing when the item changed on a device meanwhile", async () => {
    const m = memory({ projects: [{ id: 7, name: "Web" }], goals: [{ id: 9, title: "G" }] });
    const read = m.data.read;
    let edits = 0;
    m.data.read = async (k) => { const r = await read(k); if (k === "projects") m.set("projects", { id: 7, name: `Web (phone ${++edits})` }); return r; };
    expect(await bad(m, "update_item", { type: "project", id: 7, fields: { status: "Completed" } })).toMatch(/changed on one of your devices/);
    expect(await bad(m, "delete_item", { type: "project", id: 7 })).toMatch(/changed on one of your devices/);
    m.data.read = read;
    expect(m.get("projects", 7)).toEqual({ id: 7, name: `Web (phone ${edits})` });
    expect(m.all("coachTrash")).toHaveLength(0);
  });
});

describe("the field list itself", () => {
  it("has one name per field and describes every type", async () => {
    const m = memory();
    for (const t of TYPES) {
      const names = Object.entries(t.fields).map(([k, f]) => norm(publicName(k, f)));
      expect(new Set(names).size, t.type).toBe(names.length);
      expect(t.line.every((l) => names.includes(norm(l))), `${t.type} line`).toBe(true);
      expect((await ok(m, "describe_fields", { type: t.type })).text).toContain("Fields:");
    }
    expect(await bad(m, "describe_fields", { type: "settings" })).toMatch(/Types: task, note/);
    expect(await bad(m, "list_items", { type: "mail" })).toMatch(/isn't something LevelUp keeps/);
  });
  it("holds what the app prints unescaped to safe shapes", async () => {
    const m = memory();
    for (const fields of [{ name: "P", icon: '"><img>' }, { name: "P", color: 'red" onload="x' }, { name: "P", owner: "<b>x</b>" }, { name: "P", status: "Odd" }]) await bad(m, "create_item", { type: "project", fields });
    expect(m.all("projects")).toHaveLength(0);
  });
});

describe("calendars (build -328)", () => {
  const accounts = { accounts: [{ slot: "microsoft", email: "jordan@work.test", can: { calendar: true } }, { slot: "google", email: "jordan@gmail.test", can: { calendar: true } }, { slot: "google2", email: "old@gmail.test", can: { calendar: false } }] };
  const row = (o: any) => ({ id: "ms:1", source: "microsoft", acct: "microsoft", calKey: "microsoft", calName: "jordan@work.test", extId: "X1", editable: true, title: "Standup", dateStr: "2026-12-14", start: "10:00", end: "10:30", time: "10:00", hour: 10, endHour: 11, isAllDay: 0, desc: "", ...o });
  const write = (answer: any) => ({ "oauthSync.accounts": () => accounts, "oauthSync.calendarWrite": (i: any) => (typeof answer === "function" ? answer(i) : answer) });

  it("adds to the calendar asked for, with the id the next pull would give it", async () => {
    const m = memory({}, write({ ok: true, id: "jordan@gmail.test|abc", webLink: null }));
    const r = await ok(m, "create_event", { title: "Away", date: "2026-12-21", end_date: "2026-12-23", all_day: true, calendar: "google" });
    const sent = m.called.find((c) => c.path === "oauthSync.calendarWrite")!.input;
    expect(sent).toMatchObject({ provider: "google", op: "create", timeZone: "America/New_York", event: { title: "Away", start: "2026-12-21T00:00:00", end: "2026-12-24T00:00:00", isAllDay: true } });
    const [e] = m.all("calGrid"); let h = 0x811c9dc5; for (const c of "jordan@gmail.test|abc") h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
    expect(e).toMatchObject({ id: "google:" + (h >>> 0).toString(16), source: "google", acct: "google", calKey: "google", spanDays: 3, editable: true }); expect(r.text).toMatch(/Nobody was invited/);
    expect((await ok(m, "calendar", { from: "2026-12-21", to: "2026-12-24" })).text).toMatch(/12-23 \(wed\):[^]*all day: Away \(continued\)[^]*12-24 \(thu\): nothing/i);
    expect(await bad(m, "create_event", { title: "x", date: "today", calendar: "old@gmail.test" })).toMatch(/isn't connected/);
    expect(await bad(m, "create_event", { title: "x", date: "today", calendar: "outlook", attendees: ["Pat"] })).toMatch(/never invites/);
    expect(m.all("calGrid")).toHaveLength(1);
  });
  it("moves and deletes at the provider first, and leaves the row alone when refused", async () => {
    let answer: any = { ok: true };
    const m = memory({ calGrid: [row({}), row({ id: "ms:2", extId: "X2", editable: false, title: "Board" }), row({ id: "ms:3", extId: "X3", title: "Night", start: "22:00", end: "02:00", spanMins: 240 }), row({ id: "ms:4", extId: "X4", title: "Long", desc: "z".repeat(255) })] }, write(() => { if (answer instanceof Error) throw answer; return answer; }));
    const sends = () => m.called.filter((c) => c.path === "oauthSync.calendarWrite");
    await ok(m, "update_event", { event: "ms:1", date: "2026-12-15", start: "15:00" });
    expect(sends()[0].input).toMatchObject({ op: "update", extId: "X1", event: { start: "2026-12-15T15:00:00", end: "2026-12-15T15:30:00" } }); expect(m.get("calGrid", "ms:1")).toMatchObject({ dateStr: "2026-12-15", start: "15:00", end: "15:30", hour: 15 });
    await ok(m, "update_event", { event: "ms:3", start: "23:00" });
    expect(sends()[1].input.event).toMatchObject({ start: "2026-12-14T23:00:00", end: "2026-12-15T03:00:00" });
    await ok(m, "update_event", { event: "ms:1", color: "#3b82f6" }); expect(sends()).toHaveLength(2); // LevelUp's own field
    for (const [args, why] of [[{ event: "ms:2", start: "09:00" }, /meeting with other people/], [{ event: "ms:1", attendees: ["Pat"] }, /Guests are added/], [{ event: "ms:1", repeat: { freq: "daily" } }, /repeats is changed/], [{ event: "ms:4", description: "new" }, /only the start of that description/], [{ event: "ms:1", calendar: "google" }, /only when a calendar event is created/]] as const) expect(await bad(m, "update_event", args)).toMatch(why);
    expect(await bad(m, "delete_event", { event: "ms:2" })).toMatch(/Cancel or decline it in Outlook/); expect(sends()).toHaveLength(2);
    answer = new Error("timeout"); const before = m.get("calGrid", "ms:1");
    expect(await bad(m, "update_event", { event: "ms:1", start: "08:00" })).toMatch(/can't tell whether/); expect(m.get("calGrid", "ms:1")).toEqual(before);
    answer = { ok: false, status: 500, error: "500 <secret>" }; expect(await bad(m, "delete_event", { event: "ms:1" })).toMatch(/didn't accept it \(answer 500\)/);
    answer = { ok: false, gone: true }; expect(await bad(m, "update_event", { event: "ms:1", start: "08:00" })).toMatch(/no longer exists/); expect(m.get("calGrid", "ms:1")).toBeUndefined();
    answer = { ok: true }; expect((await ok(m, "delete_event", { event: "ms:3" })).text).toMatch(/Deleted Items/); expect(m.get("calGrid", "ms:3")).toBeUndefined(); expect(m.all("coachTrash")).toHaveLength(0);
  });
  it("finds free time around every event, late ones and tasks included", async () => {
    const m = memory({ calGrid: [row({ dateStr: "2026-12-14", start: "09:00", end: "10:30" }), row({ id: "ms:2", extId: "X2", dateStr: "2026-12-13", start: "22:00", end: "09:30", spanMins: 690, title: "Flight" }), { id: 5, title: "Holiday", dateStr: "2026-12-15", isAllDay: 1 }], tasks: [task({ id: 1, title: "Call", due: "2026-12-14", startTime: "13:00", estimatedMins: 60 })] });
    const t = (await ok(m, "free_time", { from: "2026-12-12", to: "2026-12-15", minutes: 45 })).text;
    expect(t).toMatch(/2026-12-14 \(Mon\): 10:30–13:00, 14:00–17:00\n/); expect(t).toMatch(/2026-12-15 \(Tue\): 09:00–17:00 · all day: Holiday/); expect(t).not.toMatch(/12-12|12-13/);
    expect((await ok(m, "free_time", { from: "today", to: "today" })).text).toMatch(/2026-12-11 \(Fri\): 10:00–17:00/); // it is 10:00 now
  });
});
