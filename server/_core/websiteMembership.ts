/**
 * Sign-up from the membership website (build -300; owner's decision 2026-11-28:
 * everyone signs up through meyousocial.com).
 *
 * The website (WordPress + MemberPress) sells a membership, then its server calls
 * LevelUp's provisioning API (provisionApi.ts; the contract is
 * docs/integrations/meyousocial.md). This module is everything behind it:
 *
 *   - verifySignature: every call is signed with MEMBERSHIP_API_SECRET
 *     (HMAC-SHA256 over "<timestamp>.<raw body>"), ±5 minutes, each signature
 *     once. While the secret is unset or shorter than 32 characters every route
 *     answers 404 and does nothing.
 *   - provision: a new workspace and, for an email with no account, a new
 *     account with NO password. An email that already has an account gets the
 *     new workspace added to it (the account itself is untouched). Idempotent on
 *     the website's externalId: the same id returns the same workspace.
 *   - updateMembership: plan / status / seats / email from the website.
 *   - sign-in links: one-time, 15 minutes, a newer one cancels the older ones of
 *     that login, 30 an hour per login. Stored as SHA-256 hashes; the link itself
 *     only ever travels in the response body to the website.
 *
 * What a membership means for its workspace:
 *   - BILLING: the workspace is billed by the website. It has no
 *     workspace_billing row, needs no LevelUp plan, and LevelUp's own billing
 *     refuses it (createCheckout / operatorSet / startTrial in billing.ts).
 *   - STATUS: `active` = fully usable. `past_due`, `paused`, `cancelled`,
 *     `expired` SUSPEND it: its members are refused, its owner can still read
 *     (queries only) and export, background jobs skip it, nothing is deleted
 *     (requireUser in trpc.ts, lockState in billing.ts, activeMemberIds in
 *     workspace.ts). `active` again restores it at once.
 *   - CLOSED: a closed workspace stays closed whatever the website sends, with one
 *     exception (-360): `active` after the membership had ENDED reopens one that
 *     its owner closed, as it was left (reopenRenewed). One the operator closed
 *     stays closed.
 *   - ENDED: `cancelled` and `expired` also start the 30 read-only days of the
 *     published terms (endedAt, readOnlyFrom). `past_due` and `paused` never do.
 *     After them the workspace is listed for the operator as due for deletion;
 *     nothing is deleted by itself (membershipEnd.ts).
 *   - SEATS: members + open invitations may not pass `seats` (null = no limit;
 *     seatCheck in billing.ts).
 *   - PLAN: the website's slug is stored and shown. LevelUp's own plans
 *     (solo / team / business) are Stripe products with their own limits and
 *     don't correspond to the website's tiers, so no LevelUp plan is applied:
 *     AI and email allowances are the platform defaults, as for any workspace
 *     that is not billed by LevelUp.
 *
 * Never logged: the secret, a signature, a sign-in link or its token.
 */
import crypto from "crypto";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import * as db from "../db";
import { getDb } from "../db";
import { auditLog, users, workspaces, websiteMemberships, signinLinks } from "../../drizzle/schema";

export const MEMBERSHIP_STATUSES = ["active", "past_due", "paused", "cancelled", "expired"] as const;
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number];
/** The slugs the website uses today (any lowercase slug is accepted and kept). */
export const PLAN_SLUGS = ["member", "contributor", "steward", "founder", "trial"] as const;
export const DEFAULT_SOURCE = "meyousocial";
/** The statuses that END a membership. past_due and paused are pauses: they never start the read-only days. */
export const ENDED_STATUSES: readonly MembershipStatus[] = ["cancelled", "expired"];
/** How long an ended membership's workspace stays readable before it is listed for deletion (the published terms). */
export const READ_ONLY_DAYS = 30;
/** How far a signed call's timestamp may be from this server's clock. */
export const SIGNATURE_WINDOW_MS = 5 * 60_000;
export const SIGNIN_TTL_MS = 15 * 60_000;
export const LINKS_PER_HOUR = 30;
export const MIN_SECRET_LENGTH = 32;

/** An answer for the website: HTTP status + a short code + a sentence. */
export class ProvisionError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}

export type MembershipRow = {
  id: number; source: string; externalId: string; workspaceId: number; loginId: number;
  plan: string; status: MembershipStatus; seats: number | null; email: string;
  createdAt: Date | null; updatedAt: Date | null;
  /** When it ended; null while it runs or is only paused, and on an ended one whose date isn't known yet. */
  endedAt: Date | null;
};

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const rowsOf = (r: any): any[] => (Array.isArray(r?.[0]) ? r[0] : Array.isArray(r) ? r : []);
const affected = (r: any) => Number(r?.[0]?.affectedRows ?? r?.affectedRows ?? 0);
const toDate = (v: any): Date | null => { if (!v) return null; const d = v instanceof Date ? v : new Date(v); return Number.isFinite(d.getTime()) ? d : null; };

// ── the secret ──────────────────────────────────────────────────────────────
/** MEMBERSHIP_API_SECRET when it is long enough to be one; otherwise provisioning is off. */
export function provisionSecret(): string | null {
  const s = String(process.env.MEMBERSHIP_API_SECRET || "");
  return s.length >= MIN_SECRET_LENGTH ? s : null;
}
export const provisioningOn = (): boolean => !!provisionSecret();

// ── signed calls ────────────────────────────────────────────────────────────
/** Signatures used in this process (fast path; provision_nonces is the shared record). */
const _seen = new Map<string, number>();
let _lastNoncePrune = 0;

/**
 * Check a call's signature. `X-LevelUp-Timestamp` = milliseconds (or seconds)
 * since 1970; `X-LevelUp-Signature: sha256=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>`.
 * Throws 404 while provisioning is off, 401 for anything wrong (stale, bad, used before).
 */
export async function verifySignature(o: { timestamp?: string | null; signature?: string | null; body: string; now?: number }): Promise<void> {
  const secret = provisionSecret();
  if (!secret) throw new ProvisionError(404, "not_found", "Not found");
  const now = o.now ?? Date.now();
  const tsText = String(o.timestamp ?? "").trim();
  const ts = Number(tsText);
  if (!tsText || !/^\d{9,16}$/.test(tsText) || !Number.isFinite(ts)) throw new ProvisionError(401, "unauthorized", "Missing or malformed X-LevelUp-Timestamp");
  const ms = ts < 1e12 ? ts * 1000 : ts;
  if (Math.abs(now - ms) > SIGNATURE_WINDOW_MS) throw new ProvisionError(401, "unauthorized", "X-LevelUp-Timestamp is more than 5 minutes from the server's clock");
  const m = /^sha256=([0-9a-f]{64})$/i.exec(String(o.signature ?? "").trim());
  if (!m) throw new ProvisionError(401, "unauthorized", "Missing or malformed X-LevelUp-Signature (sha256=<hex>)");
  const want = crypto.createHmac("sha256", secret).update(`${tsText}.${o.body}`).digest();
  const got = Buffer.from(m[1].toLowerCase(), "hex");
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) throw new ProvisionError(401, "unauthorized", "Bad signature");
  // each signature works once — in this process, and across instances / restarts through provision_nonces
  const key = sha(m[1].toLowerCase());
  _seen.forEach((at, k) => { if (now - at > 2 * SIGNATURE_WINDOW_MS) _seen.delete(k); });
  if (_seen.has(key)) throw new ProvisionError(401, "unauthorized", "This signed request was already used");
  _seen.set(key, now);
  const conn: any = await getDb();
  if (conn) {
    let r: any;
    try { r = await conn.execute(sql`INSERT IGNORE INTO provision_nonces (sigHash) VALUES (${key})`); }
    catch (e) { console.warn("[provision] could not record the signature as used (memory still holds it):", String((e as any)?.message || e).slice(0, 160)); r = null; }
    if (r && affected(r) === 0) throw new ProvisionError(401, "unauthorized", "This signed request was already used");
    if (now - _lastNoncePrune > 10 * 60_000) {
      _lastNoncePrune = now;
      // a signature is only good for ±5 minutes, so a day of memory is plenty
      void conn.execute(sql`DELETE FROM provision_nonces WHERE createdAt < NOW() - INTERVAL 1 DAY`).catch(() => {});
    }
  }
}

/** The headers of a call signed with `secret` (tests; the docs show the same in PHP). */
export function signedHeaders(secret: string, body: string, now = Date.now()): Record<string, string> {
  const ts = String(now);
  return { "x-levelup-timestamp": ts, "x-levelup-signature": `sha256=${crypto.createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex")}` };
}

// ── memberships ─────────────────────────────────────────────────────────────
function shape(r: any): MembershipRow | null {
  // (older unit tests use fake databases that answer any query with their own rows)
  if (!r || typeof r.externalId !== "string" || !(MEMBERSHIP_STATUSES as readonly string[]).includes(String(r.status))) return null;
  const ws = Number(r.workspaceId);
  if (!Number.isInteger(ws) || ws <= 0) return null;
  return {
    id: Number(r.id), source: String(r.source || DEFAULT_SOURCE), externalId: r.externalId, workspaceId: ws, loginId: Number(r.loginId),
    plan: String(r.plan || ""), status: r.status as MembershipStatus, seats: r.seats == null ? null : Number(r.seats), email: String(r.email || ""),
    createdAt: toDate(r.createdAt), updatedAt: toDate(r.updatedAt), endedAt: toDate(r.endedAt),
  };
}

// ── when a membership ended ─────────────────────────────────────────────────
export const isEndedStatus = (s: string | null | undefined): boolean => (ENDED_STATUSES as readonly string[]).includes(String(s || ""));

/**
 * The end date to store when a membership's status becomes `status`.
 *   - not ended (active, past_due, paused) → none: a renewal clears it, a pause never starts it;
 *   - ended before and still ended → the date it has. One exception: `cancelled` then `expired`
 *     moves it to the expiry, because a website may say "cancelled" while days already paid for
 *     are left, and the 30 days start after those;
 *   - just ended → now.
 */
export function endedAtFor(prev: { status: string; endedAt: Date | null } | null, status: string, now = new Date()): Date | null {
  if (!isEndedStatus(status)) return null;
  if (prev && isEndedStatus(prev.status) && prev.endedAt && !(prev.status === "cancelled" && status === "expired")) return prev.endedAt;
  return now;
}

/** The read-only days of an ended membership: `until` = listed for deletion from then on. Null = not ended, or no date yet. */
export function readOnlyFrom(m: { status: string; endedAt: Date | null } | null | undefined): { endedAt: Date; until: Date } | null {
  if (!m || !isEndedStatus(m.status) || !m.endedAt) return null;
  return { endedAt: m.endedAt, until: new Date(m.endedAt.getTime() + READ_ONLY_DAYS * 86400e3) };
}

/**
 * Ended memberships with no end date (they ended before migration 0075, or came back from an older
 * backup) get `now`: the full 30 days from the day LevelUp noticed, never a guessed earlier date.
 */
export async function stampMissingEndDates(now = new Date()): Promise<number> {
  const conn: any = await getDb();
  if (!conn) return 0;
  // tenancy: platform — membership dates only
  const n = affected(await conn.update(websiteMemberships).set({ endedAt: now }).where(and(inArray(websiteMemberships.status, [...ENDED_STATUSES]), isNull(websiteMemberships.endedAt))));
  if (n) { invalidateMembership(); console.log(`[membership] ${n} ended membership(s) had no end date: their 30 days start now`); }
  return n;
}

const TTL = 30_000;
const _byWs = new Map<number, { at: number; v: MembershipRow | null }>();
let _suspended: { at: number; ids: Set<number> } | null = null;
export function invalidateMembership(wsId?: number | null) {
  if (wsId == null) _byWs.clear(); else _byWs.delete(Number(wsId));
  _suspended = null;
}
export function _resetProvisionForTests() { _seen.clear(); _byWs.clear(); _suspended = null; _lastNoncePrune = 0; }

/** The website membership of a workspace (null = none: LevelUp's own rules apply). Cached 30 s; never throws. */
export async function membershipOfWorkspace(wsId: number | null | undefined, fresh = false): Promise<MembershipRow | null> {
  const n = Number(wsId);
  if (!Number.isInteger(n) || n <= 0) return null;
  const hit = _byWs.get(n);
  if (!fresh && hit && Date.now() - hit.at < TTL) return hit.v;
  let v: MembershipRow | null = null;
  try {
    const conn: any = await getDb();
    if (!conn) return hit ? hit.v : null;
    const rows: any[] = await conn.select().from(websiteMemberships).where(eq(websiteMemberships.workspaceId, n)).limit(1);
    v = shape(rows && rows[0]);
    if (v && v.workspaceId !== n) v = null;
  } catch {
    // a failed read is not "no membership": keep the last known answer, cache nothing
    return hit ? hit.v : null;
  }
  _byWs.set(n, { at: Date.now(), v });
  return v;
}

export async function membershipByExternal(source: string, externalId: string): Promise<MembershipRow | null> {
  const conn: any = await getDb();
  if (!conn) throw new ProvisionError(500, "internal", "Database unavailable");
  // tenancy: platform — the website's own key for one membership (a signed call)
  const rows: any[] = await conn.select().from(websiteMemberships).where(and(eq(websiteMemberships.source, source), eq(websiteMemberships.externalId, externalId))).limit(1);
  const v = shape(rows && rows[0]);
  return v && v.externalId === externalId ? v : null;
}

export const isSuspendedStatus = (s: string | null | undefined): boolean => !!s && s !== "active";

/** Is this workspace suspended by its website membership? Never throws. */
export async function websiteSuspended(wsId: number | null | undefined): Promise<boolean> {
  const m = await membershipOfWorkspace(wsId);
  return !!m && isSuspendedStatus(m.status);
}

/** Every workspace whose membership is suspended (background jobs skip them). Cached 30 s; never throws. */
export async function suspendedWorkspaceIds(): Promise<Set<number>> {
  if (_suspended && Date.now() - _suspended.at < TTL) return _suspended.ids;
  const ids = new Set<number>();
  try {
    const conn: any = await getDb();
    if (conn) {
      // tenancy: background — which workspaces are suspended (ids only)
      const rows: any[] = await conn.select({ workspaceId: websiteMemberships.workspaceId, status: websiteMemberships.status, externalId: websiteMemberships.externalId }).from(websiteMemberships).where(sql`${websiteMemberships.status} <> 'active'`);
      for (const r of rows || []) { const s = shape(r); if (s && isSuspendedStatus(s.status)) ids.add(s.workspaceId); }
    }
  } catch { return _suspended ? _suspended.ids : ids; }
  _suspended = { at: Date.now(), ids };
  return ids;
}

/** The website as people see it: its URL and a short name ("meyousocial.com"). */
export async function membershipSite(): Promise<{ url: string; name: string }> {
  let url = "https://www.meyousocial.com/membership/";
  try { url = (await (await import("./plans")).billingConfig()).membershipUrl || url; } catch { /* default */ }
  return { url, name: siteNameOf(url) };
}
export function siteNameOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./i, "") || "the membership website"; } catch { return "the membership website"; }
}
/** "member" → "Member", "founder-plus" → "Founder plus". */
export function planLabel(slug: string | null | undefined): string {
  const s = String(slug || "").replace(/[-_]+/g, " ").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "Membership";
}

/**
 * What auth.me / billing.status say about a website-billed workspace (null = not one).
 * `locked` = this person can't use it now; `readOnly` = its owner can read and export only.
 */
export async function websiteBillingView(wsId: number | null | undefined, isOwner: boolean) {
  const m = await membershipOfWorkspace(wsId);
  if (!m) return null;
  const site = await membershipSite();
  const suspended = isSuspendedStatus(m.status);
  const ro = readOnlyFrom(m);
  return {
    source: "website" as const, billed: true, status: m.status, plan: m.plan, planName: planLabel(m.plan), seats: m.seats,
    locked: suspended && !isOwner, readOnly: suspended && isOwner, lockReason: suspended ? ("membership" as const) : null,
    membershipUrl: site.url, siteName: site.name,
    // ended (cancelled / expired): read-only until this day, then listed for deletion
    ended: isEndedStatus(m.status), readOnlyUntil: ro ? ro.until.toISOString() : null,
    trialDaysLeft: null, graceEndsAt: null, cancelAtPeriodEnd: false, currentPeriodEnd: null,
  };
}

export function membershipDto(m: MembershipRow) {
  const ro = readOnlyFrom(m);
  return {
    source: m.source, externalId: m.externalId, workspaceId: m.workspaceId, plan: m.plan, status: m.status, seats: m.seats, email: m.email,
    createdAt: m.createdAt ? m.createdAt.getTime() : null, updatedAt: m.updatedAt ? m.updatedAt.getTime() : null,
    endedAt: ro ? ro.endedAt.getTime() : null, readOnlyUntil: ro ? ro.until.getTime() : null,
  };
}

// ── provisioning ────────────────────────────────────────────────────────────
export type ProvisionInput = {
  source: string; externalId: string; email: string; name: string; plan: string;
  status: MembershipStatus; seats?: number | null; workspaceName?: string;
};
export type ProvisionResult = {
  user: { id: number; email: string; created: boolean; needsPassword: boolean };
  workspace: { id: number; name: string; created: boolean };
  membership: MembershipRow;
  /** The member row the owner signs in as (where the sign-in link goes). */
  ownerMemberId: number;
};

function userPart(login: any, created: boolean) {
  return { id: Number(login?.id || 0), email: String(login?.email || ""), created, needsPassword: !login?.passwordHash };
}

/** The LOGIN row for an address (case-insensitive; member rows in further workspaces are not logins). */
async function loginByEmail(email: string): Promise<any | null> {
  const conn: any = await getDb();
  if (!conn) return null;
  const key = String(email || "").trim().toLowerCase();
  // tenancy: login identity is platform-wide — one login per address (login rows only)
  const rows: any[] = await conn.select().from(users).where(and(sql`LOWER(TRIM(${users.email})) = ${key}`, isNull(users.accountId))).limit(1);
  return rows[0] || null;
}

let _chain: Promise<unknown> = Promise.resolve();
/**
 * A membership the website sold. The same externalId again returns the same
 * workspace and makes nothing new. Otherwise: a new workspace, for the account
 * with this email, or for a new account with no password.
 */
export async function provision(input: ProvisionInput): Promise<ProvisionResult> {
  // one at a time: in this process, and across instances (a webhook sent twice at once makes one workspace)
  const run = _chain.catch(() => undefined).then(async () => {
    const { withNamedLock } = await import("./dbLock");
    const r = await withNamedLock("lu_provision", 15, () => provisionOnce(input));
    if (r.acquired === false) throw new ProvisionError(409, "conflict", "LevelUp is busy with another sign-up. Try again in a moment.");
    return r.value;
  });
  _chain = run;
  return run;
}

async function provisionOnce(input: ProvisionInput): Promise<ProvisionResult> {
  const conn: any = await getDb();
  if (!conn) throw new ProvisionError(500, "internal", "Database unavailable");
  const { getWorkspace, invalidateWorkspace } = await import("./workspace");
  const again = await membershipByExternal(input.source, input.externalId);
  if (again) return existingResult(again);

  const email = input.email.trim().toLowerCase();
  const name = input.name.trim().slice(0, 128);
  const first = name.split(/\s+/)[0] || "My";
  const wsName = (String(input.workspaceName || "").trim() || `${first}'s workspace`).slice(0, 120);
  const { createWorkspace } = await import("./workspaceAdmin");

  let login: any = await loginByEmail(email);
  let userCreated = false;
  let wsId = 0;
  let memberId = 0;
  let createdLoginId = 0;
  const cleanup = async () => {
    try { if (createdLoginId) await conn.delete(users).where(eq(users.id, createdLoginId)); else if (memberId) await conn.delete(users).where(eq(users.id, memberId)); } catch { /* */ }
    try { if (wsId) await conn.delete(workspaces).where(eq(workspaces.id, wsId)); } catch { /* */ }
    try { if (wsId) invalidateWorkspace(wsId); } catch { /* */ }
  };
  try {
    if (!login) {
      // A new account: no password (the sign-in link asks for one); the website took the address at checkout.
      const openId = `acct:${crypto.randomBytes(24).toString("hex")}`;
      const { createUserSerialised } = await import("./dbLock");
      let raced = false;
      try {
        await createUserSerialised(email, (e) => db.emailHasAccount(e), () => { raced = true; throw new ProvisionError(409, "conflict", "raced"); }, async () => {
          const ws = await createWorkspace({ name: wsName, createdBy: null });
          wsId = ws.id;
          await conn.insert(users).values({ openId, name, email, loginMethod: "email", role: "admin", passwordHash: null, workspaceId: ws.id, lastSignedIn: new Date() });
        });
      } catch (e: any) {
        if (!raced) {
          if (e?.message === "busy") throw new ProvisionError(409, "conflict", "LevelUp is busy creating another account. Try again in a moment.");
          throw e;
        }
      }
      if (raced) {
        // an account for this address appeared meanwhile (an invitation, another sign-up): add the workspace to it
        login = await loginByEmail(email);
        if (!login) throw new ProvisionError(409, "conflict", "LevelUp is busy creating another account. Try again in a moment.");
      } else {
        const made: any = await db.getUserByOpenId(openId);
        if (!made) throw new Error("the account was not created");
        createdLoginId = Number(made.id);
        memberId = createdLoginId;
        await conn.update(workspaces).set({ ownerUserId: memberId, createdBy: memberId }).where(eq(workspaces.id, wsId));
        login = made;
        userCreated = true;
      }
    }
    if (!userCreated) {
      // An account that already exists: a new workspace on it (a member row pointing at the login); the account is untouched.
      const ws = await createWorkspace({ name: wsName, createdBy: Number(login.id) });
      wsId = ws.id;
      const openId = `m:${crypto.randomBytes(24).toString("hex")}`;
      await conn.insert(users).values({ openId, name: login.name, email: login.email, loginMethod: "member", role: "admin", workspaceId: ws.id, accountId: Number(login.id), lastSignedIn: new Date() });
      const [created] = await conn.select().from(users).where(eq(users.openId, openId)).limit(1);
      if (!created) throw new Error("the member row was not created");
      memberId = Number(created.id);
      await conn.update(workspaces).set({ ownerUserId: memberId }).where(eq(workspaces.id, wsId));
    }
    invalidateWorkspace(wsId);
    await conn.insert(websiteMemberships).values({
      source: input.source, externalId: input.externalId, workspaceId: wsId, loginId: Number(login.id),
      plan: input.plan, status: input.status, seats: input.seats ?? null, email, endedAt: endedAtFor(null, input.status),
    });
  } catch (e) {
    await cleanup();
    // the same membership made by another instance in the meantime: answer with that one
    const meanwhile = await membershipByExternal(input.source, input.externalId).catch(() => null);
    if (meanwhile) return existingResult(meanwhile);
    if (e instanceof ProvisionError) throw e;
    console.error("[provision] signup failed:", (e as any)?.message || e);
    throw new ProvisionError(500, "internal", "LevelUp couldn't set up the workspace just now. Try again in a few minutes.");
  }
  invalidateMembership(wsId);
  const membership = await membershipOfWorkspace(wsId, true);
  const ws = await getWorkspace(wsId);
  return { user: userPart(login, userCreated), workspace: { id: wsId, name: ws?.name || wsName, created: true }, membership: membership!, ownerMemberId: memberId };
}

async function existingResult(m: MembershipRow): Promise<ProvisionResult> {
  const { getWorkspace, invalidateWorkspace } = await import("./workspace");
  invalidateWorkspace(m.workspaceId);
  const ws = await getWorkspace(m.workspaceId);
  if (!ws || String(ws.status || "active") === "deleted" || ws.deletedAt) throw new ProvisionError(409, "conflict", "The workspace this membership made has been closed.");
  if (!ws.ownerUserId) throw new ProvisionError(409, "conflict", "The workspace this membership made has no owner.");
  const login = await db.getUserById(m.loginId);
  return { user: userPart(login, false), workspace: { id: ws.id, name: ws.name, created: false }, membership: m, ownerMemberId: ws.ownerUserId };
}

/** A plan, status, seats or email change from the website. 404 for a membership it never provisioned. */
export async function updateMembership(source: string, externalId: string, patch: { plan?: string; status?: MembershipStatus; seats?: number | null; email?: string }): Promise<{ before: MembershipRow; after: MembershipRow }> {
  const known = await membershipByExternal(source, externalId);
  if (!known) throw new ProvisionError(404, "not_found", "No such membership");
  // -357: never while the operator is deleting this very workspace (membershipEnd.ts takes the same lock). A
  // renewal that arrives first saves it; one that arrives during the delete waits, then gets 404 (gone: sign up
  // again) or, if the delete takes longer than this, 409 (the website asks again).
  const { withNamedLock } = await import("./dbLock");
  // Coming back from ended may reopen a closed workspace (-360), so there no lock = no change (409, the website asks again).
  const back = isEndedStatus(known.status) && patch.status === "active";
  const r = await withNamedLock(membershipLock(known.workspaceId), 10, () => updateLocked(source, externalId, patch), { required: back });
  if (r.acquired === false) throw new ProvisionError(409, "conflict", "LevelUp is busy with this membership's workspace. Try again in a moment.");
  return r.value;
}
/** The lock a membership's update and its workspace's deletion share. */
export const membershipLock = (wsId: number): string => `lu_membership_${Number(wsId)}`;

async function updateLocked(source: string, externalId: string, patch: { plan?: string; status?: MembershipStatus; seats?: number | null; email?: string }): Promise<{ before: MembershipRow; after: MembershipRow }> {
  const before = await membershipByExternal(source, externalId);
  if (!before) throw new ProvisionError(404, "not_found", "No such membership");
  const set: Record<string, any> = { updatedAt: new Date() };
  if (patch.plan !== undefined) set.plan = patch.plan;
  if (patch.status !== undefined) { set.status = patch.status; set.endedAt = endedAtFor(before, patch.status); }
  if (patch.seats !== undefined) set.seats = patch.seats;
  if (patch.email !== undefined) set.email = patch.email.trim().toLowerCase();
  const conn: any = await getDb();
  if (!conn) throw new ProvisionError(500, "internal", "Database unavailable");
  // both or neither: a renewal stored without its reopening would look like a routine update next time
  const renewed = isEndedStatus(before.status) && patch.status === "active";
  let reopened = false;
  await conn.transaction(async (tx: any) => {
    if (renewed) reopened = await reopenRenewed(tx, before.workspaceId);
    await tx.update(websiteMemberships).set(set).where(eq(websiteMemberships.workspaceId, before.workspaceId));
  });
  // a status change applies at once: the request gate, background jobs and invitations read these
  invalidateMembership(before.workspaceId);
  try { (await import("./workspace")).invalidateWorkspace(before.workspaceId); } catch { /* cache only */ }
  if (reopened) {
    console.log(`[membership] workspace ${before.workspaceId} was closed; its membership was renewed, so it is open again`);
    await (await import("./audit")).audit(null, WS_REOPENED, { targetType: "workspace", targetId: before.workspaceId, detail: { why: "membership renewed" } });
  }
  const after = await membershipOfWorkspace(before.workspaceId, true);
  if (!after) throw new ProvisionError(500, "internal", "The membership could not be read back");
  return { before, after };
}

// ── a renewal reopens a closed workspace (-360) ─────────────────────────────
/** Audit log: a renewal reopened this workspace. */
const WS_REOPENED = "workspace.reopened";
/** Audit log: its data is about to be deleted. Written before the first row goes; no workspaceId, so the delete leaves it. */
const WS_PURGE_STARTED = "workspace.purge_started";
export async function markPurgeStarted(wsId: number): Promise<void> {
  await (await import("./audit")).audit(null, WS_PURGE_STARTED, { targetType: "workspace", targetId: wsId });
}

/**
 * Why a closed workspace is closed: the newest entry about it in the audit log, the only place that says who.
 * `null` = the log doesn't tell (writing it never fails the action it records, so an entry can be missing).
 */
async function closedBy(conn: any, wsId: number): Promise<"owner" | "operator" | "purge" | null> {
  // tenancy: platform — what happened to the one workspace of a signed call
  const rows: any[] = await conn.select({ action: auditLog.action, detail: auditLog.detail }).from(auditLog).where(or(
    and(eq(auditLog.action, "workspace.delete_requested"), eq(auditLog.workspaceId, wsId)),
    and(inArray(auditLog.action, ["workspace.operator_delete", "workspace.operator_update", WS_REOPENED, WS_PURGE_STARTED]), eq(auditLog.targetType, "workspace"), eq(auditLog.targetId, String(wsId))),
  )).orderBy(desc(auditLog.id));
  for (const r of rows) {
    if (r.action === "workspace.delete_requested") return "owner";
    if (r.action === "workspace.operator_delete") return "operator";
    if (r.action === WS_PURGE_STARTED) return "purge";
    if (r.action === WS_REOPENED) return null; // open again since: whoever closed it after that isn't on record
    let status: unknown = null;
    try { status = JSON.parse(String(r.detail || "{}"))?.status; } catch { /* not about the status */ }
    if (status === "active") return null;
    if (status === "suspended") return "operator"; // only the operator can close a suspended one
  }
  return null;
}

/**
 * A membership that had ended is active again: open its workspace if it was closed, exactly as it was
 * left (closing removes nothing). Not one the operator closed, nor one whose data a delete has begun to
 * remove. When the log doesn't say who closed it, it opens: that can be put right with a click, and
 * leaving it closed deletes it for good. Runs in the renewal's transaction, under the membership's lock.
 */
async function reopenRenewed(tx: any, wsId: number): Promise<boolean> {
  // tenancy: platform — the one workspace of a signed call
  const [ws]: any[] = await tx.select({ status: workspaces.status }).from(workspaces).where(eq(workspaces.id, wsId)).limit(1);
  if (ws?.status !== "deleted") return false;
  const by = await closedBy(tx, wsId);
  if (by === "operator" || by === "purge") {
    // (console.error reaches the operator's error log: somebody is paying for a workspace they can't open)
    console.error(`[membership] workspace ${wsId} stays closed although its membership was renewed: ${by === "operator" ? "the operator closed it" : "deleting it had already begun"}`);
    return false;
  }
  // tenancy: platform — the same one workspace
  return affected(await tx.update(workspaces).set({ status: "active", deletedAt: null }).where(and(eq(workspaces.id, wsId), eq(workspaces.status, "deleted")))) === 1;
}

// ── one-time sign-in links ──────────────────────────────────────────────────
/**
 * A one-time sign-in link to `memberUserId` (a member row: it opens that
 * workspace). Null when the login already had LINKS_PER_HOUR links this hour.
 * Every earlier open link of the login stops working.
 */
export async function issueSignInLink(memberUserId: number, now = Date.now()): Promise<{ url: string; expiresAt: number } | null> {
  const conn: any = await getDb();
  if (!conn) throw new ProvisionError(500, "internal", "Database unavailable");
  const member: any = await db.getUserById(memberUserId);
  if (!member) throw new ProvisionError(404, "not_found", "No such account");
  const loginId = Number(member.accountId) > 0 ? Number(member.accountId) : Number(member.id);
  // tenancy: one login's own sign-in links
  const [c] = await conn.select({ n: sql<number>`count(*)` }).from(signinLinks).where(and(eq(signinLinks.loginId, loginId), sql`${signinLinks.createdAt} > NOW() - INTERVAL 1 HOUR`));
  if (Number(c?.n || 0) >= LINKS_PER_HOUR) return null;
  // tenancy: one login's own sign-in links — a newer link cancels the older ones
  await conn.update(signinLinks).set({ usedAt: new Date(now) }).where(and(eq(signinLinks.loginId, loginId), isNull(signinLinks.usedAt)));
  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = now + SIGNIN_TTL_MS;
  await conn.insert(signinLinks).values({ tokenHash: sha(token), userId: Number(member.id), loginId, expiresAt: new Date(expiresAt) });
  // links are only good for 15 minutes; two days of history keeps the hourly count honest
  void conn.execute(sql`DELETE FROM signin_links WHERE createdAt < NOW() - INTERVAL 2 DAY`).catch(() => {});
  const { appOrigin } = await import("./appOrigin");
  // The token rides in the #fragment: browsers never send it to a server, so it can't land in an access log.
  // client/index.html takes it out of the address bar before anything else runs.
  return { url: `${appOrigin()}/?signin-link#${token}`, expiresAt };
}

/**
 * Use a sign-in link (the page it opens calls emailAuth.signInWithLink). Once,
 * within 15 minutes. Returns the member row to sign in as and its login.
 */
export async function consumeSignInLink(token: string, now = Date.now()): Promise<{ member: any; login: any; needsPassword: boolean }> {
  const bad = () => new ProvisionError(400, "invalid", "This sign-in link has expired or was already used. Open LevelUp again from the membership website, or sign in with your password.");
  if (!/^[a-f0-9]{64}$/.test(String(token || ""))) throw bad();
  const conn: any = await getDb();
  if (!conn) throw new ProvisionError(500, "internal", "Database unavailable");
  const hash = sha(token);
  // tenancy: by an unguessable token (stored hashed)
  const [row] = await conn.select().from(signinLinks).where(eq(signinLinks.tokenHash, hash)).limit(1);
  if (!row || row.usedAt) throw bad();
  const exp = toDate(row.expiresAt);
  if (!exp || exp.getTime() <= now) throw bad();
  // claim it: exactly one request wins
  // tenancy: claiming the link, by its unguessable token hash
  const claim: any = await conn.update(signinLinks).set({ usedAt: new Date(now) }).where(and(eq(signinLinks.tokenHash, hash), isNull(signinLinks.usedAt)));
  if (affected(claim) !== 1) throw bad();
  const member: any = await db.getUserById(Number(row.userId));
  if (!member) throw bad();
  const { getWorkspace } = await import("./workspace");
  const ws: any = await getWorkspace(Number(member.workspaceId));
  if (!ws || String(ws.status || "active") !== "active" || ws.deletedAt) throw new ProvisionError(409, "conflict", "That workspace is closed.");
  const login: any = (await db.getAccountRow(member)) || member;
  return { member, login, needsPassword: !login.passwordHash };
}
