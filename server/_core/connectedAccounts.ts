/**
 * Connected mail / calendar accounts (build -325).
 *
 * A member can connect several accounts. Each lives in its own `oauth_tokens` row under a SLOT
 * value in `provider`: 'microsoft' (the primary, which also powers contacts and account mail),
 * 'microsoft2' / 'microsoft3', 'google' / 'google2'. No slot ever overwrites another.
 *
 * This is the ONE place that decides which app registration, tenant and token an account uses:
 *   app     the slot's own saved credentials → the family's saved credentials → the environment's
 *   tenant  the one the account signed in through (oauth_tokens.tenantId, -325) → the app's
 * A second Microsoft account is often in ANOTHER organization: renewing it at the first one's
 * tenant fails, which is why the tenant is kept per account.
 */
import * as db from "../db";
import { exchangeMsRefreshToken, formBody, MS_TOKEN_TIMEOUT_MS } from "./msToken";

export const MS_SLOTS = ["microsoft", "microsoft2", "microsoft3"] as const;
export const GOOGLE_SLOTS = ["google", "google2"] as const;
export const ACCOUNT_SLOTS = [...MS_SLOTS, ...GOOGLE_SLOTS] as const;
export type AccountSlot = (typeof ACCOUNT_SLOTS)[number];
export type AccountFamily = "microsoft" | "google";

export const familyOf = (slot: string): AccountFamily => (slot.startsWith("google") ? "google" : "microsoft");
export const isAccountSlot = (v: unknown): v is AccountSlot => (ACCOUNT_SLOTS as readonly string[]).includes(String(v));

/** Mail, calendar: what LevelUp asks Google for. gmail.modify reads, sends, files and moves to Trash; it cannot delete permanently. */
export const GOOGLE_SCOPES = [
  "openid", "email", "profile",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/gmail.modify",
];

export interface AppCreds { clientId: string; clientSecret: string; tenantId: string | null; own: boolean }

/** The app registration an account signs in through; null when none is set up. */
export async function resolveApp(userId: number, slot: AccountSlot): Promise<AppCreds | null> {
  const family = familyOf(slot);
  if (slot !== family) {
    const c = await db.getUserOauthCredential(userId, slot);
    if (c?.clientId && c?.clientSecret) return { clientId: c.clientId, clientSecret: c.clientSecret, tenantId: c.tenantId ?? null, own: true };
  }
  const c = await db.getUserOauthCredential(userId, family);
  const clientId = c?.clientId || (family === "microsoft" ? process.env.MS_CLIENT_ID || process.env.MICROSOFT_CLIENT_ID : process.env.GOOGLE_CLIENT_ID) || "";
  const clientSecret = c?.clientSecret || (family === "microsoft" ? process.env.MS_CLIENT_SECRET || process.env.MICROSOFT_CLIENT_SECRET : process.env.GOOGLE_CLIENT_SECRET) || "";
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret, tenantId: family === "microsoft" ? c?.tenantId || process.env.MS_TENANT_ID || null : null, own: false };
}

type TokenRow = { userId: number; refreshToken: string | null; tenantId?: string | null };

async function refresh(slot: AccountSlot, token: TokenRow): Promise<string | null> {
  if (!token.refreshToken) return null;
  const app = await resolveApp(token.userId, slot);
  if (!app) return null;
  let data: { access_token: string; expires_in: number; refresh_token?: string; scope?: string } | null = null;
  if (familyOf(slot) === "microsoft") {
    data = await exchangeMsRefreshToken({ refreshToken: token.refreshToken, clientId: app.clientId, clientSecret: app.clientSecret, tenantId: token.tenantId || app.tenantId });
  } else {
    try {
      const resp = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: formBody({ client_id: app.clientId, client_secret: app.clientSecret, refresh_token: token.refreshToken, grant_type: "refresh_token" }),
        signal: AbortSignal.timeout(MS_TOKEN_TIMEOUT_MS),
      });
      if (resp.ok) data = (await resp.json()) as any;
      else console.warn(`[accounts] ${slot} refresh failed (${resp.status})`);
    } catch (e: any) { console.warn(`[accounts] ${slot} refresh network error:`, String(e?.message || e).slice(0, 200)); }
  }
  if (!data?.access_token) return null;
  // Fields left out (email, name, scope) keep their stored values: see upsertOAuthToken.
  await db.upsertOAuthToken({
    userId: token.userId, provider: slot,
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? token.refreshToken,
    expiresAt: new Date(Date.now() + data.expires_in * 1000),
    ...(data.scope ? { scope: data.scope } : {}),
  });
  return data.access_token;
}

/** A working access token for one account, renewed when it has under 5 minutes left; null = not connected or must sign in again. */
export async function getValidAccessToken(userId: number, slot: AccountSlot): Promise<string | null> {
  const token = await db.getOAuthToken(userId, slot);
  if (!token) return null;
  if (token.expiresAt.getTime() - Date.now() < 5 * 60 * 1000) return refresh(slot, token as TokenRow);
  return token.accessToken;
}

/**
 * What an account may be used for, from the permissions it was given. An older row can have no
 * stored scope: the primary Microsoft account always asked for calendar and mail, the extra slots
 * were OneNote-only until -325.
 */
export function accountCan(slot: string, scope: string | null | undefined): { calendar: boolean; mail: boolean; notes: boolean } {
  const s = String(scope ?? "");
  if (!s) return { calendar: slot === "microsoft", mail: slot === "microsoft", notes: false };
  if (familyOf(slot) === "google") return { calendar: /auth\/calendar(\.events)?(\s|$)/.test(s), mail: /auth\/gmail\.modify(\s|$)|mail\.google\.com/.test(s), notes: false };
  return { calendar: /Calendars\.ReadWrite/i.test(s), mail: /Mail\.ReadWrite/i.test(s), notes: /Notes\./i.test(s) };
}

export interface AccountInfo { slot: AccountSlot; family: AccountFamily; email: string | null; displayName: string | null; lastSyncedAt: Date | null; can: { calendar: boolean; mail: boolean; notes: boolean } }

/** The member's connected accounts, in slot order. */
export async function listAccounts(userId: number): Promise<AccountInfo[]> {
  const rows = await Promise.all(ACCOUNT_SLOTS.map((s) => db.getOAuthToken(userId, s)));
  return rows.flatMap((t, i) => (t ? [{ slot: ACCOUNT_SLOTS[i], family: familyOf(ACCOUNT_SLOTS[i]), email: t.email ?? null, displayName: t.displayName ?? null, lastSyncedAt: t.lastSyncedAt ?? null, can: accountCan(ACCOUNT_SLOTS[i], t.scope) }] : []));
}

/**
 * The slot a finished sign-in belongs in. Signing in again with an address that is already
 * connected renews that account instead of connecting it twice. The primary Microsoft slot is
 * only ever changed by connecting the primary (or the same address).
 */
export function slotForSignIn(wanted: AccountSlot, email: string | null, accounts: Pick<AccountInfo, "slot" | "family" | "email">[]): AccountSlot {
  if (wanted === "microsoft" || !email) return wanted;
  const same = accounts.find((a) => a.family === familyOf(wanted) && String(a.email || "").toLowerCase() === email.toLowerCase());
  return same ? same.slot : wanted;
}
