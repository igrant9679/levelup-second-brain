/**
 * The clock of the conversations (build -354), every five minutes:
 *
 *   emailUnread    one email per person about what has waited unread for ten minutes (sooner is a
 *                  conversation going on; an hour is the longest it waits for one to settle). Task
 *                  updates are quoted; a direct or group message is only announced. Each message is
 *                  mailed about once: the mark is set BEFORE the email goes, so a workspace without a
 *                  mail service doesn't send a pile of old news the day it gets one. At most 12 a day.
 *   askForUpdates  the rhythm a task's owner set: on the day an update is due, in the teammate's
 *                  working hours, "would like an update" is written in the thread in the owner's name.
 *                  Unanswered, it is asked again a rhythm later. Never on a weekend or for a done task.
 */
import { and, eq, gt, isNull, lt, ne, or, sql } from "drizzle-orm";
import { chatMembers, chatMessages, chatThreads, users } from "../../drizzle/schema";
import * as store from "./chatStore";
import { _chat, announce, prefsOf, sentence, threadLink } from "./chatEvents";
import { emailTemplate } from "./emailTemplate";
import { sendEmail } from "./sendEmail";
import { appOrigin } from "./appOrigin";
import { shiftDays, userNow, userTz } from "./userTime";
import { job } from "./lifecycle";

export const _chatMail = { send: null as null | ((p: Parameters<typeof sendEmail>[0]) => Promise<boolean>) };
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as any)[c]);
const why = (e: unknown) => String((e as Error)?.message || e).slice(0, 200);
const WAIT = 10 * 60_000, LONGEST = 60 * 60_000;

export interface Unread { threadId: number; kind: store.ThreadKind; title: string; lines: Array<{ name: string; text: string }>; more: number }
export function unreadEmail(items: Unread[], total: number): { subject: string; html: string } {
  const one = items.length === 1 ? items[0] : null, first = one?.lines[0]?.name || "A teammate";
  const subject = (one ? (one.kind === "task" ? `${first} on “${one.title}”` : `${first} sent you a message`) : `${total} new messages in LevelUp`).slice(0, 180);
  const body = items.map((i) => {
    const n = i.lines.length + i.more;
    const head = i.kind === "task" ? i.title : i.kind === "group" ? i.title || "Group" : i.lines[0]?.name || "A teammate";
    const what = i.kind === "task"
      ? i.lines.map((l) => `<p style="margin:4px 0"><b>${esc(l.name)}</b> ${esc(l.text)}</p>`).join("") + (i.more ? `<p style="margin:4px 0;color:#5b6275">and ${i.more} more</p>` : "")
      : `<p style="margin:4px 0">${n} new message${n === 1 ? "" : "s"}. Open LevelUp to read ${n === 1 ? "it" : "them"}.</p>`;
    return `<div style="margin:0 0 16px"><a href="${esc(threadLink(i.threadId))}" style="font-weight:700;color:#4f46e5;text-decoration:none">${esc(head)}</a>${what}</div>`;
  }).join("") + `<p style="font-size:12px;color:#5b6275">You get this because teammates wrote to you in LevelUp and you hadn’t read it yet. Turn these emails off in LevelUp under Settings → Notifications.</p>`;
  return { subject, html: emailTemplate({ subject, body, cta: one ? { label: "Open it in LevelUp", url: threadLink(one.threadId) } : { label: "Open Messages", url: `${appOrigin()}/?thread=all` } }) };
}

export async function emailUnread(now = Date.now()): Promise<number> {
  if (!_chat.enabled) return 0;
  const db: any = await (await import("../db")).getDb();
  if (!db) return 0;
  const ws = await import("./workspace");
  const { rlHit } = await import("./rateLimit");
  // tenancy: a background pass over everybody; each row is that member's own, joined inside their own workspace
  const rows: any[] = await db.select({ memberId: chatMembers.id, userId: chatMembers.userId, threadId: chatMembers.threadId, ws: chatMembers.workspaceId, after: sql`max(greatest(${chatMembers.lastReadId}, ${chatMembers.emailedId}))`, max: sql`max(${chatMessages.id})`, n: sql`count(*)`, newest: sql`max(${chatMessages.createdAt})`, oldest: sql`min(${chatMessages.createdAt})` })
    .from(chatMembers).innerJoin(chatMessages, and(eq(chatMessages.threadId, chatMembers.threadId), eq(chatMessages.workspaceId, chatMembers.workspaceId)))
    .where(and(isNull(chatMembers.leftAt), eq(chatMembers.muted, 0), ne(chatMessages.userId, chatMembers.userId), isNull(chatMessages.deletedAt), gt(chatMessages.id, chatMembers.lastReadId), gt(chatMessages.id, chatMembers.emailedId)))
    .groupBy(chatMembers.id, chatMembers.userId, chatMembers.threadId, chatMembers.workspaceId).limit(2000);
  const byUser = new Map<number, any[]>();
  for (const r of rows) byUser.set(r.userId, [...(byUser.get(r.userId) || []), r]);
  let sent = 0;
  for (const [uid, list] of Array.from(byUser)) {
    try {
      const newest = Math.max(...list.map((r) => Number(r.newest))), oldest = Math.min(...list.map((r) => Number(r.oldest)));
      if (now - newest < WAIT && now - oldest < LONGEST) continue;
      if (!(await ws.isActiveMember(uid))) continue;
      const [u] = await db.select().from(users).where(eq(users.id, uid)).limit(1);
      if (!u) continue;
      const to = (await prefsOf(db, uid))?.notifications?.messageEmails === false ? null : await (await import("./recipient")).allowedRecipient(u);
      if (to && !(await rlHit(`chat-mail:${uid}`, 12, 24 * 3_600_000))) continue; // later, together with the rest
      for (const r of list) await db.update(chatMembers).set({ emailedId: Number(r.max) }).where(and(eq(chatMembers.id, r.memberId), eq(chatMembers.userId, uid)));
      if (!to) continue;
      const items: Unread[] = [];
      let total = 0;
      for (const r of list.sort((a, b) => Number(b.newest) - Number(a.newest))) {
        const o = await store.openFor(db, u, { threadId: r.threadId });
        if (!o?.thread) continue; // no longer on that task
        total += Number(r.n);
        if (items.length >= 8) continue;
        const msgs = (await store.messagesOf(db, o.thread)).messages.filter((m) => m.id > Number(r.after) && m.id <= Number(r.max) && m.userId !== uid && !m.deletedAt).slice(-4);
        const names = await store.namesOf(db, r.ws, msgs.map((m) => m.userId));
        items.push({ threadId: r.threadId, kind: o.thread.kind as store.ThreadKind, title: o.row ? store.taskTitle(o.row) : String(o.thread.title || ""), lines: msgs.map((m) => ({ name: names[m.userId], text: sentence(m, uid) })), more: Math.max(0, Number(r.n) - msgs.length) });
      }
      if (!items.length) continue;
      const { subject, html } = unreadEmail(items, total);
      if (await (_chatMail.send || sendEmail)({ to, subject, html, senderUserId: null, workspaceId: await store.wsOf(u) || null, recipientUserId: uid, kind: "content" })) sent++;
    } catch (e) { console.error("[messages] unread email failed:", why(e)); }
  }
  return sent;
}

export async function askForUpdates(now = new Date()): Promise<number> {
  if (!_chat.enabled) return 0;
  const db: any = await (await import("../db")).getDb();
  if (!db) return 0;
  const { isActiveMember } = await import("./workspace");
  // tenancy: a background pass over every task with a rhythm; all that follows stays in that thread's own workspace
  const threads: store.Thread[] = await db.select().from(chatThreads).where(and(eq(chatThreads.kind, "task"), gt(chatThreads.everyDays, 0))).limit(5000);
  let asked = 0;
  for (const t of threads) {
    try {
      const owner = Number(t.taskOwnerId);
      if (!t.dueDay || !(await isActiveMember(owner))) continue;
      const row = await store.taskRow(db, owner, String(t.taskId));
      if (!row || store.taskDone(row)) continue;
      const [me] = await db.select().from(users).where(eq(users.id, owner)).limit(1);
      const who = me ? await store.reachable(me, store.assigneesOf(row)) : [];
      if (!who.length) continue;
      const n = userNow(userTz(await prefsOf(db, who[0])), now);
      if (n.dow === 0 || n.dow === 6 || n.minutes < 9 * 60 || n.minutes >= 17 * 60) continue;
      if (t.dueDay > n.ymd || (t.askedDay && shiftDays(t.askedDay, t.everyDays) > n.ymd)) continue;
      // the day is claimed first, so two servers (or a restart) ask once
      const r: any = await db.update(chatThreads).set({ askedDay: n.ymd }).where(and(eq(chatThreads.id, t.id), eq(chatThreads.workspaceId, t.workspaceId), or(isNull(chatThreads.askedDay), lt(chatThreads.askedDay, n.ymd))));
      if (!Number(r?.[0]?.affectedRows ?? r?.affectedRows ?? 0)) continue;
      for (const a of await store.openAsks(db, t)) if (a.kind === "ask") await store.setMessage(db, t.workspaceId, a.id, { data: { ...a.data, open: false } });
      const { message, hear } = await store.addMessage(db, t, row, me, { kind: "ask", data: { auto: true, open: true } });
      await announce(db, t, store.taskTitle(row), String(me.name || "A teammate"), message, hear);
      asked++;
    } catch (e) { console.error("[messages] asking for an update failed:", why(e)); }
  }
  return asked;
}

export function startChatJob(): void {
  const tick = () => { void job("messages", async () => { await askForUpdates(); await emailUnread(); }).catch((e) => console.error("[messages] job failed:", e)); };
  setTimeout(tick, 100_000);
  setInterval(tick, 5 * 60_000);
}
