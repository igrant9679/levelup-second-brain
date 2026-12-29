/**
 * Meetings (build -347): a transcript or a recording in, a summary, action items, decisions and a
 * follow-up out. Every procedure works on ctx.user.id's rows only: a meeting is private to the
 * person who added it, and nobody else in the workspace, its owner included, can read it.
 *
 * Adding a meeting only stores it; the work happens in the background (meetingJob.ts) and the page
 * asks again until its status is "ready" or "failed". A recording is sent separately, as raw bytes,
 * to PUT /api/meetings/:id/audio (meetingUpload.ts).
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "../_core/trpc";
import * as store from "../_core/meetingStore";
import { parseTranscript, spanOf, speakersOf, transcriptText } from "../_core/meetingAI";
import { kickMeetings, meetingIo } from "../_core/meetingJob";
import { maxUploadBytes } from "../_core/meetingUpload";
import { buildPrep, realPrepDeps } from "../_core/meetingPrep";
import { sendRecap } from "../_core/meetingEmail";
import { askMeetings, realAskDeps, searchMeetings } from "../_core/meetingAsk";

const id = z.number().int().positive();
const sessionType = z.enum(store.SESSION_TYPES);
const eventRef = z.object({ id: z.string().max(200), title: z.string().max(300), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) });
const ref = z.union([z.number().int(), z.string().max(80)]);
const bad = (message: string): never => { throw new TRPCError({ code: "BAD_REQUEST", message }); };
const gone = (): never => { throw new TRPCError({ code: "NOT_FOUND", message: "Meeting not found." }); };
const plain = (v: unknown, max: number) => String(v ?? "").replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

const rowOut = (r: store.MeetingRow) => ({
  id: r.id, status: r.status, source: r.source, sessionType: r.sessionType, at: r.at, durationSec: r.durationSec, minutes: r.minutes,
  keepAudio: !!r.keepAudio, hasAudio: !!(r.audioFile && r.keepAudio), error: r.error, createdAt: r.createdAt, deletedAt: r.deletedAt,
  title: r.head?.title || "Meeting", summary: r.head?.summary || "", attendees: r.head?.attendees || [], eventRef: r.head?.eventRef || null,
  projectId: r.head?.projectId ?? null, speakers: r.head?.speakers || {}, language: r.head?.language || "", fileName: r.head?.fileName || "",
  applied: r.head?.applied || null, missing: !r.head,
});

async function wsOf(user: any): Promise<number> {
  const { wsIdOf } = await import("../_core/workspace");
  return Number(await wsIdOf(user)) || 0;
}
/** Can recordings be turned into text here, on whose key, and how many minutes are left this month? */
async function speechState(user: any) {
  const wsId = await wsOf(user);
  const key = await meetingIo().speechKey(wsId);
  const minutes = key?.source === "platform" && wsId ? await (await import("../_core/quota")).speechUsage(wsId) : null;
  return { available: !!key, source: key?.source ?? null, minutes, maxUploadMb: Math.round(maxUploadBytes() / 1048576) };
}

/** The person's own time zone: "last week" and the day of a meeting are theirs, not the server's. */
async function tzOf(userId: number): Promise<string> {
  const { getDb } = await import("../db");
  const { prefsOf } = await import("../_core/chatEvents");
  const { userTz } = await import("../_core/userTime");
  const db = await getDb();
  return userTz(db ? await prefsOf(db, userId) : null);
}
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const meetingsRouter = router({
  speech: protectedProcedure.query(({ ctx }) => speechState(ctx.user)),

  list: protectedProcedure.input(z.object({ trash: z.boolean().optional() }).optional()).query(async ({ ctx, input }) => {
    return { meetings: (await store.listMeetings(ctx.user.id, { trash: !!input?.trash })).map(rowOut), trashDays: store.TRASH_DAYS };
  }),

  /** Changes when any of the caller's meetings does: a cheap "is there anything new?" (-350). */
  stamp: protectedProcedure.query(async ({ ctx }) => ({ stamp: await store.meetingsStamp(ctx.user.id) })),

  get: protectedProcedure.input(z.object({ id })).query(async ({ ctx, input }) => {
    const row = (await store.getMeeting(ctx.user.id, input.id)) || gone();
    const t = await store.getTexts(ctx.user.id, input.id);
    return { meeting: rowOut(row as store.MeetingRow), transcript: t.transcript || [], result: t.result, extra: t.extra };
  }),

  /** Only the status, for the page's "still working" check. */
  status: protectedProcedure.input(z.object({ ids: z.array(id).max(50) })).query(async ({ ctx, input }) => {
    const out: Array<{ id: number; status: string; error: string | null }> = [];
    for (const i of input.ids) { const r = await store.getMeeting(ctx.user.id, i); if (r) out.push({ id: r.id, status: r.status, error: r.error }); }
    return { meetings: out };
  }),

  create: protectedProcedure.input(z.object({
    title: z.string().max(200).default(""),
    at: z.number().int().min(0).max(4_102_444_800_000),
    sessionType: sessionType.default("general"),
    source: z.enum(["paste", "file", "audio"]),
    /** the transcript (pasted, or the text of a .vtt / .srt / .txt file) */
    text: z.string().max(3_000_000).optional(),
    /** a Word transcript (.docx), base64 */
    docxBase64: z.string().max(30 * 1024 * 1024).optional(),
    fileName: z.string().max(200).optional(),
    keepAudio: z.boolean().optional(),
    /** recordings only: the person confirms everyone in it agreed to be recorded */
    consent: z.boolean().optional(),
    eventRef: eventRef.nullable().optional(),
    projectId: ref.nullable().optional(),
    attendees: z.array(z.string().max(120)).max(40).optional(),
  })).mutation(async ({ ctx, input }) => {
    const head: store.MeetingHead = {
      title: plain(input.title, 200),
      attendees: (input.attendees || []).map((a) => plain(a, 120)).filter(Boolean),
      eventRef: input.eventRef ? { id: plain(input.eventRef.id, 200), title: plain(input.eventRef.title, 300), date: input.eventRef.date } : null,
      projectId: input.projectId ?? null,
      fileName: plain(input.fileName, 200) || undefined,
    };
    if (input.source === "audio") {
      if (!input.consent) bad("Tick the box to confirm that everyone in this recording agreed to be recorded.");
      const s = await speechState(ctx.user);
      if (!s.available) bad("Recordings can't be turned into text yet: no speech-to-text key is set up. An owner or admin can add one in Settings → AI Features. A transcript can be pasted or uploaded meanwhile.");
      if (s.minutes && s.minutes.left <= 0) bad(`This workspace has used its ${s.minutes.cap.toLocaleString("en-US")} meeting minutes for this month. They start again on the 1st; a transcript can still be pasted or uploaded.`);
      const newId = await store.createMeeting(ctx.user.id, { head, source: "audio", sessionType: input.sessionType, at: input.at, keepAudio: !!input.keepAudio });
      return { id: newId, upload: `/api/meetings/${newId}/audio` };
    }
    let text = String(input.text || "");
    if (input.docxBase64) {
      const buf = Buffer.from(input.docxBase64, "base64");
      (await import("../_core/zipGuard")).assertZipWithinLimits(buf);
      try { text = (await (await import("mammoth")).default.extractRawText({ buffer: buf })).value || ""; }
      catch { bad("That Word file could not be read. Save it as .docx, or paste the transcript instead."); }
    }
    const segments = parseTranscript(text);
    if (transcriptText(segments).trim().length < 40) bad("There is too little text here to summarize. Paste the whole transcript.");
    const newId = await store.createMeeting(ctx.user.id, { head, source: input.source, sessionType: input.sessionType, at: input.at, durationSec: spanOf(segments) });
    await store.saveTranscript(ctx.user.id, newId, segments);
    kickMeetings();
    return { id: newId, upload: null };
  }),

  update: protectedProcedure.input(z.object({
    id,
    title: z.string().max(200).optional(),
    sessionType: sessionType.optional(),
    at: z.number().int().min(0).max(4_102_444_800_000).optional(),
    eventRef: eventRef.nullable().optional(),
    projectId: ref.nullable().optional(),
    /** "Speaker 1" → the name to show (and to use when the meeting is read again) */
    speakers: z.record(z.string().max(60), z.string().max(80)).optional(),
  })).mutation(async ({ ctx, input }) => {
    const row = (await store.getMeeting(ctx.user.id, input.id)) || gone();
    const set: Record<string, unknown> = {};
    if (input.sessionType) set.sessionType = input.sessionType;
    if (input.at != null) set.at = input.at;
    if (Object.keys(set).length) await store.setMeeting(ctx.user.id, input.id, set as any);
    await store.patchHead(ctx.user.id, input.id, (h) => {
      if (input.title !== undefined) h.title = plain(input.title, 200) || h.title || "Meeting";
      if (input.eventRef !== undefined) h.eventRef = input.eventRef ? { id: plain(input.eventRef.id, 200), title: plain(input.eventRef.title, 300), date: input.eventRef.date } : null;
      if (input.projectId !== undefined) h.projectId = input.projectId;
      if (input.speakers) {
        const known = new Set<string>();
        const next: Record<string, string> = {};
        for (const [k, v] of Object.entries(input.speakers).slice(0, 40)) { const name = plain(v, 80); if (name && !known.has(k)) { next[plain(k, 60)] = name; known.add(k); } }
        h.speakers = next;
      }
    });
    return { meeting: rowOut(((await store.getMeeting(ctx.user.id, input.id)) || row) as store.MeetingRow) };
  }),

  /** Read the meeting again (after renaming speakers or changing its kind), or try a failed one again. */
  rerun: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const row = ((await store.getMeeting(ctx.user.id, input.id)) || gone()) as store.MeetingRow;
    if (row.deletedAt) gone();
    if (row.status !== "ready" && row.status !== "failed") return { status: row.status };
    const t = await store.getTexts(ctx.user.id, input.id);
    if (t.transcript?.length) await store.setMeeting(ctx.user.id, input.id, { status: "analyzing", error: null, tries: 0 });
    else if (row.source === "audio" && row.audioFile) await store.setMeeting(ctx.user.id, input.id, { status: "queued", error: null, tries: 0 });
    else bad("Nothing of this meeting is stored to read again. Add the meeting again.");
    kickMeetings();
    return { status: t.transcript?.length ? "analyzing" : "queued" };
  }),

  /** Remember what the person filed into LevelUp from this meeting, so it is not offered twice. */
  setApplied: protectedProcedure.input(z.object({
    id,
    noteId: ref.nullable().optional(),
    taskIds: z.array(ref).max(100).optional(),
    pmIds: z.array(z.string().max(80)).max(100).optional(),
    draftId: z.number().int().nullable().optional(),
    actions: z.array(z.number().int().min(0).max(200)).max(100).optional(),
    decisions: z.array(z.number().int().min(0).max(200)).max(100).optional(),
    risks: z.array(z.number().int().min(0).max(200)).max(100).optional(),
  })).mutation(async ({ ctx, input }) => {
    const add = <T,>(a: T[] | undefined, b: T[] | undefined) => Array.from(new Set([...(a || []), ...(b || [])])).slice(0, 200);
    const head = (await store.patchHead(ctx.user.id, input.id, (h) => {
      const p = h.applied || {};
      h.applied = {
        noteId: input.noteId !== undefined ? input.noteId : p.noteId ?? null,
        taskIds: add(p.taskIds, input.taskIds), pmIds: add(p.pmIds, input.pmIds),
        draftId: input.draftId !== undefined ? input.draftId : p.draftId ?? null,
        actions: add(p.actions, input.actions), decisions: add(p.decisions, input.decisions), risks: add(p.risks, input.risks),
        at: Date.now(),
      };
    })) || gone();
    return { applied: (head as store.MeetingHead).applied };
  }),

  remove: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => ({ ok: await store.trashMeeting(ctx.user.id, input.id) })),
  restore: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => ({ ok: await store.restoreMeeting(ctx.user.id, input.id) })),

  /** Delete the recording the person kept. The transcript and notes stay. */
  dropAudio: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const row = ((await store.getMeeting(ctx.user.id, input.id)) || gone()) as store.MeetingRow;
    if (row.audioFile && row.status !== "queued" && row.status !== "transcribing") {
      await meetingIo().removeAudio(await wsOf(ctx.user), row.audioFile).catch(() => undefined);
      await store.setMeeting(ctx.user.id, input.id, { audioFile: null, keepAudio: 0 });
    }
    return { ok: true };
  }),

  /** Remove a meeting in the trash for good, with its recording. */
  purge: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const row = await store.getMeeting(ctx.user.id, input.id);
    if (!row || !row.deletedAt) return { ok: false };
    const out = await store.purgeMeeting(ctx.user.id, input.id);
    if (out.audioFile) await meetingIo().removeAudio(await wsOf(ctx.user), out.audioFile).catch(() => undefined);
    return { ok: out.removed };
  }),

  /**
   * A brief before a meeting (-348): what happened the last times, what is still open, what to ask.
   * Built from this person's own earlier meetings, tasks and notes; nothing is stored.
   */
  prep: protectedProcedure.input(z.object({
    event: z.object({
      id: z.string().max(200).nullable().optional(),
      title: z.string().min(1).max(300),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      start: z.string().regex(/^\d{1,2}:\d{2}$/).optional(),
      attendees: z.array(z.string().max(160)).max(40).optional(),
    }),
    projectId: ref.nullable().optional(),
  })).mutation(async ({ ctx, input }) => {
    if (!(await (await import("../_core/rateLimit")).rlHit(`meeting-prep-ui:${ctx.user.id}`, 60, 24 * 3_600_000))) bad("That is a lot of briefs for one day. Try again tomorrow.");
    const ev = { id: input.event.id ? plain(input.event.id, 200) : null, title: plain(input.event.title, 300), date: input.event.date, start: input.event.start,
      attendees: (input.event.attendees || []).map((a) => plain(a, 160)).filter(Boolean), projectId: input.projectId ?? null };
    const { setMember } = await import("../_core/memberContext");
    setMember(ctx.user.id);
    const out = await buildPrep(ctx.user.id, ev, { ...realPrepDeps, ask: meetingIo().ask || realPrepDeps.ask });
    return {
      brief: out.brief, markdown: out.markdown, project: out.facts.project,
      meetings: out.facts.meetings.map((m) => ({ id: m.id, title: m.title, at: m.at })),
      openTasks: out.facts.openTasks.map((t) => ({ id: t.id, title: t.title, due: t.due, from: t.from })),
      notes: out.facts.notes.map((n) => ({ id: n.id, title: n.title })),
    };
  }),

  /**
   * A question across the caller's own meetings (-356), answered with the meetings it comes from.
   * The page keeps the conversation and sends the last few turns along; nothing is stored here.
   */
  ask: protectedProcedure.input(z.object({
    question: z.string().min(2).max(500),
    history: z.array(z.object({ q: z.string().max(500), a: z.string().max(6000), ids: z.array(id).max(20).optional() })).max(6).optional(),
  })).mutation(async ({ ctx, input }) => {
    if (!plain(input.question, 500)) bad("Type a question first.");
    if (!(await (await import("../_core/rateLimit")).rlHit(`meeting-ask:${ctx.user.id}`, 100, 24 * 3_600_000))) bad("That is a lot of questions for one day. Try again tomorrow.");
    (await import("../_core/memberContext")).setMember(ctx.user.id);
    return askMeetings(ctx.user.id, { question: input.question, history: input.history, tz: await tzOf(ctx.user.id), name: String(ctx.user.name || "") }, { ...realAskDeps, ask: meetingIo().ask || realAskDeps.ask });
  }),

  /** The caller's own meetings by words, person and days, with the lines that match (-356). No AI. */
  find: protectedProcedure.input(z.object({
    query: z.string().max(500).optional(), person: z.string().max(120).optional(), from: ymd.optional(), to: ymd.optional(), limit: z.number().int().min(1).max(50).optional(),
  })).query(async ({ ctx, input }) => searchMeetings(ctx.user.id, { ...input, tz: await tzOf(ctx.user.id) })),

  /** "Email me the recap": to the person's own address only. */
  emailRecap: protectedProcedure.input(z.object({ id })).mutation(async ({ ctx, input }) => {
    const r = await sendRecap(ctx.user.id, input.id, { request: true });
    if (r === "sent") return { ok: true };
    const why: Record<string, string> = {
      "not-ready": "This meeting has no notes to send yet.", "no-address": "Your account has no email address to send it to.",
      limited: "That is a lot of recap emails for one day. Try again tomorrow.", failed: "The email could not be sent just now. Try again in a few minutes.",
    };
    return bad(why[r] || "The email could not be sent.");
  }),

  /** Names used in a transcript, for the "who is Speaker 1?" row. */
  speakers: protectedProcedure.input(z.object({ id })).query(async ({ ctx, input }) => {
    const t = await store.getTexts(ctx.user.id, input.id);
    return { speakers: speakersOf(t.transcript || []) };
  }),
});
