/**
 * Calendar events for Claude (build -328): LevelUp's own and the connected Outlook / Google ones.
 *
 *   - An outside event is changed through the app's own two-way procedure (oauthSync.calendarWrite). That
 *     refuses a meeting with other guests and never invites anyone, so nothing Claude does here makes
 *     Outlook or Google write to other people.
 *   - The provider goes first, then LevelUp's row. The row is the one the next pull would make
 *     (_calSyncOne / _calOutlookPayload in client/public/js/app-part2.js), so no event shows twice.
 *   - A create that got no answer is reported as unknown and never tried again from here.
 */
import { addDays, clip, isOpen, dayOf, parseDay, parseTime, topLevel, type Stored, type ToolResult } from "./mcpBase";
import { calOccurrencesBetween, calRule, calShownRows, dayNum } from "./calRecur";
import type { Ctx } from "./mcpObjects";

export const isOutside = (e: any) => !!(e && (e.source === "microsoft" || (e.source === "google" && e.acct)));
const slotOf = (e: any): string => String(e?.acct || "microsoft");
const brand = (slot: string) => (slot.startsWith("google") ? "Google Calendar" : "Outlook");
const err = (text: string): ToolResult => ({ text, isError: true });
/** The client's _luHash: a row pulled from the provider has an id made from it, so the two must agree. */
const rowHash = (s: string) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16); };
const HM = /^\d{1,2}:\d{2}$/;
const mins = (t: string) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + m; };
/** an end of 00:00 is the midnight that closes the day */
const endMins = (t: string) => mins(t) || 1440;
const hm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** The grid's own fields, worked out from the ones a person sets. */
export function shapeEvent(cur: any, next: any, keys: Set<string>): string | null {
  const last = next._endDate;
  delete next._endDate;
  if (!next.dateStr && (!cur || keys.has("dateStr"))) return "An event needs a date.";
  const wasDay = !!cur?.isAllDay, allDay = !!next.isAllDay;
  next.isAllDay = allDay ? 1 : 0;
  if (!next.start && !allDay) next.start = cur?.time && /^\d{2}:\d{2}$/.test(cur.time) ? cur.time : "09:00";
  if (!allDay || next.start) {
    if (!HM.test(String(next.start))) return null; // an old free-text time: leave the grid fields as they are
    const past = cur && !wasDay && cur.spanMins > 0 && !keys.has("end");
    if (past && keys.has("start")) next.end = hm((mins(next.start) + Number(cur.spanMins)) % 1440);
    const moved = !past && cur && !wasDay && keys.has("start") && !keys.has("end") && HM.test(String(cur.start)) && HM.test(String(cur.end)) && endMins(cur.end) > mins(cur.start);
    if (moved) next.end = hm(Math.min(mins(next.start) + endMins(cur.end) - mins(cur.start), 1439)); // moved: same length
    if (!next.end) next.end = hm(Math.min(mins(next.start) + 60, 1439));
    next.time = next.start; next.hour = +next.start.slice(0, 2); next.minute = +next.start.slice(3, 5);
    const e = endMins(next.end);
    next.endHour = Math.min(24, Math.max(next.hour + 1, Math.ceil(e / 60)));
  } else { next.time = ""; next.hour = next.hour ?? 8; next.minute = 0; next.endHour = next.endHour ?? 9; }
  // an event that runs past its first day
  if (allDay !== wasDay || keys.has("end")) { delete next.spanMins; if (!allDay) delete next.spanDays; }
  if (allDay) delete next.spanMins;
  if (last !== undefined) {
    if (!allDay && last && last !== next.dateStr) return "end_date is for all-day events. Give a timed event a start and an end on one day.";
    if (last && last < next.dateStr) return "end_date is before the event's date.";
    const days = last ? dayNum(last) - dayNum(next.dateStr) + 1 : 1;
    if (days > 366) return "An event can run for at most a year.";
    if (days > 1) next.spanDays = days; else delete next.spanDays;
  }
  if (!allDay && !(next.spanMins > 0) && endMins(next.end) <= mins(next.start)) return "The event ends before it starts.";
  if (next.rrule === null) delete next.rrule;
  if (next.dateStr) {
    const dow = new Date(dayNum(next.dateStr) * 86400000).getUTCDay();
    next.day = (dow + 6) % 7;
    if (next.rrule?.freq === "weekly" && !(next.rrule.byDay || []).length) next.rrule = { ...next.rrule, byDay: [dow] };
    if (next.rrule?.until && next.rrule.until < next.dateStr) return "The repeat ends before the event starts.";
  }
  if (next.rrule && next.spanDays > 1) return "A repeating event can't run over several days here.";
  return null;
}

// ─── outside calendars ─────────────────────────────────────────────────────
export interface OutsideCal { slot: string; email: string }
export async function outsideCals(ctx: Ctx): Promise<OutsideCal[]> {
  const r = await ctx.env.data.call("oauthSync.accounts");
  return (Array.isArray(r?.accounts) ? r.accounts : []).filter((a: any) => a?.can?.calendar).map((a: any) => ({ slot: String(a.slot), email: String(a.email || brand(a.slot)) }));
}
export const calNames = (l: OutsideCal[]) => ["LevelUp (the default)", ...l.map((c) => `${c.email} (${brand(c.slot)})`)].join("; ");

/** Which calendar a new event goes on. null = LevelUp's own. */
async function pickCal(v: unknown, ctx: Ctx): Promise<OutsideCal | null | { error: string }> {
  const s = String(v ?? "").trim().toLowerCase();
  if (!s || /^level ?up/.test(s)) return null;
  const all = await outsideCals(ctx);
  const hit = all.filter((c) => c.email.toLowerCase() === s || c.slot === s);
  const kind = hit.length ? hit : /^(outlook|microsoft|office|office ?365)$/.test(s) ? all.filter((c) => brand(c.slot) === "Outlook") : /^(google|gmail|google calendar)$/.test(s) ? all.filter((c) => c.slot.startsWith("google")) : all.filter((c) => c.email.toLowerCase().includes(s));
  if (kind.length === 1) return kind[0];
  return { error: `calendar ${kind.length ? "matches more than one" : `"${clip(v, 60)}" isn't connected`}. Choose one of: ${calNames(all)}.` };
}

/** What the provider is told: local wall-clock times in the owner's zone (_calOutlookPayload). */
export function outsideBody(row: any) {
  const base = { title: String(row.title || "(No title)").slice(0, 255), location: String(row.location || "").slice(0, 255), body: String(row.desc || row.description || "").slice(0, 4000) };
  const rule = calRule(row), recurrence = rule ? { freq: rule.freq, interval: rule.interval, startDate: row.dateStr, ...(rule.freq === "weekly" && rule.byDay.length ? { byDay: rule.byDay } : {}), ...(rule.until ? { until: rule.until } : rule.count ? { count: rule.count } : {}) } : undefined;
  const more = recurrence ? { recurrence } : {};
  if (row.isAllDay) return { ...base, start: `${row.dateStr}T00:00:00`, end: `${addDays(row.dateStr, Math.max(1, Number(row.spanDays) || 1))}T00:00:00`, isAllDay: true, ...more };
  const s = mins(row.start), end = row.spanMins > 0 ? s + Number(row.spanMins) : endMins(row.end);
  return { ...base, start: `${row.dateStr}T${hm(s)}:00`, end: `${addDays(row.dateStr, Math.floor(end / 1440))}T${hm(end % 1440)}:00`, isAllDay: false, ...more };
}

type Sent = { ok: true; id?: string; webLink?: string | null; gone?: boolean } | { ok: false; gone?: boolean; text: string };
async function send(ctx: Ctx, slot: string, op: "create" | "update" | "delete", row: any): Promise<Sent> {
  const where = brand(slot);
  let r: any;
  try { r = await ctx.env.data.call("oauthSync.calendarWrite", { provider: slot, op, ...(op === "create" ? {} : { extId: String(row.extId) }), timeZone: ctx.env.tz || "UTC", ...(op === "delete" ? {} : { event: outsideBody(row) }) }); }
  catch (e: any) {
    if (e?.code === "PRECONDITION_FAILED") return { ok: false, text: `${where} needs the owner to sign in again: Settings → Accounts → Reconnect. Nothing was changed.` };
    if (e?.code === "BAD_REQUEST") return { ok: false, text: `${where} can't take that event: ${clip(e?.message, 200)}. Nothing was changed.` };
    return { ok: false, text: `${where} didn't answer, so LevelUp can't tell whether ${op === "create" ? "the event was added" : "the change was made"}. Look at that calendar before trying again.` };
  }
  if (r?.ok) return { ok: true, id: r.id, webLink: r.webLink, gone: !!r.gone };
  if (r?.gone) return { ok: false, gone: true, text: `That event no longer exists in ${where}.` };
  if (r?.readOnly) return { ok: false, text: `That meeting has other guests, so it can only be changed in ${where}, where they are told about it.` };
  if (r?.status === 401 || r?.status === 403) return { ok: false, text: `${where} refused: that account may need Settings → Accounts → Reconnect. Nothing was changed.` };
  return { ok: false, text: `${where} didn't accept it${r?.status ? ` (answer ${r.status})` : ""}. Nothing was changed.` };
}

const when = (e: any) => `${e.dateStr}${e.isAllDay ? (e.spanDays > 1 ? ` to ${addDays(e.dateStr, e.spanDays - 1)}, all day` : ", all day") : ` ${e.start}–${e.end}`}`;
const LATER = "LevelUp's own copy couldn't be updated just now; the next calendar sync brings it in line.";

/** A new event whose `calendar` names a connected account. undefined = it belongs on LevelUp's own calendar. */
export async function createOutside(next: any, ctx: Ctx): Promise<ToolResult | undefined> {
  const cal = await pickCal(next.calName, ctx);
  if (cal && "error" in cal) return err(cal.error);
  if (!cal) { delete next.calName; return undefined; }
  if ((next.attendees || []).length) return err(`LevelUp never invites people. Leave attendees out, and add the guests in ${brand(cal.slot)} so they get the invitation.`);
  const r = await send(ctx, cal.slot, "create", next);
  if (!r.ok) return err(r.text);
  const row = {
    ...next, source: cal.slot.startsWith("google") ? "google" : "microsoft", acct: cal.slot, calKey: cal.slot, calName: cal.email, extId: String(r.id || ""), editable: true, organizer: "", attendees: [], webLink: r.webLink || null,
    // a series is replaced by the provider's own occurrences at the next pull
    ...(calRule(next) ? {} : { id: `${cal.slot === "microsoft" ? "ms" : cal.slot}:${rowHash(String(r.id || ""))}` }),
  };
  if (!row.color || row.color === "var(--ac)") row.color = "var(--ach)";
  const kept = await ctx.write("calGrid", [{ item: row, baseRaw: null }]).catch(() => false);
  return { text: [`Added calendar event #${row.id} "${clip(row.title, 120)}" to ${cal.email} (${brand(cal.slot)}) · ${when(row)}. Nobody was invited.`, ...(kept ? [] : [LATER])].join("\n"), changed: { kind: "event", id: String(row.id), action: "create" } };
}

const LOCAL_ONLY = new Set(["color", "linkedTaskId"]); // LevelUp's own, never sent
/** Change an outside event. `next` holds the new values, already checked. */
export async function updateOutside(f: Stored, next: any, keys: Set<string>, changed: string[], ctx: Ctx): Promise<ToolResult> {
  const cur = f.item, where = brand(slotOf(cur));
  const outward = Array.from(keys).filter((k) => !LOCAL_ONLY.has(k));
  if (outward.length) {
    if (cur.editable !== true || !cur.extId) return err(`This is a meeting with other people, or on a calendar LevelUp can only read. Change it in ${where}${cur.webLink ? `: ${cur.webLink}` : "."}`);
    if (keys.has("attendees")) return err(`Guests are added in ${where}, so they get the invitation.`);
    if (keys.has("rrule")) return err(`How an event repeats is changed in ${where}. Here one occurrence can be moved, changed or deleted.`);
    if (keys.has("desc") && String(cur.desc || "").length >= (where === "Outlook" ? 250 : 1990)) return err(`LevelUp holds only the start of that description, so replacing it would lose the rest. Change it in ${where}.`);
    const why = shapeEvent(cur, next, keys);
    if (why) return err(why);
    const r = await send(ctx, slotOf(cur), "update", next);
    if (!r.ok) {
      if (r.gone) { await ctx.write("calGrid", [], [f]).catch(() => false); return err(`${r.text} It is off LevelUp's calendar too.`); }
      return err(r.text);
    }
  }
  const kept = await ctx.write("calGrid", [{ item: next, baseRaw: f.raw }]).catch(() => false);
  if (!kept && !outward.length) return err("It was just changed on one of your devices, so nothing was saved. Read it again and retry.");
  return { text: [`Updated calendar event #${cur.id} "${clip(next.title, 120)}" (${changed.join(", ")})${outward.length ? ` in ${where} too` : ""} · ${when(next)}${cur.seriesMasterId ? ". Only this occurrence of the series changed" : ""}.`, ...(kept ? [] : [LATER])].join("\n"), changed: { kind: "event", id: String(cur.id), action: "update" } };
}

export async function deleteOutside(f: Stored, ctx: Ctx): Promise<ToolResult> {
  const cur = f.item, where = brand(slotOf(cur));
  if (cur.editable !== true || !cur.extId) return err(`This is a meeting with other people, or on a calendar LevelUp can only read. Cancel or decline it in ${where}, so they are told${cur.webLink ? `: ${cur.webLink}` : "."}`);
  const r = await send(ctx, slotOf(cur), "delete", cur);
  if (!r.ok) return err(r.text);
  const kept = await ctx.write("calGrid", [], [f]).catch(() => false);
  const series = calRule(cur) ? " and all its repeats" : cur.seriesMasterId ? " (only this occurrence of the series)" : "";
  return { text: [`Deleted "${clip(cur.title, 120)}" (${when(cur)})${series} from ${where} and LevelUp. ${where === "Outlook" ? "Outlook keeps it in Deleted Items" : "Google Calendar keeps it in its Trash for 30 days"}; restore_item can't bring it back.`, ...(kept ? [] : [LATER])].join("\n"), changed: { kind: "event", id: String(cur.id), action: "delete" } };
}

// ─── reading days ──────────────────────────────────────────────────────────
export interface DayItem { start: string; end: string; allDay: boolean; title: string; row: any; cont?: boolean }
/** What each day holds, repeats expanded and events that run over several days shown on each (_calLocalEventsOn). */
export function eventsByDay(grid: any[], from: string, to: string): Map<string, DayItem[]> {
  const out = new Map<string, DayItem[]>(), shown = calShownRows(grid);
  const long = shown.reduce((m, e) => Math.max(m, Math.min(366, Number(e?.spanDays) || 0), Math.ceil((Number(e?.spanMins) || 0) / 1440) + 1), 1);
  const put = (day: string, i: DayItem) => { if (day < from || day > to) return; const l = out.get(day); if (l) l.push(i); else out.set(day, [i]); };
  for (const o of calOccurrencesBetween(shown, addDays(from, -long), to)) {
    const e = o.row, allDay = !!(e.isAllDay || e.allDay), base = { allDay, title: o.title, row: e };
    put(o.date, { ...base, start: allDay ? "" : o.start, end: allDay ? "" : e.spanMins > 0 ? "24:00" : o.end });
    if (allDay) for (let n = 1; n < Math.min(366, Number(e.spanDays) || 1); n++) put(addDays(o.date, n), { ...base, start: "", end: "", cont: true });
    else if (e.spanMins > 0 && HM.test(o.start)) {
      const stop = mins(o.start) + Number(e.spanMins);
      for (let n = 1; n * 1440 < stop; n++) put(addDays(o.date, n), { ...base, start: "00:00", end: stop >= (n + 1) * 1440 ? "24:00" : hm(stop - n * 1440), cont: true });
    }
  }
  return out;
}

/** Open stretches between timed events and timed tasks. All-day events are named but don't block the day. */
export async function freeTime(a: any, ctx: Ctx): Promise<ToolResult> {
  const { today, tz, nowIso } = ctx.env;
  const from = a.from ? parseDay(a.from, today) : today;
  if (!from) return err(`Couldn't read "${clip(a.from, 40)}".`);
  let to = a.to ? parseDay(a.to, today) : addDays(from, 6);
  if (!to) return err(`Couldn't read "${clip(a.to, 40)}".`);
  if (to < from) to = from;
  if (to > addDays(from, 30)) to = addDays(from, 30);
  const open = a.day_start ? parseTime(a.day_start) : "09:00", close = a.day_end ? parseTime(a.day_end) : "17:00";
  if (!open || !close || mins(close) <= mins(open)) return err("day_start and day_end are times, such as 08:30 and 18:00.");
  const need = Math.max(5, Math.min(720, Math.round(Number(a.minutes) || 30)));
  const now = new Intl.DateTimeFormat("en-GB", { timeZone: tz || "UTC", hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(new Date(nowIso));
  const days = eventsByDay(await ctx.items("calGrid"), from, to), old = await ctx.items("calEvents"), tasks = (await ctx.items("tasks")).filter((t) => topLevel(t) && isOpen(t) && HM.test(String(t.startTime || "")));
  const out = [`Free for at least ${need} minutes between ${open} and ${close}${a.weekends ? "" : ", weekdays"}:`];
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const dow = new Date(dayNum(day) * 86400000).getUTCDay();
    if (!a.weekends && (dow === 0 || dow === 6)) continue;
    const items = days.get(day) || [], busy: Array<[number, number]> = [];
    for (const i of items) if (!i.allDay && HM.test(i.start)) busy.push([mins(i.start), i.end === "24:00" ? 1440 : HM.test(i.end) ? endMins(i.end) : mins(i.start) + 60]);
    for (const e of old) { const t = String(e?.start || "").slice(11, 16), z = String(e?.end || "").slice(11, 16); if (e && dayOf(e.start) === day && HM.test(t)) busy.push([mins(t), HM.test(z) ? endMins(z) : mins(t) + 60]); }
    for (const t of tasks) if (dayOf(t.startDate) === day || (!dayOf(t.startDate) && dayOf(t.due) === day)) { const s = mins(t.startTime); busy.push([s, HM.test(String(t.endTime || "")) && endMins(t.endTime) > s ? endMins(t.endTime) : s + (Number(t.estimatedMins) || 30)]); }
    let at = Math.max(mins(open), day === today ? Math.ceil(mins(now) / 5) * 5 : day < today ? 1440 : 0);
    const free: string[] = [], stop = mins(close);
    for (const [s, e] of busy.sort((x, y) => x[0] - y[0])) { if (Math.min(s, stop) - at >= need) free.push(`${hm(at)}–${hm(Math.min(s, stop))}`); at = Math.max(at, e); }
    if (stop - at >= need) free.push(`${hm(at)}–${hm(stop)}`);
    const whole = Array.from(new Set(items.filter((i) => i.allDay).map((i) => clip(i.title, 60))));
    out.push(`- ${day} (${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dow]}): ${free.join(", ") || "nothing"}${whole.length ? ` · all day: ${whole.join("; ")}` : ""}`);
  }
  return { text: out.join("\n") };
}
