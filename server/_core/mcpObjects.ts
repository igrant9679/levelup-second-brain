/**
 * Reading and changing every LevelUp object for Claude (build -327). mcpFields.ts lists the objects and their
 * fields; this file checks values, keeps the app's own bookkeeping, and writes.
 *
 *   - values are checked by kind and an unknown field is refused with the list of real ones, never dropped;
 *   - Claude sends Markdown, never HTML (mdToHtml escapes everything), and text holding pictures or tables is
 *     added to, never replaced;
 *   - the bookkeeping follows the client: task status and repeating copies, goal progress, both sides of a
 *     link, an idea's stage dates, a deal's outcome, a habit's streak, an event's grid fields;
 *   - every write carries the hash of what it was changed from, so an edit made on a device is never lost;
 *   - a delete goes to the app's trash (D.coachTrash, Settings → AI Coach; notes to the Notes trash) with
 *     what is needed to put it back. What has no trash can't be deleted from here. Nothing is permanent.
 */
import {
  addDays, arr, clip, dayOf, findItem, goalPct, holdsMedia, htmlToMd, localDay, mdToHtml, parseDay, parseRule, parseTime, recurringCopy, taskLine, withStatus,
  TASK_STATUSES, statusOf, type DataKind, type Stored, type ToolEnv, type ToolResult,
} from "./mcpBase";
import { TYPES, fieldOf, norm, publicName, typeOf, type Field, type TypeDef } from "./mcpFields";
import { safeColor, sanitizeSheetColumns, sanitizeSheetRows, sanitizeSlides } from "./deckSheetSanitize";
import { billDue, billOccurrences, billPaidThrough, billSetPaid, billWindow } from "./billSchedule";

const err = (text: string): ToolResult => ({ text, isError: true });
const CONFLICT = "It was just changed on one of your devices, so nothing was saved. Read it again and retry.";
export const TRASH_MAX = 100;
const TRASH_ITEM_MAX = 100_000;
const OUT_MAX = 60_000;

/** One call's view of the account: each list is read once and read again after a write. */
export class Ctx {
  private cache = new Map<DataKind, Promise<Stored[]>>();
  /** work that must wait until the item itself is saved (comments' custom fields) */
  after: Array<(id: string) => Promise<string | void>> = [];
  constructor(public env: ToolEnv) {}
  load(kind: DataKind): Promise<Stored[]> {
    let p = this.cache.get(kind);
    if (!p) { p = this.env.data.read(kind); this.cache.set(kind, p); }
    return p;
  }
  async items(kind: DataKind): Promise<any[]> { return (await this.load(kind)).map((s) => s.item); }
  async write(kind: DataKind, items: Array<{ item: any; baseRaw: string | null }>, deletes: Stored[] = []): Promise<boolean> {
    if (!items.length && !deletes.length) return true;
    const r = await this.env.data.write(kind, items, deletes);
    this.cache.delete(kind);
    return !r.conflicts.length;
  }
}
const typeNamed = (t: string) => TYPES.find((x) => x.type === t)!;
const listOf = async (t: string, ctx: Ctx): Promise<any[]> => { const d = typeNamed(t); return d.kind ? ctx.items(d.kind) : TABLES[t].list(ctx, {}); };
const stored = (item: any): Stored => ({ item, raw: JSON.stringify(item) });

// ─── checking values ───────────────────────────────────────────────────────
type Ok = { v: any };
type Bad = { error: string };
const SAFE_WORDS = /^[^<>"'`&\\]*$/;
const ICON_OK = /^[^\x00-\x7f][^<>"'`&\\]{0,15}$/;
const safeUrl = (v: string) => { try { const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`); return ["http:", "https:"].includes(u.protocol) ? u.toString().replace(/["'<>`\\]/g, (c) => encodeURIComponent(c)) : null; } catch { return null; } };

async function one(to: string, ref: unknown, ctx: Ctx): Promise<{ item: any } | Bad> {
  const d = typeNamed(to);
  const f = findItem((await listOf(to, ctx)).filter((x) => x && x.id != null), ref, d.title, d.label);
  return f as any;
}

export async function parseValue(key: string, f: Field, v: any, cur: any, ctx: Ctx): Promise<Ok | Bad> {
  const name = publicName(key, f), bad = (d: string): Bad => ({ error: `${name} ${d}` });
  const empty = v === null || v === undefined || v === "" || (typeof v === "string" && !v.trim());
  switch (f.k) {
    case "ro": return bad("is kept by the app and can't be set.");
    case "text": case "md": {
      if (v !== null && typeof v === "object") return bad("is text.");
      const s = String(v ?? "").replace(/\u0000/g, ""), max = f.max || 300;
      if (s.length > max) return bad(`is too long: ${s.length} characters, at most ${max}.`);
      return { v: f.k === "text" && max <= 500 ? s.replace(/\s+/g, " ").trim() : s };
    }
    case "pick": {
      if (empty) return { v: "" };
      if (key === "status" && f.of === TASK_STATUSES) { const s = statusOf(v); return s ? { v: s } : bad(`is one of: ${TASK_STATUSES.join(", ")}.`); }
      const hit = (f.of || []).find((x) => norm(x) === norm(v));
      if (hit) return { v: hit };
      const s = clip(v, f.max || 60);
      if (f.loose && SAFE_WORDS.test(s)) return { v: s };
      return bad(f.loose ? "can't hold < > & quotes or backslashes." : `is one of: ${(f.of || []).join(", ")}.`);
    }
    case "day": { if (empty) return { v: "" }; const d = parseDay(v, ctx.env.today); return d === null ? bad(`"${clip(v, 40)}" isn't a day I can read. Use YYYY-MM-DD or words like "friday".`) : { v: d }; }
    case "time": { if (empty) return { v: "" }; const t = parseTime(v); return t === null ? bad("is a time: HH:MM or 3pm.") : { v: t }; }
    case "when": {
      if (empty) return { v: "" };
      const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(String(v).trim());
      return m && parseDay(m[1], ctx.env.today) && parseTime(m[2]) ? { v: `${m[1]}T${m[2]}` } : bad("is a day and time: YYYY-MM-DDTHH:MM.");
    }
    case "int": case "num": {
      if (empty) return { v: null };
      const n = typeof v === "number" ? v : Number(String(v).replace(/[$,%\s]/g, ""));
      if (!Number.isFinite(n) || (f.k === "int" && !Number.isInteger(n))) return bad(f.k === "int" ? "is a whole number." : "is a number.");
      if ((f.min != null && n < f.min) || (f.max != null && n > f.max) || Math.abs(n) > 1e12) return bad(`is ${f.min != null ? `from ${f.min}` : "a number"}${f.max != null ? ` up to ${f.max}` : ""}.`);
      return { v: n };
    }
    case "bool": { if (typeof v === "boolean") return { v }; const s = norm(v); return ["true", "yes", "1", "on"].includes(s) ? { v: true } : ["false", "no", "0", "off", ""].includes(s) ? { v: false } : bad("is true or false."); }
    case "tags": return { v: Array.from(new Set(arr(v).map((x) => clip(String(x).replace(/^#/, "").replace(/[<>"`\\]/g, ""), 60)).filter(Boolean))).slice(0, 60) };
    case "color": { if (empty) return { v: "" }; const c = safeColor(v); return c ? { v: c } : bad("is a colour such as #3b82f6."); }
    case "icon": return empty ? { v: "" } : ICON_OK.test(String(v).trim()) ? { v: String(v).trim() } : bad("is one emoji.");
    case "url": { if (empty) return { v: "" }; const u = safeUrl(String(v).trim()); return u ? { v: u } : bad("is a web address (http or https)."); }
    case "ref": { if (empty) return { v: null }; const r = await one(f.to!, v, ctx); return "error" in r ? bad(`: ${r.error}`) : { v: r.item.id }; }
    case "refs": {
      const ids: any[] = [];
      for (const x of arr(v)) {
        if (f.to === "bookmark") { const n = Number(String(x).replace(/^#/, "")); if (!Number.isInteger(n) || n < 1) return bad("takes bookmark ids."); if (!ids.includes(n)) ids.push(n); continue; }
        const r = await one(f.to!, x, ctx);
        if ("error" in r) return bad(`: ${r.error}`);
        if (!ids.some((i) => String(i) === String(r.item.id))) ids.push(r.item.id);
      }
      return { v: ids };
    }
    case "people": {
      const members = await ctx.env.data.members(), out: Array<{ id: number; name: string }> = [];
      for (const x of arr(v)) {
        const r = findItem(members, x, "name", "member");
        if ("error" in r) return bad(`: ${r.error} Members: ${members.map((m) => m.name).join(", ") || "none"}.`);
        if (!out.some((m) => m.id === r.item.id)) out.push(r.item);
      }
      return { v: out };
    }
    case "json": {
      let j = v;
      if (typeof j === "string" && /^\s*[[{]/.test(j)) { try { j = JSON.parse(j); } catch { return bad("isn't valid JSON."); } }
      const r = await SHAPES[f.shape!](j === "" ? null : j, cur, ctx);
      return "error" in r ? bad(r.error) : r;
    }
    default: return bad("can't be set.");
  }
}

// ─── the structured fields ─────────────────────────────────────────────────
const S = (v: unknown, n: number) => String(v ?? "").replace(/\u0000/g, "").slice(0, n);
/** Plain data only: no prototype keys, bounded depth and size. */
function plain(v: any, depth = 0): any {
  if (depth > 8) return null;
  if (Array.isArray(v)) return v.slice(0, 2000).map((x) => plain(x, depth + 1));
  if (v && typeof v === "object") { const o: any = {}; for (const k of Object.keys(v).slice(0, 300)) if (!["__proto__", "constructor", "prototype"].includes(k)) o[k.slice(0, 120)] = plain(v[k], depth + 1); return o; }
  return typeof v === "string" ? S(v, 20000) : typeof v === "number" ? (Number.isFinite(v) ? v : null) : typeof v === "boolean" ? v : null;
}
const isObj = (v: any) => !!v && typeof v === "object" && !Array.isArray(v);
const DAYS3 = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const weekday = (x: unknown): number => { const i = DAYS3.findIndex((d) => String(x).trim().slice(0, 3).toLowerCase() === d.toLowerCase()); return i >= 0 ? i : /^[0-6]$/.test(String(x).trim()) ? Number(x) : -1; };
function rule(v: any, ctx: Ctx, freqs: string[]): Ok | Bad {
  if (!isObj(v)) return { error: "is an object such as {interval: 2, by_day: [1, 3]}." };
  const o: any = {}, g = (...ks: string[]) => { const k = Object.keys(v).find((x) => ks.includes(norm(x))); return k ? v[k] : undefined; };
  const fr = g("freq", "frequency");
  if (fr != null) { const hit = freqs.find((x) => norm(x) === norm(fr)); if (!hit) return { error: `: freq is one of ${freqs.join(", ")}.` }; o.freq = hit; }
  const iv = g("interval", "every");
  if (iv != null) { if (!(Number.isInteger(Number(iv)) && Number(iv) >= 1 && Number(iv) <= 99)) return { error: ": interval is 1 to 99." }; o.interval = Number(iv); }
  const bd = g("byday", "days", "weekdays");
  if (bd != null) { const ds = arr(bd).map(weekday); if (ds.some((d) => d < 0)) return { error: ": by_day holds weekdays, 0 (Sunday) to 6, or names." }; o.byDay = Array.from(new Set(ds)).sort((a, b) => a - b); }
  const un = g("until", "enddate");
  if (un != null && un !== "") { const d = parseDay(un, ctx.env.today); if (!d) return { error: ": until is a day." }; o.until = d; }
  const ct = g("count", "times");
  if (ct != null && ct !== "") { if (!(Number.isInteger(Number(ct)) && Number(ct) >= 1 && Number(ct) <= 999)) return { error: ": count is 1 to 999." }; o.count = Number(ct); }
  const known = ["freq", "frequency", "interval", "every", "byday", "days", "weekdays", "until", "enddate", "count", "times"], odd = Object.keys(v).find((k) => !known.includes(norm(k)));
  return odd ? { error: `has no part called "${clip(odd, 30)}".` } : { v: o };
}
const texts = (keys: string[]) => async (v: any, cur: any): Promise<Ok | Bad> => {
  if (v == null) return { v: {} };
  if (!isObj(v)) return { error: `is an object with ${keys.join(", ")}.` };
  const o: any = {};
  for (const k of Object.keys(v)) { const hit = keys.find((x) => norm(x) === norm(k)); if (!hit) return { error: `has no part called "${clip(k, 30)}"; it has ${keys.join(", ")}.` }; o[hit] = S(v[k], 20000); }
  return { v: { ...(isObj(cur) ? cur : {}), ...o } };
};
/** Number ids for a list, keeping the good ones. */
function withIds(list: any[]): any[] {
  const seen = new Set<number>();
  let next = list.reduce((m, x) => Math.max(m, Number.isFinite(Number(x?.id)) ? Number(x.id) : 0), 0);
  return list.map((x) => { let id = x.id != null && Number.isFinite(Number(x.id)) ? x.id : undefined; if (id === undefined || seen.has(Number(id))) id = ++next; seen.add(Number(id)); return { ...x, id }; });
}
export const subtasksOf = (t: any): any[] => withIds((Array.isArray(t?.subtasks) ? t.subtasks : []).filter((s: any) => s && typeof s === "object"));
export function subtaskFrom(s: any): Ok | Bad {
  const o = typeof s === "string" ? { title: s } : s;
  if (!isObj(o)) return { error: "holds text or {title, description, done}." };
  const title = clip(o.title, 300);
  if (!title) return { error: ": a subtask needs a title." };
  const desc = S(o.description ?? o.desc, 20000);
  return { v: { title, done: !!o.done, ...(desc.trim() ? { descHtml: mdToHtml(desc) } : {}) } };
}
const cellsByName = (columns: any[], src: any): { cells: any } | Bad => {
  const cells: any = {};
  for (const k of Object.keys(src)) {
    const c = columns.find((x) => String(x.id) === k) || columns.find((x) => norm(x.name) === norm(k));
    if (!c) return { error: `: no column "${clip(k, 40)}". Columns: ${columns.map((x) => x.name).join(", ")}.` };
    cells[c.id] = isObj(src[k]) || Array.isArray(src[k]) ? S(JSON.stringify(src[k]), 2000) : src[k];
  }
  return { cells };
};
export function sheetRows(columns: any[], v: any): { rows: any[] } | Bad {
  if (!Array.isArray(v)) return { error: "is a list of rows." };
  const rows: any[] = [];
  for (const r of v.slice(0, 5000)) {
    if (Array.isArray(r)) { const cells: any = {}; columns.forEach((c, i) => { if (r[i] !== undefined && r[i] !== null && r[i] !== "") cells[c.id] = r[i]; }); rows.push({ cells, color: "" }); continue; }
    if (!isObj(r)) return { error: ": each row is a list of values or {id, cells}." };
    const c = cellsByName(columns, isObj(r.cells) ? r.cells : Object.fromEntries(Object.entries(r).filter(([k]) => k !== "id" && k !== "color")));
    if ("error" in c) return c;
    rows.push({ ...(r.id != null ? { id: r.id } : {}), color: r.color || "", cells: c.cells });
  }
  return { rows };
}
const slideText = (x: number, y: number, w: number, h: number, text: string, fontSize: number, bold = false) => ({ type: "text", x, y, w, h, text, fontSize, bold, italic: false, align: "left", color: "#0f172a" });
function slidesFrom(v: any): Ok | Bad {
  if (!Array.isArray(v)) return { error: "is a list of slides." };
  const out = v.map((s: any) => {
    if (typeof s === "string") s = { title: s };
    if (!isObj(s) || Array.isArray(s.elements)) return s;
    const el: any[] = [];
    if (s.title) el.push(slideText(7, 7, 86, 12, S(s.title, 300), 30, true));
    const items = arr(s.bullets).map((x) => S(x, 1000));
    if (items.length) el.push({ type: "bullets", x: 8, y: 24, w: 84, h: 62, title: "", items, color: "#3b82f6" });
    if (s.text) el.push(slideText(8, items.length ? 80 : 24, 84, items.length ? 14 : 62, S(s.text, 4000), 18));
    return { bg: "", ...(s.id != null ? { id: s.id } : {}), elements: el };
  });
  return { v: sanitizeSlides(out) };
}
const PALETTE = ["#3b82f6", "#a855f7", "#10b981", "#f59e0b", "#ef4444", "#06b6d4", "#ec4899", "#84cc16"];
const mapNode = (id: number, text: string, x: number, y: number, color: string, isRoot = false) => ({ id, text: clip(text, 300), x: Math.round(x), y: Math.round(y), color, shape: "rect", icon: "", subItems: [], description: "", collapsed: false, isRoot });
export function mapFrom(title: string, branches: any[]): { nodes: any[]; edges: any[] } {
  const nodes: any[] = [mapNode(1, title, 480, 320, PALETTE[0], true)], edges: any[] = [];
  let id = 1;
  const list = branches.map((b) => (typeof b === "string" ? { text: b } : b || {})).filter((b) => b.text).slice(0, 60);
  list.forEach((b, i) => {
    const ang = (Math.PI * 2 * i) / list.length - Math.PI / 2, color = PALETTE[i % PALETTE.length], mine = ++id;
    nodes.push(mapNode(mine, b.text, 480 + Math.cos(ang) * 230, 320 + Math.sin(ang) * 170, color)); edges.push({ from: 1, to: mine });
    const kids = arr(b.children).map((c) => (typeof c === "string" ? c : c?.text)).filter(Boolean).slice(0, 40);
    kids.forEach((k, j) => { const sp = Math.PI / 3, a2 = ang + (kids.length > 1 ? -sp / 2 + (sp * j) / (kids.length - 1) : 0), kid = ++id; nodes.push(mapNode(kid, k, 480 + Math.cos(a2) * 420, 320 + Math.sin(a2) * 300, color)); edges.push({ from: mine, to: kid }); });
  });
  return { nodes, edges };
}

const SHAPES: Record<string, (v: any, cur: any, ctx: Ctx) => Promise<Ok | Bad>> = {
  async plain(v) { return v == null ? { v: {} } : isObj(v) ? { v: plain(v) } : { error: "is an object of names and values." }; },
  async scope(v, cur) { if (!isObj(v)) return { error: "is {personal: true|false, business: true|false}." }; return { v: { personal: !!(v.personal ?? cur?.personal), business: !!(v.business ?? cur?.business) } }; },
  async repeat(v, _cur, ctx) { if (v == null) return { v: null }; return rule(v, ctx, ["daily", "weekly", "monthly", "yearly"]); },
  async rrule(v, _cur, ctx) {
    if (v == null) return { v: null };
    const r = rule(v, ctx, ["daily", "weekdays", "weekly", "monthly", "yearly"]);
    if ("error" in r) return r;
    if (!r.v.freq) return { error: "needs freq." };
    if (r.v.freq === "weekdays") return { v: { ...r.v, freq: "weekly", interval: 1, byDay: [1, 2, 3, 4, 5] } };
    return { v: { interval: 1, ...r.v } };
  },
  async weekdays(v) { const ds = arr(v).map(weekday); return ds.some((d) => d < 0) ? { error: "holds weekday names: Mon, Tue…" } : { v: Array.from(new Set(ds)).sort((a, b) => a - b).map((d) => DAYS3[d]) }; },
  async subtasks(v) { const out: any[] = []; for (const s of arr(v).slice(0, 100)) { const r = subtaskFrom(s); if ("error" in r) return r; out.push(r.v); } return { v: withIds(out) }; },
  async milestones(v, cur, ctx) {
    const old = Array.isArray(cur) ? cur : [], out: any[] = [];
    for (const m of arr(v).slice(0, 200)) {
      const o = typeof m === "string" ? { label: m } : m;
      const label = clip(o?.label ?? o?.title ?? o?.name, 300);
      if (!label) return { error: ": a milestone needs a label." };
      const due = o.due ? parseDay(o.due, ctx.env.today) : "";
      if (due === null) return { error: `: couldn't read the day "${clip(o.due, 40)}".` };
      const was = old.find((x: any) => (o.id != null ? String(x?.id) === String(o.id) : x?.label === label));
      out.push({ ...(was || {}), ...(o.id != null ? { id: o.id } : {}), label, due: o.due === undefined && was ? was.due || "" : due, done: o.done === undefined && was ? !!was.done : !!o.done });
    }
    return { v: withIds(out) };
  },
  async reflections(v, _cur, ctx) {
    const out: any[] = [];
    for (const r of arr(v).slice(0, 500)) { const o = typeof r === "string" ? { note: r } : r; const d = o?.date ? parseDay(o.date, ctx.env.today) : ctx.env.today; if (!S(o?.note, 1).trim()) return { error: ": each one needs a note." }; out.push({ ...(isObj(o) ? plain(o) : {}), date: d || clip(o.date, 40), note: S(o.note, 4000) }); }
    return { v: out };
  },
  async answers(v, cur, ctx) {
    const out = (Array.isArray(cur) ? cur : []).map((x: any) => ({ ...x }));
    for (const a of arr(v).slice(0, 100)) {
      const stage = clip(a?.stage, 30), key = clip(a?.question_key ?? a?.question, 60);
      if (!stage || !key || !SAFE_WORDS.test(stage + key)) return { error: ": each answer needs stage, question_key and body." };
      const hit = out.find((x: any) => x.stage === stage && x.question_key === key);
      if (hit) { hit.body = S(a.body, 20000); hit.updated_at = ctx.env.nowIso; } else out.push({ id: ctx.env.newId(out.map((x: any) => x.id)), stage, question_key: key, body: S(a.body, 20000), updated_at: ctx.env.nowIso });
    }
    return { v: out };
  },
  prompts: texts(["focused", "energizing", "learned"]),
  meeting: texts(["datetime", "attendees"]),
  decision: texts(["context", "choice", "rationale", "expectedOutcome", "reviewDate", "actualOutcome"]),
  async branches(v) { const a = Array.isArray(v) ? v : arr(v); return a.length ? { v: a } : { error: "is a list of {text, children}." }; },
  async nodes(v, cur) {
    if (!Array.isArray(v) || !v.length) return { error: "is the whole list of nodes (at least one)." };
    const old = Array.isArray(cur) ? cur : [], out: any[] = [];
    for (const n of v.slice(0, 2000)) {
      if (!isObj(n)) return { error: ": each node is {id, text, x, y}." };
      const was = n.id != null ? old.find((x: any) => String(x?.id) === String(n.id)) : null, b: any = was || mapNode(0, "", 480, 320, PALETTE[0]);
      const num = (x: unknown, d: number) => (Number.isFinite(Number(x)) && x !== null && x !== "" ? Math.max(-50000, Math.min(50000, Number(x))) : d);
      out.push({ ...b, id: n.id != null && Number.isFinite(Number(n.id)) ? Number(n.id) : undefined, text: n.text !== undefined ? clip(n.text, 300) : b.text, x: num(n.x, b.x), y: num(n.y, b.y), color: safeColor(n.color) || b.color, shape: typeof n.shape === "string" && /^[a-z]{2,20}$/.test(n.shape) ? n.shape : b.shape, icon: n.icon !== undefined ? (ICON_OK.test(String(n.icon)) ? String(n.icon) : "") : b.icon, description: n.description !== undefined ? S(n.description, 4000) : b.description, collapsed: n.collapsed !== undefined ? !!n.collapsed : b.collapsed });
    }
    const ids = withIds(out);
    return { v: ids };
  },
  async edges(v, cur) {
    if (!Array.isArray(v)) return { error: "is a list of {from, to}." };
    const old = Array.isArray(cur) ? cur : [], out: any[] = [];
    for (const e of v.slice(0, 5000)) { const from = Number(e?.from), to = Number(e?.to); if (!Number.isFinite(from) || !Number.isFinite(to)) return { error: ": from and to are node ids." }; out.push(old.find((x: any) => Number(x?.from) === from && Number(x?.to) === to) || { from, to }); }
    return { v: out };
  },
  async columns(v, cur) {
    if (!Array.isArray(v) || !v.length) return { error: "is the whole list of columns (at least one)." };
    const old = Array.isArray(cur) ? cur : [];
    const made = v.map((c: any) => { const o = typeof c === "string" ? { name: c } : isObj(c) ? c : {}; const was = o.id != null ? old.find((x: any) => String(x?.id) === String(o.id)) : old.find((x: any) => norm(x?.name) === norm(o.name)); const options = Array.isArray(o.options) ? o.options.map((x: any, i: number) => (isObj(x) ? { label: S(x.label, 200), color: x.color || PALETTE[i % PALETTE.length] } : { label: S(x, 200), color: PALETTE[i % PALETTE.length] })) : undefined; return { width: 150, color: "", options: null, summary: "none", align: "", type: "text", ...(was || {}), ...o, ...(options ? { options } : {}), name: clip(o.name ?? was?.name, 120) || "Column" }; });
    return { v: sanitizeSheetColumns(withIds(made)) };
  },
  async rows(v) { return Array.isArray(v) ? { v } : { error: "is a list of rows." }; }, // read against the columns in sheetAfter
  async cells(v) { return Array.isArray(v) && v.every((c) => isObj(c) && c.row != null && c.column != null) ? { v } : { error: "is a list of {row, column, value}." }; },
  async slides(v) { return slidesFrom(v); },
};

// ─── setting fields on an item ─────────────────────────────────────────────
const currentHtml = (item: any, key: string, f: Field) => { const h = String((f.html === "self" ? item[key] : f.html ? item[f.html] : "") ?? ""); return h.trim() ? h : ""; };
const keepsBodyOnly = (def: TypeDef, key: string) => def.type === "note" && key === "body"; // a note's Markdown alone is enough: the app renders it

function setMd(def: TypeDef, item: any, key: string, f: Field, md: string): Bad | null {
  const cur = currentHtml(item, key, f);
  if (cur && holdsMedia(cur)) return { error: `${publicName(key, f)} holds a picture, a table or an embed that text would wipe out. Add to it instead (add: {${publicName(key, f)}: …}) or change it in the app.` };
  if (f.html === "self") item[key] = mdToHtml(md);
  else { item[key] = md; if (f.html) item[f.html] = keepsBodyOnly(def, key) ? "" : mdToHtml(md); }
  return null;
}
function addMd(def: TypeDef, item: any, key: string, f: Field, md: string) {
  const cur = currentHtml(item, key, f);
  if (f.html === "self") { item[key] = cur + mdToHtml(md); return; }
  const was = String(item[key] ?? "");
  item[key] = was.trim() ? `${was.replace(/\s+$/, "")}\n\n${md}` : md;
  if (f.html && (cur || !keepsBodyOnly(def, key))) item[f.html] = (cur || mdToHtml(was)) + mdToHtml(md);
}
function setPeople(item: any, people: Array<{ id: number; name: string }>) {
  item.assignees = people.map((p) => p.id); item.assigneeNames = people.map((p) => p.name);
  item.primaryAssigneeId = people.length ? people[0].id : null; item.assignedTo = people.length ? people[0].name : null;
}
const fieldList = (def: TypeDef) => Object.entries(def.fields).filter(([, f]) => f.k !== "ro").map(([k, f]) => publicName(k, f)).join(", ");

/** Put Claude's values on a copy of an item. `fields` sets, `add` / `remove` change lists and text in place. */
export async function applyFields(def: TypeDef, item: any, input: { fields?: any; add?: any; remove?: any }, mode: "create" | "update", ctx: Ctx): Promise<{ changed: string[]; keys: Set<string> } | Bad> {
  const changed: string[] = [], keys = new Set<string>();
  for (const part of ["fields", "add", "remove"] as const) {
    const src = input[part];
    if (src == null) continue;
    if (!isObj(src)) return { error: `${part} is an object of field names and values.` };
    for (const name of Object.keys(src)) {
      const hit = fieldOf(def, name);
      if (!hit) return { error: `A ${def.label} has no field "${clip(name, 40)}". Its fields: ${fieldList(def)}.` };
      const [key, f] = hit, pub = publicName(key, f);
      if (f.createOnly && mode === "update" && !(part !== "fields" && f.k === "json")) return { error: `${pub} is set only when a ${def.label} is created.` };
      if (f.k === "ro") return { error: `${pub} is kept by the app and can't be set.` };
      if (part === "fields") {
        const r = await parseValue(key, f, src[name], item[key], ctx);
        if ("error" in r) return r;
        if (key === def.title && !String(r.v ?? "").trim()) return { error: `${pub} can't be empty.` };
        if (f.k === "md") { const b = setMd(def, item, key, f, r.v); if (b) return b; }
        else if (f.k === "people") setPeople(item, r.v);
        else if (f.virtual) item[`_${key}`] = r.v;
        else item[key] = r.v;
        changed.push(pub);
      } else if (part === "add" && f.k === "md") { addMd(def, item, key, f, S(src[name], f.max || 20000)); changed.push(`${pub} added to`); }
      else if (part === "add" && f.k === "text" && (f.max || 0) >= 4000 && !f.virtual) { const was = String(item[key] ?? "").trimEnd(); item[key] = (was ? `${was}\n\n` : "") + S(src[name], f.max!); changed.push(`${pub} added to`); }
      else if (f.k === "refs" || f.k === "tags") {
        const r = await parseValue(key, f, src[name], item[key], ctx);
        if ("error" in r) return r;
        const cur: any[] = Array.isArray(item[key]) ? item[key] : [], same = (a: any, b: any) => String(a).toLowerCase() === String(b).toLowerCase();
        item[key] = part === "add" ? cur.concat(r.v.filter((x: any) => !cur.some((c) => same(c, x)))) : cur.filter((c) => !r.v.some((x: any) => same(c, x)));
        changed.push(pub);
      } else if (f.k === "people") {
        const r = await parseValue(key, f, src[name], item[key], ctx);
        if ("error" in r) return r;
        const ids: any[] = Array.isArray(item.assignees) ? item.assignees : [], cur = ids.map((id, i) => ({ id: Number(id), name: String(item.assigneeNames?.[i] ?? id) }));
        setPeople(item, part === "add" ? cur.concat(r.v.filter((x: any) => !cur.some((c) => c.id === x.id))) : cur.filter((c) => !r.v.some((x: any) => x.id === c.id)));
        changed.push(pub);
      } else if (part === "add" && ["milestones", "reflections", "rows", "slides", "edges"].includes(f.shape || "")) {
        const r = await parseValue(key, f, src[name], f.shape === "rows" ? null : [], ctx);
        if ("error" in r) return r;
        const cur: any[] = Array.isArray(item[key]) ? item[key] : [];
        if (f.shape === "rows") item._addRows = r.v;
        else item[key] = f.shape === "reflections" || f.shape === "edges" ? cur.concat(r.v) : f.shape === "slides" ? sanitizeSlides(cur.concat(r.v.map((s: any) => ({ ...s, id: undefined })))) : withIds(cur.concat(r.v.map((s: any) => ({ ...s, id: undefined }))));
        changed.push(pub);
      } else return { error: `${part} works on lists and long text; ${pub} isn't one. Use fields.` };
      keys.add(key);
    }
  }
  return { changed, keys };
}

// ─── the app's own bookkeeping, per type ───────────────────────────────────
const isOutside = (e: any) => !!(e && (e.source === "microsoft" || (e.source === "google" && e.acct)));
const monthDay = (v: string) => { const [y, m, d] = v.split("-").map(Number); return { y, m, d }; };

/** Runs after the fields are set, before the save. `cur` is null for a new item. */
async function settle(def: TypeDef, cur: any, next: any, keys: Set<string>, ctx: Ctx): Promise<string | null> {
  const now = ctx.env.nowIso, today = ctx.env.today;
  switch (def.type) {
    case "note":
      next.updated = next.updatedAt = now;
      if (keys.has("starred")) next.favorite = next.starred;
      break;
    case "project":
      if (!next.due) next.due = "TBD";
      if (keys.has("pct")) { next.pct = next.pct ?? 0; if (!keys.has("pctManual")) next.pctManual = true; }
      if (keys.has("pctManual") && !next.pctManual) delete next.pctManual;
      if (keys.has("archived")) { if (next.archived) next.archivedAt = next.archivedAt || now; else delete next.archivedAt; }
      next.updatedAt = now;
      break;
    case "goal": {
      next.lastTouchedAt = now;
      if (keys.has("pctManual") && !next.pctManual) delete next.pctManual;
      if (keys.has("pct")) { next.pct = next.pct ?? 0; next.pctManual = true; next.pctHistory = [...(Array.isArray(next.pctHistory) ? next.pctHistory : []), { ts: new Date(now).getTime(), pct: next.pct }].slice(-30); }
      for (const k of ["targetNumber", "currentValue"]) if (next[k] == null) next[k] = 0;
      if (keys.has("targetMetric") && !keys.has("target")) next.target = next.target || next.targetMetric;
      if (!next.pctManual) { const p = goalPct(next, await ctx.items("tasks")); if (p !== null) next.pct = p; }
      break;
    }
    case "idea": {
      next.updatedAt = now;
      if (keys.has("verdict_outcome") && next.verdict_outcome) next.stage = "verdict";
      if (next.verdict_outcome === "killed" && !String(next.kill_reason || "").trim()) return "Killing an idea needs kill_reason.";
      if (next.verdict_outcome === "parked" && !next.parked_review_date) return "Parking an idea needs parked_review_date (when to look at it again).";
      if (next.stage === "verdict" && !next.verdict_outcome) return "Moving an idea to verdict needs verdict_outcome: promoted, parked or killed.";
      if (next.stage !== "verdict" && keys.has("stage")) next.verdict_outcome = null;
      if (!cur || cur.stage !== next.stage) next[`${next.stage}_at`] = now;
      for (const k of ["verdict_outcome", "kill_reason", "parked_review_date"]) if (next[k] === "") next[k] = null;
      break;
    }
    case "habit":
      if (next.cadence === "Custom" && !(next.customDays || []).length) return "A Custom habit needs custom_days.";
      if (!next.startedOn) next.startedOn = today;
      next.targetCount = next.targetCount || 1;
      next.streak = habitStreak(next, today);
      break;
    case "journal": {
      if (!next.date) next.date = today;
      if (keys.has("date") && /^\d{4}-\d{2}-\d{2}$/.test(next.date) && (cur || next.date !== today)) next.createdAt = `${next.date}T${(String(next.createdAt || now).split("T")[1] || "12:00:00.000Z")}`;
      if (cur && Array.isArray(cur.gratitude) && keys.has("gratitude")) next.gratitude = String(next.gratitude).split("\n").map((s: string) => s.trim()).filter(Boolean);
      if (!cur) { const hs = await ctx.items("habits"); next.habitsTotal = hs.length; next.habitsDone = hs.filter((h) => (h.completedDates || []).includes(next.date)).length; }
      else next.updatedAt = now;
      break;
    }
    case "contact":
      next.name = next.name.replace(/(,\s*(PMP|MBA|CPA|PhD|MD|JD|Esq\.?|CISSP|CSM|SHRM-CP|SHRM-SCP|PE|RN))+\.?$/i, "").trim();
      break;
    case "deal": {
      if (cur && (cur.source === "atlas" || cur.atlasId != null)) return "This deal comes from Atlas: change it there.";
      const won = next.stage === "Closed Won", lost = next.stage === "Closed Lost";
      if (!next.stage) next.stage = "Lead";
      next.status = won ? "won" : lost ? "lost" : "open";
      if (won && !next.wonAt) next.wonAt = now;
      if (lost && !next.lostAt) next.lostAt = now;
      next.value = next.value ?? 0; next.updatedAt = now;
      break;
    }
    case "event": {
      if (isOutside(cur)) return `This event comes from ${cur.source === "google" ? "Google Calendar" : "Outlook"}. Change it on LevelUp's Calendar page, so the change reaches that calendar.`;
      if (!next.dateStr && (!cur || keys.has("dateStr"))) return "An event needs a date.";
      if (!next.start) next.start = cur?.time && /^\d{2}:\d{2}$/.test(cur.time) ? cur.time : "09:00";
      const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5), hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      if (!/^\d{1,2}:\d{2}$/.test(String(next.start))) break; // an old free-text time: leave the grid fields as they are
      if (!next.end) next.end = hm(Math.min(mins(next.start) + 60, 1439));
      if (cur && keys.has("start") && !keys.has("end") && /^\d{2}:\d{2}$/.test(String(cur.start)) && /^\d{2}:\d{2}$/.test(String(cur.end)) && mins(cur.end) > mins(cur.start)) next.end = hm(Math.min(mins(next.start) + mins(cur.end) - mins(cur.start), 1439)); // moved: same length
      if (!next.isAllDay && mins(next.end) <= mins(next.start)) return "The event ends before it starts.";
      next.time = next.start; next.hour = +next.start.slice(0, 2); next.minute = +next.start.slice(3, 5);
      next.endHour = Math.max(next.hour + 1, +next.end.slice(0, 2) + (next.end.slice(3, 5) !== "00" ? 1 : 0));
      next.isAllDay = next.isAllDay ? 1 : 0;
      if (next.dateStr) { const { y, m, d } = monthDay(next.dateStr); const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); next.day = (dow + 6) % 7; if (next.rrule?.freq === "weekly" && !(next.rrule.byDay || []).length) next.rrule = { ...next.rrule, byDay: [dow] }; }
      if (next.rrule === null) delete next.rrule;
      if (next.rrule?.until && next.dateStr && next.rrule.until < next.dateStr) return "The repeat ends before the event starts.";
      break;
    }
    case "mindmap": {
      if (next._branches || !cur) { const m = mapFrom(next.title, next._branches || []); if (!keys.has("nodes")) next.nodes = m.nodes; if (!keys.has("edges")) next.edges = keys.has("nodes") ? [] : m.edges; }
      delete next._branches;
      const ids = new Set((next.nodes || []).map((n: any) => Number(n.id)));
      const lost = (next.edges || []).find((e: any) => !ids.has(Number(e.from)) || !ids.has(Number(e.to)));
      if (lost && keys.has("edges")) return `There is no node ${!ids.has(Number(lost.from)) ? lost.from : lost.to} for that edge.`;
      next.edges = (next.edges || []).filter((e: any) => ids.has(Number(e.from)) && ids.has(Number(e.to)));
      if (keys.has("title") && cur) next.nodes = (next.nodes || []).map((n: any) => (n.isRoot && n.text === cur.title ? { ...n, text: next.title } : n));
      next.updatedAt = now;
      break;
    }
    case "sheet": {
      if (!(next.columns || []).length) next.columns = sanitizeSheetColumns([{ id: 1, name: "Item", type: "text", width: 220 }, { id: 2, name: "Detail", type: "text", width: 150 }, { id: 3, name: "Notes", type: "text", width: 200 }]);
      if (keys.has("rows") && !next._addRows) { const r = sheetRows(next.columns, next.rows); if ("error" in r) return `rows ${r.error}`; next.rows = r.rows; }
      if (next._addRows) { const r = sheetRows(next.columns, next._addRows); if ("error" in r) return `rows ${r.error}`; next.rows = (next.rows || []).concat(r.rows.map((x) => ({ ...x, id: undefined }))); }
      delete next._addRows;
      if (next._cells) {
        next.rows = (next.rows || []).map((r: any) => ({ ...r, cells: { ...(r.cells || {}) } }));
        for (const c of next._cells) {
          const row = next.rows.find((r: any) => String(r.id) === String(c.row).replace(/^#/, "")), by = cellsByName(next.columns, { [String(c.column)]: c.value ?? "" });
          if (!row) return `There is no row ${clip(c.row, 20)}. Row ids: ${next.rows.slice(0, 40).map((r: any) => r.id).join(", ")}.`;
          if ("error" in by) return `cells ${by.error}`;
          Object.assign(row.cells, by.cells);
        }
        delete next._cells;
      }
      next.rows = sanitizeSheetRows(next.rows || []);
      next.updatedAt = now;
      break;
    }
    case "deck":
      if (!(next.slides || []).length) next.slides = sanitizeSlides([{ bg: "", elements: [slideText(8, 8, 84, 14, next.title, 34, true)] }]);
      next.updatedAt = now;
      break;
    case "note_folder": {
      const all = await ctx.items("noteFolders");
      for (let p = next.parentId, n = 0; p != null && n < 50; n++) { if (String(p) === String(next.id)) return "A folder can't sit inside itself."; p = all.find((f) => String(f.id) === String(p))?.parentId ?? null; }
      break;
    }
    case "transaction":
      if (next.amount == null || next.amount === 0) return "A transaction needs an amount: minus for spending, plus for income.";
      if (!next.date) next.date = today;
      next.catId = next.catId ?? "";
      break;
    case "bill": {
      next.amount = next.amount ?? 0; next.catId = next.catId ?? "";
      const by = next.freq || "monthly";
      if (by !== "monthly" && by !== "semimonthly" && (keys.has("startDate") || keys.has("freq"))) {
        if (!next.startDate) return `A ${by} bill needs next_due.`;
        next.dueDay = Math.min(28, +next.startDate.slice(8, 10) || 1);
        const prev = billOccurrences(next, addDays(next.startDate, -400), addDays(next.startDate, -1)); // the day given is the next one due
        if (prev.length) next.paidThrough = prev[prev.length - 1];
      }
      if (by === "semimonthly" && !next.dueDay2) next.dueDay2 = 15;
      break;
    }
    case "money_account": if (cur?.bankId && keys.has("balance")) return "That balance comes from the bank; it can't be set by hand."; next.balance = next.balance ?? 0; break;
    case "budget_category": if (cur?.kind === "transfer" && keys.has("kind")) return "The Transfer category keeps its kind."; next.budget = next.budget ?? 0; break;
    case "savings_goal": next.target = next.target ?? 0; next.saved = next.saved ?? 0; next.due = next.due || null; break;
    case "income_stream": next.expected = next.expected ?? 0; next.catId = next.catId || "inc-salary"; break;
    case "investment": next.value = next.value ?? 0; break;
    case "payee_rule": if (!next.catId) return "A payee rule needs a category."; break;
  }
  return null;
}

/** calcHabitStreak (app-6-review.js), on the owner's day. */
export function habitStreak(h: any, today: string): number {
  const done = new Set<string>((h.completedDates || []).map(String)), skip = new Set<string>((h.skippedDates || []).map(String));
  if (!done.size) return 0;
  const c = h.cadence || "Daily", dow = (d: string) => { const { y, m, d: x } = monthDay(d); return new Date(Date.UTC(y, m - 1, x)).getUTCDay(); };
  const sched: Record<string, number[]> = { Daily: [0, 1, 2, 3, 4, 5, 6], Weekdays: [1, 2, 3, 4, 5], Weekends: [0, 6] };
  const days = sched[c] || (c === "Custom" ? (h.customDays || []).map(weekday).filter((d: number) => d >= 0) : null);
  if (days) {
    const on = new Set<number>(days.length ? days : sched.Daily);
    let d = on.has(dow(today)) && done.has(today) ? today : addDays(today, -1), n = 0;
    for (let g = 0; g < 4000; g++, d = addDays(d, -1)) { if (!on.has(dow(d))) continue; if (done.has(d) || skip.has(d)) n++; else break; }
    return n;
  }
  const need = /^[2-6]x/.test(c) ? +c[0] : 1, monday = (d: string) => addDays(d, -((dow(d) + 6) % 7)), weeks = new Map<string, number>();
  done.forEach((d) => { if (/^\d{4}-\d{2}-\d{2}$/.test(d)) weeks.set(monday(d), (weeks.get(monday(d)) || 0) + 1); });
  skip.forEach((d) => { if (/^\d{4}-\d{2}-\d{2}$/.test(d)) weeks.set(monday(d), (weeks.get(monday(d)) || 0) + 0.5); });
  let w = monday(today), n = 0;
  if ((weeks.get(w) || 0) < need) w = addDays(w, -7);
  while ((weeks.get(w) || 0) >= need) { n++; w = addDays(w, -7); }
  return n;
}

// ─── both sides of a link ──────────────────────────────────────────────────
const MIRRORS: Array<{ a: string; af: string; b: DataKind; bf: string; scalar?: boolean; label: string }> = [
  { a: "task", af: "linkedNoteIds", b: "notes", bf: "linkedTaskIds", label: "note" },
  { a: "note", af: "linkedTaskIds", b: "tasks", bf: "linkedNoteIds", label: "task" },
  { a: "task", af: "linkedOpportunityId", b: "opportunities", bf: "linkedTaskIds", label: "deal" },
  { a: "deal", af: "linkedTaskIds", b: "tasks", bf: "linkedOpportunityId", scalar: true, label: "task" },
  { a: "journal", af: "linkedTaskIds", b: "tasks", bf: "linkedJournalIds", label: "task" },
  { a: "journal", af: "linkedNoteIds", b: "notes", bf: "linkedJournalIds", label: "note" },
  { a: "journal", af: "linkedJournalIds", b: "journal", bf: "linkedJournalIds", label: "journal entry" },
];
const idSet = (v: unknown) => new Set((Array.isArray(v) ? v : v == null || v === "" ? [] : [v]).map(String));
async function ripple(def: TypeDef, cur: any, next: any, ctx: Ctx): Promise<string[]> {
  const notes: string[] = [];
  for (const m of MIRRORS) {
    if (m.a !== def.type) continue;
    const was = idSet(cur?.[m.af]), is = idSet(next[m.af]);
    const items: Array<{ item: any; baseRaw: string }> = [];
    for (const s of await ctx.load(m.b)) {
      const id = String(s.item.id), add = is.has(id) && !was.has(id), drop = was.has(id) && !is.has(id);
      if ((!add && !drop) || (m.b === "journal" && id === String(next.id))) continue;
      const o = { ...s.item };
      if (m.scalar) { if (add) o[m.bf] = next.id; else if (String(o[m.bf]) === String(next.id)) o[m.bf] = null; }
      else { const list: any[] = Array.isArray(o[m.bf]) ? o[m.bf] : []; o[m.bf] = add ? (list.some((x) => String(x) === String(next.id)) ? list : list.concat(next.id)) : list.filter((x) => String(x) !== String(next.id)); }
      if (JSON.stringify(o) !== s.raw) items.push({ item: o, baseRaw: s.raw });
    }
    if (!(await ctx.write(m.b, items))) notes.push(`the link wasn't added on the ${m.label}'s side (it was being changed): try again`);
  }
  if (def.type === "project" && cur && cur.name !== next.name) {
    const items = (await ctx.load("tasks")).filter((s) => s.item.projectId != null && String(s.item.projectId) === String(next.id) && s.item.project !== next.name).map((s) => ({ item: { ...s.item, project: next.name }, baseRaw: s.raw }));
    if (items.length && !(await ctx.write("tasks", items))) notes.push("some of its tasks still show the old project name");
  }
  return notes;
}

/** Linked goals' progress after tasks changed (autoCalcGoalPctBidirectional). */
export async function goalsAfter(before: any[], ctx: Ctx): Promise<string[]> {
  const tasks = await ctx.items("tasks"), ids = new Set(before.map((t) => String(t?.id))), links = new Set(before.map((t) => t?.linkedGoalId).filter((x) => x != null).map(String));
  const out: string[] = [], items: Array<{ item: any; baseRaw: string }> = [];
  for (const s of await ctx.load("goals")) {
    const g = s.item;
    if (!links.has(String(g.id)) && !(g.linkedTaskIds || []).some((x: unknown) => ids.has(String(x)))) continue;
    const pct = goalPct(g, tasks);
    if (pct === null || pct === g.pct) continue;
    items.push({ item: { ...g, pct }, baseRaw: s.raw });
    out.push(`goal "${clip(g.title, 60)}" is now ${pct}%`);
  }
  return (await ctx.write("goals", items)) ? out : [];
}

// ─── saving ────────────────────────────────────────────────────────────────
const TASK = typeNamed("task");
const freshTask = (ctx: Ctx) => ({
  title: "", notes: "", priority: "Medium", status: "Not Started", smartList: "Task Intake", startDate: "", endDate: "", due: "", startTime: "", endTime: "", estimatedMins: 0, actualMins: 0,
  energy: "medium", context: "", location: "Anywhere", pi: "Process", recurring: "None", projectId: null, project: "", linkedGoalId: null, assignedTo: null, delegatedTo: null, snoozeUntil: "", reminder: "",
  myDay: false, isWorkTask: true, tags: [], scope: { personal: false, business: false }, subtasks: [], linkedNoteIds: [], predecessorIds: [], comments: [], createdBy: ctx.env.userName, createdAt: ctx.env.nowIso, source: "Claude",
});
const FREQ: Record<string, string> = { Daily: "daily", Weekdays: "weekly", Weekly: "weekly", "Bi-weekly": "weekly", Monthly: "monthly", Yearly: "yearly" };
const commentNow = (text: string, ctx: Ctx) => ({ id: ctx.env.newId([]), author: ctx.env.userName, ts: new Date(ctx.env.nowIso).toLocaleString("en-US", { timeZone: ctx.env.tz || undefined }), text, via: "Claude" });

/** A task's own rules (saveItem + setTaskStatus), then the save, its next copy, both sides of links, goals. */
export async function saveTask(cur: Stored | null, next: any, keys: Set<string>, changed: string[], ctx: Ctx): Promise<{ error: string } | { item: any; notes: string[]; copy: any }> {
  const { env } = ctx, was = cur?.item ?? null;
  const tasks = await ctx.items("tasks");
  if (keys.has("due")) next.endDate = next.due;
  if (keys.has("projectId")) { const p = next.projectId != null ? (await ctx.items("projects")).find((x) => String(x.id) === String(next.projectId)) : null; next.project = p ? p.name : ""; }
  if (keys.has("clusterId") && next.clusterId == null) delete next.clusterId;
  for (const k of ["estimatedMins", "actualMins"]) if (next[k] == null) next[k] = 0;
  if (!next.priority) next.priority = "Medium";
  if (!next.recurring) next.recurring = "None";
  if (keys.has("recurrenceRule") || keys.has("recurring")) {
    // the finer rule wins over the word in the app, so the two must agree
    const r = keys.has("recurrenceRule") ? next.recurrenceRule : null, freq = FREQ[next.recurring];
    if (r && !freq) return { error: "repeat_rule needs recurring to say how often (Daily, Weekly, Monthly…)." };
    if (r && r.freq && r.freq !== freq) return { error: `repeat_rule says ${r.freq} but the task repeats ${next.recurring}.` };
    next.recurrenceRule = r && Object.keys(r).length ? JSON.stringify({ freq, interval: next.recurring === "Bi-weekly" ? Math.max(2, r.interval || 2) : r.interval || 1, ...(r.byDay?.length ? { byDay: r.byDay } : next.recurring === "Weekdays" ? { byDay: [1, 2, 3, 4, 5] } : {}), ...(r.until ? { until: r.until } : {}), ...(r.count ? { count: r.count } : {}) }) : null;
  }
  if (next.parentTaskId != null && keys.has("parentTaskId")) for (let p: any = next.parentTaskId, n = 0; p != null && n < 60; n++) { if (String(p) === String(next.id)) return { error: "A task can't sit under itself." }; p = tasks.find((t) => String(t.id) === String(p))?.parentTaskId ?? null; }
  for (const k of ["predecessorIds", "linkedTaskIds"]) if (keys.has(k) && (next[k] || []).some((x: unknown) => String(x) === String(next.id))) return { error: "A task can't point at itself." };
  if (next._comment !== undefined) { if (String(next._comment).trim()) next.comments = [...(Array.isArray(next.comments) ? next.comments : []), commentNow(String(next._comment), ctx)]; delete next._comment; }
  const custom = next._customFields; delete next._customFields;
  if (custom) {
    if (next.projectId == null) return { error: "custom_fields belong to a project: put the task in one first." };
    const defs: any[] = await env.data.call("customFields.listForProject", { projectId: String(next.projectId) });
    for (const name of Object.keys(custom)) {
      const d = defs.find((x) => String(x.id) === name) || defs.find((x) => norm(x.name) === norm(name));
      if (!d) return { error: `The project has no custom field "${clip(name, 40)}". It has: ${defs.map((x) => x.name).join(", ") || "none"}.` };
      let v: string | null = custom[name] == null ? null : String(custom[name]);
      if (v && d.type === "number" && !Number.isFinite(Number(v))) return { error: `${d.name} is a number.` };
      if (v && d.type === "date") { const day = parseDay(v, env.today); if (!day) return { error: `${d.name} is a day.` }; v = day; }
      if (v && d.type === "select") { let opts: string[] = []; try { opts = JSON.parse(d.options || "[]"); } catch { /* none */ } const hit = opts.find((o) => norm(o) === norm(v)); if (opts.length && !hit) return { error: `${d.name} is one of: ${opts.join(", ")}.` }; v = hit || v; }
      ctx.after.push(async (id) => { await env.data.call("customFields.setValue", { taskId: id, fieldId: d.id, value: v }); });
    }
  }
  const status = next.status || "Not Started", before = was ? was.status : "Not Started";
  let copy: any = null;
  if (status !== before) {
    next = withStatus({ ...next, status: before }, status, env.nowIso);
    if (status === "Someday") next.myDay = false;
    if (was && status === "Done") copy = recurringCopy(next, tasks, env.newId(tasks.map((x) => x.id)), env.nowIso, env.today);
  } else if (was) next.updatedAt = env.nowIso;
  if (!changed.length && status === before) return { error: "Nothing to change: send at least one field." };
  const items: Array<{ item: any; baseRaw: string | null }> = [{ item: next, baseRaw: cur?.raw ?? null }];
  if (copy) items.push({ item: copy, baseRaw: null });
  if (!(await ctx.write("tasks", items))) return { error: CONFLICT };
  const notes = await ripple(TASK, was, next, ctx);
  if (!was ? next.linkedGoalId != null : (was.status === "Done") !== (next.status === "Done") || String(was.linkedGoalId) !== String(next.linkedGoalId)) notes.push(...(await goalsAfter([was, next].filter(Boolean), ctx)));
  for (const fn of ctx.after.splice(0)) { const n = await fn(String(next.id)); if (n) notes.push(n); }
  return { item: next, notes, copy };
}
export async function createTask(fields: any, ctx: Ctx): Promise<{ error: string } | { item: any; notes: string[] }> {
  const next: any = { id: 0, ...freshTask(ctx) };
  const r = await applyFields(TASK, next, { fields }, "create", ctx);
  if ("error" in r) return r;
  if (!next.title) return { error: "A task needs a title." };
  next.id = ctx.env.newId((await ctx.items("tasks")).map((x) => x.id));
  return saveTask(null, next, r.keys, ["new"], ctx);
}

const sharedLine = (def: TypeDef, cur: any, next: any): string[] => {
  const was = new Set((cur?.assignees || []).map(Number)), fresh = (next.assignees || []).map((id: any, i: number) => (was.has(Number(id)) ? null : next.assigneeNames?.[i])).filter(Boolean);
  return [...(fresh.length ? [`${fresh.join(", ")} can now see this ${def.label}`] : []), ...(next.shareAll && !cur?.shareAll ? [`everyone in the workspace can now see this ${def.label}`] : [])];
};
const idFor = async (def: TypeDef, ctx: Ctx) => { const ids = (await ctx.items(def.kind!)).map((x) => x.id); return def.type === "note_folder" ? Math.max(0, ...ids.map(Number).filter(Number.isFinite)) + 1 : def.textId ? String(ctx.env.newId(ids)) : ctx.env.newId(ids); };

export async function createObject(def: TypeDef, fields: any, ctx: Ctx): Promise<ToolResult> {
  if (!isObj(fields)) return err(`fields is an object, such as {${publicName(def.title, def.fields[def.title])}: …}.`);
  if (def.type === "task") {
    const r = await createTask(fields, ctx);
    return "error" in r ? err(r.error) : { text: lines(`Added task: ${taskLine(r.item, ctx.env.today)}`, [...sharedLine(def, null, r.item), ...r.notes]), changed: { kind: "task", id: String(r.item.id), action: "create" } };
  }
  if (!def.kind) {
    const t = TABLES[def.type], out: any = {};
    const r = await applyFields(def, out, { fields }, "create", ctx);
    if ("error" in r) return err(r.error);
    const made = await t.create(ctx, out);
    return "error" in made ? err(made.error) : { text: `Added ${def.label} ${made.id != null ? `#${made.id} ` : ""}"${clip(made.name, 100)}".`, changed: { kind: def.type, id: String(made.id ?? ""), action: "create" } };
  }
  const who = ctx.env.userName, f = def.fields;
  const next: any = { id: null, ...JSON.parse(JSON.stringify(def.fresh || {})), ...(f.owner && !("owner" in fields) ? { owner: who } : {}), ...(f.createdBy ? { createdBy: who } : {}), ...(f.createdAt ? { createdAt: ctx.env.nowIso } : {}), ...(f.year ? { year: +ctx.env.today.slice(0, 4) } : {}), ...(def.type === "idea" ? { spark_at: ctx.env.nowIso } : {}) };
  const r = await applyFields(def, next, { fields }, "create", ctx);
  if ("error" in r) return err(r.error);
  if (!String(next[def.title] ?? "").trim()) return err(`A ${def.label} needs a ${publicName(def.title, f[def.title])}.`);
  next.id = await idFor(def, ctx);
  const why = await settle(def, null, next, r.keys, ctx);
  if (why) return err(why);
  if (!(await ctx.write(def.kind, [{ item: next, baseRaw: null }]))) return err(CONFLICT);
  const notes = await ripple(def, null, next, ctx);
  return { text: lines(`Added ${def.label} #${next.id} "${clip(next[def.title], 120)}"${summary(def, next)}`, [...sharedLine(def, null, next), ...notes]), changed: { kind: def.type, id: String(next.id), action: "create" } };
}
const lines = (head: string, notes: string[]) => [head, ...notes.map((n) => n[0].toUpperCase() + n.slice(1))].join("\n");
const summary = (def: TypeDef, item: any) => { const b = def.line.map((n) => { const h = fieldOf(def, n); const v = h ? shortValue(h[1], item[h[0]]) : ""; return v ? `${n}: ${v}` : ""; }).filter(Boolean); return b.length ? ` · ${b.join(" · ")}` : ""; };

export async function updateObject(def: TypeDef, ref: unknown, input: { fields?: any; add?: any; remove?: any }, ctx: Ctx): Promise<ToolResult> {
  const f = await findOne(def, ref, ctx);
  if ("error" in f) return err(f.error);
  const next: any = { ...f.item };
  const r = await applyFields(def, next, input, "update", ctx);
  if ("error" in r) return err(r.error);
  if (!r.changed.length) return err(`Nothing to change: send fields, add or remove. Fields: ${fieldList(def)}.`);
  if (def.type === "task") {
    const s = await saveTask(f, next, r.keys, r.changed, ctx);
    if ("error" in s) return err(s.error);
    return { text: lines(`Updated: ${taskLine(s.item, ctx.env.today)} (${r.changed.join(", ")})`, [...(s.copy ? [`next copy of this repeating task: ${taskLine(s.copy, ctx.env.today)}`] : []), ...sharedLine(def, f.item, s.item), ...s.notes]), changed: { kind: "task", id: String(s.item.id), action: "update" } };
  }
  if (!def.kind) {
    const bad = await TABLES[def.type].update(ctx, f.item, next, r.keys, input);
    return bad ? err(bad) : { text: `Updated ${def.label} #${f.item.id} (${r.changed.join(", ")}).`, changed: { kind: def.type, id: String(f.item.id), action: "update" } };
  }
  const why = await settle(def, f.item, next, r.keys, ctx);
  if (why) return err(why);
  if (!(await ctx.write(def.kind, [{ item: next, baseRaw: f.raw }]))) return err(CONFLICT);
  const notes = await ripple(def, f.item, next, ctx);
  return { text: lines(`Updated ${def.label} #${next.id} "${clip(next[def.title], 120)}" (${r.changed.join(", ")})${summary(def, next)}`, [...sharedLine(def, f.item, next), ...notes]), changed: { kind: def.type, id: String(next.id), action: "update" } };
}
export async function findOne(def: TypeDef, ref: unknown, ctx: Ctx): Promise<Stored | Bad> {
  const all = def.kind ? await ctx.load(def.kind) : ((await TABLES[def.type].list(ctx, {})) as any[]).map(stored);
  const f = findItem(all.map((s) => s.item).filter((x) => x && x.id != null), ref, def.title, def.label);
  return "error" in f ? f : all.find((s) => s.item === f.item)!;
}

// ─── deleting, always into a trash ─────────────────────────────────────────
type TrashUndo = { kind: DataKind; id: any; field: string; value: any; list?: boolean };
export async function deleteObject(def: TypeDef, ref: unknown, ctx: Ctx): Promise<ToolResult> {
  if (!def.trash) return err(def.type === "automation" ? "Automation rules have no trash, so they can't be deleted from here. Switch it off instead (enabled: false), or delete it in the app." : def.type === "pm_person" ? "Set archived: true to take a person off the list." : `A ${def.label} has no trash to come back from, so it can only be deleted in the app.`);
  const f = await findOne(def, ref, ctx);
  if ("error" in f) return err(f.error);
  const { item } = f, name = clip(item[def.title], 100) || "(untitled)", done = (where: string, more: string[] = []): ToolResult => ({ text: lines(`Deleted ${def.label} #${item.id} "${name}". ${where}`, more), changed: { kind: def.type, id: String(item.id), action: "delete" } });
  if (def.type === "pm_record") { await ctx.env.data.call("pm.recordDelete", { ids: [Number(item.id)] }); return done(`Put it back with restore_item "pm:${item.id}".`); }
  if (def.type === "event" && isOutside(item)) return err(`This event comes from ${item.source === "google" ? "Google Calendar" : "Outlook"}: delete it on LevelUp's Calendar page or there.`);
  if (def.type === "deal" && (item.source === "atlas" || item.atlasId != null)) return err("This deal comes from Atlas: remove it there.");
  if (def.type === "note") {
    if (!(await ctx.write("notes", [], [f]))) return err(CONFLICT);
    await dropPointers(def, item, ctx);
    return done("It stays in the Notes trash for 30 days (restore_item brings it back).");
  }
  const trash = await ctx.load("coachTrash");
  if (trash.length >= TRASH_MAX) return err(`The trash is full (${TRASH_MAX} items), and deleting more would push the oldest out for good. Ask the owner to clear it in Settings → AI Coach.`);
  // tasks under a task, and its planned time blocks, go and come back with it
  const also: Array<{ kind: DataKind; s: Stored }> = [];
  if (def.type === "task") {
    const tasks = await ctx.load("tasks"), gone = new Set([String(item.id)]);
    for (let grew = true; grew; ) { grew = false; for (const s of tasks) if (s.item.parentTaskId != null && gone.has(String(s.item.parentTaskId)) && !gone.has(String(s.item.id))) { gone.add(String(s.item.id)); also.push({ kind: "tasks", s }); grew = true; } }
    for (const s of await ctx.load("calGrid")) if (s.item._planned && String(s.item.linkedTaskId ?? "") === String(item.id)) also.push({ kind: "calGrid", s });
  }
  const undo = await pointersTo(def, item, also.filter((a) => a.kind === "tasks").map((a) => String(a.s.item.id)), ctx);
  const entry: any = { id: `ct_${ctx.env.newId([])}_${item.id}`.slice(0, 60), ent: def.trash, item, at: ctx.env.nowIso, label: name, by: "Claude", ...(also.length ? { also: also.map((a) => ({ kind: a.kind, item: a.s.item })) } : {}), ...(undo.length ? { undo: undo.map(({ kind, id, field, value, list }) => ({ kind, id, field, value, ...(list ? { list } : {}) })) } : {}) };
  if (JSON.stringify(entry).length > TRASH_ITEM_MAX) return err(`That ${def.label} is too large for the trash, so it can only be deleted in the app.`);
  if (!(await ctx.write("coachTrash", [{ item: entry, baseRaw: null }]))) return err(CONFLICT);
  if (!(await ctx.write(def.kind!, [], [f, ...also.filter((a) => a.kind === def.kind).map((a) => a.s)]))) { await ctx.write("coachTrash", [], [stored(entry)]); return err(CONFLICT); }
  for (const a of also.filter((x) => x.kind !== def.kind)) await ctx.write(a.kind, [], [a.s]);
  await cutPointers(undo, ctx);
  const kids = also.filter((a) => a.kind === "tasks").length;
  const goals = def.type === "task" ? await goalsAfter([item], ctx) : [];
  return done(`It is in the trash: restore_item "${entry.id}", or Settings → AI Coach in the app.`, [...(kids ? [`${kids} task${kids === 1 ? "" : "s"} under it went too`] : []), ...goals]);
}
/** What points at an item, so a delete leaves nothing dangling and a restore puts it back (_luCascadeDelete). */
const POINTERS: Array<{ to: string; kind: DataKind; field: string; list?: boolean }> = [
  ...(["predecessorIds", "linkedTaskIds"] as const).map((field) => ({ to: "task", kind: "tasks" as DataKind, field, list: true })), { to: "task", kind: "tasks", field: "blockedBy" },
  { to: "task", kind: "goals", field: "linkedTaskIds", list: true }, { to: "task", kind: "notes", field: "linkedTaskIds", list: true }, { to: "task", kind: "opportunities", field: "linkedTaskIds", list: true }, { to: "task", kind: "journal", field: "linkedTaskIds", list: true }, { to: "task", kind: "habits", field: "linkedTaskId" },
  { to: "project", kind: "tasks", field: "projectId" }, { to: "project", kind: "tasks", field: "linkedProjectIds", list: true }, { to: "project", kind: "programs", field: "projectIds", list: true }, { to: "project", kind: "clusters", field: "projectIds", list: true }, { to: "project", kind: "goals", field: "linkedProjectIds", list: true }, { to: "project", kind: "notes", field: "linkedProjectIds", list: true },
  { to: "cluster", kind: "tasks", field: "clusterId" }, { to: "goal", kind: "tasks", field: "linkedGoalId" }, { to: "goal", kind: "tasks", field: "linkedGoalIds", list: true }, { to: "goal", kind: "projects", field: "linkedGoalIds", list: true }, { to: "goal", kind: "ideas", field: "goal_id" },
  { to: "deal", kind: "tasks", field: "linkedOpportunityId" }, { to: "note", kind: "tasks", field: "linkedNoteIds", list: true }, { to: "journal", kind: "tasks", field: "linkedJournalIds", list: true }, { to: "journal", kind: "notes", field: "linkedJournalIds", list: true },
];
async function pointersTo(def: TypeDef, item: any, leave: string[], ctx: Ctx): Promise<TrashUndo[]> {
  const out: TrashUndo[] = [], id = String(item.id), skip = new Set([id, ...leave]);
  for (const p of POINTERS) {
    if (p.to !== def.type) continue;
    for (const { item: x } of await ctx.load(p.kind)) {
      if (p.kind === def.kind && skip.has(String(x.id))) continue;
      const v = x[p.field];
      if (p.list ? Array.isArray(v) && v.some((y: unknown) => String(y) === id) : v != null && String(v) === id) out.push({ kind: p.kind, id: x.id, field: p.field, value: item.id, ...(p.list ? { list: true } : {}) });
    }
  }
  return out;
}
/** Take the pointers off (restore = put them back). A failure here only leaves a dead link, so it never stops a delete. */
async function cutPointers(undo: TrashUndo[], ctx: Ctx, back = false): Promise<void> {
  const projects = back && undo.some((u) => u.field === "projectId") ? await ctx.items("projects") : [];
  for (const kind of Array.from(new Set(undo.map((u) => u.kind)))) {
    const items: Array<{ item: any; baseRaw: string }> = [];
    for (const s of await ctx.load(kind)) {
      const mine = undo.filter((u) => u.kind === kind && String(u.id) === String(s.item.id));
      if (!mine.length) continue;
      const o = { ...s.item };
      for (const u of mine) {
        if (u.list) { const l: any[] = Array.isArray(o[u.field]) ? o[u.field] : []; o[u.field] = back ? (l.some((x) => String(x) === String(u.value)) ? l : l.concat(u.value)) : l.filter((x) => String(x) !== String(u.value)); }
        else if (back ? o[u.field] == null || o[u.field] === "" : String(o[u.field]) === String(u.value)) { o[u.field] = back ? u.value : null; if (u.field === "projectId") o.project = back ? projects.find((p) => String(p.id) === String(u.value))?.name || "" : ""; if (u.field === "clusterId" && !back) delete o.clusterId; }
      }
      if (JSON.stringify(o) !== s.raw) items.push({ item: o, baseRaw: s.raw });
    }
    await ctx.write(kind, items);
  }
}
const dropPointers = async (def: TypeDef, item: any, ctx: Ctx) => cutPointers(await pointersTo(def, item, [], ctx), ctx);

/** Put a subtask in the trash and take it off its task. */
export async function trashSubtask(task: Stored, sub: any, ctx: Ctx): Promise<string | { id: string }> {
  const trash = await ctx.load("coachTrash");
  if (trash.length >= TRASH_MAX) return `The trash is full (${TRASH_MAX} items). Ask the owner to clear it in Settings → AI Coach.`;
  const entry: any = { id: `ct_${ctx.env.newId([])}_s${sub.id}`.slice(0, 60), ent: "subtask", item: sub, parent: task.item.id, at: ctx.env.nowIso, label: `${clip(sub.title, 80)} (subtask of ${clip(task.item.title, 60)})`, by: "Claude" };
  if (JSON.stringify(entry).length > TRASH_ITEM_MAX) return "That subtask is too large for the trash, so it can only be deleted in the app.";
  if (!(await ctx.write("coachTrash", [{ item: entry, baseRaw: null }]))) return CONFLICT;
  const next = { ...task.item, subtasks: subtasksOf(task.item).filter((s) => String(s.id) !== String(sub.id)), updatedAt: ctx.env.nowIso };
  if (!(await ctx.write("tasks", [{ item: next, baseRaw: task.raw }]))) { await ctx.write("coachTrash", [], [stored(entry)]); return CONFLICT; }
  return { id: entry.id };
}

export async function restoreObject(ref: unknown, ctx: Ctx): Promise<ToolResult> {
  const r = String(ref ?? "").trim(), { data } = ctx.env;
  const pm = /^pm:(\d+)$/.exec(r), nt = /^note:(\d+)$/.exec(r);
  if (pm) { await data.call("pm.recordRestore", { ids: [Number(pm[1])] }); return { text: `Project record #${pm[1]} is back.`, changed: { kind: "pm_record", id: pm[1], action: "restore" } }; }
  if (nt) {
    const v = await data.call("noteVersions.get", { id: Number(nt[1]) });
    let n: any = null; try { n = v?.raw ? JSON.parse(v.raw) : null; } catch { /* unreadable */ }
    if (!n || n.id == null) return err("That note isn't in the Notes trash any more.");
    if ((await ctx.items("notes")).some((x) => String(x.id) === String(n.id))) return err("That note is already back.");
    await ctx.write("notes", [{ item: n, baseRaw: null }]);
    return { text: `Note #${n.id} "${clip(n.title, 100)}" is back.`, changed: { kind: "note", id: String(n.id), action: "restore" } };
  }
  const trash = await ctx.load("coachTrash"), e = trash.find((s) => String(s.item.id) === r);
  if (!e) return err(`Nothing in the trash has the id "${clip(r, 60)}". See list_items type "trash".`);
  const t = e.item;
  if (t.ent === "subtask") {
    const task = (await ctx.load("tasks")).find((s) => String(s.item.id) === String(t.parent));
    if (!task) return err("The task that subtask belonged to is gone. Restore the task first.");
    const subs = subtasksOf(task.item);
    if (!subs.some((s) => String(s.id) === String(t.item.id) && s.title === t.item.title) && !(await ctx.write("tasks", [{ item: { ...task.item, subtasks: withIds(subs.concat(t.item)), updatedAt: ctx.env.nowIso }, baseRaw: task.raw }]))) return err(CONFLICT);
    await ctx.write("coachTrash", [], [e]);
    return { text: `Subtask "${clip(t.item.title, 100)}" is back on task #${t.parent}.`, changed: { kind: "task", id: String(t.parent), action: "restore" } };
  }
  const def = TYPES.find((d) => d.trash === t.ent && d.kind);
  if (!def) return err("That kind of item can only be put back in the app: Settings → AI Coach.");
  for (const x of [{ kind: def.kind!, item: t.item }, ...(Array.isArray(t.also) ? t.also : [])]) {
    if (!(await ctx.items(x.kind)).some((y) => String(y.id) === String(x.item.id)) && !(await ctx.write(x.kind, [{ item: x.item, baseRaw: null }]))) return err(CONFLICT);
  }
  if (Array.isArray(t.undo)) await cutPointers(t.undo, ctx, true);
  await ctx.write("coachTrash", [], [e]);
  const goals = def.type === "task" ? await goalsAfter([t.item], ctx) : [];
  return { text: lines(`Restored ${def.label} #${t.item.id} "${clip(t.label, 100)}".`, goals), changed: { kind: def.type, id: String(t.item.id), action: "restore" } };
}

// ─── what is kept in the app's own tables ──────────────────────────────────
interface Table {
  list(ctx: Ctx, where: any): Promise<any[]>;
  create(ctx: Ctx, f: any): Promise<{ id?: any; name: string } | Bad>;
  update(ctx: Ctx, cur: any, next: any, keys: Set<string>, input: any): Promise<string | null>;
}
const json = (v: unknown, d: any) => { if (v && typeof v === "object") return v; try { return v ? JSON.parse(String(v)) : d; } catch { return d; } };
const pick = (o: any, keys: Iterable<string>) => { const r: any = {}; for (const k of Array.from(keys)) if (o[k] !== undefined) r[k] = o[k]; return r; };
const iso = (v: any) => (v ? new Date(v).toISOString() : null);
const noUpdate = (what: string) => async () => `${what} can't be changed once saved.`;
export const TABLES: Record<string, Table> = {
  bookmark: {
    async list({ env }) {
      const out: any[] = [];
      for (let page = 1; page <= 30; page++) { const r = await env.data.call("bookmarks.list", { page, pageSize: 100 }); const rows: any[] = r?.bookmarks || r?.items || (Array.isArray(r) ? r : []); out.push(...rows); if (rows.length < 100) break; }
      return out.map((b) => ({ ...b, tags: json(b.tags, []), isRead: !!b.isRead, isFavorite: !!b.isFavorite }));
    },
    async create({ env }, f) {
      if (!f.url) return { error: "A bookmark needs a url." };
      const b = await env.data.call("bookmarks.create", pick({ ...f, title: f.title || undefined, color: f.color || undefined }, ["url", "title", "description", "tags", "notes", "color"]));
      if (f.isRead || f.isFavorite) await env.data.call("bookmarks.update", { id: b.id, ...pick(f, ["isRead", "isFavorite"]) });
      return { id: b.id, name: b.title || f.url };
    },
    async update({ env }, cur, next, keys) { await env.data.call("bookmarks.update", { id: cur.id, ...pick(next, keys) }); return null; },
  },
  bookmark_collection: {
    async list({ env }) { const l: any[] = (await env.data.call("bookmarks.collections.list")) || []; return Promise.all(l.map(async (c) => ({ ...c, bookmarkIds: (((await env.data.call("bookmarks.collections.getBookmarks", { collectionId: c.id })) || []) as any[]).map((b) => b.id) }))); },
    async create({ env }, f) {
      if (!f.name) return { error: "A collection needs a name." };
      const c = await env.data.call("bookmarks.collections.create", pick({ ...f, icon: f.icon || undefined, color: f.color || undefined }, ["name", "description", "icon", "color"]));
      for (const id of f.bookmarkIds || []) await env.data.call("bookmarks.collections.addBookmark", { collectionId: c.id, bookmarkId: id });
      return { id: c.id, name: f.name };
    },
    async update({ env }, cur, next, keys) {
      const own = pick(next, Array.from(keys).filter((k) => k !== "bookmarkIds"));
      if (Object.keys(own).length) await env.data.call("bookmarks.collections.update", { id: cur.id, ...own });
      const was = idSet(cur.bookmarkIds), is = idSet(next.bookmarkIds);
      for (const id of Array.from(is)) if (!was.has(id)) await env.data.call("bookmarks.collections.addBookmark", { collectionId: cur.id, bookmarkId: Number(id) });
      for (const id of Array.from(was)) if (!is.has(id)) await env.data.call("bookmarks.collections.removeBookmark", { collectionId: cur.id, bookmarkId: Number(id) });
      return null;
    },
  },
  time_entry: {
    async list({ env }, where) { const r: any[] = (where?.taskId != null ? await env.data.call("timeEntries.listForTask", { taskId: String(where.taskId) }) : await env.data.call("timeEntries.listRecent", { sinceDays: 365 })) || []; return r.map((x) => ({ ...x, startedAt: iso(x.startedAt), endedAt: iso(x.endedAt) })); },
    async create({ env }, f) {
      if (f.taskId == null || !f.durationMins) return { error: "Logging time needs task and minutes." };
      await env.data.call("timeEntries.add", { taskId: String(f.taskId), startedAt: f.startedAt ? localMoment(f.startedAt, env.tz) : new Date(new Date(env.nowIso).getTime() - f.durationMins * 60000).toISOString(), durationMins: f.durationMins, ...(f.note ? { note: f.note } : {}) });
      return { name: `${f.durationMins} minutes on task #${f.taskId}` };
    },
    update: noUpdate("A time entry"),
  },
  custom_field: {
    async list(ctx, where) {
      const projects = where?.projectId != null ? [where.projectId] : (await ctx.items("projects")).map((p) => p.id);
      const all = await Promise.all(projects.map((id) => ctx.env.data.call("customFields.listForProject", { projectId: String(id) })));
      return all.flat().map((f: any) => ({ ...f, projectId: Number.isFinite(Number(f.projectId)) ? Number(f.projectId) : f.projectId, options: json(f.options, []) }));
    },
    async create({ env }, f) { if (f.projectId == null || !f.name) return { error: "A custom field needs project and name." }; const r = await env.data.call("customFields.createField", { projectId: String(f.projectId), name: f.name, type: f.type || "text", ...(f.options?.length ? { options: f.options } : {}) }); return { id: r?.insertId, name: f.name }; },
    async update({ env }, cur, next, keys) { await env.data.call("customFields.updateField", { fieldId: cur.id, ...pick(next, keys) }); return null; },
  },
  automation: {
    async list({ env }) { return (((await env.data.call("automations.list")) || []) as any[]).map((r) => ({ ...r, enabled: !!r.enabled, triggerConfig: json(r.triggerConfig, {}), actionConfig: json(r.actionConfig, {}) })); },
    async create({ env }, f) { if (!f.name || !f.trigger || !f.action) return { error: "A rule needs name, trigger and action." }; await env.data.call("automations.create", { enabled: true, ...pick(f, ["name", "trigger", "triggerConfig", "action", "actionConfig", "enabled"]) }); return { name: f.name }; },
    async update({ env }, cur, next, keys) { await env.data.call("automations.update", { id: cur.id, ...pick(next, keys) }); return null; },
  },
  pm_record: {
    async list({ env }) { return ((await env.data.call("pm.bootstrap"))?.records || []) as any[]; },
    async create({ env }, f) { if (!f.kind) return { error: "A project record needs a kind." }; const r = await env.data.call("pm.recordUpsert", { projectKey: "", ...f, data: f.data || {} }); return { id: r.id, name: r.title || r.kind }; },
    async update({ env }, cur, next, keys) {
      const merged = keys.has("data") ? { ...(isObj(cur.data) ? cur.data : {}), ...next.data } : undefined;
      const r = await env.data.call("pm.recordUpsert", { id: Number(cur.id), projectKey: next.projectKey || "", kind: cur.kind, ...pick(next, Array.from(keys).filter((k) => k !== "data")), ...(merged ? { data: merged, baseRev: Number(cur.data?._rev) || 0 } : {}) });
      return r?.conflict ? CONFLICT : null;
    },
  },
  pm_person: {
    async list({ env }) { return ((await env.data.call("pm.bootstrap"))?.people || []).map((p: any) => ({ ...p, archived: !!p.archived })); },
    async create({ env }, f) { if (!f.name) return { error: "A person needs a name." }; const { archived: _a, ...v } = f; const p = await env.data.call("pm.peopleUpsert", v); return { id: p.id, name: p.name }; },
    async update({ env }, cur, next, keys) {
      const v = pick(next, Array.from(keys).filter((k) => k !== "archived"));
      if (Object.keys(v).length) await env.data.call("pm.peopleUpsert", { id: Number(cur.id), name: next.name, ...v });
      if (keys.has("archived")) await env.data.call("pm.peopleArchive", { id: Number(cur.id), archived: !!next.archived });
      return null;
    },
  },
};
/** "2026-12-11T09:30" on the owner's clock → a UTC moment. */
export function localMoment(v: string, tz?: string): string {
  const asUtc = new Date(`${v}:00Z`).getTime();
  if (!tz) return new Date(asUtc).toISOString();
  const wall = (t: number) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(t)).map((x) => [x.type, x.value])); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); };
  let t = asUtc - (wall(asUtc) - asUtc);
  t = asUtc - (wall(t) - t);
  return new Date(t).toISOString();
}

// ─── reading ───────────────────────────────────────────────────────────────
function shortValue(f: Field, v: any): string {
  if (v == null || v === "" || (Array.isArray(v) && !v.length)) return "";
  if (f.k === "refs") return `${v.length}`;
  if (f.k === "bool") return v ? "yes" : "no";
  if (Array.isArray(v)) return clip(v.join(", "), 80);
  return clip(typeof v === "object" ? JSON.stringify(v) : /^\d{4}-\d{2}-\d{2}T/.test(String(v)) ? String(v).slice(0, 10) : v, 80);
}
const isEmpty = (v: any) => v == null || v === "" || (Array.isArray(v) && !v.length) || (isObj(v) && !Object.values(v).some((x) => x !== "" && x != null && x !== false));
async function nameOf(to: string, id: unknown, ctx: Ctx): Promise<string> {
  if (to === "bookmark") return `#${id}`;
  const d = typeNamed(to), hit = (await listOf(to, ctx)).find((x) => String(x?.id) === String(id));
  return hit ? `#${id} ${clip(hit[d.title], 80)}` : `#${id} (gone)`;
}
/** Every field of an item that holds something, one line each (long text under its own heading). */
export async function describeItem(def: TypeDef, item: any, ctx: Ctx, skip: string[] = []): Promise<string[]> {
  const out: string[] = [], long: string[] = [], blank: string[] = [];
  for (const [key, f] of Object.entries(def.fields)) {
    if (skip.includes(key) || f.virtual) continue;
    const name = publicName(key, f);
    let v = item[key];
    if (f.k === "md") v = currentHtml(item, key, f) ? htmlToMd(currentHtml(item, key, f)) : f.html === "self" ? "" : v;
    if (f.k === "people") v = (item.assignees || []).map((id: any, i: number) => item.assigneeNames?.[i] || `member ${id}`);
    if (key === "bankId") v = v ? "yes" : "";
    if (key === "recurrenceRule" && v) v = parseRule(v);
    if (def.type === "event" && key === "start") v = v || item.time;
    if (isEmpty(v)) { if (f.k !== "ro") blank.push(name); continue; }
    if (f.k === "ref") v = await nameOf(f.to!, v, ctx);
    else if (f.k === "refs") { const all = await Promise.all((v as any[]).slice(0, 60).map((id) => nameOf(f.to!, id, ctx))); v = all.join("; ") + ((v as any[]).length > 60 ? `; and ${(v as any[]).length - 60} more` : ""); }
    else if (def.type === "sheet" && key === "rows") { const cols: any[] = item.columns || []; v = (v as any[]).map((r) => JSON.stringify({ id: r.id, cells: Object.fromEntries(cols.filter((c) => r.cells?.[c.id] != null && r.cells[c.id] !== "").map((c) => [c.name, r.cells[c.id]])) })).join("\n"); }
    else if (Array.isArray(v) && v.every((x) => typeof x !== "object")) v = v.join(", ");
    else if (typeof v === "object") v = Array.isArray(v) ? v.map((x) => JSON.stringify(x)).join("\n") : JSON.stringify(v);
    const s = String(v);
    if (s.includes("\n") || s.length > 300) long.push("", `${name}:`, s); else out.push(`${name}: ${s}`);
  }
  return [...out, ...(blank.length ? [`empty: ${blank.join(", ")}`] : []), ...long];
}
const cut = (s: string) => (s.length > OUT_MAX ? `${s.slice(0, OUT_MAX)}\n…(cut by LevelUp at ${OUT_MAX.toLocaleString("en-US")} characters)` : s);

export async function getObject(def: TypeDef, ref: unknown, ctx: Ctx): Promise<ToolResult> {
  const f = await findOne(def, ref, ctx);
  if ("error" in f) return err(f.error);
  const more: string[] = [], { item } = f, tasks = async (ok: (t: any) => boolean) => { const l = (await ctx.items("tasks")).filter(ok); return l.length ? ["", `tasks (${l.length}):`, ...l.slice(0, 60).map((t) => `- ${taskLine(t, ctx.env.today)}`), ...(l.length > 60 ? [`- and ${l.length - 60} more`] : [])] : []; };
  if (def.type === "project") more.push(...(await tasks((t) => String(t.projectId) === String(item.id) || (!t.projectId && t.project === item.name))));
  if (def.type === "cluster") { const ps = idSet(item.projectIds); more.push(...(await tasks((t) => String(t.clusterId) === String(item.id) || (t.projectId != null && ps.has(String(t.projectId)))))); }
  if (def.type === "goal") { const ids = idSet(item.linkedTaskIds); more.push(...(await tasks((t) => !ids.has(String(t.id)) && String(t.linkedGoalId) === String(item.id)))); }
  if (def.type === "bill") more.push("", `due: ${billDue(item, ctx.env.today)}${billPaidThrough(item) ? ` (paid through ${billPaidThrough(item)})` : ""}`);
  if (def.type === "event" && isOutside(item)) more.push("", "This event comes from an outside calendar: change it in the app.");
  return { text: cut([`${def.label} #${item.id} "${clip(item[def.title], 200)}"`, ...(await describeItem(def, item, ctx, [def.title])), ...more].join("\n")) };
}

const plural = (w: string) => (/[^aeiou]y$/.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`);
export async function listObjects(def: TypeDef, a: any, ctx: Ctx): Promise<ToolResult> {
  const where: Array<[string, Field, any]> = [];
  for (const name of Object.keys(isObj(a.where) ? a.where : {})) {
    const hit = fieldOf(def, name);
    if (!hit) return err(`A ${def.label} has no field "${clip(name, 40)}". Its fields: ${Object.entries(def.fields).map(([k, f]) => publicName(k, f)).join(", ")}.`);
    const [key, f] = hit, v = a.where[name];
    if (v === "" || v === null) { where.push([key, f, null]); continue; }
    if (f.k === "ref" || f.k === "refs") { const r = f.to === "bookmark" ? { item: { id: v } } : await one(f.to!, v, ctx); if ("error" in r) return err(r.error); where.push([key, f, r.item.id]); }
    else if (f.k === "day") { const d = parseDay(v, ctx.env.today); if (!d) return err(`Couldn't read the day "${clip(v, 40)}".`); where.push([key, f, d]); }
    else if (f.k === "bool") { const r = await parseValue(key, f, v, null, ctx); if ("error" in r) return err(r.error); where.push([key, f, r.v]); }
    else where.push([key, f, v]);
  }
  let list: any[] = def.kind ? await ctx.items(def.kind) : await TABLES[def.type].list(ctx, Object.fromEntries(where.map(([k, , v]) => [k, v])));
  list = list.filter((x) => x && x.id != null);
  for (const [key, f, v] of where) list = list.filter((x) => {
    const c = f.k === "people" ? x.assigneeNames : x[key];
    if (v === null) return isEmpty(c);
    if (f.k === "bool") return !!c === v;
    if (f.k === "day") return dayOf(c) === v;
    if (f.k === "num" || f.k === "int") return Number(c) === Number(v);
    if (f.k === "ref") return c != null && String(c) === String(v);
    if (Array.isArray(c)) return c.some((y) => String(y).toLowerCase() === String(v).toLowerCase());
    if (f.k === "pick" && !f.loose) return norm(c) === norm(v);
    return String(c ?? "").toLowerCase().includes(String(v).toLowerCase());
  });
  if (a.query) {
    const words = String(a.query).toLowerCase().split(/\s+/).filter(Boolean), keys = Object.entries(def.fields).filter(([, f]) => ["text", "md", "tags", "pick", "url"].includes(f.k));
    list = list.filter((x) => { const hay = keys.map(([k, f]) => (f.k === "md" ? htmlToMd(currentHtml(x, k, f) || x[k]) : Array.isArray(x[k]) ? x[k].join(" ") : x[k] ?? "")).join(" ").toLowerCase(); return words.every((w) => hay.includes(w)); });
  }
  const dayKey = def.day ? (fieldOf(def, def.day) || [def.day])[0] : "", dayIt = (x: any) => dayOf(/T\d/.test(String(x[dayKey] ?? "")) ? localDay(x[dayKey], ctx.env.tz) : x[dayKey]);
  for (const k of ["from", "to"] as const) {
    if (a[k] == null || a[k] === "") continue;
    if (!dayKey) return err(`A ${def.label} has no day to filter on.`);
    const d = parseDay(a[k], ctx.env.today);
    if (!d) return err(`Couldn't read ${k} "${clip(a[k], 40)}".`);
    list = list.filter((x) => { const c = dayIt(x); return !!c && (k === "from" ? c >= d : c <= d); });
  }
  const sort = norm(a.sort || "");
  if (sort && !["newest", "oldest", "name"].includes(sort)) return err("sort is newest, oldest or name.");
  if (sort === "name") list = [...list].sort((x, y) => String(x[def.title] ?? "").localeCompare(String(y[def.title] ?? "")));
  else if (sort) { const at = (x: any) => dayIt(x) || dayOf(x.createdAt); list = [...list].sort((x, y) => (sort === "newest" ? at(y).localeCompare(at(x)) : at(x).localeCompare(at(y)))); }
  const n = Math.max(1, Math.min(200, Math.floor(Number(a.limit) || 50))), from = Math.max(0, Math.floor(Number(a.offset) || 0));
  if (!list.length) return { text: `No ${def.label} matches.` };
  const rows = await Promise.all(list.slice(from, from + n).map(async (x) => {
    const bits = await Promise.all(def.line.map(async (name) => { const h = fieldOf(def, name); if (!h) return ""; const [key, f] = h, v = x[key]; if (isEmpty(v)) return ""; return `${name}: ${f.k === "ref" ? await nameOf(f.to!, v, ctx) : shortValue(f, v)}`; }));
    const extra = def.type === "bill" && x.active !== false ? [`due: ${billDue(x, ctx.env.today)}`] : [];
    return `- #${x.id} ${clip(x[def.title], 140) || "(untitled)"}${[...bits, ...extra].filter(Boolean).map((b) => ` · ${b}`).join("")}`;
  }));
  return { text: cut([`${list.length} ${list.length === 1 ? def.label : plural(def.label)}${list.length > n || from ? `, showing ${from + 1} to ${Math.min(from + n, list.length)}` : ""}:`, ...rows].join("\n")) };
}
export async function listTrash(ctx: Ctx): Promise<ToolResult> {
  const own = (await ctx.items("coachTrash")).map((t) => ({ id: t.id, what: t.ent, label: t.label, at: t.at }));
  const notes = (((await ctx.env.data.call("noteVersions.trash")) || []) as any[]).map((n) => ({ id: `note:${n.id}`, what: "note", label: n.title, at: iso(n.savedAt) }));
  const all = [...own, ...notes];
  return { text: all.length ? [`${all.length} in the trash (bring one back with restore_item):`, ...all.map((t) => `- ${t.id} · ${t.what} "${clip(t.label, 100)}"${t.at ? ` · deleted ${localDay(t.at, ctx.env.tz) || ""}` : ""}`)].join("\n") : "The trash is empty." };
}
export function fieldHow(f: Field): string {
  switch (f.k) {
    case "md": return "Markdown"; case "day": return "a day"; case "time": return "a time"; case "when": return "day and time"; case "int": return "whole number"; case "num": return "number"; case "bool": return "true / false";
    case "pick": return (f.of || []).length ? `${f.loose ? "such as" : "one of"} ${(f.of || []).join(", ")}` : "short text";
    case "tags": return "list"; case "ref": return `a ${typeNamed(f.to!).label}: id or name`; case "refs": return `list of ${typeNamed(f.to!).label} ids or names`; case "people": return "list of members"; case "color": return "colour"; case "icon": return "emoji"; case "url": return "web address"; case "json": return "structure"; case "ro": return "read only"; default: return "text";
  }
}
export function describeType(def: TypeDef): string {
  const rows = Object.entries(def.fields).map(([k, f]) => `- ${publicName(k, f)} (${fieldHow(f)}${f.createOnly ? ", only when creating" : ""})${f.d ? `: ${f.d}` : ""}`);
  return [`${def.type}: ${def.about}`, def.trash ? "Can be deleted into the trash and restored." : "Can't be deleted from here.", "Fields:", ...rows].join("\n");
}

// ─── the actions that are more than a field ────────────────────────────────
export async function logHabit(a: any, ctx: Ctx): Promise<ToolResult> {
  const def = typeNamed("habit"), f = await findOne(def, a.habit, ctx);
  if ("error" in f) return err(f.error);
  const { today } = ctx.env, day = a.date ? parseDay(a.date, today) : today, what = norm(a.action || "done");
  if (!day) return err(`Couldn't read the day "${clip(a.date, 40)}".`);
  if (day > today) return err("That day hasn't come yet.");
  if (!["done", "skip", "skipped", "clear", "undo"].includes(what)) return err("action is done, skip or clear.");
  const h: any = { ...f.item }, off = (l: any) => (Array.isArray(l) ? l : []).filter((d: any) => d !== day);
  h.completedDates = off(h.completedDates); h.skippedDates = off(h.skippedDates);
  if (what === "done") h.completedDates.push(day); else if (what.startsWith("skip")) h.skippedDates.push(day);
  if (day === today) { h.doneToday = what === "done"; h.skippedToday = what.startsWith("skip"); }
  h.streak = habitStreak(h, today);
  if (!(await ctx.write("habits", [{ item: h, baseRaw: f.raw }]))) return err(CONFLICT);
  return { text: `"${clip(h.title, 100)}" on ${day}: ${what === "done" ? "done" : what.startsWith("skip") ? "skipped" : "cleared"}. Streak: ${h.streak}.`, changed: { kind: "habit", id: String(h.id), action: "log" } };
}
export async function goalCheckin(a: any, ctx: Ctx): Promise<ToolResult> {
  const f = await findOne(typeNamed("goal"), a.goal, ctx), { env } = ctx;
  if ("error" in f) return err(f.error);
  const progress = S(a.progress_note, 10000).trim();
  if (!progress) return err("progress_note says what moved.");
  const g: any = { ...f.item }, pct = a.percent == null || a.percent === "" ? Number(g.pct) || 0 : Number(a.percent);
  if (!Number.isInteger(pct) || pct < 0 || pct > 100) return err("percent is 0 to 100.");
  const blockers = S(a.blockers, 10000), nextUp = S(a.next, 10000);
  g.checkIns = [...(g.checkIns || []), { date: new Date(env.nowIso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: env.tz || undefined }), progress, blockers, next: nextUp, pct }];
  if (pct !== g.pct) g.pctManual = true;
  g.pct = pct; g.lastTouchedAt = env.nowIso; g.pctHistory = [...(g.pctHistory || []), { ts: new Date(env.nowIso).getTime(), pct }].slice(-30);
  const j = { id: env.newId((await ctx.items("journal")).map((x) => x.id)), type: "goal-checkin", title: `Goal Check-in: ${g.title}`, date: env.today, body: `## Progress\n${progress}${blockers ? `\n\n## Blockers\n${blockers}` : ""}${nextUp ? `\n\n## Next\n${nextUp}` : ""}`, tags: ["goal", "check-in"], mood: "", energy: "", createdAt: env.nowIso, createdBy: env.userName };
  if (!(await ctx.write("goals", [{ item: g, baseRaw: f.raw }]))) return err(CONFLICT);
  await ctx.write("journal", [{ item: j, baseRaw: null }]);
  return { text: `Checked in on "${clip(g.title, 100)}": ${pct}%. The check-in is also journal entry #${j.id}.`, changed: { kind: "goal", id: String(g.id), action: "checkin" } };
}
/** finBillMarkPaid: link the bank's charge if it is in, else mark paid; log a payment only with no bank link. */
export async function payBill(a: any, ctx: Ctx): Promise<ToolResult> {
  const f = await findOne(typeNamed("bill"), a.bill, ctx), { env } = ctx, { today } = env;
  if ("error" in f) return err(f.error);
  const b: any = { ...f.item }, due = billDue(b, today), from = addDays(due, -billWindow(b)), w = (s: unknown) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const txs = await ctx.load("fin.transactions"), cats = await ctx.items("fin.categories"), accounts = await ctx.items("fin.accounts");
  const transfer = new Set(cats.filter((c) => c.kind === "transfer").map((c) => String(c.id)));
  const match = (t: any) => {
    if (!((t.amount || 0) < 0) || transfer.has(String(t.catId))) return false;
    if (t.recurringBillId && String(t.recurringBillId) === String(b.id)) return true;
    const bn = w(b.name), pn = w(t.payee), mt = w(b.matchText);
    if (mt) return pn.includes(mt);
    if (!bn || !pn || !(pn.includes(bn) || bn.includes(pn))) return false;
    const plan = Number(b.amount) || 0;
    return plan <= 0 || Math.abs(Math.abs(t.amount) - plan) <= Math.max(10, plan * 0.4);
  };
  const charge = txs.filter((s) => String(s.item.date || "") >= from && String(s.item.date || "") <= today && match(s.item) && (!s.item.recurringBillId || String(s.item.recurringBillId) === String(b.id)) && (!s.item.billPaidDue || s.item.billPaidDue === due)).sort((x, y) => String(y.item.date).localeCompare(String(x.item.date)))[0];
  const acct = b.accountId ? accounts.find((x) => String(x.id) === String(b.accountId)) : null, banked = acct ? !!acct.bankId : accounts.some((x) => x.bankId);
  billSetPaid(b, due);
  if (!(await ctx.write("fin.bills", [{ item: b, baseRaw: f.raw }]))) return err(CONFLICT);
  let how = "No transaction was added: the bank's charge is matched when it comes in.";
  if (charge) { await ctx.write("fin.transactions", [{ item: { ...charge.item, recurringBillId: b.id, billPaidDue: due }, baseRaw: charge.raw }]); how = `Linked to the bank charge of ${charge.item.date} (${charge.item.amount}).`; }
  else if (!banked) { const id = String(env.newId(txs.map((s) => s.item.id))); await ctx.write("fin.transactions", [{ item: { id, date: today, payee: b.name, catId: b.catId, accountId: b.accountId || null, notes: "Bill payment", amount: -Math.abs(Number(b.amount) || 0), recurringBillId: b.id }, baseRaw: null }]); how = `Logged as transaction #${id}.`; }
  return { text: `Marked "${clip(b.name, 80)}" paid for ${due}. ${how} This is a record in LevelUp: no money moved. Next due ${billDue(b, today)}.`, changed: { kind: "bill", id: String(b.id), action: "pay" } };
}
export async function trackTime(a: any, ctx: Ctx): Promise<ToolResult> {
  const what = norm(a.action || "status"), { data } = ctx.env, running = async () => { const r = await data.call("timeEntries.running"); return r ? `The timer is running on task ${await nameOf("task", r.taskId, ctx)} since ${iso(r.startedAt)}.` : "No timer is running."; };
  if (what === "status") return { text: await running() };
  if (what === "start") { const f = await findOne(TASK, a.task, ctx); if ("error" in f) return err(f.error); await data.call("timeEntries.start", { taskId: String(f.item.id) }); return { text: `Timer started on task #${f.item.id} "${clip(f.item.title, 100)}" (any other timer was stopped).`, changed: { kind: "time_entry", id: String(f.item.id), action: "start" } }; }
  if (what === "stop") { const was = await data.call("timeEntries.running"); if (!was) return err("No timer is running."); await data.call("timeEntries.stop", { ...(a.note ? { note: S(a.note, 2000) } : {}) }); return { text: `Timer stopped on task ${await nameOf("task", was.taskId, ctx)}.`, changed: { kind: "time_entry", id: String(was.taskId), action: "stop" } }; }
  return err("action is start, stop or status. To log past time, create a time_entry.");
}
export const typeNames = TYPES.map((t) => t.type);
export const badType = (v: unknown) => `"${clip(v, 40)}" isn't something LevelUp keeps. Types: ${typeNames.join(", ")}.`;
export { typeOf };
