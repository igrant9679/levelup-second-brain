/**
 * /api/provision — the membership website's server-to-server calls (build -300).
 * The contract is docs/integrations/meyousocial.md; the logic is
 * websiteMembership.ts. The same shape as Producer Studio's provisioning API, so
 * the website's plugin speaks both.
 *
 *   POST /api/provision/ping                              {} → { ok, server: "levelup" }
 *   POST /api/provision/signup                            the workspace (and account) + a sign-in link
 *   PUT  /api/provision/memberships/:externalId           plan / status / seats / email
 *   POST /api/provision/memberships/:externalId/read      {} → { membership }
 *   POST /api/provision/sign-in-links                     { externalId } → { url, expiresAt }
 *
 * Every call is signed (X-LevelUp-Timestamp, X-LevelUp-Signature) over the RAW
 * body, so these routes read the bytes themselves and are registered BEFORE the
 * JSON body parsers (like the Stripe webhook). While MEMBERSHIP_API_SECRET is
 * unset or too short every route answers 404 and does nothing. Errors are
 * `{ error, code }` with 400 / 401 / 404 / 409 / 429. Every call that carries a
 * good signature is written to the audit log (`membership.*`); a sign-in link is
 * never written anywhere but the response body.
 */
import express, { type Express, type Request, type Response } from "express";
import { z } from "zod";
import * as M from "./websiteMembership";

const Source = z.string().trim().regex(/^[a-z0-9-]{2,40}$/, "source: a lowercase slug").default(M.DEFAULT_SOURCE);
const ExternalId = z.string().trim().min(1).max(120);
const Plan = z.string().trim().regex(/^[a-z0-9-]{1,40}$/, "a lowercase slug such as member, contributor, steward, founder or trial");
const Status = z.enum(M.MEMBERSHIP_STATUSES);
const Seats = z.number().int().min(1).max(10_000).nullable();
const Email = z.string().trim().email().max(320);

const SignupBody = z.object({
  source: Source,
  externalId: ExternalId,
  email: Email,
  name: z.string().trim().min(1).max(128),
  plan: Plan,
  status: Status.default("active"),
  seats: Seats.optional(),
  workspaceName: z.string().trim().min(1).max(120).optional(),
});
const UpdateBody = z.object({ source: Source, plan: Plan.optional(), status: Status.optional(), seats: Seats.optional(), email: Email.optional() });
const ReadBody = z.object({ source: Source });
const LinkBody = z.object({ source: Source, externalId: ExternalId });

type Ctx = { req: Request; wsId: number | null; signed: boolean };

/** The verified JSON body of a signed call (the signature is over the raw text). */
async function signedBody<T extends z.ZodTypeAny>(req: Request, ctx: Ctx, schema: T): Promise<z.infer<T>> {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
  await M.verifySignature({ timestamp: req.get("x-levelup-timestamp"), signature: req.get("x-levelup-signature"), body: raw });
  ctx.signed = true;
  let json: unknown;
  try { json = raw.trim() ? JSON.parse(raw) : {}; } catch { throw new M.ProvisionError(400, "invalid", "The body isn't JSON"); }
  if (!json || typeof json !== "object" || Array.isArray(json)) throw new M.ProvisionError(400, "invalid", "The body must be a JSON object");
  const r = schema.safeParse(json);
  if (!r.success) throw new M.ProvisionError(400, "invalid", r.error.issues.map((i: any) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
  return r.data;
}

const param = (req: Request) => {
  const r = ExternalId.safeParse(req.params?.externalId);
  if (!r.success) throw new M.ProvisionError(400, "invalid", "externalId: 1 to 120 characters");
  return r.data;
};

/** One line in the audit log for a signed call. Never the link, the secret or a signature. */
async function record(ctx: Ctx, action: string, detail: Record<string, unknown>) {
  try {
    const { audit } = await import("./audit");
    await audit({ user: null, req: ctx.req }, action, { targetType: "membership", targetId: (detail.externalId as string) ?? null, workspaceId: ctx.wsId, detail });
  } catch { /* auditing never fails the call */ }
}

export function registerProvisionRoutes(app: Express): void {
  const raw = express.raw({ type: () => true, limit: "64kb" });
  const handle = (route: string, fn: (req: Request, ctx: Ctx) => Promise<unknown>) => async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const ctx: Ctx = { req, wsId: null, signed: false };
    try {
      if (!M.provisioningOn()) { res.status(404).json({ error: "Not found", code: "not_found" }); return; }
      res.status(200).json(await fn(req, ctx));
    } catch (e: any) {
      if (e instanceof M.ProvisionError) {
        if (!ctx.signed) {
          // not from the website (or a broken clock / secret there): the reason only, never the headers
          if (e.status === 401) console.warn(`[provision] refused ${route}: ${e.message} (from ${String(req.ip || "?").slice(0, 45)})`);
        } else {
          void record(ctx, "membership.refused", { route, status: e.status, code: e.code, externalId: (req.params as any)?.externalId ?? undefined });
        }
        res.status(e.status).json({ error: e.message, code: e.code });
        return;
      }
      console.error(`[provision] ${route} failed:`, e?.message || e);
      res.status(500).json({ error: "LevelUp couldn't do that just now", code: "internal" });
    }
  };

  app.post("/api/provision/ping", raw, handle("ping", async (req, ctx) => {
    await signedBody(req, ctx, z.object({}).passthrough());
    await record(ctx, "membership.ping", {});
    return { ok: true, server: "levelup", time: Date.now() };
  }));

  app.post("/api/provision/signup", raw, handle("signup", async (req, ctx) => {
    const b = await signedBody(req, ctx, SignupBody);
    const r = await M.provision({ source: b.source, externalId: b.externalId, email: b.email, name: b.name, plan: b.plan, status: b.status, seats: b.seats ?? null, workspaceName: b.workspaceName });
    ctx.wsId = r.workspace.id;
    const signIn = await M.issueSignInLink(r.ownerMemberId);
    await record(ctx, "membership.provisioned", {
      source: b.source, externalId: b.externalId, plan: r.membership.plan, status: r.membership.status, seats: r.membership.seats,
      userCreated: r.user.created, workspaceCreated: r.workspace.created, signInLink: !!signIn,
    });
    return { user: r.user, workspace: r.workspace, membership: M.membershipDto(r.membership), signIn };
  }));

  app.put("/api/provision/memberships/:externalId", raw, handle("update", async (req, ctx) => {
    const b = await signedBody(req, ctx, UpdateBody);
    const { before, after } = await M.updateMembership(b.source, param(req), { plan: b.plan, status: b.status, seats: b.seats, email: b.email });
    ctx.wsId = after.workspaceId;
    await record(ctx, "membership.updated", {
      source: after.source, externalId: after.externalId,
      plan: after.plan, status: after.status, seats: after.seats,
      was: { plan: before.plan, status: before.status, seats: before.seats }, emailChanged: before.email !== after.email,
    });
    return { membership: M.membershipDto(after) };
  }));

  app.post("/api/provision/memberships/:externalId/read", raw, handle("read", async (req, ctx) => {
    const b = await signedBody(req, ctx, ReadBody);
    const m = await M.membershipByExternal(b.source, param(req));
    if (!m) throw new M.ProvisionError(404, "not_found", "No such membership");
    ctx.wsId = m.workspaceId;
    await record(ctx, "membership.read", { source: m.source, externalId: m.externalId });
    return { membership: M.membershipDto(m) };
  }));

  app.post("/api/provision/sign-in-links", raw, handle("sign-in-links", async (req, ctx) => {
    const b = await signedBody(req, ctx, LinkBody);
    const m = await M.membershipByExternal(b.source, b.externalId);
    if (!m) throw new M.ProvisionError(404, "not_found", "No such membership");
    ctx.wsId = m.workspaceId;
    const { getWorkspace, invalidateWorkspace } = await import("./workspace");
    invalidateWorkspace(m.workspaceId);
    const ws = await getWorkspace(m.workspaceId);
    if (!ws || String(ws.status || "active") !== "active" || ws.deletedAt || !ws.ownerUserId) throw new M.ProvisionError(409, "conflict", "The workspace this membership made is closed.");
    const link = await M.issueSignInLink(ws.ownerUserId);
    if (!link) throw new M.ProvisionError(429, "quota", "Too many sign-in links for this account in the last hour");
    await record(ctx, "membership.signin_link", { source: m.source, externalId: m.externalId });
    return link;
  }));

  // anything else under /api/provision: a JSON 404, never the app's page
  app.all("/api/provision/*", (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    res.status(404).json({ error: "Not found", code: "not_found" });
  });
}
