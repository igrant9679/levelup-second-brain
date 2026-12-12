/**
 * LevelUp for Claude on a REAL MySQL and the app's real procedures (build -327): what the in-memory
 * tests can't show. Writes are all or nothing, the tables and Money behave, deletes come back, and
 * another member's data is never read or changed.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import path from "path";
import crypto from "crypto";
import mysql from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 600_000 });
process.env.JWT_SECRET ||= "mcp-mysql-test-secret-0123456789abcdef";
process.env.SECRETS_KEY ||= "mcp-mysql-test-secrets-key-0123456789";
const CI_URL = process.env.DATABASE_URL || "";
const DB_NAME = "levelup_mcp_" + crypto.randomBytes(4).toString("hex");

let conn: mysql.Connection, mem: any = null, owner: any, other: any, runTool: any, ownerData: any, newIdAbove: any;
const realFetch = globalThis.fetch;
const q = async (s: string, p: any[] = []) => (await conn.query(s, p))[0] as any[];
const run = async (name: string, args: any, user = owner) => runTool(name, args, { ...(await ownerData(user)), nowIso: new Date().toISOString(), newId: (t: any) => newIdAbove(t) });
const ok = async (name: string, args: any) => { const r = await run(name, args); expect(r.isError, `${name}: ${r.text}`).toBeFalsy(); return r; };
const column = async (col: string, id = owner.id) => JSON.parse((await q(`SELECT ${col} v FROM user_app_data WHERE userId = ?`, [id]))[0]?.v || "null");
const rows = async (table: string, id = owner.id) => (await q(`SELECT raw FROM ${table} WHERE userId = ?`, [id])).map((r) => JSON.parse(r.raw));

beforeAll(async () => {
  let url: string;
  if (CI_URL) {
    const c = await mysql.createConnection({ uri: CI_URL });
    await c.query(`CREATE DATABASE \`${DB_NAME}\``);
    await c.end();
    const u = new URL(CI_URL); u.pathname = "/" + DB_NAME; url = u.toString();
  } else {
    const { createDB } = await import("mysql-memory-server");
    mem = await createDB({ version: "8.0.x", dbName: DB_NAME, logLevel: "ERROR" } as any);
    url = `mysql://${mem.username}@127.0.0.1:${mem.port}/${mem.dbName}`;
  }
  const m = await mysql.createConnection({ uri: url, multipleStatements: true });
  await migrate(drizzle(m), { migrationsFolder: path.join(__dirname, "../drizzle") });
  await m.end();
  process.env.DATABASE_URL = url;
  conn = await mysql.createConnection({ uri: url });
  ({ runTool } = await import("./_core/mcpTools"));
  ({ ownerData, newIdAbove } = await import("./_core/mcp"));
  globalThis.fetch = (async () => { throw new Error("network is disabled in this test"); }) as any;
  for (const [name, email, role] of [["Jordan Ellis", "jordan@mcp.test", "admin"], ["Robin Vale", "robin@mcp.test", "user"]]) await conn.query("INSERT INTO users (openId, name, email, loginMethod, role, workspaceId) VALUES (?,?,?,?,?,1)", [`email:${email}`, name, email, "email", role]);
  const { ensureWorkspaceBootstrap } = await import("./_core/workspace");
  await ensureWorkspaceBootstrap();
  const { getUserById } = await import("./db");
  const ids = await q("SELECT id FROM users ORDER BY id");
  owner = await getUserById(ids[0].id); other = await getUserById(ids[1].id);
  await conn.query("INSERT INTO user_app_data (userId, finance, prefs) VALUES (?,?,?)", [owner.id, JSON.stringify({ _rev: 4, accounts: [{ id: "a1", name: "Bank", bankId: "sf1", balance: 10 }], transactions: [{ id: "t1", payee: "Grocer", amount: -5, date: "2026-12-01", bankTxId: "bank-1" }, { id: "t2", payee: "Cafe", amount: -3, date: "2026-12-02" }], bills: [], categories: [{ id: "c1", name: "Food", kind: "expense", group: "Living" }], budgets: { c1: 50 }, settings: { keep: 1 } }), JSON.stringify({ theme: "dark" })]);
  await conn.query("INSERT INTO user_app_data (userId, projects) VALUES (?,?)", [other.id, JSON.stringify([{ id: 1, name: "ROBIN-PRIVATE" }])]);
});
afterAll(async () => {
  globalThis.fetch = realFetch;
  if (CI_URL) await conn?.query(`DROP DATABASE IF EXISTS \`${DB_NAME}\``).catch(() => {});
  await conn?.end().catch(() => {});
  await mem?.stop().catch(() => {});
});

describe("Claude's tools on the real store", () => {
  it("builds a project with a portfolio, a cluster, a task and subtasks with descriptions", async () => {
    await ok("create_item", { type: "project", fields: { name: "Website", due: "2027-01-31" } });
    await ok("create_item", { type: "portfolio", fields: { name: "2027", projects: ["Website"] } });
    await ok("create_item", { type: "cluster", fields: { name: "Ops", projects: ["Website"] } });
    await ok("create_item", { type: "goal", fields: { title: "Launch" } });
    await ok("create_item", { type: "idea", fields: { title: "Podcast" } });
    await ok("create_task", { title: "Wireframe", project: "Website", goal: "Launch", shared_with: ["Robin"], subtasks: [{ title: "Home", description: "The **first** page" }] });
    const [t] = await rows("tasks");
    expect(t).toMatchObject({ project: "Website", assignees: [other.id], subtasks: [{ title: "Home", descHtml: "<p>The <strong>first</strong> page</p>" }] });
    await ok("update_subtask", { task: t.id, subtask: 1, done: true });
    await ok("complete_task", { task: t.id });
    expect((await column("goals"))[0].pct).toBe(100);
    expect((await column("programs"))[0].projectIds).toEqual([(await column("projects"))[0].id]);
    expect(await rows("ideas")).toHaveLength(1);
  });

  it("saves all of a change or none of it", async () => {
    const { data } = await ownerData(owner);
    const a = { id: 501, title: "A" }, b = { id: 502, title: "B" };
    expect(await data.write("tasks", [{ item: a, baseRaw: null }, { item: b, baseRaw: null }])).toEqual({ conflicts: [] });
    const cur = (await data.read("tasks")).filter((s: any) => [501, 502].includes(s.item.id));
    await conn.query("UPDATE tasks SET raw = ? WHERE userId = ? AND taskId = '502'", [JSON.stringify({ ...b, title: "B on phone" }), owner.id]);
    expect(await data.write("tasks", cur.map((s: any) => ({ item: { ...s.item, title: s.item.title + "!" }, baseRaw: s.raw })))).toEqual({ conflicts: ["502"] });
    expect((await rows("tasks")).filter((t) => t.id > 500 && t.id < 600).map((t) => t.title).sort()).toEqual(["A", "B on phone"]);
    expect((await data.write("tasks", [{ item: { ...a, title: "again" }, baseRaw: null }])).conflicts).toEqual(["501"]); // a taken id is never overwritten
    const [p] = await data.read("projects");
    expect((await data.write("projects", [{ item: { ...p.item, name: "X" }, baseRaw: "{}" }, { item: { id: 9, name: "New" }, baseRaw: null }])).conflicts).toEqual([String(p.item.id)]);
    expect(await column("projects")).toHaveLength(1);
    await data.write("projects", [], [p]);
    expect((await data.write("projects", [{ item: p.item, baseRaw: p.raw }])).conflicts).toHaveLength(1); // deleted meanwhile: not brought back
    await data.write("projects", [{ item: p.item, baseRaw: null }]);
  });

  it("changes Money under its revision, hides nothing else, and a deleted bank charge stays deleted", async () => {
    await ok("create_item", { type: "bill", fields: { name: "Rent", amount: 900, due_day: 1, category: "Food" } });
    await ok("update_item", { type: "budget_category", id: "Food", fields: { budget: 75 } });
    const d = await ok("delete_item", { type: "transaction", id: "t1" });
    let f = await column("finance");
    expect(f).toMatchObject({ _rev: 7, budgets: { c1: 75 }, categories: [{ id: "c1", name: "Food", kind: "expense", group: "Living" }], settings: { keep: 1, deletedBankTxIds: ["bank-1"] } });
    expect(f.transactions.map((t: any) => t.id)).toEqual(["t2"]);
    await ok("restore_item", { id: /restore_item "([^"]+)"/.exec(d.text)![1] });
    f = await column("finance");
    expect(f.settings.deletedBankTxIds).toEqual([]);
    expect(f.transactions).toHaveLength(2);
    expect((await ok("pay_bill", { bill: "Rent" })).text).toMatch(/No transaction was added/); // bank-linked
  });

  it("uses the app's own procedures for bookmarks, time, custom fields, rules and project records", async () => {
    const b = await ok("create_item", { type: "bookmark", fields: { url: "https://example.test/a", title: "Example", tags: ["x"] } });
    await ok("update_item", { type: "bookmark", id: b.changed.id, fields: { is_read: true, notes: "Good" } });
    expect((await ok("get_item", { type: "bookmark", id: b.changed.id })).text).toMatch(/is_read: true/);
    const c = await ok("create_item", { type: "bookmark_collection", fields: { name: "Work", bookmarks: [Number(b.changed.id)] } });
    expect((await ok("get_item", { type: "bookmark_collection", id: c.changed.id })).text).toMatch(new RegExp(`bookmarks: #${b.changed.id}`));
    await ok("update_item", { type: "bookmark_collection", id: c.changed.id, fields: { description: "d" }, remove: { bookmarks: [Number(b.changed.id)] } });
    await ok("create_item", { type: "custom_field", fields: { project: "Website", name: "Stage", type: "select", options: ["Draft", "Live"] } });
    await ok("update_task", { task: "Wireframe", custom_fields: { stage: "live" } });
    expect((await ok("get_task", { task: "Wireframe" })).text).toMatch(/- Stage: Live/);
    await ok("track_time", { action: "start", task: "Wireframe" });
    expect((await ok("track_time", { action: "status" })).text).toMatch(/Wireframe/);
    await ok("track_time", { action: "stop", note: "done" });
    await ok("create_item", { type: "time_entry", fields: { task: "Wireframe", minutes: 25 } });
    expect((await ok("list_items", { type: "time_entry" })).text).toMatch(/minutes: 25/);
    await ok("create_item", { type: "automation", fields: { name: "Plan", trigger: "task_overdue_today", action: "set_my_day", action_config: { on: true } } });
    await ok("update_item", { type: "automation", id: "Plan", fields: { enabled: false } });
    expect((await ok("get_item", { type: "automation", id: "Plan" })).text).toMatch(/enabled: false/);
    const r = await ok("create_item", { type: "pm_record", fields: { kind: "risk", title: "Late", data: { impact: 3 } } });
    await ok("update_item", { type: "pm_record", id: r.changed.id, fields: { status: "open", data: { owner: "Sam" } } });
    expect((await ok("get_item", { type: "pm_record", id: r.changed.id })).text).toMatch(/"impact":3.*"owner":"Sam"/);
    await ok("delete_item", { type: "pm_record", id: r.changed.id });
    expect((await ok("list_items", { type: "pm_record" })).text).toMatch(/No project record/);
    await ok("restore_item", { id: `pm:${r.changed.id}` });
    expect((await ok("list_items", { type: "pm_record" })).text).toMatch(/Late/);
    await ok("create_item", { type: "pm_person", fields: { name: "Sam", job_title: "Lead" } });
    await ok("update_item", { type: "pm_person", id: "Sam", fields: { archived: true } });
  });

  it("files notes in folders without touching other settings, keeps history, and restores from the Notes trash", async () => {
    await ok("create_item", { type: "note_folder", fields: { name: "Travel" } });
    expect(await column("prefs")).toMatchObject({ theme: "dark", noteFolders: [{ id: 1, name: "Travel" }] });
    const n = await ok("create_note", { title: "Trip", body: "First", folder: "Travel" });
    await ok("update_note", { note: n.changed.id, body: "Second" });
    expect((await q("SELECT kind FROM note_versions WHERE userId = ?", [owner.id])).map((r) => r.kind)).toContain("edit");
    await ok("delete_item", { type: "note", id: n.changed.id });
    expect(await rows("notes")).toHaveLength(0);
    const id = /- (note:\d+) · note "Trip"/.exec((await ok("list_items", { type: "trash" })).text)![1];
    await ok("restore_item", { id });
    expect((await rows("notes"))[0]).toMatchObject({ title: "Trip", body: "Second", folderId: 1 });
  });

  it("never reaches another member's items, and calls only the procedures on its list", async () => {
    expect((await ok("list_items", { type: "project" })).text).not.toMatch(/ROBIN-PRIVATE/);
    expect(await column("projects", other.id)).toEqual([{ id: 1, name: "ROBIN-PRIVATE" }]);
    const { data } = await ownerData(owner);
    for (const p of ["bookmarks.delete", "team.list", "appData.save", "aiSettings.get", "noteVersions.purge", "pm.purge"]) await expect(data.call(p, {})).rejects.toThrow(/isn't open to Claude/);
  });
});
