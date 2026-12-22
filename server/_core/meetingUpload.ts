/**
 * A meeting's recording, in and out (build -347).
 *
 *   PUT /api/meetings/:id/audio   the person's browser sends the recording (raw bytes, streamed
 *                                 on to file storage — never held in memory, never JSON)
 *   GET /api/meetings/:id/audio   plays a recording the person chose to keep
 *
 * Registered BEFORE the body parsers (index.ts), like the Stripe webhook, so the bytes arrive
 * untouched. Both are for the meeting's OWNER only: the session cookie decides who is asking, the
 * request must come from LevelUp's own pages (a same-site Origin or Referer), and the stored file's
 * id never leaves the server — the general /api/files proxy opens a file for the whole workspace,
 * and a recording is private to one person.
 */
import type { Express, Request, Response } from "express";
import { Transform } from "node:stream";
import * as store from "./meetingStore";
import { kickMeetings, meetingIo, type MeetingIo } from "./meetingJob";

type Auth = { authenticateRequest(req: any): Promise<{ id: number } | null> };
export type UploadDeps = { io?: MeetingIo; kick?: () => void; maxBytes?: number };

export function maxUploadBytes(): number {
  const mb = Number(process.env.MEETING_UPLOAD_MAX_MB);
  return (Number.isFinite(mb) && mb > 0 ? Math.min(mb, 2000) : 500) * 1024 * 1024;
}
const sameOrigin = (req: Request): boolean => {
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim().toLowerCase();
  const src = String(req.headers.origin || req.headers.referer || "");
  if (!host || !src || src === "null") return false;
  try { return new URL(src).host.toLowerCase() === host; } catch { return false; }
};
/** What a recording may be. The browser's word for the file is only a hint; Deepgram decides if it can read it. */
export const isRecordingType = (t: string) => /^(audio|video)\/[a-z0-9.+-]+$/i.test(t) || /^application\/(ogg|octet-stream)$/i.test(t);
const say = (res: Response, status: number, error: string) => { if (!res.headersSent) res.status(status).json({ ok: false, error }); };

export function registerMeetingUpload(app: Express, sdk: Auth, deps: UploadDeps = {}): void {
  app.put("/api/meetings/:id/audio", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const drain = () => { try { req.resume(); } catch { /* gone */ } };
    try {
      if (!sameOrigin(req)) { drain(); return say(res, 403, "This request did not come from LevelUp."); }
      const user = await sdk.authenticateRequest(req).catch(() => null);
      if (!user) { drain(); return say(res, 401, "Sign in to LevelUp, then try again."); }
      const { wsIdOf } = await import("./workspace");
      const wsId = Number(await wsIdOf(user as any)) || 0;
      if (!wsId) { drain(); return say(res, 403, "This account is not in a workspace."); }
      if (await (await import("./billing")).isBillingLocked(wsId)) { drain(); return say(res, 403, "This workspace is locked until a plan is chosen."); }
      const id = Number(req.params.id);
      const row = Number.isInteger(id) && id > 0 ? await store.getMeeting(user.id, id) : null;
      if (!row || row.deletedAt) { drain(); return say(res, 404, "Meeting not found."); }
      if (row.source !== "audio" || row.status !== "queued" || row.audioFile) { drain(); return say(res, 409, "This meeting already has its recording."); }
      const type = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
      if (!isRecordingType(type)) { drain(); return say(res, 415, "That file is not a recording. Use an audio or video file (MP3, M4A, WAV, MP4…)."); }
      const length = Number(req.headers["content-length"]);
      const max = deps.maxBytes ?? maxUploadBytes();
      if (!Number.isInteger(length) || length <= 0) { drain(); return say(res, 411, "The upload did not say how big the file is."); }
      if (length > max) { drain(); return say(res, 413, `That recording is too big (the most is ${Math.round(max / 1048576)} MB). An audio-only file is much smaller than a video.`); }
      const io = deps.io || meetingIo();
      const key = await io.speechKey(wsId);
      if (!key) { drain(); return say(res, 400, "Recordings can't be turned into text yet: no speech-to-text key is set up. An owner or admin can add one in Settings → AI Features."); }
      if (key.source === "platform") {
        const u = await (await import("./quota")).speechUsage(wsId);
        if (u.left <= 0) { drain(); return say(res, 429, `This workspace has used its ${u.cap.toLocaleString("en-US")} meeting minutes for this month.`); }
      }
      // never pass on more than was announced
      let seen = 0;
      const counted = new Transform({ transform(chunk, _enc, cb) { seen += chunk.length; if (seen > length) cb(new Error("The upload was bigger than it said.")); else cb(null, chunk); } });
      req.on("error", (e) => counted.destroy(e as Error));
      req.on("aborted", () => counted.destroy(new Error("The upload was interrupted.")));
      req.pipe(counted);
      const name = String(req.query.name || "").slice(0, 200) || "recording";
      const fileId = await io.putAudio({ wsId, userId: user.id }, name, counted, type === "application/octet-stream" ? "audio/mpeg" : type, length);
      if (seen !== length) {
        await io.removeAudio(wsId, fileId).catch(() => undefined);
        return say(res, 400, "The upload was interrupted. Try again.");
      }
      await store.setMeeting(user.id, id, { audioFile: fileId, audioType: type.slice(0, 80), error: null });
      (deps.kick || kickMeetings)();
      res.json({ ok: true });
    } catch (e) {
      const m = String((e as any)?.message || e).slice(0, 240);
      console.error("[meetings] upload failed:", m);
      // a storage-room message is written for the person; anything else is kept short
      say(res, /storage|interrupted|bigger/i.test(m) ? 400 : 502, /storage|interrupted|bigger/i.test(m) ? m : "The recording could not be stored. Try again.");
    }
  });

  app.get("/api/meetings/:id/audio", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      const user = await sdk.authenticateRequest(req).catch(() => null);
      if (!user) { res.status(401).type("text/plain").send("Sign in to play this recording."); return; }
      const id = Number(req.params.id);
      const row = Number.isInteger(id) && id > 0 ? await store.getMeeting(user.id, id) : null;
      if (!row || row.deletedAt || !row.audioFile || !row.keepAudio) { res.status(404).type("text/plain").send("Recording not found."); return; }
      const { wsIdOf } = await import("./workspace");
      const f = await (deps.io || meetingIo()).openAudio(Number(await wsIdOf(user as any)) || 0, row.audioFile);
      if (f.kind === "missing") { res.status(404).type("text/plain").send("Recording not found."); return; }
      if (f.kind === "redirect") { res.redirect(307, f.url); return; }
      const type = isRecordingType(String(row.audioType || "")) && row.audioType !== "application/octet-stream" ? String(row.audioType) : "audio/mpeg";
      res.setHeader("Content-Type", type);
      res.setHeader("Content-Disposition", "inline");
      if (f.length) res.setHeader("Content-Length", String(f.length));
      f.body.on("error", () => { try { res.destroy(); } catch { /* gone */ } });
      f.body.pipe(res);
    } catch (e) {
      console.error("[meetings] could not play a recording:", String((e as any)?.message || e).slice(0, 200));
      if (!res.headersSent) res.status(502).type("text/plain").send("Storage error.");
    }
  });
}
