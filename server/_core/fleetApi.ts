/**
 * The door Mission Control knocks on (build -295). Mission Control runs on the owner's own computers and
 * accepts no connections, so it calls these with the key the owner made in LevelUp (Fleet → Connect):
 *
 *   GET  /api/fleet/v1/ping              who the key belongs to
 *   GET  /api/fleet/v1/items             hand-offs to work on (open ones, recent finished, unacknowledged cancels)
 *   POST /api/fleet/v1/items/:id         {action, machine, …} — one step of fleet.ts's state machine
 *   PUT  /api/fleet/v1/outbox            {items} — what Mission Control says the owner should do
 *   GET  /api/fleet/v1/context           the owner's client programs and goals (names), for areas
 *   PUT  /api/fleet/v1/overview          {overview} — Mission Control's picture of the fleet (build -298)
 *   POST /api/fleet/v1/capture           {kind: task|event, ref, …} — a reminder task or calendar event from the owner's email (build -346)
 *   PUT  /api/fleet/v1/money             {items} — payments the owner's email says are due or were paid (build -346)
 *
 * After a change Mission Control makes, the owner gets a push notice when their setting says so
 * (`fleetNotify`: needs | all | off; fleet.ts `fleetNotice`). `items` also says when the owner last asked
 * for a fresh overview (`overviewAskedAt`).
 *
 * Every answer is no-store. A wrong or missing key counts against the caller's address: 20 a quarter hour.
 * The key must still belong to the workspace's owner, and the Fleet must still be allowed there.
 */
import type { Express } from "express";
import { fleetTransition, keyMatches, parseFleetKey, cleanOutbox, cleanOverview, fleetNotice, FLEET_NOTIFY, plain, type FleetNotify } from "./fleet";
import { fleetStore, fleetAllowed } from "./fleetStore";
import { blocked, hit, clientIp } from "./rateLimit";
import { cleanCapture, captureArgs, createdId, alreadyOnDay, cleanMoneyFeed } from "./fleetCapture";

export interface FleetDeps {
  readKey(wsId: number): Promise<string | undefined>;
  loadUser(userId: number): Promise<any | null>;
  allowed(user: any): Promise<boolean>;
  seen(wsId: number, machine: string): Promise<void>;
  /** the owner's notice setting (default "needs") */
  notifyMode(wsId: number): Promise<FleetNotify>;
  /** a push notice to the owner's devices */
  push(userId: number, p: { title: string; body: string; url: string; tag: string }): Promise<void>;
  /** build -346: one of LevelUp for Claude's tools, run as the owner */
  tool(user: any, name: string, args: Record<string, unknown>): Promise<{ text: string; isError?: boolean; changed?: { kind: string; id: string; action: string } }>;
  audit(user: any, req: any, action: string, target: { targetType: string; targetId: string }): Promise<void>;
}
const defaultDeps: FleetDeps = {
  async readKey(wsId) {
    const { getWorkspaceSetting } = await import("./workspace");
    return getWorkspaceSetting(wsId, "fleetKey");
  },
  async loadUser(userId) {
    const { getUserById } = await import("../db");
    return (await getUserById(userId)) ?? null;
  },
  allowed: fleetAllowed,
  async seen(wsId, machine) {
    const { setWorkspaceSetting } = await import("./workspace");
    await setWorkspaceSetting(wsId, "fleetSeen", JSON.stringify({ at: new Date().toISOString(), machine }));
  },
  async notifyMode(wsId) {
    const { getWorkspaceSetting } = await import("./workspace");
    const v = await getWorkspaceSetting(wsId, "fleetNotify");
    return (FLEET_NOTIFY as string[]).includes(String(v)) ? (v as FleetNotify) : "needs";
  },
  async push(userId, p) {
    const { sendPushToUser } = await import("./coachPush");
    await sendPushToUser(userId, p);
  },
  async tool(user, name, args) {
    const { ownerData, newIdAbove } = await import("./mcp");
    const { runTool } = await import("./mcpTools");
    const ctx = await ownerData(user);
    return runTool(name, args, { ...ctx, nowIso: new Date().toISOString(), newId: (t) => newIdAbove(t) });
  },
  async audit(user, req, action, target) {
    const { audit } = await import("./audit");
    await audit({ user, req } as any, action, target);
  },
};
const CAPTURED_MAX = 3000;
const FAIL_LIMIT = 20, FAIL_WINDOW = 15 * 60_000;
const lastSeen = new Map<number, number>();

export function registerFleetRoutes(app: Express, deps: Partial<FleetDeps> = {}) {
  const D: FleetDeps = { ...defaultDeps, ...deps };

  const auth = async (req: any, res: any): Promise<{ userId: number; wsId: number } | null> => {
    res.setHeader("Cache-Control", "no-store");
    const ip = clientIp(req);
    if (blocked(`fleet:${ip}`, FAIL_LIMIT, FAIL_WINDOW)) { res.status(429).json({ error: "Too many wrong keys from this address; try again later" }); return null; }
    const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers?.authorization || ""));
    const key = m ? m[1] : "";
    const where = parseFleetKey(key);
    const bad = () => { hit(`fleet:${ip}`, FAIL_LIMIT, FAIL_WINDOW); res.status(401).json({ error: "Not a valid Fleet key (make a new one in LevelUp: Fleet → Connect Mission Control)" }); return null; };
    if (!where) return bad();
    const ok = keyMatches(key, await D.readKey(where.wsId).catch(() => undefined));
    if (!ok) return bad();
    const user = await D.loadUser(ok.userId).catch(() => null);
    if (!user || !(await D.allowed(user).catch(() => false))) { res.status(403).json({ error: "The Fleet isn't available for this account any more" }); return null; }
    const machine = plain(req.headers?.["x-fleet-machine"] || req.body?.machine || "", 120);
    const prev = lastSeen.get(where.wsId) || 0;
    if (machine && Date.now() - prev > 5 * 60_000) { lastSeen.set(where.wsId, Date.now()); D.seen(where.wsId, machine).catch(() => {}); }
    return { userId: ok.userId, wsId: where.wsId };
  };
  const fail = (res: any, e: unknown) => { console.error("[fleet] request failed:", (e as Error)?.message || e); res.status(500).json({ error: "LevelUp couldn't do that just now" }); };

  app.get("/api/fleet/v1/ping", async (req, res) => {
    try {
      const a = await auth(req, res); if (!a) return;
      res.json({ ok: true, workspace: a.wsId, contract: 1 });
    } catch (e) { fail(res, e); }
  });

  app.get("/api/fleet/v1/items", async (req, res) => {
    try {
      const a = await auth(req, res); if (!a) return;
      const days = Math.min(30, Math.max(1, Number(req.query?.days) || 7));
      const [items, view] = await Promise.all([fleetStore().list(a.userId, days), fleetStore().overview(a.userId).catch(() => null)]);
      res.json({ items, at: new Date().toISOString(), overviewAskedAt: view?.askedAt ?? null, overviewAt: view?.at ?? null });
    } catch (e) { fail(res, e); }
  });

  app.post("/api/fleet/v1/items/:id", async (req, res) => {
    try {
      const a = await auth(req, res); if (!a) return;
      const id = Number(req.params?.id);
      if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "bad id" }); return; }
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const action = String(body.action || "");
      const r = await fleetStore().mutate(a.userId, id, (cur) => fleetTransition(cur, "fleet", action as any, body));
      if (r.error) { res.status(r.error === "No such hand-off" ? 404 : 409).json({ error: r.error }); return; }
      res.json({ item: r.row });
      // tell the owner, if their setting says so (never holds up Mission Control, never fails its call)
      const row = r.row;
      if (row) void D.notifyMode(a.wsId).then((mode) => {
        const n = fleetNotice(row, action, mode);
        return n ? D.push(a.userId, { title: n.title, body: n.body, url: `/?fleet=${row.id}`, tag: `fleet-${row.id}` }) : undefined;
      }).catch((e) => console.warn("[fleet] notice:", (e as Error)?.message || e));
    } catch (e) { fail(res, e); }
  });

  app.put("/api/fleet/v1/outbox", async (req, res) => {
    try {
      const a = await auth(req, res); if (!a) return;
      const items = cleanOutbox(req.body?.items);
      await fleetStore().setOutbox(a.userId, items);
      res.json({ ok: true, count: items.length });
    } catch (e) { fail(res, e); }
  });

  app.put("/api/fleet/v1/overview", async (req, res) => {
    try {
      const a = await auth(req, res); if (!a) return;
      const ov = cleanOverview(req.body?.overview);
      await fleetStore().setOverview(a.userId, ov);
      res.json({ ok: true, machines: ov.machines.length });
    } catch (e) { fail(res, e); }
  });

  // build -346: a reminder task or a calendar event from the owner's email, made by LevelUp for Claude's own tools
  app.post("/api/fleet/v1/capture", async (req, res) => {
    try {
      const a = await auth(req, res); if (!a) return;
      const c = cleanCapture(req.body);
      if ("error" in c) { res.status(400).json({ error: c.error }); return; }
      const view = await fleetStore().viewData(a.userId);
      const had = view?.captured?.[c.ref];
      if (had) { res.json({ ok: true, existed: true, kind: had.kind, id: had.id ?? null, onCalendar: !!had.onCalendar }); return; }
      const user = await D.loadUser(a.userId);
      if (!user) { res.status(403).json({ error: "The Fleet isn't available for this account any more" }); return; }
      const note = (rec: Record<string, unknown>) => fleetStore().viewPatch(a.userId, (cur) => {
        const captured = { ...(cur?.captured || {}), [c.ref]: { kind: c.kind, at: new Date().toISOString(), ...rec } };
        const keys = Object.keys(captured);
        for (const k of keys.slice(0, Math.max(0, keys.length - CAPTURED_MAX))) delete captured[k];
        return { ...cur, captured };
      });
      if (c.kind === "event") {
        const day = await D.tool(user, "calendar", { from: c.date, to: c.date });
        if (!day.isError && alreadyOnDay(day.text, c.title)) {
          await note({ id: null, onCalendar: true });
          res.json({ ok: true, existed: true, kind: c.kind, id: null, onCalendar: true });
          return;
        }
      }
      const { tool, args } = captureArgs(c);
      const out = await D.tool(user, tool, args);
      if (out.isError) { res.status(422).json({ error: String(out.text || "LevelUp refused it").slice(0, 300) }); return; }
      const id = createdId(out);
      await note({ id });
      res.json({ ok: true, existed: false, kind: c.kind, id, text: String(out.text || "").slice(0, 300) });
      if (out.changed) D.audit(user, req, `fleet.capture_${c.kind}`, { targetType: out.changed.kind, targetId: out.changed.id }).catch(() => {});
    } catch (e) { fail(res, e); }
  });

  app.put("/api/fleet/v1/money", async (req, res) => {
    try {
      const a = await auth(req, res); if (!a) return;
      const items = cleanMoneyFeed(req.body?.items);
      await fleetStore().viewPatch(a.userId, (cur) => ({ ...cur, money: { items, at: new Date().toISOString() } }));
      res.json({ ok: true, count: items.length });
    } catch (e) { fail(res, e); }
  });

  app.get("/api/fleet/v1/context", async (req, res) => {
    try {
      const a = await auth(req, res); if (!a) return;
      res.json(await fleetStore().context(a.userId));
    } catch (e) { fail(res, e); }
  });
}
