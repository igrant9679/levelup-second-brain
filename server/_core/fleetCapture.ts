/**
 * Build -346: Mission Control adds things for the owner from their email.
 *
 *   POST /api/fleet/v1/capture   {kind: "task" | "event", ref, …}   a reminder task or a calendar event
 *   PUT  /api/fleet/v1/money     {items}                             what the email says is due or was paid
 *
 * A capture is run by the same tools LevelUp for Claude uses (mcpTools.ts `runTool`: create_task /
 * create_event), as the owner, so every field is checked the same way. `ref` is Mission Control's own id for
 * the email; a ref already captured returns what it made the first time and adds nothing (a retry after a
 * lost answer must not make a second task). An event already on the calendar that day under the same title
 * (a connected Outlook / Google calendar often has the invite already) is not added again.
 *
 * The money list is shown on Money → Bills ("From your email"); nothing in Money changes until the owner
 * taps Mark paid or Add as bill there. Pure parts here, tested in server/fleetCapture.test.ts.
 */
import { plain } from "./fleet";

const day = (s: unknown): string | null => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
const time = (s: unknown): string | null => (typeof s === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s) ? s : null);
const REF_RE = /^[A-Za-z0-9:_.@-]{1,160}$/;

export type Capture =
  | { kind: "task"; ref: string; title: string; notes: string; due: string | null; reminder: string | null; tags: string[]; priority: "High" | "Medium" | "Low" | null }
  | { kind: "event"; ref: string; title: string; date: string; start: string | null; end: string | null; allDay: boolean; location: string; notes: string };

export function cleanCapture(b: any): Capture | { error: string } {
  const ref = typeof b?.ref === "string" && REF_RE.test(b.ref) ? b.ref : null;
  if (!ref) return { error: "ref is missing or not a plain id" };
  const title = plain(b?.title, 300);
  if (!title) return { error: "title is missing" };
  if (b?.kind === "task") {
    const reminder = typeof b?.reminder === "string" && /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(b.reminder) ? b.reminder : null;
    const tags = (Array.isArray(b?.tags) ? b.tags : []).map((t: unknown) => plain(t, 40).toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "")).filter(Boolean).slice(0, 6);
    const priority = b?.priority === "High" || b?.priority === "Medium" || b?.priority === "Low" ? b.priority : null;
    return { kind: "task", ref, title, notes: plain(b?.notes, 4000), due: day(b?.due), reminder, tags, priority };
  }
  if (b?.kind === "event") {
    const date = day(b?.date);
    if (!date) return { error: "date must be YYYY-MM-DD" };
    const allDay = b?.allDay === true;
    const start = allDay ? null : time(b?.start), end = allDay ? null : time(b?.end);
    if (!allDay && !start) return { error: "start must be HH:MM (or allDay true)" };
    return { kind: "event", ref, title, date, start, end: end && start && end > start ? end : null, allDay, location: plain(b?.location, 300), notes: plain(b?.notes, 4000) };
  }
  return { error: "kind is task or event" };
}

/** The arguments for LevelUp for Claude's own tool. */
export function captureArgs(c: Capture): { tool: "create_task" | "create_event"; args: Record<string, unknown> } {
  if (c.kind === "task")
    return { tool: "create_task", args: { title: c.title, ...(c.notes ? { notes: c.notes } : {}), ...(c.due ? { due: c.due } : {}), ...(c.reminder ? { reminder: c.reminder } : {}), ...(c.tags.length ? { tags: c.tags } : {}), ...(c.priority ? { priority: c.priority } : {}) } };
  return { tool: "create_event", args: { title: c.title, date: c.date, ...(c.allDay ? { all_day: true } : { start: c.start, ...(c.end ? { end: c.end } : {}) }), ...(c.location ? { location: c.location } : {}), ...(c.notes ? { description: c.notes } : {}) } };
}

/** The id create_task / create_event made, from its answer. */
export const createdId = (out: { changed?: { id: string } }): string | null => (out?.changed?.id ? String(out.changed.id) : null);

/** Is an event with this title already in the calendar tool's day listing? (words compared, case and marks ignored) */
export function alreadyOnDay(listing: string, title: string): boolean {
  const w = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const t = w(title);
  if (!t) return false;
  return listing.split("\n").slice(1).some((line) => w(line).includes(t));
}

// ─── the money list ───

export interface MoneyItem {
  id: string;
  /** due: a payment the email says is coming; paid: a receipt */
  kind: "due" | "paid";
  merchant: string;
  /** dollars, positive; null when the email named none */
  amount: number | null;
  currency: string;
  /** the due day, or the day it was paid */
  date: string | null;
  subject: string;
  /** what the email said about repeating, when it said */
  repeats: "monthly" | "yearly" | "weekly" | "quarterly" | null;
  /** which of the owner's mailboxes (its label) */
  mailbox: string;
  autopay: boolean;
}
export const MONEY_MAX = 300;

export function cleanMoneyFeed(items: unknown): MoneyItem[] {
  if (!Array.isArray(items)) return [];
  const out: MoneyItem[] = [];
  const seen = new Set<string>();
  for (const x of items.slice(0, MONEY_MAX) as any[]) {
    const id = typeof x?.id === "string" && REF_RE.test(x.id) ? x.id : null;
    const merchant = plain(x?.merchant, 100);
    if (!id || !merchant || seen.has(id) || (x?.kind !== "due" && x?.kind !== "paid")) continue;
    seen.add(id);
    const amt = Number(x?.amount);
    out.push({
      id, kind: x.kind, merchant,
      amount: x?.amount != null && Number.isFinite(amt) && amt > 0 && amt < 10_000_000 ? Math.round(amt * 100) / 100 : null,
      currency: /^[A-Z]{3}$/.test(String(x?.currency || "")) ? String(x.currency) : "USD",
      date: day(x?.date),
      subject: plain(x?.subject, 200),
      repeats: ["monthly", "yearly", "weekly", "quarterly"].includes(x?.repeats) ? x.repeats : null,
      mailbox: plain(x?.mailbox, 60),
      autopay: x?.autopay === true,
    });
  }
  return out;
}
