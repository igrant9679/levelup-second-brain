/**
 * Provider OAuth callback routes (Express, not tRPC)
 * Registered in server/_core/index.ts
 *
 * GET /api/oauth/microsoft/callback
 * GET /api/oauth/google/callback   (Gmail + Calendar, -325)
 */

import type { Express, Request, Response } from "express";
import * as db from "../db";
import { sdk } from "../_core/sdk";
import { ENV } from "../_core/env";
import { DRIVE_STORAGE_SOURCE, resetDriveTokenCache, storageSelfTest } from "../storage";
import { signOAuthState, verifyOAuthState, type OAuthStatePayload } from "../_core/oauthState";
import { isOperator } from "../_core/workspace";
import { accountCan, familyOf, isAccountSlot, listAccounts, resolveApp, slotForSignIn, type AccountSlot } from "../_core/connectedAccounts";

function getQueryParam(req: Request, key: string): string | undefined {
  const value = req.query[key];
  return typeof value === "string" ? value : undefined;
}

/**
 * Build a URL-encoded form body that preserves ~ as a literal character.
 * URLSearchParams encodes ~ as %7E, but Microsoft's token endpoint rejects this.
 * RFC 3986 marks ~ as an unreserved character that SHOULD NOT be percent-encoded.
 */
function buildFormBody(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v).replace(/%7E/gi, '~'))
    .join('&');
}

/**
 * A callback's state must carry a valid signature AND belong to the user who
 * is signed in in this browser; otherwise a token could be attached to the
 * wrong account. Every callback is a top-level GET redirect, which carries the
 * SameSite=Lax session cookie.
 */
async function stateForRequest(req: Request, state: string | undefined): Promise<OAuthStatePayload | null> {
  const st = verifyOAuthState(state);
  if (!st) return null;
  const user = await sdk.authenticateRequest(req).catch(() => null);
  if (!user || user.id !== st.userId) return null;
  return st;
}
const STATE_REJECTED = "This sign-in link is invalid or has expired, or you are signed in to LevelUp as someone else in this browser. Go back to LevelUp, sign in, and try connecting again.";

// Additional accounts are stored under slot provider values so the primary
// 'microsoft' row is never overwritten by a second consent: _core/connectedAccounts.ts.
/** The slot named in a verified state, if it belongs to this provider. */
function stateSlot(st: OAuthStatePayload, family: "microsoft" | "google"): AccountSlot {
  return isAccountSlot(st.slot) && familyOf(st.slot) === family ? st.slot : family;
}

export function registerProviderOAuthCallbacks(app: Express) {
  // ---- Google Drive file storage (app-wide) — admin/owner reconnect ----
  // Replaces the manual OAuth-Playground re-mint: the admin signs in with the
  // Google account that owns the Drive folder, the refresh token lands in
  // external_source_credentials (source 'drive-storage') and storage.ts
  // prefers it over GOOGLE_DRIVE_REFRESH_TOKEN. One-time Google Cloud setup:
  // add {origin}/api/oauth/drive/callback as an authorized redirect URI on
  // the GOOGLE_DRIVE client.
  const driveOrigin = (req: Request): string => {
    const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0].trim();
    return `${proto}://${req.get("host")}`;
  };
  app.get("/api/oauth/drive/start", async (req: Request, res: Response) => {
    try {
      const user = await sdk.authenticateRequest(req).catch(() => null);
      // ?for=workspace — a workspace connecting ITS OWN Google Drive as its file
      // storage (Settings → Storage, -278): its owner or an admin. Same Google
      // client and callback address as the platform reconnect below; the
      // signed state says which of the two this is.
      if (getQueryParam(req, "for") === "workspace") {
        const { isOwner } = await import("../_core/ownerGuard");
        if (!user || !(await isOwner(user as any))) { // Audit 3: owner only (an admin could move every file into a Drive they control)
          res.status(403).send("<html><body style=\"font-family:sans-serif;padding:40px\"><h2>Owner only</h2><p>Sign in to LevelUp as the workspace's owner, then open Settings → Storage.</p></body></html>");
          return;
        }
        if (!ENV.googleDriveClientId || !ENV.googleDriveClientSecret) { res.status(500).send("Google Drive sign-in is not set up on this server."); return; }
        const origin = driveOrigin(req);
        const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
        u.searchParams.set("client_id", ENV.googleDriveClientId);
        u.searchParams.set("redirect_uri", `${origin}/api/oauth/drive/callback`);
        u.searchParams.set("response_type", "code");
        u.searchParams.set("scope", "https://www.googleapis.com/auth/drive.file");
        u.searchParams.set("access_type", "offline");
        u.searchParams.set("prompt", "consent");
        u.searchParams.set("state", signOAuthState({ userId: user.id, origin, slot: "ws-drive" }));
        res.redirect(u.toString());
        return;
      }
      // The Drive token here is the PLATFORM's file store (every workspace's
      // default storage): platform operator only (-278). A workspace's own
      // Drive is connected in Settings → Storage and kept with the workspace.
      if (!user || !(await isOperator(user as any))) {
        res.status(403).send("<html><body style=\"font-family:sans-serif;padding:40px\"><h2>Owner only</h2><p>Sign in to LevelUp as the workspace owner, then open Settings → Sync → Reconnect Google Drive.</p></body></html>");
        return;
      }
      if (!ENV.googleDriveClientId || !ENV.googleDriveClientSecret) {
        res.status(500).send("GOOGLE_DRIVE_CLIENT_ID / GOOGLE_DRIVE_CLIENT_SECRET are not set on the server.");
        return;
      }
      const origin = driveOrigin(req);
      const state = signOAuthState({ userId: user.id, origin });
      const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      u.searchParams.set("client_id", ENV.googleDriveClientId);
      u.searchParams.set("redirect_uri", `${origin}/api/oauth/drive/callback`);
      u.searchParams.set("response_type", "code");
      u.searchParams.set("scope", "https://www.googleapis.com/auth/drive.file");
      u.searchParams.set("access_type", "offline");
      u.searchParams.set("prompt", "consent");
      u.searchParams.set("state", state);
      res.redirect(u.toString());
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      res.status(500).send("Could not start the Google Drive reconnect: " + msg.slice(0, 200));
    }
  });
  app.get("/api/oauth/drive/callback", async (req: Request, res: Response) => {
    const code = getQueryParam(req, "code");
    const state = getQueryParam(req, "state");
    const error = getQueryParam(req, "error");
    if (error) { res.redirect(`/?oauth_error=drive&detail=${encodeURIComponent(error)}`); return; }
    const st = await stateForRequest(req, state);
    if (!code || !st) { res.redirect(`/?oauth_error=drive&detail=${encodeURIComponent(STATE_REJECTED)}`); return; }
    const stUser = await sdk.authenticateRequest(req).catch(() => null);
    if (st.slot === "ws-drive") {
      // A workspace's own Google Drive (-278). The token is kept with the
      // workspace (encrypted), a folder is made in that Drive, and it only
      // becomes the workspace's storage if a test file can be written, read
      // back and removed.
      try {
        const { isOwner } = await import("../_core/ownerGuard");
        const { wsIdOf, getWorkspace } = await import("../_core/workspace");
        if (!stUser || !(await isOwner(stUser as any))) { res.redirect(`/?oauth_error=wsdrive&detail=${encodeURIComponent("Only the workspace's owner can change its storage.")}`); return; }
        const wsId = await wsIdOf(stUser as any);
        if (!wsId) { res.redirect(`/?oauth_error=wsdrive&detail=${encodeURIComponent("No workspace.")}`); return; }
        const tokenResp = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ client_id: ENV.googleDriveClientId, client_secret: ENV.googleDriveClientSecret, code, grant_type: "authorization_code", redirect_uri: `${st.origin}/api/oauth/drive/callback` }).toString(),
        });
        const body = await tokenResp.text();
        if (!tokenResp.ok) { console.error("[Drive OAuth] workspace token exchange failed:", tokenResp.status, body.slice(0, 300)); res.redirect(`/?oauth_error=wsdrive&detail=${encodeURIComponent("Google did not accept the sign-in. Please try again.")}`); return; }
        const tok = JSON.parse(body) as { refresh_token?: string };
        if (!tok.refresh_token) { res.redirect(`/?oauth_error=wsdrive&detail=${encodeURIComponent("Google returned no long-lived permission. Remove LevelUp's access at myaccount.google.com/permissions and connect again.")}`); return; }
        const F = await import("../_core/workspaceFiles");
        const ws = await getWorkspace(wsId);
        const folderId = await F.driveCreateFolderWith(tok.refresh_token, `LevelUp files — ${ws?.name || "workspace"}`);
        const store = { id: F.newStoreId(), mode: "gdrive" as const, refreshToken: tok.refresh_token, folderId, account: String((stUser as any).email || ""), addedAt: new Date().toISOString() };
        const test = await F.testStore(store);
        if (!test.ok) { res.redirect(`/?oauth_error=wsdrive&detail=${encodeURIComponent("Google Drive was connected, but the test file could not be saved, so nothing was changed: " + String(test.error || "").slice(0, 160))}`); return; }
        const state2 = await F.readStorage(wsId);
        state2.stores[store.id] = store;
        state2.current = store.id;
        await F.writeStorage(wsId, state2);
        console.log(`[Drive OAuth] workspace ${wsId} now stores files in its own Google Drive (by user ${st.userId})`);
        res.redirect("/?oauth_success=wsdrive");
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error("[Drive OAuth] workspace callback error:", msg);
        res.redirect(`/?oauth_error=wsdrive&detail=${encodeURIComponent(msg.slice(0, 200))}`);
      }
      return;
    }
    if (!stUser || !(await isOperator(stUser as any))) { res.redirect(`/?oauth_error=drive&detail=${encodeURIComponent("Only the workspace owner can reconnect file storage.")}`); return; }
    try {
      const redirectUri = `${st.origin}/api/oauth/drive/callback`;
      const tokenResp = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: ENV.googleDriveClientId,
          client_secret: ENV.googleDriveClientSecret,
          code,
          grant_type: "authorization_code",
          redirect_uri: redirectUri,
        }).toString(),
      });
      const body = await tokenResp.text();
      if (!tokenResp.ok) {
        console.error("[Drive OAuth] token exchange failed:", tokenResp.status, body.slice(0, 300));
        res.redirect(`/?oauth_error=drive&detail=${encodeURIComponent(body.slice(0, 200))}`);
        return;
      }
      const tok = JSON.parse(body) as { refresh_token?: string; scope?: string };
      if (!tok.refresh_token) {
        res.redirect(`/?oauth_error=drive&detail=${encodeURIComponent("Google returned no refresh token. Remove LevelUp's Drive access at myaccount.google.com/permissions and try again.")}`);
        return;
      }
      // Keep the previous token so a token that fails the upload test can be
      // rolled back instead of breaking every upload.
      const prevCred: any = await db.getExternalSourceCredential(st.userId, DRIVE_STORAGE_SOURCE).catch(() => null);
      await db.upsertExternalSourceCredential({
        userId: st.userId,
        source: DRIVE_STORAGE_SOURCE,
        refreshToken: tok.refresh_token,
        scope: tok.scope ?? null,
        apiToken: null,
        accountDisplayName: "Google Drive file storage",
      });
      resetDriveTokenCache();
      const test = await storageSelfTest();
      if (!test.ok) {
        console.error("[Drive OAuth] new token failed the upload test — rolled back:", test.error);
        try {
          if (prevCred?.refreshToken) {
            await db.upsertExternalSourceCredential({ userId: st.userId, source: DRIVE_STORAGE_SOURCE, refreshToken: prevCred.refreshToken, scope: prevCred.scope ?? null, apiToken: null, accountDisplayName: prevCred.accountDisplayName ?? "Google Drive file storage" });
          } else {
            await db.deleteExternalSourceCredential(st.userId, DRIVE_STORAGE_SOURCE);
          }
        } catch (rbErr) { console.error("[Drive OAuth] rollback failed:", rbErr); }
        resetDriveTokenCache();
        res.redirect(`/?oauth_error=drive&detail=${encodeURIComponent("The new connection failed the upload test, so the previous one was kept: " + String(test.error || "").slice(0, 160))}`);
        return;
      }
      console.log(`[Drive OAuth] file storage reconnected by user ${st.userId}`);
      res.redirect("/?oauth_success=drive");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[Drive OAuth] callback error:", msg);
      res.redirect(`/?oauth_error=drive&detail=${encodeURIComponent(msg.slice(0, 200))}`);
    }
  });
  // ---- Microsoft ----
  app.get("/api/oauth/microsoft/callback", async (req: Request, res: Response) => {
    const code = getQueryParam(req, "code");
    const state = getQueryParam(req, "state");
    const error = getQueryParam(req, "error");

    if (error) {
      console.error("[MS OAuth] Error:", error, getQueryParam(req, "error_description"));
      res.redirect("/?oauth_error=microsoft_denied");
      return;
    }

    if (!code || !state) {
      res.status(400).send("Missing code or state");
      return;
    }

    const stateData = await stateForRequest(req, state);
    if (!stateData) {
      res.status(400).send(STATE_REJECTED);
      return;
    }

    // The same app registration the sign-in started with (-325: one resolver)
    const wanted = stateSlot(stateData, "microsoft");
    const appCreds = await resolveApp(stateData.userId, wanted);
    const clientId = appCreds?.clientId ?? "";
    const clientSecret = appCreds?.clientSecret ?? "";
    // Use tenant-specific endpoint if tenantId was encoded in state (single-tenant apps)
    const tenantId = stateData.tenantId?.trim() || appCreds?.tenantId?.trim() || "common";
    const tokenEndpoint = `https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`;
    const redirectUri = `${stateData.origin}/api/oauth/microsoft/callback`;

    try {
      // Exchange code for tokens
      // NOTE: buildFormBody is used instead of URLSearchParams because URLSearchParams
      // encodes ~ as %7E, but Microsoft's token endpoint rejects this encoding.
      const tokenResp = await fetch(tokenEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: buildFormBody({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }),
      });

      if (!tokenResp.ok) {
        const body = await tokenResp.text();
        console.error("[MS OAuth] Token exchange failed:", body);
        // Parse the error description from Microsoft's response for better UX
        let msErrorDesc = "token_exchange_failed";
        try {
          const errJson = JSON.parse(body) as { error?: string; error_description?: string };
          if (errJson.error_description) {
            // Truncate and sanitise for URL safety
            msErrorDesc = errJson.error_description.split('\n')[0].slice(0, 120).replace(/[^a-zA-Z0-9 _:.-]/g, ' ');
          } else if (errJson.error) {
            msErrorDesc = errJson.error;
          }
        } catch { /* not JSON */ }
        console.error("[MS OAuth] Parsed error:", msErrorDesc);
        res.redirect(`/?oauth_error=microsoft_token&ms_err=${encodeURIComponent(msErrorDesc)}`);
        return;
      }

      const tokenData = await tokenResp.json() as {
        access_token: string;
        refresh_token?: string;
        expires_in: number;
        scope: string;
      };

      // Get user profile
      const profileResp = await fetch("https://graph.microsoft.com/v1.0/me?$select=displayName,mail,userPrincipalName", {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const profile = profileResp.ok
        ? await profileResp.json() as { displayName?: string; mail?: string; userPrincipalName?: string }
        : {};

      const email = profile.mail ?? profile.userPrincipalName ?? null;
      const slot = slotForSignIn(wanted, email, await listAccounts(stateData.userId));
      await db.upsertOAuthToken({
        userId: stateData.userId,
        provider: slot,
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token ?? null,
        expiresAt: new Date(Date.now() + tokenData.expires_in * 1000),
        scope: tokenData.scope,
        email,
        displayName: profile.displayName ?? null,
        tenantId,
      });

      res.redirect(slot === "microsoft" ? "/?oauth_success=microsoft" : "/?oauth_success=account");
    } catch (err) {
      console.error("[MS OAuth] Callback error:", err);
      res.redirect("/?oauth_error=microsoft_server");
    }
  });

  // ---- Google: Gmail + Calendar (-325) ----
  // The app registration must list {origin}/api/oauth/google/callback as an
  // authorized redirect URI, with the Gmail and Google Calendar APIs turned on.
  app.get("/api/oauth/google/callback", async (req: Request, res: Response) => {
    const code = getQueryParam(req, "code");
    if (getQueryParam(req, "error")) { res.redirect("/?oauth_error=google_denied"); return; }
    const st = await stateForRequest(req, getQueryParam(req, "state"));
    if (!code || !st) { res.status(400).send(STATE_REJECTED); return; }
    const wanted = stateSlot(st, "google");
    try {
      const creds = await resolveApp(st.userId, wanted);
      const tokenResp = creds && await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: buildFormBody({ client_id: creds.clientId, client_secret: creds.clientSecret, code, redirect_uri: `${st.origin}/api/oauth/google/callback`, grant_type: "authorization_code" }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!tokenResp || !tokenResp.ok) {
        const body = tokenResp ? await tokenResp.text().catch(() => "") : "no app registration";
        console.error("[Google OAuth] Token exchange failed:", body.slice(0, 300));
        let why = "token_exchange_failed";
        try { const j = JSON.parse(body); why = String(j.error_description || j.error || why); } catch { /* not JSON */ }
        res.redirect(`/?oauth_error=google_token&ms_err=${encodeURIComponent(why.slice(0, 120).replace(/[^a-zA-Z0-9 _:.-]/g, " "))}`);
        return;
      }
      const tok = await tokenResp.json() as { access_token: string; refresh_token?: string; expires_in: number; scope?: string };
      // Google lets a person untick single permissions on its consent page.
      const can = accountCan(wanted, tok.scope || "none");
      if (!can.calendar && !can.mail) { res.redirect("/?oauth_error=google_scopes"); return; }
      const who = await fetch("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${tok.access_token}` }, signal: AbortSignal.timeout(20_000) });
      const profile = who.ok ? await who.json() as { email?: string; name?: string } : {};
      const email = profile.email ?? null;
      const slot = slotForSignIn(wanted, email, await listAccounts(st.userId));
      await db.upsertOAuthToken({
        userId: st.userId, provider: slot,
        accessToken: tok.access_token,
        ...(tok.refresh_token ? { refreshToken: tok.refresh_token } : {}),
        expiresAt: new Date(Date.now() + tok.expires_in * 1000),
        scope: tok.scope ?? null, email, displayName: profile.name ?? null,
      });
      res.redirect("/?oauth_success=account");
    } catch (err) {
      console.error("[Google OAuth] Callback error:", err);
      res.redirect("/?oauth_error=google_server");
    }
  });

  // ---- Nifty ----
  // Nifty uses authorization-code OAuth 2.0. Consent at https://nifty.pm/authorize,
  // token exchange at https://openapi.niftypm.com/oauth/token with HTTP Basic
  // auth (base64 client_id:client_secret). Stores tokens in
  // external_source_credentials (source='nifty'). State carries userId +
  // origin so we know which row to update after the redirect.
  app.get("/api/oauth/nifty/callback", async (req: Request, res: Response) => {
    const code = getQueryParam(req, "code");
    const state = getQueryParam(req, "state");
    const error = getQueryParam(req, "error");
    if (error) {
      console.error("[Nifty OAuth] Error:", error, getQueryParam(req, "error_description"));
      res.redirect("/?oauth_error=nifty_denied");
      return;
    }
    if (!code || !state) {
      res.status(400).send("Missing code or state");
      return;
    }
    const stateData = await stateForRequest(req, state);
    if (!stateData) {
      res.status(400).send(STATE_REJECTED);
      return;
    }
    // Load the user's stored clientId / clientSecret for nifty.
    const cred = await db.getExternalSourceCredential(stateData.userId, "nifty");
    if (!cred?.clientId || !cred?.clientSecret) {
      res.redirect("/?oauth_error=nifty_no_app");
      return;
    }
    const redirectUri = `${stateData.origin}/api/oauth/nifty/callback`;
    const basic = Buffer.from(`${cred.clientId}:${cred.clientSecret}`).toString("base64");
    try {
      console.log("[Nifty OAuth] Exchanging code for token. redirect_uri=", redirectUri, "clientId starts=", cred.clientId.slice(0, 6));
      const tokenResp = await fetch("https://openapi.niftypm.com/oauth/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Basic ${basic}`,
        },
        body: JSON.stringify({
          code,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }),
      });
      console.log("[Nifty OAuth] Token response status:", tokenResp.status);
      if (!tokenResp.ok) {
        const body = await tokenResp.text();
        console.error("[Nifty OAuth] Token exchange failed:", tokenResp.status, body.slice(0, 1000));
        res.redirect(`/?oauth_error=nifty_token&detail=${encodeURIComponent(body.slice(0, 200))}`);
        return;
      }
      const raw = await tokenResp.json() as Record<string, unknown>;
      // Nifty may wrap the response (some endpoints return {data: {...}}). Tolerate both.
      const tokenData = (raw.access_token ? raw : (raw.data as Record<string, unknown> | undefined) ?? {}) as {
        access_token: string;
        refresh_token?: string;
        expires_in?: number;
        scope?: string;
        token_type?: string;
      };
      if (!tokenData.access_token) {
        console.error("[Nifty OAuth] Token response had no access_token. Raw keys:", Object.keys(raw));
        res.redirect(`/?oauth_error=nifty_token&detail=${encodeURIComponent('no_access_token_in_response')}`);
        return;
      }

      // Fetch /users/me to capture account identity for the rail UI.
      const meResp = await fetch("https://openapi.niftypm.com/api/v1.0/users/me", {
        headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: "application/json" },
      });
      let me: { id?: string; email?: string; name?: string } = {};
      if (meResp.ok) {
        try { me = await meResp.json() as typeof me; } catch { /* tolerate */ }
      }

      // Nifty returns scope as a JSON array (despite OpenAPI saying string),
      // and mysql2 serializes arrays as `(a,b,c)` tuples — which is valid for
      // IN (?) but blows up an INSERT VALUES slot. Coerce to a CSV string.
      // While we're at it, defensively coerce every text field to string.
      const toStr = (v: unknown): string | null => {
        if (v == null) return null;
        if (Array.isArray(v)) return v.map(x => String(x)).join(',');
        if (typeof v === 'object') return JSON.stringify(v);
        return String(v);
      };
      try {
        await db.upsertExternalSourceCredential({
          userId: stateData.userId,
          source: "nifty",
          apiToken: toStr(tokenData.access_token) ?? '',
          refreshToken: toStr(tokenData.refresh_token),
          expiresAt: tokenData.expires_in ? new Date(Date.now() + tokenData.expires_in * 1000) : null,
          scope: toStr(tokenData.scope),
          accountEmail: toStr(me.email),
          accountDisplayName: toStr(me.name),
          accountExternalId: me.id != null ? String(me.id) : null,
          // Keep clientId/clientSecret as-is — they're already stored.
          clientId: cred.clientId,
          clientSecret: cred.clientSecret,
        });
      } catch (dbErr) {
        // Drizzle wraps the mysql2 error; the real one is on .cause. Walk the
        // chain to find the first object with a MySQL .code or .sqlMessage.
        type SqlErr = { code?: string; errno?: number; sqlMessage?: string; sqlState?: string; message?: string; cause?: unknown };
        const chain: SqlErr[] = [];
        let cur: unknown = dbErr;
        for (let i = 0; i < 5 && cur; i++) {
          chain.push(cur as SqlErr);
          cur = (cur as SqlErr).cause;
        }
        const mysqlErr = chain.find(e => e.code || e.sqlMessage || e.errno) ?? chain[0];
        const detail = `${mysqlErr.code || 'err'}:${mysqlErr.errno || '?'} ${mysqlErr.sqlMessage || mysqlErr.message || ''}`.slice(0, 300);
        console.error("[Nifty OAuth] upsert failed. Chain:");
        chain.forEach((e, i) => console.error(`  [${i}]`, { code: e.code, errno: e.errno, sqlState: e.sqlState, sqlMessage: e.sqlMessage, message: e.message?.slice(0, 200) }));
        res.redirect(`/?oauth_error=nifty_db&detail=${encodeURIComponent(detail)}`);
        return;
      }
      res.redirect("/?oauth_success=nifty");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const stack = err instanceof Error ? err.stack?.slice(0, 500) : '';
      console.error("[Nifty OAuth] Callback error:", msg, stack);
      res.redirect(`/?oauth_error=nifty_server&detail=${encodeURIComponent(msg.slice(0, 200))}`);
    }
  });
}
