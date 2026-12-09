/**
 * Fix sharing (build -315).
 *
 * Since -273 a shared project, program, mind map, sheet, deck or report is
 * visible to a teammate only when it names them by ACCOUNT ID (`assignees` /
 * `primaryAssigneeId`). Items shared before that carry only a name
 * (`assignedTo`, or the older `assignee`), so they are visible to nobody but
 * their owner until the owner re-saves them in the editor.
 *
 * This works out, per item, what the owner's one-time "Fix sharing" pass
 * would do: a name that belongs to exactly one account of the workspace (by
 * display name or email, case-blind) becomes that account's id; a name that
 * matches nobody, or more than one account, is left alone and reported.
 * Items that already carry ids are never touched. Tasks and notes are not
 * handled here: the owner's save already records the account behind a
 * unique name for them (_stampAssigneeId).
 *
 * Pure: no database. The router reads and writes the rows.
 */

export type SharingPerson = { id: number; name?: string | null; email?: string | null };
export type SharingKind = "projects" | "programs" | "mindmaps" | "sheets" | "decks" | "reports";
export const SHARING_KINDS: SharingKind[] = ["projects", "programs", "mindmaps", "sheets", "decks", "reports"];

export type SharingFix = { kind: SharingKind; ownerId: number; itemId: string; title: string; name: string; toId: number; toName: string };
export type SharingSkip = { kind: SharingKind; ownerId: number; itemId: string; title: string; name: string; reason: "no_account" | "ambiguous" };

const key = (s: unknown) => String(s ?? "").trim().toLowerCase();

/** name/email (lower case) → the ids claiming it. */
export function sharingIndex(people: SharingPerson[]): Map<string, number[]> {
  const idx = new Map<string, number[]>();
  const add = (k: string, id: number) => {
    if (!k) return;
    const l = idx.get(k) ?? [];
    if (!l.includes(id)) l.push(id);
    idx.set(k, l);
  };
  for (const p of people) {
    if (!p || !Number.isFinite(Number(p.id))) continue;
    add(key(p.name), Number(p.id));
    add(key(p.email), Number(p.id));
  }
  return idx;
}

function hasIds(item: any): boolean {
  if (item && item.primaryAssigneeId != null && Number.isFinite(Number(item.primaryAssigneeId)) && Number(item.primaryAssigneeId) > 0) return true;
  return !!item && Array.isArray(item.assignees) && item.assignees.some((x: any) => Number.isFinite(Number(x)) && Number(x) > 0);
}

function namesOf(item: any): string[] {
  const raw = item?.assignedTo ?? item?.assignee;
  const list = Array.isArray(raw) ? raw : [raw];
  const out: string[] = [];
  for (const v of list) {
    const s = typeof v === "string" ? v.trim() : "";
    if (s && !out.some((x) => key(x) === key(s))) out.push(s.slice(0, 200));
  }
  return out;
}

function titleOf(item: any): string {
  return String(item?.name || item?.title || "Untitled").slice(0, 120);
}

/**
 * Plan (and, on a copy, apply) the fix for one owner's list of one kind.
 * Returns the new list only when something changed.
 */
export function planSharingFix(
  kind: SharingKind,
  ownerId: number,
  list: unknown,
  people: SharingPerson[],
  idx: Map<string, number[]> = sharingIndex(people),
): { fixes: SharingFix[]; skips: SharingSkip[]; next: any[] | null } {
  const fixes: SharingFix[] = [];
  const skips: SharingSkip[] = [];
  if (!Array.isArray(list)) return { fixes, skips, next: null };
  const byId = new Map(people.map((p) => [Number(p.id), p]));
  let changed = false;
  const next = list.map((item: any) => {
    if (!item || typeof item !== "object" || hasIds(item)) return item;
    const names = namesOf(item);
    if (!names.length) return item;
    const ids: number[] = [];
    const idNames: string[] = [];
    const mine: SharingFix[] = [];
    let blocked = false;
    for (const n of names) {
      const hit = idx.get(key(n)) ?? [];
      const base = { kind, ownerId, itemId: String(item.id ?? ""), title: titleOf(item), name: n };
      if (hit.length !== 1) { skips.push({ ...base, reason: hit.length ? "ambiguous" : "no_account" }); blocked = true; continue; }
      const id = hit[0];
      if (id === ownerId) continue; // names the owner: nothing to share
      const toName = String(byId.get(id)?.name || n);
      if (!ids.includes(id)) { ids.push(id); idNames.push(toName); }
      mine.push({ ...base, toId: id, toName });
    }
    // All or nothing per item: half-converting a list of names would leave the
    // unresolved person silently dropped from the id list.
    if (blocked || !ids.length) return item;
    fixes.push(...mine);
    changed = true;
    return { ...item, assignees: ids, assigneeNames: idNames, primaryAssigneeId: ids[0], assignedTo: idNames[0] };
  });
  return { fixes, skips, next: changed ? next : null };
}

/** Reports live in prefs.savedReports. Returns the new prefs object only when changed. */
export function planReportsFix(ownerId: number, prefs: any, people: SharingPerson[], idx?: Map<string, number[]>) {
  const list = prefs && typeof prefs === "object" ? prefs.savedReports : null;
  const r = planSharingFix("reports", ownerId, list, people, idx);
  return { fixes: r.fixes, skips: r.skips, nextPrefs: r.next ? { ...prefs, savedReports: r.next } : null };
}
