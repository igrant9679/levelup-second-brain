/** Tests only: an account in memory with the store's contract (all-or-nothing writes, refused when the base changed). */
import type { DataKind, McpData, Stored, ToolEnv } from "./_core/mcpTools";

export const TODAY = "2026-12-11"; // a Friday
const same = (a: unknown, b: unknown) => String(a) === String(b);

export function memory(seed: Partial<Record<DataKind, any[]>> = {}, calls: Record<string, (input: any) => any> = {}) {
  const maps = new Map<DataKind, Map<string, string>>();
  const of = (k: DataKind) => { let m = maps.get(k); if (!m) { m = new Map((seed[k] || []).map((x) => [String(x.id), JSON.stringify(x)])); maps.set(k, m); } return m; };
  const called: Array<{ path: string; input: any }> = [];
  const data: McpData = {
    async read(kind) { return Array.from(of(kind).values()).map((raw): Stored => ({ item: JSON.parse(raw), raw })); },
    async write(kind, items, deletes = []) {
      const m = of(kind);
      const conflicts = [...items.filter((i) => (m.get(String(i.item.id)) ?? null) !== i.baseRaw).map((i) => String(i.item.id)), ...deletes.filter((d) => m.get(String(d.item.id)) !== d.raw).map((d) => String(d.item.id))];
      if (!conflicts.length) { for (const i of items) m.set(String(i.item.id), JSON.stringify(i.item)); for (const d of deletes) m.delete(String(d.item.id)); }
      return { conflicts };
    },
    async members() { return [{ id: 1, name: "Owner" }, { id: 2, name: "Robin Vale" }]; },
    async call(path, input) { called.push({ path, input }); return calls[path] ? calls[path](input) : []; },
  };
  let n = 1000;
  const env = (): ToolEnv => ({ today: TODAY, tz: "America/New_York", nowIso: "2026-12-11T15:00:00.000Z", userName: "Owner", data, newId: () => ++n });
  return {
    data, env, called,
    all: (k: DataKind): any[] => Array.from(of(k).values()).map((r) => JSON.parse(r)),
    get: (k: DataKind, id: unknown): any => { const r = of(k).get(String(id)); return r ? JSON.parse(r) : undefined; },
    find: (k: DataKind, field: string, v: unknown): any => Array.from(of(k).values()).map((r) => JSON.parse(r)).find((x) => same(x[field], v)),
    set: (k: DataKind, item: any) => of(k).set(String(item.id), JSON.stringify(item)),
    get tasks() { return of("tasks"); }, get notes() { return of("notes"); }, get goals() { return Array.from(of("goals").values()).map((r) => JSON.parse(r)); },
  };
}
export const task = (o: any) => ({ priority: "Medium", status: "Not Started", subtasks: [], tags: [], ...o });
