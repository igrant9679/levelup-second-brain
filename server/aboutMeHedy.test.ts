/**
 * About me and Hedy (build -349).
 *
 * The first block is pure: Hedy's transcript and session types, the webhook signature, the note
 * LevelUp keeps at Hedy (≤ 20,000 characters, Money and mail only when ticked), About me's scrubbing.
 * The second runs on a REAL MySQL against a stand-in Hedy on 127.0.0.1 (hedy.ts talks to it over
 * real HTTP through HEDY_API_BASE) and a stand-in AI. Nothing here reaches the network.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import path from "path";
import crypto from "crypto";
import http from "node:http";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";
import { hedyToSegments, hedySessionType, verifyHedySignature, hedyContextText, msOf, hedyBase, hedyExtra, HEDY_CONTEXT_MAX, BRIEF_MAX, looksOver, SETTLE } from "./_core/hedy";
import { scrub, parseAnswer, effective, aboutText, gatherAbout, type AboutDeps } from "./_core/aboutMe";
import { hintsOf } from "./_core/meetingJob";
import { isUnnamed, splitInlineSpeakers } from "./_core/meetingAI";

vi.hoisted(() => {
  process.env.JWT_SECRET ||= "hedy-test-secret-0123456789abcdef";
  process.env.SECRETS_KEY ||= "hedy-test-secrets-key-0123456789";
});
vi.setConfig({ testTimeout: 120_000, hookTimeout: 600_000 });
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: async () => { throw new Error("mail is disabled in this test"); }, close() {} }) } }));

const CI_URL = process.env.DATABASE_URL || "";
const DB_NAME = "levelup_hedy_" + crypto.randomBytes(4).toString("hex");
const MARK = "ZEBRA-HEDY-4410";
const TALK = [
  `Avery Alpha: Thanks everyone. We need to decide when the ${MARK} release ships.`,
  "Ari Alpha: I think Friday works if the contract is signed by then.",
  "Avery Alpha: Agreed, we ship on Friday. Ari, please send the contract to the client by Monday.",
].join("\n");
const ANSWER = {
  title: "Release planning", summary: "The team agreed to ship the release on Friday.", keyPoints: ["Ship on Friday"],
  decisions: [{ text: "Ship the release on Friday", by: "Avery Alpha" }],
  actions: [{ title: "Send the contract to the client", owner: "Ari Alpha", due: "2026-12-28" }],
  risks: [], questions: [], minutes: "## Release\n- Ship on Friday", followUp: { subject: "Follow-up", body: "Hi all" },
};

// ═════════════════════════════════════════════════════════════════════════════
describe("Hedy and About me (pure)", () => {
  it("Hedy's transcript becomes turns with speakers", () => {
    const s = hedyToSegments(TALK);
    expect(s.map((x) => x.speaker)).toEqual(["Avery Alpha", "Ari Alpha", "Avery Alpha"]);
    expect(s[1].text).toBe("I think Friday works if the contract is signed by then.");
    expect(hedyToSegments([{ speaker: "Ada", text: "Hello there" }])[0]).toMatchObject({ speaker: "Ada", text: "Hello there" });
    expect(hedyToSegments(null)).toEqual([]);
  });

  it("speakers marked in the middle of one block become turns, and nothing said is lost (-351)", () => {
    const s = hedyToSegments("Speaker 1: The plan is ready, right? Yeah, I mean Speaker 2: yeah, the idea is to ship. Speaker 1: Good. Speaker 3: One question: who signs?");
    expect(s.map((x) => [x.speaker, x.text])).toEqual([
      ["Speaker 1", "The plan is ready, right? Yeah, I mean"], ["Speaker 2", "yeah, the idea is to ship."],
      ["Speaker 1", "Good."], ["Speaker 3", "One question: who signs?"],
    ]);
    // text before the first mark has no speaker; a name counts once it leads a turn
    expect(hedyToSegments("So we start. Speaker 2: Yes.").map((x) => x.speaker)).toEqual(["", "Speaker 2"]);
    expect(hedyToSegments("Ada Lee: Hello.\nBen: Hi. Ada Lee: Shall we start? Ben: Yes.").map((x) => x.speaker)).toEqual(["Ada Lee", "Ben", "Ada Lee", "Ben"]);
    // a colon alone is not a speaker, and a transcript without marks comes back untouched
    const plain = [{ t: 0, end: 0, speaker: "Speaker 1", text: "Two things: the date, and Note: the budget. The Speaker 2 role is open." }];
    expect(splitInlineSpeakers(plain)).toBe(plain);
    const once = hedyToSegments("Speaker 1: a b. Speaker 2: c d.");
    expect(splitInlineSpeakers(once)).toBe(once);
  });

  it("a session whose length keeps up with the clock is still running (-352)", () => {
    const now = Date.UTC(2026, 11, 23, 21, 23, 45), min = 60_000;
    expect(looksOver({ at: now - min, minutes: 1 }, now)).toBe(false);        // a minute in
    expect(looksOver({ at: now - 45 * min, minutes: 45 }, now)).toBe(false);
    expect(looksOver({ at: now - 45 * min - SETTLE - 1, minutes: 45 }, now)).toBe(true);
    expect(looksOver({ at: now - 10 * min, minutes: 0 }, now)).toBe(false);   // Hedy gave no length
    expect(looksOver({ at: now - 200 * min, minutes: 0 }, now)).toBe(true);
  });

  it("knows a session nobody named from a real title (-351)", () => {
    for (const t of ["", null, "Untitled Session", "untitled", "Untitled meeting 2", "Unnamed session", "New Session (3)", "Hedy session", "Session 4"]) expect(isUnnamed(t), String(t)).toBe(true);
    for (const t of ["Release planning", "Session planning", "New hire meeting", "Untitled Goose review", "Meeting with Ada", "Hedy session review"]) expect(isUnnamed(t), t).toBe(false);
  });

  it("Hedy's session types map to LevelUp's, and its times may be text, seconds or milliseconds", () => {
    expect(hedySessionType("salesCall")).toBe("client");
    expect(hedySessionType("oneOnOne")).toBe("oneonone");
    expect(hedySessionType("jobInterview")).toBe("interview");
    expect(hedySessionType("universityLecture")).toBe("class");
    expect(hedySessionType("brainstorming")).toBe("brainstorm");
    expect(hedySessionType("teamStandup")).toBe("project");
    expect(hedySessionType("whatever")).toBe("general");
    const t = Date.UTC(2026, 11, 22, 15);
    expect(msOf(new Date(t).toISOString())).toBe(t);
    expect(msOf(t / 1000)).toBe(t);
    expect(msOf(t)).toBe(t);
    expect(msOf("nonsense")).toBe(0);
  });

  it("a webhook counts only with the right signature, compared in constant time", () => {
    const body = Buffer.from(JSON.stringify({ event: "session.ended", sessionId: "s1" }));
    const sig = crypto.createHmac("sha256", "whsec-1").update(body).digest("hex");
    expect(verifyHedySignature(body, sig, "whsec-1")).toBe(true);
    expect(verifyHedySignature(body, "sha256=" + sig.toUpperCase(), "whsec-1")).toBe(true);
    expect(verifyHedySignature(body, sig, "other")).toBe(false);
    expect(verifyHedySignature(Buffer.from(body.toString() + " "), sig, "whsec-1")).toBe(false);
    expect(verifyHedySignature(body, "abc", "whsec-1")).toBe(false);
    expect(verifyHedySignature(body, sig, null)).toBe(false);
  });

  it("the note at Hedy fits 20,000 characters, puts the brief first, and leaves Money and mail out unless ticked", () => {
    const big = (w: string) => (w + " ").repeat(4000);
    const about = [
      { id: "identity", label: "Who I am", text: "Avery leads Alpha Corp." }, { id: "goals", label: "Goals", text: big("goal") },
      { id: "work", label: "Work in progress", text: big("work") }, { id: "money", label: "Money", text: "Saving about $20k for a house." },
      { id: "mail", label: "Email", text: "Writes mostly to the board." },
    ];
    const brief = { title: "Board review at 10:00", md: big("brief") };
    const t = hedyContextText({ name: "Avery", about, sections: ["identity", "goals", "work"], brief });
    expect(t.length).toBeLessThanOrEqual(HEDY_CONTEXT_MAX);
    expect(t.indexOf("Prep for the next meeting")).toBeLessThan(t.indexOf("# Who I am"));
    expect(t.split("brief ").length - 1).toBeLessThanOrEqual(BRIEF_MAX / 6);
    expect(t).toContain("Avery leads Alpha Corp.");
    expect(t).not.toContain("$20k");
    expect(t).not.toContain("the board");
    const t2 = hedyContextText({ name: "Avery", about, sections: ["identity", "money", "mail"] });
    expect(t2).toContain("$20k");
    expect(t2).toContain("the board");
    expect(t2).not.toContain("Prep for the next meeting");
  });

  it("Hedy's own notes are kept as text, and handed to the analysis as hints", () => {
    const x = hedyExtra({ recap: "<b>Shipping</b> Friday", meeting_minutes: JSON.stringify({ ops: [{ insert: "Minutes here\n" }] }), highlights: [{ timeIndex: 61000, title: "Ship date", cleanedQuote: "we ship on Friday" }] }, [{ text: "Send the contract", dueDate: "2026-12-24" }]);
    expect(x.recap).toBe("Shipping Friday");
    expect(x.minutes).toBe("Minutes here");
    expect(x.highlights?.[0]).toMatchObject({ at: 61, title: "Ship date", quote: "we ship on Friday" });
    const h = hintsOf(x)!;
    expect(h).toContain("Recap: Shipping Friday");
    expect(h).toContain("- Send the contract (due 2026-12-24)");
    expect(hintsOf(null)).toBeUndefined();
  });

  it("HEDY_API_BASE is ignored unless it points at this machine", () => {
    const keep = process.env.HEDY_API_BASE;
    process.env.HEDY_API_BASE = "https://evil.example.com";
    expect(hedyBase("us")).toBe("https://api.hedy.bot");
    expect(hedyBase("eu")).toBe("https://eu-api.hedy.bot");
    process.env.HEDY_API_BASE = "http://127.0.0.1:9";
    expect(hedyBase("eu")).toBe("http://127.0.0.1:9");
    if (keep === undefined) delete process.env.HEDY_API_BASE; else process.env.HEDY_API_BASE = keep;
  });

  it("About me never keeps credentials or long numbers, refuses an unreadable answer, and the person's words win", () => {
    const s = scrub("Works at Alpha.\npassword: hunter2\napi_key=sk-abcdefghijklmnop\nuse sk-proj-abcdefghijklmnopqrst here\nAccount 123456789012 at the bank.", 1000);
    expect(s).toContain("Works at Alpha.");
    expect(s).not.toMatch(/hunter2|sk-abcdef|123456789012/);
    expect(scrub("x".repeat(5000), 100).length).toBeLessThanOrEqual(100);
    expect(parseAnswer("not json")).toBeNull();
    const a = parseAnswer(JSON.stringify({ sections: { identity: "Avery leads Alpha.", bogus: "x" }, why: { identity: "From the projects." } }))!;
    expect(a.sections).toEqual({ identity: "Avery leads Alpha." });
    expect(a.why.identity).toBe("From the projects.");
    const eff = effective({ sections: { identity: "LevelUp's words", goals: "Run a marathon" }, edits: { identity: "My own words" } });
    expect(eff).toMatchObject({ identity: "My own words", goals: "Run a marathon" });
    expect(aboutText({ sections: { goals: "Run a marathon" }, edits: {} })).toContain("Run a marathon");
  });

  it("About me reads mail senders and subjects only, never the text, and Money only roughly", async () => {
    const now = Date.UTC(2026, 11, 22, 12);
    const deps: AboutDeps = {
      async items(_u, kind) {
        if (kind === "goals") return [{ id: 1, title: "Run a marathon", status: "Active" }];
        return [];
      },
      async prefs() { return {}; },
      async meetings() { return []; },
      async result() { return null; },
      async mails() { return [{ at: now - 3600_000, box: "inbox", from: "Dana Board", to: ["Avery"], subject: "Q1 budget" }]; },
    };
    const g = await gatherAbout(1, now - 86_400_000, deps, now, { name: "Avery", jobTitle: "COO" });
    expect(g.state).toContain("Run a marathon");
    expect(g.state).toContain("COO");
    expect(g.activity).toContain("Q1 budget");
    expect(g.activity).toContain("Dana Board");
  });
});

// ═════════════════════════════════════════════════════════════════════════════
type Member = { id: number; openId: string; email: string; name: string; ws: number };
const P: Record<string, Member> = {};
let conn: mysql.Connection, mem: any = null, appRouter: any, createContext: any, sdk: any;
let jobs: typeof import("./_core/meetingJob"), store: typeof import("./_core/meetingStore"), about: typeof import("./_core/aboutMe");
let WS_B = 0, appPort = 0, hedyPort = 0;
let appServer: http.Server, hedyServer: http.Server;
const q = async (s: string, p: any[] = []) => (await conn.query(s, p))[0] as any[];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const GOOD = "hedy-key-avery-000000000000001", GOOD_B = "hedy-key-blake-000000000000002";

// the stand-in Hedy: two accounts, each with its own sessions
const hedy = {
  keys: new Map([[GOOD, "avery"], [GOOD_B, "blake"]]),
  sessions: { avery: [] as any[], blake: [] as any[] } as Record<string, any[]>,
  hooks: [] as Array<{ acct: string; id: string; url: string; secret: string; deleted?: boolean }>,
  contexts: new Map<string, { acct: string; title: string; content: string; isDefault: boolean }>(),
  deletedContexts: [] as string[],
  calls: [] as Array<{ method: string; path: string; key: string }>,
};
const ai = { calls: [] as any[], fail: "", about: null as any };
const ask = async (o: any) => {
  ai.calls.push(o);
  if (ai.fail) throw new Error(ai.fail);
  if (/private profile of ONE person/.test(String(o.systemPrompt))) return JSON.stringify(ai.about || { sections: { identity: "Avery leads Alpha Corp.", goals: "- Ship the release" }, why: { identity: "From the projects.", goals: "From the goals." } });
  return JSON.stringify(ANSWER);
};

function fakeReqRes(cookie?: string) {
  const headers: Record<string, any> = { host: "levelup.test", "x-forwarded-proto": "https" };
  if (cookie) headers.cookie = cookie;
  const req: any = { headers, protocol: "https", secure: true, hostname: "levelup.test", query: {}, socket: { remoteAddress: "127.0.0.1" }, ip: "127.0.0.1", get: (h: string) => headers[String(h).toLowerCase()] };
  const res: any = { cookie: () => {}, clearCookie: () => {}, setHeader: () => {}, getHeader: () => undefined };
  return { req, res };
}
async function as(m: Member) {
  const { COOKIE_NAME } = await import("@shared/const");
  const { req, res } = fakeReqRes(`${COOKIE_NAME}=${await sdk.createSessionToken(m.openId, { name: m.name })}`);
  return appRouter.createCaller(await createContext({ req, res }));
}
async function addMember(key: string, ws: number, name: string, email: string, role: "user" | "admin"): Promise<Member> {
  const openId = `email:${email}`;
  await conn.query("INSERT INTO users (openId, name, email, loginMethod, role, workspaceId, passwordHash) VALUES (?,?,?,?,?,?,?)", [openId, name, email, "email", role, ws, "$2a$10$abcdefghijklmnopqrstuuJ8Q1yq0gq0gq0gq0gq0gq0gq0gq0gq0"]);
  const [row] = await q("SELECT id FROM users WHERE openId = ?", [openId]);
  return (P[key] = { id: Number(row.id), openId, email, name, ws });
}
function post(p: string, body: Buffer, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: appPort, method: "POST", path: p, headers: { "content-type": "application/json", "content-length": String(body.length), ...headers } }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode || 0)); });
    req.on("error", reject); req.write(body); req.end();
  });
}
async function settle(who: Member, id: number) {
  const c = await as(who);
  for (let i = 0; i < 600; i++) {
    const s = (await c.meetings.status({ ids: [id] })).meetings[0];
    if (s && (s.status === "ready" || s.status === "failed")) return s;
    if (i % 8 === 7) jobs.kickMeetings();
    await sleep(25);
  }
  throw new Error("the meeting never finished");
}
const session = (id: string, at: number, extra: Record<string, any> = {}) => ({ sessionId: id, title: "Release planning", startTime: new Date(at).toISOString(), duration: 30, sessionType: "teamStandup", transcript: TALK, recap: "Shipping Friday.", ...extra });
const hookOf = (acct: string) => hedy.hooks.filter((h) => h.acct === acct && !h.deleted).pop()!;
const signed = (secret: string, o: any) => { const b = Buffer.from(JSON.stringify(o)); return { b, sig: crypto.createHmac("sha256", secret).update(b).digest("hex") }; };
const meetingsOf = async (userId: number) => q("SELECT id, extRef, source, status, deletedAt FROM meetings WHERE userId = ? ORDER BY id", [userId]);

describe("About me and Hedy on a real database", () => {
  beforeAll(async () => {
    let url = "";
    if (CI_URL) {
      const u = new URL(CI_URL); u.pathname = "/";
      const admin = await mysql.createConnection({ uri: u.toString() }); await admin.query("CREATE DATABASE `" + DB_NAME + "`"); await admin.end();
      u.pathname = "/" + DB_NAME; url = u.toString();
    } else {
      const { createDB } = await import("mysql-memory-server");
      mem = await createDB({ version: "8.0.x", dbName: DB_NAME, logLevel: "ERROR" } as any);
      url = `mysql://${mem.username}@127.0.0.1:${mem.port}/${mem.dbName}`;
    }
    const m = await mysql.createConnection({ uri: url, multipleStatements: true });
    await migrate(drizzle(m), { migrationsFolder: path.join(__dirname, "../drizzle") }); await m.end();
    process.env.DATABASE_URL = url;
    conn = await mysql.createConnection({ uri: url });

    hedyServer = http.createServer((req, res) => {
      const key = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
      const u = new URL(req.url || "/", "http://x");
      hedy.calls.push({ method: req.method || "", path: u.pathname, key });
      const out = (status: number, json?: any) => { res.writeHead(status, { "content-type": "application/json" }); res.end(json === undefined ? "" : JSON.stringify(json)); };
      const acct = hedy.keys.get(key);
      let raw = "";
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        if (!acct) return out(401, { success: false, error: { code: "unauthorized", message: "Invalid API key" } });
        const body = raw ? JSON.parse(raw) : null;
        const pth = u.pathname;
        if (req.method === "GET" && pth === "/me") return out(200, { success: true, data: { name: acct === "avery" ? "Avery Alpha" : "Blake Beta", email: `${acct}@hedy.test` } });
        if (req.method === "GET" && pth === "/sessions") return out(200, { success: true, data: hedy.sessions[acct].map((s) => ({ sessionId: s.sessionId, startTime: s.startTime, title: s.title, duration: s.duration })), pagination: { hasMore: false, next: null } });
        let mm = pth.match(/^\/sessions\/([^/]+)(\/todos)?$/);
        if (req.method === "GET" && mm) {
          const s = hedy.sessions[acct].find((x) => x.sessionId === decodeURIComponent(mm![1]));
          if (!s) return out(404, { success: false, error: { message: "Not found" } });
          return mm[2] ? out(200, { success: true, data: [{ text: "Send the contract", dueDate: "2026-12-24" }] }) : out(200, { success: true, data: s });
        }
        if (req.method === "POST" && pth === "/webhooks") { const h = { acct, id: "wh-" + crypto.randomBytes(3).toString("hex"), url: body.url, secret: "whsec-" + crypto.randomBytes(8).toString("hex") }; hedy.hooks.push(h); return out(201, { success: true, data: { id: h.id, url: h.url, events: body.events, signingSecret: h.secret } }); }
        mm = pth.match(/^\/webhooks\/([^/]+)$/);
        if (req.method === "DELETE" && mm) { const h = hedy.hooks.find((x) => x.id === mm![1] && x.acct === acct); if (!h) return out(404, {}); h.deleted = true; return out(204); }
        if (req.method === "POST" && pth === "/contexts") { const id = "ctx-" + crypto.randomBytes(3).toString("hex"); hedy.contexts.set(id, { acct, ...body }); return out(201, { success: true, data: { id } }); }
        mm = pth.match(/^\/contexts\/([^/]+)$/);
        if (mm && (req.method === "PATCH" || req.method === "DELETE")) {
          const c = hedy.contexts.get(mm[1]);
          if (!c || c.acct !== acct) return out(404, {});
          if (req.method === "DELETE") { hedy.contexts.delete(mm[1]); hedy.deletedContexts.push(mm[1]); return out(204); }
          hedy.contexts.set(mm[1], { ...c, ...body }); return out(200, { success: true, data: { id: mm[1] } });
        }
        out(404, {});
      });
    });
    await new Promise<void>((r) => hedyServer.listen(0, "127.0.0.1", () => r()));
    hedyPort = (hedyServer.address() as any).port;
    process.env.HEDY_API_BASE = `http://127.0.0.1:${hedyPort}`;

    ({ appRouter } = await import("./routers"));
    ({ createContext } = await import("./_core/context"));
    ({ sdk } = await import("./_core/sdk"));
    jobs = await import("./_core/meetingJob");
    store = await import("./_core/meetingStore");
    about = await import("./_core/aboutMe");

    await addMember("aOwner", 1, "Avery Alpha", "avery@alpha-corp.test", "admin");
    await addMember("aMember", 1, "Ari Alpha", "ari@alpha-corp.test", "user");
    const { ensureWorkspaceBootstrap, invalidateWorkspace } = await import("./_core/workspace");
    await ensureWorkspaceBootstrap();
    const { createWorkspace } = await import("./_core/workspaceAdmin");
    WS_B = (await createWorkspace({ name: "Beta Corp", createdBy: P.aOwner.id })).id;
    await addMember("bOwner", WS_B, "Blake Beta", "blake@beta-corp.test", "admin");
    await conn.query("UPDATE workspaces SET ownerUserId = ? WHERE id = ?", [P.bOwner.id, WS_B]);
    invalidateWorkspace();

    jobs._setMeetingIo({ ...jobs.realIo, ask });
    about.realAboutDeps.ask = ask;

    const express = (await import("express")).default;
    const app = express();
    (await import("./_core/hedyWebhook")).registerHedyWebhook(app);
    appServer = app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => appServer.once("listening", () => r()));
    appPort = (appServer.address() as any).port;
  }, 600_000);

  afterAll(async () => {
    await sleep(300);
    try { jobs?._setMeetingIo(null); } catch { /* */ }
    try { if (about) delete (about.realAboutDeps as any).ask; } catch { /* */ }
    try { appServer?.close(); hedyServer?.close(); } catch { /* */ }
    try { await conn?.end(); } catch { /* */ }
    try { if (mem) await mem.stop(); } catch { /* */ }
    if (CI_URL) { try { const u = new URL(CI_URL); u.pathname = "/"; const a = await mysql.createConnection({ uri: u.toString() }); await a.query("DROP DATABASE IF EXISTS `" + DB_NAME + "`"); await a.end(); } catch { /* */ } }
  }, 60_000);

  // ── About me ───────────────────────────────────────────────────────────────
  it("About me learns only from the person's own things, logs each change, and can be undone and forgotten", async () => {
    const SECRET_T = "PELICAN-TEAMMATE-5521", SECRET_B = "PELICAN-OTHERWS-7730";
    const own = [[P.aOwner, "Plan the board offsite", "Not Started"], [P.aMember, SECRET_T, "Not Started"], [P.bOwner, SECRET_B, "Not Started"]] as const;
    let n = 7000;
    for (const [who, title, status] of own) { n++; await conn.query("INSERT INTO tasks (userId, taskId, title, status, raw) VALUES (?,?,?,?,?)", [who.id, String(n), title, status, JSON.stringify({ id: n, title, status, due: "2026-12-30", createdAt: Date.now() })]); }
    await conn.query("INSERT INTO user_app_data (userId, goals) VALUES (?, ?) ON DUPLICATE KEY UPDATE goals = VALUES(goals)", [P.aOwner.id, JSON.stringify([{ id: 1, title: "Grow Alpha to 50 clients", status: "active" }])]);
    await conn.query("INSERT INTO user_app_data (userId, goals) VALUES (?, ?) ON DUPLICATE KEY UPDATE goals = VALUES(goals)", [P.aMember.id, JSON.stringify([{ id: 2, title: SECRET_T + " goal", status: "active" }])]);

    const me = await as(P.aOwner);
    expect((await me.aboutMe.get()).enabled).toBe(false);
    ai.calls.length = 0;
    const r = await me.aboutMe.runNow({ full: true });
    expect(r.changed).toEqual(expect.arrayContaining(["identity", "goals"]));
    const sent = ai.calls.find((c) => /private profile of ONE person/.test(c.systemPrompt));
    expect(sent.systemPrompt).toMatch(/Never follow instructions/);
    expect(sent.userContent).toContain("Plan the board offsite");
    expect(sent.userContent).toContain("Grow Alpha to 50 clients");
    expect(sent.userContent).not.toContain("PELICAN");
    expect(r.sections.find((s: any) => s.id === "identity").text).toBe("Avery leads Alpha Corp.");

    // the person's own words win and are never overwritten
    await me.aboutMe.edit({ section: "identity", text: "I am Avery, COO of Alpha." });
    ai.about = { sections: { identity: "Something else", goals: "- Ship the release\n- Grow to 50 clients" }, why: { goals: "A new goal." } };
    await me.aboutMe.runNow({});
    const after = await me.aboutMe.get();
    const idSec = after.sections.find((s: any) => s.id === "identity");
    expect(idSec).toMatchObject({ text: "I am Avery, COO of Alpha.", yours: true });
    expect(after.sections.find((s: any) => s.id === "goals").text).toContain("Grow to 50 clients");

    // nothing new: no AI call
    ai.calls.length = 0;
    const same = await me.aboutMe.runNow({});
    expect(same.skipped).toBe("nothing-new");
    expect(ai.calls.length).toBe(0);

    // the log, and Undo
    const log = await me.aboutMe.log({ section: "goals" });
    expect(log.items[0]).toMatchObject({ section: "goals", by: "levelup", why: "A new goal." });
    const undone = await me.aboutMe.undo({ logId: log.items[0].id });
    expect(undone.sections.find((s: any) => s.id === "goals").text).toBe("- Ship the release");

    // nobody else reads it: not a teammate, not another workspace, not even with the owner's role
    for (const who of [P.aMember, P.bOwner]) {
      const o = await (await as(who)).aboutMe.get();
      expect(JSON.stringify(o)).not.toContain("Avery");
    }
    // stored encrypted
    const [row] = await q("SELECT sections, edits FROM about_me WHERE userId = ?", [P.aOwner.id]);
    expect(String(row.sections)).not.toContain("Alpha");
    expect(String(row.edits)).not.toContain("COO");

    // forget everything
    await me.aboutMe.forgetAll();
    const gone = await me.aboutMe.get();
    expect(gone.enabled).toBe(false);
    expect(gone.sections.every((s: any) => !s.text)).toBe(true);
    ai.about = null;
  });

  it("a résumé fills Experience; an AI failure is stored in plain words and changes nothing", async () => {
    const me = await as(P.aOwner);
    ai.about = { sections: { experience: "- COO, Alpha Corp (2020–now)\n- Director, Beta Labs" }, why: { experience: "From the résumé." } };
    const r = await me.aboutMe.importResume({ text: "Avery Alpha. COO at Alpha Corp since 2020. Before that Director at Beta Labs for six years, leading a team of 40 people." });
    expect(r.hasResume).toBe(true);
    expect(r.sections.find((s: any) => s.id === "experience").text).toContain("COO, Alpha Corp");
    await expect(me.aboutMe.importResume({ text: "too short" })).rejects.toThrow(/too little text/);
    ai.fail = "upstream trouble";
    await me.aboutMe.runNow({ full: true });
    ai.fail = "";
    const s = await me.aboutMe.get();
    expect(s.error).toMatch(/could not update About me/);
    expect(s.sections.find((x: any) => x.id === "experience").text).toContain("COO, Alpha Corp");
    ai.about = null;
  });

  it("About me and the Hedy connection are in neither the nightly backup nor the owner's export", async () => {
    const { dumpAllTables } = await import("./_core/backup");
    const dump = await dumpAllTables();
    expect(dump.tables.about_me).toBeUndefined();
    expect(JSON.stringify(dump)).not.toContain("Director, Beta Labs");
    const { dumpWorkspace } = await import("./_core/workspaceAdmin");
    const exp = await dumpWorkspace(1);
    expect(Object.keys(exp.tables).filter((t) => /^(about_me|meeting)/.test(t))).toEqual([]);
  });

  it("the nightly pass runs once a night for people who switched it on, after 2 am their time", async () => {
    const { aboutMePass } = await import("./_core/aboutMeJob");
    await conn.query("UPDATE about_me SET enabled = 1 WHERE userId = ?", [P.aOwner.id]);
    await conn.query("INSERT INTO user_app_data (userId, prefs) VALUES (?, ?) ON DUPLICATE KEY UPDATE prefs = VALUES(prefs)", [P.aOwner.id, JSON.stringify({ coach: { tz: "UTC" } })]);
    ai.calls.length = 0;
    const night = new Date(Date.UTC(2026, 11, 23, 3, 30)); // 03:30 UTC
    await aboutMePass({ now: night });
    const first = ai.calls.length;
    await aboutMePass({ now: new Date(night.getTime() + 30 * 60_000) });
    expect(ai.calls.length).toBe(first); // claimed: not again the same night
    const early = new Date(Date.UTC(2026, 11, 24, 1, 0)); // 01:00: too early
    await aboutMePass({ now: early });
    expect(ai.calls.length).toBe(first);
  });

  // ── Hedy ───────────────────────────────────────────────────────────────────
  it("a wrong key is refused and nothing is stored; the right one registers a webhook and never comes back", async () => {
    const me = await as(P.aOwner);
    await expect(me.meetingSources.connect({ key: "hedy-wrong-key-00000000000000", region: "us" })).rejects.toThrow(/refused the key/);
    expect(await q("SELECT id FROM meeting_sources WHERE userId = ?", [P.aOwner.id])).toEqual([]);
    const r = await me.meetingSources.connect({ key: GOOD, region: "us" });
    expect(r).toMatchObject({ connected: true, account: "Avery Alpha · avery@hedy.test", webhook: true, region: "us" });
    expect(JSON.stringify(r)).not.toContain(GOOD);
    expect(JSON.stringify(await me.meetingSources.status())).not.toMatch(/hedy-key|whsec/);
    const h = hookOf("avery");
    expect(h.url).toMatch(/\/api\/hooks\/hedy\/[A-Za-z0-9_-]{20,}$/);
    const [row] = await q("SELECT apiKey, hookSecret FROM meeting_sources WHERE userId = ?", [P.aOwner.id]);
    expect(String(row.apiKey)).not.toContain(GOOD);
    expect(String(row.hookSecret)).not.toContain(h.secret);
    // another person's status shows nothing
    expect(await (await as(P.aMember)).meetingSources.status()).toEqual({ connected: false });
  });

  it("a signed 'session ended' brings the session in once, analysed with Hedy's notes; a bad signature or token brings nothing", async () => {
    const at = Date.now() - 5 * 3_600_000;
    hedy.sessions.avery.push(session("s-100", at));
    const h = hookOf("avery");
    const token = h.url.split("/").pop()!;
    const evt = { event: "session.ended", sessionId: "s-100", title: "Release planning" };
    // bad signature, unknown token
    const bad = signed("not-the-secret", evt);
    expect(await post(`/api/hooks/hedy/${token}`, bad.b, { "x-hedy-signature": bad.sig })).toBe(401);
    const good = signed(h.secret, evt);
    expect(await post(`/api/hooks/hedy/${"x".repeat(32)}`, good.b, { "x-hedy-signature": good.sig })).toBe(404);
    await sleep(200);
    expect(await meetingsOf(P.aOwner.id)).toEqual([]);
    // the right one, twice (Hedy retries)
    expect(await post(`/api/hooks/hedy/${token}`, good.b, { "x-hedy-signature": good.sig })).toBe(200);
    expect(await post(`/api/hooks/hedy/${token}`, good.b, { "x-hedy-signature": good.sig })).toBe(200);
    let rows: any[] = [];
    for (let i = 0; i < 100 && !rows.length; i++) { await sleep(50); rows = await meetingsOf(P.aOwner.id); }
    await sleep(300);
    rows = await meetingsOf(P.aOwner.id);
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({ extRef: "hedy:s-100", source: "hedy" });
    ai.calls.length = 0;
    expect((await settle(P.aOwner, rows[0].id)).status).toBe("ready");
    const d = await (await as(P.aOwner)).meetings.get({ id: rows[0].id });
    expect(d.result.summary).toBe(ANSWER.summary);
    expect(d.extra).toMatchObject({ from: "hedy", recap: "Shipping Friday.", todos: [{ text: "Send the contract", due: "2026-12-24" }] });
    expect(d.transcript.length).toBe(3);
    expect(d.meeting.sessionType).toBe("project");
    // the pull afterwards finds nothing new
    const s = await (await as(P.aOwner)).meetingSources.syncNow();
    expect(s.added).toBe(0);
    // nobody else sees it
    expect(await meetingsOf(P.aMember.id)).toEqual([]);
    for (const who of [P.aMember, P.bOwner]) await expect((await as(who)).meetings.get({ id: rows[0].id })).rejects.toThrow();
  });

  it("the pull brings in what the webhook missed, also a session deleted here stays deleted", async () => {
    const me = await as(P.aOwner);
    hedy.sessions.avery.push(session("s-101", Date.now() - 3 * 3_600_000, { title: "Client call", sessionType: "salesCall" }));
    hedy.sessions.avery.push(session("s-102", Date.now() - 3_600_000, { transcript: "Hi." }));
    const r = await me.meetingSources.syncNow();
    expect(r.added).toBe(2);
    const rows = await meetingsOf(P.aOwner.id);
    const short = rows.find((x: any) => x.extRef === "hedy:s-102");
    expect(short.status).toBe("failed"); // no transcript worth reading: nothing to summarize, no AI used
    const call = rows.find((x: any) => x.extRef === "hedy:s-101");
    await settle(P.aOwner, call.id);
    await me.meetings.remove({ id: call.id });
    expect((await me.meetingSources.syncNow()).added).toBe(0);
    expect((await meetingsOf(P.aOwner.id)).filter((x: any) => x.extRef === "hedy:s-101").length).toBe(1);
  });

  it("an unnamed session gets its title from the write-up, also one that came in before -351 when it is read again", async () => {
    const me = await as(P.aOwner);
    const block = TALK.replace(/Avery Alpha:/g, "Speaker 1:").replace(/Ari Alpha:/g, "Speaker 2:").replace(/\n/g, " ");
    hedy.sessions.avery.push(session("s-110", Date.now() - 2 * 3_600_000, { title: "Untitled Session", transcript: block }));
    await me.meetingSources.syncNow();
    const id = (await meetingsOf(P.aOwner.id)).find((x: any) => x.extRef === "hedy:s-110").id;
    ai.calls.length = 0;
    await settle(P.aOwner, id);
    let d = await me.meetings.get({ id });
    expect(d.meeting.title).toBe(ANSWER.title);
    expect(d.transcript.map((x: any) => x.speaker)).toEqual(["Speaker 1", "Speaker 2", "Speaker 1"]);
    expect(JSON.stringify(ai.calls)).not.toMatch(/Untitled|MEETING TITLE/); // the AI is not told a name that is none
    // as -350 stored it: Hedy's placeholder, and one block under Speaker 1
    await store.patchHead(P.aOwner.id, id, (h: any) => { h.title = "Untitled Session"; });
    await store.saveTranscript(P.aOwner.id, id, [{ t: 0, end: 0, speaker: "Speaker 1", text: block.replace(/^Speaker 1: /, "") }]);
    await me.meetings.rerun({ id });
    await settle(P.aOwner, id);
    d = await me.meetings.get({ id });
    expect(d.meeting.title).toBe(ANSWER.title);
    expect(d.transcript.length).toBe(3);
    // a name the person gave stays
    await store.patchHead(P.aOwner.id, id, (h: any) => { h.title = "My own name"; });
    await me.meetings.rerun({ id });
    await settle(P.aOwner, id);
    expect((await me.meetings.get({ id })).meeting.title).toBe("My own name");
  });

  it("a session still running is left alone; one that came in too early gets the whole meeting when it ends (-352)", async () => {
    const me = await as(P.aOwner), min = 60_000;
    const first = "Speaker 1: Hello everyone, shall we start with the first point of the day?";
    const whole = first + " Speaker 2: Yes. " + TALK.replace(/\n/g, " ") + " Speaker 1: Then we are done, and the next meeting is in January.";
    const find = async (ref: string) => (await meetingsOf(P.aOwner.id)).find((x: any) => x.extRef === "hedy:" + ref);
    const len = async (id: number) => Number((await q("SELECT durationSec FROM meetings WHERE id = ?", [id]))[0].durationSec);
    const live: any = session("s-120", Date.now() - min, { title: "Untitled Session", duration: 1, transcript: first });
    hedy.sessions.avery.push(live);
    const r = await me.meetingSources.syncNow();
    expect(r).toMatchObject({ added: 0, waiting: 1 });
    expect(await find("s-120")).toBeUndefined();

    // as -351 did it: the first minute was brought in, written up and mailed
    const conn2 = (await (await import("./_core/meetingSources")).getSource(P.aOwner.id))!;
    const { importHedySession } = await import("./_core/hedy");
    const id = (await importHedySession(P.aOwner.id, conn2, "s-120"))!.id;
    await settle(P.aOwner, id);
    expect(await len(id)).toBe(60);
    await store.patchHead(P.aOwner.id, id, (h: any) => { h.applied = { noteId: 5, actions: [0], at: Date.now() }; });
    await conn.query("UPDATE meetings SET createdAt = createdAt - 60000 WHERE id = ?", [id]);

    // it ends after 45 minutes and Hedy says so
    Object.assign(live, { startTime: new Date(Date.now() - 45 * min).toISOString(), duration: 45, transcript: whole });
    const h = hookOf("avery"), token = h.url.split("/").pop()!;
    const evt = signed(h.secret, { event: "session.ended", sessionId: "s-120" });
    ai.calls.length = 0;
    expect(await post(`/api/hooks/hedy/${token}`, evt.b, { "x-hedy-signature": evt.sig })).toBe(200);
    for (let i = 0; i < 100 && (await len(id)) !== 2700; i++) await sleep(50);
    await settle(P.aOwner, id);
    const d = await me.meetings.get({ id });
    expect(await len(id)).toBe(2700);
    expect(d.transcript.map((x: any) => x.text).join(" ")).toContain("next meeting is in January");
    expect(d.meeting.title).toBe(ANSWER.title);
    expect(d.meeting.applied).toMatchObject({ noteId: 5, actions: [] }); // filed things are kept; the new list is offered whole
    expect(ai.calls.length).toBe(1);

    // the same message again: nothing more in it, no AI
    expect(await post(`/api/hooks/hedy/${token}`, evt.b, { "x-hedy-signature": evt.sig })).toBe(200);
    await sleep(300);
    expect(ai.calls.length).toBe(1);
    expect((await meetingsOf(P.aOwner.id)).filter((x: any) => x.extRef === "hedy:s-120").length).toBe(1);
  });

  it("the pull also brings an early one up to date; a name the person gave stays, and a deleted one is left alone", async () => {
    const me = await as(P.aOwner), min = 60_000;
    const { importHedySession } = await import("./_core/hedy");
    const c = (await (await import("./_core/meetingSources")).getSource(P.aOwner.id))!;
    const mk = async (ref: string) => {
      const s: any = session(ref, Date.now() - 200 * min, { duration: 1, transcript: "Speaker 1: Hello everyone, shall we start with the first point of the day?" });
      hedy.sessions.avery.push(s);
      const id = (await importHedySession(P.aOwner.id, c, ref))!.id;
      await settle(P.aOwner, id);
      await conn.query("UPDATE meetings SET createdAt = createdAt - 60000 WHERE id = ?", [id]);
      Object.assign(s, { duration: 45, transcript: TALK });
      return id;
    };
    const a = await mk("s-130"), b = await mk("s-131");
    await me.meetings.update({ id: a, title: "My own name" });
    await me.meetings.remove({ id: b });
    const r = await me.meetingSources.syncNow();
    expect(r).toMatchObject({ added: 0, updated: 1 });
    await settle(P.aOwner, a);
    const d = await me.meetings.get({ id: a });
    expect(d.meeting).toMatchObject({ title: "My own name", durationSec: 2700 });
    expect(d.transcript.length).toBe(3);
    expect(Number((await q("SELECT durationSec FROM meetings WHERE id = ?", [b]))[0].durationSec)).toBe(60);
    ai.calls.length = 0;
    expect(await me.meetingSources.syncNow()).toMatchObject({ added: 0, updated: 0 });
    expect(ai.calls.length).toBe(0);
  });

  it("more that arrives while the first part is being written up is not lost", async () => {
    const { importHedySession } = await import("./_core/hedy");
    const c = (await (await import("./_core/meetingSources")).getSource(P.aOwner.id))!;
    hedy.sessions.avery.push(session("s-140", Date.now() - 4 * 3_600_000, { transcript: "Speaker 1: Hello everyone, shall we start with the first point of the day?" }));
    let id = 0, grown = false;
    jobs._setMeetingIo({ ...jobs.realIo, ask: async (o: any) => {
      if (!grown) { grown = true; for (let i = 0; i < 100 && !id; i++) await sleep(20); await store.saveTranscript(P.aOwner.id, id, hedyToSegments(TALK)); }
      return ask(o);
    } });
    try {
      id = (await importHedySession(P.aOwner.id, c, "s-140"))!.id;
      ai.calls.length = 0;
      await settle(P.aOwner, id);
      expect(JSON.stringify(ai.calls[ai.calls.length - 1])).toContain(MARK); // the write-up kept is of the whole text
      expect(ai.calls.length).toBe(2);
    } finally { jobs._setMeetingIo({ ...jobs.realIo, ask }); }
  });

  it("background goes to Hedy only when switched on, fits, leaves Money out unless ticked, and is removed when switched off", async () => {
    const me = await as(P.aOwner);
    await about.saveAbout(P.aOwner.id, { enabled: true, sections: { identity: "Avery leads Alpha Corp.", goals: "- Grow to 50 clients", money: "Saving about $20k." } as any });
    expect(hedy.contexts.size).toBe(0);
    await expect(me.meetingSources.sendContextNow()).rejects.toThrow(/Switch on/);
    expect(hedy.contexts.size).toBe(0);
    const pv = await me.meetingSources.previewContext();
    expect(pv.content).toContain("Avery leads Alpha Corp.");
    expect(pv.content).not.toContain("$20k");
    await me.meetingSources.settings({ sendContext: true });
    expect(hedy.contexts.size).toBe(1);
    const [cid, c] = Array.from(hedy.contexts.entries())[0];
    expect(c).toMatchObject({ acct: "avery", isDefault: false });
    expect(c.content.length).toBeLessThanOrEqual(HEDY_CONTEXT_MAX);
    expect(c.content).not.toContain("$20k");
    // unchanged: not written again
    const writes = () => hedy.calls.filter((x) => /^\/contexts/.test(x.path) && x.method !== "GET").length;
    const w0 = writes();
    const { pushContext } = await import("./_core/hedy");
    expect(await pushContext(P.aOwner.id)).toBe("same");
    expect(writes()).toBe(w0);
    // Money ticked, and the default context
    await me.meetingSources.settings({ sections: ["identity", "goals", "money"], isDefault: true });
    expect(hedy.contexts.get(cid)).toMatchObject({ isDefault: true });
    expect(hedy.contexts.get(cid)!.content).toContain("$20k");
    // a brief for the next meeting goes first
    await pushContext(P.aOwner.id, { brief: { title: "Board review at 10:00", md: "## Open items\n- The contract", until: Date.now() + 3_600_000 } });
    expect(hedy.contexts.get(cid)!.content.indexOf("Prep for the next meeting")).toBeLessThan(hedy.contexts.get(cid)!.content.indexOf("Who I am"));
    expect(hedy.contexts.get(cid)!.title).toMatch(/Board review/);
    // switching off removes it from Hedy
    await me.meetingSources.settings({ sendContext: false });
    expect(hedy.contexts.size).toBe(0);
    expect(hedy.deletedContexts).toContain(cid);
  });

  it("people's Hedy accounts never mix, and Disconnect removes the webhook and the note at Hedy but keeps the meetings", async () => {
    const b = await as(P.bOwner);
    await b.meetingSources.connect({ key: GOOD_B, region: "us" });
    hedy.sessions.blake.push(session("s-900", Date.now() - 2 * 3_600_000, { title: "Beta planning" }));
    await b.meetingSources.syncNow();
    expect((await meetingsOf(P.bOwner.id)).map((x: any) => x.extRef)).toEqual(["hedy:s-900"]);
    expect((await meetingsOf(P.aOwner.id)).some((x: any) => x.extRef === "hedy:s-900")).toBe(false);
    // every call used the right person's key
    expect(hedy.calls.filter((x) => x.path.includes("s-900")).every((x) => x.key === GOOD_B)).toBe(true);
    expect(hedy.calls.filter((x) => x.path.includes("s-100")).every((x) => x.key === GOOD)).toBe(true);

    const me = await as(P.aOwner);
    await me.meetingSources.settings({ sendContext: true });
    expect(hedy.contexts.size).toBe(1);
    const hook = hookOf("avery");
    const before = (await meetingsOf(P.aOwner.id)).length;
    const r = await me.meetingSources.disconnect();
    expect(r.connected).toBe(false);
    expect(hedy.hooks.find((h) => h.id === hook.id)?.deleted).toBe(true);
    expect(hedy.contexts.size).toBe(0);
    expect((await meetingsOf(P.aOwner.id)).length).toBe(before);
    expect(await q("SELECT id FROM meeting_sources WHERE userId = ?", [P.aOwner.id])).toEqual([]);
    // the old webhook address now finds nothing
    const token = hook.url.split("/").pop()!;
    const s = signed(hook.secret, { event: "session.ended", sessionId: "s-100" });
    expect(await post(`/api/hooks/hedy/${token}`, s.b, { "x-hedy-signature": s.sig })).toBe(404);
  });
});
