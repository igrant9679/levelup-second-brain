/**
 * Build -320 — the owner emails a teammate a password reset link
 * (team.sendPasswordReset). OWNER = user 1, ADMIN = 2 (a granted admin),
 * MEMBER = 3, whose login row is 30 (a member row in a second workspace),
 * NOEMAIL = 4. The link goes only into the email, to the teammate's own
 * login address, and is stored only as a hash.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import crypto from "crypto";

const state = {
  sent: [] as any[],
  inserted: [] as any[],
  updates: [] as any[],
  hits: new Map<string, number>(),
  sendOk: true,
  sameWs: true,
};
const ACCOUNTS: Record<number, any> = {
  1: { id: 1, openId: "owner-oid", role: "admin", name: "Owner", email: "owner@x.test", workspaceId: 5 },
  2: { id: 2, openId: "email:ada@x.test", role: "admin", name: "Ada", email: "ada@x.test", workspaceId: 5 },
  3: { id: 3, openId: "email:max@x.test", role: "user", name: "Max", email: "max@x.test", workspaceId: 5, accountId: 30 },
  30: { id: 30, openId: "email:max@x.test", role: "user", name: "Max Login", email: "Max@X.test", workspaceId: 9 },
  4: { id: 4, openId: "local:4", role: "user", name: "Nomail", email: "", workspaceId: 5 },
};
/** Chainable drizzle stand-in for reads the middleware makes: resolves to []. */
function chain(result: any): any {
  const p: any = new Proxy(function () {}, { get(_t, prop) { if (prop === "then") return (res: any, rej: any) => Promise.resolve(result).then(res, rej); return () => p; } });
  return p;
}
const fakeDb: any = {
  select: () => chain([]),
  execute: async () => [[]],
  update: () => ({ set: (s: any) => ({ where: async () => { state.updates.push(s); return [{ affectedRows: 1 }]; } }) }),
  insert: () => ({ values: async (v: any) => { state.inserted.push(v); } }),
};

vi.mock("./db", () => ({
  getDb: vi.fn(async () => fakeDb),
  getUserById: vi.fn(async (id: number) => ACCOUNTS[id] ?? null),
  getAccountRow: vi.fn(async (u: any) => (u.accountId ? ACCOUNTS[u.accountId] ?? null : u)),
}));
vi.mock("./routers/appData", () => ({ isOwnerCtxUser: vi.fn(async (u: any) => u?.id === 1) }));
vi.mock("./_core/workspace", async (orig) => ({
  ...(await orig<any>()),
  // the request layer (sameWorkspaceInputs) checks userId first, then the procedure itself
  filterToWorkspace: vi.fn(async (_u: any, ids: any[]) => (state.sameWs ? ids.map(Number) : [])),
  assertSameWorkspace: vi.fn(async () => {
    if (!state.sameWs) { const { TRPCError } = await import("@trpc/server"); throw new TRPCError({ code: "NOT_FOUND", message: "No such person in this workspace." }); }
  }),
}));
vi.mock("./_core/sendEmail", () => ({ sendEmail: vi.fn(async (p: any) => { state.sent.push(p); return state.sendOk; }) }));
vi.mock("./_core/rateLimit", () => ({
  rlHit: vi.fn(async (k: string, limit: number) => { const n = state.hits.get(k) || 0; if (n >= limit) return false; state.hits.set(k, n + 1); return true; }),
  rlBlocked: vi.fn(async () => false), rlClear: vi.fn(async () => {}), clientIp: () => "1.2.3.4",
}));
vi.mock("./_core/appOrigin", () => ({ appOrigin: () => "https://levelupnow.tools" }));

import { teamRouter } from "./routers/team";

const as = (user: any) => teamRouter.createCaller({ user, req: { headers: {} } } as any);

beforeEach(() => {
  state.sent = []; state.inserted = []; state.updates = []; state.hits.clear(); state.sendOk = true; state.sameWs = true;
});

describe("team.sendPasswordReset (-320)", () => {
  it("is the owner's only: an admin or a member is refused and nothing is sent", async () => {
    await expect(as(ACCOUNTS[2]).sendPasswordReset({ userId: 3 })).rejects.toThrow(/owner/i);
    await expect(as(ACCOUNTS[3]).sendPasswordReset({ userId: 2 })).rejects.toThrow(/owner/i);
    expect(state.sent.length).toBe(0);
    expect(state.inserted.length).toBe(0);
  });

  it("emails the teammate's own LOGIN address a link the owner never gets back", async () => {
    const r: any = await as(ACCOUNTS[1]).sendPasswordReset({ userId: 3 });
    expect(r).toEqual({ sent: true, email: "max@x.test" });
    expect(JSON.stringify(r)).not.toMatch(/reset_token|[a-f0-9]{64}/);
    expect(state.sent.length).toBe(1);
    const mail = state.sent[0];
    expect(mail.to).toBe("max@x.test");
    expect(mail.kind).toBe("account");
    expect(mail.workspaceId).toBe(5);
    expect(mail.html).toContain("Owner, who runs your LevelUp workspace");
    const token = /reset_token=([a-f0-9]{64})/.exec(mail.html)![1];
    // stored for the login row (30), only as a hash; earlier links cancelled first
    expect(state.inserted[0].userId).toBe(30);
    expect(state.inserted[0].token).toBe(crypto.createHash("sha256").update(token).digest("hex"));
    expect(state.updates.some((u) => u.usedAt instanceof Date)).toBe(true);
  });

  it("refuses the owner themself, another workspace's person and an address-less member", async () => {
    await expect(as(ACCOUNTS[1]).sendPasswordReset({ userId: 1 })).rejects.toThrow(/Profile/);
    state.sameWs = false;
    await expect(as(ACCOUNTS[1]).sendPasswordReset({ userId: 3 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    state.sameWs = true;
    await expect(as(ACCOUNTS[1]).sendPasswordReset({ userId: 4 })).rejects.toThrow(/no email/i);
    expect(state.sent.length).toBe(0);
  });

  it("shares Forgot password's limit of 3 an hour per address", async () => {
    for (let i = 0; i < 3; i++) await as(ACCOUNTS[1]).sendPasswordReset({ userId: 3 });
    await expect(as(ACCOUNTS[1]).sendPasswordReset({ userId: 3 })).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(state.sent.length).toBe(3);
  });

  it("says so when the email did not go out", async () => {
    state.sendOk = false;
    await expect(as(ACCOUNTS[1]).sendPasswordReset({ userId: 3 })).resolves.toEqual({ sent: false, email: "max@x.test" });
  });

  it("escapes the owner's and teammate's names in the email", async () => {
    await as({ ...ACCOUNTS[1], name: "Own<b>er" }).sendPasswordReset({ userId: 3 });
    expect(state.sent[0].html).not.toContain("Own<b>er");
    expect(state.sent[0].html).toContain("Own&lt;b&gt;er");
  });
});
