/**
 * Team updates and messages (build -354). The rules are in _core/chatStore.ts: a task's conversation
 * is open to whoever can see the task; a direct or group one to the people in it and nobody else.
 */
import { randomBytes } from "crypto";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../_core/trpc";
import { getDb } from "../db";
import * as store from "../_core/chatStore";
import { afterStatus, announce, dropAssignedLine, markOpen, prefsOf } from "../_core/chatEvents";
import { dayIn, userTz } from "../_core/userTime";

function bad(message: string): never { throw new TRPCError({ code: "BAD_REQUEST", message }); }
function gone(): never { throw new TRPCError({ code: "NOT_FOUND", message: "That conversation isn't there, or isn't yours to read." }); }
const ID = z.number().int().positive();
const TASK = z.object({ ownerUserId: ID, taskId: z.string().min(1).max(40) });
const TARGET = z.union([z.object({ threadId: ID }), TASK]);

async function database(): Promise<any> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "The database isn't available right now." });
  return db;
}
async function slow(key: string, n: number, ms: number): Promise<void> {
  if (!(await (await import("../_core/rateLimit")).rlHit(key, n, ms))) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "That is a lot of messages. Wait a moment and try again." });
}
const isWsOwner = async (user: any): Promise<boolean> => (await import("./appData")).isOwnerCtxUser(user);
const must = async (db: any, user: any, target: store.Target): Promise<store.Opened> => (await store.openFor(db, user, target)) || gone();

async function view(db: any, user: any, o: store.Opened, before?: number) {
  const { messages, more } = o.thread ? await store.messagesOf(db, o.thread, before) : { messages: [] as store.Message[], more: false };
  const members = o.thread ? (await store.membersOf(db, o.thread)).filter((m) => m.leftAt == null) : [];
  const people = Array.from(new Set([...(o.row ? [Number(o.row.userId), ...store.assigneesOf(o.row)] : []), ...members.map((m) => m.userId)]));
  const open = o.thread ? await store.openAsks(db, o.thread) : [];
  const t = o.row ? store.taskJson(o.row) : null;
  const mine = !!o.row && Number(o.row.userId) === Number(user.id);
  return {
    thread: o.thread ? { id: o.thread.id, kind: o.thread.kind as store.ThreadKind, title: o.row ? store.taskTitle(o.row) : String(o.thread.title || ""), everyDays: o.thread.everyDays, dueDay: o.thread.dueDay, createdBy: o.thread.createdBy, member: !!o.member && o.member.leftAt == null, muted: !!o.member?.muted, readTo: o.member?.lastReadId || 0 } : null,
    task: o.row ? { ownerUserId: Number(o.row.userId), taskId: String(o.row.taskId), title: store.taskTitle(o.row), status: String(t.status || ""), due: t.due ? String(t.due).slice(0, 10) : null, done: store.taskDone(o.row), assignees: store.assigneesOf(o.row), mine, canAsk: mine || (await isWsOwner(user)) } : null,
    people, messages, more, open,
    names: await store.namesOf(db, o.ws, [user.id, ...people, ...messages.flatMap((m) => [m.userId, ...(m.data.assigned || [])]), ...open.map((m) => m.userId)]),
    // how far the others have read, for "Seen"
    read: Object.fromEntries(members.filter((m) => m.userId !== user.id).map((m) => [m.userId, m.lastReadId])) as Record<string, number>,
  };
}
async function own(user: any, messageId: number): Promise<{ db: any; o: store.Opened; m: store.Message }> {
  const db = await database();
  const m = (await store.getMessage(db, await store.wsOf(user), messageId)) || gone();
  const o = await must(db, user, { threadId: m.threadId });
  if (m.deletedAt) gone();
  if (m.userId !== user.id || m.kind === "event") bad("You can only change what you wrote yourself.");
  return { db, o, m };
}

export const messagesRouter = router({
  /** Asked by an open page every minute or so: has anything moved? */
  stamp: protectedProcedure.query(async ({ ctx }) => { markOpen(ctx.user.id); return store.stampFor(await database(), ctx.user); }),

  list: protectedProcedure.query(async ({ ctx }) => {
    const db = await database();
    const threads = await store.listFor(db, ctx.user);
    const names = await store.namesOf(db, await store.wsOf(ctx.user), threads.flatMap((t) => [...t.people, ...(t.last ? [t.last.userId] : []), ...(t.health ? [t.health.userId] : [])]));
    return { threads, names, ...(await store.stampFor(db, ctx.user)) };
  }),

  open: protectedProcedure.input(z.object({ target: TARGET, before: ID.optional() })).query(async ({ ctx, input }) => {
    const db = await database();
    return view(db, ctx.user, await must(db, ctx.user, input.target), input.before);
  }),

  read: protectedProcedure.input(z.object({ threadId: ID, lastId: ID })).mutation(async ({ ctx, input }) => {
    const db = await database();
    await store.markRead(db, ctx.user.id, input.threadId, input.lastId);
    return store.stampFor(db, ctx.user);
  }),

  /** Start a conversation with one person (or carry on the one there is), or a new group. */
  start: protectedProcedure.input(z.object({ to: z.array(ID).min(1).max(store.MAX_GROUP - 1), title: z.string().max(200).optional() })).mutation(async ({ ctx, input }) => {
    const db = await database();
    const want = Array.from(new Set(input.to)).filter((id) => id !== ctx.user.id);
    if (!want.length) bad("Choose somebody other than yourself.");
    const ok = await store.reachable(ctx.user, want);
    if (ok.length !== want.length) bad("One of these people isn't in this workspace any more.");
    await slow(`chat-start:${ctx.user.id}`, 60, 24 * 3_600_000);
    return { threadId: (await store.peopleThread(db, ctx.user, ok, input.title || "", randomBytes(12).toString("hex"))).id };
  }),

  post: protectedProcedure.input(z.object({
    target: TARGET,
    kind: z.enum(["comment", "status", "question", "ask", "handoff"]).default("comment"),
    text: z.string().max(store.MAX_BODY).default(""),
    health: z.enum(store.HEALTHS).optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    replyTo: ID.optional(),
    to: ID.optional(),
    emailed: z.boolean().optional(), // a hand-off whose details just went by email: no second one about it
  })).mutation(async ({ ctx, input }) => {
    const db = await database();
    const me = ctx.user, o = await must(db, me, input.target), kind = input.kind, row = o.row;
    const text = store.cleanBody(input.text), mine = !!row && Number(row.userId) === me.id;
    if (!row && kind !== "comment") bad("Only a task can have status updates and questions.");
    if (!text && (kind === "comment" || kind === "question")) bad("Write something first.");
    if (kind === "status" && !input.health) bad("Say how it is going.");
    if (kind === "handoff" && (!mine || !input.to || !store.assigneesOf(row).includes(input.to))) bad("A hand-off goes from the task's owner to somebody the task is assigned to.");
    if (kind === "ask" && !mine && !(await isWsOwner(me))) bad("Only the task's owner can ask for an update. Ask a question instead.");
    let answers: store.Message | null = null;
    if (input.replyTo) {
      const q = await store.getMessage(db, o.ws, input.replyTo);
      if (!q || q.threadId !== o.thread?.id) bad("The message you are answering is no longer there.");
      if ((q.kind === "question" || q.kind === "ask") && q.data.open && q.userId !== me.id) answers = q;
    }
    if (!row && (await store.audience(db, o.thread!, null, me)).every((id) => id === me.id)) bad("Nobody else is in this conversation any more.");
    await slow(`chat-post:${me.id}`, 40, 60_000);
    await slow(`chat-day:${me.id}`, 1500, 24 * 3_600_000);
    const thread = o.thread || (await store.taskThread(db, o.ws, row, me.id));
    if (kind === "handoff") await dropAssignedLine(db, thread, me.id, input.to!);
    // a newer request replaces the one still waiting
    if (kind === "ask") for (const a of await store.openAsks(db, thread)) if (a.kind === "ask") await store.setMessage(db, o.ws, a.id, { data: { ...a.data, open: false } });
    const { message, hear } = await store.addMessage(db, thread, row, me, { kind, body: text, data: {
      ...(kind === "status" ? { health: input.health, ...(input.date && input.health !== "done" ? { date: input.date } : {}) } : {}),
      ...(kind === "question" || kind === "ask" ? { open: true } : {}),
      ...(kind === "handoff" ? { to: [input.to!] } : {}),
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
    } }, { quiet: kind === "handoff" && !!input.emailed });
    if (answers) await store.setMessage(db, o.ws, answers.id, { data: { ...answers.data, open: false, answeredBy: me.id } });
    let taskStatus: string | null = null, statusError = "";
    if (kind === "status") {
      await afterStatus(db, thread, row, me, message);
      // "Finished" from a teammate marks the task Done through the shared write, as their drop-down does.
      // For their own task the owner's browser does it: it holds the copy being edited.
      if (input.health === "done" && !mine && !store.taskDone(row)) {
        const { appDataRouter } = await import("./appData");
        const r: any = await (appDataRouter as any).createCaller({ ...ctx, quietStatus: true }).updateSharedTaskStatus({ ownerUserId: Number(row.userId), taskId: String(row.taskId), status: "Done" });
        if (r?.ok) taskStatus = "Done"; else statusError = String(r?.error || "The task could not be marked done.");
      }
    }
    void announce(db, thread, row ? store.taskTitle(row) : String(thread.title || ""), String(me.name || "A teammate"), message, hear);
    return { ...(await view(db, me, await must(db, me, { threadId: thread.id }))), posted: message.id, taskStatus, statusError };
  }),

  edit: protectedProcedure.input(z.object({ messageId: ID, text: z.string().max(store.MAX_BODY) })).mutation(async ({ ctx, input }) => {
    const { db, o, m } = await own(ctx.user, input.messageId);
    const text = store.cleanBody(input.text);
    if (!text && (m.kind === "comment" || m.kind === "question")) bad("Write something, or delete it instead.");
    if (text !== m.body) { await store.setMessage(db, o.ws, m.id, { body: text || null, editedAt: Date.now() }); await store.touch(db, o.thread!); }
    return view(db, ctx.user, o);
  }),

  remove: protectedProcedure.input(z.object({ messageId: ID })).mutation(async ({ ctx, input }) => {
    const { db, o, m } = await own(ctx.user, input.messageId);
    await store.setMessage(db, o.ws, m.id, { body: null, data: { ...m.data, open: false }, deletedAt: Date.now() });
    await store.touch(db, o.thread!);
    return view(db, ctx.user, o);
  }),

  /** "That's answered": by whoever asked, or by the task's owner. */
  settle: protectedProcedure.input(z.object({ messageId: ID })).mutation(async ({ ctx, input }) => {
    const db = await database();
    const m = (await store.getMessage(db, await store.wsOf(ctx.user), input.messageId)) || gone();
    const o = await must(db, ctx.user, { threadId: m.threadId });
    if (m.userId !== ctx.user.id && Number(o.row?.userId) !== ctx.user.id) bad("Only the person who asked, or the task's owner, can close it.");
    if (m.data.open) { await store.setMessage(db, o.ws, m.id, { data: { ...m.data, open: false } }); await store.touch(db, o.thread!); }
    return view(db, ctx.user, o);
  }),

  /** How often the owner wants to hear about a task: 0 never, 1 every workday, 7, 14. */
  rhythm: protectedProcedure.input(TASK.extend({ everyDays: z.union([z.literal(0), z.literal(1), z.literal(7), z.literal(14)]) })).mutation(async ({ ctx, input }) => {
    const db = await database();
    const o = await must(db, ctx.user, { ownerUserId: input.ownerUserId, taskId: input.taskId });
    if (Number(o.row.userId) !== ctx.user.id) bad("Only the task's owner can set how often it needs an update.");
    const thread = o.thread || (await store.taskThread(db, o.ws, o.row, ctx.user.id));
    const today = dayIn(userTz(await prefsOf(db, ctx.user.id)), new Date());
    await store.touch(db, thread, { everyDays: input.everyDays, dueDay: store.nextDue(today, input.everyDays), askedDay: null });
    return view(db, ctx.user, await must(db, ctx.user, { threadId: thread.id }));
  }),

  mute: protectedProcedure.input(z.object({ threadId: ID, muted: z.boolean() })).mutation(async ({ ctx, input }) => {
    const db = await database();
    if (!(await must(db, ctx.user, { threadId: input.threadId })).member) bad("You aren't getting alerts about this one.");
    await store.setMine(db, ctx.user.id, input.threadId, { muted: input.muted ? 1 : 0 });
    return { muted: input.muted };
  }),

  /** Leave a group. A direct conversation can be muted, not left. */
  leave: protectedProcedure.input(z.object({ threadId: ID })).mutation(async ({ ctx, input }) => {
    const db = await database();
    const o = await must(db, ctx.user, { threadId: input.threadId });
    if (o.thread!.kind !== "group") bad("Only a group can be left.");
    await store.setMine(db, ctx.user.id, input.threadId, { leftAt: Date.now() });
    await store.touch(db, o.thread!);
    return { ok: true };
  }),
});
