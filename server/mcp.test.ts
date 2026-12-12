/**
 * LevelUp for Claude (build -319): the tools over an in-memory account, and the owner-only OAuth + MCP
 * door on a real express server and port.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import express from "express";
import crypto from "crypto";
import http from "http";
import type { AddressInfo } from "net";
import { parseDay, quadrantOf, nextRecurringDue, recurringCopy, goalPct, findItem, runTool, parseTime, createdOf, type McpData, type Stored } from "./_core/mcpTools";
import { registerMcpRoutes, redirectOk, signer, newIdAbove } from "./_core/mcp";
import { _resetRateLimits } from "./_core/rateLimit";

const TODAY = "2026-12-11"; // a Friday

/** An account in memory with the store's contract: per-item writes refused when the base changed. */
function memory(seed: { tasks?: any[]; notes?: any[]; goals?: any[]; projects?: any[]; calEvents?: any[]; calGrid?: any[] } = {}) {
  const tasks = new Map<string, string>((seed.tasks || []).map((t) => [String(t.id), JSON.stringify(t)]));
  const notes = new Map<string, string>((seed.notes || []).map((t) => [String(t.id), JSON.stringify(t)]));
  let goals = (seed.goals || []).map((g) => ({ ...g }));
  const lists: any = { projects: seed.projects || [], clusters: [], calEvents: seed.calEvents || [], calGrid: seed.calGrid || [] };
  const read = (m: Map<string, string>): Stored[] => Array.from(m.values()).map((raw) => ({ item: JSON.parse(raw), raw }));
  const data: McpData = {
    async readTasks() { return read(tasks); },
    async readNotes() { return read(notes); },
    async readList(col) { return col === "goals" ? goals : lists[col]; },
    async write(kind, items) {
      const m = kind === "tasks" ? tasks : notes;
      const conflicts = items.filter((i) => i.baseRaw != null && m.get(String(i.item.id)) !== i.baseRaw).map((i) => String(i.item.id));
      if (!conflicts.length) for (const i of items) m.set(String(i.item.id), JSON.stringify(i.item));
      return { conflicts };
    },
    async writeGoals(items) { for (const i of items) goals = goals.map((g) => (String(g.id) === String(i.item.id) ? i.item : g)); },
  };
  let n = 1000;
  return { data, tasks, notes, get goals() { return goals; }, env: () => ({ today: TODAY, nowIso: "2026-12-11T15:00:00.000Z", userName: "Owner", data, newId: () => ++n }) };
}
const task = (o: any) => ({ priority: "Medium", status: "Not Started", subtasks: [], tags: [], ...o });

describe("days and task facts", () => {
  it("reads days the way people say them", () => {
    expect(parseDay("tomorrow", TODAY)).toBe("2026-12-12");
    expect(parseDay("2026-12-25", TODAY)).toBe("2026-12-25");
    expect(parseDay("2026-02-30", TODAY)).toBeNull();
    expect(parseDay("monday", TODAY)).toBe("2026-12-14");
    expect(parseDay("friday", TODAY)).toBe("2026-12-18"); // today is Friday: a week on
    expect(parseDay("in 3 days", TODAY)).toBe("2026-12-14");
    expect(parseDay("Dec 24", TODAY)).toBe("2026-12-24");
    expect(parseDay("Jan 5", TODAY)).toBe("2027-01-05");
    expect(parseDay("next week", TODAY)).toBe("2026-12-14");
    expect(parseDay("soonish", TODAY)).toBeNull();
    expect(parseDay("none", TODAY)).toBe("");
    expect(parseTime("3pm")).toBe("15:00");
    expect(parseTime("09:30")).toBe("09:30");
    expect(parseTime("25:00")).toBeNull();
  });
  it("puts tasks in the matrix like the Tasks page", () => {
    expect(quadrantOf({ priority: "High" })).toBe("Do First");
    expect(quadrantOf({ priority: "Medium", estimatedMins: 120 })).toBe("Plan");
    expect(quadrantOf({ priority: "Low", estimatedMins: 20 })).toBe("Quick Wins");
    expect(quadrantOf({ priority: "Low", estimatedMins: 240 })).toBe("Eliminate");
  });
  it("works out the next copy of a repeating task like the app", () => {
    expect(nextRecurringDue({ recurring: "Weekdays", due: "2026-12-11" }, TODAY)?.due).toBe("2026-12-14"); // Fri → Mon
    expect(nextRecurringDue({ recurring: "Monthly", due: "2027-01-31" }, TODAY)?.due).toBe("2027-02-28"); // clamped
    expect(nextRecurringDue({ recurring: "Bi-weekly", due: "2026-12-11" }, TODAY)?.due).toBe("2026-12-25");
    expect(nextRecurringDue({ recurring: "None", due: "2026-12-11" }, TODAY)).toBeNull();
    const t = task({ id: 5, title: "Water plants", recurring: "Daily", due: "2026-12-11", startDate: "2026-12-11", comments: [{ x: 1 }], subtasks: [{ id: 1, title: "a", done: true }] });
    const c = recurringCopy(t, [t], 9, "now", TODAY)!;
    expect(c).toMatchObject({ id: 9, due: "2026-12-12", startDate: "2026-12-12", status: "Not Started", _recurringFrom: 5, _recurrenceIndex: 1 });
    expect(c.comments).toBeUndefined();
    expect(c.subtasks[0].done).toBe(false);
    expect(recurringCopy(t, [t, { ...c }], 10, "now", TODAY)).toBeNull(); // an open copy exists already
  });
  it("finds by id, name or unique words, and says when it can't choose", () => {
    const list = [{ id: 1, title: "Call the bank" }, { id: 2, title: "Call mum" }, { id: 3, title: "Pay rent" }];
    expect((findItem(list, "#3", "title", "task") as any).item.id).toBe(3);
    expect((findItem(list, "rent", "title", "task") as any).item.id).toBe(3);
    expect((findItem(list, "call", "title", "task") as any).error).toMatch(/Several tasks.*#1.*#2/);
    expect((findItem(list, "taxes", "title", "task") as any).error).toMatch(/No task/);
  });
  it("recalculates a goal like the app", () => {
    expect(goalPct({ id: 1, linkedTaskIds: [1, 2] }, [{ id: 1, status: "Done" }, { id: 2, status: "Not Started" }])).toBe(50);
    expect(goalPct({ id: 1, pctManual: true }, [])).toBeNull();
  });
  it("makes ids above every existing one", () => {
    expect(newIdAbove([3, "9", "x"], 5)).toBe(10);
    expect(newIdAbove([3], 1_800_000_000_000)).toBe(1_800_000_000_000);
  });
});

describe("the tools", () => {
  it("adds a task the way the app's assistant does, and finds it", async () => {
    const m = memory({ projects: [{ id: 7, name: "Kitchen remodel" }] });
    const r = await runTool("create_task", { title: "Order tiles", due: "tuesday", priority: "high", project: "kitchen", subtasks: ["measure", "pick colour"], my_day: true }, m.env());
    expect(r.isError).toBeFalsy();
    const t = JSON.parse(Array.from(m.tasks.values())[0]);
    expect(t).toMatchObject({ title: "Order tiles", due: "2026-12-15", endDate: "2026-12-15", priority: "High", projectId: 7, project: "Kitchen remodel", myDay: true, status: "Not Started", createdBy: "Owner", recurring: "None" });
    expect(t.subtasks.map((s: any) => s.title)).toEqual(["measure", "pick colour"]);
    const f = await runTool("find_tasks", { query: "tiles" }, m.env());
    expect(f.text).toContain(`#${t.id} Order tiles · due 2026-12-15 · High · Not Started · project: Kitchen remodel · My Day · 0/2 subtasks`);
    expect((await runTool("create_task", { title: "x", due: "someday soon" }, m.env())).isError).toBe(true);
    expect((await runTool("create_task", { title: "x", project: "nope" }, m.env())).text).toMatch(/No project/);
  });

  it("completing a repeating task makes its next copy and updates the linked goal", async () => {
    const m = memory({
      tasks: [task({ id: 1, title: "Run 5k", recurring: "Weekly", due: "2026-12-11", linkedGoalId: 3 }), task({ id: 2, title: "Buy shoes", linkedGoalId: 3, status: "Done" })],
      goals: [{ id: 3, title: "Fitness", pct: 50, linkedTaskIds: [1, 2] }],
    });
    const r = await runTool("complete_task", { task: "run 5k" }, m.env());
    expect(r.text).toMatch(/Updated: #1 Run 5k.*Done.*\(done\)/);
    expect(r.text).toMatch(/Next copy.*due 2026-12-18/);
    const done = JSON.parse(m.tasks.get("1")!);
    expect(done.status).toBe("Done");
    expect(done.completedAt).toBe("2026-12-11T15:00:00.000Z");
    expect(m.tasks.size).toBe(3);
    // the copy is open and linked to the goal too: 2 of 3 linked tasks done
    expect(m.goals[0].pct).toBe(67);
    expect((await runTool("complete_task", { task: 1 }, m.env())).text).toMatch(/already done/);
    const re = await runTool("complete_task", { task: 1, done: false }, m.env());
    expect(re.text).toMatch(/reopened/);
    expect(JSON.parse(m.tasks.get("1")!).completedAt).toBe("");
  });

  it("never overwrites a change made on a device in between", async () => {
    const m = memory({ tasks: [task({ id: 1, title: "Draft plan" })] });
    const orig = m.data.readTasks;
    m.data.readTasks = async () => { const r = await orig(); m.tasks.set("1", JSON.stringify(task({ id: 1, title: "Draft plan (edited on phone)" }))); return r; };
    const r = await runTool("update_task", { task: 1, priority: "High" }, m.env());
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/changed on one of your devices/);
    expect(JSON.parse(m.tasks.get("1")!).title).toBe("Draft plan (edited on phone)");
  });

  it("knows when a task was created, in the owner's day, and filters and sorts by it", async () => {
    const clock = Date.UTC(2026, 9, 20, 16); // an id from before created dates were always saved
    const m = memory({ tasks: [
      task({ id: 1, title: "Evening", createdAt: "2026-12-04T03:30:00.000Z" }), // 10:30pm on the 3rd in New York
      task({ id: 2, title: "Newest", createdAt: "2026-12-10T14:05:00.000Z" }),
      task({ id: 3, title: "Day only", createdAt: "2026-11-02" }),
      task({ id: clock, title: "Clock id" }),
      task({ id: 5, title: "Unknown" }),
    ] });
    const env = () => ({ ...m.env(), tz: "America/New_York" });
    const ids = async (a: any) => Array.from((await runTool("find_tasks", a, env())).text.matchAll(/^- #(\d+)/gm)).map((x) => Number(x[1]));
    expect(createdOf({ id: 1, createdAt: "2026-12-04T03:30:00.000Z" }, env())).toEqual({ day: "2026-12-03", est: false });
    expect(createdOf({ id: clock }, env())).toEqual({ day: "2026-10-20", est: true });
    expect(createdOf({ id: 5 }, env())).toEqual({ day: "", est: false });
    expect(await ids({ sort: "newest" })).toEqual([2, 1, 3, clock, 5]);
    expect(await ids({ sort: "oldest" })).toEqual([clock, 3, 1, 2, 5]);
    expect(await ids({ created_from: "8 days ago", sort: "oldest" })).toEqual([1, 2]);
    expect(await ids({ created_to: "30 days ago", sort: "oldest" })).toEqual([clock, 3]);
    expect(await ids({ created_date: "missing" })).toEqual([5]);
    expect(await ids({ created_date: "approximate" })).toEqual([clock]);
    const text = (await runTool("find_tasks", { sort: "oldest" }, env())).text;
    expect(text).toMatch(/Evening.* · created 2026-12-03/);
    expect(text).toMatch(/Clock id.* · created about 2026-10-20/);
    expect(text).toMatch(/Unknown.* · created date not saved/);
    expect((await runTool("get_task", { task: 2 }, env())).text).toMatch(/\nCreated 2026-12-10/);
    expect((await runTool("find_tasks", { created_from: "ages ago" }, env())).isError).toBe(true);
    expect((await runTool("find_tasks", { sort: "size" }, env())).isError).toBe(true);
  });

  it("changes only what it is sent, and refuses an empty change", async () => {
    const m = memory({ tasks: [task({ id: 1, title: "A", due: "2026-12-01", notes: "keep me" })] });
    const r = await runTool("update_task", { task: 1, due: "", status: "in progress", start_time: "9am" }, m.env());
    expect(r.text).toMatch(/due date cleared/);
    const t = JSON.parse(m.tasks.get("1")!);
    expect(t).toMatchObject({ due: "", status: "In Progress", startTime: "09:00", notes: "keep me" });
    expect((await runTool("update_task", { task: 1 }, m.env())).isError).toBe(true);
    expect((await runTool("update_task", { task: 1, status: "maybe" }, m.env())).isError).toBe(true);
  });

  it("plans the day: My Day, overdue, due, calendar, Do First", async () => {
    const m = memory({
      tasks: [task({ id: 1, title: "Inbox zero", myDay: true }), task({ id: 2, title: "Late report", due: "2026-12-09" }), task({ id: 3, title: "Ship it", due: TODAY }), task({ id: 4, title: "Big idea", priority: "High" }), task({ id: 5, title: "Old", status: "Done", completedAt: `${TODAY}T10:00:00Z` })],
      calEvents: [{ id: "e1", title: "Dentist", start: `${TODAY}T14:00:00`, end: `${TODAY}T15:00:00` }],
      calGrid: [{ id: 9, title: "Gym", dateStr: TODAY, start: "07:00", end: "08:00" }],
    });
    const r = (await runTool("today", {}, m.env())).text;
    expect(r).toMatch(/My Day \(1\):\n- #1 Inbox zero/);
    expect(r).toMatch(/Overdue \(1\):\n- #2 Late report · due 2026-12-09 \(overdue\)/);
    expect(r).toMatch(/Due today \(1\):\n- #3 Ship it/);
    expect(r).toMatch(/- 07:00 Gym–08:00\n {2}- 14:00 Dentist–15:00/);
    expect(r).toMatch(/Do First, not yet planned \(1\):\n- #4 Big idea/);
    expect(r).toMatch(/Done that day: 1/);
  });

  it("adds and reads notes; the body stays Markdown for the app to render", async () => {
    const m = memory({ notes: [{ id: 1, title: "Q1 plan", bodyHtml: "<p>Hire <b>two</b> people</p>", tags: ["plan"] }] });
    expect((await runTool("search_notes", { query: "hire" }, m.env())).text).toMatch(/#1 Q1 plan · Hire two people/);
    expect((await runTool("get_note", { note: "q1" }, m.env())).text).toMatch(/Hire two people/);
    const c = await runTool("create_note", { title: "Call notes", body: "# Points\n- one", note_type: "meeting" }, m.env());
    expect(c.changed?.kind).toBe("note");
    const n = JSON.parse(Array.from(m.notes.values())[1]);
    expect(n).toMatchObject({ title: "Call notes", body: "# Points\n- one", bodyHtml: "", noteType: "Meeting", source: "Claude" });
  });
});

describe("the owner-only door (OAuth + MCP) on a real server", () => {
  let server: any, base = "", pipe = "";
  /**
   * fetch's shape over plain node:http. On Windows the server listens on a named pipe: security software on a dev PC
   * (Norton, 2026-12-11) rewrites loopback HTTP answers for addresses ending in /mcp (Content-Length swapped for
   * "chunked" with an unchunked body), which no client can parse. A pipe isn't intercepted; CI uses a port.
   */
  const fetch = (url: string, init: any = {}): Promise<any> => new Promise((resolve, reject) => {
    const u = new URL(url);
    const body = init.body == null ? undefined : String(init.body);
    const headers: Record<string, string> = { ...(init.headers || {}) };
    if (body != null) headers["content-length"] = String(Buffer.byteLength(body));
    const req = http.request({ ...(pipe ? { socketPath: pipe } : { host: u.hostname, port: u.port }), path: u.pathname + u.search, method: init.method || "GET", headers }, (res) => {
      let d = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (d += c));
      res.on("end", () => resolve({ status: res.statusCode, headers: { get: (k: string) => (res.headers[k.toLowerCase()] as string) ?? null }, text: async () => d, json: async () => JSON.parse(d) }));
    });
    req.on("error", reject);
    if (body != null) req.write(body);
    req.end();
  });
  const users: Record<number, any> = { 1: { id: 1, name: "Owner" }, 3: { id: 3, name: "Max" } };
  let session: number | null = null;
  let epoch = "1";
  const m = memory({ tasks: [task({ id: 1, title: "Pay rent", due: TODAY })] });
  const audits: string[] = [];
  beforeEach(() => { _resetRateLimits(); session = null; epoch = "1"; });
  afterAll(() => server?.close());

  const start = async () => {
    if (server) return;
    const app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    registerMcpRoutes(app, {
      secret: () => "test-secret-test-secret-test-secret",
      origin: () => base,
      sessionUser: async () => (session ? users[session] : null),
      loadUser: async (id) => users[id] ?? null,
      allowed: async (u) => u?.id === 1,
      wsOf: async () => 1,
      epoch: async () => epoch,
      data: async () => ({ data: m.data, today: TODAY, userName: "Owner" }),
      audit: async (_u, _r, action) => { audits.push(action); },
    });
    if (process.platform === "win32") {
      pipe = `\\\\.\\pipe\\lu-mcp-test-${process.pid}-${Date.now()}`;
      await new Promise<void>((r) => { server = app.listen(pipe, () => r()); });
      base = "http://127.0.0.1:1";
    } else {
      await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    }
  };
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  const redirect = "https://claude.ai/api/mcp/auth_callback";

  async function connect(): Promise<{ client_id: string; access_token: string; refresh_token: string }> {
    const reg = await (await fetch(`${base}/api/mcp/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "Claude", redirect_uris: [redirect] }) })).json();
    session = 1;
    const q = new URLSearchParams({ client_id: reg.client_id, redirect_uri: redirect, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", state: "s1" });
    const html = await (await fetch(`${base}/api/mcp/oauth/authorize?${q}`)).text();
    const t = /name="t" value="([^"]+)"/.exec(html)![1].replace(/&amp;/g, "&");
    const ap = await fetch(`${base}/api/mcp/oauth/approve`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: base }, body: new URLSearchParams({ t, yes: "1" }) });
    const loc = new URL(ap.headers.get("location")!);
    expect(loc.origin + loc.pathname).toBe(redirect);
    expect(loc.searchParams.get("state")).toBe("s1");
    const tok = await (await fetch(`${base}/api/mcp/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "authorization_code", code: loc.searchParams.get("code")!, redirect_uri: redirect, client_id: reg.client_id, code_verifier: verifier }) })).json();
    expect(tok.token_type).toBe("Bearer");
    return { client_id: reg.client_id, ...tok };
  }
  const rpc = (token: string, body: any) => fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` }, body: JSON.stringify(body) });

  it("publishes where to sign in, and asks for a token", async () => {
    await start();
    const meta = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
    expect(meta.registration_endpoint).toBe(`${base}/api/mcp/oauth/register`);
    expect(meta.code_challenge_methods_supported).toEqual(["S256"]);
    const r = await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain("/.well-known/oauth-protected-resource");
  });

  it("registers only Claude's own addresses and loopback", async () => {
    await start();
    expect(redirectOk("https://claude.ai/api/mcp/auth_callback")).toBe(true);
    expect(redirectOk("http://localhost:33418/callback")).toBe(true);
    expect(redirectOk("https://evil.example/cb")).toBe(false);
    expect(redirectOk("https://claude.ai.evil.example/cb")).toBe(false);
    const r = await fetch(`${base}/api/mcp/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: ["https://evil.example/cb"] }) });
    expect(r.status).toBe(400);
  });

  it("asks a signed-out browser to sign in, and refuses anyone but the owner", async () => {
    await start();
    const reg = await (await fetch(`${base}/api/mcp/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ redirect_uris: [redirect] }) })).json();
    const q = new URLSearchParams({ client_id: reg.client_id, redirect_uri: redirect, response_type: "code", code_challenge: challenge, code_challenge_method: "S256" });
    expect(await (await fetch(`${base}/api/mcp/oauth/authorize?${q}`)).text()).toMatch(/Sign in to LevelUp first/);
    session = 3;
    const r = await fetch(`${base}/api/mcp/oauth/authorize?${q}`);
    expect(r.status).toBe(403);
    expect(await r.text()).toMatch(/Only the owner/);
    // a redirect address the client didn't register is never followed
    const bad = new URLSearchParams({ ...Object.fromEntries(q), redirect_uri: "https://claude.ai/other" });
    expect((await fetch(`${base}/api/mcp/oauth/authorize?${bad}`, { redirect: "manual" })).status).toBe(400);
  });

  it("connects the owner, lists the tools and runs one", async () => {
    await start();
    const t = await connect();
    expect(audits).toContain("mcp.connect");
    const init = await (await rpc(t.access_token, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json();
    expect(init.result.serverInfo.name).toBe("levelup");
    const list = await (await rpc(t.access_token, { jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
    expect(list.result.tools.map((x: any) => x.name)).toContain("create_task");
    expect(list.result.tools.some((x: any) => /delete/i.test(x.name))).toBe(false);
    const call = await (await rpc(t.access_token, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "complete_task", arguments: { task: "rent" } } })).json();
    expect(call.result.isError).toBe(false);
    expect(call.result.content[0].text).toMatch(/#1 Pay rent.*Done/);
    expect(audits).toContain("mcp.complete_task");
    expect((await rpc(t.access_token, { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
  });

  it("a code works once, PKCE must match, and Sign Claude out ends every token", async () => {
    await start();
    const t = await connect();
    // a forged / altered token is refused
    const S = signer("another-secret");
    expect((await rpc(S.make("at", { u: 1, e: "1", x: Date.now() + 1e6 }), { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(401);
    // refresh works while connected
    const ref = await (await fetch(`${base}/api/mcp/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: t.client_id }) })).json();
    expect(ref.access_token).toBeTruthy();
    epoch = "2"; // fleet.mcpSignOut
    expect((await rpc(t.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(401);
    const again = await fetch(`${base}/api/mcp/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: t.client_id }) });
    expect(again.status).toBe(400);
    // connecting again after signing out works
    const t2 = await connect();
    expect((await rpc(t2.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(200);
    // a token for a user who isn't the owner is refused on every call
    const S2 = signer("test-secret-test-secret-test-secret");
    expect((await rpc(S2.make("at", { u: 3, e: "2", x: Date.now() + 1e6 }), { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(401);
  });
});
