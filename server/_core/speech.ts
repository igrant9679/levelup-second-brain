/**
 * Speech to text (build -347): turning a meeting recording into a transcript with Deepgram.
 * The only code that talks to Deepgram.
 *
 * WHOSE KEY (same order as the AI keys, owner's decision 2026-12-21):
 *   1. the workspace's own Deepgram key (workspace_settings `aiKey_deepgram`) — not limited;
 *   2. LevelUp's shared key (system_settings `platformAiKey_deepgram`, set by the platform operator)
 *      — every minute is counted against the workspace's monthly allowance (quota.ts speech*).
 * Both are encrypted at rest by the existing `aiKey_` / `platformAiKey_` rules and are never
 * returned to a browser (only a masked hint). Deepgram is NOT a chat provider: it is deliberately
 * not in workspaceAI.ts PROVIDERS.
 *
 * DEEPGRAM_API_BASE is for tests and the local playground only, and is honoured only when it
 * points at this machine, so a stray setting can never send a key anywhere else.
 */
import { Readable } from "node:stream";
import { getSystemSetting } from "../db";

export const SPEECH_WS_KEY = "aiKey_deepgram";
export const SPEECH_PLATFORM_KEY = "platformAiKey_deepgram";
export const SPEECH_MODEL = "nova-3";

export type SpeechKey = { key: string; source: "workspace" | "platform" };
export type Segment = { t: number; end: number; speaker: string; text: string };
export type Transcribed = { segments: Segment[]; durationSec: number; language: string };

function apiBase(): string {
  const o = String(process.env.DEEPGRAM_API_BASE || "").trim();
  if (o) {
    try {
      const u = new URL(o);
      if (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]") return o.replace(/\/+$/, "");
    } catch { /* fall through */ }
  }
  return "https://api.deepgram.com";
}

const clean = (v: unknown) => String(v ?? "").trim();

export async function platformSpeechKey(): Promise<string> {
  try { return clean(await getSystemSetting(SPEECH_PLATFORM_KEY)); } catch { return ""; }
}

/** The key that turns this workspace's recordings into text, or null when there is none. */
export async function resolveSpeechKey(wsId: number | null | undefined): Promise<SpeechKey | null> {
  const n = Number(wsId);
  if (Number.isInteger(n) && n > 0) {
    try {
      const { getWorkspaceSetting } = await import("./workspace");
      const own = clean(await getWorkspaceSetting(n, SPEECH_WS_KEY));
      if (own) return { key: own, source: "workspace" };
    } catch { /* fall through to the shared key */ }
  }
  const shared = await platformSpeechKey();
  return shared ? { key: shared, source: "platform" } : null;
}

/** "…abcd": enough to recognise a key, never enough to use it. */
export function maskSpeechKey(key: string | null | undefined): string {
  const k = clean(key);
  if (!k) return "";
  return k.length < 12 ? "…" : `…${k.slice(-4)}`;
}

/** Deepgram's own words for a failure, without anything of ours in it. */
export function speechError(status: number, body: string): string {
  let msg = "";
  try { const j = JSON.parse(body); msg = clean(j?.err_msg || j?.message || j?.error || j?.reason); } catch { msg = ""; }
  msg = msg.replace(/[\x00-\x1f]/g, " ").slice(0, 160);
  if (status === 401 || status === 403) return "Deepgram refused the key (it is wrong, was removed, or has no permission to transcribe)." + (msg ? " " + msg : "");
  if (status === 402) return "The Deepgram account has no credit left." + (msg ? " " + msg : "");
  if (status === 429) return "Deepgram is busy (too many requests). Try again in a minute.";
  if (status === 400) return "Deepgram could not read this file" + (msg ? ": " + msg : ". Try an MP3, M4A, WAV or MP4 file.");
  if (status >= 500) return "Deepgram is not available right now. Try again in a few minutes.";
  return `Deepgram answered ${status}` + (msg ? ": " + msg : ".");
}

/** Is this key usable? `valid: null` = Deepgram could not be reached, so nobody knows. */
export async function checkSpeechKey(key: string): Promise<{ valid: boolean | null; error?: string }> {
  const k = clean(key);
  if (!k) return { valid: false, error: "No key." };
  try {
    const r = await fetch(apiBase() + "/v1/projects", { headers: { Authorization: `Token ${k}` }, signal: AbortSignal.timeout(12_000) });
    if (r.ok) return { valid: true };
    const body = await r.text().catch(() => "");
    if (r.status === 401 || r.status === 403) return { valid: false, error: speechError(r.status, body) };
    return { valid: null, error: speechError(r.status, body) };
  } catch {
    return { valid: null, error: "Deepgram could not be reached to check the key." };
  }
}

const speakerName = (n: unknown) => `Speaker ${Number.isFinite(Number(n)) ? Number(n) + 1 : 1}`;

/** Deepgram's answer → who said what, in order. Pure. */
export function segmentsFrom(json: any): Transcribed {
  const durationSec = Math.max(0, Math.round(Number(json?.metadata?.duration) || 0));
  const ch = json?.results?.channels?.[0];
  const language = clean(ch?.detected_language || json?.results?.channels?.[0]?.alternatives?.[0]?.languages?.[0] || "");
  const out: Segment[] = [];
  const utts: any[] = Array.isArray(json?.results?.utterances) ? json.results.utterances : [];
  for (const u of utts) {
    const text = clean(u?.transcript);
    if (!text) continue;
    const speaker = speakerName(u?.speaker);
    const last = out[out.length - 1];
    // the same person carrying straight on is one turn, not a line per breath
    if (last && last.speaker === speaker && Number(u?.start) - last.end < 2 && last.text.length < 900) {
      last.text += " " + text; last.end = Number(u?.end) || last.end;
    } else {
      out.push({ t: Math.max(0, Number(u?.start) || 0), end: Math.max(0, Number(u?.end) || 0), speaker, text });
    }
  }
  if (!out.length) {
    const text = clean(ch?.alternatives?.[0]?.transcript);
    if (text) out.push({ t: 0, end: durationSec, speaker: "Speaker 1", text });
  }
  return { segments: out, durationSec, language };
}

/**
 * Send a recording to Deepgram and get the transcript back. The body is streamed, so a long
 * recording is never held in memory. Throws an Error whose message is safe to show the person.
 */
export async function transcribeStream(key: string, body: NodeJS.ReadableStream | AsyncIterable<any>, contentType: string, opts: { length?: number; timeoutMs?: number } = {}): Promise<Transcribed> {
  const q = new URLSearchParams({ model: SPEECH_MODEL, smart_format: "true", punctuate: "true", diarize: "true", utterances: "true", detect_language: "true" });
  const headers: Record<string, string> = { Authorization: `Token ${clean(key)}`, "Content-Type": contentType || "application/octet-stream" };
  if (opts.length && opts.length > 0) headers["Content-Length"] = String(opts.length);
  const web = Readable.toWeb(body instanceof Readable ? body : Readable.from(body as any)) as any;
  let r: Response;
  try {
    r = await fetch(apiBase() + "/v1/listen?" + q.toString(), {
      method: "POST", headers, body: web, signal: AbortSignal.timeout(opts.timeoutMs ?? 30 * 60_000),
      // a streamed request body needs this in Node's fetch
      duplex: "half",
    } as any);
  } catch (e) {
    const name = String((e as any)?.name || "");
    throw new Error(name === "TimeoutError" || name === "AbortError" ? "Turning the recording into text took too long and was stopped. Try again, or use a shorter recording." : "Deepgram could not be reached. Try again in a few minutes.");
  }
  const text = await r.text().catch(() => "");
  if (!r.ok) throw new Error(speechError(r.status, text));
  let json: any = null;
  try { json = JSON.parse(text); } catch { throw new Error("Deepgram's answer could not be read. Try again."); }
  const out = segmentsFrom(json);
  if (!out.segments.length) throw new Error("No speech was found in this recording.");
  return out;
}

/** What a minute costs on LevelUp's key, for the spending page (an estimate; SPEECH_USD_PER_MINUTE overrides). */
export function speechUsdPerMinute(): number {
  const v = Number(process.env.SPEECH_USD_PER_MINUTE);
  return Number.isFinite(v) && v >= 0 ? v : 0.0058;
}
