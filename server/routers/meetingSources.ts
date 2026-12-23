/**
 * Meeting sources (build -349): a person connects their OWN Hedy account. Every procedure works on
 * ctx.user.id's connection only; nobody else in the workspace, its owner included, sees it. The key
 * and the webhook's signing secret never come back to the browser.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../_core/trpc";
import * as src from "../_core/meetingSources";
import * as hedy from "../_core/hedy";

const bad = (message: string): never => { throw new TRPCError({ code: "BAD_REQUEST", message }); };
const SECTIONS = ["identity", "experience", "goals", "work", "people", "workflow", "recent", "style", "money", "mail"] as const;
const limited = async (key: string, n: number, ms = 24 * 3_600_000) => (await import("../_core/rateLimit")).rlHit(key, n, ms);

const out = (c: src.SourceRow | null) => c ? {
  connected: true, source: c.source, region: c.region, account: c.accountLabel || "", webhook: !!c.hookId,
  lastSyncAt: c.lastSyncAt, lastError: c.lastError, contextSent: !!c.contextId,
  settings: { import: c.settings.import, sendContext: c.settings.sendContext, isDefault: c.settings.isDefault, sections: c.settings.sections },
  brief: c.settings.brief && c.settings.brief.until > Date.now() ? { title: c.settings.brief.title, until: c.settings.brief.until } : null,
} : { connected: false };

/** Is this LevelUp reachable from the internet (so Hedy can call the webhook)? */
async function publicOrigin(): Promise<string | null> {
  const o = (await import("../_core/appOrigin")).appOrigin();
  try { const h = new URL(o).hostname; return /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(h) || h.endsWith(".localhost") || h.endsWith(".test") ? null : o; } catch { return null; }
}

export const meetingSourcesRouter = router({
  status: protectedProcedure.query(async ({ ctx }) => out(await src.getSource(ctx.user.id))),

  connect: protectedProcedure
    .input(z.object({ key: z.string().min(10).max(400), region: z.enum(["us", "eu"]).default("us") }))
    .mutation(async ({ ctx, input }) => {
      if (!(await limited(`hedy-connect:${ctx.user.id}`, 10, 3_600_000))) bad("Too many tries. Wait an hour and try again.");
      const key = input.key.trim();
      if (/\s/.test(key)) bad("That doesn't look like a Hedy API key. Copy it again from Hedy: Settings → Automation & Data → API Access.");
      const conn = { region: input.region, apiKey: key };
      let label = "";
      try { label = (await hedy.checkKey(conn)).label; } catch (e: any) { bad(e?.message || "Hedy refused the key."); }
      const old = await src.getSource(ctx.user.id);
      // a reconnect replaces the old webhook and note
      if (old?.hookId) await hedy.deleteWebhook(old, old.hookId).catch(() => undefined);
      if (old?.contextId) await hedy.deleteContext(old, old.contextId).catch(() => undefined);
      const token = src.newHookToken();
      let hookId: string | null = null, hookSecret: string | null = null, note = "";
      const origin = await publicOrigin();
      if (origin) {
        try { const w = await hedy.createWebhook(conn, `${origin}/api/hooks/hedy/${token}`); hookId = w.id; hookSecret = w.secret; }
        catch (e: any) { note = `Hedy did not take the webhook (${String(e?.message || e).slice(0, 120)}), so LevelUp looks for new sessions every 15 minutes instead.`; }
      }
      await src.saveSource(ctx.user.id, { region: input.region, apiKey: key, accountLabel: label.slice(0, 200), hookToken: token, hookId, hookSecret, settings: old?.settings || src.DEFAULT_SETTINGS });
      return { ...out(await src.getSource(ctx.user.id)), note };
    }),

  settings: protectedProcedure
    .input(z.object({ import: z.boolean().optional(), sendContext: z.boolean().optional(), isDefault: z.boolean().optional(), sections: z.array(z.enum(SECTIONS)).max(10).optional() }))
    .mutation(async ({ ctx, input }) => {
      const c = (await src.getSource(ctx.user.id)) || bad("Hedy isn't connected.");
      const settings = { ...c!.settings };
      if (input.import !== undefined) settings.import = input.import;
      if (input.sendContext !== undefined) settings.sendContext = input.sendContext;
      if (input.isDefault !== undefined) settings.isDefault = input.isDefault;
      if (input.sections) settings.sections = Array.from(new Set(input.sections));
      await src.patchSource(ctx.user.id, { settings });
      // switching the note off takes LevelUp's note out of Hedy
      if (input.sendContext === false && c!.contextId) {
        await hedy.deleteContext(c!, c!.contextId).catch(() => undefined);
        await src.patchSource(ctx.user.id, { contextId: null, contextHash: null });
      } else if (settings.sendContext) {
        await hedy.pushContext(ctx.user.id).catch((e) => console.error("[hedy] note update failed:", String(e?.message || e).slice(0, 200)));
      }
      return out(await src.getSource(ctx.user.id));
    }),

  syncNow: protectedProcedure.mutation(async ({ ctx }) => {
    if (!(await limited(`hedy-sync:${ctx.user.id}`, 30, 3_600_000))) bad("That is a lot of syncing. Try again in a little while.");
    const r = await hedy.syncHedy(ctx.user.id);
    return { ...out(await src.getSource(ctx.user.id)), added: r.added, updated: r.updated, waiting: r.waiting, error: r.error };
  }),

  /** The sessions of the last few days or weeks, on request (never automatic). */
  backfill: protectedProcedure.input(z.object({ days: z.number().int().min(1).max(30).default(30) })).mutation(async ({ ctx, input }) => {
    if (!(await limited(`hedy-backfill:${ctx.user.id}`, 3))) bad("Earlier sessions were brought in a few times today already. Try again tomorrow.");
    const r = await hedy.syncHedy(ctx.user.id, { since: Date.now() - input.days * 86_400_000 });
    return { ...out(await src.getSource(ctx.user.id)), added: r.added, updated: r.updated, waiting: r.waiting, error: r.error };
  }),

  /** Exactly what Hedy gets (or would get). */
  previewContext: protectedProcedure.query(async ({ ctx }) => {
    const c = (await src.getSource(ctx.user.id)) || bad("Hedy isn't connected.");
    const v = await hedy.contextFor(ctx.user.id, c!);
    return { title: v.title, content: v.content, chars: v.content.length, max: hedy.HEDY_CONTEXT_MAX };
  }),

  sendContextNow: protectedProcedure.mutation(async ({ ctx }) => {
    if (!(await limited(`hedy-context:${ctx.user.id}`, 30))) bad("The note was sent a lot today. It is kept up to date by itself.");
    const c = (await src.getSource(ctx.user.id)) || bad("Hedy isn't connected.");
    if (!c!.settings.sendContext) bad("Switch on “Send background to Hedy” first.");
    try { await hedy.pushContext(ctx.user.id, { force: true }); } catch (e: any) { bad(e?.message || "Hedy did not take the note."); }
    return out(await src.getSource(ctx.user.id));
  }),

  /** Removes the webhook and LevelUp's note at Hedy, then the connection. Meetings brought in stay. */
  disconnect: protectedProcedure.mutation(async ({ ctx }) => {
    const c = await src.getSource(ctx.user.id);
    let note = "";
    if (c) {
      if (c.hookId) await hedy.deleteWebhook(c, c.hookId).catch(() => { note = "LevelUp could not remove its webhook in Hedy; you can delete it in Hedy (Settings → Automation & Data → API Access → Manage Webhooks)."; });
      if (c.contextId) await hedy.deleteContext(c, c.contextId).catch(() => { note = (note ? note + " " : "") + "LevelUp could not remove its note in Hedy; you can delete the context named “LevelUp — …” in Hedy."; });
      await src.removeSource(ctx.user.id);
    }
    return { connected: false, note };
  }),
});
