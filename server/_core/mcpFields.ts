/**
 * LevelUp's objects for Claude (build -327): one list of every object the owner's connector can work with
 * and every field each one has, as the app itself stores them (the app's own forms: app-part2.js doFASave,
 * app-1-core.js saveItem, app-agent.js). mcpObjects.ts does the reading and writing.
 *
 * A field's name for Claude is its stored name in snake_case without "Id(s)" (linkedTaskIds → linked_tasks)
 * unless `n` says otherwise; the stored name is accepted too. Kinds decide how a value is checked:
 *   text / md (Markdown; `html` = the stored HTML twin) / day / time / when / int / num / bool / pick / tags /
 *   ref / refs (an item's id or name) / people (workspace members) / color / icon / url / json / ro (kept by the app)
 * Anything the app prints without escaping (icons, colours, choices) is held to a safe shape here.
 */
import { NOTE_TYPES, PRIORITIES, RECURRING, TASK_STATUSES, type DataKind } from "./mcpBase";

export type Kind = "text" | "md" | "day" | "time" | "when" | "int" | "num" | "bool" | "pick" | "tags" | "days" | "ref" | "refs" | "people" | "color" | "icon" | "url" | "json" | "ro";
export interface Field {
  k: Kind;
  d?: string;
  /** the name Claude sees, when the automatic one isn't clear */
  n?: string;
  as?: string[];
  of?: readonly string[];
  /** a pick that also takes other short text */
  loose?: boolean;
  /** what a ref / refs points at */
  to?: string;
  min?: number;
  max?: number;
  /** stored HTML twin of an md field; "self" = the field itself is HTML */
  html?: string;
  /** how a json value is checked (mcpObjects SHAPES) */
  shape?: string;
  /** only when creating */
  createOnly?: boolean;
  /** not stored under this name: handled in mcpObjects */
  virtual?: boolean;
}
export interface TypeDef {
  type: string;
  label: string;
  as?: string[];
  /** where it is stored; none = the app's own procedures (mcpObjects TABLES) */
  kind?: DataKind;
  title: string;
  about: string;
  fields: Record<string, Field>;
  /** shown on a list line */
  line: string[];
  /** the day from / to filter on */
  day?: string;
  /** its name in the app's own trash; none = can't be deleted from here */
  trash?: string;
  /** text ids (Money) */
  textId?: boolean;
  fresh?: Record<string, unknown>;
}

const T = (d?: string, max = 300, o: Partial<Field> = {}): Field => ({ k: "text", d, max, ...o });
const MD = (d: string, html?: string, o: Partial<Field> = {}): Field => ({ k: "md", d, html, max: 200000, ...o });
const PICK = (of: readonly string[], d?: string, o: Partial<Field> = {}): Field => ({ k: "pick", of, d, ...o });
const REF = (to: string, d?: string, o: Partial<Field> = {}): Field => ({ k: "ref", to, d, ...o });
const REFS = (to: string, d?: string, o: Partial<Field> = {}): Field => ({ k: "refs", to, d, ...o });
const RO = (d?: string, o: Partial<Field> = {}): Field => ({ k: "ro", d, ...o });
const DAY = (d?: string, o: Partial<Field> = {}): Field => ({ k: "day", d, ...o });
const BOOL = (d?: string, o: Partial<Field> = {}): Field => ({ k: "bool", d, ...o });
const NUM = (d?: string, o: Partial<Field> = {}): Field => ({ k: "num", d, ...o });
const INT = (d?: string, o: Partial<Field> = {}): Field => ({ k: "int", d, min: 0, ...o });
const JSONF = (shape: string, d: string, o: Partial<Field> = {}): Field => ({ k: "json", shape, d, ...o });
const TAGS: Field = { k: "tags", d: "List of words" };
const COLOR: Field = { k: "color", d: "#rrggbb" };
const ICON: Field = { k: "icon", d: "One emoji" };
const QUARTER = PICK(["Q1", "Q2", "Q3", "Q4"], "'' for the whole year");
const SCOPE = JSONF("scope", "{personal: true|false, business: true|false}");
const MADE = { createdBy: RO(), createdAt: RO(), updatedAt: RO() };
const PEOPLE: Field = { k: "people", n: "shared_with", as: ["assignees", "assigned_to"], d: "Workspace members by name, the main one first; they can then see it. [] stops sharing" };
const SHARE_ALL = { shareAll: BOOL("Every member of the workspace can see it"), shareMode: PICK(["view", "edit"], "What the people it is shared with may do") };
const LINKS = (not: string): Record<string, Field> => {
  const all: Record<string, Field> = { linkedProjectIds: REFS("project"), linkedGoalIds: REFS("goal"), linkedTaskIds: REFS("task"), linkedNoteIds: REFS("note"), linkedJournalIds: REFS("journal", "", { n: "linked_journal_entries" }), linkedBookmarkIds: REFS("bookmark", "Bookmark ids") };
  delete all[not];
  return all;
};

export const TYPES: TypeDef[] = [
  {
    type: "task", label: "task", kind: "tasks", title: "title", trash: "task", day: "due", as: ["tasks", "todo"],
    about: "A to-do. Use create_task / update_task and the subtask tools; everything here works for tasks too.",
    line: ["due", "priority", "status", "project"],
    fields: {
      title: T("What to do"), notes: MD("Details, in Markdown", "notesHtml", { max: 20000, as: ["description"] }), due: DAY("Due day"), startDate: DAY("First day"),
      priority: PICK(PRIORITIES, "", {}), status: PICK(TASK_STATUSES), myDay: BOOL("In My Day"),
      projectId: REF("project"), clusterId: REF("cluster", "The group on the Tasks page"), linkedGoalId: REF("goal", "", { n: "goal", as: ["linked_goal"] }), parentTaskId: REF("task", "Makes this a task under another task"),
      tags: TAGS, startTime: { k: "time", d: "HH:MM or 3pm" }, endTime: { k: "time", d: "HH:MM or 3pm" },
      estimatedMins: INT("Minutes planned", { n: "estimated_minutes", max: 100000 }), actualMins: INT("Minutes it really took", { n: "actual_minutes", max: 100000 }),
      energy: PICK(["high", "medium", "low"]), context: T("Such as Deep Work, Calls, @computer", 60, { k: "pick", loose: true, of: [] }), location: PICK(["Anywhere", "Home", "Office", "Errands", "Online"], "", { loose: true }),
      smartList: PICK(["Task Intake", "Do Next", "Calendar", "Delegated", "Snoozed", "Someday", "Done"]), pi: PICK(["Process", "Immersive"], "Process or Immersive work"),
      recurring: PICK(RECURRING, "How it repeats"), recurrenceRule: JSONF("repeat", "Finer repeat: {interval, by_day: [0-6, 0 = Sunday], until, count}", { n: "repeat_rule" }),
      assignees: PEOPLE, delegatedTo: T("Who it is delegated to", 120), snoozeUntil: DAY("Hidden until this day"), reminder: { k: "when", d: "YYYY-MM-DDTHH:MM" },
      isWorkTask: BOOL("Work rather than personal", { n: "is_work" }), scope: SCOPE, titleColor: COLOR, sortOrder: NUM("Place in hand-sorted lists"),
      predecessorIds: REFS("task", "Tasks this one waits on", { n: "waits_on" }), blockedBy: REF("task", "The task blocking this one"), linkedOpportunityId: REF("deal", "", { n: "deal", as: ["linked_opportunity"] }), ...LINKS(""),
      subtasks: JSONF("subtasks", "Checklist: strings or {title, description, done}. Later changes use the subtask tools", { createOnly: true }),
      comment: T("Adds a comment to the task", 4000, { virtual: true }), customFields: JSONF("plain", "Values of the project's custom fields: {field name: value}", { virtual: true }),
      comments: RO("Comments and activity"), completedAt: RO(), reviewedAt: RO(), timeSpent: RO("Seconds on the task's timer"), source: RO(), ...MADE,
    },
  },
  {
    type: "note", label: "note", kind: "notes", title: "title", trash: "note", day: "updatedAt", as: ["notes"],
    about: "A note. The body is Markdown; [[Title]] links to another note.",
    line: ["note_type", "tags", "updated_at"],
    fresh: { bodyHtml: "", noteType: "Note", para: "Resource", source: "Claude", sourceUrl: "", readingStatus: "Inbox", favorite: false, starred: false, tags: [], scope: { personal: false, business: false }, linkedTaskIds: [], linkedProjectIds: [] },
    fields: {
      title: T(), body: MD("The whole text, in Markdown; add: {body: …} adds to the end instead", "bodyHtml", { as: ["text", "content"] }), noteType: PICK([...NOTE_TYPES, "Literature", "Reading Highlight", "Web Clip", "Permanent", "Index / MOC", "Journal"]),
      tags: TAGS, folderId: REF("note_folder"), para: PICK(["Project", "Area", "Resource", "Archive"]), starred: BOOL("In Favorites", { as: ["favorite"] }), pinned: BOOL(), archived: BOOL(),
      source: T("", 120), sourceUrl: { k: "url" }, readingStatus: PICK(["Inbox", "To Read", "Reading", "Read", "Reference"]), icon: ICON, color: COLOR, titleColor: COLOR, scope: SCOPE,
      meeting: JSONF("meeting", "For a Meeting note: {datetime, attendees}"), decision: JSONF("decision", "For a Decision note: {context, choice, rationale, expectedOutcome, reviewDate, actualOutcome}"),
      assignees: PEOPLE, ...SHARE_ALL, ...LINKS(""), ...MADE,
    },
  },
  {
    type: "project", label: "project", kind: "projects", title: "name", trash: "project", day: "due", as: ["projects"],
    about: "A project: tasks point at it. Portfolios and clusters hold projects.",
    line: ["status", "due", "progress", "owner"],
    fresh: { desc: "", status: "Active", area: "", owner: "", color: "#3B82F6", startDate: "", due: "TBD", quarter: "", kanbanAxis: "Status", pct: 0, tags: [], scope: { personal: false, business: false }, milestones: [], linkedGoalIds: [] },
    fields: {
      name: T("", 200, { as: ["title"] }), desc: T("What it is", 20000, { n: "description" }), status: PICK(["Planned", "Active", "On Hold", "Completed", "Archived"]), startDate: DAY(), due: DAY("Target day"),
      pct: INT("Progress 0-100; setting it stops the automatic progress", { n: "progress", max: 100 }), pctManual: BOOL("false = progress follows the tasks again", { n: "progress_manual" }),
      owner: T("", 120, { k: "pick", loose: true, of: [] }), area: T("", 120, { k: "pick", loose: true, of: [] }), quarter: QUARTER, year: INT("", { min: 1990, max: 2100 }), kanbanAxis: PICK(["Status", "Smart List", "Context", "Assignee"], "How its board is split"),
      milestones: JSONF("milestones", "The whole list: [{label, due, done}]"), linkedGoalIds: REFS("goal"), tags: TAGS, icon: ICON, color: COLOR, pinned: BOOL(), archived: BOOL(), scope: SCOPE, sortOrder: NUM(), assignees: PEOPLE, ...SHARE_ALL, archivedAt: RO(), ...MADE,
    },
  },
  {
    type: "cluster", label: "cluster", kind: "clusters", title: "name", trash: "cluster", as: ["clusters"],
    about: "A group on the Tasks page. It holds whole projects (projects) and single tasks (set cluster on the task).",
    line: ["owner", "projects"],
    fresh: { icon: "📁", color: "#3B82F6", owner: "", collaborators: [], projectIds: [], pct: 0 },
    fields: { name: T("", 120, { as: ["title"] }), icon: ICON, color: COLOR, owner: T("", 120, { k: "pick", loose: true, of: [] }), collaborators: { k: "tags", d: "Names" }, projectIds: REFS("project"), pct: RO("Progress"), createdAt: RO() },
  },
  {
    type: "portfolio", label: "portfolio", kind: "programs", title: "name", trash: "program", as: ["portfolios", "program", "programs"],
    about: "A portfolio (called a program in some places of the app): a set of projects.",
    line: ["status", "owner", "projects"],
    fresh: { icon: "📊", color: "#1f6feb", owner: "", status: "Active", description: "", projectIds: [] },
    fields: { name: T("", 200, { as: ["title"] }), description: T("", 20000), status: PICK(["Active", "Paused", "Completed"]), owner: T("", 120, { k: "pick", loose: true, of: [] }), projectIds: REFS("project"), icon: ICON, color: COLOR, assignees: PEOPLE, ...SHARE_ALL, createdAt: RO() },
  },
  {
    type: "idea", label: "idea", kind: "ideas", title: "title", trash: "idea", as: ["ideas"],
    about: "An idea moving from spark through develop and stress_test to a verdict (promoted, parked or killed).",
    line: ["stage", "idea_type", "verdict_outcome"],
    fresh: { description: "", idea_type: "general", stage: "spark", goal_id: null, ice_impact: 5, ice_confidence: 5, ice_ease: 5, ai_ice_impact: null, ai_ice_confidence: null, ai_ice_ease: null, ai_ice_rationale: null, kill_reason: null, parked_review_date: null, promoted_project_id: null, verdict_outcome: null, develop_at: null, stress_test_at: null, verdict_at: null, answers: [], collaborators: [], comments: [], votes: [], checkIns: [] },
    fields: {
      title: T(), description: MD("", "descriptionHtml", { max: 20000 }), idea_type: PICK(["general", "tool_to_build", "business", "content", "process"]), stage: PICK(["spark", "develop", "stress_test", "verdict"]),
      verdict_outcome: PICK(["promoted", "parked", "killed"], "Moves the idea to verdict"), kill_reason: T("Needed to kill it", 4000), parked_review_date: DAY("Needed to park it: when to look again"), promoted_project_id: REF("project", "The project it became"),
      goal_id: REF("goal"), ice_impact: INT("1-10", { min: 1, max: 10 }), ice_confidence: INT("1-10", { min: 1, max: 10 }), ice_ease: INT("1-10", { min: 1, max: 10 }), tags: TAGS,
      answers: JSONF("answers", "Answers to the stage questions, kept by stage + question_key: [{stage, question_key, body}]"), comments: RO(), votes: RO(), spark_at: RO(), develop_at: RO(), stress_test_at: RO(), verdict_at: RO(), ...MADE,
    },
  },
  {
    type: "goal", label: "goal", kind: "goals", title: "title", trash: "goal", day: "dueDate", as: ["goals"],
    about: "A goal. Progress follows its linked tasks and milestones unless progress is set by hand. goal_checkin logs progress.",
    line: ["progress", "status", "due_date", "category"],
    fresh: { icon: "🎯", category: "Work", status: "Active", quarter: "", startDate: "", dueDate: "", targetMetric: "", targetNumber: 0, currentValue: 0, unit: "", area: "", target: "", descriptionHtml: "", pct: 0, tags: [], scope: { personal: false, business: false }, reflections: [], linkedTaskIds: [], milestones: [] },
    fields: {
      title: T(), descriptionHtml: MD("", "self", { n: "description", max: 20000 }), category: PICK(["Work", "Learning", "Health", "Personal Brand", "Finance", "Personal"], "", { loose: true }), status: PICK(["Active", "On Hold", "Paused", "Completed", "Dropped"]),
      startDate: DAY(), dueDate: DAY("Target day", { as: ["due"] }), quarter: QUARTER, year: INT("", { min: 1990, max: 2100 }), pct: INT("0-100; setting it stops the automatic progress", { n: "progress", max: 100 }), pctManual: BOOL("false = progress follows tasks and milestones again", { n: "progress_manual" }),
      target: T("What reaching it looks like", 300), targetMetric: T("What is measured", 300), targetNumber: NUM(), currentValue: NUM(), unit: T("", 40, { k: "pick", loose: true, of: [] }), area: T("", 120, { k: "pick", loose: true, of: [] }),
      milestones: JSONF("milestones", "The whole list: [{label, due, done}]"), reflections: JSONF("reflections", "The whole list: [{date, note}]"), linkedTaskIds: REFS("task"), linkedProjectIds: REFS("project"), tags: TAGS, icon: ICON, scope: SCOPE,
      checkIns: RO("Logged with goal_checkin"), lastTouchedAt: RO(), ...MADE,
    },
  },
  {
    type: "habit", label: "habit", kind: "habits", title: "title", trash: "habit", as: ["habits"],
    about: "A habit. log_habit marks days done or skipped; the streak is worked out.",
    line: ["cadence", "streak", "status"],
    fresh: { notes: "", icon: "✅", category: "Health", status: "Active", cadence: "Daily", customDays: [], targetCount: 1, targetTime: "", reminderEnabled: false, reminderTime: "", linkedTaskId: null, streak: 0, doneToday: false, completedDates: [], skippedDates: [], tags: [], scope: { personal: false, business: false } },
    fields: {
      title: T("", 200), notes: T("", 4000), cadence: PICK(["Daily", "Weekdays", "Weekends", "Weekly", "2x/week", "3x/week", "4x/week", "5x/week", "6x/week", "Custom"]), customDays: JSONF("weekdays", "For Custom: [\"Mon\", \"Wed\"]"), category: PICK(["Health", "Mind", "Mindfulness", "Work", "Learning", "Personal", "Custom"], "", { loose: true }),
      status: PICK(["Active", "Paused", "Archived"]), targetCount: INT("Times a day", { min: 1, max: 100 }), targetTime: { k: "time" }, startedOn: DAY(), reminderEnabled: BOOL(), reminderTime: { k: "time" }, linkedTaskId: REF("task"), icon: ICON, tags: TAGS, scope: SCOPE,
      completedDates: RO("Days done: use log_habit"), skippedDates: RO("Days skipped: use log_habit"), streak: RO(), doneToday: RO(), ...MADE,
    },
  },
  {
    type: "journal", label: "journal entry", kind: "journal", title: "title", trash: "journal", day: "date", as: ["journal_entry", "journal_entries"],
    about: "A journal entry.",
    line: ["date", "mood", "energy"],
    fresh: { mood: "😊", energy: "medium", body: "", diaryBody: "", prompts: { focused: "", energizing: "", learned: "" }, highlights: "", challenges: "", gratitude: "", sleep: null, exercise: "", tags: [], scope: { personal: false, business: false } },
    fields: {
      title: T(), date: DAY("The day it is about"), body: T("The entry", 200000), diaryBody: MD("The longer diary text, in Markdown", "self", { n: "diary" }), mood: ICON, energy: PICK(["low", "medium", "high"]), highlights: T("", 20000), challenges: T("", 20000), gratitude: T("", 20000),
      prompts: JSONF("prompts", "{focused, energizing, learned}"), sleep: NUM("Hours", { min: 0, max: 24 }), exercise: PICK(["yes", "no"]), tags: TAGS, scope: SCOPE, ...LINKS(""), type: RO(), ...MADE,
    },
  },
  {
    type: "contact", label: "contact", kind: "contacts", title: "name", trash: "contact", as: ["contacts", "person"],
    about: "A contact. Names carry no credential suffixes (PMP, MBA).",
    line: ["job_title", "company", "email"],
    fresh: { title: "", company: "", email: "", phone: "", linkedin: "", location: "", tags: [], notes: "", enriched: false, enrichedAt: null },
    fields: { name: T("", 200), title: T("Job title", 200, { n: "job_title" }), company: T("", 200), email: T("", 320), phone: T("", 60), linkedin: { k: "url" }, twitter: T("", 200), location: T("", 200), department: T("", 200), seniority: T("", 120), industry: T("", 200), companySize: T("", 60), tags: TAGS, notes: T("", 20000), enrichedAt: RO() },
  },
  {
    type: "deal", label: "deal", kind: "opportunities", title: "name", trash: "opportunity", day: "closeDate", as: ["deals", "opportunity", "opportunities"],
    about: "A sales deal on the Pipeline page. A deal that comes from Atlas is changed in Atlas.",
    line: ["stage", "value", "account_name", "close_date"],
    fresh: { accountName: "", stage: "Lead", value: 0, probability: null, closeDate: "", owner: "", contact: "", notes: "", status: "open", linkedTaskIds: [], source: "manual" },
    fields: {
      name: T("", 200, { as: ["title"] }), accountName: T("The customer", 200), stage: PICK(["Lead", "Qualified", "Proposal", "Negotiation", "On-Hold", "Closed Won", "Closed Lost"]), value: NUM("Dollars", { min: 0 }), probability: INT("Percent; '' = the stage's own", { max: 100 }), closeDate: DAY(),
      owner: T("", 120, { k: "pick", loose: true, of: [] }), contact: T("", 200), notes: T("", 20000), linkedTaskIds: REFS("task"), status: RO("open, won or lost: follows the stage"), wonAt: RO(), lostAt: RO(), source: RO(), ...MADE,
    },
  },
  {
    type: "event", label: "calendar event", kind: "calGrid", title: "title", trash: "event", day: "dateStr", as: ["events", "calendar_event"],
    about: "An event on LevelUp's own calendar or on a connected Outlook / Google one, where a change here is made too. Meetings with other guests can be read but are changed in Outlook or Google, and nobody is ever invited from here.",
    line: ["date", "start", "end", "location", "calendar"],
    fresh: { color: "var(--ac)", location: "", attendees: [], desc: "" },
    fields: {
      title: T("", 300), dateStr: DAY("", { n: "date" }), start: { k: "time" }, end: { k: "time" }, isAllDay: BOOL("", { n: "all_day" }), endDate: DAY("Last day of an all-day event that runs over several", { n: "end_date", virtual: true }), location: T("", 300), attendees: { k: "tags", d: "Names (nobody is invited)" }, desc: T("", 20000, { n: "description" }), color: COLOR,
      rrule: JSONF("rrule", "Repeat: {freq: daily|weekdays|weekly|monthly|yearly, interval, by_day: [0-6, 0 = Sunday], until, count}; null stops it. A change here is for the whole series", { n: "repeat" }), linkedTaskId: REF("task"), calName: T("Which calendar a new event goes on: LevelUp (the default) or a connected account's address. The calendar tool names them", 200, { n: "calendar", createOnly: true }), spanDays: RO("How many days it runs", { n: "days" }), editable: RO("For an outside event: whether it can be changed from here", { n: "can_change" }), source: RO(),
    },
  },
  {
    type: "mindmap", label: "mind map", kind: "mindmaps", title: "title", trash: "mindmap", as: ["mindmaps", "mind_map", "mind_maps"],
    about: "A mind map: nodes joined by edges. Create one from branches; after that change nodes and edges.",
    line: ["updated_at"],
    fresh: { icon: "🧠", layout: "free" },
    fields: {
      title: T("", 200), icon: ICON, branches: JSONF("branches", "The map as an outline, laid out for you: [{text, children: [text]}]", { createOnly: true, virtual: true }), nodes: JSONF("nodes", "The whole list: [{id, text, x, y, color, description}]. Keep the ids; leave out a node to take it off"), edges: JSONF("edges", "The whole list: [{from, to}] by node id"), assignees: PEOPLE, ...SHARE_ALL, ...MADE,
    },
  },
  {
    type: "sheet", label: "sheet", kind: "sheets", title: "title", trash: "sheet", as: ["sheets", "spreadsheet"],
    about: "A sheet: typed columns and rows. Use cells to change single cells and add: {rows: …} to add rows.",
    line: ["updated_at"],
    fresh: { icon: "📊", color: "#3b82f6", theme: { density: "comfortable", striped: true, gridlines: true, headerStyle: "accent" }, columns: [], rows: [] },
    fields: {
      title: T("", 200), icon: ICON, color: COLOR, columns: JSONF("columns", "The whole list: [{id, name, type: text|number|date|select|checkbox|person|progress|rating, options, width}]. Keep the ids: cells follow them"), rows: JSONF("rows", "The whole list: each a list of values in column order, or {id, cells: {column name: value}}"),
      cells: JSONF("cells", "Single cells to change: [{row: row id, column: name, value}]", { virtual: true }), assignees: PEOPLE, ...SHARE_ALL, ...MADE,
    },
  },
  {
    type: "deck", label: "slide deck", kind: "decks", title: "title", trash: "deck", as: ["decks", "slides", "presentation"],
    about: "A slide deck. Positions and sizes are percents of the slide.",
    line: ["updated_at"],
    fresh: { icon: "🖼", color: "#3b82f6", theme: { bg: "#ffffff", accent: "#3b82f6" }, slides: [] },
    fields: { title: T("", 200), icon: ICON, color: COLOR, slides: JSONF("slides", "The whole list: {title, bullets: [text], text} for a simple slide, or {id, bg, elements: [{type: text|bullets|metric|shape, x, y, w, h, text, fontSize, …}]}. add: {slides: …} adds to the end"), assignees: PEOPLE, ...SHARE_ALL, ...MADE },
  },
  {
    type: "note_folder", label: "note folder", kind: "noteFolders", title: "name", as: ["folder", "folders", "note_folders"],
    about: "A folder on the Notes page. Put a note in one with the note's folder field.",
    line: ["parent"],
    fresh: { icon: "📁", color: "#3b82f6", parentId: null },
    fields: { name: T("", 120, { as: ["title"] }), icon: ICON, color: COLOR, parentId: REF("note_folder", "The folder it sits in") },
  },
  // ── the app's own tables ──
  {
    type: "bookmark", label: "bookmark", title: "title", as: ["bookmarks"], about: "A saved web page.", line: ["url", "tags", "is_read"],
    fields: { url: { k: "url", d: "Set when creating", createOnly: true }, title: T("", 500), description: T("", 20000), tags: TAGS, notes: T("", 20000), isRead: BOOL(), isFavorite: BOOL(), color: COLOR, siteName: RO(), createdAt: RO(), updatedAt: RO() },
  },
  {
    type: "bookmark_collection", label: "bookmark collection", title: "name", as: ["bookmark_collections", "collection"], about: "A named set of bookmarks. add / remove: {bookmarks: [ids]} changes what is in it.", line: ["description"],
    fields: { name: T("", 128, { as: ["title"] }), description: T("", 4000), icon: ICON, color: COLOR, bookmarkIds: REFS("bookmark", "Bookmark ids: change them with add / remove") },
  },
  {
    type: "time_entry", label: "time entry", title: "note", day: "started_at", as: ["time_entries", "time"], about: "Time logged on a task. track_time starts and stops the timer.", line: ["task", "minutes", "started_at"],
    fields: { taskId: REF("task", "", { createOnly: true }), startedAt: { k: "when", d: "YYYY-MM-DDTHH:MM", createOnly: true }, durationMins: INT("", { n: "minutes", min: 1, max: 1440, createOnly: true }), note: T("", 2000, { createOnly: true }), endedAt: RO() },
  },
  {
    type: "custom_field", label: "custom field", title: "name", as: ["custom_fields"], about: "An extra field the tasks of one project have. List them with where: {project: …}; set a task's values with the task's custom_fields.", line: ["type", "options", "project"],
    fields: { projectId: REF("project", "", { createOnly: true }), name: T("", 128), type: PICK(["text", "number", "select", "date"]), options: { k: "tags", d: "Choices, for select" }, sortOrder: INT() },
  },
  {
    type: "automation", label: "automation rule", title: "name", as: ["automations", "rule", "rules"], about: "A rule that changes tasks by itself.", line: ["trigger", "action", "enabled"],
    fields: { name: T("", 255), trigger: PICK(["task_overdue_today", "task_status_done", "external_status"]), triggerConfig: JSONF("plain", "{}"), action: PICK(["set_my_day", "add_tag", "set_priority"]), actionConfig: JSONF("plain", "{on: true} / {tag: text} / {priority: High|Medium|Low}"), enabled: BOOL("false switches it off"), lastFiredAt: RO(), fireCount: RO() },
  },
  {
    type: "pm_record", label: "project record", title: "title", trash: "pm_record", as: ["pm_records", "risk", "issue"], about: "A record on the Project Management page: risk, issue, assumption, decision, stakeholder, milestone, change, action, budgetline, cost, lesson, RACI, delegation, contract…", line: ["kind", "status", "project_key"],
    fields: {
      kind: PICK(["delegation", "raci", "risk", "issue", "assumption", "decision", "stakeholder", "commplan", "report", "milestone", "baseline", "wbs", "alloc", "budgetline", "cost", "change", "lesson", "template", "pmsettings", "action", "evmsnap", "contract", "clin", "invoice", "deliverable"], "", { createOnly: true }),
      title: T("", 500), status: T("", 32), projectKey: T("p:<project id>, g:<portfolio id>, or '' for all projects", 128), refType: T("What it is about, such as task", 32), refId: T("That item's id", 128), data: JSONF("plain", "The record's own fields; what you send is merged into what is there"), sortOrder: INT(), createdAt: RO(), updatedAt: RO(),
    },
  },
  {
    type: "pm_person", label: "project person", title: "name", as: ["pm_people"], about: "Someone on the Project Management page (delegates, team members, stakeholders).", line: ["job_title", "org", "email"],
    fields: { name: T("", 255), email: T("", 320), org: T("", 255), title: T("", 255, { n: "job_title" }), phone: T("", 64), costRate: INT("Dollars an hour", { max: 100000 }), capacityHours: INT("Hours a week", { max: 168 }), notes: T("", 5000), archived: BOOL("true takes them off the list") },
  },
  // ── Money (the owner's own budget) ──
  {
    type: "transaction", label: "transaction", kind: "fin.transactions", title: "payee", trash: "transaction", day: "date", textId: true, as: ["transactions"], about: "Money in or out, on the Money page. Recording one here moves no money.", line: ["date", "amount", "category", "account"],
    fresh: { catId: "", accountId: null, notes: "" },
    fields: { payee: T("", 120), amount: NUM("Dollars: minus for spending, plus for income"), date: DAY(), catId: REF("budget_category", "", { n: "category" }), accountId: REF("money_account", "", { n: "account" }), notes: T("", 1000), cleared: BOOL(), recurringBillId: REF("bill", "The bill it pays", { n: "bill" }), rawDesc: RO("The bank's own text", { n: "bank_text" }) },
  },
  {
    type: "bill", label: "bill", kind: "fin.bills", title: "name", trash: "bill", textId: true, as: ["bills"], about: "A recurring bill. pay_bill marks it paid in LevelUp; it pays nothing.", line: ["amount", "freq", "due_day", "active"],
    fresh: { freq: "monthly", dueDay: 1, catId: "", accountId: null, autopay: false, active: true },
    fields: { name: T("", 120), amount: NUM("Dollars each time", { min: 0 }), freq: PICK(["weekly", "biweekly", "semimonthly", "monthly", "quarterly", "semiannual", "yearly"]), dueDay: INT("Day of the month", { min: 1, max: 28 }), dueDay2: INT("Second day, for semimonthly", { min: 1, max: 28 }), startDate: DAY("Next due day, for weekly, biweekly, quarterly, semiannual and yearly", { n: "next_due" }), catId: REF("budget_category", "", { n: "category" }), accountId: REF("money_account", "", { n: "account" }), autopay: BOOL(), active: BOOL(), matchText: T("Text in the bank's payee that means this bill", 80), paidThrough: RO(), lastPaidYM: RO() },
  },
  {
    type: "money_account", label: "money account", kind: "fin.accounts", title: "name", trash: "account", textId: true, as: ["accounts", "account"], about: "An account on the Money page. A bank-linked account's balance comes from the bank.", line: ["type", "balance"],
    fresh: { type: "checking", balance: 0, limit: null, apr: null },
    fields: { name: T("", 120), type: PICK(["checking", "savings", "cash", "investment", "credit", "loan"]), balance: NUM("Dollars; for credit and loans what is owed"), limit: NUM("", { min: 0 }), apr: NUM("Percent", { min: 0, max: 1000 }), bankId: RO("Linked to a bank", { n: "bank_linked" }) },
  },
  {
    type: "budget_category", label: "budget category", kind: "fin.categories", title: "name", textId: true, as: ["budget", "budgets", "category", "categories"], about: "A spending or income category with its monthly budget.", line: ["group", "kind", "budget"],
    fresh: { group: "Misc", icon: "🏷", kind: "expense" },
    fields: { name: T("", 120), group: T("", 60), kind: PICK(["expense", "income"]), icon: ICON, budget: NUM("Dollars a month; 0 takes the budget off", { min: 0 }) },
  },
  {
    type: "savings_goal", label: "savings goal", kind: "fin.goals", title: "name", trash: "savings", textId: true, day: "due", as: ["savings_goals", "savings"], about: "A savings goal on the Money page.", line: ["saved", "target", "due"],
    fresh: { icon: "🎯", target: 0, saved: 0, due: null },
    fields: { name: T("", 120), target: NUM("Dollars", { min: 0 }), saved: NUM("Dollars", { min: 0 }), due: DAY(), icon: ICON },
  },
  {
    type: "income_stream", label: "income stream", kind: "fin.incomeStreams", title: "name", trash: "income", textId: true, as: ["income_streams", "income"], about: "Expected income.", line: ["expected", "active"],
    fresh: { icon: "💼", expected: 0, catId: "inc-salary", active: true },
    fields: { name: T("", 120), expected: NUM("Dollars a month", { min: 0 }), catId: REF("budget_category", "", { n: "category" }), active: BOOL(), icon: ICON },
  },
  {
    type: "investment", label: "investment", kind: "fin.investments", title: "name", trash: "investment", textId: true, as: ["investments", "holding"], about: "A holding, as a record. Nothing is bought or sold.", line: ["class", "value"],
    fresh: { class: "other", value: 0 },
    fields: { name: T("", 120), class: T("Such as stocks, bonds, cash, crypto", 40, { k: "pick", loose: true, of: [] }), value: NUM("Dollars", { min: 0 }) },
  },
  {
    type: "payee_rule", label: "payee rule", kind: "fin.rules", title: "match", trash: "payee_rule", textId: true, as: ["payee_rules"], about: "Transactions whose payee contains this text get this category.", line: ["category"],
    fields: { match: T("Text in the payee", 120), catId: REF("budget_category", "", { n: "category" }) },
  },
];

/** "linkedTaskIds" → "linked_tasks", "projectId" → "project", "dueDate" → "due_date" */
export const publicName = (key: string, f?: Field): string =>
  f?.n || key.replace(/_?[Ii]ds$/, "s").replace(/(?<=.)(_id|Id)$/, "").replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
export const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

export function typeOf(v: unknown): TypeDef | null {
  const k = norm(v);
  return (k && TYPES.find((t) => norm(t.type) === k || norm(t.label) === k || (t.as || []).some((a) => norm(a) === k))) || null;
}
/** A field by any of its names: the public one, the stored one or another spelling. */
export function fieldOf(def: TypeDef, name: unknown): [string, Field] | null {
  const k = norm(name);
  if (!k) return null;
  const all = Object.entries(def.fields);
  return all.find(([key, f]) => norm(publicName(key, f)) === k) || all.find(([key, f]) => norm(key) === k || (f.as || []).some((a) => norm(a) === k)) || null;
}
