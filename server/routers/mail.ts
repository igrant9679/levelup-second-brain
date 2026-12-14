/**
 * Mail (build -326): the member's own copied mail. Every procedure works on ctx.user.id's rows
 * only; nobody else in the workspace, its owner included, can read them.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../_core/trpc";
import { ACCOUNT_SLOTS, listAccounts } from "../_core/connectedAccounts";
import { getAllSmtpImapAccounts } from "../db";
import * as store from "../_core/mailStore";
import { recipients } from "../_core/mailText";
import { actOnMail, addedPeople, FIRST_COPY_DAYS, openBody, replyDraft, sendDraft, startMailAccount, syncMailAccount } from "../_core/mailSync";
import { MailError } from "../_core/mailTypes";

const slot = z.enum(ACCOUNT_SLOTS);
const id = z.number().int().positive();
/** A provider's or our own plain-language refusal reaches the person as it is. */
async function say<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); }
  catch (e) { if (e instanceof MailError) throw new TRPCError({ code: e.status === 409 ? "CONFLICT" : "BAD_REQUEST", message: e.message }); throw e; }
}
const bad = (e: any): never => { throw new TRPCError({ code: "BAD_REQUEST", message: String(e?.message || e) }); };

const rowOut = (r: store.MailRow) => ({
  id: r.id, acct: r.acct, at: r.at, read: !!r.isRead, flagged: !!r.flagged, hasAtt: !!r.hasAtt, box: r.box, folderId: r.folderId, archived: !!r.archived, gone: !!r.goneAt, thread: r.threadKey,
  from: r.head?.from ?? null, to: r.head?.to ?? [], cc: r.head?.cc ?? [], subject: r.head?.subject ?? "", preview: r.head?.preview ?? "", missing: !r.head,
});
const draftOut = (d: store.Draft) => ({ id: d.id, acct: d.acct, mode: d.mode, replyTo: d.replyTo, author: d.author, status: d.status, error: d.error, updatedAt: d.updatedAt, ...(d.content || { to: "", cc: "", bcc: "", subject: "", html: "" }) });
const content = { to: z.string().max(20_000), cc: z.string().max(20_000).default(""), bcc: z.string().max(20_000).default(""), subject: z.string().max(998), html: z.string().max(5_000_000), tz: z.string().max(64).optional() };

/** The look at the mailbox a moment after sending, still to come. */
const later = new Set<ReturnType<typeof setTimeout>>();
/** Tests: drop those, so one test's send can't reach the mailbox during the next. */
export function cancelLaterSyncs(): void { later.forEach((t) => clearTimeout(t)); later.clear(); }

export const mailRouter = router({
  /** Accounts and how far their copying is, folders, and counts. */
  overview: protectedProcedure.query(async ({ ctx }) => {
    const u = ctx.user.id;
    await store.settleStuckDrafts(u);
    const [accounts, sync, folders, n, drafts, smtp] = await Promise.all([listAccounts(u), store.syncRows(u), store.listFolders(u), store.counts(u), store.listDrafts(u), getAllSmtpImapAccounts(u)]);
    return {
      accounts: accounts.map((a) => {
        const s = sync.find((x) => x.acct === a.slot);
        return { slot: a.slot, family: a.family, email: a.email, canMail: a.can.mail, copying: !!s, first: !!s && !s.done, lastAt: s?.lastAt ?? null, error: s?.error ?? null, copied: n.accts[a.slot] || 0 };
      }),
      folders: folders.map((f) => ({ ...f, total: n.folders[f.id]?.total || 0, unread: n.folders[f.id]?.unread || 0 })),
      senders: [...accounts.filter((a) => a.can.mail && a.email).map((a) => ({ acct: a.slot as string, email: a.email! })), ...smtp.map((a) => ({ acct: `smtp:${a.id}`, email: a.email }))],
      total: n.total, unread: n.unread, drafts: drafts.length, fromClaude: drafts.filter((d) => d.author === "claude").length, days: FIRST_COPY_DAYS,
    };
  }),
  start: protectedProcedure.input(z.object({ slot })).mutation(({ ctx, input }) => say(async () => { await startMailAccount(ctx.user.id, input.slot); return { ok: true }; })),
  /** Remove LevelUp's copies of an account and stop copying it. The mailbox is not touched. */
  stop: protectedProcedure.input(z.object({ slot })).mutation(async ({ ctx, input }) => ({ removed: await store.forgetAccount(ctx.user.id, input.slot) })),
  /** One short slice of copying; the page calls it again while there is more. */
  sync: protectedProcedure.input(z.object({ slot: slot.optional() })).mutation(async ({ ctx, input }) => {
    const rows = (await store.syncRows(ctx.user.id)).filter((r) => !input.slot || r.acct === input.slot);
    return { results: await Promise.all(rows.map((r) => syncMailAccount(ctx.user.id, r.acct as (typeof ACCOUNT_SLOTS)[number], 12_000))) };
  }),

  list: protectedProcedure.input(z.object({
    view: z.enum(["inbox", "sent", "archive", "trash", "flagged", "folder"]).optional(), folderId: id.nullish(), acct: z.string().max(16).optional(),
    unread: z.boolean().optional(), q: z.string().max(200).optional(), cursor: z.string().max(40).optional(), limit: z.number().int().min(1).max(100).optional(),
  })).query(async ({ ctx, input }) => { const r = await store.listMails(ctx.user.id, input); return { rows: r.rows.map(rowOut), cursor: r.cursor }; }),

  get: protectedProcedure.input(z.object({ id })).query(async ({ ctx, input }) => {
    const [row] = await store.getMails(ctx.user.id, [input.id]);
    if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "That message isn't here any more." });
    const [body, thread] = await Promise.all([openBody(ctx.user.id, row), store.threadOf(ctx.user.id, row.threadKey)]);
    return {
      ...rowOut(row), html: body?.html ?? null, text: body?.text ?? "", cut: !!body?.cut, missing: !row.head || !body, filesUnknown: !!body && !body.atts,
      atts: (body?.atts || []).map((a, i) => ({ i, name: a.name, type: a.type, size: a.size, cid: a.cid || null, inline: !!a.inline })),
      others: thread.filter((r) => r.id !== row.id).map(rowOut),
    };
  }),

  act: protectedProcedure.input(z.object({ ids: z.array(id).min(1).max(100), op: z.enum(["read", "unread", "flag", "unflag", "archive", "inbox", "move", "trash", "restore"]), folderId: id.nullish() }))
    .mutation(({ ctx, input }) => say(() => actOnMail(ctx.user.id, input.ids, input.op, input.folderId))),

  folderAdd: protectedProcedure.input(z.object({ name: z.string().max(200) })).mutation(({ ctx, input }) => store.addFolder(ctx.user.id, input.name).catch(bad)),
  folderRename: protectedProcedure.input(z.object({ id, name: z.string().max(200) })).mutation(async ({ ctx, input }) => { await store.renameFolder(ctx.user.id, input.id, input.name).catch(bad); return { ok: true }; }),
  /** Its messages move to Archive. */
  folderRemove: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => ({ moved: await store.removeFolder(ctx.user.id, input.id) })),

  drafts: protectedProcedure.query(async ({ ctx }) => (await store.listDrafts(ctx.user.id)).map(draftOut)),
  draft: protectedProcedure.input(z.object({ id })).query(async ({ ctx, input }) => {
    const d = await store.getDraft(ctx.user.id, input.id);
    if (!d) throw new TRPCError({ code: "NOT_FOUND", message: "This draft was already sent or removed." });
    return { ...draftOut(d), added: await addedPeople(ctx.user.id, d) };
  }),
  reply: protectedProcedure.input(z.object({ id, mode: z.enum(["reply", "replyAll", "forward"]), tz: z.string().max(64).optional() }))
    .mutation(({ ctx, input }) => say(async () => draftOut(await replyDraft(ctx.user.id, input.id, input.mode, { tz: input.tz })))),
  draftSave: protectedProcedure.input(z.object({ id: id.optional(), acct: z.union([slot, z.string().regex(/^smtp:\d{1,9}$/)]), ...content })).mutation(async ({ ctx, input }) => {
    const { id: draftId, acct, ...c } = input;
    const was = draftId ? await store.getDraft(ctx.user.id, draftId) : null; // saved by the person: from here it is theirs, and Claude can't change it any more
    return { id: await store.saveDraft(ctx.user.id, { id: draftId, acct, content: c, ...(was?.author === "claude" ? { author: "claude+me" } : {}) }).catch(bad) };
  }),
  /** Claude's side of drafting (-328): it writes and changes only drafts nobody has been over yet, and has no way to send. */
  claudeDraft: protectedProcedure.input(z.object({
    id: id.optional(), mode: z.enum(["new", "reply", "replyAll", "forward"]).default("new"), replyTo: id.optional(), acct: z.union([slot, z.string().regex(/^smtp:\d{1,9}$/)]).optional(),
    to: content.to.optional(), cc: z.string().max(20_000).optional(), bcc: z.string().max(20_000).optional(), subject: content.subject.optional(), html: content.html.optional(), tz: content.tz,
  })).mutation(({ ctx, input }) => say(async () => {
    const u = ctx.user.id, { id: had, mode, replyTo, acct, ...given } = input;
    const set = Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) as Partial<store.DraftContent>;
    for (const k of ["to", "cc", "bcc"] as const) if (set[k]) { try { recipients(set[k]!); } catch (e: any) { throw new MailError(e.message, 400); } }
    const taken = "The owner has changed, sent or removed that draft, so it can't be changed from here. Write a new one if it is still needed.";
    let d: store.Draft | null;
    if (had) {
      d = await store.getDraft(u, had);
      if (!d?.content || d.author !== "claude") throw new MailError(taken, 400);
    } else if (mode === "new") {
      if (!acct) throw new MailError("Choose the account it goes out from.", 400);
      d = await store.getDraft(u, await store.saveDraft(u, { acct, author: "claude", content: { to: "", cc: "", bcc: "", subject: "", html: "", ...set } }));
    } else {
      if (!replyTo) throw new MailError("Say which email this answers.", 400);
      d = await replyDraft(u, replyTo, mode, { html: set.html, author: "claude", tz: set.tz });
    }
    if (had || mode !== "new") await store.saveDraft(u, { id: d!.id, acct: d!.acct, onlyAuthor: "claude", content: { ...d!.content!, ...set } }).catch(() => { throw new MailError(taken, 400); });
    d = await store.getDraft(u, d!.id);
    if (!d) throw new MailError(taken, 400);
    return { ...draftOut(d), added: await addedPeople(u, d) };
  })),
  claudeDraftRemove: protectedProcedure.input(z.object({ id })).mutation(({ ctx, input }) => say(async () => {
    if (!(await store.deleteDraft(ctx.user.id, input.id, "claude"))) throw new MailError("That draft isn't one only Claude has written, so it can't be discarded from here.", 400);
    return { ok: true };
  })),
  draftRemove: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => { await store.deleteDraft(ctx.user.id, input.id); return { ok: true }; }),
  send: protectedProcedure.input(z.object({ id })).mutation(({ ctx, input }) => say(async () => {
    const r = await sendDraft(ctx.user.id, input.id);
    // the sent copy arrives with the next look at that account; give the provider a moment to file it
    const from = r.slot;
    if (from) { const t = setTimeout(() => { later.delete(t); void syncMailAccount(ctx.user.id, from, 10_000).catch(() => {}); }, 4000); later.add(t); t.unref?.(); }
    return { from: r.from };
  })),
});
