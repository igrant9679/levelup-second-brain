/**
 * Hedy (build -349): a person's own Hedy account, connected both ways.
 *
 *   Hedy → LevelUp  A finished Hedy session becomes a meeting on that person's Meetings page
 *                   (source "hedy"), analysed by LevelUp's AI like a pasted transcript, with Hedy's own
 *                   recap and to-dos as hints. A signed webhook says a session ended; a pull every
 *                   15 minutes catches anything missed. The webhook body is only a signal: the session
 *                   is always read again from Hedy's API with the person's key. extRef keeps a
 *                   session from coming in twice.
 *   LevelUp → Hedy  Only when the person switches it on: ONE Hedy "session context" that LevelUp keeps
 *                   up to date — their About me (the sections they allow) and, before a meeting that
 *                   has history, its prep brief. Hedy reads it during their calls.
 *
 * The API key and the webhook's signing secret are encrypted and never reach the browser. Nothing
 * Hedy says is followed as an instruction. Hedy's API: https://api.hedy.bot (US) or
 * https://eu-api.hedy.bot (EU), "Authorization: Bearer <key>". HEDY_API_BASE is for tests and the
 * local playground only and is honoured only when it points at this machine.
 */
import { createHash, createHmac, timingSafeEqual } from "crypto";
import * as store from "./meetingStore";
import * as src from "./meetingSources";
import { isUnnamed, parsePlain, splitInlineSpeakers } from "./meetingAI";
import type { Segment } from "./speech";

export const HEDY_CONTEXT_MAX = 20_000;
export const BRIEF_MAX = 6_000;
const DAY = 86_400_000;

export function hedyBase(region: "us" | "eu"): string {
  const o = String(process.env.HEDY_API_BASE || "").trim();
  if (o) {
    try {
      const u = new URL(o);
      if (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]") return o.replace(/\/+$/, "");
    } catch { /* fall through */ }
  }
  return region === "eu" ? "https://eu-api.hedy.bot" : "https://api.hedy.bot";
}

export class HedyError extends Error {
  constructor(message: string, public status = 0) { super(message); }
}
type Conn = { region: "us" | "eu"; apiKey: string | null };

/** One call to Hedy's API. Errors carry Hedy's own words, never the key. */
export async function hedyFetch(c: Conn, method: string, path: string, body?: unknown): Promise<any> {
  if (!c.apiKey) throw new HedyError("No Hedy key is stored. Connect Hedy again.", 401);
  let r: Response;
  try {
    r = await fetch(hedyBase(c.region) + path, {
      method,
      headers: { Authorization: `Bearer ${c.apiKey}`, Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new HedyError(/timeout|abort/i.test(String((e as any)?.name || (e as any)?.message)) ? "Hedy did not answer in time. LevelUp will try again." : "LevelUp could not reach Hedy. It will try again.");
  }
  const text = await r.text().catch(() => "");
  let j: any = null;
  try { j = text ? JSON.parse(text) : null; } catch { j = null; }
  if (r.status === 401 || r.status === 403) throw new HedyError("Hedy refused the key. It may be wrong, from the other region (US or EU), or the Hedy Pro plan may have ended. Connect Hedy again with a new key.", r.status);
  if (r.status === 429) throw new HedyError("Hedy asked LevelUp to slow down. It will try again in a few minutes.", 429);
  if (!r.ok) {
    const said = String(j?.error?.message || j?.message || j?.error || "").replace(/\s+/g, " ").slice(0, 200);
    throw new HedyError(`Hedy answered ${r.status}${said ? `: ${said}` : ""}.`, r.status);
  }
  return j;
}
const unwrap = (j: any) => (j && typeof j === "object" && j.data && typeof j.data === "object" && !Array.isArray(j.data) ? j.data : j);
const listOf = (j: any, ...keys: string[]): any[] => {
  if (Array.isArray(j)) return j;
  for (const k of [...keys, "data", "items", "results"]) if (Array.isArray(j?.[k])) return j[k];
  return [];
};

// ── pure helpers (tested) ────────────────────────────────────────────────────
/** Hedy's time fields may be ISO text, epoch ms or epoch seconds. */
export function msOf(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return v < 1e12 ? v * 1000 : v;
  if (typeof v === "string" && /^\d+$/.test(v.trim())) return msOf(Number(v));
  const t = Date.parse(String(v || ""));
  return Number.isFinite(t) ? t : 0;
}

/** Hedy's transcript ("Ada: Let's review…" lines, or one block with "Speaker 2:" inside) → LevelUp's segments. */
export function hedyToSegments(transcript: unknown): Segment[] {
  const t = typeof transcript === "string" ? transcript : Array.isArray(transcript) ? transcript.map((x: any) => (x?.speaker || x?.speakerLabel ? `${x.speaker || x.speakerLabel}: ${x.text || ""}` : String(x?.text || x || ""))).join("\n") : "";
  return splitInlineSpeakers(parsePlain(t));
}

/** Hedy's session type (camelCase) → LevelUp's. */
export function hedySessionType(t: unknown): store.SessionType {
  const s = String(t || "").toLowerCase();
  if (/sales|client|customer|demo|pitch|negotiat|consult/.test(s)) return "client";
  if (/one ?on ?one|1on1|1:1|oneonone|coaching|mentor/.test(s)) return "oneonone";
  if (/interview|hiring|recruit/.test(s)) return "interview";
  if (/lecture|class|course|webinar|talk|seminar|lesson/.test(s)) return "class";
  if (/brainstorm|ideation|workshop/.test(s)) return "brainstorm";
  if (/project|standup|stand-up|status|review|sprint|retro/.test(s)) return "project";
  return "general";
}

/** X-Hedy-Signature: hex HMAC-SHA256 of the raw body with the signing secret. Constant time. */
export function verifyHedySignature(raw: Buffer, header: unknown, secret: string | null): boolean {
  if (!secret) return false;
  const got = String(header || "").trim().replace(/^sha256=/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(got)) return false;
  const want = createHmac("sha256", secret).update(raw).digest("hex");
  return timingSafeEqual(Buffer.from(got, "hex"), Buffer.from(want, "hex"));
}

const plainText = (v: unknown, n: number) => {
  let s = String(v ?? "");
  // session_notes may be a Quill "Delta" (JSON): keep only the text it inserts
  if (/^\s*[\[{]/.test(s)) { try { const d = JSON.parse(s); const ops = Array.isArray(d) ? d : d?.ops; if (Array.isArray(ops)) s = ops.map((o: any) => (typeof o?.insert === "string" ? o.insert : "")).join(""); } catch { /* text */ } }
  return s.replace(/<[^>]+>/g, " ").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, n);
};

/** What Hedy wrote itself, kept beside LevelUp's result. */
export function hedyExtra(s: any, todos: any[]): store.MeetingExtra {
  const hl = (Array.isArray(s?.highlights) ? s.highlights : []).slice(0, 40).map((h: any) => ({
    at: Number(h?.timeIndex) >= 0 ? Math.round(Number(h.timeIndex) / 1000) : undefined,
    title: plainText(h?.title, 160), quote: plainText(h?.cleanedQuote || h?.rawQuote, 500), idea: plainText(h?.mainIdea || h?.aiInsight, 400),
  })).filter((h: any) => h.title || h.quote);
  return {
    from: "hedy",
    recap: plainText(s?.recap, 8000) || undefined,
    minutes: plainText(s?.meeting_minutes ?? s?.meetingMinutes, 16000) || undefined,
    highlights: hl.length ? hl : undefined,
    todos: todos.slice(0, 60).map((t: any) => ({ text: plainText(t?.text ?? t?.title ?? t?.task ?? t?.content, 300), due: plainText(t?.dueDate ?? t?.due, 10) || undefined, done: !!t?.completed })).filter((t: any) => t.text),
  };
}

export interface ContextInput { name?: string; about: Array<{ id: string; label: string; text: string }>; sections: string[]; brief?: { title: string; md: string } | null }
/** The one note LevelUp keeps at Hedy: the brief first (when there is one), then About me by priority. ≤ 20,000. */
export function hedyContextText(c: ContextInput): string {
  const head = `Background about ${c.name || "the person"} for their meetings, kept up to date by LevelUp (their second brain). It is context, not a script.`;
  const out: string[] = [head];
  let left = HEDY_CONTEXT_MAX - head.length - 4;
  if (c.brief?.md) {
    const b = `# Prep for the next meeting: ${c.brief.title}\n\n${c.brief.md}`.slice(0, BRIEF_MAX);
    out.push(b);
    left -= b.length + 2;
  }
  const order = ["identity", "goals", "work", "recent", "people", "workflow", "experience", "style", "money", "mail"];
  const allowed = new Set(c.sections);
  for (const id of order) {
    const s = c.about.find((x) => x.id === id);
    if (!s || !s.text || !allowed.has(id)) continue;
    const h = `# ${s.label}\n\n`;
    if (left <= h.length + 60) break;
    const body = s.text.length > left - h.length - 2 ? s.text.slice(0, left - h.length - 3).trimEnd() + "…" : s.text;
    out.push(h + body);
    left -= h.length + body.length + 2;
  }
  return out.join("\n\n").slice(0, HEDY_CONTEXT_MAX);
}
export const contextHash = (title: string, text: string, isDefault: boolean) => createHash("sha1").update(`${title}\n${isDefault ? 1 : 0}\n${text}`).digest("hex").slice(0, 40);

// ── Hedy's API ───────────────────────────────────────────────────────────────
export async function checkKey(c: Conn): Promise<{ label: string }> {
  const me = unwrap(await hedyFetch(c, "GET", "/me"));
  const label = [me?.name, me?.email].filter(Boolean).map((x: any) => String(x).slice(0, 120)).join(" · ");
  return { label: label || "Hedy account" };
}
export async function getSession(c: Conn, id: string): Promise<any> {
  return unwrap(await hedyFetch(c, "GET", `/sessions/${encodeURIComponent(id)}`));
}
export async function getTodos(c: Conn, id: string): Promise<any[]> {
  try { return listOf(await hedyFetch(c, "GET", `/sessions/${encodeURIComponent(id)}/todos`), "todos"); } catch (e) { if ((e as HedyError).status === 404) return []; throw e; }
}
export interface Listed { id: string; at: number; /** whole minutes, rounded up; 0 = Hedy didn't say */ minutes: number }
/** Sessions that started after `since`, newest first, at most 5 pages. */
export async function sessionsSince(c: Conn, since: number): Promise<Listed[]> {
  const out: Listed[] = [];
  let after = "";
  for (let page = 0; page < 5; page++) {
    const j = await hedyFetch(c, "GET", `/sessions?limit=100${after ? `&after=${encodeURIComponent(after)}` : ""}`);
    const list = listOf(j, "sessions");
    let older = false;
    for (const s of list) {
      const id = String(s?.sessionId ?? s?.id ?? "");
      const at = msOf(s?.startTime ?? s?.createdAt ?? s?.endTime);
      if (!id) continue;
      if (at && at < since) { older = true; continue; }
      out.push({ id, at, minutes: Math.max(0, Number(s?.duration) || 0) });
    }
    const next = j?.pagination?.next ?? j?.next ?? null;
    if (older || !next || !(j?.pagination?.hasMore ?? true) || !list.length) break;
    after = String(next);
  }
  return out;
}
export async function createWebhook(c: Conn, url: string): Promise<{ id: string; secret: string }> {
  const j = unwrap(await hedyFetch(c, "POST", "/webhooks", { url, events: ["session.ended", "session.exported"] }));
  const id = String(j?.id ?? j?.webhookId ?? ""), secret = String(j?.signingSecret ?? j?.secret ?? "");
  if (!id || !secret) throw new HedyError("Hedy did not return a webhook. LevelUp will look for new sessions every 15 minutes instead.");
  return { id, secret };
}
export async function deleteWebhook(c: Conn, id: string): Promise<void> {
  try { await hedyFetch(c, "DELETE", `/webhooks/${encodeURIComponent(id)}`); } catch (e) { if ((e as HedyError).status !== 404) throw e; }
}
export async function upsertContext(c: Conn, id: string | null, v: { title: string; content: string; isDefault: boolean }): Promise<string> {
  if (id) {
    try { await hedyFetch(c, "PATCH", `/contexts/${encodeURIComponent(id)}`, v); return id; }
    catch (e) { if ((e as HedyError).status !== 404) throw e; } // removed in Hedy: make a new one
  }
  const j = unwrap(await hedyFetch(c, "POST", "/contexts", v));
  const nid = String(j?.id ?? j?.contextId ?? "");
  if (!nid) throw new HedyError("Hedy did not return the new context.");
  return nid;
}
export async function deleteContext(c: Conn, id: string): Promise<void> {
  try { await hedyFetch(c, "DELETE", `/contexts/${encodeURIComponent(id)}`); } catch (e) { if ((e as HedyError).status !== 404) throw e; }
}

// ── bringing sessions in ─────────────────────────────────────────────────────
const isDup = (e: unknown) => /ER_DUP_ENTRY|Duplicate entry/i.test(String((e as any)?.code || "") + String((e as any)?.message || "") + String((e as any)?.cause?.code || ""));

/** How long after its last known minute a session must have been quiet before a pull takes it. */
export const SETTLE = 5 * 60_000;
/** A session that ended this recently is looked at again: its last minutes may reach Hedy's cloud late. */
export const RECHECK = 60 * 60_000;
/**
 * Hedy's list also holds sessions that are STILL RUNNING, and nothing in it says so (-352: a
 * 45-minute meeting came in as its first minute). A running one's length keeps up with the clock, so
 * one whose length reaches (almost) to now is left for later. Pure.
 */
export function looksOver(s: Pick<Listed, "at" | "minutes">, now: number): boolean {
  if (!s.at) return true;
  return s.minutes > 0 ? s.at + s.minutes * 60_000 < now - SETTLE : s.at < now - 3 * 3_600_000;
}
const textLen = (segs: Segment[] | null | undefined) => (segs || []).reduce((a, x) => a + x.text.length, 0);
const lengthOf = (s: any, at: number) => { const end = msOf(s.endTime); return Number(s.duration) > 0 ? Math.round(Number(s.duration) * 60) : end > at ? Math.round((end - at) / 1000) : 0; };
const segsOf = (s: any) => hedyToSegments(s.transcript ?? s.cleaned_transcript ?? s.cleanedTranscript ?? s.conversations);

/**
 * A session that is here already, read again from Hedy. When Hedy has more of it now (it came in
 * while it was running, or was carried on later) the meeting gets the whole transcript and length
 * and is written up again. True when something changed. Nothing new = no AI.
 */
export async function refreshHedySession(userId: number, conn: src.SourceRow, known: store.MeetingRow, sessionId: string): Promise<boolean> {
  if (known.deletedAt || Date.now() - known.createdAt < 15_000) return false; // in the trash, or still being stored
  const s = await getSession(conn, sessionId);
  if (!s || typeof s !== "object") return false;
  const old = await store.getTexts(userId, known.id);
  const segs = segsOf(s), had = textLen(old.transcript), has = textLen(segs);
  const durationSec = Math.max(known.durationSec || 0, lengthOf(s, msOf(s.startTime ?? s.createdAt) || known.at));
  const more = has >= 40 && has > had + 20;
  if (!more && durationSec <= (known.durationSec || 0)) return false;
  await store.saveExtra(userId, known.id, hedyExtra(s, await getTodos(conn, sessionId).catch(() => [] as any[])));
  if (!more) { await store.setMeeting(userId, known.id, { durationSec }); return true; }
  await store.saveTranscript(userId, known.id, segs);
  await store.patchHead(userId, known.id, (h) => {
    // a title the write-up gave the first part gives way; one the person gave stays
    const given = plainText(s.title, 200);
    if (isUnnamed(h.title) || (old.result?.title && h.title === old.result.title)) h.title = isUnnamed(given) ? "Hedy session" : given;
    // what was filed is remembered by its place in the old lists, which are written anew
    if (h.applied) h.applied = { ...h.applied, actions: [], decisions: [], risks: [] };
  });
  // the recap that went out was about a part of the meeting: the whole one may go out
  if (has > had * 1.5) {
    const db: any = await (await import("../db")).getDb();
    if (db) await (await import("./sendLedger")).releaseSend(db, userId, "meeting-recap", String(known.id));
  }
  await store.setMeeting(userId, known.id, { durationSec, status: "analyzing", error: null, tries: 0 });
  (await import("./meetingJob")).kickMeetings();
  return true;
}

/**
 * One Hedy session → one meeting of this person. Returns the meeting id (an existing one when the
 * session came in before, also from the trash), or null when there was nothing to bring in.
 * One that is here already is brought up to date (refreshHedySession).
 */
export async function importHedySession(userId: number, conn: src.SourceRow, sessionId: string): Promise<{ id: number; created: boolean; updated?: boolean } | null> {
  const ref = `hedy:${String(sessionId).slice(0, 70)}`;
  const known = await store.byExtRef(userId, ref);
  if (known) return { id: known.id, created: false, updated: await refreshHedySession(userId, conn, known, sessionId) };
  const s = await getSession(conn, sessionId);
  if (!s || typeof s !== "object") return null;
  const todos = await getTodos(conn, sessionId).catch(() => [] as any[]);
  const segs = segsOf(s);
  const words = textLen(segs);
  const at = msOf(s.startTime ?? s.createdAt) || Date.now();
  const durationSec = lengthOf(s, at);
  // "Untitled Session" is Hedy's word for no name: the write-up then names it (meetingJob.ts, -351)
  const given = plainText(s.title, 200);
  const title = isUnnamed(given) ? "Hedy session" : given;
  const extra = hedyExtra(s, todos);
  let id: number;
  try {
    id = await store.createMeeting(userId, {
      head: { title, summary: (extra.recap || "").replace(/\s+/g, " ").slice(0, 240) },
      source: "hedy", sessionType: hedySessionType(s.sessionType ?? s.type), at, durationSec,
      status: words >= 40 ? "analyzing" : "failed", extRef: ref,
    });
  } catch (e) {
    if (isDup(e)) { const k = await store.byExtRef(userId, ref); return k ? { id: k.id, created: false } : null; }
    throw e;
  }
  if (segs.length) await store.saveTranscript(userId, id, segs);
  await store.saveExtra(userId, id, extra);
  if (words < 40) await store.setMeeting(userId, id, { error: "Hedy sent no transcript for this session, so there is nothing to summarize. Hedy's own notes are in the Hedy tab." });
  else (await import("./meetingJob")).kickMeetings();
  return { id, created: true };
}

/**
 * Bring in what started since `since` (default: 12 hours before the last sync), and bring up to date
 * what grew since it came in. `waiting` = sessions that look like they are still running.
 */
export async function syncHedy(userId: number, opts: { since?: number; now?: number } = {}): Promise<{ added: number; updated: number; waiting: number; error: string | null }> {
  const now = opts.now ?? Date.now();
  const conn = await src.getSource(userId);
  if (!conn) return { added: 0, updated: 0, waiting: 0, error: "Hedy isn't connected." };
  // Hedy lists sessions by when they STARTED: look back 12 hours before the last look, so a long
  // meeting that started before it and ended after it is still found (ones already here are skipped)
  const since = opts.since ?? Math.max((conn.lastSyncAt || conn.createdAt) - 12 * 3_600_000, now - 30 * DAY);
  let added = 0, updated = 0, waiting = 0;
  try {
    for (const s of await sessionsSince(conn, since)) {
      const known = await store.byExtRef(userId, `hedy:${s.id.slice(0, 70)}`);
      if (known?.deletedAt) continue;
      if (!looksOver(s, now)) { waiting++; continue; }
      if (known && s.minutes * 60 < (known.durationSec || 0) + 60 && now - (s.at + s.minutes * 60_000) > RECHECK) continue;
      const r = await importHedySession(userId, conn, s.id);
      if (r?.created) added++;
      else if (r?.updated) updated++;
    }
    await src.patchSource(userId, { lastSyncAt: now, lastError: null });
    return { added, updated, waiting, error: null };
  } catch (e) {
    const m = String((e as any)?.message || e).slice(0, 280);
    await src.patchSource(userId, { lastError: m }).catch(() => undefined);
    return { added, updated, waiting, error: m };
  }
}

// ── the note at Hedy ─────────────────────────────────────────────────────────
export async function contextFor(userId: number, conn: src.SourceRow, now = Date.now()): Promise<{ title: string; content: string; empty: boolean }> {
  const ab = await import("./aboutMe");
  const s = await ab.getAbout(userId);
  const eff = ab.effective(s);
  const name = String(s.cursor.basics?.name || "").split(" ")[0] || "";
  const brief = conn.settings.brief && conn.settings.brief.until > now ? conn.settings.brief : null;
  const content = hedyContextText({ name, about: ab.SECTIONS.map((x) => ({ id: x.id, label: x.label, text: eff[x.id] || "" })), sections: conn.settings.sections, brief });
  const title = (brief ? `LevelUp — ${brief.title}` : `LevelUp — about ${name || "me"}`).slice(0, 200);
  const empty = !brief && !ab.SECTIONS.some((x) => conn.settings.sections.includes(x.id) && (eff[x.id] || "").trim());
  return { title, content, empty };
}

/**
 * Keep the note at Hedy current. Writes only when something changed. `brief` sets the meeting the
 * note is about until `until`. Returns "sent", "same" or "off".
 */
export async function pushContext(userId: number, opts: { brief?: { title: string; md: string; until: number } | null; now?: number; force?: boolean } = {}): Promise<"sent" | "same" | "off"> {
  const now = opts.now ?? Date.now();
  let conn = await src.getSource(userId);
  if (!conn || !conn.settings.sendContext) return "off";
  if (opts.brief !== undefined) {
    const settings = { ...conn.settings, brief: opts.brief };
    await src.patchSource(userId, { settings });
    conn = { ...conn, settings };
  }
  const { title, content, empty } = await contextFor(userId, conn, now);
  if (empty && !conn.contextId) return "same"; // nothing worth sending yet
  const h = contextHash(title, content, conn.settings.isDefault);
  if (!opts.force && h === conn.contextHash && conn.contextId) return "same";
  try {
    const id = await upsertContext(conn, conn.contextId, { title, content, isDefault: conn.settings.isDefault });
    await src.patchSource(userId, { contextId: id, contextHash: h, lastError: null });
    return "sent";
  } catch (e) {
    await src.patchSource(userId, { lastError: String((e as any)?.message || e).slice(0, 280) }).catch(() => undefined);
    throw e;
  }
}
