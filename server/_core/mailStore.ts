/**
 * Copied mail in the database (build -326). Every function takes the member's id and touches only
 * that member's rows. What an email says is encrypted by the schema's sealedJson columns.
 *
 * Two things are kept apart on every message:
 *   box                where the ORIGINAL is: inbox | sent | archive (any other folder) | trash
 *   folderId/archived  how the person filed LevelUp's copy. This never changes the mailbox, and a
 *                      filed copy stays where it was put even when the original is deleted elsewhere.
 */
import crypto from "crypto";
import { and, desc, eq, inArray, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { getDb } from "../db";
import { mailBodies, mailDrafts, mailFolders, mailMessages, mailSync } from "../../drizzle/schema";

export type Addr = { n: string; e: string };
export type Box = "inbox" | "sent" | "archive" | "trash";
export interface MailHead { from: Addr; to: Addr[]; cc: Addr[]; rt?: Addr[]; subject: string; preview: string; mid?: string; refs?: string }
export interface Attachment { i: string; name: string; type: string; size: number; cid?: string; inline?: boolean }
/** atts missing = not listed yet (Microsoft lists them separately, when the message is opened). */
export interface MailBody { html: string | null; text: string; atts?: Attachment[]; cut?: boolean }
export interface PulledMail { extId: string; threadId: string; src: string | null; box: Box; at: number; read: boolean; flagged: boolean; hasAtt: boolean; head: MailHead; body: MailBody }
export type View = "inbox" | "sent" | "archive" | "trash" | "flagged" | "folder";

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 40);
/** Provider ids are long and case-sensitive; MySQL compares text without case, so a hash is the key. */
export const extKeyOf = (extId: string) => sha(extId);
export const threadKeyOf = (acct: string, threadId: string) => sha(`${acct}|${threadId}`);
export const srcKeyOf = (folderId: string) => sha(folderId);

async function need(): Promise<any> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}
const chunk = <T,>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const affected = (r: any) => Number(r?.[0]?.affectedRows ?? r?.affectedRows ?? 0);

// ── copying in ───────────────────────────────────────────────────────────────
export type KnownRow = { id: number; extKey: string; box: Box; src: string | null; folderId: number | null; archived: number; goneAt: number | null; has: boolean };
/** The stored rows for these provider ids, by extKey. `has` = the text is here (false after a restore). */
export async function known(userId: number, acct: string, extIds: string[]): Promise<Map<string, KnownRow>> {
  const db = await need();
  const out = new Map<string, KnownRow>();
  for (const part of chunk(Array.from(new Set(extIds.map(extKeyOf))), 300)) {
    const rows = await db.select({ id: mailMessages.id, extKey: mailMessages.extKey, box: mailMessages.box, src: mailMessages.src, folderId: mailMessages.folderId, archived: mailMessages.archived, goneAt: mailMessages.goneAt, has: sql<number>`${mailMessages.head} IS NOT NULL` })
      .from(mailMessages).where(and(eq(mailMessages.userId, userId), eq(mailMessages.acct, acct), inArray(mailMessages.extKey, part)));
    for (const r of rows) out.set(r.extKey, { ...r, has: !!Number(r.has) });
  }
  return out;
}

/** Store messages. A message already here keeps how it was filed. Returns how many were new. */
export async function saveMails(userId: number, acct: string, mails: PulledMail[]): Promise<number> {
  if (!mails.length) return 0;
  const db = await need();
  const before = await known(userId, acct, mails.map((m) => m.extId));
  for (const m of mails) {
    const extKey = extKeyOf(m.extId);
    const set = {
      extId: m.extId, threadKey: threadKeyOf(acct, m.threadId || m.extId), src: m.src, box: m.box, at: m.at, isRead: m.read ? 1 : 0,
      flagged: m.flagged ? 1 : 0, hasAtt: m.hasAtt ? 1 : 0, goneAt: null, head: m.head,
    };
    const r: any = await db.insert(mailMessages).values({ userId, acct, extKey, ...set })
      .onDuplicateKeyUpdate({ set: { ...set, id: sql`LAST_INSERT_ID(${mailMessages.id})` } });
    const id = before.get(extKey)?.id ?? Number(r?.[0]?.insertId ?? r?.insertId);
    if (id) await db.insert(mailBodies).values({ messageId: id, userId, body: m.body }).onDuplicateKeyUpdate({ set: { body: m.body } });
  }
  return mails.filter((m) => !before.has(extKeyOf(m.extId))).length;
}

/** A change made in the mailbox: read, flagged, or moved to another folder there. */
export async function applyRemote(userId: number, id: number, p: { read?: boolean; flagged?: boolean; box?: Box; src?: string | null }): Promise<void> {
  const set: Record<string, unknown> = {};
  if (p.read !== undefined) set.isRead = p.read ? 1 : 0;
  if (p.flagged !== undefined) set.flagged = p.flagged ? 1 : 0;
  if (p.box !== undefined) { set.box = p.box; set.goneAt = null; }
  if (p.src !== undefined) set.src = p.src;
  if (!Object.keys(set).length) return;
  await (await need()).update(mailMessages).set(set).where(and(eq(mailMessages.userId, userId), eq(mailMessages.id, id)));
}

/**
 * The original was deleted in the mailbox. A copy the person filed (in a folder, or archived) stays
 * where it is; anything else goes to LevelUp's Trash, as it did there.
 */
export async function originalDeleted(userId: number, row: KnownRow): Promise<void> {
  if (row.box === "trash" && row.goneAt) return;
  const filed = row.folderId != null || !!row.archived;
  await (await need()).update(mailMessages)
    .set({ goneAt: row.goneAt ?? Date.now(), ...(filed || row.box === "trash" ? {} : { prevBox: row.box, box: "trash" }) })
    .where(and(eq(mailMessages.userId, userId), eq(mailMessages.id, row.id)));
}

// ── one account's copying position ───────────────────────────────────────────
export type SyncRow = { id: number; userId: number; acct: string; email: string | null; sinceAt: number; state: string | null; done: number; lastAt: number | null; error: string | null };
export async function syncRows(userId: number): Promise<SyncRow[]> {
  return (await need()).select().from(mailSync).where(eq(mailSync.userId, userId));
}
export async function syncRow(userId: number, acct: string): Promise<SyncRow | null> {
  return (await (await need()).select().from(mailSync).where(and(eq(mailSync.userId, userId), eq(mailSync.acct, acct))).limit(1))[0] ?? null;
}
export async function startSync(userId: number, acct: string, email: string | null, sinceAt: number): Promise<void> {
  await (await need()).insert(mailSync).values({ userId, acct, email, sinceAt }).onDuplicateKeyUpdate({ set: { email, error: null } });
}
export async function setSync(userId: number, acct: string, set: Partial<{ state: string | null; done: number; lastAt: number; error: string | null; email: string | null }>): Promise<void> {
  await (await need()).update(mailSync).set(set).where(and(eq(mailSync.userId, userId), eq(mailSync.acct, acct)));
}
/** Remove LevelUp's copies of one account. The mailbox itself is not touched. */
export async function forgetAccount(userId: number, acct: string): Promise<number> {
  const db = await need();
  let n = 0;
  await db.delete(mailSync).where(and(eq(mailSync.userId, userId), eq(mailSync.acct, acct)));
  for (;;) {
    const ids = (await db.select({ id: mailMessages.id }).from(mailMessages).where(and(eq(mailMessages.userId, userId), eq(mailMessages.acct, acct))).limit(500)).map((r: any) => r.id);
    if (!ids.length) break;
    await db.delete(mailBodies).where(and(eq(mailBodies.userId, userId), inArray(mailBodies.messageId, ids)));
    n += affected(await db.delete(mailMessages).where(and(eq(mailMessages.userId, userId), inArray(mailMessages.id, ids))));
  }
  return n;
}

// ── reading ──────────────────────────────────────────────────────────────────
const cols = {
  id: mailMessages.id, acct: mailMessages.acct, extId: mailMessages.extId, threadKey: mailMessages.threadKey, box: mailMessages.box, prevBox: mailMessages.prevBox, folderId: mailMessages.folderId,
  archived: mailMessages.archived, at: mailMessages.at, isRead: mailMessages.isRead, flagged: mailMessages.flagged, hasAtt: mailMessages.hasAtt, goneAt: mailMessages.goneAt, head: mailMessages.head,
};
export type MailRow = { id: number; acct: string; extId: string; threadKey: string; box: Box; prevBox: Box | null; folderId: number | null; archived: number; at: number; isRead: number; flagged: number; hasAtt: number; goneAt: number | null; head: MailHead | null };

/** What each list shows: filing in LevelUp wins over where the original is. */
export function viewWhere(view: View, folderId?: number | null): SQL | undefined {
  const free = and(isNull(mailMessages.folderId), eq(mailMessages.archived, 0));
  if (view === "inbox") return and(eq(mailMessages.box, "inbox"), free);
  if (view === "sent") return and(eq(mailMessages.box, "sent"), isNull(mailMessages.folderId));
  if (view === "trash") return eq(mailMessages.box, "trash");
  if (view === "flagged") return and(eq(mailMessages.flagged, 1), ne(mailMessages.box, "trash"));
  if (view === "folder") return and(eq(mailMessages.folderId, Number(folderId) || 0), ne(mailMessages.box, "trash"));
  return and(isNull(mailMessages.folderId), or(eq(mailMessages.box, "archive"), and(eq(mailMessages.box, "inbox"), eq(mailMessages.archived, 1))));
}

export interface ListInput { view?: View; folderId?: number | null; acct?: string; unread?: boolean; q?: string; cursor?: string; limit?: number }
/** How many messages one search call reads before it hands back a cursor. */
export const SEARCH_SCAN = 4000;
export const matches = (h: MailHead | null, words: string[]): boolean => {
  if (!h) return false;
  const s = [h.subject, h.preview, ...[h.from, ...h.to, ...h.cc].map((a) => `${a?.n} ${a?.e}`)].join(" ").toLowerCase();
  return words.every((w) => s.includes(w));
};
/** Newest first. A search reads senders, recipients, subjects and the opening lines (they are encrypted, so it is done here, not in SQL). */
export async function listMails(userId: number, input: ListInput): Promise<{ rows: MailRow[]; cursor: string | null }> {
  const db = await need();
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 100);
  const words = (input.q || "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  let cur = /^(\d+):(\d+)$/.exec(input.cursor || "");
  let at = cur ? Number(cur[1]) : null, id = cur ? Number(cur[2]) : 0, scanned = 0;
  const out: MailRow[] = [];
  for (;;) {
    const size = words.length ? 400 : limit + 1;
    const rows: MailRow[] = await db.select(cols).from(mailMessages).where(and(
      eq(mailMessages.userId, userId),
      // a search with no list chosen looks everywhere except Trash
      input.view ? viewWhere(input.view, input.folderId) : ne(mailMessages.box, "trash"),
      input.acct ? eq(mailMessages.acct, input.acct) : undefined,
      input.unread ? eq(mailMessages.isRead, 0) : undefined,
      at != null ? or(lt(mailMessages.at, at), and(eq(mailMessages.at, at), lt(mailMessages.id, id))) : undefined,
    )).orderBy(desc(mailMessages.at), desc(mailMessages.id)).limit(size);
    for (let i = 0; i < rows.length; i++) {
      if (words.length && !matches(rows[i].head, words)) continue;
      if (out.length === limit) return { rows: out, cursor: `${out[limit - 1].at}:${out[limit - 1].id}` };
      out.push(rows[i]);
    }
    if (rows.length < size) return { rows: out, cursor: null };
    const last = rows[rows.length - 1];
    at = last.at; id = last.id; scanned += rows.length;
    if (words.length && scanned >= SEARCH_SCAN) return { rows: out, cursor: `${at}:${id}` };
  }
}
export async function getMails(userId: number, ids: number[]): Promise<MailRow[]> {
  if (!ids.length) return [];
  return (await need()).select(cols).from(mailMessages).where(and(eq(mailMessages.userId, userId), inArray(mailMessages.id, ids)));
}
export async function getBody(userId: number, id: number): Promise<MailBody | null> {
  return (await (await need()).select({ body: mailBodies.body }).from(mailBodies).where(and(eq(mailBodies.userId, userId), eq(mailBodies.messageId, id))).limit(1))[0]?.body ?? null;
}
export async function setBody(userId: number, id: number, body: MailBody): Promise<void> {
  await (await need()).update(mailBodies).set({ body }).where(and(eq(mailBodies.userId, userId), eq(mailBodies.messageId, id)));
}
/** The conversation a message belongs to, newest first. */
export async function threadOf(userId: number, threadKey: string): Promise<MailRow[]> {
  return (await need()).select(cols).from(mailMessages).where(and(eq(mailMessages.userId, userId), eq(mailMessages.threadKey, threadKey))).orderBy(desc(mailMessages.at)).limit(50);
}

export interface Counts { total: Record<string, number>; unread: Record<string, number>; folders: Record<number, { total: number; unread: number }>; accts: Record<string, number> }
export async function counts(userId: number): Promise<Counts> {
  const rows: any[] = await (await need()).select({ acct: mailMessages.acct, box: mailMessages.box, folderId: mailMessages.folderId, archived: mailMessages.archived, n: sql<number>`count(*)`, u: sql<number>`sum(${mailMessages.isRead} = 0)` })
    .from(mailMessages).where(eq(mailMessages.userId, userId)).groupBy(mailMessages.acct, mailMessages.box, mailMessages.folderId, mailMessages.archived);
  const out: Counts = { total: {}, unread: {}, folders: {}, accts: {} };
  for (const r of rows) {
    const n = Number(r.n) || 0, u = Number(r.u) || 0;
    out.accts[r.acct] = (out.accts[r.acct] || 0) + n;
    if (r.box !== "trash" && r.folderId != null) { const f = (out.folders[r.folderId] ||= { total: 0, unread: 0 }); f.total += n; f.unread += u; continue; }
    const v = r.box === "inbox" && r.archived ? "archive" : r.box;
    out.total[v] = (out.total[v] || 0) + n; out.unread[v] = (out.unread[v] || 0) + u;
  }
  return out;
}

// ── filing ───────────────────────────────────────────────────────────────────
export async function setMails(userId: number, ids: number[], set: Partial<{ isRead: number; flagged: number; archived: number; folderId: number | null; box: Box; prevBox: Box | null; goneAt: number | null }>): Promise<number> {
  if (!ids.length) return 0;
  return affected(await (await need()).update(mailMessages).set(set).where(and(eq(mailMessages.userId, userId), inArray(mailMessages.id, ids))));
}
export type Folder = { id: number; name: string };
export async function listFolders(userId: number): Promise<Folder[]> {
  const rows: Folder[] = await (await need()).select({ id: mailFolders.id, name: mailFolders.name }).from(mailFolders).where(eq(mailFolders.userId, userId));
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}
export const MAX_FOLDERS = 200;
const cleanName = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 80);
/** A folder with that name already there (any case) is returned instead of making a second one. */
export async function addFolder(userId: number, name: string): Promise<Folder> {
  const n = cleanName(name);
  if (!n) throw new Error("Give the folder a name.");
  const have = await listFolders(userId);
  const same = have.find((f) => f.name.toLowerCase() === n.toLowerCase());
  if (same) return same;
  if (have.length >= MAX_FOLDERS) throw new Error(`You can have up to ${MAX_FOLDERS} mail folders.`);
  const r: any = await (await need()).insert(mailFolders).values({ userId, name: n });
  return { id: Number(r?.[0]?.insertId ?? r?.insertId), name: n };
}
export async function renameFolder(userId: number, id: number, name: string): Promise<void> {
  const n = cleanName(name);
  if (!n) throw new Error("Give the folder a name.");
  if ((await listFolders(userId)).some((f) => f.id !== id && f.name.toLowerCase() === n.toLowerCase())) throw new Error(`You already have a folder called ${n}.`);
  await (await need()).update(mailFolders).set({ name: n }).where(and(eq(mailFolders.userId, userId), eq(mailFolders.id, id)));
}
/** The folder goes; its messages move to Archive, never to Trash. */
export async function removeFolder(userId: number, id: number): Promise<number> {
  const db = await need();
  const moved = affected(await db.update(mailMessages).set({ folderId: null, archived: 1 }).where(and(eq(mailMessages.userId, userId), eq(mailMessages.folderId, id))));
  await db.delete(mailFolders).where(and(eq(mailFolders.userId, userId), eq(mailFolders.id, id)));
  return moved;
}

// ── drafts ───────────────────────────────────────────────────────────────────
export type DraftMode = "new" | "reply" | "replyAll" | "forward";
export interface DraftContent { to: string; cc: string; bcc: string; subject: string; html: string; tz?: string }
export interface Draft { id: number; acct: string; mode: DraftMode; replyTo: number | null; author: string; status: string; error: string | null; content: DraftContent | null; updatedAt: number }
export async function listDrafts(userId: number): Promise<Draft[]> {
  return (await need()).select().from(mailDrafts).where(eq(mailDrafts.userId, userId)).orderBy(desc(mailDrafts.updatedAt)).limit(200);
}
export async function getDraft(userId: number, id: number): Promise<Draft | null> {
  return (await (await need()).select().from(mailDrafts).where(and(eq(mailDrafts.userId, userId), eq(mailDrafts.id, id))).limit(1))[0] ?? null;
}
/**
 * author: me | claude (nobody has been over it yet) | claude+me (Claude started it, the person saved it since).
 * `onlyAuthor` = change it only while it is still that author's, so Claude never writes over the person's words.
 */
export async function saveDraft(userId: number, d: { id?: number; acct: string; mode?: DraftMode; replyTo?: number | null; author?: string; onlyAuthor?: string; content: DraftContent }): Promise<number> {
  const db = await need();
  if (d.id) {
    // a draft being sent must not change underneath the send
    const n = affected(await db.update(mailDrafts).set({ acct: d.acct, content: d.content, status: "draft", error: null, updatedAt: Date.now(), ...(d.author ? { author: d.author } : {}) }).where(and(eq(mailDrafts.userId, userId), eq(mailDrafts.id, d.id), ne(mailDrafts.status, "sending"), d.onlyAuthor ? eq(mailDrafts.author, d.onlyAuthor) : undefined)));
    if (!n) throw new Error("This draft was already sent or removed.");
    return d.id;
  }
  const r: any = await db.insert(mailDrafts).values({ userId, acct: d.acct, mode: d.mode || "new", replyTo: d.replyTo ?? null, author: d.author || "me", content: d.content, updatedAt: Date.now() });
  return Number(r?.[0]?.insertId ?? r?.insertId);
}
/** Take a draft for sending: only one caller can win, so a double click never sends twice. */
export async function claimDraft(userId: number, id: number): Promise<boolean> {
  return affected(await (await need()).update(mailDrafts).set({ status: "sending", error: null, updatedAt: Date.now() }).where(and(eq(mailDrafts.userId, userId), eq(mailDrafts.id, id), inArray(mailDrafts.status, ["draft", "unsure"])))) === 1;
}
export async function setDraft(userId: number, id: number, set: { status: string; error: string | null }): Promise<void> {
  await (await need()).update(mailDrafts).set({ ...set, updatedAt: Date.now() }).where(and(eq(mailDrafts.userId, userId), eq(mailDrafts.id, id)));
}
export async function deleteDraft(userId: number, id: number, onlyAuthor?: string): Promise<number> {
  return affected(await (await need()).delete(mailDrafts).where(and(eq(mailDrafts.userId, userId), eq(mailDrafts.id, id), ...(onlyAuthor ? [eq(mailDrafts.author, onlyAuthor), ne(mailDrafts.status, "sending")] : []))));
}
/** A send cut off by a restart: nobody knows whether it went out, so it says so. */
export async function settleStuckDrafts(userId: number): Promise<void> {
  await (await need()).update(mailDrafts).set({ status: "unsure", error: "LevelUp was interrupted while sending this. Look in Sent before you send it again." })
    .where(and(eq(mailDrafts.userId, userId), eq(mailDrafts.status, "sending"), lt(mailDrafts.updatedAt, Date.now() - 5 * 60_000)));
}
