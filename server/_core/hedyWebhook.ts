/**
 * POST /api/hooks/hedy/:token (build -349): Hedy says a session ended. Registered BEFORE the body
 * parsers, because the signature is over the raw bytes.
 *
 * The token in the address names one member's connection; the signature (X-Hedy-Signature, hex
 * HMAC-SHA256 of the raw body with that connection's secret) proves Hedy sent it. Hedy wants an
 * answer within 5 seconds, so the answer is immediate and the import runs afterwards. The body is
 * only a signal: the session itself is read again from Hedy's API with the member's own key. A session
 * that is here already is brought up to date (-352), in case it came in while it was still running.
 */
import express, { type Express, type Request, type Response } from "express";
import { byHookToken } from "./meetingSources";
import { importHedySession, verifyHedySignature } from "./hedy";

const WANTED = new Set(["session.ended", "session.exported"]);

export function registerHedyWebhook(app: Express): void {
  app.post("/api/hooks/hedy/:token", express.raw({ type: () => true, limit: "2mb" }), async (req: Request, res: Response) => {
    try {
      const token = String(req.params.token || "");
      const { rlHit } = await import("./rateLimit");
      if (!(await rlHit(`hedy-hook:${token.slice(0, 64)}`, 120, 3_600_000))) { res.status(429).type("text/plain").send("Too many"); return; }
      const conn = await byHookToken(token);
      if (!conn) { res.status(404).type("text/plain").send("Not found"); return; }
      const raw = Buffer.isBuffer(req.body) ? (req.body as Buffer) : Buffer.from("");
      if (!verifyHedySignature(raw, req.headers["x-hedy-signature"], conn.hookSecret)) { res.status(401).type("text/plain").send("Bad signature"); return; }
      let evt: any = null;
      try { evt = JSON.parse(raw.toString("utf8")); } catch { evt = null; }
      const kind = String(evt?.event || req.headers["x-hedy-event"] || "");
      const sessionId = String(evt?.sessionId ?? evt?.session_id ?? "").slice(0, 70);
      res.status(200).json({ received: true });
      if (!WANTED.has(kind) || !sessionId || !conn.settings.import) return;
      const { isActiveMember } = await import("./workspace");
      if (!(await isActiveMember(conn.userId))) return;
      void importHedySession(conn.userId, conn, sessionId).catch((e) => console.error("[hedy] import from webhook failed:", String(e?.message || e).slice(0, 200)));
    } catch (e) {
      console.error("[hedy] webhook failed:", String((e as any)?.message || e).slice(0, 200));
      if (!res.headersSent) res.status(500).type("text/plain").send("Error");
    }
  });
}
