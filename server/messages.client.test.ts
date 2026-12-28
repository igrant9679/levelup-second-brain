/**
 * Build -354: what the Messages screens do with what the server sends.
 * Runs the SHIPPED functions out of the bundle (like meetingAlerts.client.test.ts).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";
import vm from "vm";
import * as acorn from "acorn";

process.env.TZ = "America/New_York";
const JS = resolve(__dirname, "../client/public/js");
function pick(file: string, names: string[]) {
  const src = readFileSync(resolve(JS, file), "latin1");
  const ast: any = acorn.parse(src, { ecmaVersion: "latest", sourceType: "script" });
  const out = new Map<string, string>();
  for (const n of ast.body) {
    if (n.type === "FunctionDeclaration") out.set(n.id.name, src.slice(n.start, n.end));
    if (n.type === "VariableDeclaration") for (const d of n.declarations) out.set(d.id.name, src.slice(n.start, n.end));
  }
  return Buffer.from(names.map((n) => { const s = out.get(n); if (!s) throw new Error(`${n} not found in ${file}`); return s; }).join("\n"), "latin1").toString("utf8");
}
const store = new Map<string, string>();
let toasts: any[] = [], quiet = false;
const C: any = {
  console, D: {}, curScreen: "home", _workspaceMembers: [{ id: 11, name: "Avery Alpha" }, { id: 12, name: "Ari Alpha" }, { id: 13, name: "Quinn Quill" }],
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
  toast: (o: any) => toasts.push(o), isInQuietHours: () => quiet, _shareAgo: () => "Just now", _loadSharedTasks: () => {}, toggleNotifPanel: () => {}, msGo: () => {}, _msShowing: () => false,
};
vm.createContext(C);
vm.runInContext(pick("app-1-core.js", ["esc", "_ymd", "_pd", "_act"]) + "\n" + pick("app-messages.js", [
  "MSG", "MS_HEALTH", "MS_EVERY", "_msMe", "_msName", "_msFirst", "_msIni", "_msFace", "_msClock", "_msDayName", "_msDate", "_msHealthLabel", "_msHealthChip", "_msClip", "_msText", "_msSentence", "_msTitle", "_msThreadOf", "_msOthers",
  "_msAlertsOn", "_msFresh", "_msNews", "_msNewsTitle", "_msNewsText", "_msNoticeItems", "_msModes", "_msLogHtml", "_msHandedOut", "_msTake",
]), C);
const th = (id: number, o: any = {}) => ({ id, kind: "direct", title: "", people: [11, 12], unread: 1, muted: false, open: 0, last: { id: id * 10, userId: 12, kind: "comment", text: "Hi", data: {}, at: Date.now() }, lastAt: Date.now(), health: null, task: null, ...o });
const news = (list: any[]) => { C.MSG.list = list; C.MSG.loaded = true; C._msNews(); };
beforeEach(() => { store.clear(); toasts = []; quiet = false; C.D = { creds: { userId: 11, userName: "Avery Alpha" }, prefs: {}, tasks: [] }; C.MSG.list = []; C.MSG.names = {}; });

describe("news about messages (-354)", () => {
  it("the first look on a browser makes no noise; after that each message is told once", () => {
    news([th(1)]);
    expect(toasts).toEqual([]);
    expect(C._msNoticeItems()).toHaveLength(1); // the bell has it all the same
    const t2 = th(2, { kind: "task", title: "Grant report", taskOwnerId: 11, taskId: "5", last: { id: 30, userId: 12, kind: "status", text: "Late numbers", data: { health: "at_risk", date: "2027-01-08" }, at: Date.now() } });
    news([t2, th(1)]); news([t2, th(1)]);
    expect(toasts).toHaveLength(1);
    expect(toasts[0].title).toBe("💬 Ari Alpha on “Grant report”");
    expect(toasts[0].msg).toBe("Says it is at risk, expected Fri, Jan 8: Late numbers");
    news([th(5), th(6)]);
    expect(toasts[1].title).toBe("💬 News in 2 conversations");
  });
  it("nothing for what I wrote, muted, read, in quiet hours or switched off", () => {
    news([]);
    news([th(1, { last: { ...th(1).last, userId: 11 } }), th(2, { muted: true }), th(3, { unread: 0 })]);
    expect(toasts).toEqual([]);
    quiet = true; news([th(5)]); quiet = false;
    C.D.prefs = { notifications: { messageAlerts: false } }; news([th(6)]);
    expect(toasts).toEqual([]);
    expect(C._msNoticeItems()).toEqual([]);
  });
});

describe("what people wrote", () => {
  it("is shown as text, with links", () => {
    expect(C._msText(`<img src=x onerror="a()">\nsee https://a.test/x?a=1&b=2, ok`)).toBe('&lt;img src=x onerror=&quot;a()&quot;&gt;<br>see <a href="https://a.test/x?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">https://a.test/x?a=1&amp;b=2</a>, ok');
    expect(C._msText(`https://a.test/"onmouseover=alert(1)`)).toContain('<a href="https://a.test/" ');
    expect(C._msText("javascript:alert(1)")).toBe("javascript:alert(1)");
  });
  it("names and titles from the server are escaped too", () => {
    const evil = `<i onclick=x>`;
    const html = C._msLogHtml({ key: "pg", view: { thread: { id: 1 }, task: null, people: [11, 12], more: false, open: [], names: { 12: evil }, read: { 12: 99 }, messages: [
      { id: 1, userId: 12, kind: "question", body: evil, data: { open: true }, createdAt: Date.now() }, { id: 2, userId: 12, kind: "event", body: "", data: { status: evil, from: evil }, createdAt: Date.now() }, { id: 3, userId: 11, kind: "comment", body: "x", data: { replyTo: 1 }, createdAt: Date.now() } ] } });
    expect(html).not.toContain("<i onclick");
  });
});

describe("what can be sent, and what needs me", () => {
  const view = (task: any, people = [11, 12]) => ({ view: { task, people } });
  it("a teammate starts with an update, the owner with a comment, people just write", () => {
    const k = (b: any) => C._msModes(b).map((m: any) => m[0]);
    expect(k(view({ mine: false, canAsk: false, assignees: [11] }))).toEqual(["status", "question", "comment"]);
    expect(k(view({ mine: true, canAsk: true, assignees: [12] }))).toEqual(["comment", "ask", "question", "status"]);
    expect(k(view({ mine: false, canAsk: true, assignees: [12] }))).toEqual(["comment", "question", "ask", "status"]);
    expect(k(view(null))).toEqual(["comment"]);
  });
  it("handed-out tasks: blocked, then new, at risk, overdue, no update, fine; mine alone and done ones aren't there", () => {
    const t = (id: number, o: any = {}) => ({ id, title: "T" + id, status: "In Progress", due: "2099-01-01", assignees: [12], ...o });
    C.D.tasks = [t(1), t(2), t(3, { due: "2020-01-01" }), t(4), t(5), t(6), t(7, { assignees: [11] }), t(8, { status: "Done" }), t(9, { assignees: undefined, primaryAssigneeId: 13 })];
    const s = (id: string, h: string | null, unread = 0) => ({ id: Number(id), kind: "task", taskOwnerId: 11, taskId: id, unread, health: h && { health: h, at: 1 } });
    C.MSG.list = [s("1", "on_track"), s("2", "blocked"), s("4", "at_risk"), s("5", "on_track", 2)];
    expect(C._msHandedOut().map((r: any) => r.t.id)).toEqual([2, 5, 4, 3, 6, 9, 1]);
  });
  it("messages loaded with Show earlier stay when news arrives", () => {
    const m = (id: number) => ({ id, userId: 12, kind: "comment", body: "", data: {}, createdAt: 1 });
    const b: any = { mode: "comment", view: { thread: { id: 1 }, task: null, people: [], names: { 9: "Old" }, more: false, messages: [m(1), m(2), m(3)] } };
    C._msTake(b, { thread: { id: 1 }, task: null, people: [], names: {}, more: true, messages: [m(3), m(4)] });
    expect(b.view.messages.map((x: any) => x.id)).toEqual([1, 2, 3, 4]);
    expect(b.view.more).toBe(false);
    expect(b.view.names[9]).toBe("Old");
  });
});
