/**
 * Meeting emails (build -348). Both go ONLY to the person the meeting belongs to, at their own
 * address (allowedRecipient): LevelUp never emails anyone else about a meeting. The follow-up to
 * other people stays a draft the person sends themselves (-347).
 *
 *   - Recap: when a meeting is ready, its summary, decisions, action items and open questions.
 *     On by default; prefs.meetings.recapEmail === false turns it off. Claimed once per meeting in
 *     the send ledger, so reading the meeting again does not send it again. "Email me the recap" on
 *     the page sends it on request.
 *   - Prep: prefs.meetings.prepEmail = {enabled, minutes} sends a brief (meetingPrep.ts) that many
 *     minutes before a timed calendar event that has something behind it (earlier meetings, open
 *     tasks or notes). Claimed once per event occurrence.
 *
 * Everything written by people (titles, summaries, names) is escaped.
 */
import { createHash } from "crypto";
import { sendEmail } from "./sendEmail";
import { emailTemplate } from "./emailTemplate";
import { appOrigin } from "./appOrigin";
import * as store from "./meetingStore";
import { calOccurrencesBetween, calShownRows } from "./calRecur";
import { job } from "./lifecycle";
import { buildPrep, factsEmpty, realPrepDeps, type PrepBrief, type PrepDeps, type PrepEvent, type PrepFacts } from "./meetingPrep";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as any)[c]);
const ul = (items: string[]) => (items.length ? `<ul style="margin:4px 0 14px;padding-left:20px">${items.map((x) => `<li style="margin:3px 0">${x}</li>`).join("")}</ul>` : "");
const h = (t: string) => `<h3 style="font-size:15px;margin:16px 0 4px">${esc(t)}</h3>`;
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const PREP_LEADS = [15, 30, 60, 120] as const;

export function meetingLink(id: number): string { return `${appOrigin()}/?meeting=${Number(id)}`; }

export function recapEmail(m: Pick<store.MeetingRow, "id" | "at" | "head">, r: store.MeetingResult): { subject: string; html: string } {
  const title = m.head?.title || r.title || "Meeting";
  const subject = `Recap: ${title}`.slice(0, 180);
  const body = [
    `<p style="color:#5b6275;margin:0 0 10px">${esc(dayOf(m.at))}${m.head?.attendees?.length ? ` · ${esc(m.head.attendees.slice(0, 12).join(", "))}` : ""}</p>`,
    r.summary ? `<p>${esc(r.summary)}</p>` : "",
    r.decisions?.length ? h("Decisions") + ul(r.decisions.slice(0, 12).map((d) => esc(d.text) + (d.by ? ` <span style="color:#5b6275">(${esc(d.by)})</span>` : ""))) : "",
    r.actions?.length ? h("Action items") + ul(r.actions.slice(0, 20).map((a) => esc(a.title) + (a.owner ? ` — <b>${esc(a.owner)}</b>` : "") + (a.due ? `, by ${esc(a.due)}` : ""))) : "",
    r.questions?.length ? h("Open questions") + ul(r.questions.slice(0, 8).map(esc)) : "",
    `<p style="color:#5b6275;font-size:12px;margin-top:18px">Only you get this email. Nothing from this meeting is filed until you press File into LevelUp, and the follow-up to the others is a draft you send yourself. Turn these emails off on the Meetings page (✉ Emails).</p>`,
  ].join("");
  return { subject, html: emailTemplate({ subject, body, cta: { label: "Open the meeting", url: meetingLink(m.id) } }) };
}

export function prepEmail(ev: PrepEvent, b: PrepBrief, f: PrepFacts): { subject: string; html: string } {
  const subject = `Prep: ${ev.title}${ev.start ? ` at ${ev.start}` : ""}`.slice(0, 180);
  const body = [
    `<p style="color:#5b6275;margin:0 0 10px">${esc(ev.date)}${ev.start ? ` ${esc(ev.start)}` : ""}${f.project ? ` · ${esc(f.project.name)}` : ""}</p>`,
    b.headline ? `<p>${esc(b.headline)}</p>` : "",
    b.lastTime.length ? h("Last time") + ul(b.lastTime.map(esc)) : "",
    b.openItems.length ? h("Still open") + ul(b.openItems.map(esc)) : "",
    b.questions.length ? h("Questions to ask") + ul(b.questions.map(esc)) : "",
    b.agenda.length ? h("Suggested agenda") + ul(b.agenda.map(esc)) : "",
    f.meetings.length ? `<p style="color:#5b6275;font-size:12px">From ${f.meetings.length} earlier meeting${f.meetings.length === 1 ? "" : "s"}: ${esc(f.meetings.map((m) => `${m.title} (${dayOf(m.at)})`).join(", "))}.</p>` : "",
    `<p style="color:#5b6275;font-size:12px;margin-top:18px">Only you get this email. Turn it off on the Meetings page (✉ Emails).</p>`,
  ].join("");
  return { subject, html: emailTemplate({ subject, body, cta: { label: "Open Meetings", url: `${appOrigin()}/?meeting=prep` } }) };
}

/** Test switches: off under vitest unless a test turns them on; `send` replaces sendEmail. */
export const _meetingMail = {
  enabled: !process.env.VITEST,
  send: null as null | ((p: Parameters<typeof sendEmail>[0]) => Promise<boolean>),
};

export async function prefsOf(db: any, userId: number): Promise<any> {
  const { eq } = await import("drizzle-orm");
  const { userAppData } = await import("../../drizzle/schema");
  // tenancy: the member's own prefs (their email choices and time zone)
  const [r] = await db.select({ prefs: userAppData.prefs }).from(userAppData).where(eq(userAppData.userId, userId)).limit(1);
  try { return r?.prefs ? JSON.parse(String(r.prefs)) : {}; } catch { return {}; }
}
async function addressOf(userId: number): Promise<{ to: string; wsId: number } | null> {
  const { getUserById } = await import("../db");
  const u: any = await getUserById(userId);
  if (!u) return null;
  const to = await (await import("./recipient")).allowedRecipient(u);
  if (!to) return null;
  const wsId = Number(await (await import("./workspace")).wsIdOf(u)) || 0;
  return { to, wsId };
}

export type RecapOutcome = "sent" | "off" | "already" | "not-ready" | "no-address" | "limited" | "failed";

/** Email the person their recap. `request` = they pressed the button (ignores the switch and the once-only claim). */
export async function sendRecap(userId: number, id: number, opts: { request?: boolean } = {}): Promise<RecapOutcome> {
  if (!_meetingMail.enabled && !opts.request) return "off";
  const { getDb } = await import("../db");
  const db: any = await getDb();
  if (!db) return "failed";
  const row = await store.getMeeting(userId, id);
  if (!row || row.deletedAt || row.status !== "ready") return "not-ready";
  const { result } = await store.getTexts(userId, id);
  if (!result) return "not-ready";
  const { claimSend, releaseSend } = await import("./sendLedger");
  const period = String(id);
  if (opts.request) {
    if (!(await (await import("./rateLimit")).rlHit(`meeting-recap:${userId}`, 20, 24 * 3_600_000))) return "limited";
  } else {
    if ((await prefsOf(db, userId))?.meetings?.recapEmail === false) return "off";
    if (!(await (await import("./workspace")).isActiveMember(userId))) return "off";
    if (!(await claimSend(db, userId, "meeting-recap", period))) return "already";
  }
  const addr = await addressOf(userId);
  if (!addr) { if (!opts.request) await releaseSend(db, userId, "meeting-recap", period); return "no-address"; }
  const { subject, html } = recapEmail(row, result);
  const ok = await (_meetingMail.send || sendEmail)({ to: addr.to, subject, html, senderUserId: null, workspaceId: addr.wsId, recipientUserId: userId, kind: "content" }).catch(() => false);
  if (!ok && !opts.request) await releaseSend(db, userId, "meeting-recap", period);
  return ok ? "sent" : "failed";
}

// ── the brief before a meeting ───────────────────────────────────────────────
const mins = (t: string) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || "")); return m ? +m[1] * 60 + +m[2] : -1; };
const attendeesOf = (row: any): string[] => (Array.isArray(row?.attendees) ? row.attendees : [])
  .map((a: any) => (typeof a === "string" ? a : a?.name || a?.displayName || a?.email || "")).map((s: any) => String(s).trim()).filter(Boolean).slice(0, 30);

/** Events of one person that start within `lead` minutes from now (local clock), with what the brief needs. */
export function eventsStartingSoon(grid: any[], hidden: unknown, today: string, tomorrow: string, nowMin: number, lead: number): PrepEvent[] {
  const out: PrepEvent[] = [];
  for (const o of calOccurrencesBetween(calShownRows(grid, hidden), today, tomorrow)) {
    if (!o.title.trim() || o.row?.isAllDay) continue;
    const s = mins(o.start);
    if (s < 0) continue;
    const at = (o.date === today ? 0 : 1440) + s;
    const diff = at - nowMin;
    if (diff > 0 && diff <= lead) out.push({ id: o.row?.id != null ? String(o.row.id) : null, title: o.title.slice(0, 300), date: o.date, start: o.start, attendees: attendeesOf(o.row), projectId: o.row?.projectId ?? null });
  }
  return out;
}

/** One pass over everyone who asked for briefs before meetings. Returns how many emails went out. */
export async function prepEmailPass(opts: { now?: Date; deps?: PrepDeps; grid?: (userId: number) => Promise<any[]> } = {}): Promise<number> {
  if (!_meetingMail.enabled && !_meetingMail.send) return 0;
  const { getDb } = await import("../db");
  const db: any = await getDb();
  if (!db) return 0;
  const { prefsRows } = await import("./prefsScan");
  const { userTz, userNow, shiftDays } = await import("./userTime");
  const { claimSend, releaseSend } = await import("./sendLedger");
  const { isShuttingDown } = await import("./lifecycle");
  const now = opts.now || new Date();
  let sent = 0;
  for (const r of await prefsRows(db)) {
    if (isShuttingDown()) break;
    let prefs: any = {};
    try { prefs = r.prefs ? JSON.parse(r.prefs) : {}; } catch { continue; }
    const p = prefs?.meetings?.prepEmail;
    if (!p || p.enabled !== true) continue;
    const lead = (PREP_LEADS as readonly number[]).includes(Number(p.minutes)) ? Number(p.minutes) : 30;
    const userId = Number(r.userId);
    try {
      const un = userNow(userTz(prefs), now);
      const grid = opts.grid ? await opts.grid(userId) : await gridOf(db, userId);
      const evs = eventsStartingSoon(grid, prefs?.calSources?.hidden, un.ymd, shiftDays(un.ymd, 1), un.minutes, lead);
      for (const ev of evs) {
        const tag = createHash("sha1").update(`${ev.id}|${ev.title}`).digest("hex").slice(0, 12);
        const period = `${ev.date} ${ev.start} ${tag}`;
        if (!(await claimSend(db, userId, "meeting-prep", period))) continue;
        // as this person, so their workspace's AI key and allowance answer (not the platform's)
        (await import("./memberContext")).setMember(userId);
        const deps = opts.deps || { ...realPrepDeps, ask: (await import("./meetingJob")).meetingIo().ask };
        const { facts, brief } = await buildPrep(userId, ev, deps, now.getTime());
        if (factsEmpty(facts)) continue; // nothing behind this meeting: no email (the claim stays, so it is not looked at again)
        const addr = await addressOf(userId);
        if (!addr) { await releaseSend(db, userId, "meeting-prep", period); continue; }
        const { subject, html } = prepEmail(ev, brief, facts);
        const ok = await (_meetingMail.send || sendEmail)({ to: addr.to, subject, html, senderUserId: null, workspaceId: addr.wsId, recipientUserId: userId, kind: "content" }).catch(() => false);
        if (ok) sent++; else await releaseSend(db, userId, "meeting-prep", period);
      }
    } catch (e) {
      console.error("[meetings] prep email failed for a member:", String((e as any)?.message || e).slice(0, 200));
    }
  }
  return sent;
}

export async function gridOf(db: any, userId: number): Promise<any[]> {
  const { eq } = await import("drizzle-orm");
  const { userAppData } = await import("../../drizzle/schema");
  // tenancy: the member's own calendar
  const [r] = await db.select({ v: (userAppData as any).calGrid }).from(userAppData).where(eq(userAppData.userId, userId)).limit(1);
  try { const v = r?.v ? JSON.parse(String(r.v)) : []; return Array.isArray(v) ? v : []; } catch { return []; }
}

let started = false;
export function startMeetingMailJob(): void {
  if (started) return;
  started = true;
  const tick = () => { void job("meeting-prep-mail", async () => { await prepEmailPass(); }).catch((e: any) => console.error("[meetings] prep pass failed:", String(e?.message || e))); };
  setTimeout(tick, 90_000);
  setInterval(tick, 5 * 60_000);
}
