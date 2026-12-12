/**
 * Google Calendar, in the shape the Outlook sync uses (build -325; see outlookCalendar.ts).
 *
 * Pull: every calendar ticked in the person's Google Calendar list (their own, Family, shared
 * ones…), every page of each. An event's id here is "<calendarId>|<eventId>", because the same
 * event id can appear in several calendars.
 * Push: only events with no other guests, on a calendar the person may edit, that they organise.
 * The rest stay read-only here, as with Outlook, so nobody gets an update they didn't expect.
 */
import { sameNotes, type EventIn, type RuleIn } from "./outlookCalendar";

const API = "https://www.googleapis.com/calendar/v3";
const MAX_CALENDARS = 20;
const MAX_PAGES = 12;

export type GoogleCal = { id: string; summary?: string; summaryOverride?: string; selected?: boolean; hidden?: boolean; primary?: boolean; accessRole?: string; backgroundColor?: string };
export type GoogleEvent = {
  id: string; status?: string; summary?: string; description?: string; location?: string; htmlLink?: string; hangoutLink?: string; eventType?: string;
  start?: { dateTime?: string; date?: string }; end?: { dateTime?: string; date?: string };
  organizer?: { email?: string; displayName?: string; self?: boolean };
  attendees?: Array<{ email?: string; displayName?: string; self?: boolean; resource?: boolean; responseStatus?: string }>;
  recurringEventId?: string; transparency?: string;
};

export const splitGoogleId = (extId: string): { cal: string; ev: string } | null => {
  const i = extId.lastIndexOf("|");
  return i > 0 && i < extId.length - 1 ? { cal: extId.slice(0, i), ev: extId.slice(i + 1) } : null;
};

/** Can LevelUp change this event without notifying anyone? */
export function googleWritable(e: GoogleEvent, accessRole?: string): boolean {
  if (accessRole !== undefined && accessRole !== "owner" && accessRole !== "writer") return false;
  if (e.eventType && e.eventType !== "default") return false; // birthdays, working location, from Gmail…
  if (e.organizer && e.organizer.self === false) return false;
  return !(e.attendees || []).some((a) => a && !a.self);
}

const plain = (s: string) => s.replace(/<br\s*\/?>|<\/p>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim();

export function googleEventOut(e: GoogleEvent, cal: GoogleCal) {
  // An event on a secondary calendar is organised by that calendar, not by the person: treat it as
  // their own when they can edit the calendar and it is the organiser.
  const own = e.organizer && e.organizer.self !== true && e.organizer.email === cal.id ? { ...e, organizer: { ...e.organizer, self: true } } : e;
  const explicit = own.organizer ? { ...own, organizer: { ...own.organizer, self: own.organizer.self === true } } : own;
  return {
    id: `${cal.id}|${e.id}`,
    title: e.summary || "(No title)",
    start: e.start?.dateTime ?? e.start?.date ?? "",
    end: e.end?.dateTime ?? e.end?.date ?? "",
    location: e.location ?? "",
    notes: plain(e.description ?? "").slice(0, 2000),
    organizer: e.organizer?.displayName ?? e.organizer?.email ?? "",
    isAllDay: e.start?.dateTime ? 0 : 1,
    status: e.transparency === "transparent" ? "free" : "busy",
    editable: googleWritable(explicit, cal.accessRole ?? "reader"),
    seriesMasterId: e.recurringEventId ? `${cal.id}|${e.recurringEventId}` : null,
    webLink: e.htmlLink || null,
    joinUrl: e.hangoutLink || null,
    attendees: (e.attendees || []).filter((a) => !a.resource).slice(0, 25).map((a) => a.displayName || a.email || "").filter(Boolean),
    response: (e.attendees || []).find((a) => a.self)?.responseStatus || null,
  };
}

async function get<T>(token: string, url: string): Promise<T> {
  const resp = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
  if (!resp.ok) throw Object.assign(new Error(`Google Calendar answered ${resp.status}`), { status: resp.status });
  return (await resp.json()) as T;
}

export type PulledEvent = ReturnType<typeof googleEventOut> & { calKey: string; calName: string; calColor: string | null };

/** `truncated` = something could not be read in full, so the caller must not treat missing events as deleted. */
export async function pullGoogle(token: string, slot: string, email: string | null, from: Date, to: Date): Promise<{ events: PulledEvent[]; truncated: boolean }> {
  const list = await get<{ items?: GoogleCal[] }>(token, `${API}/users/me/calendarList?maxResults=250`);
  const cals = (list.items || []).filter((c) => c.selected && !c.hidden).sort((a, b) => Number(!!b.primary) - Number(!!a.primary));
  let truncated = cals.length > MAX_CALENDARS;
  const events: PulledEvent[] = [];
  for (const cal of cals.slice(0, MAX_CALENDARS)) {
    const calName = cal.primary ? email || cal.summaryOverride || cal.summary || "Google" : cal.summaryOverride || cal.summary || "Google";
    try {
      let page = "";
      for (let n = 0; n < MAX_PAGES; n++) {
        const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "250" });
        if (page) q.set("pageToken", page);
        const data = await get<{ items?: GoogleEvent[]; nextPageToken?: string }>(token, `${API}/calendars/${encodeURIComponent(cal.id)}/events?${q}`);
        for (const e of data.items || []) {
          if (!e.id || e.status === "cancelled" || e.eventType === "workingLocation" || !(e.start?.dateTime || e.start?.date)) continue;
          events.push({ ...googleEventOut(e, cal), calKey: cal.primary ? slot : `${slot}|${cal.id}`, calName, calColor: cal.primary ? null : cal.backgroundColor || null });
        }
        page = data.nextPageToken || "";
        if (!page) break;
      }
      if (page) truncated = true;
    } catch (e: any) {
      if (e?.status === 401 || cal.primary) throw e;
      console.warn("[googleCalendar] one calendar could not be read:", e?.message);
      truncated = true;
    }
  }
  return { events, truncated };
}

const RR_DOW = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
export function ruleToRRule(r: RuleIn, allDay: boolean): string {
  const bits = [`FREQ=${r.freq.toUpperCase()}`];
  if (r.interval && r.interval > 1) bits.push(`INTERVAL=${Math.min(99, r.interval)}`);
  if (r.freq === "weekly" && r.byDay?.length) bits.push(`BYDAY=${r.byDay.filter((d) => d >= 0 && d <= 6).map((d) => RR_DOW[d]).join(",")}`);
  if (r.until) bits.push(`UNTIL=${r.until.replace(/-/g, "")}${allDay ? "" : "T235959Z"}`);
  else if (r.count) bits.push(`COUNT=${Math.max(1, Math.min(999, r.count))}`);
  return `RRULE:${bits.join(";")}`;
}

/** The body for a create / update. Never carries guests. */
export function googleEventBody(ev: EventIn, timeZone: string, forCreate: boolean) {
  const at = (v: string) => (ev.isAllDay ? { date: v.slice(0, 10), dateTime: null } : { dateTime: v.length === 16 ? `${v}:00` : v, timeZone, date: null });
  const body: Record<string, unknown> = { summary: ev.title, start: at(ev.start), end: at(ev.end), location: ev.location || "", description: ev.body || "" };
  if (forCreate && ev.recurrence) body.recurrence = [ruleToRRule(ev.recurrence, !!ev.isAllDay)];
  return body;
}

export type WriteResult = { ok: boolean; id?: string; webLink?: string | null; status?: number; gone?: true; readOnly?: true; error?: string };

export async function writeGoogle(token: string, op: "create" | "update" | "delete", extId: string | undefined, event: EventIn | undefined, timeZone: string): Promise<WriteResult> {
  const call = (method: string, url: string, body?: unknown) => fetch(url, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20_000) });
  const fail = async (resp: Response): Promise<WriteResult> => ({ ok: false, status: resp.status, error: `${resp.status} ${(await resp.text().catch(() => "")).slice(0, 200)}` });
  if (op === "create") {
    if (!event) return { ok: false, error: "event required" };
    // The primary calendar's real id is the address; the pull uses it, so the new row must too.
    // Read it BEFORE creating: a failure afterwards would be retried and add the event twice.
    const prim = await get<GoogleCal>(token, `${API}/users/me/calendarList/primary`);
    const resp = await call("POST", `${API}/calendars/primary/events?sendUpdates=none`, googleEventBody(event, timeZone, true));
    if (!resp.ok) return fail(resp);
    const d = (await resp.json()) as GoogleEvent;
    return { ok: true, id: `${prim.id}|${d.id}`, webLink: d.htmlLink || null };
  }
  const id = splitGoogleId(extId || "");
  if (!id) return { ok: false, error: "This event has no Google id." };
  const url = `${API}/calendars/${encodeURIComponent(id.cal)}/events/${encodeURIComponent(id.ev)}`;
  const head = await call("GET", url);
  if (head.status === 404 || head.status === 410) return { ok: op === "delete", status: head.status, gone: true, error: op === "delete" ? undefined : "Event no longer exists in Google Calendar" };
  if (!head.ok) return fail(head);
  const cur = (await head.json()) as GoogleEvent;
  if (cur.status === "cancelled") return { ok: op === "delete", gone: true, error: op === "delete" ? undefined : "Event no longer exists in Google Calendar" };
  const held = googleEventOut(cur, { id: id.cal, accessRole: "writer" });
  if (!held.editable) return { ok: false, status: 409, readOnly: true, error: "This meeting has other guests. Change it in Google Calendar so they are told." };
  if (op === "delete") {
    const resp = await call("DELETE", `${url}?sendUpdates=none`);
    return resp.ok || resp.status === 404 || resp.status === 410 ? { ok: true, id: extId } : fail(resp);
  }
  if (!event) return { ok: false, error: "event required" };
  const patch = googleEventBody(event, timeZone, false);
  if (sameNotes(event.body, held.notes)) delete patch.description; // keep Google's full text
  const resp = await call("PATCH", `${url}?sendUpdates=none`, patch);
  return resp.ok ? { ok: true, id: extId } : fail(resp);
}
