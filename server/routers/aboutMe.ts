/**
 * About me (build -349): the profile LevelUp keeps of one person. Every procedure works on
 * ctx.user.id's own row only; nobody else in the workspace, its owner included, can read it.
 * See _core/aboutMe.ts for how it is built.
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../_core/trpc";
import * as about from "../_core/aboutMe";

const section = z.enum(about.SECTION_IDS as [about.SectionId, ...about.SectionId[]]);
const bad = (message: string): never => { throw new TRPCError({ code: "BAD_REQUEST", message }); };
const plain = (v: unknown, max: number) => String(v ?? "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, " ").trim().slice(0, max);

const out = (s: about.AboutState) => ({
  enabled: s.enabled,
  sections: about.SECTIONS.map((x) => ({ id: x.id, label: x.label, budget: x.budget, text: s.edits[x.id] ?? s.sections[x.id] ?? "", yours: s.edits[x.id] !== undefined, levelup: s.sections[x.id] ?? "" })),
  hasResume: !!s.resume,
  lastRunAt: s.lastRunAt, lastFullAt: s.lastFullAt, error: s.error,
  logCount: s.log.length,
});
const limited = async (key: string, n: number) => (await import("../_core/rateLimit")).rlHit(key, n, 24 * 3_600_000);

export const aboutMeRouter = router({
  get: protectedProcedure.query(async ({ ctx }) => out(await about.getAbout(ctx.user.id))),

  /** The basics the page keeps in the browser (name, job title, bio), so the profile can use them. */
  basics: protectedProcedure
    .input(z.object({ name: z.string().max(120).optional(), jobTitle: z.string().max(200).optional(), bio: z.string().max(2000).optional() }))
    .mutation(async ({ ctx, input }) => {
      const cur = await about.getAbout(ctx.user.id);
      const basics = { name: plain(input.name, 120), jobTitle: plain(input.jobTitle, 200), bio: plain(input.bio, 2000) };
      if (JSON.stringify(basics) !== JSON.stringify(cur.cursor.basics || {})) await about.saveAbout(ctx.user.id, { cursor: { ...cur.cursor, basics } });
      return { ok: true };
    }),

  /** Switching it on builds the first profile at once (in the background). */
  setEnabled: protectedProcedure.input(z.object({ enabled: z.boolean() })).mutation(async ({ ctx, input }) => {
    const cur = await about.getAbout(ctx.user.id);
    await about.saveAbout(ctx.user.id, { enabled: input.enabled, error: null });
    if (input.enabled && !cur.lastFullAt && (await limited(`about-me-run:${ctx.user.id}`, 5))) {
      void about.learn(ctx.user.id, { full: true }).catch((e) => console.error("[about-me] first build failed:", String(e?.message || e).slice(0, 200)));
    }
    return out(await about.getAbout(ctx.user.id));
  }),

  edit: protectedProcedure.input(z.object({ section, text: z.string().max(20_000) })).mutation(async ({ ctx, input }) => out(await about.editSection(ctx.user.id, input.section, input.text))),

  /** A résumé or LinkedIn text (or a .docx), turned into the Experience section. */
  importResume: protectedProcedure
    .input(z.object({ text: z.string().max(about.RESUME_MAX * 2).optional(), docxBase64: z.string().max(14_000_000).optional() }))
    .mutation(async ({ ctx, input }) => {
      let text = String(input.text || "");
      if (input.docxBase64) {
        const buf = Buffer.from(input.docxBase64, "base64");
        (await import("../_core/zipGuard")).assertZipWithinLimits(buf);
        try { text = (await (await import("mammoth")).default.extractRawText({ buffer: buf })).value || ""; }
        catch { bad("That Word file could not be read. Save it as .docx, or paste the text instead."); }
      }
      text = plain(text, about.RESUME_MAX);
      if (text.length < 80) bad("There is too little text here. Paste the whole résumé or your LinkedIn About and Experience.");
      if (!(await limited(`about-me-run:${ctx.user.id}`, 5))) bad("About me has been updated a lot today. Try again tomorrow.");
      await about.saveAbout(ctx.user.id, { resume: text });
      const r = await about.learn(ctx.user.id, { force: true, focus: ["experience", "identity"] });
      const s = await about.getAbout(ctx.user.id);
      if (r.skipped === "no-answer") bad(s.error || "LevelUp could not read the résumé this time. Try again later.");
      return out(s);
    }),

  /** Update now, instead of waiting for tonight. */
  runNow: protectedProcedure.input(z.object({ full: z.boolean().optional() }).optional()).mutation(async ({ ctx, input }) => {
    if (!(await limited(`about-me-run:${ctx.user.id}`, 5))) bad("About me has been updated a lot today. It updates itself again tonight.");
    const r = await about.learn(ctx.user.id, { force: true, full: !!input?.full });
    return { ...out(await about.getAbout(ctx.user.id)), changed: r.changed, skipped: r.skipped || null };
  }),

  log: protectedProcedure.input(z.object({ section: section.optional(), offset: z.number().int().min(0).max(400).default(0) }).optional()).query(async ({ ctx, input }) => {
    const s = await about.getAbout(ctx.user.id);
    const all = s.log.filter((e) => !input?.section || e.section === input.section);
    const off = input?.offset || 0;
    return { total: all.length, items: all.slice(off, off + 30) };
  }),

  undo: protectedProcedure.input(z.object({ logId: z.string().max(40) })).mutation(async ({ ctx, input }) => {
    const s = await about.undoChange(ctx.user.id, input.logId);
    if (!s) bad("That change is no longer in the list.");
    return out(s!);
  }),

  forgetSection: protectedProcedure.input(z.object({ section })).mutation(async ({ ctx, input }) => out(await about.forgetSection(ctx.user.id, input.section))),

  /** Everything goes: the profile, the log, the résumé. Learning is switched off. */
  forgetAll: protectedProcedure.mutation(async ({ ctx }) => {
    await about.forgetAbout(ctx.user.id);
    return out(await about.getAbout(ctx.user.id));
  }),
});
