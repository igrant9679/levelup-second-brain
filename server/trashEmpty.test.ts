/**
 * Build -361: "Empty the trash" (Settings → AI Coach) told the owner it was emptied, but nothing was deleted.
 * An empty list is never pushed over three or more synced items (a cache that failed to load looks the same),
 * and that guard could not tell a person clearing the list on purpose. Runs the SHIPPED client code (the
 * sync part of app-part2.js, and the buttons themselves) against the real applyBlobChanges.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import vm from "vm";

type Row = Record<string, any>;
let row: Row = {};
const fakeDb: any = {
  select: (cols: any) => { const q: any = { from: () => q, where: () => q, limit: () => q, then: (a: any, b: any) => Promise.resolve([Object.fromEntries(Object.entries<any>(cols).map(([k, c]) => [k, row[c.name]]))]).then(a, b) }; return q; },
  insert: () => ({ values: () => ({ onDuplicateKeyUpdate: async () => {} }) }),
  update: () => ({ set: (s: any) => ({ where: async () => { Object.assign(row, s); } }) }),
  transaction: async (fn: any) => fn(fakeDb),
};
vi.mock("./db", () => ({ getDb: vi.fn(async () => fakeDb), adminListAllUsers: vi.fn(async () => []) }));
import { applyBlobChanges } from "./routers/appData";

const js = (f: string) => fs.readFileSync(path.join(__dirname, "../client/public/js", f), f === "app-1-core.js" ? "latin1" : "utf8").replace(/\r\n/g, "\n");
const PART2 = js("app-part2.js"), COACH = js("app-coach.js");
const START = PART2.indexOf("// ── Per-item sync for tasks / notes / ideas (Phase 1");
const CLIENT = PART2.slice(START, PART2.indexOf("async function _pushKeyToServer(k){", START));
const fn = (src: string, name: string) => { const i = src.indexOf(`function ${name}(`); if (i < 0) throw new Error("no " + name); return src.slice(i, src.indexOf("\n}", i) + 2); };
const stored = (k: string) => JSON.parse(row[k] || "[]");
const items = (n: number, p = "t") => Array.from({ length: n }, (_x, i) => ({ id: p + i, ent: "task", label: "Item " + i, at: "2026-12-01", item: { id: i } }));

/** One browser: its saved data (`ls`) outlives a reload. */
function device(ls = new Map<string, string>()) {
  const st = { online: true, yes: true, asked: 0, toasts: [] as any[] };
  const ctx: any = {
    D: { prefs: {} }, console, window: {}, setTimeout: () => 0, clearTimeout: () => {}, confirm: () => { st.asked++; return st.yes; },
    localStorage: { getItem: (k: string) => ls.get(k) ?? null, setItem: (k: string, v: string) => { ls.set(k, String(v)); }, removeItem: (k: string) => ls.delete(k) },
    document: { addEventListener() {}, activeElement: null, visibilityState: "visible", getElementById: () => null },
    _dirtyKeys: new Set(), _syncTimers: {}, _safeOrigSave() {}, save() {}, invalidateSearchIndex() {}, _pushKeyToServer() {}, _coachRenderSettings() {}, _renderAIChatHistory() {},
    renderContacts() {}, _contactSelected: new Set(), toast: (t: any) => st.toasts.push(t),
    _trpc: async (_p: string, i: any) => { if (!st.online) throw new Error("offline"); return { ok: true, ...(await applyBlobChanges(fakeDb, 7, i.kind, i)) }; },
  };
  vm.createContext(ctx);
  vm.runInContext([CLIENT, fn(COACH, "_coachTrash"), fn(COACH, "_coachTrashSave"), fn(COACH, "coachTrashEmpty"), fn(PART2, "_aiChatHistory"), fn(PART2, "_aiChatClear"), fn(PART2, "clearAIChat"), fn(PART2, "deleteSelectedContacts"),
    "this.__api={merge:_luMerge3,push:_luPushItems,baseSet:_luBaseSet};"].join("\n;"), ctx);
  const api = ctx.__api;
  return {
    ctx, st, ls,
    push: (k = "coachTrash") => api.push(k),
    async load(k = "coachTrash") { const m = api.merge(k, stored(k), ctx.D[k] || [], null); ctx.D[k] = m.items; api.baseSet(k, m.base); if (m.push) await api.push(k); return ctx.D[k].length; },
  };
}
beforeEach(() => { row = { userId: 7 }; });

describe("emptying a list on purpose", () => {
  it("Empty the trash really empties it, and it stays empty after a reload and on another device", async () => {
    row.coachTrash = JSON.stringify(items(100));
    const other = device(); await other.load();
    const a = device(); expect(await a.load()).toBe(100);
    a.ctx.coachTrashEmpty(); await a.push();
    expect(stored("coachTrash")).toEqual([]);
    expect(await a.load()).toBe(0);
    expect(await device(a.ls).load()).toBe(0);
    expect(await other.load()).toBe(0);
    expect(stored("coachTrash")).toEqual([]);
  });

  it("saying no to the question deletes nothing", async () => {
    row.coachTrash = JSON.stringify(items(5));
    const a = device(); await a.load(); a.st.yes = false;
    a.ctx.coachTrashEmpty(); await a.push();
    expect(a.st.asked).toBe(1); expect(stored("coachTrash")).toHaveLength(5);
  });

  it("emptied without a connection: it goes through after the next load", async () => {
    row.coachTrash = JSON.stringify(items(10));
    const a = device(); await a.load(); a.st.online = false;
    a.ctx.coachTrashEmpty(); await expect(a.push()).rejects.toThrow("offline");
    const later = device(a.ls);
    expect(await later.load()).toBe(0);
    expect(stored("coachTrash")).toEqual([]);
  });

  it("an item that went to the trash elsewhere meanwhile is kept", async () => {
    row.coachTrash = JSON.stringify(items(5));
    const a = device(); await a.load();
    a.ctx.coachTrashEmpty();
    row.coachTrash = JSON.stringify([...items(1, "new"), ...stored("coachTrash")]);
    await a.push();
    expect(stored("coachTrash").map((x: any) => x.id)).toEqual(["new0"]);
    await a.load(); expect(a.ctx.D.coachTrash.map((x: any) => x.id)).toEqual(["new0"]);
  });

  it("a local copy that is empty for no reason still never wipes the server", async () => {
    row.coachTrash = JSON.stringify(items(10));
    const a = device(); await a.load();
    a.ctx.D.coachTrash = []; await a.push();
    expect(stored("coachTrash")).toHaveLength(10);
    // …also after an earlier, real emptying: that permission covers only what was on the list then.
    a.ctx.D.coachTrash = stored("coachTrash"); a.ctx.coachTrashEmpty(); await a.push(); expect(stored("coachTrash")).toEqual([]);
    row.coachTrash = JSON.stringify(items(10)); await a.load(); expect(a.ctx.D.coachTrash).toHaveLength(10);
    a.ctx.D.coachTrash = []; await a.push();
    expect(stored("coachTrash")).toHaveLength(10);
  });

  it("clearing the assistant conversation and deleting every contact stick too", async () => {
    row.aiChat = JSON.stringify(items(8, "m")); row.contacts = JSON.stringify(items(4, "c"));
    const a = device(); await a.load("aiChat"); await a.load("contacts");
    a.ctx.clearAIChat(); await a.push("aiChat");
    items(4, "c").forEach((c) => a.ctx._contactSelected.add(c.id));
    a.ctx.deleteSelectedContacts(); await a.push("contacts");
    expect(stored("aiChat")).toEqual([]); expect(stored("contacts")).toEqual([]);
  });

  it("undoing a delete of everything keeps the items", async () => {
    row.contacts = JSON.stringify(items(4, "c"));
    const a = device(); await a.load("contacts"); const was = a.ctx.D.contacts.slice();
    was.forEach((c: any) => a.ctx._contactSelected.add(c.id)); a.ctx.deleteSelectedContacts();
    a.ctx.D.contacts = was; await a.push("contacts");           // Undo before it was sent
    expect(stored("contacts")).toHaveLength(4);
    a.ctx.D.contacts = []; await a.push("contacts");            // a broken copy later
    expect(stored("contacts")).toHaveLength(4);
  });

  it("every bulk delete says it was on purpose", () => {
    const said = (src: string, f: string, k: string) => expect(fn(src, f)).toContain(`_luGoneOnPurpose('${k}'`);
    said(COACH, "coachTrashEmpty", "coachTrash"); said(PART2, "_aiChatClear", "aiChat"); said(PART2, "deleteSelectedContacts", "contacts");
    said(PART2, "_cleanupEmptyAutoProjects", "projects"); said(js("app-3-notes.js"), "bulkNotesDelete", "notes"); said(js("app-1-core.js"), "bulkAction", "tasks");
  });
});
