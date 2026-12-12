/**
 * LevelUp's tools for Claude (build -319): what the owner's MCP connector can read and do.
 * Owner only (see mcp.ts). Pure apart from the `data` it is given, so it is tested without a database.
 *
 * The rules follow the in-app assistant (client/public/js/app-agent.js) and the client's own
 * bookkeeping, so an item Claude makes or changes looks exactly like one made in the app:
 *   - a new task has the same fields as `_agentNewTask`; a new note keeps its Markdown in `body`
 *     with no `bodyHtml`, which the app renders (`_noteHtml`) and converts on the first edit;
 *   - a status change follows `setTaskStatus`: completedAt stamped / cleared, updatedAt, the next
 *     copy of a repeating task (`maybeSpawnRecurring` + `_nextRecurringDue`), linked goals' percent
 *     (`autoCalcGoalPctBidirectional`);
 *   - every write carries the hash of the stored item it started from, so an edit made on a device
 *     in between is never overwritten (applyEntityChanges / applyBlobChanges conflicts);
 *   - nothing is deleted. Claude can mark a task done or move it to Someday; deleting stays in the app.
 * Dates are the owner's local days (prefs.coach.tz), never the server's UTC day.
 */

import { calOccurrencesBetween, calShownRows } from "./calRecur";
import { dayIn, DEFAULT_TZ } from "./userTime";

export const TASK_STATUSES = ["Not Started", "Pending", "Scheduled", "In Progress", "Done", "Someday"] as const;
const RECURRING = ["None", "Daily", "Weekdays", "Weekly", "Bi-weekly", "Monthly", "Yearly"];
const PRIORITIES = ["High", "Medium", "Low"];
const NOTE_TYPES = ["Note", "Meeting", "Decision", "Idea", "Project", "Reference"];

export type Stored = { item: any; raw: string };
export interface McpData {
  readTasks(): Promise<Stored[]>;
  readNotes(): Promise<Stored[]>;
  /** projects | goals | clusters | calEvents | calGrid: the parsed JSON column (array), [] when empty */
  readList(col: "projects" | "goals" | "clusters" | "calEvents" | "calGrid"): Promise<any[]>;
  /** Writes items; `baseRaw` is the stored raw it was changed from (null = new). Returns the ids refused as changed elsewhere. */
  write(kind: "tasks" | "notes", items: Array<{ item: any; baseRaw: string | null }>): Promise<{ conflicts: string[] }>;
  writeGoals(items: Array<{ item: any; base: any }>): Promise<void>;
}
export interface ToolEnv {
  today: string; // owner's local YYYY-MM-DD
  tz?: string; // owner's time zone (created dates are stored as UTC moments)
  nowIso: string;
  userName: string;
  data: McpData;
  /** a new numeric id, larger than every id given */
  newId(taken: Iterable<unknown>): number;
}
export type ToolResult = { text: string; isError?: boolean; changed?: { kind: string; id: string; action: string } };

// ─── days ──────────────────────────────────────────────────────────────────
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const toNum = (ymd: string) => { const m = DAY_RE.exec(ymd); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : NaN; };
const fromNum = (n: number) => new Date(n).toISOString().slice(0, 10);
export const addDays = (ymd: string, n: number) => fromNum(toNum(ymd) + n * 86400000);
export const dowOf = (ymd: string) => new Date(toNum(ymd)).getUTCDay();
const DOW = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** A day in words → YYYY-MM-DD ("" for clear words), or null when it can't be read. */
export function parseDay(v: unknown, today: string): string | null {
  if (v == null) return null;
  const s = String(v).trim().toLowerCase().replace(/\s+/g, " ");
  if (!s) return null;
  if (["none", "no date", "clear", "remove"].includes(s)) return "";
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (iso) { const d = `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`; return Number.isFinite(toNum(d)) && fromNum(toNum(d)) === d ? d : null; }
  if (s === "today" || s === "tonight") return today;
  if (s === "tomorrow") return addDays(today, 1);
  if (s === "yesterday") return addDays(today, -1);
  let m = /^in (\d{1,3}) (day|days|week|weeks)$/.exec(s);
  if (m) return addDays(today, +m[1] * (m[2].startsWith("week") ? 7 : 1));
  m = /^(\d{1,4}) (day|days|week|weeks) ago$/.exec(s);
  if (m) return addDays(today, -Number(m[1]) * (m[2].startsWith("week") ? 7 : 1));
  if (s === "next week") return addDays(today, 7 - ((dowOf(today) + 6) % 7)); // next Monday
  m = /^(this |next )?(sun|mon|tue|wed|thu|fri|sat)[a-z]*$/.exec(s);
  if (m) {
    const want = DOW.findIndex((d) => d.startsWith(m![2]));
    let diff = (want - dowOf(today) + 7) % 7;
    if (diff === 0) diff = 7; // "friday" / "next friday" on a Friday = a week on; otherwise the coming one, like the app
    return addDays(today, diff);
  }
  m = /^([a-z]{3})[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/.exec(s) || /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3})[a-z]*\.?(?:,? (\d{4}))?$/.exec(s);
  if (m) {
    const [mon, day] = /^\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
    const mi = MONTHS.indexOf(mon);
    if (mi < 0) return null;
    let y = m[3] ? +m[3] : +today.slice(0, 4);
    let d = `${y}-${String(mi + 1).padStart(2, "0")}-${String(+day).padStart(2, "0")}`;
    if (fromNum(toNum(d)) !== d) return null;
    if (!m[3] && d < addDays(today, -60)) { y += 1; d = `${y}${d.slice(4)}`; } // "Jan 5" in December means next year
    return d;
  }
  return null;
}
const dayOf = (v: unknown) => { const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? "")); return m ? m[1] : ""; };
/** A moment as the owner's local day; a bare day stays as it is; "" when it can't be read. */
const localDay = (v: unknown, tz?: string): string => { const d = dayIn(tz || DEFAULT_TZ, v as any); return DAY_RE.test(d) ? d : ""; };
/** The client's _taskCreated (app-2-home-tasks.js): est = no date was saved, read from a clock-style id. */
export function createdOf(t: any, env: { tz?: string; nowIso: string }): { day: string; est: boolean } {
  const day = t?.createdAt ? localDay(t.createdAt, env.tz) : "";
  if (day) return { day, est: false };
  const n = typeof t?.id === "number" ? t.id : NaN;
  if (n > 1e12 && n <= new Date(env.nowIso).getTime() + 86400000) return { day: localDay(n, env.tz), est: true };
  return { day: "", est: false };
}
const createdText = (c: { day: string; est: boolean }) => (c.day ? `created ${c.est ? "about " : ""}${c.day}` : "created date not saved");
export function parseTime(v: unknown): string | null {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(String(v ?? "").trim());
  if (!m) return null;
  let h = +m[1];
  const min = m[2] ? +m[2] : 0;
  if (m[3]) { if (h < 1 || h > 12) return null; h = (h % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0); }
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

// ─── task facts ────────────────────────────────────────────────────────────
export function statusOf(v: unknown): string | null {
  if (v == null || v === "") return null;
  const lo = String(v).trim().toLowerCase().replace(/[-_]+/g, " ");
  const hit = TASK_STATUSES.find((s) => s.toLowerCase() === lo);
  if (hit) return hit;
  const syn: Record<string, string> = { complete: "Done", completed: "Done", finished: "Done", closed: "Done", "to do": "Not Started", todo: "Not Started", open: "Not Started", new: "Not Started", doing: "In Progress", started: "In Progress", wip: "In Progress", active: "In Progress", waiting: "Pending", blocked: "Pending", later: "Someday", "some day": "Someday" };
  return syn[lo] || null;
}
const priorityOf = (v: unknown) => { const p = String(v ?? "").trim().toLowerCase(); return PRIORITIES.find((x) => x.toLowerCase() === p) || null; };
const isOpen = (t: any) => t.status !== "Done" && t.status !== "Someday";
const topLevel = (t: any) => !t.parentTaskId;
/** The Tasks page's matrix (renderTaskMatrix): impact = priority, effort = estimated minutes (30 when unset). */
export function quadrantOf(t: any): "Do First" | "Plan" | "Quick Wins" | "Eliminate" {
  const m = Number(t.estimatedMins) || 30;
  const e = m <= 30 ? 1 : m <= 90 ? 2 : 3;
  const i = t.priority === "High" ? 3 : t.priority === "Medium" ? 2 : 1;
  if (i >= 2 && e <= 2) return "Do First";
  if (i >= 2) return "Plan";
  if (e <= 2) return "Quick Wins";
  return "Eliminate";
}
const clip = (s: unknown, n: number) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
export function plainText(html: unknown): string {
  return String(html ?? "")
    .replace(/<(br|\/p|\/div|\/li|\/h\d)\s*\/?>/gi, "\n").replace(/<li[^>]*>/gi, "- ").replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, "\n\n").trim();
}
export function taskLine(t: any, today: string): string {
  const due = dayOf(t.due);
  const bits = [`#${t.id} ${clip(t.title, 140) || "(untitled)"}`];
  if (due) bits.push(`due ${due}${isOpen(t) && due < today ? " (overdue)" : due === today ? " (today)" : ""}`);
  bits.push(String(t.priority || "Medium"), String(t.status || "Not Started"));
  if (t.project) bits.push(`project: ${clip(t.project, 60)}`);
  if (t.myDay) bits.push("My Day");
  if (t.startTime) bits.push(`at ${t.startTime}`);
  if (t.recurring && t.recurring !== "None") bits.push(`repeats ${String(t.recurring).toLowerCase()}`);
  const subs = Array.isArray(t.subtasks) ? t.subtasks : [];
  if (subs.length) bits.push(`${subs.filter((s: any) => s?.done).length}/${subs.length} subtasks`);
  return bits.join(" · ");
}

/** An item by id, else exact name, else a unique name containing the words. */
export function findItem<T>(list: T[], ref: unknown, field: string, kind: string): { item: T } | { error: string } {
  const r = String(ref ?? "").trim().replace(/^#/, "");
  if (!r) return { error: `Say which ${kind} (its id or name).` };
  const byId = list.find((x: any) => String(x?.id) === r);
  if (byId) return { item: byId };
  const lo = r.toLowerCase();
  const exact = list.filter((x: any) => String(x?.[field] ?? "").trim().toLowerCase() === lo);
  if (exact.length === 1) return { item: exact[0] };
  const words = lo.split(/\s+/).filter(Boolean);
  const some = (exact.length ? exact : list).filter((x: any) => { const v = String(x?.[field] ?? "").toLowerCase(); return words.every((w) => v.includes(w)); });
  if (some.length === 1) return { item: some[0] };
  if (!some.length) return { error: `No ${kind} matches "${clip(r, 60)}".` };
  return { error: `Several ${kind}s match "${clip(r, 60)}": ${some.slice(0, 8).map((x: any) => `#${x.id} ${clip(x[field], 60)}`).join("; ")}. Say which by id.` };
}
const arr = (v: unknown): any[] => (Array.isArray(v) ? v : v == null || v === "" ? [] : String(v).split(",").map((s) => s.trim()).filter(Boolean));

// ─── repeating tasks (the client's _nextRecurringDue / maybeSpawnRecurring) ─
function parseRule(v: unknown): any { if (v && typeof v === "object") return { ...(v as any) }; try { const j = JSON.parse(String(v || "")); return j && typeof j === "object" ? j : {}; } catch { return {}; } }
export function nextRecurringDue(task: any, today: string): { due: string; shift: number; idx: number } | null {
  const rule = parseRule(task.recurrenceRule);
  const map: Record<string, string> = { Daily: "daily", Weekly: "weekly", "Bi-weekly": "weekly", Monthly: "monthly", Yearly: "yearly", Weekdays: "weekly" };
  const freq = rule.freq || map[task.recurring];
  if (task.recurring === "Weekdays" && !(Array.isArray(rule.byDay) && rule.byDay.length)) rule.byDay = [1, 2, 3, 4, 5];
  if (!freq) return null;
  let n = parseInt(rule.interval, 10);
  if (!Number.isFinite(n) || n < 1) n = task.recurring === "Bi-weekly" ? 2 : 1;
  const base = dayOf(task.due) || today;
  let d: string;
  if (freq === "daily") d = addDays(base, n);
  else if (freq === "weekly") {
    const days = Array.isArray(rule.byDay) ? rule.byDay.map(Number).filter((x: number) => x >= 0 && x <= 6).sort((a: number, b: number) => a - b) : [];
    const bd = dowOf(base);
    if (!days.length) d = addDays(base, 7 * n);
    else { const later = days.find((x: number) => x > bd); d = later != null ? addDays(base, later - bd) : addDays(base, -bd + 7 * n + days[0]); }
  } else if (freq === "monthly" || freq === "yearly") {
    const [y, m, day] = base.split("-").map(Number);
    const ny = y + (freq === "yearly" ? n : 0), nm0 = m - 1 + (freq === "monthly" ? n : 0);
    const first = new Date(Date.UTC(ny, nm0, 1));
    const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    d = fromNum(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(day, last)));
  } else return null;
  if (rule.until && d > String(rule.until)) return null;
  const idx = (Number(task._recurrenceIndex) || 0) + 1;
  if (rule.count && idx >= Number(rule.count)) return null;
  return { due: d, shift: Math.round((toNum(d) - toNum(base)) / 86400000), idx };
}
const DROP_ON_COPY = ["comments", "actualMins", "timeSpent", "timeLog", "pushedTo", "pushedAt", "niftyTaskId", "externalId", "_externalId", "activity", "activityLog", "history", "delegatedTo", "delegation", "handoff", "updatedAt", "carriedOver", "carriedFrom", "snoozedUntil", "_ghost"];
export function recurringCopy(task: any, all: any[], id: number, nowIso: string, today: string): any | null {
  if (!task.recurring || task.recurring === "None") return null;
  const next = nextRecurringDue(task, today);
  if (!next) return null;
  if (all.some((t) => t._recurringFrom != null && String(t._recurringFrom) === String(task.id) && t.status !== "Done")) return null;
  const base: any = { ...task };
  for (const k of DROP_ON_COPY) delete base[k];
  const shift = (v: unknown) => (dayOf(v) ? addDays(dayOf(v), next.shift) : v);
  return {
    ...base, id, createdAt: nowIso, status: "Not Started", myDay: false, doneToday: false, completedAt: null,
    subtasks: (task.subtasks || []).map((s: any) => ({ ...s, done: false })),
    due: task.due ? next.due : "", startDate: shift(task.startDate), endDate: shift(task.endDate),
    _recurringFrom: task.id, _recurrenceIndex: next.idx,
  };
}
/** setTaskStatus's bookkeeping, on a copy. */
export function withStatus(t: any, status: string, nowIso: string): any {
  const o = { ...t, status, updatedAt: nowIso };
  if (status === "Done") { if (!o.completedAt) o.completedAt = nowIso; } else o.completedAt = "";
  return o;
}
/** autoCalcGoalPctBidirectional, for one goal over the task list as it will be. */
export function goalPct(g: any, tasks: any[]): number | null {
  if (g.pctManual) return null;
  const ids = new Set((g.linkedTaskIds || []).map(String));
  for (const t of tasks) if (String(t.linkedGoalId) === String(g.id)) ids.add(String(t.id));
  const linked = tasks.filter((t) => ids.has(String(t.id)));
  const ms = Array.isArray(g.milestones) ? g.milestones : [];
  const ts = linked.length ? linked.filter((t) => t.status === "Done").length / linked.length : null;
  const mss = ms.length ? ms.filter((m: any) => m.done).length / ms.length : null;
  if (ts === null && mss === null) return null;
  const w = ts !== null && mss !== null ? [0.6, 0.4] : [1, 0];
  const s = [ts !== null ? ts : mss!, mss !== null ? mss : ts!];
  return Math.round((s[0] * w[0] + s[1] * w[1]) * 100);
}

// ─── the tools ─────────────────────────────────────────────────────────────
const str = (d: string) => ({ type: "string", description: d });
const TASK_REF = str("The task's id (e.g. 123) or its title.");
export const TOOLS = [
  { name: "today", title: "My day in LevelUp", description: "The owner's day: My Day tasks, what is overdue or due, calendar events and the Do First tasks of the priority matrix. Start here for planning the day.", inputSchema: { type: "object", properties: { date: str("Another day instead of today: YYYY-MM-DD, 'tomorrow', 'friday'…") } }, annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: "find_tasks", title: "Find tasks", description: "List tasks by words, status, due day, project, priority, tag, My Day or when they were created. Open tasks unless status says otherwise. Each line starts with the task's id.", inputSchema: { type: "object", properties: { query: str("Words in the title, notes or tags"), status: str("open (default), done, all, or one of: Not Started, Pending, Scheduled, In Progress, Done, Someday"), due: str("overdue, today, tomorrow, this_week, next_7_days, no_date, or a day (YYYY-MM-DD)"), project: str("Project name"), priority: str("High, Medium or Low"), tag: str("A tag"), my_day: { type: "boolean", description: "Only tasks in My Day" }, created_from: str("Created on or after this day: YYYY-MM-DD or '7 days ago'"), created_to: str("Created on or before this day: YYYY-MM-DD or '60 days ago' (= at least 60 days old)"), created_date: str("How well the created date is known: saved, approximate, or missing"), sort: str("due (default), newest or oldest (by created date; unknown dates last)"), limit: { type: "number", description: "Most to list (default 25, at most 100)" } } }, annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: "get_task", title: "Open a task", description: "Everything about one task: when it was created, notes, subtasks, dates, project, goal, repeat, where it sits in the priority matrix.", inputSchema: { type: "object", properties: { task: TASK_REF }, required: ["task"] }, annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: "priority_matrix", title: "Priority matrix", description: "Open tasks in the four quadrants of the Tasks page's matrix (impact = priority, effort = estimated minutes): Do First, Plan, Quick Wins, Eliminate.", inputSchema: { type: "object", properties: { project: str("Only this project") } }, annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: "create_task", title: "Add a task", description: "Add a task to LevelUp. Due accepts YYYY-MM-DD or words like 'tomorrow', 'friday', 'Oct 30'. Moving a task between quadrants = changing its priority and estimated minutes.", inputSchema: { type: "object", properties: { title: str("What to do"), notes: str("Details"), due: str("Due day"), priority: str("High, Medium (default) or Low"), project: str("An existing project's name"), goal: str("An existing goal's title"), my_day: { type: "boolean", description: "Put it in My Day" }, tags: { type: "array", items: { type: "string" } }, subtasks: { type: "array", items: { type: "string" } }, estimated_minutes: { type: "number" }, start_time: str("HH:MM or 3pm"), recurring: str("None, Daily, Weekdays, Weekly, Bi-weekly, Monthly or Yearly"), status: str("Not Started (default), Pending, Scheduled, In Progress, Someday") }, required: ["title"] }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } },
  { name: "update_task", title: "Change a task", description: "Change a task's title, notes, due day ('' clears it), priority, status, My Day, project ('' clears), tags, estimated minutes or times. Send only what changes.", inputSchema: { type: "object", properties: { task: TASK_REF, title: str("New title"), notes: str("New notes (replaces them)"), due: str("New due day, or '' to clear"), priority: str("High, Medium or Low"), status: str("Not Started, Pending, Scheduled, In Progress, Done, Someday"), my_day: { type: "boolean" }, project: str("Project name, or '' to clear"), tags: { type: "array", items: { type: "string" } }, estimated_minutes: { type: "number" }, start_time: str("HH:MM, or '' to clear"), end_time: str("HH:MM, or '' to clear") }, required: ["task"] }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
  { name: "complete_task", title: "Complete a task", description: "Mark a task done (done: false reopens it). A repeating task gets its next copy, and linked goals update, as in the app.", inputSchema: { type: "object", properties: { task: TASK_REF, done: { type: "boolean", description: "false reopens it" } }, required: ["task"] }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false } },
  { name: "add_subtasks", title: "Add subtasks", description: "Add checklist items to a task.", inputSchema: { type: "object", properties: { task: TASK_REF, titles: { type: "array", items: { type: "string" } } }, required: ["task", "titles"] }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } },
  { name: "list_projects", title: "Projects", description: "The owner's projects with their open task counts.", inputSchema: { type: "object", properties: { include_done: { type: "boolean", description: "Include finished projects" } } }, annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: "list_goals", title: "Goals", description: "The owner's goals with progress, target dates and linked open tasks.", inputSchema: { type: "object", properties: {} }, annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: "calendar", title: "Calendar", description: "Calendar events (synced Outlook / Google calendars and LevelUp's own) and tasks with a time, day by day. Default: today and the next 6 days.", inputSchema: { type: "object", properties: { from: str("First day (default today)"), to: str("Last day (default 6 days after from; at most 31 days)") } }, annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: "search_notes", title: "Search notes", description: "Find notes by words in the title, body or tags. Each line starts with the note's id.", inputSchema: { type: "object", properties: { query: str("Words to find"), limit: { type: "number", description: "Most to list (default 15, at most 50)" } }, required: ["query"] }, annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: "get_note", title: "Open a note", description: "A note's full text.", inputSchema: { type: "object", properties: { note: str("The note's id or title") }, required: ["note"] }, annotations: { readOnlyHint: true, openWorldHint: false } },
  { name: "create_note", title: "Add a note", description: "Add a note to LevelUp. The body is Markdown.", inputSchema: { type: "object", properties: { title: str("Title"), body: str("Markdown"), tags: { type: "array", items: { type: "string" } }, note_type: str("Note (default), Meeting, Decision, Idea, Project or Reference") }, required: ["title"] }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } },
] as const;
export const TOOL_NAMES = new Set<string>(TOOLS.map((t) => t.name));

const err = (text: string): ToolResult => ({ text, isError: true });
const LIMIT = (v: unknown, def: number, max: number) => Math.max(1, Math.min(max, Math.floor(Number(v) || def)));

function dueMatch(t: any, due: string, today: string): boolean {
  const d = dayOf(t.due);
  switch (due) {
    case "overdue": return !!d && d < today && isOpen(t);
    case "today": return d === today;
    case "tomorrow": return d === addDays(today, 1);
    case "this_week": { const end = addDays(today, 6 - ((dowOf(today) + 6) % 7)); return !!d && d >= today && d <= end; }
    case "next_7_days": return !!d && d >= today && d <= addDays(today, 7);
    case "no_date": return !d;
    default: return d === due;
  }
}

function calendarDays(from: string, to: string, events: any[], grid: any[], tasks: any[]): string[] {
  const out: string[] = [];
  const shown = calShownRows(grid);
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const items: Array<{ at: string; text: string }> = [];
    for (const e of events) if (e && dayOf(e.start) === day) items.push({ at: String(e.start).slice(11, 16) || "", text: `${clip(e.title || e.subject || "(untitled)", 120)}${e.end ? `–${String(e.end).slice(11, 16)}` : ""}${e.location ? ` · ${clip(e.location, 60)}` : ""}` });
    // Repeating events are expanded and a meeting held in two connected accounts shows once (-325).
    for (const o of calOccurrencesBetween(shown, day, day)) {
      const e = o.row, allDay = !!(e.isAllDay || e.allDay);
      items.push({ at: allDay ? "" : o.start, text: `${allDay ? "all day: " : ""}${clip(o.title || "(untitled)", 120)}${!allDay && o.end ? `–${o.end}` : ""}${e.calName ? ` · ${clip(e.calName, 60)}` : ""}` });
    }
    for (const t of tasks) if (topLevel(t) && isOpen(t) && t.startTime && (dayOf(t.startDate) === day || (!dayOf(t.startDate) && dayOf(t.due) === day))) items.push({ at: t.startTime, text: `task #${t.id} ${clip(t.title, 100)}` });
    items.sort((a, b) => (a.at || "99").localeCompare(b.at || "99"));
    out.push(`${day} (${DOW[dowOf(day)].slice(0, 3)}): ${items.length ? "" : "nothing"}`);
    for (const i of items) out.push(`  - ${i.at ? `${i.at} ` : ""}${i.text}`);
  }
  return out;
}

export async function runTool(name: string, a: Record<string, any>, env: ToolEnv): Promise<ToolResult> {
  const { today, data } = env;
  a = a && typeof a === "object" ? a : {};
  if (name === "today" || name === "find_tasks" || name === "get_task" || name === "priority_matrix" || name === "list_projects" || name === "list_goals" || name === "calendar") {
    const tasks = (await data.readTasks()).map((s) => s.item);
    if (name === "today") {
      const day = a.date != null && a.date !== "" ? parseDay(a.date, today) : today;
      if (!day) return err(`Couldn't read the day "${clip(a.date, 40)}". Use YYYY-MM-DD or words like "tomorrow".`);
      const open = tasks.filter((t) => topLevel(t) && isOpen(t));
      const myDay = day === today ? open.filter((t) => t.myDay) : [];
      const overdue = open.filter((t) => dayOf(t.due) && dayOf(t.due) < day);
      const dueDay = open.filter((t) => dayOf(t.due) === day && !t.myDay);
      const doneDay = tasks.filter((t) => t.status === "Done" && dayOf(t.completedAt) === day);
      const first = open.filter((t) => quadrantOf(t) === "Do First" && !t.myDay && dayOf(t.due) !== day && !(dayOf(t.due) && dayOf(t.due) < day)).sort((x, y) => (dayOf(x.due) || "9999").localeCompare(dayOf(y.due) || "9999")).slice(0, 5);
      const cal = calendarDays(day, day, await data.readList("calEvents"), await data.readList("calGrid"), tasks).slice(1);
      const sec = (title: string, list: any[], max = 25) => (list.length ? [`${title} (${list.length}):`, ...list.slice(0, max).map((t) => `- ${taskLine(t, today)}`), ...(list.length > max ? [`- and ${list.length - max} more`] : [])] : [`${title}: none`]);
      return { text: [`${day === today ? "Today" : "Day"}: ${day} (${DOW[dowOf(day)]})`, ...(day === today ? sec("My Day", myDay) : []), ...sec("Overdue", overdue), ...sec(`Due ${day === today ? "today" : "that day"}`, dueDay), `Calendar:${cal.length ? "" : " nothing"}`, ...cal, ...sec("Do First, not yet planned", first), `Done that day: ${doneDay.length}`].join("\n") };
    }
    if (name === "find_tasks") {
      const st = String(a.status ?? "open").trim().toLowerCase();
      const one = st && !["open", "done", "all"].includes(st) ? statusOf(st) : null;
      if (st && !["open", "done", "all"].includes(st) && !one) return err(`Unknown status "${clip(a.status, 30)}". Use open, done, all, or one of: ${TASK_STATUSES.join(", ")}.`);
      let list = tasks.filter(topLevel).filter((t) => (one ? t.status === one : st === "done" ? t.status === "Done" : st === "all" ? true : isOpen(t)));
      if (a.due) {
        const k = String(a.due).trim().toLowerCase();
        const due = ["overdue", "today", "tomorrow", "this_week", "next_7_days", "no_date"].includes(k) ? k : parseDay(k, today);
        if (!due) return err(`Couldn't read due "${clip(a.due, 40)}".`);
        list = list.filter((t) => dueMatch(t, due, today));
      }
      if (a.project) list = list.filter((t) => String(t.project || "").toLowerCase().includes(String(a.project).toLowerCase()));
      if (a.priority) { const p = priorityOf(a.priority); if (!p) return err("Priority is High, Medium or Low."); list = list.filter((t) => (t.priority || "Medium") === p); }
      if (a.tag) list = list.filter((t) => (t.tags || []).some((x: unknown) => String(x).toLowerCase() === String(a.tag).toLowerCase().replace(/^#/, "")));
      if (a.my_day === true) list = list.filter((t) => t.myDay);
      for (const k of ["created_from", "created_to"] as const) {
        if (a[k] == null || a[k] === "") continue;
        const d = parseDay(a[k], today);
        if (!d) return err(`Couldn't read ${k} "${clip(a[k], 40)}". Use YYYY-MM-DD or words like "30 days ago".`);
        list = list.filter((t) => { const c = createdOf(t, env).day; return !!c && (k === "created_from" ? c >= d : c <= d); });
      }
      if (a.created_date) {
        const k = String(a.created_date).trim().toLowerCase();
        if (!["saved", "approximate", "missing"].includes(k)) return err("created_date is saved, approximate or missing.");
        list = list.filter((t) => { const c = createdOf(t, env); return (c.day ? (c.est ? "approximate" : "saved") : "missing") === k; });
      }
      const sort = String(a.sort || "due").trim().toLowerCase();
      if (!["due", "newest", "oldest"].includes(sort)) return err("sort is due, newest or oldest.");
      if (a.query) {
        const words = String(a.query).toLowerCase().split(/\s+/).filter(Boolean);
        list = list.filter((t) => { const hay = `${t.title || ""} ${plainText(t.notes)} ${(t.tags || []).join(" ")} ${t.project || ""}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
      }
      list.sort((x, y) => (dayOf(x.due) || "9999").localeCompare(dayOf(y.due) || "9999") || PRIORITIES.indexOf(x.priority || "Medium") - PRIORITIES.indexOf(y.priority || "Medium"));
      if (sort !== "due") list.sort((x, y) => { const p = createdOf(x, env).day, q = createdOf(y, env).day; return !p || !q ? (p ? -1 : q ? 1 : 0) : sort === "newest" ? q.localeCompare(p) : p.localeCompare(q); });
      const n = LIMIT(a.limit, 25, 100);
      if (!list.length) return { text: "No tasks match." };
      return { text: [`${list.length} task${list.length === 1 ? "" : "s"}${list.length > n ? `, the first ${n}` : ""}:`, ...list.slice(0, n).map((t) => `- ${taskLine(t, today)} · ${createdText(createdOf(t, env))}`)].join("\n") };
    }
    if (name === "get_task") {
      const f = findItem(tasks, a.task, "title", "task");
      if ("error" in f) return err(f.error);
      const t: any = f.item;
      const goals = await data.readList("goals");
      const goal = t.linkedGoalId != null ? goals.find((g: any) => String(g.id) === String(t.linkedGoalId)) : null;
      const kids = tasks.filter((x) => String(x.parentTaskId) === String(t.id));
      const lines = [taskLine(t, today), `Matrix: ${quadrantOf(t)}${t.estimatedMins ? ` (${t.estimatedMins} min estimated)` : ""}`];
      const made = createdText(createdOf(t, env));
      lines.push(made[0].toUpperCase() + made.slice(1));
      if (t.startDate) lines.push(`Starts: ${dayOf(t.startDate)}`);
      if (goal) lines.push(`Goal: ${clip(goal.title, 100)}`);
      if ((t.tags || []).length) lines.push(`Tags: ${t.tags.join(", ")}`);
      if (t.completedAt) lines.push(`Completed: ${String(t.completedAt).slice(0, 16).replace("T", " ")}`);
      const notes = plainText(t.notes);
      if (notes) lines.push("", "Notes:", notes.slice(0, 6000));
      const subs = Array.isArray(t.subtasks) ? t.subtasks : [];
      if (subs.length) lines.push("", "Subtasks:", ...subs.map((s: any) => `- [${s?.done ? "x" : " "}] ${clip(s?.title, 200)}`));
      if (kids.length) lines.push("", "Subtasks made into tasks:", ...kids.map((k) => `- ${taskLine(k, today)}`));
      if ((t.comments || []).length) lines.push("", `${t.comments.length} comment(s) in the app.`);
      return { text: lines.join("\n") };
    }
    if (name === "priority_matrix") {
      let open = tasks.filter((t) => topLevel(t) && isOpen(t));
      if (a.project) open = open.filter((t) => String(t.project || "").toLowerCase().includes(String(a.project).toLowerCase()));
      const q: Record<string, any[]> = { "Do First": [], Plan: [], "Quick Wins": [], Eliminate: [] };
      for (const t of open) q[quadrantOf(t)].push(t);
      const lines: string[] = ["Impact = priority; effort = estimated minutes (30 when not set; over 90 is high effort)."];
      for (const [k, list] of Object.entries(q)) {
        list.sort((x, y) => (dayOf(x.due) || "9999").localeCompare(dayOf(y.due) || "9999"));
        lines.push("", `${k} (${list.length}):`, ...list.slice(0, 15).map((t) => `- ${taskLine(t, today)}`), ...(list.length > 15 ? [`- and ${list.length - 15} more`] : []));
      }
      return { text: lines.join("\n") };
    }
    if (name === "list_projects") {
      const projects = (await data.readList("projects")).filter((p: any) => p && p.id != null);
      const done = (p: any) => /^(done|complete|completed|archived|cancelled)$/i.test(String(p.status || ""));
      const shown = projects.filter((p: any) => a.include_done || !done(p));
      if (!shown.length) return { text: "No projects." };
      return { text: shown.map((p: any) => { const n = tasks.filter((t) => isOpen(t) && (String(t.projectId) === String(p.id) || (!t.projectId && t.project === p.name))).length; return `- #${p.id} ${clip(p.name, 100)}${p.status ? ` · ${p.status}` : ""}${p.due || p.endDate ? ` · due ${dayOf(p.due || p.endDate)}` : ""} · ${n} open task${n === 1 ? "" : "s"}`; }).join("\n") };
    }
    if (name === "list_goals") {
      const goals = (await data.readList("goals")).filter((g: any) => g && g.id != null);
      if (!goals.length) return { text: "No goals." };
      return { text: goals.map((g: any) => { const ids = new Set((g.linkedTaskIds || []).map(String)); const open = tasks.filter((t) => isOpen(t) && (ids.has(String(t.id)) || String(t.linkedGoalId) === String(g.id))); return `- #${g.id} ${clip(g.title, 100)} · ${Number(g.pct) || 0}%${g.target || g.deadline || g.due ? ` · by ${dayOf(g.target || g.deadline || g.due) || clip(g.target || g.deadline || g.due, 20)}` : ""}${open.length ? ` · open: ${open.slice(0, 5).map((t) => `#${t.id} ${clip(t.title, 50)}`).join("; ")}` : ""}`; }).join("\n") };
    }
    // calendar
    const from = a.from ? parseDay(a.from, today) : today;
    if (!from) return err(`Couldn't read "${clip(a.from, 40)}".`);
    let to = a.to ? parseDay(a.to, today) : addDays(from, 6);
    if (!to) return err(`Couldn't read "${clip(a.to, 40)}".`);
    if (to < from) to = from;
    if (to > addDays(from, 30)) to = addDays(from, 30);
    return { text: calendarDays(from, to, await data.readList("calEvents"), await data.readList("calGrid"), tasks).join("\n") };
  }

  if (name === "search_notes" || name === "get_note") {
    const notes = (await data.readNotes()).map((s) => s.item);
    const text = (n: any) => (n.bodyHtml && String(n.bodyHtml).trim() ? plainText(n.bodyHtml) : String(n.body || ""));
    if (name === "get_note") {
      const f = findItem(notes, a.note, "title", "note");
      if ("error" in f) return err(f.error);
      const n: any = f.item;
      const body = text(n);
      return { text: [`#${n.id} ${n.title || "(untitled)"}`, `${n.noteType || "Note"}${(n.tags || []).length ? ` · tags: ${n.tags.join(", ")}` : ""}${n.updatedAt || n.updated ? ` · updated ${String(n.updatedAt || n.updated).slice(0, 10)}` : ""}`, "", body.length > 30000 ? `${body.slice(0, 30000)}\n…(cut by LevelUp at 30,000 characters)` : body || "(empty)"].join("\n") };
    }
    const words = String(a.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return err("Say what to look for.");
    const hits = notes.map((n) => { const title = String(n.title || "").toLowerCase(); const hay = `${title} ${text(n).toLowerCase()} ${(n.tags || []).join(" ").toLowerCase()}`; return { n, ok: words.every((w) => hay.includes(w)), inTitle: words.every((w) => title.includes(w)) }; }).filter((x) => x.ok);
    hits.sort((x, y) => Number(y.inTitle) - Number(x.inTitle) || String(y.n.updatedAt || y.n.updated || "").localeCompare(String(x.n.updatedAt || x.n.updated || "")));
    const n = LIMIT(a.limit, 15, 50);
    if (!hits.length) return { text: "No notes match." };
    return { text: [`${hits.length} note${hits.length === 1 ? "" : "s"}${hits.length > n ? `, the first ${n}` : ""}:`, ...hits.slice(0, n).map(({ n: x }) => `- #${x.id} ${clip(x.title, 100) || "(untitled)"} · ${clip(text(x), 140)}`)].join("\n") };
  }

  if (name === "create_note") {
    const title = clip(a.title, 300);
    if (!title) return err("A note needs a title.");
    const notes = (await data.readNotes()).map((s) => s.item);
    const type = NOTE_TYPES.find((t) => t.toLowerCase() === String(a.note_type ?? "").trim().toLowerCase()) || "Note";
    const n = { id: env.newId(notes.map((x) => x.id)), title, body: String(a.body ?? "").slice(0, 200000), bodyHtml: "", noteType: type, para: "Resource", source: "Claude", sourceUrl: "", readingStatus: "Inbox", favorite: false, tags: arr(a.tags).map((x) => clip(x, 60)).slice(0, 30), scope: { personal: false, business: false }, updated: env.nowIso, updatedAt: env.nowIso, starred: false, linkedTaskIds: [], linkedProjectIds: [], createdBy: env.userName, createdAt: env.nowIso };
    await data.write("notes", [{ item: n, baseRaw: null }]);
    return { text: `Added note #${n.id} "${n.title}".`, changed: { kind: "note", id: String(n.id), action: "create" } };
  }

  // ── task writes ──
  const stored = await data.readTasks();
  const tasks = stored.map((s) => s.item);
  const rawOf = (t: any) => stored.find((s) => s.item === t)?.raw ?? null;
  const goalsAfter = async (before: any, after: any[]) => {
    // linked goals' percent, as setTaskStatus → autoCalcGoalPctBidirectional
    const goals = await data.readList("goals");
    const touched = goals.filter((g: any) => (g.linkedTaskIds || []).some((x: unknown) => String(x) === String(before.id)) || String(before.linkedGoalId) === String(g.id));
    const changes = touched.map((g: any) => ({ g, pct: goalPct(g, after) })).filter((x) => x.pct !== null && x.pct !== x.g.pct);
    if (changes.length) await data.writeGoals(changes.map((x) => ({ item: { ...x.g, pct: x.pct }, base: x.g })));
    return changes.map((x) => `goal "${clip(x.g.title, 60)}" is now ${x.pct}%`);
  };
  const saved = async (items: Array<{ item: any; baseRaw: string | null }>) => {
    const r = await data.write("tasks", items);
    return r.conflicts.length ? `It was just changed on one of your devices, so nothing was saved. Read it again and retry.` : null;
  };

  if (name === "create_task") {
    const title = clip(a.title, 300);
    if (!title) return err("A task needs a title.");
    let projectId: any = null, project = "", goalId: any = null;
    if (a.project) { const f = findItem((await data.readList("projects")).filter((p: any) => p && p.id != null), a.project, "name", "project"); if ("error" in f) return err(f.error); projectId = (f.item as any).id; project = (f.item as any).name; }
    if (a.goal) { const f = findItem((await data.readList("goals")).filter((g: any) => g && g.id != null), a.goal, "title", "goal"); if ("error" in f) return err(f.error); goalId = (f.item as any).id; }
    const due = a.due != null && a.due !== "" ? parseDay(a.due, today) : "";
    if (due === null) return err(`Couldn't read the date "${clip(a.due, 40)}". Use YYYY-MM-DD, "tomorrow", "next friday" or "Oct 30".`);
    const st = a.status ? statusOf(a.status) : "Not Started";
    if (!st) return err(`Unknown status "${clip(a.status, 30)}".`);
    const pri = a.priority ? priorityOf(a.priority) : "Medium";
    if (!pri) return err("Priority is High, Medium or Low.");
    const rec = a.recurring ? RECURRING.find((r) => r.toLowerCase() === String(a.recurring).trim().toLowerCase()) : "None";
    if (!rec) return err(`Repeat is one of: ${RECURRING.join(", ")}.`);
    const start = a.start_time ? parseTime(a.start_time) : "";
    if (start === null) return err("start_time is HH:MM (or like 3pm).");
    let t: any = {
      id: env.newId(tasks.map((x) => x.id)), title, notes: String(a.notes ?? "").slice(0, 4000), priority: pri, status: "Not Started", smartList: "Task Intake",
      startDate: "", endDate: due, due, startTime: start, endTime: "", estimatedMins: Math.max(0, Math.floor(Number(a.estimated_minutes) || 0)), actualMins: 0,
      energy: "medium", context: "", location: "Anywhere", pi: "Process", recurring: rec, projectId, project, linkedGoalId: goalId, assignedTo: null, delegatedTo: null,
      snoozeUntil: "", reminder: "", myDay: !!a.my_day, isWorkTask: true, tags: arr(a.tags).map((x) => clip(x, 60)).slice(0, 30), scope: { personal: false, business: false },
      subtasks: arr(a.subtasks).map((s, i) => ({ id: i + 1, title: clip(typeof s === "string" ? s : s?.title, 300), done: false })).filter((s) => s.title).slice(0, 100),
      linkedNoteIds: [], predecessorIds: [], comments: [], createdBy: env.userName, createdAt: env.nowIso, source: "Claude",
    };
    if (st !== "Not Started") t = withStatus(t, st, env.nowIso);
    const bad = await saved([{ item: t, baseRaw: null }]);
    if (bad) return err(bad);
    const extra = goalId != null ? await goalsAfter(t, [...tasks, t]) : [];
    return { text: `Added task: ${taskLine(t, today)}${extra.length ? `\n${extra.join("; ")}` : ""}`, changed: { kind: "task", id: String(t.id), action: "create" } };
  }

  if (name === "update_task" || name === "complete_task" || name === "add_subtasks") {
    const f = findItem(tasks, a.task, "title", "task");
    if ("error" in f) return err(f.error);
    const cur: any = f.item;
    let t: any = { ...cur };
    const changed: string[] = [];
    let status: string | null = null;
    if (name === "complete_task") status = a.done === false ? "Not Started" : "Done";
    if (name === "add_subtasks") {
      const titles = arr(a.titles).map((s) => clip(typeof s === "string" ? s : s?.title, 300)).filter(Boolean).slice(0, 100);
      if (!titles.length) return err("No subtask titles given.");
      const subs = Array.isArray(t.subtasks) ? [...t.subtasks] : [];
      let next = subs.reduce((m: number, s: any) => Math.max(m, Number(s?.id) || 0), 0);
      for (const title of titles) subs.push({ id: ++next, title, done: false });
      t.subtasks = subs;
      changed.push(`${titles.length} subtask${titles.length === 1 ? "" : "s"} added`);
    }
    if (name === "update_task") {
      if (a.title != null) { const v = clip(a.title, 300); if (!v) return err("The title can't be empty."); t.title = v; changed.push("title"); }
      if (a.notes != null) { t.notes = String(a.notes).slice(0, 4000); changed.push("notes"); }
      if (a.due !== undefined) { const d = a.due === "" || a.due === null ? "" : parseDay(a.due, today); if (d === null) return err(`Couldn't read the date "${clip(a.due, 40)}".`); t.due = d; t.endDate = d; changed.push(d ? `due ${d}` : "due date cleared"); }
      if (a.priority != null) { const p = priorityOf(a.priority); if (!p) return err("Priority is High, Medium or Low."); t.priority = p; changed.push(`priority ${p}`); }
      if (a.status != null) { status = statusOf(a.status); if (!status) return err(`Unknown status "${clip(a.status, 30)}". Use one of: ${TASK_STATUSES.join(", ")}.`); }
      if (a.my_day != null) { t.myDay = !!a.my_day; changed.push(t.myDay ? "in My Day" : "out of My Day"); }
      if (a.project !== undefined) {
        if (!a.project) { t.projectId = null; t.project = ""; changed.push("project cleared"); }
        else { const pf = findItem((await data.readList("projects")).filter((p: any) => p && p.id != null), a.project, "name", "project"); if ("error" in pf) return err(pf.error); t.projectId = (pf.item as any).id; t.project = (pf.item as any).name; changed.push(`project ${t.project}`); }
      }
      if (a.tags != null) { t.tags = arr(a.tags).map((x) => clip(x, 60)).slice(0, 30); changed.push("tags"); }
      if (a.estimated_minutes != null) { t.estimatedMins = Math.max(0, Math.floor(Number(a.estimated_minutes) || 0)); changed.push(`${t.estimatedMins} min estimated`); }
      for (const [k, field] of [["start_time", "startTime"], ["end_time", "endTime"]] as const) {
        if (a[k] === undefined) continue;
        const v = a[k] === "" || a[k] === null ? "" : parseTime(a[k]);
        if (v === null) return err(`${k} is HH:MM (or like 3pm).`);
        t[field] = v; changed.push(v ? `${k.replace("_", " ")} ${v}` : `${k.replace("_", " ")} cleared`);
      }
    }
    const items: Array<{ item: any; baseRaw: string | null }> = [];
    let copy: any = null;
    if (status && status !== cur.status) {
      const wasDone = cur.status === "Done", nowDone = status === "Done";
      t = withStatus(t, status, env.nowIso);
      if (status === "Someday") t.myDay = false;
      changed.push(nowDone ? "done" : wasDone ? `reopened (${status})` : status);
      if (nowDone && !wasDone) copy = recurringCopy(t, tasks, env.newId(tasks.map((x) => x.id)), env.nowIso, today);
    } else if (name === "complete_task") {
      return { text: `"${clip(cur.title, 100)}" is already ${cur.status === "Done" ? "done" : "open"}.` };
    } else if (changed.length) t.updatedAt = env.nowIso;
    if (!changed.length) return err("Nothing to change: send at least one field.");
    items.push({ item: t, baseRaw: rawOf(cur) });
    if (copy) items.push({ item: copy, baseRaw: null });
    const bad = await saved(items);
    if (bad) return err(bad);
    const after = tasks.map((x) => (x === cur ? t : x)).concat(copy ? [copy] : []);
    const extra = (cur.status === "Done") !== (t.status === "Done") ? await goalsAfter(cur, after) : [];
    const lines = [`Updated: ${taskLine(t, today)} (${changed.join(", ")})`];
    if (copy) lines.push(`Next copy of this repeating task: ${taskLine(copy, today)}`);
    if (extra.length) lines.push(extra.join("; "));
    return { text: lines.join("\n"), changed: { kind: "task", id: String(t.id), action: name } };
  }

  return err(`Unknown tool: ${clip(name, 60)}`);
}
