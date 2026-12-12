/**
 * GET /api/mail/file/<message id>/<n> — one attachment of the signed-in person's own mail (build
 * -326), fetched from the mailbox when asked for and never stored. Only pictures and PDFs open in the
 * browser; everything else downloads, as plain bytes, so a file someone emailed can't run here.
 */
import type { Express, Request, Response } from "express";
import { MailError } from "./mailTypes";

const PICTURE: Record<string, string> = { "image/png": "image/png", "image/jpeg": "image/jpeg", "image/jpg": "image/jpeg", "image/gif": "image/gif", "image/webp": "image/webp" };

type Deps = { authenticate: (req: Request) => Promise<{ id: number } | null>; fetchFile: (userId: number, id: number, n: number) => Promise<{ att: { name: string; type: string }; bytes: Buffer } | null> };
export function registerMailFileRoutes(app: Express, deps?: Partial<Deps>): void {
  const authenticate = deps?.authenticate || (async (r: Request) => (await import("./sdk")).sdk.authenticateRequest(r) as any);
  const fetchFile = deps?.fetchFile || (async (u: number, id: number, n: number) => (await import("./mailSync")).attachmentOf(u, id, n));
  app.get("/api/mail/file/:id/:n", async (req: Request, res: Response) => {
    const no = (code: number, text: string) => { res.status(code).type("text/plain").send(text); };
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    const id = Number(req.params.id), n = Number(req.params.n);
    const user = await authenticate(req).catch(() => null);
    if (!user) return no(401, "Sign in to open this file.");
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isInteger(n) || n < 0 || n > 999) return no(400, "Bad file reference.");
    try {
      const f = await fetchFile(user.id, id, n);
      if (!f) return no(404, "File not found.");
      const type = f.att.type.split(";")[0].trim().toLowerCase();
      const open = PICTURE[type] || (type === "application/pdf" && req.query.open === "1" ? type : "");
      const name = f.att.name.replace(/[\r\n"\\/]/g, "_").slice(0, 150) || "file";
      res.setHeader("Content-Type", open || "application/octet-stream");
      res.setHeader("Content-Disposition", `${open && req.query.save !== "1" ? "inline" : "attachment"}; filename="${name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`);
      if (open !== "application/pdf") res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
      res.setHeader("Content-Length", String(f.bytes.length));
      res.end(f.bytes);
    } catch (e) {
      if (e instanceof MailError) return no(e.status === 404 ? 404 : 502, e.status === 404 ? "That file is no longer in the mailbox." : e.message);
      console.error("[mail] file failed:", String((e as any)?.message || e).slice(0, 200));
      no(500, "Could not open this file.");
    }
  });
}
