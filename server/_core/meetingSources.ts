/**
 * A member's own connections to outside meeting recorders (build -349: Hedy). One per member per
 * source. Every function takes the member's id and touches only that member's row, except the two
 * the webhook route and the background job need (by the webhook's random token; the list of
 * connected members), which say so. The API key and the signing secret are encrypted by the
 * schema's secretText columns and never leave the server.
 */
import { randomBytes } from "crypto";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db";
import { meetingSources } from "../../drizzle/schema";

export type SourceName = "hedy";
export interface SourceSettings {
  /** bring finished sessions in (default on) */
  import: boolean;
  /** keep a background note (About me + the next brief) at the recorder (default off) */
  sendContext: boolean;
  /** make that note the recorder's default for every session */
  isDefault: boolean;
  /** About me sections that may go (money and mail only when ticked) */
  sections: string[];
  /** the meeting the note is about right now, kept until it is over */
  brief?: { title: string; md: string; until: number } | null;
}
export const DEFAULT_SECTIONS = ["identity", "experience", "goals", "work", "people", "workflow", "recent", "style"];
export const DEFAULT_SETTINGS: SourceSettings = { import: true, sendContext: false, isDefault: false, sections: DEFAULT_SECTIONS, brief: null };

export interface SourceRow {
  id: number; userId: number; source: SourceName; region: "us" | "eu"; apiKey: string | null; hookId: string | null; hookSecret: string | null;
  hookToken: string; accountLabel: string | null; contextId: string | null; contextHash: string | null; settings: SourceSettings;
  lastSyncAt: number | null; lastError: string | null; createdAt: number; updatedAt: number;
}

async function need(): Promise<any> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return db;
}
function rowOf(r: any): SourceRow | null {
  if (!r) return null;
  let s: any = {};
  try { s = r.settings ? JSON.parse(String(r.settings)) : {}; } catch { s = {}; }
  return { ...r, region: r.region === "eu" ? "eu" : "us", settings: { ...DEFAULT_SETTINGS, ...(s && typeof s === "object" ? s : {}) } };
}
export const newHookToken = () => randomBytes(24).toString("base64url");

export async function getSource(userId: number, source: SourceName = "hedy"): Promise<SourceRow | null> {
  const db = await need();
  const [r] = await db.select().from(meetingSources).where(and(eq(meetingSources.userId, userId), eq(meetingSources.source, source))).limit(1);
  return rowOf(r);
}

/** Creates or replaces the member's connection. */
export async function saveSource(userId: number, v: { source?: SourceName; region: "us" | "eu"; apiKey: string; accountLabel: string | null; hookToken: string; hookId?: string | null; hookSecret?: string | null; settings?: SourceSettings }, now = Date.now()): Promise<void> {
  const db = await need();
  const row = {
    userId, source: v.source || "hedy", region: v.region, apiKey: v.apiKey, accountLabel: v.accountLabel, hookToken: v.hookToken,
    hookId: v.hookId ?? null, hookSecret: v.hookSecret ?? null, contextId: null, contextHash: null,
    settings: JSON.stringify(v.settings || DEFAULT_SETTINGS), lastSyncAt: now, lastError: null, createdAt: now, updatedAt: now,
  };
  const { userId: _u, source: _s, createdAt: _c, ...set } = row;
  await db.insert(meetingSources).values(row).onDuplicateKeyUpdate({ set });
}

export async function patchSource(userId: number, set: Partial<{ hookId: string | null; hookSecret: string | null; contextId: string | null; contextHash: string | null; settings: SourceSettings; lastSyncAt: number | null; lastError: string | null; accountLabel: string | null }>, source: SourceName = "hedy", now = Date.now()): Promise<void> {
  const db = await need();
  const v: Record<string, unknown> = { ...set, updatedAt: now };
  if (set.settings) v.settings = JSON.stringify(set.settings);
  if (typeof v.lastError === "string") v.lastError = (v.lastError as string).slice(0, 300);
  await db.update(meetingSources).set(v).where(and(eq(meetingSources.userId, userId), eq(meetingSources.source, source)));
}

export async function removeSource(userId: number, source: SourceName = "hedy"): Promise<void> {
  const db = await need();
  await db.delete(meetingSources).where(and(eq(meetingSources.userId, userId), eq(meetingSources.source, source)));
}

/** The connection a webhook delivery is for. The token is random and is the only key. */
export async function byHookToken(token: string): Promise<SourceRow | null> {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(token || ""))) return null;
  const db = await need();
  // tenancy: the webhook route — the random token in the address names exactly one member's connection
  const [r] = await db.select().from(meetingSources).where(eq(meetingSources.hookToken, token)).limit(1);
  return rowOf(r);
}

/** Every connection, for the background job (each is then handled as its own member). */
export async function allSources(): Promise<Array<{ userId: number; source: SourceName }>> {
  const db = await need();
  // tenancy: background — who has a connection (ids only); each is handled as that member
  return db.select({ userId: meetingSources.userId, source: meetingSources.source }).from(meetingSources);
}
