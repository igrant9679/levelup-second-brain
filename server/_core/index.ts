import "dotenv/config";
import express from "express";
import { createServer } from "http";
import net from "net";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { registerProviderOAuthCallbacks } from "../routers/oauth-callbacks";
import { registerStorageProxy } from "./storageProxy";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { sdk } from "./sdk";
import { registerBookmarkletRoutes } from "./bookmarklet";
import { installServerErrorCapture } from "./errorLog";
import * as dbHelpers from "../db";
import { sendEmail } from "./sendEmail";
import { deleteOldEmailDeliveryLogs, deleteOldScheduledTaskLogs, insertScheduledTaskLog } from "../db";
import { processScheduledReports, startScheduledReportsCron } from "./scheduledReports";
import { startExternalTasksCron } from "./externalTasksCron";
import { startRecurrenceCron } from "./recurrenceEngine";
import { startDailyDigestCron } from "./dailyDigestEmail";
import { startWeeklyReviewCron } from "./weeklyReviewEmail";
import { startCoachCron } from "./coachCron";
import { startPmCron } from "./pmDelegation";
import { startSimplefinAutoSyncCron } from "./simplefinAutoSync";
import { startAutomationCron } from "./automationEngine";
import { startBackupCron } from "./backup";
import { installShutdown } from "./lifecycle";
import { installBodyParsers } from "./bodyLimits";
import { registerFileRoutes } from "./fileProxy";
import { registerInboundMailRoute } from "./platformInbound";

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  // Everything logged with console.error from here on is also kept in the
  // error log (Settings → Admin → Health & audit).
  installServerErrorCapture();
  // Audit 3: sessions, reply tokens and sign-in state are signed with JWT_SECRET — never run without
  // one (an empty secret means anyone can forge a session). A short one is reported, not refused
  // (refusing would take a running site down on deploy).
  if (process.env.NODE_ENV === "production") {
    const js = String(process.env.JWT_SECRET || "");
    if (!js) { console.error("[startup] JWT_SECRET is not set — refusing to start (sessions could be forged)."); process.exit(1); }
    if (js.length < 32) console.error("[startup] JWT_SECRET is shorter than 32 characters — set a longer random value on Railway.");
  }
  const app = express();
  const server = createServer(app);
  // A meeting recording can take a while to arrive on a slow connection (-347): allow 15 minutes for a
  // whole request (Node's default is 5). Slow HEADERS are still cut off after a minute.
  server.requestTimeout = 15 * 60_000;
  // Deploys send SIGTERM: let running cron passes finish (up to 20 s) and
  // hand unsent emails back to the ledger before exiting (-264).
  installShutdown(server);
  // Multi-workspace (-278): workspace 1 has its owner and the platform has its
  // operator before the first request is served. Idempotent; never throws.
  await (await import("./workspace")).ensureWorkspaceBootstrap();
  // Trust the platform's reverse proxy (Railway, etc.) so req.protocol/req.secure
  // reflect the real client→edge protocol. This makes the session cookie's
  // `secure` flag get set correctly when the request came in over HTTPS.
  app.set("trust proxy", 1);
  // Security headers (no new dependency). The legacy client relies on inline
  // scripts and onclick handlers, so script-src can't be locked down yet;
  // what is enforced here is safe for it: nobody may frame the app
  // (clickjacking), no plugins, no <base> hijack, no MIME sniffing.
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-Frame-Options", "DENY");
    if (!res.getHeader("Content-Security-Policy")) {
      res.setHeader("Content-Security-Policy", "frame-ancestors 'none'; object-src 'none'; base-uri 'self'");
    }
    if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=15552000");
    next();
  });
  // Body parsers (audit F22): 1 MB unless the request carries a valid session
  // cookie; signed-in requests keep ~200 MB (a 100 MB import is ~133 MB of
  // base64, appData.save sends lists up to ~16M chars). See bodyLimits.ts.
  // Stripe signs the raw bytes of its webhooks: this route reads them itself and
  // must come BEFORE the JSON parsers (-279). 404 until Stripe is configured.
  (await import("./stripeWebhook")).registerStripeWebhook(app);
  // The membership website's signed provisioning calls read their raw bytes too (-300).
  // 404 until MEMBERSHIP_API_SECRET (32+ characters) is set. docs/integrations/meyousocial.md
  (await import("./provisionApi")).registerProvisionRoutes(app);
  // A meeting's recording arrives as raw bytes and is streamed on to file storage (-347): before the parsers too.
  (await import("./meetingUpload")).registerMeetingUpload(app, sdk);
  // Hedy says a session ended (-349): signed over the raw bytes, so before the parsers too.
  (await import("./hedyWebhook")).registerHedyWebhook(app);
  installBodyParsers(app, (req) => sdk.hasValidSessionCookie(req));
  registerStorageProxy(app);
  // Private uploads, signed-in only (audit F35).
  registerFileRoutes(app);
  // Replies to platform mail, delivered by the mail provider (-278). 404 unless MAIL_INBOUND_SECRET is set.
  registerInboundMailRoute(app);
  registerOAuthRoutes(app);
  registerProviderOAuthCallbacks(app);

  // ---- Scheduled task endpoint: daily OAuth token expiry check ----
  // Called by the Manus scheduled task agent via POST with the session cookie.
  // Sends per-user expiry emails (7-day window) AND a consolidated owner notification (3-day window).
  app.post("/api/scheduled/check-expiry", async (req, res) => {
    const startMs = Date.now();
    try {
      const user = await sdk.authenticateRequest(req).catch(() => null);
      if (!user) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      // Global job (every workspace's tokens + log retention): platform operator only (-278).
      if (!(await (await import("./workspace")).isOperator(user as any))) { res.status(403).json({ error: "Operator only" }); return; }

      const today = new Date().toISOString().slice(0, 10);

      // --- Configurable log retention cleanup ---
      const retentionSetting = await dbHelpers.getSystemSetting("logRetentionDays").catch(() => undefined);
      const retentionDays = retentionSetting ? Math.max(7, parseInt(retentionSetting, 10)) : 90;
      const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
      const [deletedTaskLogs, deletedEmailLogs] = await Promise.all([
        deleteOldScheduledTaskLogs(cutoffMs).catch(() => 0),
        deleteOldEmailDeliveryLogs(cutoffMs).catch(() => 0),
      ]);
      if (deletedTaskLogs > 0 || deletedEmailLogs > 0) {
        console.log(`[check-expiry] Cleaned up ${deletedTaskLogs} task log(s) and ${deletedEmailLogs} email log(s) older than ${retentionDays} days`);
      }

      // --- Per-user emails (7-day window) ---
      const emailDedupeKey = `expiry_email_sent_${today}`;
      const emailAlreadySent = await dbHelpers.getSystemSetting(emailDedupeKey);
      let emailResult: { notified: boolean; count?: number; reason?: string } = { notified: false, reason: "Already sent today" };

      if (!emailAlreadySent) {
        const expiring7 = await dbHelpers.getAllExpiringTokens(7);
        let sent = 0;
        for (const t of expiring7) {
          const userEmail = t.userEmail;
          if (!userEmail) continue;
          const expiresAt = t.expiresAt instanceof Date ? t.expiresAt : new Date(t.expiresAt as string | number);
          const diffMs = expiresAt.getTime() - Date.now();
          const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
          const providerLabel = t.provider === "microsoft" ? "Microsoft 365" : "Google Workspace";
          const timeStr = diffMs <= 0 ? "has expired" : `expires in ${diffDays} day${diffDays === 1 ? "" : "s"}`;
          const connectedEmail = t.email ?? "your connected account";
          const siteBase = (process.env.VITE_OAUTH_PORTAL_URL ?? "").replace(/\/+$/, "");
          const reconnectUrl = siteBase ? `${siteBase}/?goto=accounts&provider=${t.provider}` : "";
          const reconnectBtn = reconnectUrl
            ? `<a href="${reconnectUrl}" style="background:#7c3aed;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600;display:inline-block">🔗 Reconnect ${providerLabel} now</a>`
            : `<span style="color:#888">Log in to LevelUp and go to Settings → Accounts → ${providerLabel} → Refresh Token.</span>`;
          const html = `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#0b0f1a;color:#e2e8f0;border-radius:12px"><h2 style="color:#a78bfa;margin-top:0">⚠ Action required: Reconnect your ${providerLabel} account</h2><p>Your <strong>${providerLabel}</strong> connection (<em>${connectedEmail}</em>) ${timeStr}.</p><p>Once expired, LevelUp will no longer be able to sync your calendar, mail, or contacts from this account.</p><p style="margin-top:24px">${reconnectBtn}</p><p style="color:#888;font-size:12px;margin-top:24px">Or go to Settings → Accounts → ${providerLabel} → Refresh Token to reconnect manually.</p></div>`;
          const ok = await sendEmail({ to: userEmail, subject: `Action required: Your ${providerLabel} connection ${timeStr}`, html, senderUserId: null, recipientUserId: (t as any).userId ?? null });
          if (ok) sent++;
        }
        await dbHelpers.setSystemSetting(emailDedupeKey, "1");
        emailResult = { notified: expiring7.length > 0, count: sent };
      }

      // --- Owner notification (3-day window) ---
      const notifDedupeKey = `expiry_notif_sent_${today}`;
      const notifAlreadySent = await dbHelpers.getSystemSetting(notifDedupeKey);
      let ownerResult: { notified: boolean; count?: number; reason?: string } = { notified: false, reason: "Already notified today" };

      if (!notifAlreadySent) {
        const expiring3 = await dbHelpers.getAllExpiringTokens(3);
        if (expiring3.length > 0) {
          const lines = expiring3.map(t => {
            const expiresAt = t.expiresAt instanceof Date ? t.expiresAt : new Date(t.expiresAt as string | number);
            const diffMs = expiresAt.getTime() - Date.now();
            const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
            const timeStr = diffMs <= 0 ? "EXPIRED" : `expires in ${diffDays} day${diffDays === 1 ? "" : "s"}`;
            const name = t.userName ?? t.userEmail ?? `User #${t.userId}`;
            return `• ${name} — ${t.provider} (${t.email ?? "no email"}) — ${timeStr}`;
          });
          const { notifyOwner } = await import("./notification");
          await notifyOwner({
            title: `⚠ ${expiring3.length} OAuth token${expiring3.length === 1 ? "" : "s"} expiring soon`,
            content: `The following connected OAuth tokens are expiring or have expired:\n\n${lines.join("\n")}\n\nAsk affected users to reconnect in Settings → Accounts.`,
          });
          await dbHelpers.setSystemSetting(notifDedupeKey, "1");
          ownerResult = { notified: true, count: expiring3.length };
        } else {
          ownerResult = { notified: false, reason: "No tokens expiring within 3 days" };
        }
      }

      const durationMs = Date.now() - startMs;
      await insertScheduledTaskLog({
        taskName: "check-expiry",
        emailsSent: emailResult.count ?? 0,
        ownerNotified: ownerResult.notified ? 1 : 0,
        durationMs,
        error: null,
      });

      res.json({ success: true, emailResult, ownerResult, durationMs });
    } catch (err) {
      const durationMs = Date.now() - startMs;
      const errorMsg = String(err);
      console.error("[check-expiry] Error:", err);
      // Still log the failure
      await insertScheduledTaskLog({
        taskName: "check-expiry",
        emailsSent: 0,
        ownerNotified: 0,
        durationMs,
        error: errorMsg,
      }).catch(() => {});
      res.status(500).json({ error: errorMsg });
    }
  });

  // ---- Manual trigger: scheduled reports run ----
  // Lets the Manus scheduled task agent (or a curl with admin auth) force
  // an immediate scan in addition to the in-process hourly setInterval.
  app.post('/api/scheduled/run-reports', async (req, res) => {
    try {
      const user = await sdk.authenticateRequest(req).catch(() => null);
      if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }
      // Processes every workspace's reports: platform operator only (-278).
      if (!(await (await import("./workspace")).isOperator(user as any))) { res.status(403).json({ error: 'Operator only' }); return; }
      const stats = await processScheduledReports();
      res.json({ success: true, ...stats });
    } catch (err) {
      console.error('[run-reports] Error:', err);
      res.status(500).json({ error: String(err) });
    }
  });

  // ---- Liveness + database: GET /api/health (-256) ----
  // Public, no data. 200 {ok, db:'up'} when MySQL answers SELECT 1 within 3 s,
  // else 503 — so Railway's health check (Settings → Deploy → Healthcheck
  // path: /api/health) keeps the previous deploy running when a new one
  // can't reach the database. The old system.health never touched it.
  app.get('/api/health', async (_req, res) => {
    try {
      const { getDb } = await import('../db');
      const { sql } = await import('drizzle-orm');
      const db = await getDb();
      if (!db) throw new Error('no database connection');
      await Promise.race([db.execute(sql`SELECT 1`), new Promise((_, rej) => setTimeout(() => rej(new Error('database did not answer in 3 s')), 3000))]);
      res.set('Cache-Control', 'no-store').json({ ok: true, db: 'up', build: process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) || null });
    } catch (e: any) {
      res.status(503).set('Cache-Control', 'no-store').json({ ok: false, db: 'down', error: String(e?.message || e).slice(0, 120) });
    }
  });

  // ---- Storage backend health check: GET /api/storage-status ----
  // Auth-gated. Runs a live test upload via the active backend so the user
  // can confirm the S3 / Google Drive env vars are wired correctly without
  // running a full document import. Open it in a logged-in browser tab.
  app.get('/api/storage-status', async (req, res) => {
    try {
      const user = await sdk.authenticateRequest(req).catch(() => null);
      if (!user) {
        res.status(401).send('<html><body style="font-family:sans-serif;padding:40px"><h2>Unauthorized</h2><p>Open this page while logged in to LevelUp.</p></body></html>');
        return;
      }
      // Runs a live upload against the platform's storage account: platform operator only (-278).
      if (!(await (await import("./workspace")).isOperator(user as any))) {
        if (req.query.json != null) { res.status(403).json({ ok: null, backend: null, error: 'Only the workspace owner can run the storage check.' }); return; }
        res.status(403).send('<html><body style="font-family:sans-serif;padding:40px"><h2>Owner only</h2></body></html>');
        return;
      }
      const { storageSelfTest, storageConfigSummary } = await import('../storage');
      const r = await storageSelfTest();
      // JSON mode (?json=1) — consumed by the Settings → Sync "Storage Health"
      // card so a dead credential surfaces in the app instead of hiding until
      // imports silently bloat notes again.
      if (req.query.json != null) {
        res.json({
          ok: r.ok,
          backend: r.backend,
          error: r.ok ? null : (r.error ?? null),
          url: r.ok ? (r.url ?? null) : null,
          checkedAt: new Date().toISOString(),
        });
        return;
      }
      const cfg = storageConfigSummary();
      const labels: Record<string, string> = { s3: 'S3-compatible', drive: 'Google Drive', forge: 'Manus Forge (legacy)', none: 'Not configured' };
      const esc = (s: string) => s.replace(/[<>&]/g, c => c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&amp;');
      const icon = r.ok ? '✅' : (r.backend === 'none' ? '⚠️' : '❌');
      const color = r.ok ? '#16a34a' : '#dc2626';
      const cfgRows = cfg.map(c => `<tr><td style="padding:3px 14px 3px 0;color:#6b7280">${esc(c.label)}</td><td style="padding:3px 0;font-family:ui-monospace,monospace">${esc(c.value)}</td></tr>`).join('');
      res.send(`<html><head><title>Storage status</title><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:48px auto;padding:0 20px;line-height:1.6;color:#1f2937">
        <h2 style="margin-bottom:4px">${icon} Storage backend</h2>
        <p style="font-size:15px"><strong>Active backend:</strong> ${labels[r.backend] || r.backend}</p>
        <p style="font-size:15px;color:${color}"><strong>Live upload test:</strong> ${r.ok ? 'PASSED' : 'FAILED'}</p>
        ${r.ok && r.url ? `<p style="font-size:13px;color:#6b7280">Test file uploaded to:<br><a href="${esc(r.url)}">${esc(r.url)}</a><br><span style="font-size:12px">(harmless few-byte file in the <code>_healthcheck</code> path — safe to delete)</span></p>` : ''}
        ${!r.ok && r.error ? `<pre style="background:#f3f4f6;padding:12px;border-radius:6px;font-size:12px;white-space:pre-wrap;color:#991b1b">${esc(r.error)}</pre>` : ''}
        ${cfgRows ? `<h3 style="font-size:14px;margin:20px 0 4px">Configuration</h3><table style="font-size:13px;border-collapse:collapse">${cfgRows}</table><p style="font-size:12px;color:#9ca3af;margin-top:6px">Values shown masked (length + first/last 3 chars) to spot truncation or stray whitespace.</p>` : ''}
        ${r.backend === 'none' ? `<p style="font-size:13px;color:#6b7280">Set the Google Drive (or S3) env vars on Railway, then reload this page.</p>` : ''}
      </body></html>`);
    } catch (err) {
      console.error('[storage-status] Error:', err);
      res.status(500).send('<html><body style="font-family:sans-serif;padding:40px"><h2>Error</h2><pre>' + String(err) + '</pre></body></html>');
    }
  });

  registerBookmarkletRoutes(app, sdk);
  (await import("./fleetApi")).registerFleetRoutes(app); // Mission Control (build -295)
  (await import("./mcp")).registerMcpRoutes(app); // LevelUp for Claude, owner only (build -319)
  (await import("./mailFiles")).registerMailFileRoutes(app); // attachments of copied mail (build -326)
  (await import("./recipientConfirm")).registerRecipientConfirmRoutes(app);

  // ---- Public bookmark share endpoint: GET /api/share/:token ----
  // Returns share metadata + bookmarks for a given share token (no auth required).
  app.get('/api/share/:token', async (req, res) => {
    try {
      const { token } = req.params;
      if (!token || token.length > 64) {
        res.status(400).json({ error: 'Invalid token' });
        return;
      }
      const { getShareByToken, getCollectionBookmarks, getBookmarkById } = await import('../db');
      const share = await getShareByToken(token);
      if (!share) {
        res.status(404).json({ error: 'Share not found' });
        return;
      }
      // Check expiry
      if (share.expiresAt && new Date(share.expiresAt) < new Date()) {
        res.status(410).json({ error: 'This share link has expired' });
        return;
      }
      // Increment view count (fire-and-forget)
      const { incrementShareViewCount } = await import('../db');
      incrementShareViewCount(token).catch(() => {});
      // Fetch bookmarks
      let bookmarks: any[] = [];
      if (share.shareType === 'collection' && share.collectionId) {
        bookmarks = await getCollectionBookmarks(share.collectionId, share.userId);
      } else if (share.shareType === 'selection' && share.bookmarkIds) {
        const ids: number[] = JSON.parse(share.bookmarkIds as string);
        const results = await Promise.all(ids.map(id => getBookmarkById(id, share.userId)));
        bookmarks = results.filter(Boolean);
      }
      res.json({
        title: share.title,
        description: share.description,
        shareType: share.shareType,
        createdAt: share.createdAt,
        expiresAt: share.expiresAt,
        bookmarks,
      });
    } catch (err) {
      console.error('[share] Error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
      // Unexpected failures go to the error log (via console.error); expected
      // ones (bad input, not signed in, forbidden) are the caller's business.
      onError({ error, path }) {
        if (error.code === "INTERNAL_SERVER_ERROR") console.error(`[trpc ${path ?? "?"}]`, error.cause instanceof Error ? error.cause : error);
      },
    })
  );
  // Front page, Terms and Privacy (-290). Before the app's static files: "/" shows the
  // front page only to a first-time visitor once sign-up is offered (publicPages.ts).
  (await import("./publicPages")).registerPublicPages(app);
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);

  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
    // Kick off the hourly scheduled-reports tick. Safe to call multiple times.
    try { startScheduledReportsCron(); } catch (e) { console.error('[startup] scheduled-reports cron failed:', e); }
    // Kick off the hourly external-tasks puller (Smartsheet + Nifty).
    try { startExternalTasksCron(); } catch (e) { console.error('[startup] external-tasks cron failed:', e); }
    // Kick off the daily recurrence-engine tick (materialize next instances).
    try { startRecurrenceCron(); } catch (e) { console.error('[startup] recurrence cron failed:', e); }
    // Kick off the daily morning-digest email cron (15-min granularity).
    try { startDailyDigestCron(); } catch (e) { console.error('[startup] daily-digest cron failed:', e); }

    try { startSimplefinAutoSyncCron(); } catch (e) { console.error('[startup] simplefin-sync cron failed:', e); }
    // Kick off the weekly-review email cron (30-min granularity, Fri default).
    try { startWeeklyReviewCron(); } catch (e) { console.error('[startup] weekly-review cron failed:', e); }
    try { startCoachCron(); } catch (e) { console.error('[startup] coach cron failed:', e); }
    try { startPmCron(); } catch (e) { console.error('[startup] pm cron failed:', e); }
    // Kick off the automation rules cron (15-min granularity).
    try { startAutomationCron(); } catch (e) { console.error('[startup] automation cron failed:', e); }
    // Nightly encrypted, verified database backup to private storage (build -226).
    try { startBackupCron(); } catch (e) { console.error('[startup] backup cron failed:', e); }
    // -306: AI spending limits — 80 % / 100 % alerts, every 30 minutes (and soon after each cost).
    try { void import('./aiBudget').then((m) => m.startAIBudgetJob()).catch(e => console.error('[startup] ai-budget job failed:', e)); } catch (e) { console.error('[startup] ai-budget job failed:', e); }
    // Daily (-278): workspaces closed more than 30 days ago are removed for good.
    try {
      const purge = () => { void import('./lifecycle').then(({ job }) => job('workspace-purge', async () => { await (await import('./workspaceAdmin')).purgeDeletedWorkspaces(); })).catch(e => console.error('[workspace] purge tick failed:', e)); };
      setTimeout(purge, 10 * 60 * 1000);
      setInterval(purge, 24 * 60 * 60 * 1000);
    } catch (e) { console.error('[startup] workspace purge job failed:', e); }
    // -357: ended website memberships: the owner's emails (read-only until when; 7 days before it is listed for deletion). Deletes nothing.
    void import('./membershipEnd').then((m) => m.startMembershipNoticesJob()).catch(e => console.error('[startup] membership notices job failed:', e));
    // -326: copy new mail of the accounts people chose to copy, every 5 minutes.
    void import('./mailSync').then((m) => m.startMailJob()).catch(e => console.error('[startup] mail job failed:', e));
    // -347: meetings waiting to be turned into text and summarized (resumed after a restart), and their 30-day trash.
    void import('./meetingJob').then((m) => m.startMeetingJob()).catch(e => console.error('[startup] meeting job failed:', e));
    void import('./meetingEmail').then((m) => m.startMeetingMailJob()).catch(e => console.error('[startup] meeting email job failed:', e));
    void import('./hedyJob').then((m) => m.startHedyJob()).catch(e => console.error('[startup] Hedy job failed:', e));
    void import('./aboutMeJob').then((m) => m.startAboutMeJob()).catch(e => console.error('[startup] About me job failed:', e));
    // -354: emails about unread team messages, and asking for the regular updates a task's owner set.
    void import('./chatJob').then((m) => m.startChatJob()).catch(e => console.error('[startup] messages job failed:', e));
    // File moves between a workspace's storages (-283): a stored job worked through in slices, resumed after a restart.
    try { void import('./workspaceFiles').then((m) => m.startFileMoveJob()).catch(e => console.error('[startup] file-move job failed:', e)); } catch (e) { console.error('[startup] file-move job failed:', e); }
    // Daily (-279): trial / failed-payment reminders to owners, seat counts of per-seat plans, stale sign-up requests.
    try {
      const billingTick = () => { void import('./lifecycle').then(({ job }) => job('billing-daily', async () => {
        const b = await import('./billing');
        await b.billingReminders();
        await b.syncAllSeats();
        // Audit 3: catch up on missed webhooks, and stop subscriptions of closed workspaces whose cancel failed
        await b.refreshAllSubscriptions();
        await b.cancelClosedSubscriptions();
        await (await import('./signup')).pruneSignups();
      })).catch(e => console.error('[billing] daily tick failed:', e)); };
      setTimeout(billingTick, 6 * 60 * 1000);
      setInterval(billingTick, 12 * 60 * 60 * 1000);
    } catch (e) { console.error('[startup] billing job failed:', e); }
    // One-time (-253): invited teammates become ordinary members; the owner grants admin.
    import('./roleMigration').then(m => m.demoteInvitedAdminsOnce()).catch(e => console.error('[startup] role change failed:', e));
    // One-time (audit F25): encrypt secrets still stored in plaintext. Never throws.
    import('./secretsMigration').then(m => m.encryptExistingSecretsOnce()).catch(e => console.error('[startup] secrets encryption pass failed:', e));
    // Atlas integration env-var boot diagnostic. Prints only the
    // configured/length status — never the value — so logs are safe.
    try {
      const u = (process.env.ATLAS_SYNC_URL || '').trim();
      const t = (process.env.ATLAS_SYNC_TOKEN || '').trim();
      console.log(`[atlas] env check — ATLAS_SYNC_URL: ${u ? `configured (${u.length} chars, host=${(u.match(/^https?:\/\/([^/]+)/)||[])[1] || 'unparsable'})` : 'MISSING'} · ATLAS_SYNC_TOKEN: ${t ? `configured (${t.length} chars)` : 'MISSING'}`);
    } catch (e) { console.error('[startup] atlas env diag failed:', e); }
  });
}

startServer().catch(console.error);
