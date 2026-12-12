/**
 * Mail: copying it in, and doing things to it (build -326). The router (routers/mail.ts) and, from
 * -327, Claude's tools both go through here, so the rules live in one place:
 *   - nothing is copied until the person starts copying that account;
 *   - filing (folders, archive) is LevelUp's alone and never changes the mailbox;
 *   - reading and flagging are mirrored to the mailbox;
 *   - deleting moves the original to the mailbox's own Trash, then the copy to LevelUp's. Nothing
 *     here deletes an email permanently.
 */
import { getDb, getOAuthToken } from "../db";
import { mailSync } from "../../drizzle/schema";
import { accountCan, familyOf, getValidAccessToken, isAccountSlot, listAccounts, type AccountSlot } from "./connectedAccounts";
import { withNamedLock } from "./dbLock";
import { isShuttingDown, job } from "./lifecycle";
import * as store from "./mailStore";
import type { Addr, Attachment, Draft, DraftMode, MailBody, MailRow } from "./mailStore";
import { gmAttachmentBytes, gmFlags, gmRestore, gmSend, gmTrash, each, pullGmail } from "./mailGoogle";
import { msAttachmentBytes, msAttachments, msFlags, msRestore, msSend, msTrash, pullMicrosoft } from "./mailMicrosoft";
import { makeBody, parseAddrs, previewOf, recipients, showAddr, subjectFor } from "./mailText";
import { MailError, type Sink } from "./mailTypes";
import { sendViaSmtp, smtpAccountOf } from "./smtpSend";

export const FIRST_COPY_DAYS = 90;
const DAY = 86_400_000;

// ── copying ──────────────────────────────────────────────────────────────────
export interface SyncResult { slot: string; state: "off" | "busy" | "more" | "done" | "wait" | "error"; added: number; error?: string }
type Saved = { p?: any; waitUntil?: number };

/** Copy one account for up to budgetMs. Safe to call from several places: only one runs at a time. */
export async function syncMailAccount(userId: number, slot: AccountSlot, budgetMs = 20_000): Promise<SyncResult> {
  const r = await withNamedLock(`lu_mail_${userId}_${slot}`, 0, () => slice(userId, slot, budgetMs));
  return r.acquired === false ? { slot, state: "busy", added: 0 } : r.value;
}

async function slice(userId: number, slot: AccountSlot, budgetMs: number): Promise<SyncResult> {
  const row = await store.syncRow(userId, slot);
  const acct = await getOAuthToken(userId, slot);
  if (!row || !acct) return { slot, state: "off", added: 0 };
  const name = acct.email || "This account";
  const fail = async (error: string): Promise<SyncResult> => { await store.setSync(userId, slot, { error: error.slice(0, 480) }); return { slot, state: "error", added: 0, error }; };
  if (row.email && acct.email && row.email.toLowerCase() !== acct.email.toLowerCase()) {
    // Another mailbox now sits in this place. Its mail is not copied until the person says so.
    await store.forgetAccount(userId, slot);
    return { slot, state: "off", added: 0 };
  }
  if (!accountCan(slot, acct.scope).mail) return fail(`${name} hasn't given LevelUp mail access: Settings → Accounts → Reconnect.`);
  let saved: Saved = {};
  try { saved = JSON.parse(row.state || "{}") || {}; } catch { saved = {}; }
  if (saved.waitUntil && saved.waitUntil > Date.now()) return { slot, state: "wait", added: 0 };
  delete saved.waitUntil;
  const token = await getValidAccessToken(userId, slot);
  if (!token) return fail(`${name} needs you to sign in again: Settings → Accounts → Reconnect.`);

  const p = (saved.p ||= {});
  const until = Date.now() + budgetMs;
  let added = 0;
  const keep = () => store.setSync(userId, slot, { state: JSON.stringify(saved) });
  const sink: Sink = {
    async known(ids) { const m = await store.known(userId, slot, ids); return (id) => m.get(store.extKeyOf(id)); },
    async save(mails) { added += await store.saveMails(userId, slot, mails); },
    remote: (r, c) => store.applyRemote(userId, r.id, c),
    deleted: (r) => store.originalDeleted(userId, r),
    checkpoint: keep,
    outOfTime: () => Date.now() > until || isShuttingDown(),
  };
  try {
    const done = familyOf(slot) === "google" ? await pullGmail(token, p, row.sinceAt, sink) : await pullMicrosoft(token, p, row.sinceAt, sink);
    await store.setSync(userId, slot, { state: JSON.stringify(saved), error: null, lastAt: Date.now(), ...(done ? { done: 1 } : {}) });
    return { slot, state: done ? "done" : "more", added };
  } catch (e) {
    if (e instanceof MailError && (e.status === 429 || e.status === 503)) {
      saved.waitUntil = Date.now() + Math.min(Math.max(e.retryAfter, 20), 900) * 1000;
      await keep();
      return { slot, state: "wait", added };
    }
    await keep();
    if (e instanceof MailError && e.status === 401) return { ...(await fail(`${name} needs you to sign in again: Settings → Accounts → Reconnect.`)), added };
    if (e instanceof MailError && e.status === 403) return { ...(await fail(`${name} doesn't let LevelUp read its mail (${e.message.slice(0, 160)}). Reconnect it, or ask that organization's administrator.`)), added };
    if (!(e instanceof MailError)) console.error(`[mail] ${slot} of member ${userId}:`, String((e as any)?.message || e).slice(0, 200));
    return { ...(await fail(e instanceof MailError ? e.message : "Copying stopped because of a problem in LevelUp. It tries again by itself.")), added };
  }
}

/** Start copying an account: the last 90 days first, then everything from there. */
export async function startMailAccount(userId: number, slot: AccountSlot): Promise<void> {
  const acct = await getOAuthToken(userId, slot);
  if (!acct) throw new MailError("That account isn't connected.", 400);
  if (!accountCan(slot, acct.scope).mail) throw new MailError(`${acct.email || "This account"} hasn't given LevelUp mail access: Settings → Accounts → Reconnect.`, 400);
  await store.startSync(userId, slot, acct.email ?? null, Date.now() - FIRST_COPY_DAYS * DAY);
}

const TICK = 5 * 60_000;
export async function mailTick(budgetMs = 4 * 60_000): Promise<number> {
  const db: any = await getDb();
  if (!db) return 0;
  // tenancy: background — which accounts are being copied (no mail is read here); each copies into its own member's rows
  const rows: Array<{ userId: number; acct: string; lastAt: number | null }> = await db.select({ userId: mailSync.userId, acct: mailSync.acct, lastAt: mailSync.lastAt }).from(mailSync);
  if (!rows.length) return 0;
  const active = await (await import("./workspace")).activeMemberIds();
  const end = Date.now() + budgetMs;
  let ran = 0, todo = rows.filter((r) => isAccountSlot(r.acct) && (!active || active.has(Number(r.userId)))).sort((a, b) => (a.lastAt || 0) - (b.lastAt || 0));
  // the ones with more to copy get another turn while there is time
  while (todo.length && Date.now() < end && !isShuttingDown()) {
    const again: typeof todo = [];
    for (const r of todo) {
      if (Date.now() >= end || isShuttingDown()) break;
      const x = await syncMailAccount(r.userId, r.acct as AccountSlot, Math.min(45_000, end - Date.now())).catch((e) => { console.error("[mail] copy failed:", String(e?.message || e).slice(0, 200)); return null; });
      ran++;
      if (x?.state === "more") again.push(r);
    }
    todo = again;
  }
  return ran;
}
let started = false;
export function startMailJob(): void {
  if (started) return;
  started = true;
  const tick = () => { job("mail-copy", () => mailTick()).catch((e) => console.error("[mail] tick failed:", e)); };
  setTimeout(tick, 90_000);
  setInterval(tick, TICK);
}

// ── doing things to messages ─────────────────────────────────────────────────
export type Act = "read" | "unread" | "flag" | "unflag" | "archive" | "inbox" | "move" | "trash" | "restore";
export interface ActResult { changed: number; failed: number; error?: string }

/** LevelUp's own copy of something sent through an SMTP account has no original to change. */
const hasOriginal = (r: MailRow) => isAccountSlot(r.acct);

export async function actOnMail(userId: number, ids: number[], op: Act, folderId?: number | null): Promise<ActResult> {
  const rows = await store.getMails(userId, Array.from(new Set(ids)).slice(0, 200));
  let changed = 0, failed = 0, error: string | undefined;
  const tokens = new Map<string, string | null>();
  const tokenFor = async (acct: string) => { if (!tokens.has(acct)) tokens.set(acct, await getValidAccessToken(userId, acct as AccountSlot)); return tokens.get(acct)!; };
  for (const r of rows.filter(hasOriginal)) await tokenFor(r.acct);

  if (op === "read" || op === "unread" || op === "flag" || op === "unflag") {
    const p = op === "read" || op === "unread" ? { read: op === "read" } : { flagged: op === "flag" };
    changed = await store.setMails(userId, rows.map((r) => r.id), "read" in p ? { isRead: p.read ? 1 : 0 } : { flagged: p.flagged ? 1 : 0 });
    await each(rows.filter((r) => hasOriginal(r) && !r.goneAt), 4, async (r) => {
      const t = await tokenFor(r.acct);
      try { if (t) await (familyOf(r.acct) === "google" ? gmFlags(t, r.extId, p) : msFlags(t, r.extId, p)); else failed++; }
      catch (e) { if (!(e instanceof MailError && e.status === 404)) failed++; }
    });
    return { changed: rows.length, failed, ...(failed ? { error: "Changed in LevelUp, but the mailbox didn't take the change." } : {}) };
  }

  if (op === "archive" || op === "inbox" || op === "move") {
    if (op === "move" && !(await store.listFolders(userId)).some((f) => f.id === folderId)) throw new MailError("That folder no longer exists.", 400);
    const binned = rows.filter((r) => r.box === "trash");
    if (binned.length) { const b = await actOnMail(userId, binned.map((r) => r.id), "restore"); failed += b.failed; error = b.error; }
    const ok = (await store.getMails(userId, rows.map((r) => r.id))).filter((r) => r.box !== "trash").map((r) => r.id);
    await store.setMails(userId, ok, op === "move" ? { folderId: folderId!, archived: 0 } : { folderId: null, archived: op === "archive" ? 1 : 0 });
    return { changed: ok.length, failed, error };
  }

  let msState: Record<string, any> = {};
  if (op === "restore") for (const r of await store.syncRows(userId)) { try { msState[r.acct] = JSON.parse(r.state || "{}")?.p || {}; } catch { /* none */ } }
  await each(rows.filter((r) => (op === "trash" ? r.box !== "trash" : r.box === "trash")), 4, async (r) => {
    const back = (r.prevBox || "inbox") as store.Box;
    let gone = r.goneAt;
    try {
      // the original first: the copy only moves when the mailbox agreed (or no longer has it)
      if (hasOriginal(r) && !(op === "trash" && gone)) {
        const t = await tokenFor(r.acct);
        if (!t) throw new MailError("That account needs you to sign in again: Settings → Accounts → Reconnect.", 401);
        const g = familyOf(r.acct) === "google";
        try {
          if (op === "trash") await (g ? gmTrash(t, r.extId) : msTrash(t, r.extId));
          else {
            if (g) await gmRestore(t, r.extId, back); else await msRestore(t, r.extId, back, (await store.known(userId, r.acct, [r.extId])).get(store.extKeyOf(r.extId))?.src ?? null, msState[r.acct] || {});
            gone = null;
          }
        } catch (e) { if (!(e instanceof MailError && e.status === 404)) throw e; gone ??= Date.now(); }
      }
      await store.setMails(userId, [r.id], op === "trash" ? { box: "trash", prevBox: r.box, goneAt: gone } : { box: back, prevBox: null, goneAt: gone });
      changed++;
    } catch (e) { failed++; error ||= e instanceof MailError ? e.message : "Something went wrong in LevelUp."; }
  });
  return { changed, failed, error };
}

// ── attachments ──────────────────────────────────────────────────────────────
async function tokenOrThrow(userId: number, acct: string): Promise<string> {
  const t = isAccountSlot(acct) ? await getValidAccessToken(userId, acct) : null;
  if (!t) throw new MailError("That account needs you to sign in again: Settings → Accounts → Reconnect.", 401);
  return t;
}
/** The message's text, with its files listed (Microsoft's are asked for the first time it is opened). */
export async function openBody(userId: number, row: MailRow): Promise<MailBody | null> {
  const body = await store.getBody(userId, row.id);
  if (!body || body.atts) return body;
  if (familyOf(row.acct) === "microsoft" && (row.hasAtt || /\bcid:/i.test(body.html || ""))) {
    try { body.atts = await msAttachments(await tokenOrThrow(userId, row.acct), row.extId); }
    catch { return body; } // asked again next time
  } else body.atts = [];
  await store.setBody(userId, row.id, body);
  return body;
}
export async function attachmentOf(userId: number, id: number, index: number): Promise<{ att: Attachment; bytes: Buffer } | null> {
  const [row] = await store.getMails(userId, [id]);
  const att = row ? (await openBody(userId, row))?.atts?.[index] : undefined;
  if (!row || !att) return null;
  const t = await tokenOrThrow(userId, row.acct);
  return { att, bytes: familyOf(row.acct) === "google" ? await gmAttachmentBytes(t, row.extId, att.i) : await msAttachmentBytes(t, row.extId, att.i) };
}

// ── writing ──────────────────────────────────────────────────────────────────
/** Start a reply or forward as a draft: who it goes to and the subject are filled in. */
export async function replyDraft(userId: number, id: number, mode: Exclude<DraftMode, "new">, o: { html?: string; author?: string; tz?: string } = {}): Promise<Draft> {
  const [row] = await store.getMails(userId, [id]);
  if (!row?.head) throw new MailError("That message isn't here any more.", 400);
  if (!isAccountSlot(row.acct)) throw new MailError("This was sent through an SMTP account, so it can't be answered from here. Write a new message instead.", 400);
  const mine = new Set((await listAccounts(userId)).map((a) => String(a.email || "").toLowerCase()).filter(Boolean));
  const notMe = (l: Addr[]) => l.filter((a) => a.e && !mine.has(a.e.toLowerCase()));
  const once = (l: Addr[]) => l.filter((a, i) => l.findIndex((b) => b.e.toLowerCase() === a.e.toLowerCase()) === i);
  const h = row.head, own = mine.has(h.from.e.toLowerCase());
  let to: Addr[] = [], cc: Addr[] = [];
  if (mode !== "forward") {
    // answering something you sent yourself goes to the people you sent it to
    to = own ? h.to : h.rt?.length ? h.rt : [h.from];
    if (mode === "replyAll") { to = once([...to, ...(own ? [] : notMe(h.to))]); cc = once(notMe(h.cc)).filter((a) => !to.some((b) => b.e.toLowerCase() === a.e.toLowerCase())); }
  }
  const draftId = await store.saveDraft(userId, { acct: row.acct, mode, replyTo: row.id, author: o.author, content: { to: to.filter((a) => a.e).map(showAddr).join(", "), cc: cc.map(showAddr).join(", "), bcc: "", subject: subjectFor(mode, h.subject), html: o.html || "", tz: o.tz } });
  return (await store.getDraft(userId, draftId))!;
}

/** People a reply goes to who were not on the email it answers (shown before it is sent). */
export async function addedPeople(userId: number, d: Draft): Promise<string[]> {
  if (!d.replyTo || !d.content || d.mode === "new" || d.mode === "forward") return [];
  const h = (await store.getMails(userId, [d.replyTo]))[0]?.head;
  if (!h) return [];
  const known = new Set([h.from, ...h.to, ...h.cc, ...(h.rt || [])].map((a) => a.e.toLowerCase()));
  for (const a of await listAccounts(userId)) if (a.email) known.add(a.email.toLowerCase());
  return [d.content.to, d.content.cc, d.content.bcc].flatMap((v) => parseAddrs(v.replace(/[;\n]/g, ","))).map((a) => a.e).filter((e, i, l) => e && !known.has(e.toLowerCase()) && l.indexOf(e) === i);
}

/** Answering LevelUp's records of what went out through an SMTP account: there is no mailbox to read it back from. */
async function sendSmtpDraft(userId: number, d: Draft, to: Addr[], cc: Addr[], bcc: Addr[]): Promise<string> {
  const a = await smtpAccountOf(userId, Number(d.acct.slice(5)));
  if (!a) throw new MailError("That account isn't set up any more. Choose another one to send from.", 400);
  if (!(await store.claimDraft(userId, d.id))) throw new MailError("This draft is already being sent.", 409);
  const list = (l: Addr[]) => l.map(showAddr).join(", "), c = d.content!;
  try { await sendViaSmtp(a, { to: list(to), cc: list(cc), bcc: list(bcc), subject: c.subject, html: c.html }); }
  catch (e: any) {
    const why = `It was not sent: ${String(e?.message || e).slice(0, 200)}`;
    await store.setDraft(userId, d.id, { status: "draft", error: why });
    throw new MailError(why, 400);
  }
  const body = makeBody(c.html, null), key = `sent-${d.id}-${Date.now()}`;
  await store.saveMails(userId, d.acct, [{ extId: key, threadId: key, src: null, box: "sent", at: Date.now(), read: true, flagged: false, hasAtt: false, head: { from: { n: a.displayName || "", e: a.email }, to, cc, subject: c.subject, preview: previewOf(body.text) }, body: { ...body, atts: [] } }]).catch((e) => console.error("[mail] could not keep the sent copy:", String(e?.message || e).slice(0, 200)));
  await store.deleteDraft(userId, d.id).catch(() => store.setDraft(userId, d.id, { status: "sent", error: null }));
  return a.email;
}

/** Send a draft from its account. A draft can only be taken for sending once. */
export async function sendDraft(userId: number, id: number): Promise<{ from: string; slot: AccountSlot | null }> {
  const d = await store.getDraft(userId, id);
  if (!d?.content) throw new MailError("This draft was already sent or removed.", 400);
  // Claude's draft goes out only after the person opened it: their Send saves it first, which makes it theirs.
  if (d.author === "claude") throw new MailError("Claude wrote this draft. Open it and press Send there, so you see what goes out.", 400);
  let to: Addr[], cc: Addr[], bcc: Addr[];
  try { to = recipients(d.content.to); cc = recipients(d.content.cc); bcc = recipients(d.content.bcc); }
  catch (e: any) { throw new MailError(e.message, 400); }
  if (!to.length) throw new MailError("Add at least one person to send it to.", 400);
  if (/^smtp:\d+$/.test(d.acct) && d.mode === "new") return { from: await sendSmtpDraft(userId, d, to, cc, bcc), slot: null };
  if (!isAccountSlot(d.acct)) throw new MailError("Choose the account to send from.", 400);
  const acct = (await listAccounts(userId)).find((a) => a.slot === d.acct);
  if (!acct?.email) throw new MailError("That account isn't connected any more. Choose another one to send from.", 400);
  if (!acct.can.mail) throw new MailError(`${acct.email} hasn't given LevelUp mail access: Settings → Accounts → Reconnect.`, 400);
  let original: { extId: string; at: number; head: any; body: MailBody | null } | undefined;
  if (d.mode !== "new" && d.replyTo) {
    const [row] = await store.getMails(userId, [d.replyTo]);
    if (!row?.head || row.acct !== d.acct) throw new MailError("The message this answers isn't in that account, so it can't be sent as a reply.", 400);
    original = { extId: row.extId, at: row.at, head: row.head, body: await openBody(userId, row) };
  }
  const token = await tokenOrThrow(userId, d.acct);
  if (!(await store.claimDraft(userId, id))) throw new MailError("This draft is already being sent.", 409);
  try {
    const o = { mode: d.mode, from: { n: acct.displayName || "", e: acct.email }, to, cc, bcc, subject: d.content.subject, html: d.content.html || "<div></div>", tz: d.content.tz, original };
    await (familyOf(d.acct) === "google" ? gmSend(token, o) : msSend(token, o));
  } catch (e) {
    const unsure = e instanceof MailError && e.unsure;
    const why = unsure ? "There was no answer, so LevelUp can't tell whether this went out. Look in Sent before you send it again."
      : e instanceof MailError ? e.message : "Something went wrong in LevelUp. It was not sent.";
    if (!(e instanceof MailError)) console.error("[mail] send failed:", String((e as any)?.message || e).slice(0, 200));
    await store.setDraft(userId, id, { status: unsure ? "unsure" : "draft", error: why.slice(0, 290) });
    throw new MailError(why, e instanceof MailError ? e.status : 500);
  }
  await store.deleteDraft(userId, id).catch(() => store.setDraft(userId, id, { status: "sent", error: null }));
  return { from: acct.email, slot: d.acct };
}
