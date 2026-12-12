/**
 * Several mail / calendar accounts (build -325): the sign-in round trip on a real express server, token
 * renewal per account, and the Google and Outlook calendars, against stand-in Google / Microsoft servers.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import express from "express";
import http from "http";
import type { AddressInfo } from "net";

const store = vi.hoisted(() => ({ tokens: new Map<string, any>(), creds: new Map<string, any>(), events: [] as any[], cleared: [] as string[], user: { id: 1 } as any }));
vi.mock("./db", async (orig) => ({
  ...(await orig<any>()),
  getOAuthToken: vi.fn(async (u: number, p: string) => store.tokens.get(`${u}:${p}`)),
  // the real upsert's contract: a field left out keeps its stored value
  upsertOAuthToken: vi.fn(async (t: any) => { const k = `${t.userId}:${t.provider}`; const was = store.tokens.get(k) || {}; store.tokens.set(k, { ...was, ...Object.fromEntries(Object.entries(t).filter(([, v]) => v !== undefined)) }); }),
  deleteOAuthToken: vi.fn(async (u: number, p: string) => { store.tokens.delete(`${u}:${p}`); }),
  updateOAuthTokenLastSynced: vi.fn(async () => {}),
  getUserOauthCredential: vi.fn(async (u: number, p: string) => store.creds.get(`${u}:${p}`)),
  upsertCalendarEvent: vi.fn(async (e: any) => { store.events.push(e); }),
  deleteCalendarEventsOf: vi.fn(async (_u: number, p: string) => { store.cleared.push(p); }),
}));
vi.mock("./_core/mailTrust", async (orig) => ({ ...(await orig<any>()), operatorWorkspaceId: vi.fn(async () => 1) }));
vi.mock("./_core/workspace", async (orig) => ({ ...(await orig<any>()), wsIdOf: vi.fn(async (u: any) => (u.id === 1 ? 1 : 7)) }));
vi.mock("./_core/sdk", () => ({ sdk: { authenticateRequest: vi.fn(async () => store.user) } }));

import { accountCan, getValidAccessToken, slotForSignIn, resolveApp } from "./_core/connectedAccounts";
import { googleEventOut, googleWritable, ruleToRRule, googleEventBody } from "./_core/googleCalendar";
import { calShownRows } from "./_core/calRecur";
import { oauthSyncRouter } from "./routers/oauth-sync";
import { registerProviderOAuthCallbacks } from "./routers/oauth-callbacks";

process.env.JWT_SECRET ||= "connected-accounts-test-secret-012345";
const realFetch = globalThis.fetch;
type Call = { method: string; url: string; body: string; auth: string };
let calls: Call[] = [];
let routes: Array<[string, RegExp, (c: Call) => { status?: number; json?: any }]> = [];
const on = (method: string, re: RegExp, f: (c: Call) => { status?: number; json?: any }) => routes.unshift([method, re, f]);

const future = () => new Date(Date.now() + 3600_000);
const past = () => new Date(Date.now() - 3600_000);
const FULL_MS = "Calendars.ReadWrite Mail.ReadWrite Mail.Send Notes.Read User.Read";
const FULL_G = "openid https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/gmail.modify";
const tok = (provider: string, o: any = {}) => store.tokens.set(`1:${provider}`, { userId: 1, provider, accessToken: `at-${provider}`, refreshToken: `rt-${provider}`, expiresAt: future(), scope: provider.startsWith("google") ? FULL_G : FULL_MS, email: `${provider}@example.com`, displayName: "Test", tenantId: null, ...o });
const caller = () => oauthSyncRouter.createCaller({ user: { id: 1, name: "T", role: "user" }, req: {}, res: {} } as any);

beforeEach(() => {
  store.tokens.clear(); store.creds.clear(); store.events = []; store.cleared = []; store.user = { id: 1 };
  calls = []; routes = [];
  process.env.MS_CLIENT_ID = "ms-app"; process.env.MS_CLIENT_SECRET = "ms-secret"; process.env.MS_TENANT_ID = "first-org";
  process.env.GOOGLE_ACCOUNTS_OPEN = "1"; process.env.GOOGLE_CLIENT_ID = "g-app"; process.env.GOOGLE_CLIENT_SECRET = "g-secret";
  vi.stubGlobal("fetch", async (url: any, init: any = {}) => {
    const u = String(url);
    if (u.startsWith("http://127.0.0.1")) return realFetch(url, init);
    const c: Call = { method: init.method || "GET", url: u, body: String(init.body || ""), auth: String(init.headers?.Authorization || "") };
    calls.push(c);
    const hit = routes.find(([m, re]) => m === c.method && re.test(u));
    if (!hit) return new Response("no stand-in for " + c.method + " " + u, { status: 599 });
    const r = hit[2](c);
    return new Response(r.json === undefined ? null : JSON.stringify(r.json), { status: r.status ?? 200 });
  });
});
afterAll(() => { vi.unstubAllGlobals(); });

describe("which account, which sign-in", () => {
  it("reads what an account may do from its permissions", () => {
    expect(accountCan("microsoft", null)).toMatchObject({ calendar: true, mail: true });
    expect(accountCan("microsoft2", "offline_access User.Read Notes.Read")).toEqual({ calendar: false, mail: false, notes: true }); // connected for OneNote
    expect(accountCan("microsoft2", FULL_MS)).toEqual({ calendar: true, mail: true, notes: true });
    expect(accountCan("google", FULL_G)).toMatchObject({ calendar: true, mail: true });
    expect(accountCan("google", "openid https://www.googleapis.com/auth/calendar.calendarlist.readonly")).toMatchObject({ calendar: false, mail: false });
  });
  it("signing in again with a connected address renews it instead of adding it twice", () => {
    const have: any[] = [{ slot: "microsoft", family: "microsoft", email: "A@x.com" }, { slot: "google", family: "google", email: "a@x.com" }];
    expect(slotForSignIn("microsoft2", "a@X.com", have)).toBe("microsoft");
    expect(slotForSignIn("microsoft2", "b@x.com", have)).toBe("microsoft2");
    expect(slotForSignIn("google2", "a@x.com", have)).toBe("google");
    expect(slotForSignIn("microsoft", "b@x.com", have)).toBe("microsoft");
  });
  it("an extra account can have its own app registration; otherwise it shares the first one's", async () => {
    expect(await resolveApp(1, "microsoft2")).toEqual({ clientId: "ms-app", clientSecret: "ms-secret", tenantId: "first-org", own: false });
    store.creds.set("1:microsoft2", { clientId: "other", clientSecret: "s", tenantId: "second-org" });
    expect(await resolveApp(1, "microsoft2")).toEqual({ clientId: "other", clientSecret: "s", tenantId: "second-org", own: true });
    delete process.env.GOOGLE_CLIENT_ID;
    expect(await resolveApp(1, "google")).toBeNull();
  });
});

describe("renewing tokens", () => {
  it("renews at the organization the account signed in through, and keeps its address and permissions", async () => {
    tok("microsoft2", { expiresAt: past(), tenantId: "organizations" });
    on("POST", /login\.microsoftonline\.com/, () => ({ json: { access_token: "new", expires_in: 3600, refresh_token: "rt2" } }));
    expect(await getValidAccessToken(1, "microsoft2")).toBe("new");
    expect(calls[0].url).toContain("/organizations/");
    expect(calls[0].body).toContain("refresh_token=rt-microsoft2");
    expect(store.tokens.get("1:microsoft2")).toMatchObject({ accessToken: "new", refreshToken: "rt2", email: "microsoft2@example.com", scope: FULL_MS });
  });
  it("uses the first organization for the primary, and gives null when Google refuses", async () => {
    tok("microsoft", { expiresAt: past() });
    tok("google", { expiresAt: past() });
    on("POST", /login\.microsoftonline\.com/, () => ({ json: { access_token: "new", expires_in: 3600 } }));
    on("POST", /oauth2\.googleapis\.com\/token/, () => ({ status: 400, json: { error: "invalid_grant" } }));
    expect(await getValidAccessToken(1, "microsoft")).toBe("new");
    expect(calls[0].url).toContain("/first-org/");
    expect(await getValidAccessToken(1, "google")).toBeNull();
    await expect(caller().syncCalendar({ provider: "google" })).rejects.toThrow(/google@example\.com needs you to sign in again/);
  });
});

describe("connecting", () => {
  it("builds the sign-in address for each kind of account", async () => {
    const g = new URL((await caller().connectUrl({ slot: "google", origin: "https://app.test" })).url);
    expect(g.host).toBe("accounts.google.com");
    expect(g.searchParams.get("redirect_uri")).toBe("https://app.test/api/oauth/google/callback");
    expect(g.searchParams.get("access_type")).toBe("offline");
    expect(g.searchParams.get("scope")).toContain("gmail.modify");
    const m = new URL((await caller().connectUrl({ slot: "microsoft2", origin: "https://app.test", otherOrg: true })).url);
    expect(m.pathname).toBe("/organizations/oauth2/v2.0/authorize");
    expect(m.searchParams.get("prompt")).toBe("select_account");
    expect(m.searchParams.get("scope")).toContain("Mail.ReadWrite");
    tok("microsoft2", { tenantId: "organizations" });
    expect(new URL((await caller().connectUrl({ slot: "microsoft2", origin: "https://app.test" })).url).pathname).toContain("/organizations/"); // reconnect: same organization
    store.creds.set("1:microsoft3", { clientId: "own", clientSecret: "s", tenantId: "third-org" });
    expect(new URL((await caller().connectUrl({ slot: "microsoft3", origin: "https://app.test", otherOrg: true })).url).pathname).toContain("/third-org/");
    delete process.env.GOOGLE_CLIENT_ID;
    await expect(caller().connectUrl({ slot: "google", origin: "https://app.test" })).rejects.toThrow(/isn't set up yet/);
  });

  it("finishes both sign-ins on a real server, and refuses someone else's", async () => {
    const app = express(); registerProviderOAuthCallbacks(app);
    const srv = http.createServer(app); await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const go = async (path: string, state: string, extra = "&code=abc") => realFetch(`${base}${path}?state=${encodeURIComponent(state)}${extra}`, { redirect: "manual" });
    const stateOf = async (i: any) => new URL((await caller().connectUrl({ origin: "https://app.test", ...i })).url).searchParams.get("state")!;
    try {
      tok("microsoft");
      const before = { ...store.tokens.get("1:microsoft") };
      on("POST", /oauth2\.googleapis\.com\/token/, () => ({ json: { access_token: "gat", refresh_token: "grt", expires_in: 3600, scope: FULL_G } }));
      on("GET", /openidconnect\.googleapis\.com/, () => ({ json: { email: "me@gmail.test", name: "Me" } }));
      let r = await go("/api/oauth/google/callback", await stateOf({ slot: "google" }));
      expect(r.headers.get("location")).toBe("/?oauth_success=account");
      expect(store.tokens.get("1:google")).toMatchObject({ accessToken: "gat", refreshToken: "grt", email: "me@gmail.test" });

      on("POST", /login\.microsoftonline\.com\/organizations/, () => ({ json: { access_token: "mat", refresh_token: "mrt", expires_in: 3600, scope: FULL_MS } }));
      on("GET", /graph\.microsoft\.com\/v1\.0\/me\?/, () => ({ json: { mail: "me@second.test", displayName: "Me Two" } }));
      r = await go("/api/oauth/microsoft/callback", await stateOf({ slot: "microsoft2", otherOrg: true }));
      expect(r.headers.get("location")).toBe("/?oauth_success=account");
      expect(store.tokens.get("1:microsoft2")).toMatchObject({ accessToken: "mat", email: "me@second.test", tenantId: "organizations" });
      expect(store.tokens.get("1:microsoft")).toEqual(before); // the first account is untouched

      // every permission unticked on Google's page
      on("POST", /oauth2\.googleapis\.com\/token/, () => ({ json: { access_token: "x", expires_in: 3600, scope: "openid email" } }));
      r = await go("/api/oauth/google/callback", await stateOf({ slot: "google2" }));
      expect(r.headers.get("location")).toContain("oauth_error=google_scopes");
      expect(store.tokens.has("1:google2")).toBe(false);

      const s = await stateOf({ slot: "google2" });
      store.user = { id: 2 }; // another member's browser
      expect((await go("/api/oauth/google/callback", s)).status).toBe(400);
      store.user = { id: 1 };
      expect((await go("/api/oauth/google/callback", s.slice(0, -3) + "abc")).status).toBe(400);
    } finally { srv.close(); }
  });

  it("lists accounts without tokens, says which place is free, and forgets a disconnected one", async () => {
    tok("microsoft"); tok("google");
    const a = await caller().accounts();
    expect(a.accounts.map((x: any) => [x.slot, x.email, x.can.calendar])).toEqual([["microsoft", "microsoft@example.com", true], ["google", "google@example.com", true]]);
    expect(JSON.stringify(a)).not.toMatch(/at-|rt-|secret/);
    expect(a.free).toEqual({ microsoft: "microsoft2", google: "google2" });
    await caller().disconnect({ provider: "google" });
    expect(store.tokens.has("1:google")).toBe(false);
    expect(store.cleared).toEqual(["google"]);
    expect(calls.some((c) => /revoke/.test(c.url))).toBe(false); // would also cut off Drive storage on the same Google app
  });
});

describe("calendars", () => {
  const cals = { items: [
    { id: "me@gmail.test", primary: true, selected: true, accessRole: "owner", summary: "me@gmail.test" },
    { id: "fam@group", selected: true, accessRole: "owner", summary: "Family", backgroundColor: "#ff8800" },
    { id: "hol@group", selected: true, accessRole: "reader", summary: "Holidays" },
    { id: "off@group", selected: false, accessRole: "owner", summary: "Unticked" },
  ] };
  const ev = (id: string, o: any = {}) => ({ id, summary: id, start: { dateTime: "2026-12-14T10:00:00-05:00" }, end: { dateTime: "2026-12-14T11:00:00-05:00" }, organizer: { email: "me@gmail.test", self: true }, ...o });

  it("pulls every ticked Google calendar and every page, with what may be changed", async () => {
    tok("google", { email: "me@gmail.test" });
    on("GET", /calendarList\?/, () => ({ json: cals }));
    on("GET", /me%40gmail\.test\/events/, (c) => (c.url.includes("pageToken=p2") ? { json: { items: [ev("two"), ev("gone", { status: "cancelled" })] } } : { json: { items: [ev("one"), ev("guests", { attendees: [{ self: true }, { email: "x@y.z" }] }), ev("theirs", { organizer: { email: "x@y.z" } })], nextPageToken: "p2" } }));
    on("GET", /fam%40group\/events/, () => ({ json: { items: [ev("trip", { organizer: { email: "fam@group" }, start: { date: "2026-12-20" }, end: { date: "2026-12-21" } })] } }));
    on("GET", /hol%40group\/events/, () => ({ json: { items: [ev("xmas", { organizer: { email: "hol@group" } })] } }));
    const r: any = await caller().syncCalendar({ provider: "google", fromISO: "2026-12-10T00:00:00Z", toISO: "2027-01-10T00:00:00Z" });
    expect(r.events.map((e: any) => [e.id, e.calKey, e.calName, e.editable])).toEqual([
      ["me@gmail.test|one", "google", "me@gmail.test", true],
      ["me@gmail.test|guests", "google", "me@gmail.test", false],
      ["me@gmail.test|theirs", "google", "me@gmail.test", false],
      ["me@gmail.test|two", "google", "me@gmail.test", true],
      ["fam@group|trip", "google|fam@group", "Family", true],
      ["hol@group|xmas", "google|hol@group", "Holidays", false],
    ]);
    expect(r.truncated).toBe(false);
    expect(r.events[4]).toMatchObject({ isAllDay: 1, start: "2026-12-20", calColor: "#ff8800" });
    expect(store.events.every((e) => e.provider === "google")).toBe(true);
    expect(calls.some((c) => c.url.includes("off%40group"))).toBe(false);
  });

  it("one unreadable shared calendar never looks like deleted events", async () => {
    tok("google", { email: "me@gmail.test" });
    on("GET", /calendarList\?/, () => ({ json: cals }));
    on("GET", /\/events/, () => ({ json: { items: [] } }));
    on("GET", /fam%40group\/events/, () => ({ status: 500, json: {} }));
    expect((await caller().syncCalendar({ provider: "google" })).truncated).toBe(true);
    on("GET", /me%40gmail\.test\/events/, () => ({ status: 403, json: {} }));
    await expect(caller().syncCalendar({ provider: "google" })).rejects.toThrow(/Reconnect/);
  });

  it("pulls a second Microsoft account with its own token and label", async () => {
    tok("microsoft"); tok("microsoft2", { email: "me@second.test" });
    on("GET", /graph\.microsoft\.com\/v1\.0\/me\/calendarView/, (c) => ({ json: { value: [{ id: "g1", subject: c.auth, start: { dateTime: "2026-12-14T15:00:00.0000000", timeZone: "UTC" }, end: { dateTime: "2026-12-14T16:00:00.0000000", timeZone: "UTC" }, isOrganizer: true }] } }));
    const r: any = await caller().syncCalendar({ provider: "microsoft2" });
    expect(r.events[0]).toMatchObject({ title: "Bearer at-microsoft2", calKey: "microsoft2", calName: "me@second.test", start: "2026-12-14T15:00:00.000Z", editable: true });
    expect(store.events[0].provider).toBe("microsoft2");
  });

  it("adds, changes and deletes in Google without notifying anyone, and leaves meetings with guests alone", async () => {
    tok("google", { email: "me@gmail.test" });
    on("GET", /calendarList\/primary/, () => ({ json: { id: "me@gmail.test" } }));
    on("POST", /calendars\/primary\/events/, () => ({ json: { id: "new1", htmlLink: "https://cal/x" } }));
    const event = { title: "Plan", start: "2026-12-15T09:00:00", end: "2026-12-15T09:30:00" };
    expect(await caller().calendarWrite({ provider: "google", op: "create", timeZone: "America/New_York", event })).toMatchObject({ ok: true, id: "me@gmail.test|new1" });
    const post = calls.find((c) => c.method === "POST")!;
    expect(post.url).toContain("sendUpdates=none");
    expect(JSON.parse(post.body)).toMatchObject({ summary: "Plan", start: { dateTime: "2026-12-15T09:00:00", timeZone: "America/New_York" } });

    on("GET", /events\/new1$/, () => ({ json: ev("new1") }));
    on("PATCH", /events\/new1/, () => ({ json: {} }));
    on("DELETE", /events\/new1/, () => ({ status: 204 }));
    expect((await caller().calendarWrite({ provider: "google", op: "update", extId: "me@gmail.test|new1", event })).ok).toBe(true);
    expect((await caller().calendarWrite({ provider: "google", op: "delete", extId: "me@gmail.test|new1" })).ok).toBe(true);

    on("GET", /events\/mtg$/, () => ({ json: ev("mtg", { attendees: [{ self: true }, { email: "x@y.z" }] }) }));
    calls = [];
    expect(await caller().calendarWrite({ provider: "google", op: "delete", extId: "me@gmail.test|mtg" })).toMatchObject({ ok: false, readOnly: true });
    expect(calls.every((c) => c.method === "GET")).toBe(true);
    on("GET", /events\/old$/, () => ({ status: 404, json: {} }));
    expect(await caller().calendarWrite({ provider: "google", op: "delete", extId: "me@gmail.test|old" })).toMatchObject({ ok: true, gone: true });
  });

  it("moving an event leaves its full description alone; editing the description sends it", async () => {
    tok("google", { email: "me@gmail.test" }); tok("microsoft2");
    const long = "<p>Dial in: https://meet/x</p>".repeat(200);
    on("GET", /events\/n1$/, () => ({ json: ev("n1", { description: long }) }));
    on("PATCH", /events\/n1/, () => ({ json: {} }));
    const held = googleEventOut(ev("n1", { description: long }) as any, { id: "me@gmail.test" }).notes;
    const event = { title: "n1", start: "2026-12-15T09:00:00", end: "2026-12-15T09:30:00" };
    const sent = () => JSON.parse(calls.filter((c) => c.method === "PATCH").pop()!.body);
    await caller().calendarWrite({ provider: "google", op: "update", extId: "me@gmail.test|n1", event: { ...event, body: held } });
    expect(sent()).not.toHaveProperty("description");
    await caller().calendarWrite({ provider: "google", op: "update", extId: "me@gmail.test|n1", event: { ...event, body: "New text" } });
    expect(sent().description).toBe("New text");
    on("GET", /graph\.microsoft\.com\/v1\.0\/me\/events\/o1\?/, () => ({ json: { id: "o1", isOrganizer: true, attendees: [], bodyPreview: "Join the\r\nTeams meeting" } }));
    on("PATCH", /me\/events\/o1/, () => ({ json: {} }));
    await caller().calendarWrite({ provider: "microsoft2", op: "update", extId: "o1", event: { ...event, body: "Join the\nTeams meeting" } });
    expect(sent()).not.toHaveProperty("body");
    expect(calls.filter((c) => c.method === "PATCH").pop()!.auth).toBe("Bearer at-microsoft2");
  });

  it("Google is offered only to the operator's workspace until it is opened", async () => {
    delete process.env.GOOGLE_ACCOUNTS_OPEN;
    const other = oauthSyncRouter.createCaller({ user: { id: 2, name: "O", role: "user" }, req: {}, res: {} } as any);
    expect((await caller().accounts()).ready.google).toBe(true);
    expect((await other.accounts()).ready.google).toBe(false);
    await expect(other.connectUrl({ slot: "google", origin: "https://app.test" })).rejects.toThrow(/aren't open/);
    store.creds.set("2:google", { clientId: "own", clientSecret: "s" });
    expect((await other.connectUrl({ slot: "google", origin: "https://app.test" })).url).toContain("client_id=own");
  });

  it("Claude and the daily email count a meeting held in two accounts once", () => {
    const row = (o: any) => ({ source: "microsoft", title: "Stand-up", dateStr: "2026-12-14", start: "09:00", end: "09:30", ...o });
    const grid = [row({}), row({ acct: "microsoft2" }), row({ acct: "microsoft2", start: "10:00", end: "10:30" }), { title: "Stand-up", dateStr: "2026-12-14", start: "09:00", end: "09:30" }];
    expect(calShownRows(grid).length).toBe(3); // a LevelUp event of your own is never merged away
    expect(calShownRows(grid, ["microsoft2"]).length).toBe(2);
  });

  it("does not create the event when the calendar's address can't be read (a retry would add it twice)", async () => {
    tok("google");
    on("GET", /calendarList\/primary/, () => ({ status: 503, json: {} }));
    await expect(caller().calendarWrite({ provider: "google", op: "create", event: { title: "x", start: "2026-12-15T09:00", end: "2026-12-15T10:00" } })).rejects.toThrow();
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("small rules: repeats, all-day, birthdays, descriptions", () => {
    expect(ruleToRRule({ freq: "weekly", interval: 2, byDay: [1, 3], until: "2027-01-31", startDate: "2026-12-14" }, false)).toBe("RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;UNTIL=20270131T235959Z");
    expect(ruleToRRule({ freq: "daily", count: 5, startDate: "2026-12-14" }, true)).toBe("RRULE:FREQ=DAILY;COUNT=5");
    expect(googleEventBody({ title: "Off", start: "2026-12-20T00:00:00", end: "2026-12-21T00:00:00", isAllDay: true }, "UTC", false)).toMatchObject({ start: { date: "2026-12-20", dateTime: null }, end: { date: "2026-12-21" } });
    expect(googleWritable({ id: "b", eventType: "birthday" }, "owner")).toBe(false);
    expect(googleEventOut({ id: "d", description: "Hi<br>there &amp; <b>you</b>", start: { date: "2026-12-20" } }, { id: "c", accessRole: "owner" }).notes).toBe("Hi\nthere & you");
  });
});
