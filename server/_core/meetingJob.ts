/**
 * Working through meetings (build -347): a recording is turned into text, then the text into a
 * summary, action items and the rest (meetingAI.ts). A stored, resumable job, not a loop started
 * by a request: a request only stores the meeting (status "queued") and kicks this. One instance
 * runs at a time across deploys (lifecycle.job), a restart carries on from the stored status, and a
 * meeting that fails says why and waits for the person's "Try again".
 *
 * Each meeting is handled AS ITS OWNER (memberContext.setMember), so the right workspace's keys
 * answer and the right allowances are counted. Storage, speech and AI are injectable for tests.
 */
import { Readable } from "node:stream";
import { isShuttingDown, job } from "./lifecycle";
import * as store from "./meetingStore";
import { analyzeMeeting, isUnnamed, splitInlineSpeakers, transcriptText, type AskAI } from "./meetingAI";
import type { SpeechKey, Transcribed } from "./speech";
import type { StoredFile } from "../storage";

export type MeetingIo = {
  /** store a recording for a member; returns the file record's id */
  putAudio(who: { wsId: number; userId: number }, name: string, src: NodeJS.ReadableStream | AsyncIterable<any>, type: string, length: number): Promise<string>;
  openAudio(wsId: number, fileId: string): Promise<StoredFile>;
  removeAudio(wsId: number, fileId: string): Promise<void>;
  speechKey(wsId: number): Promise<SpeechKey | null>;
  transcribe(key: string, body: NodeJS.ReadableStream, type: string, length?: number): Promise<Transcribed>;
  /** names of the people in the workspace, so owners come back spelled as their accounts are */
  people(userId: number): Promise<string[]>;
  ask?: AskAI;
};

export const realIo: MeetingIo = {
  async putAudio(who, name, src, type, length) {
    const { putStreamForMember } = await import("./workspaceFiles");
    const safe = String(name || "recording").replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80) || "recording";
    return (await putStreamForMember(who, `meetings/u${who.userId}/${Date.now()}-${safe}`, src, type, length)).publicId;
  },
  async openAudio(wsId, fileId) {
    const { fileByPublicId, openFile } = await import("./workspaceFiles");
    const row = await fileByPublicId(fileId);
    if (!row || Number(row.workspaceId) !== Number(wsId)) return { kind: "missing" };
    return openFile(row);
  },
  async removeAudio(wsId, fileId) { await (await import("./workspaceFiles")).removeFile(wsId, fileId); },
  async speechKey(wsId) { return (await import("./speech")).resolveSpeechKey(wsId); },
  async transcribe(key, body, type, length) { return (await import("./speech")).transcribeStream(key, body, type, { length }); },
  async people(userId) {
    try {
      const db = await import("../db");
      const me = await db.getUserById(userId);
      const list: any[] = me ? await db.listWorkspaceUsers(me as any) : [];
      return list.map((u) => String(u?.name || "").trim()).filter(Boolean).slice(0, 60);
    } catch { return []; }
  },
};

/** What a recorder (Hedy) wrote itself, as plain hints for the analysis (-349). */
export function hintsOf(x: store.MeetingExtra | null | undefined): string | undefined {
  if (!x) return undefined;
  const L: string[] = [];
  if (x.recap) L.push(`Recap: ${String(x.recap).slice(0, 2500)}`);
  if (x.todos?.length) L.push("To-dos:", ...x.todos.slice(0, 30).map((t) => `- ${String(t.text).slice(0, 200)}${t.due ? ` (due ${t.due})` : ""}`));
  if (x.minutes && !x.recap) L.push(`Minutes: ${String(x.minutes).slice(0, 2500)}`);
  return L.length ? L.join("\n") : undefined;
}
const msg = (e: unknown) => String((e as any)?.message || e || "Something went wrong.").replace(/\s+/g, " ").slice(0, 280);
const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);

async function audioBody(f: StoredFile): Promise<{ body: NodeJS.ReadableStream; length?: number } | null> {
  if (f.kind === "stream") return { body: f.body, length: f.length };
  if (f.kind === "redirect") {
    const r = await fetch(f.url, { signal: AbortSignal.timeout(60_000) });
    if (!r.ok || !r.body) return null;
    const len = Number(r.headers.get("content-length"));
    return { body: Readable.fromWeb(r.body as any), length: Number.isFinite(len) && len > 0 ? len : undefined };
  }
  return null;
}

/** Do what is left for one meeting. Never throws: a failure is stored on the meeting. */
export async function processMeeting(userId: number, id: number, io: MeetingIo = realIo): Promise<store.MeetingStatus | "skipped"> {
  const { setMember } = await import("./memberContext");
  setMember(userId);
  const { wsIdOf, isActiveMember } = await import("./workspace");
  let row = await store.getMeeting(userId, id);
  if (!row || row.deletedAt || row.status === "ready" || row.status === "failed") return "skipped";
  // a suspended, closed or locked workspace gets no work done for it (and spends nothing)
  if (!(await isActiveMember(userId))) return "skipped";
  const wsId = Number(await wsIdOf({ id: userId })) || 0;
  if (row.tries >= store.MAX_TRIES) {
    await store.setMeeting(userId, id, { status: "failed", error: "This did not finish after three tries. Press Try again, or add the meeting again." });
    return "failed";
  }
  await store.setMeeting(userId, id, { tries: row.tries + 1 });
  try {
    let texts = await store.getTexts(userId, id);
    // 1. a recording that has not been turned into text yet
    if (row.source === "audio" && !texts.transcript?.length) {
      if (!row.audioFile) throw new Error("The recording is no longer stored. Add the meeting again.");
      const key = await io.speechKey(wsId);
      if (!key) throw new Error("Recordings can't be turned into text yet: no speech-to-text key is set up. An owner or admin can add one in Settings → AI Features.");
      if (key.source === "platform") {
        const { speechUsage } = await import("./quota");
        const u = await speechUsage(wsId);
        if (u.left <= 0) throw new Error(`This workspace has used its ${u.cap.toLocaleString("en-US")} meeting minutes for this month. They start again on the 1st; a transcript can still be pasted or uploaded.`);
      }
      await store.setMeeting(userId, id, { status: "transcribing", error: null });
      const f = await audioBody(await io.openAudio(wsId, row.audioFile));
      if (!f) throw new Error("The recording could not be opened from file storage. Add the meeting again.");
      const t = await io.transcribe(key.key, f.body, row.audioType || "application/octet-stream", f.length);
      await store.saveTranscript(userId, id, t.segments);
      const minutes = Math.max(1, Math.ceil(t.durationSec / 60));
      const { speechUsdPerMinute, SPEECH_MODEL } = await import("./speech");
      if (key.source === "platform") await (await import("./quota")).spendSpeech(userId, wsId, minutes);
      await (await import("./aiUsage")).recordSpeechUsage({ userId, workspaceId: wsId, minutes, keySource: key.source, model: SPEECH_MODEL, usdPerMinute: speechUsdPerMinute() });
      let audioFile: string | null = row.audioFile;
      if (!row.keepAudio) {
        try { await io.removeAudio(wsId, row.audioFile); audioFile = null; }
        catch (e) { console.error("[meetings] could not delete a recording after transcription:", msg(e)); }
      }
      await store.setMeeting(userId, id, { durationSec: t.durationSec, minutes, audioFile, status: "analyzing" });
      if (t.language) await store.patchHead(userId, id, (h) => { h.language = t.language; });
      texts = await store.getTexts(userId, id);
      row = (await store.getMeeting(userId, id)) || row;
    }
    if (isShuttingDown()) return row.status;
    // 2. the text → summary, action items, decisions, follow-up
    if (!texts.transcript?.length) throw new Error("There is no transcript to read. Add the meeting again.");
    await store.setMeeting(userId, id, { status: "analyzing", error: null });
    const head = row.head || { title: "" };
    // a Hedy session that came in before -351: "Read it again" splits its speakers too
    const hedy = row.source === "hedy";
    if (hedy) {
      const turns = splitInlineSpeakers(texts.transcript);
      if (turns !== texts.transcript) { await store.saveTranscript(userId, id, turns); texts.transcript = turns; }
    }
    const noName = (t: unknown) => !String(t || "").trim() || (hedy && isUnnamed(t));
    const result = await analyzeMeeting(
      transcriptText(texts.transcript, head.speakers || {}),
      { title: noName(head.title) ? "" : head.title, date: ymd(row.at), sessionType: row.sessionType, attendees: head.attendees, people: await io.people(userId), hints: hintsOf(texts.extra) },
      io.ask,
    );
    // more of a Hedy session arrived while this was being written up: write up the whole instead (-352)
    if (hedy && transcriptText((await store.getTexts(userId, id)).transcript || []).length !== transcriptText(texts.transcript).length) {
      await store.setMeeting(userId, id, { status: "analyzing", tries: 0 });
      return "analyzing";
    }
    await store.saveResult(userId, id, result);
    await store.patchHead(userId, id, (h) => {
      if (noName(h.title)) h.title = result.title && !noName(result.title) ? result.title : hedy ? "Hedy session" : "Meeting";
      h.summary = String(result.summary || "").replace(/\s+/g, " ").slice(0, 240);
    });
    await store.setMeeting(userId, id, { status: "ready", error: null, tries: 0 });
    // the recap goes to this person only, once per meeting (meetingEmail.ts); never holds up the job
    void import("./meetingEmail").then((m) => m.sendRecap(userId, id)).catch((e) => console.error("[meetings] recap email failed:", msg(e)));
    return "ready";
  } catch (e) {
    const m = msg(e);
    // AI that is switched off or over its allowance says so in the model's own words: make it plain
    const plain = /allowance|limit reached|used up/i.test(m) ? "Today's AI allowance for this workspace is used up. Press Try again tomorrow." : m;
    await store.setMeeting(userId, id, { status: "failed", error: plain }).catch(() => undefined);
    console.error(`[meetings] meeting ${id} failed:`, m);
    return "failed";
  }
}

/** One pass over the meetings with work left. Returns how many were handled. */
export async function processMeetings(opts: { io?: MeetingIo; budgetMs?: number } = {}): Promise<number> {
  const end = Date.now() + (opts.budgetMs ?? 8 * 60_000);
  let n = 0;
  await store.failStaleUploads().catch(() => 0);
  const seen = new Set<number>();
  while (Date.now() < end && !isShuttingDown()) {
    const todo = (await store.waitingMeetings(10)).filter((w) => !seen.has(w.id));
    if (!todo.length) break;
    for (const w of todo) {
      if (Date.now() >= end || isShuttingDown()) break;
      seen.add(w.id);
      await processMeeting(w.userId, w.id, opts.io || realIo);
      n++;
    }
  }
  return n;
}

/** Remove meetings that have been in the trash for 30 days, with any recording still stored. */
export async function purgeMeetingTrash(io: MeetingIo = realIo): Promise<number> {
  const rows = await store.expiredTrash();
  const { wsIdOf } = await import("./workspace");
  let n = 0;
  for (const r of rows) {
    try {
      const out = await store.purgeMeeting(r.userId, r.id);
      if (out.audioFile) await io.removeAudio(Number(await wsIdOf({ id: r.userId })) || 0, out.audioFile).catch(() => undefined);
      if (out.removed) n++;
    } catch (e) { console.error("[meetings] could not empty the trash:", msg(e)); }
  }
  return n;
}

let _io: MeetingIo = realIo;
/** Tests and the local playground swap the storage / speech / AI behind the job. */
export function _setMeetingIo(io: MeetingIo | null): void { _io = io || realIo; }
export function meetingIo(): MeetingIo { return _io; }

/** Start a pass now (after a meeting was added). Never throws. */
export function kickMeetings(): void {
  void job("meeting-process", async () => { await processMeetings({ io: _io }); }).catch((e) => console.error("[meetings] pass failed:", msg(e)));
}

let started = false;
export function startMeetingJob(): void {
  if (started) return;
  started = true;
  setTimeout(kickMeetings, 50_000);
  setInterval(kickMeetings, 60_000);
  const purge = () => { void job("meeting-trash", async () => { await purgeMeetingTrash(_io); }).catch((e) => console.error("[meetings] trash pass failed:", msg(e))); };
  setTimeout(purge, 12 * 60_000);
  setInterval(purge, 24 * 60 * 60_000);
}
