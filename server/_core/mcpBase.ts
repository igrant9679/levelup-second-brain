/**
 * Shared ground of LevelUp's tools for Claude (mcpTools.ts, mcpObjects.ts): how data is reached, how days are
 * read, what a task's facts are, and text in and out. Pure, so it is tested without a database.
 */
import { calOccurrencesBetween, calShownRows } from "./calRecur";
import { dayIn, DEFAULT_TZ } from "./userTime";

export const TASK_STATUSES = ["Not Started", "Pending", "Scheduled", "In Progress", "Done", "Someday"] as const;
export const RECURRING = ["None", "Daily", "Weekdays", "Weekly", "Bi-weekly", "Monthly", "Yearly"];
export const PRIORITIES = ["High", "Medium", "Low"];
export const NOTE_TYPES = ["Note", "Meeting", "Decision", "Idea", "Project", "Reference"];

export type Stored = { item: any; raw: string };
/** What the connector can read and write item by item: the three tables, the JSON lists, and Money's lists. */
export const ROW_KINDS = ["tasks", "notes", "ideas"] as const;
export const LIST_KINDS = ["projects", "goals", "clusters", "programs", "habits", "journal", "contacts", "opportunities", "mindmaps", "sheets", "decks", "calEvents", "calGrid", "coachTrash", "noteFolders"] as const;
export const MONEY_KINDS = ["fin.transactions", "fin.bills", "fin.accounts", "fin.goals", "fin.incomeStreams", "fin.investments", "fin.categories", "fin.rules"] as const;
export type DataKind = (typeof ROW_KINDS)[number] | (typeof LIST_KINDS)[number] | (typeof MONEY_KINDS)[number];
export interface McpData {
  /** every stored item of one kind, each with the raw JSON its write is checked against */
  read(kind: DataKind): Promise<Stored[]>;
  /** Writes / removes items; `baseRaw` is the stored raw it was changed from (null = new). All or nothing: ids refused as changed elsewhere come back in `conflicts`. */
  write(kind: DataKind, items: Array<{ item: any; baseRaw: string | null }>, deletes?: Stored[]): Promise<{ conflicts: string[] }>;
  /** the people in the owner's workspace, for sharing */
  members(): Promise<Array<{ id: number; name: string }>>;
  /** one of the app's own procedures, as the owner (bookmarks, time, custom fields, rules, PM records, note trash) */
  call(path: string, input?: any): Promise<any>;
}
export interface ToolEnv {
  today: string; // owner's local YYYY-MM-DD
  tz?: string; // owner's time zone (created dates are stored as UTC moments)
  nowIso: string;
  userName: string;
  /** the owner's account id (-354: to read what teammates said on a task) */
  userId?: number;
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
// ─── tool schemas ──────────────────────────────────────────────────────────
export const str = (d: string) => ({ type: "string", description: d });
export const list = (d: string) => ({ type: "array", items: { type: "string" }, description: d });
export const obj = (d: string) => ({ type: "object", description: d });
export const READ = { readOnlyHint: true, openWorldHint: false };
export const ADD = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
export const CHANGE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
export const REMOVE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };

export const DOW = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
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
export const dayOf = (v: unknown) => { const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? "")); return m ? m[1] : ""; };
/** A moment as the owner's local day; a bare day stays as it is; "" when it can't be read. */
export const localDay = (v: unknown, tz?: string): string => { const d = dayIn(tz || DEFAULT_TZ, v as any); return DAY_RE.test(d) ? d : ""; };
/** The client's _taskCreated (app-2-home-tasks.js): est = no date was saved, read from a clock-style id. */
export function createdOf(t: any, env: { tz?: string; nowIso: string }): { day: string; est: boolean } {
  const day = t?.createdAt ? localDay(t.createdAt, env.tz) : "";
  if (day) return { day, est: false };
  const n = typeof t?.id === "number" ? t.id : NaN;
  if (n > 1e12 && n <= new Date(env.nowIso).getTime() + 86400000) return { day: localDay(n, env.tz), est: true };
  return { day: "", est: false };
}
export const createdText = (c: { day: string; est: boolean }) => (c.day ? `created ${c.est ? "about " : ""}${c.day}` : "created date not saved");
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
export const priorityOf = (v: unknown) => { const p = String(v ?? "").trim().toLowerCase(); return PRIORITIES.find((x) => x.toLowerCase() === p) || null; };
export const isOpen = (t: any) => t.status !== "Done" && t.status !== "Someday";
export const topLevel = (t: any) => !t.parentTaskId;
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
export const clip = (s: unknown, n: number) => { const t = String(s ?? "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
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
export const arr = (v: unknown): any[] => (Array.isArray(v) ? v : v == null || v === "" ? [] : String(v).split(",").map((s) => s.trim()).filter(Boolean));

// ─── repeating tasks (the client's _nextRecurringDue / maybeSpawnRecurring) ─
export function parseRule(v: unknown): any { if (v && typeof v === "object") return { ...(v as any) }; try { const j = JSON.parse(String(v || "")); return j && typeof j === "object" ? j : {}; } catch { return {}; } }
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

// ─── rich text in and out ──────────────────────────────────────────────────
// The app stores some text as HTML and shows it as HTML. Claude writes Markdown; nothing it sends is ever
// stored as HTML itself: everything is escaped first, then a few marks are turned into tags.
const escHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
function inlineMd(t: string): string {
  const keep: string[] = [];
  const hold = (html: string) => `\u0001${keep.push(html) - 1}\u0001`;
  const marks = (x: string) => x.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*\w])\*([^*\s][^*\n]*)\*(?!\*)/g, "$1<em>$2</em>");
  return marks(escHtml(t.replace(/\u0001/g, ""))
    .replace(/`([^`\n]+)`/g, (_m, c) => hold(`<code>${c}</code>`))
    .replace(/\[([^\]\n]{1,300})\]\((https?:\/\/[^\s()]{1,1000})\)/g, (_m, l, u) => hold(`<a href="${u}" target="_blank" rel="noopener">${marks(l)}</a>`)))
    .replace(/\u0001(\d+)\u0001/g, (_m, i) => keep[+i]).replace(/\u0001(\d+)\u0001/g, (_m, i) => keep[+i]);
}
export function mdToHtml(md: unknown): string {
  const out: string[] = [];
  let list = "", para: string[] = [];
  const endPara = () => { if (para.length) out.push(`<p>${para.join("<br>")}</p>`); para = []; };
  const endList = () => { if (list) out.push(`</${list}>`); list = ""; };
  for (const line of String(md ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    const h = /^(#{1,4})\s+(.+)$/.exec(line), li = /^\s*(?:([-*+])|\d{1,3}[.)])\s+(.*)$/.exec(line);
    if (h) { endPara(); endList(); out.push(`<h${h[1].length}>${inlineMd(h[2])}</h${h[1].length}>`); }
    else if (li) { endPara(); const kind = li[1] ? "ul" : "ol"; if (list !== kind) { endList(); out.push(`<${kind}>`); list = kind; } out.push(`<li>${inlineMd(li[2])}</li>`); }
    else if (!line.trim()) { endPara(); endList(); }
    else { endList(); para.push(inlineMd(line)); }
  }
  endPara(); endList();
  return out.join("");
}
export function htmlToMd(html: unknown): string {
  const s = String(html ?? "");
  if (!/<[a-z!/]/i.test(s)) return plainText(s);
  return plainText(s
    .replace(/<h([1-6])[^>]*>/gi, (_m, n) => `\n${"#".repeat(+n)} `)
    .replace(/<(\/?)(strong|b)(\s[^>]*)?>/gi, "**").replace(/<(\/?)(em|i)(\s[^>]*)?>/gi, "*").replace(/\*{4,}/g, "")
    .replace(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, "[$2]($1)")
    .replace(/<img[^>]*>/gi, "[picture]").replace(/<\/t[dh]>\s*<t[dh][^>]*>/gi, " | ").replace(/<\/tr>/gi, "\n"));
}
/** Pictures, tables and embeds: things Claude's text can't carry, so text holding them is never replaced. */
export const holdsMedia = (html: unknown) => /<(img|table|video|audio|iframe|svg|canvas)\b/i.test(String(html ?? ""));
