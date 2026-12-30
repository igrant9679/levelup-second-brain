/**
 * After a website membership ends (build -357), so LevelUp keeps the published terms:
 * the workspace stays read-only for READ_ONLY_DAYS days (its owner can open and
 * download everything), then it is due for deletion.
 *
 *   endedMemberships()         what the operator sees: still read-only / due for deletion
 *   sweepMembershipNotices()   the owner's emails, each once per ending:
 *                                membership-ended        read-only, and until when
 *                                membership-delete-soon  WARN_DAYS before it is listed
 *
 *   deleteEndedWorkspace()     the operator deletes ONE due workspace, by typing its name
 *   purgeClosedMember()        the daily timer's delete of a workspace that was CLOSED 30 days ago
 *                              and came with a website membership; emails its owner if that had ended (-359)
 *
 * AN ENDED MEMBERSHIP DELETES NOTHING BY ITSELF: no timer calls deleteEndedWorkspace. A due
 * workspace waits, still readable, until a person acts. (One that was also closed, by its owner or
 * the operator, goes 30 days after it was closed, like every closed workspace, unless a renewal has
 * reopened it first: reopenRenewed in websiteMembership.ts, -360.) Only `cancelled` and `expired` count (`past_due`
 * and `paused` never start the days), and an ended membership with no known end
 * date is never due (websiteMembership.ts).
 */
import { eq, inArray } from "drizzle-orm";
import { getDb } from "../db";
import { websiteMemberships, workspaces } from "../../drizzle/schema";
import { appOrigin } from "./appOrigin";
import { cancelSubscriptionNow, ownerContact } from "./billing";
import { withNamedLock } from "./dbLock";
import { claimSend, releaseSend, settleClaims } from "./sendLedger";
import { ENDED_STATUSES, invalidateMembership, isEndedStatus, markPurgeStarted, membershipByExternal, membershipLock, membershipSite, planLabel, READ_ONLY_DAYS, readOnlyFrom, stampMissingEndDates, type MembershipRow } from "./websiteMembership";
import { getWorkspace, invalidateWorkspace } from "./workspace";
import { GRACE_DAYS } from "./workspaceAdmin";

/** How long before an ended workspace is listed for deletion its owner is warned. */
export const WARN_DAYS = 7;
const DAY = 86400e3;
const JOB = "membership-notices";

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
/** "28 January 2027" (UTC, like the day it is counted from). */
export const longDay = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Every ended membership of a workspace that still exists. Workspace 1 (the platform's own) is never among them. */
async function endedRows(): Promise<MembershipRow[]> {
  const db: any = await getDb();
  if (!db) return [];
  // tenancy: platform — membership dates only (no workspace content)
  const rows: any[] = await db.select({ source: websiteMemberships.source, externalId: websiteMemberships.externalId, workspaceId: websiteMemberships.workspaceId }).from(websiteMemberships).where(inArray(websiteMemberships.status, [...ENDED_STATUSES]));
  const out: MembershipRow[] = [];
  for (const r of rows) {
    if (Number(r.workspaceId) === 1) continue;
    const m = await membershipByExternal(String(r.source), String(r.externalId));
    if (m) out.push(m);
  }
  return out;
}

export type EndedMembership = {
  workspaceId: number; name: string; plan: string; planName: string; status: string;
  owner: { name: string | null; email: string | null } | null;
  /** The website's address for the member, when it isn't the owner's sign-in address. */
  siteEmail: string | null;
  /** Its owner (or the operator) closed it: the closed-workspace rules also run. */
  closed: boolean;
  /** Null = the end date isn't known yet (set within hours); it is never due without one. */
  endedAt: string | null; until: string | null;
};

/** For the operator: ended memberships still in their read-only days, and those due for deletion. Oldest first. */
export async function endedMemberships(now = new Date()): Promise<{ readOnly: EndedMembership[]; due: EndedMembership[] }> {
  const readOnly: EndedMembership[] = [], due: EndedMembership[] = [];
  for (const m of await endedRows()) {
    const ws = await getWorkspace(m.workspaceId);
    if (!ws) continue;
    const owner = await ownerContact(ws.id);
    const ro = readOnlyFrom(m);
    const row: EndedMembership = {
      workspaceId: ws.id, name: ws.name, plan: m.plan, planName: planLabel(m.plan), status: m.status,
      owner: owner ? { name: owner.name, email: owner.email } : null,
      siteEmail: m.email && m.email.toLowerCase() !== String(owner?.email || "").toLowerCase() ? m.email : null,
      closed: ws.status === "deleted" || !!ws.deletedAt,
      endedAt: ro ? ro.endedAt.toISOString() : null, until: ro ? ro.until.toISOString() : null,
    };
    (ro && ro.until.getTime() <= now.getTime() ? due : readOnly).push(row);
  }
  const byUntil = (a: EndedMembership, b: EndedMembership) => String(a.until || "9").localeCompare(String(b.until || "9"));
  return { readOnly: readOnly.sort(byUntil), due: due.sort(byUntil) };
}

// ── the owner's emails ──────────────────────────────────────────────────────
export type NoticeMail = { subject: string; html: string };
type MailFacts = { workspace: string; until: Date; site: { url: string; name: string } };
const buttons = (o: MailFacts) => `<p><a href="${esc(appOrigin())}/">Open LevelUp</a> &nbsp;·&nbsp; <a href="${esc(o.site.url)}">Renew on ${esc(o.site.name)}</a></p><p>You get this because you own this workspace.</p>`;

/** What the export doesn't hold (dumpWorkspace), said while the owner can still open it. */
const LEFT_OUT = `<p>The download leaves out meetings, copied email, and direct and group messages. Open those in LevelUp and copy what you need.</p>`;

export function endedMail(o: MailFacts): NoticeMail {
  const until = esc(longDay(o.until)), name = esc(o.workspace);
  return {
    subject: `${o.workspace} is read-only until ${longDay(o.until)}`,
    html: `<p>The membership for <b>${name}</b> has ended, so the workspace is read-only until <b>${until}</b>.</p>`
      + `<p>Until then you can still open it and download its data (Workspace settings → Export &amp; close). Nothing can be changed, and its other members can’t open it.</p>` + LEFT_OUT
      + `<p>After ${until} the workspace is listed for deletion, and a person at LevelUp then deletes it for good, with its files and stored keys.</p>`
      + `<p>Renew the membership before then and everything is as you left it.</p>` + buttons(o),
  };
}
export function deleteSoonMail(o: MailFacts): NoticeMail {
  const until = esc(longDay(o.until)), name = esc(o.workspace);
  return {
    subject: `${o.workspace} will be listed for deletion on ${longDay(o.until)}`,
    html: `<p><b>${name}</b> has been read-only since its membership ended. On <b>${until}</b> it is listed for deletion, and a person at LevelUp then deletes it for good, with its files and stored keys.</p>`
      + `<p>Download what you want to keep before then: open LevelUp, then Workspace settings → Export &amp; close.</p>` + LEFT_OUT
      + `<p>Renew the membership before ${until} and nothing is deleted.</p>` + buttons(o),
  };
}

/** Which email an ended membership is owed at `now`: only ever what is still ahead of its owner. */
export function noticeDue(until: Date, now: Date): "membership-ended" | "membership-delete-soon" | null {
  const left = until.getTime() - now.getTime();
  if (left <= 0) return null;
  return left > WARN_DAYS * DAY ? "membership-ended" : "membership-delete-soon";
}

/**
 * One pass (a background job, every few hours). Gives ended memberships without a date one, then
 * sends each owner the email that is due. A notice is claimed in the send ledger before it goes
 * (two servers never send one twice) and given back when no mail went out, to be tried again.
 */
export async function sweepMembershipNotices(now = new Date()): Promise<number> {
  const db: any = await getDb();
  if (!db) return 0;
  await stampMissingEndDates(now);
  let sent = 0;
  try {
    const site = await membershipSite();
    for (const m of await endedRows()) {
      const ro = readOnlyFrom(m);
      const kind = ro && noticeDue(ro.until, now);
      if (!ro || !kind) continue;
      try {
        const ws = await getWorkspace(m.workspaceId);
        // closed by its owner, or suspended by the operator: nobody can open it, so these words would be wrong
        if (!ws || ws.status !== "active" || ws.deletedAt) continue;
        const owner = await ownerContact(ws.id);
        if (!owner?.email) continue;
        const period = ro.until.toISOString().slice(0, 10);
        if (!(await claimSend(db, owner.id, kind, period, JOB))) continue;
        const mail = (kind === "membership-ended" ? endedMail : deleteSoonMail)({ workspace: ws.name, until: ro.until, site });
        const { sendEmail } = await import("./sendEmail");
        const ok = await sendEmail({ to: owner.email, subject: mail.subject, html: mail.html, kind: "account", workspaceId: ws.id, senderUserId: null }).catch(() => false);
        if (ok) sent++; else await releaseSend(db, owner.id, kind, period);
        settleClaims(JOB);
      } catch (e) { console.error("[membership] notice failed for workspace", m.workspaceId, (e as any)?.message || e); }
    }
  } finally { settleClaims(JOB); }
  if (sent) console.log(`[membership] ${sent} notice(s) sent`);
  return sent;
}

/** `closedAt` = it went because it was closed that day (by its owner, or by the operator: the words fit both), not because its read-only days were over. */
export function deletedMail(o: { workspace: string; at: Date; closedAt?: Date | null; signInGone: boolean | null; site: { url: string; name: string } }): NoticeMail {
  const name = `<b>${esc(o.workspace)}</b>`, day = esc(longDay(o.at));
  const why = o.closedAt
    ? `${name} was deleted from LevelUp on ${day}. It was closed on ${esc(longDay(o.closedAt))}, a closed workspace is deleted once ${GRACE_DAYS} days have passed, and its membership had ended.`
    : `${name} was deleted from LevelUp on ${day}, after its membership ended and its ${READ_ONLY_DAYS} read-only days were over.`;
  return {
    subject: `${o.workspace} has been deleted`,
    html: `<p>${why} Everything in it, its files in LevelUp’s storage and the keys stored in it are gone.</p>`
      + `<p>Encrypted backups can still hold a copy until they are deleted in turn, a year at most.</p>`
      + `<p>${o.signInGone == null ? "" : o.signInGone ? "Your LevelUp sign-in belonged to this workspace only, so it was deleted too. " : "Your LevelUp sign-in still works for your other workspaces. "}You can join again at any time on <a href="${esc(o.site.url)}">${esc(o.site.name)}</a>; you would start with a new, empty workspace.</p>`
      + `<p>You get this because you owned this workspace.</p>`,
  };
}

/** Send the "deleted" email, once the workspace is gone. Never throws: true = it went out. */
async function emailDeleted(to: string, o: { workspace: string; at: Date; closedAt?: Date | null; site: { url: string; name: string } }): Promise<boolean> {
  try {
    let signInGone: boolean | null = null; // not known = not said
    try { signInGone = !(await (await import("../db")).emailHasAccount(to)); } catch { /* left out of the email */ }
    const mail = deletedMail({ ...o, signInGone });
    const { sendEmail } = await import("./sendEmail");
    // (no workspaceId: it is gone, and the delivery log must not keep a row under it)
    return await sendEmail({ to, subject: mail.subject, html: mail.html, kind: "account", workspaceId: null, senderUserId: null });
  } catch (e) { console.error("[membership] the deletion email did not go:", (e as any)?.message || e); return false; }
}

// ── the operator's delete ───────────────────────────────────────────────────
/** Why a delete was refused or stopped, in words for the operator. Nothing of the workspace's data was deleted unless it says so. */
export class DeleteRefused extends Error {}

export type DeletedWorkspace = { name: string; plan: string; status: string; endedAt: string; files: number; rows: number; emailedTo: string | null; ownerEmail: string | null };

/**
 * Delete a workspace whose membership ended more than READ_ONLY_DAYS ago: its files in
 * LevelUp's storage, its data and its stored keys, now and for good. Called only by the
 * operator's own request (workspace.opDeleteEnded).
 *
 * Under the lock the website's updates take, with the membership read again from the
 * database, so a renewal either stops the delete or waits for it. Files first: if one
 * can't be deleted the workspace is put back as it was and its data isn't touched.
 */
export async function deleteEndedWorkspace(o: { workspaceId: number; confirmName: string; operatorWorkspaceId: number | null; now?: Date }): Promise<DeletedWorkspace> {
  const id = Number(o.workspaceId);
  if (id === 1 || (o.operatorWorkspaceId != null && id === Number(o.operatorWorkspaceId))) throw new DeleteRefused("The platform's own workspace can't be deleted.");
  const r = await withNamedLock(membershipLock(id), 5, () => deleteLocked(id, o.confirmName, o.now ?? new Date()), { required: true });
  if (r.acquired === false) throw new DeleteRefused("This workspace is busy (its membership is being updated, or it is already being deleted). Nothing was deleted by this attempt. Reload the list and try again.");
  return r.value as DeletedWorkspace;
}

async function deleteLocked(id: number, confirmName: string, now: Date): Promise<DeletedWorkspace> {
  const db: any = await getDb();
  if (!db) throw new DeleteRefused("The database is not available. Nothing was deleted.");
  // read again, past every cache: this is what decides
  invalidateWorkspace(id); invalidateMembership(id);
  const ws = await getWorkspace(id);
  if (!ws) throw new DeleteRefused("That workspace isn't there any more.");
  const m = (await endedRows()).find((x) => x.workspaceId === id);
  if (!m || !isEndedStatus(m.status)) throw new DeleteRefused("Its membership hasn't ended (it may have just been renewed), so it can't be deleted from here.");
  const ro = readOnlyFrom(m);
  if (!ro || ro.until.getTime() > now.getTime()) throw new DeleteRefused(ro ? `It is still in its ${READ_ONLY_DAYS} read-only days, until ${longDay(ro.until)}.` : "The day its membership ended isn't known yet, so it isn't due for deletion.");
  if (confirmName.trim() !== ws.name.trim()) throw new DeleteRefused("Type the workspace's exact name to confirm.");
  if (!(await cancelSubscriptionNow(id))) throw new DeleteRefused("It still has a paid subscription in Stripe that could not be cancelled. Nothing was deleted.");
  // read before they are gone
  const owner = await ownerContact(id);
  const ownerEmail = owner?.email || m.email || null;
  const site = await membershipSite();

  // locked for everyone while it goes
  // tenancy: operator — closing the one workspace named in the request
  const [was]: any[] = await db.select({ status: workspaces.status, deletedAt: workspaces.deletedAt }).from(workspaces).where(eq(workspaces.id, id)).limit(1);
  await db.update(workspaces).set({ status: "deleted", deletedAt: was?.deletedAt || now }).where(eq(workspaces.id, id));
  invalidateWorkspace(id);

  let files = 0;
  try { files = await (await import("./workspaceFiles")).purgeWorkspaceFiles(id, { strict: true }); }
  catch (e: any) {
    await db.update(workspaces).set({ status: was?.status || "active", deletedAt: was?.deletedAt || null }).where(eq(workspaces.id, id));
    invalidateWorkspace(id);
    console.error(`[membership] workspace ${id} not deleted, its files could not all be removed:`, e?.message || e);
    const some = Number(e?.removed) > 0 ? ` ${e.removed} of its ${e.total} files are already gone.` : "";
    throw new DeleteRefused(`One of its files could not be deleted, so it stopped there.${some} The workspace's data was not touched${was?.status === "deleted" ? "" : " and it is open to its owner again"}. Check LevelUp's file storage, then try again.`);
  }
  let rows = 0;
  await markPurgeStarted(id); // from here a renewal doesn't open it again (-360)
  try { rows = (await (await import("./workspaceAdmin")).purgeWorkspace(id)).rows; }
  catch (e: any) {
    // some rows may be gone: it stays closed, and on the list, so that trying again finishes it
    console.error(`[membership] deleting workspace ${id} stopped part-way:`, e?.message || e);
    throw new DeleteRefused("The delete stopped part-way: its files and part of its data are gone. The workspace stays closed and on this list. Try again to finish it.");
  } finally { invalidateMembership(id); }

  // the terms promise this email; it says nothing of what was in the workspace
  let emailedTo: string | null = null;
  if (ownerEmail && (await emailDeleted(ownerEmail, { workspace: ws.name, at: now, site }))) emailedTo = ownerEmail;
  return { name: ws.name, plan: m.plan, status: m.status, endedAt: ro.endedAt.toISOString(), files, rows, emailedTo, ownerEmail };
}

// ── the timer's delete of a closed workspace (-359) ─────────────────────────
/** The workspace's membership, straight from the database. Throws when it can't be read (membershipOfWorkspace answers "none", which would delete without a word). */
async function membershipNow(id: number): Promise<MembershipRow | null> {
  const db: any = await getDb();
  if (!db) throw new Error("Database unavailable");
  // tenancy: platform — the one closed workspace the timer is about to delete
  const [r]: any[] = await db.select({ source: websiteMemberships.source, externalId: websiteMemberships.externalId }).from(websiteMemberships).where(eq(websiteMemberships.workspaceId, id)).limit(1);
  return r ? membershipByExternal(String(r.source), String(r.externalId)) : null;
}

/**
 * Delete one workspace that was closed before `cutoff`, for the daily timer (purgeDeletedWorkspaces,
 * which has already checked Stripe). "none" = it has no website membership: the caller's ordinary purge.
 *
 * Under the lock the website's updates and the operator's delete take, with everything read again
 * inside it, so two deletes never both email. When the membership has ENDED the terms promise its owner
 * that files, data and keys are gone, and an email that says so: a file that can't be deleted then stops
 * it before the data (the rows say where the files are), it stays closed, and the next daily run goes
 * on from there. With a membership that hasn't ended it goes as it always did, without an email.
 */
export async function purgeClosedMember(id: number, cutoff: Date, now = new Date()): Promise<"none" | "deleted" | "kept"> {
  if (id === 1) return "kept";
  if (!(await membershipNow(id))) return "none";
  const r = await withNamedLock(membershipLock(id), 5, () => purgeClosedLocked(id, cutoff, now), { required: true });
  if (r.acquired === false) { console.error(`[membership] closed workspace ${id} is busy; the next daily run tries again`); return "kept"; }
  return r.value as "deleted" | "kept";
}

async function purgeClosedLocked(id: number, cutoff: Date, now: Date): Promise<"deleted" | "kept"> {
  invalidateWorkspace(id); invalidateMembership(id);
  const ws = await getWorkspace(id), m = await membershipNow(id);
  // gone (the operator, or another run, was first), or reopened in the meantime
  const closedAt = ws?.deletedAt ? new Date(ws.deletedAt) : null;
  if (!ws || !m || ws.status !== "deleted" || !closedAt || closedAt.getTime() >= cutoff.getTime()) return "kept";
  const ended = isEndedStatus(m.status);
  // read before they are gone
  const ownerEmail = ended ? (await ownerContact(id))?.email || m.email || null : null;
  const site = await membershipSite();

  const { purgeWorkspaceFiles } = await import("./workspaceFiles");
  try { await purgeWorkspaceFiles(id, { strict: ended }); }
  catch (e: any) {
    console.error(`[membership] closed workspace ${id}: file purge failed${ended ? ", so its data was not touched; the next daily run tries again" : ""}:`, e?.message || e);
    if (ended) return "kept";
  }
  await markPurgeStarted(id); // from here a renewal doesn't open it again (-360)
  try { await (await import("./workspaceAdmin")).purgeWorkspace(id); }
  finally { invalidateMembership(id); }

  if (!ended) return "deleted";
  if (!ownerEmail) console.error(`[membership] closed workspace ${id} was deleted; no address to tell its owner`);
  else if (!(await emailDeleted(ownerEmail, { workspace: ws.name, at: now, closedAt, site }))) console.error(`[membership] closed workspace ${id} was deleted, but the email to its owner did not go (see the email delivery log)`);
  return "deleted";
}

/** Start the pass: soon after the server is up, then every 6 hours. */
export function startMembershipNoticesJob(): void {
  const tick = () => { void import("./lifecycle").then(({ job }) => job(JOB, async () => { await sweepMembershipNotices(); })).catch((e) => console.error("[membership] notices tick failed:", e)); };
  setTimeout(tick, 5 * 60_000);
  setInterval(tick, 6 * 3600_000);
}
