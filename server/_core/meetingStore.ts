/**
 * Meetings in the database (build -347). Every function takes the member's id and touches only
 * that member's rows: a meeting is private to the person who added it, like copied mail, and is
 * never read through the workspace. What was said and what LevelUp made of it is encrypted by the
 * schema's sealedJson columns.
 *
 *   status   queued → (transcribing →) analyzing → ready, or failed (with a message for the person)
 *   source   paste | file (a transcript file) | audio (a recording) | hedy (a Hedy session, -349)
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { getDb } from "../db";
import { meetingTexts, meetings } from "../../drizzle/schema";
import type { Segment } from "./speech";

export type MeetingStatus = "queued" | "transcribing" | "analyzing" | "ready" | "failed";
export type MeetingSource = "paste" | "file" | "audio" | "hedy";
export const SESSION_TYPES = ["general", "client", "oneonone", "project", "interview", "class", "brainstorm"] as const;
export type SessionType = (typeof SESSION_TYPES)[number];

export interface EventRef { id: string; title: string; date: string }
export interface Applied { noteId?: number | string | null; taskIds?: Array<number | string>; pmIds?: string[]; draftId?: number | null; actions?: number[]; decisions?: number[]; risks?: number[]; at?: number }
export interface MeetingHead {
  title: string;
  attendees?: string[];
  eventRef?: EventRef | null;
  projectId?: number | string | null;
  /** "Speaker 1" → the name the person gave */
  speakers?: Record<string, string>;
  language?: string;
  fileName?: string;
  /** the first lines of the summary, for the list */
  summary?: string;
  applied?: Applied;
}
export interface ActionItem { title: string; owner?: string; due?: string; notes?: string }
export interface MeetingResult {
  title?: string;
  summary: string;
  keyPoints: string[];
  decisions: Array<{ text: string; by?: string }>;
  actions: ActionItem[];
  risks: Array<{ text: string }>;
  questions: string[];
  minutes: string;
  followUp: { subject: string; body: string };
}
export interface MeetingRow {
  id: number; userId: number; status: MeetingStatus; source: MeetingSource; sessionType: string; at: number;
  durationSec: number; minutes: number; keepAudio: number; audioFile: string | null; audioType: string | null;
  tries: number; error: string | null; head: MeetingHead | null; createdAt: number; updatedAt: number; deletedAt: number | null;
  /** where an imported meeting came from, e.g. "hedy:<sessionId>" (-349) */
  extRef?: string | null;
}
/** What an outside recorder wrote itself (-349): shown beside LevelUp's result, and given to the AI as hints. */
export interface MeetingExtra { from: string; recap?: string; minutes?: string; highlights?: Array<{ at?: number; title?: string; quote?: string; idea?: string }>; todos?: Array<{ text: string; due?: string; done?: boolean }> }

export const TRASH_DAYS = 30;
export const MAX_TRIES = 3;
const DAY = 86_400_000;

async function need(): Promise<any> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}
const affected = (r: any) => Number(r?.[0]?.affectedRows ?? r?.affectedRows ?? 0);

/** The member's meetings, newest first, without the transcripts. */
export async function listMeetings(userId: number, opts: { trash?: boolean } = {}): Promise<MeetingRow[]> {
  const db = await need();
  return db.select().from(meetings)
    .where(and(eq(meetings.userId, userId), opts.trash ? isNotNull(meetings.deletedAt) : isNull(meetings.deletedAt)))
    .orderBy(desc(meetings.at), desc(meetings.id)).limit(500);
}

/** A short mark that changes when any of the member's meetings does (-350): the open app asks for it
 *  every few minutes and reads the list again only when it is different. */
export async function meetingsStamp(userId: number): Promise<string> {
  const db = await need();
  const [r] = await db.select({ n: sql<number>`count(*)`, u: sql<number>`max(${meetings.updatedAt})` }).from(meetings)
    .where(and(eq(meetings.userId, userId), isNull(meetings.deletedAt)));
  return `${Number(r?.n) || 0}:${Number(r?.u) || 0}`;
}

export async function getMeeting(userId: number, id: number): Promise<MeetingRow | null> {
  const db = await need();
  const [row] = await db.select().from(meetings).where(and(eq(meetings.userId, userId), eq(meetings.id, id))).limit(1);
  return row || null;
}

export async function getTexts(userId: number, id: number): Promise<{ transcript: Segment[] | null; result: MeetingResult | null; extra: MeetingExtra | null }> {
  const db = await need();
  const [row] = await db.select().from(meetingTexts).where(and(eq(meetingTexts.userId, userId), eq(meetingTexts.meetingId, id))).limit(1);
  return { transcript: Array.isArray(row?.transcript) ? row.transcript : null, result: row?.result && typeof row.result === "object" ? row.result : null, extra: row?.extra && typeof row.extra === "object" ? row.extra : null };
}

/** The texts of several of the member's meetings at once (-356): id → transcript and result. */
export async function getTextsOf(userId: number, ids: number[]): Promise<Map<number, { transcript: Segment[] | null; result: MeetingResult | null }>> {
  const out = new Map<number, { transcript: Segment[] | null; result: MeetingResult | null }>();
  if (!ids.length) return out;
  const db = await need();
  const rows = await db.select({ id: meetingTexts.meetingId, transcript: meetingTexts.transcript, result: meetingTexts.result }).from(meetingTexts).where(and(eq(meetingTexts.userId, userId), inArray(meetingTexts.meetingId, ids)));
  for (const r of rows) out.set(Number(r.id), { transcript: Array.isArray(r.transcript) ? r.transcript : null, result: r.result && typeof r.result === "object" ? r.result : null });
  return out;
}

/** One of the member's meetings by where it came from ("hedy:<sessionId>"), trashed ones included. */
export async function byExtRef(userId: number, extRef: string): Promise<MeetingRow | null> {
  const db = await need();
  const [row] = await db.select().from(meetings).where(and(eq(meetings.userId, userId), eq(meetings.extRef, extRef))).limit(1);
  return row || null;
}
export async function saveExtra(userId: number, id: number, extra: MeetingExtra | null): Promise<void> {
  const db = await need();
  await db.insert(meetingTexts).values({ meetingId: id, userId, extra }).onDuplicateKeyUpdate({ set: { extra } });
}

export async function createMeeting(userId: number, m: { head: MeetingHead; source: MeetingSource; sessionType: string; at: number; keepAudio?: boolean; status?: MeetingStatus; durationSec?: number; extRef?: string | null }, now = Date.now()): Promise<number> {
  const db = await need();
  const r: any = await db.insert(meetings).values({
    userId, status: m.status || "queued", source: m.source, sessionType: m.sessionType, at: m.at, durationSec: Math.max(0, Math.round(m.durationSec || 0)),
    keepAudio: m.keepAudio ? 1 : 0, head: m.head, createdAt: now, updatedAt: now, extRef: m.extRef ?? null,
  });
  return Number(r?.[0]?.insertId ?? r?.insertId);
}

/** Change stored fields of one of the member's meetings. True when it was theirs. */
export async function setMeeting(userId: number, id: number, set: Partial<Pick<MeetingRow, "status" | "sessionType" | "at" | "durationSec" | "minutes" | "keepAudio" | "audioFile" | "audioType" | "tries" | "error" | "head" | "deletedAt">>, now = Date.now()): Promise<boolean> {
  const db = await need();
  const v: Record<string, unknown> = { ...set, updatedAt: now };
  if (typeof v.error === "string") v.error = (v.error as string).slice(0, 300);
  return affected(await db.update(meetings).set(v).where(and(eq(meetings.userId, userId), eq(meetings.id, id)))) > 0;
}

/** Read, change and store the sealed head (title, people, links, what was filed). */
export async function patchHead(userId: number, id: number, fn: (h: MeetingHead) => MeetingHead | void): Promise<MeetingHead | null> {
  const row = await getMeeting(userId, id);
  if (!row) return null;
  const cur: MeetingHead = row.head && typeof row.head === "object" ? { ...row.head } : { title: "Meeting" };
  const next = fn(cur) || cur;
  await setMeeting(userId, id, { head: next });
  return next;
}

export async function saveTranscript(userId: number, id: number, transcript: Segment[]): Promise<void> {
  const db = await need();
  await db.insert(meetingTexts).values({ meetingId: id, userId, transcript }).onDuplicateKeyUpdate({ set: { transcript } });
}
export async function saveResult(userId: number, id: number, result: MeetingResult | null): Promise<void> {
  const db = await need();
  await db.insert(meetingTexts).values({ meetingId: id, userId, result }).onDuplicateKeyUpdate({ set: { result } });
}

export async function trashMeeting(userId: number, id: number, now = Date.now()): Promise<boolean> {
  return setMeeting(userId, id, { deletedAt: now }, now);
}
export async function restoreMeeting(userId: number, id: number): Promise<boolean> {
  return setMeeting(userId, id, { deletedAt: null });
}

/** Remove one of the member's meetings for good. Returns the recording's file id, if one is still stored. */
export async function purgeMeeting(userId: number, id: number): Promise<{ removed: boolean; audioFile: string | null }> {
  const db = await need();
  const row = await getMeeting(userId, id);
  if (!row) return { removed: false, audioFile: null };
  await db.delete(meetingTexts).where(and(eq(meetingTexts.userId, userId), eq(meetingTexts.meetingId, id)));
  await db.delete(meetings).where(and(eq(meetings.userId, userId), eq(meetings.id, id)));
  return { removed: true, audioFile: row.audioFile };
}

// ── the background job's reads (across members: ids and states only, no text is opened) ──────────
export type Waiting = { id: number; userId: number; status: MeetingStatus; source: MeetingSource };

/** Meetings with work left, oldest first. A recording still being uploaded (no file yet) is not ready. */
export async function waitingMeetings(limit = 20): Promise<Waiting[]> {
  const db = await need();
  // tenancy: background — which meetings have work left (ids and states only); each is then handled as its own member
  return db.select({ id: meetings.id, userId: meetings.userId, status: meetings.status, source: meetings.source }).from(meetings)
    .where(and(isNull(meetings.deletedAt), inArray(meetings.status, ["queued", "transcribing", "analyzing"]),
      or(ne(meetings.source, "audio"), isNotNull(meetings.audioFile), ne(meetings.status, "queued"))))
    .orderBy(asc(meetings.updatedAt)).limit(limit);
}

/** Uploads that never arrived: after a day they are marked failed so the page stops waiting. */
export async function failStaleUploads(now = Date.now()): Promise<number> {
  const db = await need();
  // tenancy: background — housekeeping by state and age only
  return affected(await db.update(meetings).set({ status: "failed", error: "The recording never finished uploading. Add it again.", updatedAt: now })
    .where(and(eq(meetings.status, "queued"), eq(meetings.source, "audio"), isNull(meetings.audioFile), lt(meetings.createdAt, now - DAY))));
}

/** Meetings in the trash for more than 30 days: who owns them and which recording to remove. */
export async function expiredTrash(now = Date.now(), limit = 200): Promise<Array<{ id: number; userId: number; audioFile: string | null }>> {
  const db = await need();
  // tenancy: background — the 30-day trash, by age only; each is then removed as its own member
  return db.select({ id: meetings.id, userId: meetings.userId, audioFile: meetings.audioFile }).from(meetings)
    .where(and(isNotNull(meetings.deletedAt), lt(meetings.deletedAt, now - TRASH_DAYS * DAY))).limit(limit);
}

/** How many of the member's meetings exist (not in the trash). */
export async function countMeetings(userId: number): Promise<number> {
  const db = await need();
  const [r] = await db.select({ n: sql<number>`count(*)` }).from(meetings).where(and(eq(meetings.userId, userId), isNull(meetings.deletedAt)));
  return Number(r?.n || 0);
}
