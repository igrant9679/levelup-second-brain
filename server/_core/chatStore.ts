/**
 * Conversations (build -354): updates and questions on a task, and messages between teammates.
 *
 * Three kinds of thread, one store:
 *   task     about one task. Whoever can see the task can read it and write in it, decided live by
 *            the same rule as the task itself (visibleTaskRows): its owner, the people it is assigned
 *            to by account id, members of a project / program / cluster shared with them, and the
 *            workspace owner. Take somebody off the task and they no longer see what was said.
 *   direct   two people. group: a few. Only the people in it, never the workspace owner or an admin.
 *
 * Who hears about a message (`audience`): in a task thread its owner, the people it is assigned to
 * and whoever has written there; not everybody who could look. chat_members holds how far each of
 * them has read. What is written is stored encrypted (chat_messages.body, chat_threads.title).
 *
 * Text here is written by teammates: plain text, escaped wherever it is shown, never instructions to
 * an AI. Every query carries the workspace id or the person's own id.
 */
import { and, desc, eq, gt, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import { chatMembers, chatMessages, chatThreads, tasksTable, users } from "../../drizzle/schema";
import { SECRET_PREFIX } from "./secrets";
import { shareIds } from "./shareNotice";

export type ThreadKind = "task" | "direct" | "group";
export type MessageKind = "comment" | "status" | "question" | "ask" | "handoff" | "event";
export const HEALTHS = ["on_track", "at_risk", "blocked", "done"] as const;
export type Health = typeof HEALTHS[number];
export const HEALTH_LABEL: Record<Health, string> = { on_track: "On track", at_risk: "At risk", blocked: "Blocked", done: "Finished" };
export interface MessageData {
  health?: Health; date?: string;            // status: how it is going, and when it will be ready
  open?: boolean; answeredBy?: number;       // question / ask: still waiting for an answer
  replyTo?: number;                          // the message this answers
  auto?: boolean;                            // ask: sent on the rhythm the owner set
  status?: string; from?: string; assigned?: number[]; // event
  to?: number[];                             // handoff
  via?: "email";
}
export type Thread = typeof chatThreads.$inferSelect;
export type Member = typeof chatMembers.$inferSelect;
export interface Message { id: number; threadId: number; userId: number; kind: MessageKind; body: string; data: MessageData; createdAt: number; editedAt: number | null; deletedAt: number | null }
export type Me = { id: number; name?: string | null; workspaceId?: number | null; openId?: string | null };

export const MAX_BODY = 8000;
export const MAX_GROUP = 20;
export const taskRef = (ownerId: number, taskId: string) => `task:${Number(ownerId)}:${String(taskId).slice(0, 40)}`;
const dmRef = (a: number, b: number) => `dm:${Math.min(a, b)}:${Math.max(a, b)}`;
function parse<T>(s: any, d: T): T { try { return s ? JSON.parse(s) : d; } catch { return d; } }
const clip = (s: string, n: number) => { const v = s.replace(/\s+/g, " ").trim(); return v.length > n ? v.slice(0, n - 1) + "…" : v; };
/** What people type, as stored: no control characters, trimmed, and never mistaken for an encrypted value. */
export function cleanBody(s: unknown): string {
  const v = String(s ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, MAX_BODY);
  return v.startsWith(SECRET_PREFIX) ? " " + v : v;
}
const toMessage = (r: any): Message => ({ id: r.id, threadId: r.threadId, userId: r.userId, kind: r.kind, body: r.deletedAt ? "" : String(r.body ?? ""), data: parse<MessageData>(r.data, {}), createdAt: Number(r.createdAt), editedAt: r.editedAt ?? null, deletedAt: r.deletedAt ?? null });

export async function wsOf(user: { id: number; workspaceId?: number | null }): Promise<number> {
  return Number(await (await import("./workspace")).wsIdOf(user as any)) || 0;
}
export async function taskRow(db: any, ownerId: number, taskId: string): Promise<any | null> {
  const [r] = await db.select().from(tasksTable).where(and(eq(tasksTable.userId, ownerId), eq(tasksTable.taskId, String(taskId).slice(0, 40)))).limit(1);
  return r || null;
}
export const taskJson = (row: any): any => parse<any>(row?.raw, {}) || {};
export const taskTitle = (row: any): string => clip(String(taskJson(row).title || row?.title || "a task"), 300);
export const taskDone = (row: any): boolean => /done|complete|closed|cancel/i.test(String(taskJson(row).status || row?.status || ""));
/** The accounts a task is assigned to, its owner left out. */
export function assigneesOf(row: any): number[] {
  const ids = shareIds(taskJson(row));
  if (!ids.size && row?.assigneeId) ids.add(Number(row.assigneeId));
  ids.delete(Number(row?.userId));
  return Array.from(ids);
}
export async function visible(db: any, user: any, rows: any[]): Promise<Set<any>> {
  return (await import("../routers/appData")).visibleTaskRows(db, user, rows);
}

/** Which of these may be written to: active members of this person's workspace. */
export async function reachable(user: Me, ids: number[]): Promise<number[]> {
  const ws = await import("./workspace");
  const out: number[] = [];
  for (const id of Array.from(new Set(ids.map(Number)))) {
    if (!Number.isInteger(id) || id <= 0) continue;
    if ((await ws.sameWorkspace(user as any, id)) && (await ws.isActiveMember(id))) out.push(id);
  }
  return out;
}

// ── opening ─────────────────────────────────────────────────────────────────
export interface Opened { thread: Thread | null; row: any | null; member: Member | null; ws: number }
export type Target = { threadId: number } | { ownerUserId: number; taskId: string };
/** A conversation the person may read, or null. For a task there need not be one yet. */
export async function openFor(db: any, user: Me, target: Target): Promise<Opened | null> {
  const ws = await wsOf(user);
  const byRef = "taskId" in target;
  const found: Thread[] = await db.select().from(chatThreads)
    .where(and(eq(chatThreads.workspaceId, ws), byRef ? eq(chatThreads.ref, taskRef(target.ownerUserId, target.taskId)) : eq(chatThreads.id, target.threadId))).limit(1);
  const thread = found[0] || null;
  if (!thread && !byRef) return null;
  const member: Member | null = thread ? ((await db.select().from(chatMembers).where(and(eq(chatMembers.threadId, thread.id), eq(chatMembers.userId, user.id))).limit(1))[0] || null) : null;
  if (byRef || thread!.kind === "task") {
    const row = byRef ? await taskRow(db, target.ownerUserId, target.taskId) : await taskRow(db, Number(thread!.taskOwnerId), String(thread!.taskId));
    if (!row || !(await visible(db, user, [row])).has(row)) return null;
    return { thread, row, member, ws };
  }
  if (!member || member.leftAt != null) return null;
  return { thread, row: null, member, ws };
}

async function makeThread(db: any, v: { ws: number; kind: ThreadKind; ref: string; createdBy: number; title?: string | null; taskOwnerId?: number; taskId?: string }): Promise<Thread> {
  const now = Date.now();
  // the unique ref decides when two people start the same conversation at once
  await db.insert(chatThreads).values({ workspaceId: v.ws, kind: v.kind, ref: v.ref, createdBy: v.createdBy, title: v.title ?? null, taskOwnerId: v.taskOwnerId ?? null, taskId: v.taskId ?? null, lastAt: now, changedAt: now, createdAt: now })
    .onDuplicateKeyUpdate({ set: { ref: v.ref } });
  const [t] = await db.select().from(chatThreads).where(and(eq(chatThreads.ref, v.ref), eq(chatThreads.workspaceId, v.ws))).limit(1);
  if (!t) throw new Error("The conversation could not be started.");
  return t;
}
export async function taskThread(db: any, ws: number, row: any, createdBy: number): Promise<Thread> {
  return makeThread(db, { ws, kind: "task", ref: taskRef(row.userId, row.taskId), createdBy, taskOwnerId: Number(row.userId), taskId: String(row.taskId), title: taskTitle(row) });
}
/** The conversation with these people: one person = the direct one there already is, more = a new group. */
export async function peopleThread(db: any, me: Me, others: number[], title: string, unique: string): Promise<Thread> {
  const ws = await wsOf(me);
  const direct = others.length === 1;
  const t = await makeThread(db, { ws, kind: direct ? "direct" : "group", ref: direct ? dmRef(me.id, others[0]) : `g:${unique}`, createdBy: me.id, title: direct ? null : clip(cleanBody(title), 120) || null });
  await setMembers(db, t, [me.id, ...others]);
  return t;
}

// ── who is in it ────────────────────────────────────────────────────────────
export async function membersOf(db: any, thread: Pick<Thread, "id" | "workspaceId">): Promise<Member[]> {
  return db.select().from(chatMembers).where(and(eq(chatMembers.threadId, thread.id), eq(chatMembers.workspaceId, thread.workspaceId)));
}
async function lastMessageId(db: any, t: Pick<Thread, "id" | "workspaceId">): Promise<number> {
  const [r] = await db.select({ m: sql`max(${chatMessages.id})` }).from(chatMessages).where(and(eq(chatMessages.threadId, t.id), eq(chatMessages.workspaceId, t.workspaceId)));
  return Number(r?.m) || 0;
}
/** Make `ids` the people who hear about this thread. A newcomer starts at the newest message, not at 40 unread. */
async function setMembers(db: any, t: Thread, ids: number[]): Promise<void> {
  const have = new Map((await membersOf(db, t)).map((m) => [m.userId, m]));
  const max = ids.some((id) => !have.has(id) || have.get(id)!.leftAt != null) ? await lastMessageId(db, t) : 0;
  for (const id of ids) {
    const m = have.get(id);
    if (!m) await db.insert(chatMembers).values({ workspaceId: t.workspaceId, threadId: t.id, userId: id, lastReadId: max, emailedId: max }).onDuplicateKeyUpdate({ set: { threadId: t.id } });
    else if (m.leftAt != null) await db.update(chatMembers).set({ leftAt: null, lastReadId: max, emailedId: max }).where(and(eq(chatMembers.id, m.id), eq(chatMembers.userId, id)));
  }
  if (t.kind !== "task") return;
  for (const m of Array.from(have.values())) if (m.leftAt == null && !ids.includes(m.userId)) await db.update(chatMembers).set({ leftAt: Date.now() }).where(and(eq(chatMembers.id, m.id), eq(chatMembers.userId, m.userId)));
}
/** The person's own setting on a conversation: muted, or left. */
export async function setMine(db: any, userId: number, threadId: number, set: { muted?: number; leftAt?: number }): Promise<void> {
  await db.update(chatMembers).set(set).where(and(eq(chatMembers.threadId, threadId), eq(chatMembers.userId, userId)));
}

/** Everyone who hears about the next message (the writer included). */
export async function audience(db: any, thread: Thread, row: any | null, author: Me): Promise<number[]> {
  const members = await membersOf(db, thread);
  if (thread.kind !== "task") return reachable(author, members.filter((m) => m.leftAt == null).map((m) => m.userId));
  const sure = [Number(row.userId), ...assigneesOf(row)];
  const maybe = Array.from(new Set([author.id, ...members.map((m) => m.userId)])).filter((id) => !sure.includes(id));
  const ok = await reachable(author, sure);
  for (const id of await reachable(author, maybe)) {
    if (id === author.id) { ok.push(id); continue; } // the caller has checked them
    const [u] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (u && (await visible(db, u, [row])).has(row)) ok.push(id);
  }
  return ok;
}

// ── writing ─────────────────────────────────────────────────────────────────
export interface NewMessage { kind: MessageKind; body?: string; data?: MessageData }
/** Store a message. Returns it with everyone who should hear of it (the writer left out). `quiet`: no email about it either. */
export async function addMessage(db: any, thread: Thread, row: any | null, author: Me, m: NewMessage, opts: { quiet?: boolean } = {}): Promise<{ message: Message; hear: number[] }> {
  const people = await audience(db, thread, row, author);
  await setMembers(db, thread, Array.from(new Set([author.id, ...people])));
  const now = Date.now();
  const body = cleanBody(m.body), data = m.data && Object.keys(m.data).length ? JSON.stringify(m.data) : null;
  const ins: any = await db.insert(chatMessages).values({ workspaceId: thread.workspaceId, threadId: thread.id, userId: author.id, kind: m.kind, body: body || null, data, createdAt: now });
  const id = Number(ins?.[0]?.insertId ?? ins?.insertId);
  await db.update(chatThreads).set({ lastAt: now, changedAt: now, ...(row ? { title: taskTitle(row) } : {}) }).where(and(eq(chatThreads.id, thread.id), eq(chatThreads.workspaceId, thread.workspaceId)));
  await db.update(chatMembers).set({ lastReadId: id, emailedId: id }).where(and(eq(chatMembers.threadId, thread.id), eq(chatMembers.userId, author.id)));
  if (opts.quiet) await db.update(chatMembers).set({ emailedId: id }).where(and(eq(chatMembers.threadId, thread.id), eq(chatMembers.workspaceId, thread.workspaceId)));
  const muted = new Set((await membersOf(db, thread)).filter((x) => x.leftAt != null || x.muted).map((x) => x.userId));
  return { message: toMessage({ id, threadId: thread.id, userId: author.id, kind: m.kind, body, data, createdAt: now }), hear: people.filter((x) => x !== author.id && !muted.has(x)) };
}
export async function touch(db: any, t: Pick<Thread, "id" | "workspaceId">, set: Record<string, any> = {}): Promise<void> {
  await db.update(chatThreads).set({ ...set, changedAt: Date.now() }).where(and(eq(chatThreads.id, t.id), eq(chatThreads.workspaceId, t.workspaceId)));
}
export async function getMessage(db: any, ws: number, id: number): Promise<Message | null> {
  const [r] = await db.select().from(chatMessages).where(and(eq(chatMessages.id, id), eq(chatMessages.workspaceId, ws))).limit(1);
  return r ? toMessage(r) : null;
}
export async function setMessage(db: any, ws: number, id: number, set: { body?: string | null; data?: MessageData; editedAt?: number; deletedAt?: number }): Promise<void> {
  const { data, ...rest } = set;
  await db.update(chatMessages).set({ ...rest, ...(data !== undefined ? { data: JSON.stringify(data) } : {}) }).where(and(eq(chatMessages.id, id), eq(chatMessages.workspaceId, ws)));
}
export async function dropMessage(db: any, ws: number, id: number): Promise<void> {
  await db.delete(chatMessages).where(and(eq(chatMessages.id, id), eq(chatMessages.workspaceId, ws)));
}
/** Open questions and requests of a thread, oldest first. */
export async function openAsks(db: any, t: Pick<Thread, "id" | "workspaceId">): Promise<Message[]> {
  const rows = await db.select().from(chatMessages).where(and(eq(chatMessages.threadId, t.id), eq(chatMessages.workspaceId, t.workspaceId), inArray(chatMessages.kind, ["question", "ask"]), isNull(chatMessages.deletedAt), sql`${chatMessages.data} like '%"open":true%'`)).orderBy(chatMessages.id).limit(200);
  return rows.map(toMessage);
}

// ── reading ─────────────────────────────────────────────────────────────────
export async function messagesOf(db: any, t: Pick<Thread, "id" | "workspaceId">, before?: number, limit = 60): Promise<{ messages: Message[]; more: boolean }> {
  const rows = await db.select().from(chatMessages).where(and(eq(chatMessages.threadId, t.id), eq(chatMessages.workspaceId, t.workspaceId), ...(before ? [lt(chatMessages.id, before)] : []))).orderBy(desc(chatMessages.id)).limit(limit + 1);
  return { messages: rows.slice(0, limit).reverse().map(toMessage), more: rows.length > limit };
}
export async function markRead(db: any, userId: number, threadId: number, lastId: number): Promise<void> {
  await db.update(chatMembers).set({ lastReadId: lastId }).where(and(eq(chatMembers.threadId, threadId), eq(chatMembers.userId, userId), lt(chatMembers.lastReadId, lastId)));
}

/** Names of these accounts, for display ("Former teammate" when the account is gone or elsewhere). */
export async function namesOf(db: any, ws: number, ids: number[]): Promise<Record<number, string>> {
  const want = Array.from(new Set(ids.map(Number).filter((n) => n > 0)));
  if (!want.length) return {};
  const rows = await db.select({ id: users.id, name: users.name, email: users.email, workspaceId: users.workspaceId }).from(users).where(inArray(users.id, want));
  const out: Record<number, string> = {};
  for (const id of want) out[id] = "Former teammate";
  for (const r of rows) if (!ws || Number(r.workspaceId) === ws) out[r.id] = String(r.name || r.email || "A teammate").trim();
  return out;
}

export interface ThreadSummary {
  id: number; kind: ThreadKind; title: string; taskOwnerId: number | null; taskId: string | null; people: number[]; unread: number; muted: boolean;
  open: number; everyDays: number; dueDay: string | null; lastAt: number; createdBy: number;
  last: { id: number; userId: number; kind: MessageKind; text: string; data: MessageData; at: number } | null;
  health: { userId: number; health: Health; date: string | null; text: string; at: number } | null;
  task: { title: string; status: string; due: string | null; done: boolean } | null;
}
/** The person's conversations, newest first. Tasks they no longer see (or that are gone) are left out and stop counting as unread. */
export async function listFor(db: any, user: Me): Promise<ThreadSummary[]> {
  const ws = await wsOf(user);
  const mine: Member[] = await db.select().from(chatMembers).where(and(eq(chatMembers.userId, user.id), isNull(chatMembers.leftAt)));
  if (!mine.length) return [];
  const byThread = new Map(mine.map((m) => [m.threadId, m]));
  const all: Thread[] = await db.select().from(chatThreads).where(and(eq(chatThreads.workspaceId, ws), inArray(chatThreads.id, Array.from(byThread.keys())))).orderBy(desc(chatThreads.lastAt)).limit(400);
  // tasks: load the rows once, keep the ones this person can still see
  const rows = new Map<string, any>();
  const taskThreads = all.filter((t) => t.kind === "task");
  for (const ownerId of Array.from(new Set(taskThreads.map((t) => Number(t.taskOwnerId))))) {
    const ids = taskThreads.filter((t) => Number(t.taskOwnerId) === ownerId).map((t) => String(t.taskId));
    for (const r of await db.select().from(tasksTable).where(and(eq(tasksTable.userId, ownerId), inArray(tasksTable.taskId, ids)))) rows.set(taskRef(ownerId, r.taskId), r);
  }
  const seen = await visible(db, user, Array.from(rows.values()));
  const threads: Thread[] = [];
  for (const t of all) {
    if (t.kind !== "task" || (rows.has(t.ref) && seen.has(rows.get(t.ref)))) threads.push(t);
    else await markRead(db, user.id, t.id, await lastMessageId(db, t));
  }
  if (!threads.length) return [];
  const ids = threads.map((t) => t.id);
  const scope = and(eq(chatMessages.workspaceId, ws), inArray(chatMessages.threadId, ids), isNull(chatMessages.deletedAt));
  const newest = async (extra?: any): Promise<Map<number, Message>> => {
    const top = await db.select({ m: sql`max(${chatMessages.id})` }).from(chatMessages).where(and(eq(chatMessages.workspaceId, ws), extra ? and(scope, extra) : scope)).groupBy(chatMessages.threadId);
    const want = top.map((x: any) => Number(x.m)).filter(Boolean);
    const got = want.length ? await db.select().from(chatMessages).where(and(eq(chatMessages.workspaceId, ws), inArray(chatMessages.id, want))) : [];
    return new Map(got.map((r: any) => [r.threadId, toMessage(r)]));
  };
  const last = await newest(), status = await newest(eq(chatMessages.kind, "status"));
  const waiting = await db.select({ t: chatMessages.threadId, n: sql`count(*)` }).from(chatMessages)
    .where(and(eq(chatMessages.workspaceId, ws), scope, inArray(chatMessages.kind, ["question", "ask"]), sql`${chatMessages.data} like '%"open":true%'`)).groupBy(chatMessages.threadId);
  const open = new Map<number, number>(waiting.map((x: any) => [Number(x.t), Number(x.n)]));
  const unread = await unreadBy(db, ws, user.id, ids);
  const people = new Map<number, number[]>();
  for (const m of await db.select().from(chatMembers).where(and(eq(chatMembers.workspaceId, ws), inArray(chatMembers.threadId, ids), isNull(chatMembers.leftAt)))) people.set(m.threadId, [...(people.get(m.threadId) || []), m.userId]);
  return threads.map((t) => {
    const r = rows.get(t.ref), j = r ? taskJson(r) : null, l = last.get(t.id), s = status.get(t.id);
    return {
      id: t.id, kind: t.kind as ThreadKind, title: r ? taskTitle(r) : String(t.title || ""), taskOwnerId: t.taskOwnerId, taskId: t.taskId,
      people: r ? Array.from(new Set([Number(r.userId), ...assigneesOf(r), ...(people.get(t.id) || [])])) : people.get(t.id) || [],
      unread: unread.get(t.id) || 0, muted: !!byThread.get(t.id)!.muted, open: open.get(t.id) || 0, everyDays: t.everyDays, dueDay: t.dueDay, lastAt: Number(t.lastAt), createdBy: t.createdBy,
      last: l ? { id: l.id, userId: l.userId, kind: l.kind, text: clip(l.body, 200), data: l.data, at: l.createdAt } : null,
      health: s && s.data.health ? { userId: s.userId, health: s.data.health, date: s.data.date || null, text: clip(s.body, 300), at: s.createdAt } : null,
      task: r ? { title: taskTitle(r), status: String(j.status || r.status || ""), due: j.due ? String(j.due).slice(0, 10) : null, done: taskDone(r) } : null,
    };
  });
}
async function unreadBy(db: any, ws: number, userId: number, ids?: number[]): Promise<Map<number, number>> {
  const rows = await db.select({ t: chatMessages.threadId, n: sql`count(*)` }).from(chatMessages)
    .innerJoin(chatMembers, and(eq(chatMembers.threadId, chatMessages.threadId), eq(chatMembers.userId, userId)))
    .where(and(eq(chatMessages.workspaceId, ws), ne(chatMessages.userId, userId), isNull(chatMessages.deletedAt), isNull(chatMembers.leftAt), eq(chatMembers.muted, 0), gt(chatMessages.id, chatMembers.lastReadId), ...(ids ? [inArray(chatMessages.threadId, ids)] : [])))
    .groupBy(chatMessages.threadId);
  return new Map(rows.map((x: any) => [Number(x.t), Number(x.n)]));
}
/** Cheap "did anything move?" for the page's clock: how many conversations, the newest change, how much is unread. */
export async function stampFor(db: any, user: Me): Promise<{ stamp: string; unread: number }> {
  const ws = await wsOf(user);
  const [r] = await db.select({ n: sql`count(*)`, c: sql`max(${chatThreads.changedAt})` }).from(chatThreads)
    .innerJoin(chatMembers, and(eq(chatMembers.threadId, chatThreads.id), eq(chatMembers.userId, user.id)))
    .where(and(eq(chatThreads.workspaceId, ws), isNull(chatMembers.leftAt)));
  let unread = 0;
  (await unreadBy(db, ws, user.id)).forEach((n) => { unread += n; });
  return { stamp: `${Number(r?.n) || 0}.${Number(r?.c) || 0}.${unread}`, unread };
}

// ── rhythm and export ───────────────────────────────────────────────────────
/** The day the next update is due: `every` days on, moved past a weekend. */
export function nextDue(today: string, every: number): string | null {
  if (!(every > 0)) return null;
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + every);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
/** What was said on tasks, for the owner's export. Direct and group messages are never in it. */
export async function exportTaskUpdates(ws: number): Promise<any[]> {
  const db: any = await (await import("../db")).getDb();
  if (!db) return [];
  const threads: Thread[] = await db.select().from(chatThreads).where(and(eq(chatThreads.workspaceId, ws), eq(chatThreads.kind, "task")));
  const out: any[] = [];
  for (const t of threads) {
    const rows = (await db.select().from(chatMessages).where(and(eq(chatMessages.workspaceId, ws), eq(chatMessages.threadId, t.id), isNull(chatMessages.deletedAt))).orderBy(chatMessages.id)).map(toMessage);
    if (rows.length) out.push({ taskOwnerId: t.taskOwnerId, taskId: t.taskId, title: t.title, everyDays: t.everyDays, messages: rows.map((m: Message) => ({ userId: m.userId, kind: m.kind, text: m.body, ...m.data, at: new Date(m.createdAt).toISOString() })) });
  }
  return out;
}
