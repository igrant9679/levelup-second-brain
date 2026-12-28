/**
 * What happens around a conversation (build -354; the store is chatStore.ts):
 *
 *   announce            a message was stored: a push to the phones and browsers of the people who
 *                       should hear of it. The bell, toast and badge come from their open LevelUp
 *                       (messages.stamp); the email about unread messages from chatJob.ts.
 *   afterStatus         a teammate's status update: closes the requests it answers, moves the next
 *                       regular update on, and goes into the open hand-off (pmDelegation.ts) as if
 *                       they had replied to its email.
 *   noteTaskChange      a teammate changed the task's status with the old drop-down, or somebody was
 *   noteNewAssignees    put on it: one line in its thread, so the person hears about it.
 *   delegateReplied     a teammate answered the hand-off email: their words go into the thread too.
 *
 * Only `afterStatus` may throw (the caller is the person's own post); the rest never fail the save
 * they follow.
 */
import { and, desc, eq, isNull } from "drizzle-orm";
import { chatMessages, chatThreads, pmRecords, userAppData, users } from "../../drizzle/schema";
import * as store from "./chatStore";
import { appOrigin } from "./appOrigin";
import { dayIn, toMinutes, userNow, userTz } from "./userTime";

type Push = { title: string; body: string; url: string; tag: string };
/** Test switches: the automatic lines and the pushes are off under vitest unless a test turns them on. */
export const _chat = { enabled: !process.env.VITEST, push: null as null | ((userId: number, p: Push) => Promise<unknown>) };

/** Who has LevelUp open right now (their page asked for the stamp): they see it there, so no push. */
const _open = new Map<number, number>();
export function markOpen(userId: number): void { if (_open.size > 5000) _open.clear(); _open.set(Number(userId), Date.now()); }
export function _forgetOpen(): void { _open.clear(); }

const clip = (s: string, n: number) => { const v = String(s || "").replace(/\s+/g, " ").trim(); return v.length > n ? v.slice(0, n - 1) + "…" : v; };
const why = (e: unknown) => String((e as Error)?.message || e).slice(0, 200);
async function database(): Promise<any> { return (await import("../db")).getDb(); }

export async function prefsOf(db: any, userId: number): Promise<any> {
  const [r] = await db.select({ prefs: userAppData.prefs }).from(userAppData).where(eq(userAppData.userId, userId)).limit(1);
  try { return r?.prefs ? JSON.parse(r.prefs) || {} : {}; } catch { return {}; }
}
export function inQuietHours(prefs: any, now = new Date()): boolean {
  const n = prefs?.notifications;
  if (!n?.quietHours) return false;
  const cur = userNow(userTz(prefs), now).minutes, s = toMinutes(n.quietStart, "22:00"), e = toMinutes(n.quietEnd, "07:00");
  return s > e ? cur >= s || cur < e : cur >= s && cur < e;
}

const shortDay = (d: string) => { const x = new Date(`${d}T12:00:00Z`); return isNaN(x.getTime()) ? d : x.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }); };
/** One message as a sentence after its writer's name. `to`: the person it is told to. */
export function sentence(m: Pick<store.Message, "kind" | "body" | "data">, to?: number): string {
  const t = m.body ? clip(m.body, 400) : "";
  const plus = (s: string) => (t ? `${s}: ${t}` : s);
  if (m.kind === "status") return plus(`says it is ${m.data.health ? store.HEALTH_LABEL[m.data.health].toLowerCase() : "moving"}${m.data.date ? `, expected ${shortDay(m.data.date)}` : ""}`);
  if (m.kind === "question") return plus("asks");
  if (m.kind === "ask") return plus("would like an update");
  if (m.kind === "handoff") return plus(to && m.data.to?.includes(to) ? "handed this over to you" : "handed this over");
  if (m.kind === "event") return m.data.assigned ? (to && m.data.assigned.includes(to) ? "assigned this to you" : "put somebody new on this") : `changed the status to ${clip(String(m.data.status || ""), 40)}`;
  return t;
}
export const threadLink = (threadId: number) => `${appOrigin()}/?thread=${Number(threadId)}`;

/** Push a stored message to the devices of the people who should hear of it. Never throws. */
export async function announce(db: any, thread: Pick<store.Thread, "id" | "kind">, title: string, authorName: string, m: store.Message, hear: number[]): Promise<void> {
  if (!_chat.enabled) return;
  for (const uid of hear) {
    try {
      if (Date.now() - (_open.get(uid) || 0) < 100_000) continue;
      const prefs = await prefsOf(db, uid);
      if (prefs?.notifications?.messageAlerts === false || inQuietHours(prefs)) continue;
      // what a direct or group message says stays in LevelUp
      const p = thread.kind === "task" ? { title: clip(title, 90), body: `${authorName} ${sentence(m, uid)}` }
        : { title: authorName, body: thread.kind === "group" ? `New message in ${clip(title, 60) || "your group"}` : "Sent you a message" };
      const send = _chat.push || (async (id: number, x: Push) => (await import("./coachPush")).sendPushToUser(id, x));
      await send(uid, { ...p, url: `/?thread=${thread.id}`, tag: `thread-${thread.id}` });
    } catch (e) { console.error("[messages] push failed:", why(e)); }
  }
}

/** Somebody said how it is going. */
export async function afterStatus(db: any, thread: store.Thread, row: any, author: { id: number }, m: store.Message, opts: { fromHandoff?: boolean } = {}): Promise<void> {
  for (const a of await store.openAsks(db, thread)) if (a.kind === "ask" && a.userId !== author.id) await store.setMessage(db, thread.workspaceId, a.id, { data: { ...a.data, open: false, answeredBy: author.id } });
  if (Number(author.id) === Number(row.userId)) return;
  if (thread.everyDays > 0) {
    const today = dayIn(userTz(await prefsOf(db, author.id)), new Date());
    await store.touch(db, thread, { dueDay: store.nextDue(today, thread.everyDays), askedDay: null });
  }
  if (!opts.fromHandoff) await intoHandoff(db, row, author.id, m).catch((e) => console.error("[messages] hand-off not updated:", why(e)));
}
/** The owner's open hand-off of this task to this person: their update goes into it, like an email reply. */
async function intoHandoff(db: any, row: any, userId: number, m: store.Message): Promise<void> {
  const recs = await db.select().from(pmRecords).where(and(eq(pmRecords.userId, Number(row.userId)), eq(pmRecords.kind, "delegation"), eq(pmRecords.refType, "task"), eq(pmRecords.refId, String(row.taskId)), isNull(pmRecords.deletedAt)));
  const { mutateDelegation, prevWorkDay } = await import("./pmDelegation");
  for (const r of recs) {
    let who = "";
    try { who = JSON.parse(r.data || "{}").personKey || ""; } catch { /* unreadable */ }
    if (who !== `u:${userId}`) continue;
    const now = new Date().toISOString(), h = m.data.health, eta = m.data.date || null;
    await mutateDelegation(db, r.id, (cur: any, d: any) => {
      if (cur.status === "done" || cur.status === "cancelled") return false;
      d.updates = [...(d.updates || []), { at: now, by: "delegate" as const, text: (m.body || (h ? store.HEALTH_LABEL[h] : "Update")).slice(0, 2000), status: h, eta }].slice(-60);
      d.lastUpdateAt = now;
      if (eta) { d.expectedBy = eta; const fu = prevWorkDay(eta); if (fu > now.slice(0, 10)) d.followUp = fu; }
      if (h && h !== "done") d.confidence = h;
      return h ? { status: h } : undefined;
    });
  }
}

/** Put a line in a task's thread and tell the people it concerns. */
async function line(db: any, author: any, row: any, m: store.NewMessage, opts: { quiet?: boolean } = {}): Promise<{ thread: store.Thread; message: store.Message }> {
  const thread = await store.taskThread(db, await store.wsOf(author), row, author.id);
  const { message, hear } = await store.addMessage(db, thread, row, author, m, opts);
  if (!opts.quiet) await announce(db, thread, store.taskTitle(row), String(author.name || "A teammate"), message, hear);
  return { thread, message };
}
/** Tasks that only mirror another tool (NiftyPM, Smartsheet) have no conversation of their own. */
const external = (row: any) => { const t = store.taskJson(row); return !!(t.externalId || t._externalId || ["nifty", "smartsheet"].includes(String(t.source || t._source || "").toLowerCase())); };

/** After a shared write: the status drop-down, or somebody put on the task. Never throws. */
export async function noteTaskChange(user: any, ownerId: number, taskId: string, c: { status?: { from: string; to: string }; added?: number[] }): Promise<void> {
  if (!_chat.enabled) return;
  try {
    const moved = !!c.status && c.status.from.trim().toLowerCase() !== c.status.to.trim().toLowerCase() && Number(user.id) !== Number(ownerId);
    if (!moved && !c.added?.length) return;
    const db = await database();
    const row = db && (await store.taskRow(db, ownerId, taskId));
    if (!row || external(row)) return;
    if (moved) await line(db, user, row, { kind: "event", data: { status: c.status!.to.slice(0, 40), from: c.status!.from.slice(0, 40) } });
    if (c.added?.length) await assigned(db, user, row, c.added);
  } catch (e) { console.error("[messages] task change not noted:", why(e)); }
}
/** The owner's own save put these people on these tasks. Never throws. */
export async function noteNewAssignees(ownerId: number, list: Array<{ taskId: string; added: number[] }>): Promise<void> {
  if (!_chat.enabled) return;
  try {
    const db = await database();
    if (!db) return;
    const [me] = await db.select().from(users).where(eq(users.id, ownerId)).limit(1);
    for (const x of me ? list.slice(0, 200) : []) {
      const row = await store.taskRow(db, ownerId, x.taskId);
      if (row && !external(row) && !store.taskDone(row)) await assigned(db, me, row, x.added);
    }
  } catch (e) { console.error("[messages] assignment not noted:", why(e)); }
}
async function assigned(db: any, by: any, row: any, added: number[]): Promise<void> {
  const [t] = await db.select().from(chatThreads).where(and(eq(chatThreads.ref, store.taskRef(row.userId, row.taskId)), eq(chatThreads.workspaceId, await store.wsOf(by)))).limit(1);
  // somebody already in the conversation (a hand-off just told them, an undone delete) is not told again
  const already = new Set(t ? (await store.membersOf(db, t)).filter((m) => m.leftAt == null).map((m) => m.userId) : []);
  const fresh = (await store.reachable(by, added)).filter((id) => id !== Number(by.id) && id !== Number(row.userId) && !already.has(id));
  if (fresh.length) await line(db, by, row, { kind: "event", data: { assigned: fresh } });
}
/** A hand-off carries the instructions: a bare "assigned this to you" written a moment before it goes. */
export async function dropAssignedLine(db: any, thread: store.Thread, by: number, to: number): Promise<void> {
  const [m] = await db.select().from(chatMessages).where(and(eq(chatMessages.threadId, thread.id), eq(chatMessages.workspaceId, thread.workspaceId))).orderBy(desc(chatMessages.id)).limit(1);
  if (!m || m.kind !== "event" || m.userId !== by || Date.now() - Number(m.createdAt) > 10 * 60_000) return;
  let d: store.MessageData = {};
  try { d = JSON.parse(m.data || "{}"); } catch { /* unreadable */ }
  if (d.assigned?.length === 1 && d.assigned[0] === to) await store.dropMessage(db, thread.workspaceId, m.id);
}

/** A teammate answered the hand-off email (pmDelegation.processDelegateReply): the thread has it too. Never throws. */
export async function delegateReplied(db: any, rec: any, personKey: string, text: string, r: { status: string; eta: string | null }): Promise<void> {
  if (!_chat.enabled) return;
  try {
    const uid = /^u:(\d+)$/.test(personKey) ? Number(personKey.slice(2)) : 0;
    if (!uid || rec.refType !== "task" || !rec.refId) return;
    const [u] = await db.select().from(users).where(eq(users.id, uid)).limit(1);
    const row = await store.taskRow(db, rec.userId, String(rec.refId));
    if (!u || !row || !(await store.visible(db, u, [row])).has(row)) return;
    const health = (store.HEALTHS as readonly string[]).includes(r.status) ? (r.status as store.Health) : undefined;
    const data: store.MessageData = { via: "email", ...(health ? { health, ...(r.eta && health !== "done" ? { date: r.eta } : {}) } : {}), ...(r.status === "question" ? { open: true } : {}) };
    // quiet: the owner already has the coach's message (and push) about this reply
    const out = await line(db, u, row, { kind: health ? "status" : r.status === "question" ? "question" : "comment", body: text, data }, { quiet: true });
    if (health) await afterStatus(db, out.thread, row, u, out.message, { fromHandoff: true });
  } catch (e) { console.error("[messages] emailed reply not added to the task:", why(e)); }
}

/** A task moved to another owner (appData.transferItemOwnership): its conversation goes with it. Never throws. */
export async function moveTaskThread(fromOwner: number, fromId: string, toOwner: number, toId: string): Promise<void> {
  try {
    const db = await database();
    await db.update(chatThreads).set({ ref: store.taskRef(toOwner, toId), taskOwnerId: toOwner, taskId: String(toId).slice(0, 40), changedAt: Date.now() })
      .where(and(eq(chatThreads.ref, store.taskRef(fromOwner, fromId)), eq(chatThreads.workspaceId, await store.wsOf({ id: toOwner }))));
  } catch (e) { console.error("[messages] conversation not moved:", why(e)); }
}
