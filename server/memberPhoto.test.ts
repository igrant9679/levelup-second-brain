/**
 * One photo per member (-331) on a real MySQL: who may set it, who sees it, and
 * that the file stays private to the workspace. Storage itself is a stand-in.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import path from "path";
import crypto from "crypto";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 600_000 });
process.env.JWT_SECRET = process.env.JWT_SECRET || "photo-test-secret-0123456789abcdef";
process.env.BUILT_IN_FORGE_API_URL = "https://store.test"; process.env.BUILT_IN_FORGE_API_KEY = "test";
const ENV_OFF = ["S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY", "GOOGLE_DRIVE_CLIENT_ID"]; ENV_OFF.forEach((k) => delete process.env[k]);
const puts: Array<{ url: string; type: string }> = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (u: any, o: any) => {
  const url = String(u);
  if (!url.startsWith("https://store.test/")) throw new Error("no network in this test: " + url);
  if (o?.method !== "PUT") return new Response(JSON.stringify({ url: "https://store.test/put" }));
  puts.push({ url, type: String(new Headers(o.headers).get("content-type") || "") }); return new Response("");
}) as any;
const CI_URL = process.env.DATABASE_URL || "", DB_NAME = "levelup_photo_" + crypto.randomBytes(4).toString("hex");
let conn: mysql.Connection, mem: any = null, teamRouter: any;
const PNG = "data:image/png;base64," + Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(40, 1)]).toString("base64");
const as = (id: number, ws = 1) => teamRouter.createCaller({ user: { id, openId: "email:u" + id, name: "u" + id, role: id === 3 ? "admin" : "user", workspaceId: ws }, req: { headers: {} }, res: {} } as any);
const photos = async (id: number, ws = 1) => Object.fromEntries((await as(id, ws).listMembers()).map((u: any) => [u.id, u.photo]));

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
  await conn.query("INSERT INTO workspaces (id, name, slug, ownerUserId) VALUES (1,'Work','work',1),(2,'Other','other',4) ON DUPLICATE KEY UPDATE ownerUserId = VALUES(ownerUserId)");
  for (const [id, ws, role] of [[1, 1, "admin"], [2, 1, "user"], [3, 1, "admin"], [4, 2, "admin"]] as const) await conn.query("INSERT INTO users (id, openId, name, email, loginMethod, role, workspaceId) VALUES (?,?,?,?,?,?,?)", [id, "email:u" + id, "u" + id, "u" + id + "@work.test", "email", role, ws]);
  ({ teamRouter } = await import("./routers/team"));
});
afterAll(async () => {
  try { if (CI_URL) await conn.query("DROP DATABASE `" + DB_NAME + "`"); } catch { /* */ }
  globalThis.fetch = realFetch;
  try { await conn?.end(); } catch { /* */ }
  try { await mem?.stop(); } catch { /* */ }
});

describe("one photo per member", () => {
  it("a member sets their own and everyone in the workspace gets it", async () => {
    const { photo } = await as(2).setPhoto({ userId: 2, dataUrl: PNG });
    expect(photo).toMatch(/^\/api\/files\/x\/[a-f0-9]{32}\/2-\d+\.png$/);
    for (const who of [1, 2, 3]) expect(await photos(who)).toEqual({ 1: null, 2: photo, 3: null });
    expect(await photos(4, 2)).toEqual({ 4: null });
    expect(puts[0]).toMatchObject({ type: "image/png" });
    const [[f]]: any = await conn.query("SELECT workspaceId, isPublic FROM files"); expect(f).toEqual({ workspaceId: 1, isPublic: 0 });
  });
  it("the owner can set and take away anybody's; a member or an admin only their own", async () => {
    const { photo } = await as(1).setPhoto({ userId: 3, dataUrl: PNG }); expect((await photos(2))[3]).toBe(photo);
    for (const who of [2, 3]) for (const dataUrl of [PNG, null]) await expect(as(who).setPhoto({ userId: 1, dataUrl })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(as(2).setPhoto({ userId: 3, dataUrl: null })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await as(1).setPhoto({ userId: 3, dataUrl: null })).toEqual({ photo: null }); expect((await photos(2))[3]).toBeNull();
    expect((await photos(1))[2]).toBeTruthy();
  });
  it("another workspace's owner reaches nobody here", async () => {
    const n = puts.length;
    await expect(as(4, 2).setPhoto({ userId: 2, dataUrl: null })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(as(1).setPhoto({ userId: 4, dataUrl: PNG })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await photos(1))[2]).toBeTruthy(); expect(puts).toHaveLength(n);
  });
  it("only real pictures", async () => {
    const before = (await photos(1))[2];
    await expect(as(2).setPhoto({ userId: 2, dataUrl: "data:image/png;base64," + Buffer.from("<html><script>x</script></html>").toString("base64") })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect((await photos(1))[2]).toBe(before);
  });
});
