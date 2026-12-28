import { eq, and, ne, isNull, asc, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { getDb } from "../db";
import { userAppData, tasksTable, notesTable, ideasTable, externalTasks, users, systemSettings } from "../../drizzle/schema";
import { protectedProcedure, adminProcedure, router } from "../_core/trpc";
import { recordNoteVersion, versionFromRaw, type VersionInput } from "../_core/noteVersions";
import { SHARE_KINDS, isShareKind, newShare, diffShareLists, noticeNewShares, addedShareIds, type NewShare } from "../_core/shareNotice";
import { noteTaskChange, noteNewAssignees, moveTaskThread } from "../_core/chatEvents";

/**
 * Full visibility ("see every member's items") in the shared-workspace read
 * endpoints is reserved for the WORKSPACE OWNER — the configured OWNER_OPEN_ID
 * account or, failing that, the first registered user (same rule as the
 * auth.me owner-promotion). Plain admins keep their edit/take-ownership powers
 * but only SEE items actually assigned to them — otherwise inviting a teammate
 * as Admin exposed the owner's entire workspace (tasks/notes/projects/…) as
 * "shared with them". Min-user-id lookup cached ~60s.
 */
let _minUserIdCache: { id: number | null; at: number } | null = null;
/**
 * Per-item share permission. `shareMode` on an item is 'view' | 'edit';
 * absent = legacy default, which preserves pre-permissions behaviour:
 * notes were view-only for recipients, sheets/decks were co-editable.
 * `shareAll: true` additionally makes the item visible to every workspace
 * member (not just assignees). Admins and the item's owner are never
 * limited by shareMode.
 */
function effShareMode(p: any, dflt: 'view' | 'edit'): 'view' | 'edit' {
  return (p && (p.shareMode === 'view' || p.shareMode === 'edit')) ? p.shareMode : dflt;
}

export async function isOwnerCtxUser(user: { id: number; openId?: string | null }): Promise<boolean> {
  // Multi-workspace (-278): the owner is whoever the member's WORKSPACE names
  // (workspaces.ownerUserId). The rule below — the OWNER_OPEN_ID account, else
  // the first account — only still decides for user objects that predate the
  // workspace model (older unit tests); see _core/workspace.ts.
  try {
    const { workspaceOwnerVerdict } = await import("../_core/workspace");
    const v = await workspaceOwnerVerdict(user as any);
    if (v !== null) return v;
  } catch { return false; }
  try {
    const { ENV } = await import("../_core/env");
    if (ENV.ownerOpenId && user.openId === ENV.ownerOpenId) return true;
  } catch {}
  const now = Date.now();
  if (!_minUserIdCache || now - _minUserIdCache.at > 60000) {
    let id: number | null = null;
    try {
      const db = await getDb();
      if (db) {
        // tenancy: legacy rule — reached only for user objects that predate workspaces (vitest)
        const first = await db.select({ id: users.id }).from(users).orderBy(asc(users.id)).limit(1);
        id = first.length ? first[0].id : null;
      }
    } catch {}
    _minUserIdCache = { id, at: now };
  }
  return _minUserIdCache.id != null && user.id === _minUserIdCache.id;
}

/**
 * The people the caller may see or name: the members of their workspace. In
 * the tests' no-workspace mode it is every account, through the same helper
 * as before workspaces existed.
 */
export async function _people(user: any): Promise<Array<{ id: number; name: string | null; email: string | null; role: string }>> {
  const dbm: any = await import("../db");
  const { wsIdOf } = await import("../_core/workspace");
  const w = await wsIdOf(user);
  return w === null ? dbm.adminListAllUsers() : dbm.listWorkspaceUsers(user);
}
/** The member ids of the caller's workspace (null = tests that predate workspaces). */
async function _scope(user: any): Promise<number[] | null> {
  return (await import("../_core/workspace")).scopeIds(user);
}
/**
 * Atlas (CommunityForce HR + finance) belongs to the OWNER of a workspace that
 * has the `atlas` feature (-253, -278) — today only the original workspace.
 */
export async function _atlasAllowed(user: any): Promise<boolean> {
  if (!(await isOwnerCtxUser(user))) return false;
  return (await import("../_core/workspace")).hasFeature(user, "atlas");
}

// system_settings row holding the owner-published starter layout for new
// teammates. See setTeamStarterPreset / getTeamStarterPreset at the bottom.
const TEAM_PRESET_KEY = 'teamStarterPreset';

// Keys that can be saved/loaded
const DATA_KEYS =['projects', 'goals', 'journal', 'habits', 'contacts', 'teams', 'prefs', 'calEvents', 'clusters', 'programs', 'opportunities', 'atlas', 'atlasAnnotations', 'mindmaps', 'sheets', 'decks', 'finance', 'calGrid', 'aiChat', 'coachTrash'] as const;
/** Largest list a whole-data save accepts (mediumtext holds 16 MB). */
const SAVE_MAX = 16_000_000;
type DataKey = typeof DATA_KEYS[number];

// Truncate a value to a column's max length (defensive against varchar overflow).
function _col(v: unknown, max: number): string | null {
  if (v == null) return null;
  const s = String(v);
  return s.length > max ? s.slice(0, max) : s;
}

/**
 * Mirror the `tasks` JSON array into the relational `tasks` table for one user.
 * Delete-all + re-insert keeps it a faithful copy of the blob. Returns the row
 * count, or undefined if the input wasn't a usable JSON array.
 */
// Team-visibility (migration 0045): resolve the legacy createdBy/assignedTo
// NAME strings to stable userIds. Cached ~60s so we don't re-query users on
// every save. Empty map on failure → ids fall back to null/owner (harmless).
// F12: WRITE-TIME ONLY — used when an item's owner saves their own items
// (the `assigneeId` stamp in _taskRow, legacy reassignments by the owner).
// No read or permission check may consult it: names and emails are
// unverified and editable, so a match proves nothing about who someone is.
// Multi-workspace (-278): ONE MAP PER WORKSPACE. A name or email only ever
// resolves to a member of the saver's own workspace — the same name in
// another company is somebody else and must never be stamped as an assignee.
const _uidMapCache = new Map<string, { map: Map<string, number>; at: number }>();
/** Drop the cached maps (a name or email just changed). */
export function _invalidateUserIdMap(): void { _uidMapCache.clear(); }
export async function _resolveUserIdMap(user?: { id: number; workspaceId?: number | null } | null): Promise<Map<string, number>> {
  const now = Date.now();
  const { wsIdOf } = await import("../_core/workspace");
  // no user: only the tests that predate workspaces call it that way
  const w = user ? await wsIdOf(user as any) : (process.env.VITEST ? null : 0);
  const cacheKey = String(w);
  const hit = _uidMapCache.get(cacheKey);
  if (hit && now - hit.at < 60000) return hit.map;
  const map = new Map<string, number>();
  try {
    const dbm: any = await import("../db");
    const users: any[] = w === null ? await dbm.adminListAllUsers() : (w ? await dbm.listWorkspaceUsers({ id: user!.id, workspaceId: w }) : []);
    // Display names are NOT unique. Two accounts named "Idris Grant" (the
    // owner and the demo account) once made this last-writer-wins map stamp
    // the owner's tasks with the demo account as assignee, so 71 personal
    // tasks showed up in the demo account's "Shared & delegated" section.
    // An ambiguous name must resolve to NOTHING; emails stay unique.
    // F12: names and emails share one key space — a display name typed to
    // equal another account's email (or two emails differing only in case)
    // is just as ambiguous, so ANY key claimed by two accounts is dropped.
    const owners = new Map<string, Set<number>>();
    const claim = (k: string, id: number) => { if (!k) return; const s = owners.get(k) ?? new Set<number>(); s.add(id); owners.set(k, s); };
    for (const u of users) {
      claim(u.name ? String(u.name).trim().toLowerCase() : "", u.id);
      claim(u.email ? String(u.email).trim().toLowerCase() : "", u.id);
    }
    owners.forEach((ids, k) => { if (ids.size === 1) map.set(k, ids.values().next().value as number); });
  } catch { /* leave empty — ids stay null, no harm */ }
  _uidMapCache.set(cacheKey, { map, at: now });
  return map;
}

/**
 * "Everybody else in my workspace" as a WHERE condition on a per-user table
 * (multi-workspace, -278). The shared-with-me readers and the owner's team
 * tools used to say "userId != me", which is every account on the platform.
 */
export async function _othersCond(table: any, user: { id: number; workspaceId?: number | null }): Promise<any> {
  const { scopeIds } = await import("../_core/workspace");
  const scope = await scopeIds(user as any);
  if (scope === null) return ne(table.userId, user.id); // tests that predate workspaces
  const others = scope.filter((id) => id !== user.id);
  return others.length ? inArray(table.userId, others) : sql`1 = 0`;
}

/**
 * The strings under which the current user may be named as `assignedTo` on a
 * blob-stored item: their email, and their display name ONLY when no other
 * account shares it.
 *
 * F12 (audit 2026-10-25): display name and email are unverified and the user
 * can change both, so these strings NEVER grant access to another member's
 * item any more. This is used only to sort the caller's OWN items into
 * "delegated to someone else" vs not (display of data they already own).
 */
export function _myAssigneeKeys(
  users: Array<{ id: number; name?: string | null; email?: string | null }>,
  me: { name?: string | null; email?: string | null } | undefined
): string[] {
  const out: string[] = [];
  if (!me) return out;
  const email = me.email ? String(me.email).trim().toLowerCase() : "";
  if (email) out.push(email);
  const name = me.name ? String(me.name).trim().toLowerCase() : "";
  if (name) {
    const shared = users.filter((u) => u.name && String(u.name).trim().toLowerCase() === name).length;
    if (shared <= 1) out.push(name);
  }
  return out;
}

/**
 * F12 — the ONE access rule for a blob/JSON item: is `userId` named on it by
 * numeric id (the `assignees` id list or `primaryAssigneeId`)? A display name
 * or email (`assignedTo`, `assignee`) never counts: both are unverified and
 * editable, so a member could rename themself to match someone else's
 * assignment string.
 */
export function _idAssigned(p: any, userId: number): boolean {
  if (!p || !Number.isFinite(userId)) return false;
  if (Array.isArray(p.assignees) && p.assignees.some((x: any) => Number(x) === userId)) return true;
  return p.primaryAssigneeId != null && Number(p.primaryAssigneeId) === userId;
}
/**
 * -339: sharing a project shares what is in it. The projects shared with `user`, per owner:
 * projects that name them by id, and every project of a portfolio (program) that names them
 * by id. Other members' items only (my own come through my own data). The workspace owner
 * sees everything anyway and never needs this.
 * -344: a cluster that names them shares its projects the same way. `src` (optional) records,
 * per "owner:projectId", whether a project came through a portfolio or a cluster.
 */
export async function _sharedProjectIds(db: any, user: { id: number }, src?: Map<string, { portfolio?: boolean; cluster?: string }>): Promise<Map<number, Set<string>>> {
  const out = new Map<number, Set<string>>();
  const add = (uid: number, pid: any) => {
    if (pid == null || pid === '') return;
    let s = out.get(uid);
    if (!s) out.set(uid, (s = new Set()));
    s.add(String(pid));
  };
  const scope = await _scope(user);
  const note = (uid: number, pid: any, how: { portfolio?: boolean; cluster?: string }) => {
    if (!src || pid == null || pid === '') return;
    const k = uid + ':' + String(pid);
    src.set(k, { ...(src.get(k) || {}), ...how });
  };
  for (const col of ['projects', 'programs', 'clusters']) {
    for (const r of await _allParsedBlobs(db, col, [], scope)) {
      if (r.userId === user.id || !Array.isArray(r.value)) continue;
      for (const p of r.value) {
        if (!p || !_idAssigned(p, user.id)) continue;
        if (col === 'projects') add(r.userId, p.id);
        else if (Array.isArray(p.projectIds)) p.projectIds.forEach((pid: any) => {
          add(r.userId, pid);
          note(r.userId, pid, col === 'programs' ? { portfolio: true } : { cluster: String(p.id) });
        });
      }
    }
  }
  return out;
}
/**
 * -344: the clusters shared with `user`, per owner (cluster id → cluster): clusters of other
 * members that name them by id. A shared cluster shares its projects (through
 * _sharedProjectIds) and the tasks filed in it directly (clusterId), with their subtasks.
 */
export async function _sharedClusters(db: any, user: { id: number }): Promise<Map<number, Map<string, any>>> {
  const out = new Map<number, Map<string, any>>();
  for (const r of await _allParsedBlobs(db, 'clusters', [], await _scope(user))) {
    if (r.userId === user.id || !Array.isArray(r.value)) continue;
    for (const c of r.value) {
      if (!c || c.id == null || !_idAssigned(c, user.id)) continue;
      let m = out.get(r.userId);
      if (!m) out.set(r.userId, (m = new Map()));
      m.set(String(c.id), c);
    }
  }
  return out;
}
/** -339: the shared project (id) an owner's task or note belongs to, or null. */
export function _sharedProjectOf(shared: Map<number, Set<string>>, ownerId: number, item: any): string | null {
  const s = shared.get(Number(ownerId));
  if (!s || !item) return null;
  const ids = [item.projectId, ...(Array.isArray(item.linkedProjectIds) ? item.linkedProjectIds : [])];
  for (const id of ids) if (id != null && id !== '' && s.has(String(id))) return String(id);
  return null;
}
/**
 * -339: the task or note rows of others that `user` gets through a shared project, with the
 * project each one came through. Subtasks go with their parent task.
 */
export function _rowsViaSharedProjects(rows: any[], shared: Map<number, Set<string>>): Map<any, string> {
  if (!shared.size) return new Map<any, string>();
  return _rowsVia(rows, (ownerId, t) => _sharedProjectOf(shared, ownerId, t));
}
/** -344: the task rows of others that `user` gets through a shared cluster (filed in it by clusterId), with the cluster id. */
export function _rowsViaSharedClusters(rows: any[], clusters: Map<number, Map<string, any>>): Map<any, string> {
  if (!clusters.size) return new Map<any, string>();
  return _rowsVia(rows, (ownerId, t) => {
    const m = clusters.get(Number(ownerId));
    return m && t && t.clusterId != null && t.clusterId !== '' && m.has(String(t.clusterId)) ? String(t.clusterId) : null;
  });
}
function _rowsVia(rows: any[], pick: (ownerId: number, item: any) => string | null): Map<any, string> {
  const via = new Map<any, string>();
  const byKey = new Map<string, string>();
  for (const r of rows) {
    let t: any = null;
    try { t = JSON.parse(r.raw || '{}'); } catch { continue; }
    const p = pick(r.userId, t);
    if (p) { via.set(r, p); if (r.taskId != null) byKey.set(r.userId + ':' + r.taskId, p); }
  }
  // Subtasks (any depth) of a task that came through a project.
  for (let changed = true, round = 0; changed && round < 8; round++) {
    changed = false;
    for (const r of rows) {
      if (via.has(r) || r.parentTaskId == null) continue;
      const p = byKey.get(r.userId + ':' + r.parentTaskId);
      if (p) { via.set(r, p); if (r.taskId != null) byKey.set(r.userId + ':' + r.taskId, p); changed = true; }
    }
  }
  return via;
}
/** -339: is this task/note row in a project shared with `user`? (for the shared writes) */
async function _rowInSharedProject(db: any, user: { id: number }, row: any, table: any, maps?: { shared: Map<number, Set<string>>; clusters: Map<number, Map<string, any>> }): Promise<boolean> {
  const shared = maps ? maps.shared : await _sharedProjectIds(db, user);
  const clusters = maps ? maps.clusters : await _sharedClusters(db, user); // -344: and a task filed in a shared cluster
  if (!shared.has(Number(row.userId)) && !clusters.has(Number(row.userId))) return false;
  const inShare = (r: any) => _rowsViaSharedProjects([r], shared).has(r) || _rowsViaSharedClusters([r], clusters).has(r);
  if (inShare(row)) return true;
  // a subtask: walk up to its top task (same owner)
  let cur = row;
  for (let i = 0; i < 8 && cur && cur.parentTaskId != null; i++) {
    const [parent] = await db.select().from(table).where(and(eq(table.userId, row.userId), eq(table.taskId, cur.parentTaskId))).limit(1);
    if (!parent) return false;
    if (inShare(parent)) return true;
    cur = parent;
  }
  return false;
}
/**
 * -354: which of these task rows can `user` see? The same rule as sharedTasksForMe and the shared
 * writes: their own, assigned to them by account id, in a project / program / cluster shared with
 * them, or, for the workspace owner, any member's. Another workspace's row never.
 */
export async function visibleTaskRows(db: any, user: any, rows: any[]): Promise<Set<any>> {
  const out = new Set<any>();
  if (!rows.length) return out;
  const { sameWorkspace } = await import("../_core/workspace");
  const owner = await isOwnerCtxUser(user);
  const same = new Map<number, boolean>();
  let maps: { shared: Map<number, Set<string>>; clusters: Map<number, Map<string, any>> } | null = null;
  for (const r of rows) {
    const o = Number(r.userId);
    if (o === Number(user.id)) { out.add(r); continue; }
    if (!same.has(o)) same.set(o, await sameWorkspace(user, o));
    if (!same.get(o)) continue;
    if (owner || _taskAssignedTo(r, user.id)) { out.add(r); continue; }
    if (!maps) maps = { shared: await _sharedProjectIds(db, user), clusters: await _sharedClusters(db, user) };
    if (await _rowInSharedProject(db, user, r, tasksTable, maps)) out.add(r);
  }
  return out;
}
/** Does the item carry any id-based assignment at all? */
function _hasIdAssignment(p: any): boolean {
  return !!p && (Array.isArray(p.assignees) || p.primaryAssigneeId != null);
}

/**
 * Is this task (or note) row assigned to `userId`? Numeric ids only (F12):
 *   1. the item's own JSON `assignees` / `primaryAssigneeId`;
 *   2. for a LEGACY item that carries no id list at all, the relational
 *      `assigneeId` column — which is written only on the ITEM OWNER's own
 *      save (`_taskRow`), where the owner's own legacy `assignedTo` string is
 *      resolved once (unique display name or email → id). That is the owner
 *      choosing the assignment; a read never matches a string itself.
 * When the JSON has an id list, the column is ignored (a stale stamp from a
 * name collision once handed one user's tasks to another account, -198).
 * The third parameter is accepted and ignored (old callers passed a
 * name → id map).
 */
export function _taskAssignedTo(row: { raw?: string | null; assigneeId?: number | null }, userId: number, _unused?: unknown): boolean {
  let t: any;
  try { t = JSON.parse(row.raw || '{}') || {}; } catch { return false; }
  if (_idAssigned(t, userId)) return true;
  if (!_hasIdAssignment(t) && row.assigneeId != null && row.assigneeId === userId) return true;
  return false;
}

// ─── Tasks / notes / ideas storage (relational) ─────────────────────────────
// Phase 1 (build -226): the whole-array "delete every row, re-insert" save was
// the biggest data-loss risk in the app — a device with a stale list erased
// everything other devices had added. Now:
//   • appData.syncEntity  applies only what a device changed (upserts) and what
//     it explicitly removed (deletes), and refuses to overwrite or delete an
//     item another device changed since this one last saw it (baseHash check).
//   • the legacy full-array path (old clients during deploy skew, and
//     server-side writeEntityArray callers) runs in a TRANSACTION and refuses
//     an obvious wipe (see _guardShrink).
//   • list order lives in user_app_data.entityOrder (rows are no longer
//     re-inserted in array order).
type EntityKind = 'tasks' | 'notes' | 'ideas';
const ENTITY_TABLE: Record<EntityKind, any> = { tasks: tasksTable, notes: notesTable, ideas: ideasTable };
const ENTITY_ID_COL: Record<EntityKind, 'taskId' | 'noteId' | 'ideaId'> = { tasks: 'taskId', notes: 'noteId', ideas: 'ideaId' };

/** FNV-1a 32-bit over UTF-16 code units — identical to the client's _luHash. */
// Did an update change what the note says (title or text), as opposed to a
// pin, a tag or a folder move? Only those get a history entry.
function _noteTextChanged(prevRaw: string | null | undefined, nextRaw: string): boolean {
  try {
    const a = JSON.parse(prevRaw || '{}'), b = JSON.parse(nextRaw || '{}');
    return String(a.title ?? '') !== String(b.title ?? '') || String(a.bodyHtml ?? '') !== String(b.bodyHtml ?? '') || String(a.body ?? '') !== String(b.body ?? '');
  } catch { return true; }
}
export function _itemHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}

function _taskRow(t: any, userId: number, resolveId: (s: any) => number | null) {
  return {
    userId,
    taskId: String(t.id).slice(0, 40),
    title: _col(t.title, 512),
    status: _col(t.status, 32),
    priority: _col(t.priority, 16),
    due: _col(t.due, 32),
    startDate: _col(t.startDate, 32),
    completedAt: _col(t.completedAt, 40),
    projectId: _col(t.projectId, 40),
    clusterId: _col(t.clusterId, 40),
    myDay: t.myDay ? 1 : 0,
    context: _col(t.context, 64),
    assignedTo: _col(t.assignedTo, 255),
    createdBy: _col(t.createdBy, 255),
    // Stable userId-based owner + assignee (migration 0045). Owner falls back
    // to the row's user when createdBy is missing/unresolved.
    createdById: resolveId(t.createdBy) ?? userId,
    // F12: ids first. Only a legacy task with no id list falls back to
    // resolving its owner's own assignedTo string — this runs only on the
    // owner's save of their own list (the row's userId is the saver).
    assigneeId: _stampAssigneeId(t, resolveId),
    raw: JSON.stringify(t),
  };
}
function _stampAssigneeId(t: any, resolveId: (s: any) => number | null): number | null {
  const n = (v: any) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : null; };
  if (t && t.primaryAssigneeId != null && n(t.primaryAssigneeId) != null) return n(t.primaryAssigneeId);
  if (t && Array.isArray(t.assignees)) {
    for (const a of t.assignees) { const x = n(a); if (x != null) return x; }
    return null; // an explicit (possibly empty) id list: no string fallback
  }
  return resolveId(t && t.assignedTo);
}
function _noteRow(n: any, userId: number) {
  return {
    userId,
    noteId: String(n.id).slice(0, 40),
    title: _col(n.title, 512),
    folderId: _col(n.folderId, 40),
    pinned: n.pinned ? 1 : 0,
    starred: n.starred ? 1 : 0,
    archived: n.archived ? 1 : 0,
    color: _col(n.color, 32),
    updatedAt: _col(n.updated, 40),
    createdAt: _col(n.createdAt, 40),
    // Team-visibility (migration 0045): a note's creator is its owning user;
    // notes aren't assigned, so assigneeId stays null.
    createdById: (n.createdById != null ? n.createdById : userId),
    assigneeId: (n.assigneeId != null ? n.assigneeId : null),
    raw: JSON.stringify(n),
  };
}
function _ideaRow(i: any, userId: number) {
  return {
    userId,
    ideaId: String(i.id).slice(0, 40),
    title: _col(i.title, 512),
    stage: _col(i.stage, 32),
    ideaType: _col(i.idea_type, 32),
    goalId: _col(i.goal_id, 40),
    iceImpact: typeof i.ice_impact === 'number' ? i.ice_impact : null,
    iceConfidence: typeof i.ice_confidence === 'number' ? i.ice_confidence : null,
    iceEase: typeof i.ice_ease === 'number' ? i.ice_ease : null,
    createdBy: _col(i.createdBy, 255),
    createdAt: _col(i.createdAt, 40),
    raw: JSON.stringify(i),
  };
}
async function _rowBuilder(kind: EntityKind, userId: number): Promise<(x: any) => any> {
  if (kind === 'tasks') {
    const idMap = await _resolveUserIdMap({ id: userId });
    const resolveId = (s: any): number | null => (s ? idMap.get(String(s).trim().toLowerCase()) ?? null : null);
    return (t) => _taskRow(t, userId, resolveId);
  }
  return kind === 'notes' ? (n) => _noteRow(n, userId) : (i) => _ideaRow(i, userId);
}

/** Items with a usable id. Ids must be finite numbers or non-empty strings. */
function _validItem(x: any): boolean {
  if (!x || x.id == null) return false;
  if (typeof x.id === 'number') return Number.isFinite(x.id);
  return String(x.id).length > 0 && String(x.id) !== 'NaN' && String(x.id) !== 'null';
}

/**
 * Refuse a full-array save that looks like a wipe rather than an edit: an
 * empty list replacing 5+ items, or a list that drops more than 80% of 20+
 * items. Per-item sync makes deletes explicit, so legitimate bulk deletes
 * never come through here from current clients.
 */
function _guardShrink(kind: EntityKind, existing: number, incoming: number) {
  if ((incoming === 0 && existing >= 5) || (existing >= 20 && incoming < existing * 0.2)) {
    throw new Error(`Refused to replace ${existing} ${kind} with ${incoming} — this looks like a stale or empty copy. Reload the app and try again.`);
  }
}

/** Full-array replace (legacy path), atomic. */
async function _replaceEntity(db: any, userId: number, kind: EntityKind, json: string, opts?: { guard?: boolean }) {
  let arr: any;
  // Authoritative write — reject bad payloads loudly instead of silently
  // storing nothing while the save reports ok.
  try { arr = JSON.parse(json); } catch { throw new Error(`${kind} payload is not valid JSON`); }
  if (!Array.isArray(arr)) throw new Error(`${kind} payload is not an array`);
  const build = await _rowBuilder(kind, userId);
  const idCol = ENTITY_ID_COL[kind];
  const seen = new Set<string>();
  const rows = arr.filter(_validItem).map(build).filter((r: any) => !seen.has(r[idCol]) && seen.add(r[idCol]));
  const table = ENTITY_TABLE[kind];
  await db.transaction(async (tx: any) => {
    if (opts?.guard) {
      const cur = await tx.select({ id: table.id }).from(table).where(eq(table.userId, userId));
      _guardShrink(kind, cur.length, rows.length);
    }
    await tx.delete(table).where(eq(table.userId, userId));
    for (let i = 0; i < rows.length; i += 200) await tx.insert(table).values(rows.slice(i, i + 200));
  });
  // Rows were re-inserted in array order, so PK order is the list order again.
  await _setEntityOrder(db, userId, kind, null);
  return rows.length;
}
async function mirrorTasksToRelational(db: any, userId: number, json: string, opts?: { guard?: boolean }) { return _replaceEntity(db, userId, 'tasks', json, opts); }
async function mirrorNotesToRelational(db: any, userId: number, json: string, opts?: { guard?: boolean }) { return _replaceEntity(db, userId, 'notes', json, opts); }
async function mirrorIdeasToRelational(db: any, userId: number, json: string, opts?: { guard?: boolean }) { return _replaceEntity(db, userId, 'ideas', json, opts); }

async function _getEntityOrder(db: any, userId: number): Promise<Record<string, string[]>> {
  try {
    const [row] = await db.select({ o: userAppData.entityOrder }).from(userAppData).where(eq(userAppData.userId, userId)).limit(1);
    const o = row?.o ? JSON.parse(row.o) : null;
    return o && typeof o === 'object' ? o : {};
  } catch { return {}; }
}
async function _setEntityOrder(db: any, userId: number, kind: EntityKind, order: string[] | null) {
  try {
    const cur = await _getEntityOrder(db, userId);
    if (order) cur[kind] = order.map(String).slice(0, 20000); else delete cur[kind];
    const v = JSON.stringify(cur);
    await db.insert(userAppData).values({ userId, entityOrder: v }).onDuplicateKeyUpdate({ set: { entityOrder: v } });
  } catch (e) {
    console.warn('[appData] could not store list order:', (e as Error)?.message);
  }
}

/** Rows → items, in the user's stored order (unknown ids keep PK order, after). */
async function _readEntity(db: any, userId: number, kind: EntityKind): Promise<any[]> {
  const table = ENTITY_TABLE[kind];
  const rows = await db.select().from(table).where(eq(table.userId, userId)).orderBy(table.id);
  const items = rows.map((r: any) => { try { return JSON.parse(r.raw); } catch { return null; } }).filter(Boolean);
  const order = (await _getEntityOrder(db, userId))[kind];
  if (!Array.isArray(order) || !order.length) return items;
  const pos = new Map<string, number>();
  order.forEach((id, i) => { if (!pos.has(String(id))) pos.set(String(id), i); });
  const known: any[] = [], unknown: any[] = [];
  for (const it of items) (pos.has(String(it.id)) ? known : unknown).push(it);
  known.sort((a, b) => (pos.get(String(a.id))! - pos.get(String(b.id))!));
  return known.concat(unknown);
}

async function readTasks(db: any, userId: number): Promise<{ tasks: any[]; source: string }> {
  // Step 3b (2026-10-14): the relational table is the only store. No
  // fallback: a failed read must fail the load.
  return { tasks: await _readEntity(db, userId, 'tasks'), source: 'relational' };
}
async function readNotes(db: any, userId: number): Promise<{ notes: any[]; source: string }> {
  return { notes: await _readEntity(db, userId, 'notes'), source: 'relational' };
}
async function readIdeas(db: any, userId: number): Promise<{ ideas: any[]; source: string }> {
  return { ideas: await _readEntity(db, userId, 'ideas'), source: 'relational' };
}

class _StrictConflict extends Error {}
/**
 * Apply one device's per-item changes atomically. An upsert or delete that
 * carries the hash of the item as the device last saw it is refused when the
 * stored item has changed since (another device or a server job edited it):
 * the stored version comes back in `conflicts` so the device can adopt it.
 * `strict` (-327, Claude's tools): all or nothing. One conflict undoes the whole
 * change, and a missing item that had a base, or a new id already taken, is one.
 */
export async function applyEntityChanges(db: any, userId: number, kind: EntityKind, input: {
  upserts: Array<{ id: string; raw: string; baseHash?: string | null }>;
  deletes: Array<{ id: string; baseHash?: string | null }>;
  order?: string[] | null;
  strict?: boolean;
  /** -354: no alert to newly assigned teammates (Claude's tools and server jobs never tell anybody). */
  quiet?: boolean;
}) {
  const newlyAssigned: Array<{ taskId: string; added: number[] }> = [];
  const table = ENTITY_TABLE[kind];
  const idCol = ENTITY_ID_COL[kind];
  const build = await _rowBuilder(kind, userId);
  const applied: Array<{ id: string; hash: string }> = [];
  const deleted: string[] = [];
  const conflicts: Array<{ id: string; raw: string | null }> = [];
  // Note history (-241): the stored copy before each change, written after
  // the transaction so a history problem can never fail a sync.
  const history: VersionInput[] = [];
  await db.transaction(async (tx: any) => {
    for (const u of input.upserts) {
      let item: any;
      try { item = JSON.parse(u.raw); } catch { throw new Error(`${kind} item ${u.id} is not valid JSON`); }
      if (!_validItem(item) || String(item.id).slice(0, 40) !== String(u.id).slice(0, 40)) throw new Error(`${kind} item id mismatch for ${u.id}`);
      const row = build(item);
      const [cur] = await tx.select(kind === 'notes' ? { id: table.id, raw: table.raw, syncedAt: table.syncedAt } : { id: table.id, raw: table.raw }).from(table)
        .where(and(eq(table.userId, userId), eq(table[idCol], row[idCol]))).limit(1);
      if (cur) {
        const curHash = _itemHash(String(cur.raw ?? ''));
        if (cur.raw === row.raw) { applied.push({ id: u.id, hash: curHash }); continue; }
        if (input.strict ? curHash !== u.baseHash : u.baseHash && curHash !== u.baseHash) { conflicts.push({ id: u.id, raw: cur.raw ?? null }); continue; }
        if (kind === 'notes') { const v = versionFromRaw(row[idCol], cur.raw, 'edit'); if (v && _noteTextChanged(cur.raw, row.raw)) history.push({ ...v, prevWrittenAt: cur.syncedAt ? new Date(cur.syncedAt) : null }); }
        const { userId: _u, ...set } = row;
        await tx.update(table).set(set).where(eq(table.id, cur.id));
        if (kind === 'tasks') { try { const added = addedShareIds(JSON.parse(cur.raw || '{}'), item, userId); if (added.length) newlyAssigned.push({ taskId: String(row.taskId), added }); } catch { /* unreadable */ } }
      } else if (input.strict && u.baseHash) {
        conflicts.push({ id: u.id, raw: null }); continue; // deleted on a device meanwhile
      } else {
        await tx.insert(table).values(row);
        if (kind === 'tasks') { const added = addedShareIds(null, item, userId); if (added.length) newlyAssigned.push({ taskId: String(row.taskId), added }); }
      }
      applied.push({ id: u.id, hash: _itemHash(row.raw) });
    }
    for (const d of input.deletes) {
      const key = String(d.id).slice(0, 40);
      const [cur] = await tx.select({ id: table.id, raw: table.raw }).from(table)
        .where(and(eq(table.userId, userId), eq(table[idCol], key))).limit(1);
      if (!cur) { deleted.push(d.id); continue; }
      if (d.baseHash && _itemHash(String(cur.raw ?? '')) !== d.baseHash) { conflicts.push({ id: d.id, raw: cur.raw ?? null }); continue; }
      if (kind === 'notes') { const v = versionFromRaw(key, cur.raw, 'deleted'); if (v) history.push(v); }
      await tx.delete(table).where(eq(table.id, cur.id));
      deleted.push(d.id);
    }
    if (input.strict && conflicts.length) throw new _StrictConflict();
  }).catch((e: unknown) => { if (!(e instanceof _StrictConflict)) throw e; });
  if (input.strict && conflicts.length) return { applied: [], deleted: [], conflicts };
  for (const v of history) await recordNoteVersion(db, userId, v);
  if (input.order) await _setEntityOrder(db, userId, kind, input.order);
  // Bump updatedAt: the client's offline-merge logic dates server writes by it.
  await db.insert(userAppData).values({ userId }).onDuplicateKeyUpdate({ set: { updatedAt: new Date() } });
  if (newlyAssigned.length && !input.quiet) void noteNewAssignees(userId, newlyAssigned);
  return { applied, deleted, conflicts };
}

// ─── Per-item sync for the blob-stored lists and preferences (build -232) ───
// Projects, goals, journal, habits, … still live as one JSON column each on
// user_app_data, and preferences as one JSON object. Saving them whole let a
// device with a stale copy undo other devices' changes and server jobs'
// edits (shared-item updates, crons). They now take the same per-item
// changes as tasks/notes/ideas: the row is locked, the stored list is
// patched item by item (baseHash check = same conflict rule), written back.
//   • list kinds: an item is an element with a usable id; elements without
//     one (or repeating an earlier id) can't be addressed and are left as
//     they are — the client falls back to the whole-list save while its copy
//     holds such elements.
//   • object kinds (prefs, atlasAnnotations): an item is one top-level key,
//     exchanged as {"id":key,"v":value} so both sides hash the same string.
// aiChat / coachTrash (migration 0062): the assistant's chat history and the
// coach's trash, each a JSON array of {id:string,…}.
export const BLOB_LIST_KINDS = ['projects', 'goals', 'journal', 'habits', 'contacts', 'teams', 'calEvents', 'clusters', 'programs', 'opportunities', 'mindmaps', 'sheets', 'decks', 'calGrid', 'aiChat', 'coachTrash'] as const;
export const BLOB_OBJECT_KINDS = ['prefs', 'atlasAnnotations'] as const;
type BlobKind = typeof BLOB_LIST_KINDS[number] | typeof BLOB_OBJECT_KINDS[number];
const _isObjectKind = (k: string) => (BLOB_OBJECT_KINDS as readonly string[]).includes(k);

/** Stored blob → ordered [id, item] entries plus the elements that have no usable id. */
function _blobEntries(kind: BlobKind, stored: string | null | undefined) {
  let v: any = null;
  try { v = stored ? JSON.parse(stored) : null; } catch { v = null; }
  const entries: Array<[string, any]> = [];
  const loose: any[] = [];
  if (_isObjectKind(kind)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) for (const key of Object.keys(v)) entries.push([key, { id: key, v: v[key] }]);
  } else if (Array.isArray(v)) {
    const seen = new Set<string>();
    for (const el of v) {
      if (_validItem(el) && !seen.has(String(el.id))) { seen.add(String(el.id)); entries.push([String(el.id), el]); }
      else loose.push(el);
    }
  }
  return { entries, loose };
}

export async function applyBlobChanges(db: any, userId: number, kind: BlobKind, input: {
  upserts: Array<{ id: string; raw: string; baseHash?: string | null }>;
  deletes: Array<{ id: string; baseHash?: string | null }>;
  order?: string[] | null;
  strict?: boolean;
  /** -345: no "shared with you" email (Claude's tools never send mail). */
  quiet?: boolean;
}) {
  const obj = _isObjectKind(kind);
  const shares: NewShare[] = [];
  const col = (userAppData as any)[kind];
  const applied: Array<{ id: string; hash: string }> = [];
  const deleted: string[] = [];
  const conflicts: Array<{ id: string; raw: string | null }> = [];
  // Make sure the row exists so it can be locked.
  await db.insert(userAppData).values({ userId }).onDuplicateKeyUpdate({ set: { userId } });
  await db.transaction(async (tx: any) => {
    const q = tx.select({ v: col }).from(userAppData).where(eq(userAppData.userId, userId)).limit(1);
    const [row] = typeof q.for === 'function' ? await q.for('update') : await q;
    const { entries, loose } = _blobEntries(kind, row?.v);
    const items = new Map<string, any>(entries);
    const seq = entries.map(([id]) => id);
    for (const u of input.upserts) {
      let item: any;
      try { item = JSON.parse(u.raw); } catch { throw new Error(`${kind} item ${u.id} is not valid JSON`); }
      if (!_validItem(item) || String(item.id) !== String(u.id)) throw new Error(`${kind} item id mismatch for ${u.id}`);
      if (obj && !Object.prototype.hasOwnProperty.call(item, 'v')) throw new Error(`${kind} key ${u.id} has no value`);
      const id = String(u.id);
      const cur = items.get(id);
      if (cur !== undefined) {
        const curRaw = JSON.stringify(cur);
        if (curRaw === u.raw) { applied.push({ id, hash: _itemHash(curRaw) }); continue; }
        if (input.strict ? _itemHash(curRaw) !== u.baseHash : u.baseHash && _itemHash(curRaw) !== u.baseHash) { conflicts.push({ id, raw: curRaw }); continue; }
      } else if (input.strict && u.baseHash) {
        conflicts.push({ id, raw: null }); continue;
      } else {
        seq.push(id);
      }
      items.set(id, item);
      applied.push({ id, hash: _itemHash(u.raw) });
      if (isShareKind(kind)) { const ns = newShare(kind, userId, cur, item, userId); if (ns) shares.push(ns); }
    }
    for (const d of input.deletes) {
      const id = String(d.id);
      const cur = items.get(id);
      if (cur === undefined) { deleted.push(id); continue; }
      const curRaw = JSON.stringify(cur);
      if (d.baseHash && _itemHash(curRaw) !== d.baseHash) { conflicts.push({ id, raw: curRaw }); continue; }
      items.delete(id);
      deleted.push(id);
    }
    if (input.strict && conflicts.length) return; // nothing is written
    let ids = seq.filter((id) => items.has(id));
    if (!obj && input.order) {
      // The device's order for what it knows, then anything it didn't (added
      // elsewhere since) in stored order.
      const want = input.order.map(String).filter((id, i, a) => items.has(id) && a.indexOf(id) === i);
      const set = new Set(want);
      ids = want.concat(ids.filter((id) => !set.has(id)));
    }
    let out: string;
    if (obj) {
      const o: Record<string, any> = {};
      for (const id of ids) o[id] = items.get(id).v;
      out = JSON.stringify(o);
    } else {
      out = JSON.stringify(ids.map((id) => items.get(id)).concat(loose));
    }
    if (out !== row?.v) await tx.update(userAppData).set({ [kind]: out, updatedAt: new Date() }).where(eq(userAppData.userId, userId));
  });
  if (input.strict && conflicts.length) return { applied: [], deleted: [], conflicts };
  if (shares.length && !input.quiet) void noticeNewShares(db, userId, shares);
  return { applied, deleted, conflicts };
}

// Table-based array access for the migrated entities — used by server-side
// jobs (image migration, ownership transfer, automations). The write is a
// full replace in a transaction; it does not use the shrink guard because
// these callers read the current list and write it back.
async function _relStatus(userId: number, table: any) {
  const db = await getDb();
  if (!db) return { ok: false as const };
  const rows = await db.select({ id: table.id }).from(table).where(eq(table.userId, userId));
  return { ok: true as const, tableCount: rows.length, blobCount: null, consistent: true };
}
export async function readEntityArray(db: any, userId: number, kind: 'tasks' | 'notes' | 'ideas'): Promise<any[]> {
  return _readEntity(db, userId, kind);
}
export async function writeEntityArray(db: any, userId: number, kind: 'tasks' | 'notes' | 'ideas', arr: any[], opts?: { deleteIds?: string[] }): Promise<string> {
  // Write only the difference against what is stored now: changed items are
  // upserted, the rest untouched, so a job that read the list a moment ago
  // can't overwrite an item a device synced since (unless the job changed
  // that same item). Nothing is deleted unless its id is passed in
  // opts.deleteIds — an item missing from the job's copy may simply have been
  // added by a device after the job read the list.
  const json = JSON.stringify(arr);
  const table = ENTITY_TABLE[kind];
  const idCol = ENTITY_ID_COL[kind];
  const cur = await db.select({ key: table[idCol], raw: table.raw }).from(table).where(eq(table.userId, userId));
  const stored = new Map<string, string>(cur.map((r: any) => [String(r.key), String(r.raw ?? '')]));
  const upserts: Array<{ id: string; raw: string }> = [];
  const keep = new Set<string>();
  for (const it of arr) {
    if (!_validItem(it)) continue;
    const id = String(it.id).slice(0, 40);
    if (keep.has(id)) continue;
    keep.add(id);
    const raw = JSON.stringify(it);
    if (stored.get(id) !== raw) upserts.push({ id, raw });
  }
  const want = new Set((opts?.deleteIds || []).map((x) => String(x).slice(0, 40)));
  const deletes = Array.from(stored.keys()).filter((id) => want.has(id) && !keep.has(id)).map((id) => ({ id }));
  // Order: the job's list first, then anything it didn't know about.
  const order = Array.from(keep).concat(Array.from(stored.keys()).filter((id) => !keep.has(id) && !want.has(id)));
  await applyEntityChanges(db, userId, kind, { upserts, deletes, order, quiet: true });
  return json;
}

/** `.for('update')` when the query builder has it (real drizzle); the in-memory test DBs don't. */
function _forUpdate(q: any): any { return typeof q?.for === 'function' ? q.for('update') : q; }
/** Run fn in a transaction (one connection, row locks held until commit) when the db has one. */
function _inTx<T>(db: any, fn: (tx: any) => Promise<T>): Promise<T> {
  return typeof db.transaction === 'function' ? db.transaction(fn) : fn(db);
}
/**
 * Read-modify-write of one user_app_data column under a row lock (audit F61):
 * SELECT … FOR UPDATE inside a transaction, then fn decides; when it returns
 * `write`, the column (and updatedAt) is written before the lock is released.
 * The shared-item editors and the SimpleFIN job used to read, patch and write
 * the whole JSON with no lock, so an edit made in between was lost.
 */
export async function _lockedBlob<R extends { write?: string; result: unknown }>(db: any, userId: number, col: string, fn: (stored: string | null | undefined) => Promise<R>): Promise<R["result"]> {
  const C = (userAppData as any)[col];
  if (!C) throw new Error('unknown column ' + col);
  return _inTx(db, async (tx: any) => {
    const rows = await _forUpdate(tx.select({ v: C }).from(userAppData).where(eq(userAppData.userId, userId)).limit(1));
    const out = await fn(rows && rows[0] ? rows[0].v : undefined);
    if (out.write !== undefined) await tx.update(userAppData).set({ [col]: out.write, updatedAt: new Date() }).where(eq(userAppData.userId, userId));
    return out.result;
  });
}

/**
 * Every member's parsed `col` for the shared*ForMe readers (audit F71). They
 * used to read and JSON.parse every member's blob on every call. Now a cheap
 * first query fetches (userId, updatedAt, LENGTH(col)); rows whose stamp and
 * length match the per-process cache are served from it, and only the others
 * are fetched and parsed. The semantics are unchanged (still every member's
 * rows — no assignee index, see CLAUDE.md -262). Cache safety:
 *   - updatedAt is ON UPDATE CURRENT_TIMESTAMP (and every server write path in
 *     this file sets it too), so any write moves the stamp…
 *   - …except a second write within the same second: so a row is cached only
 *     once its stamp is 2 s old, and the byte length must also match.
 */
const _blobCache = new Map<string, { at: number; len: number; value: any }>();
const BLOB_CACHE_MAX = 2000, BLOB_CACHE_ENTRY_MAX = 8_000_000;
export function _clearBlobCache(): void { _blobCache.clear(); }
/**
 * `scope` (multi-workspace, -278) = the member ids to read: the caller's
 * workspace (scopeIds(ctx.user)). An empty list reads nothing. `null` = no
 * workspace model (the tests that predate workspaces): every row, as before.
 */
export async function _allParsedBlobs(db: any, col: string, fallback: any, scope?: number[] | null): Promise<Array<{ userId: number; value: any }>> {
  const C = (userAppData as any)[col];
  const stamp = (v: any) => { const t = v instanceof Date ? v.getTime() : v ? new Date(v).getTime() : NaN; return Number.isFinite(t) ? t : NaN; };
  if (scope === undefined) scope = process.env.VITEST ? null : [];
  if (scope && !scope.length) return [];
  const metaCols = { userId: userAppData.userId, updatedAt: userAppData.updatedAt, len: sql<number>`LENGTH(${C})` };
  // tenancy: scoped by the member ids passed in (unscoped only under vitest)
  const meta: any[] = scope ? await db.select(metaCols).from(userAppData).where(inArray(userAppData.userId, scope)) : await db.select(metaCols).from(userAppData);
  const out: Array<{ userId: number; value: any }> = [];
  const miss = new Set<number>();
  for (const m of meta) {
    const c = _blobCache.get(col + ':' + m.userId);
    const at = stamp(m.updatedAt);
    if (c && Number.isFinite(at) && c.at === at && m.len != null && c.len === Number(m.len)) out.push({ userId: m.userId, value: c.value });
    else miss.add(m.userId);
  }
  if (miss.size) {
    const cols = { userId: userAppData.userId, updatedAt: userAppData.updatedAt, v: C };
    // (every id in `miss` came from the scoped query above)
    // tenancy: the unfiltered branch is the no-workspace mode only (scope === null, vitest)
    const rows: any[] = !scope && miss.size === meta.length
      ? await db.select(cols).from(userAppData)
      : await db.select(cols).from(userAppData).where(inArray(userAppData.userId, Array.from(miss)));
    const now = Date.now();
    for (const r of rows) {
      if (!miss.has(r.userId)) continue;
      miss.delete(r.userId);
      const key = col + ':' + r.userId;
      let value: any;
      try { value = r.v != null ? JSON.parse(r.v) : fallback; } catch { _blobCache.delete(key); continue; }
      out.push({ userId: r.userId, value });
      const at = stamp(r.updatedAt);
      const len = r.v != null ? Buffer.byteLength(String(r.v), 'utf8') : 0;
      if (r.v != null && Number.isFinite(at) && now - at >= 2000 && len <= BLOB_CACHE_ENTRY_MAX) {
        if (_blobCache.size >= BLOB_CACHE_MAX) _blobCache.delete(_blobCache.keys().next().value as string);
        _blobCache.set(key, { at, len, value });
      } else _blobCache.delete(key);
    }
  }
  return out;
}

/**
 * -276: how much a Money budget holds - accounts, transactions, bills, income
 * streams, rules and goals. Categories and budget lines don't count: an empty
 * default budget has those too.
 */
export function financeSize(f: any): number {
  if (!f || typeof f !== 'object' || Array.isArray(f)) return 0;
  let n = 0;
  for (const k of ['accounts', 'transactions', 'bills', 'incomeStreams', 'rules', 'goals']) {
    if (Array.isArray(f[k])) n += f[k].length;
  }
  return n;
}

/**
 * -276: should this Money save be refused because it would wipe a budget?
 * (2026-11-07: a device that had never loaded the server's budget saved an
 * empty default one over 19 accounts and ~1,500 transactions. It sent no
 * revision, and a save without one was accepted unchecked.)
 * - 'unsynced': the copy never came from the server (no revision) and the
 *   server holds a budget with something in it.
 * - 'empty': the copy has no accounts and no transactions while the stored
 *   budget has 5 or more of them, unless the user explicitly asked for it
 *   (a confirmed Replace import sends allowEmpty).
 */
export function financeWipeVerdict(stored: any, next: any, baseRev: number | null | undefined, allowEmpty?: boolean): 'unsynced' | 'empty' | null {
  if (financeSize(stored) === 0) return null;
  if (baseRev == null) return 'unsynced';
  if (allowEmpty) return null;
  const core = (f: any) => (Array.isArray(f?.accounts) ? f.accounts.length : 0) + (Array.isArray(f?.transactions) ? f.transactions.length : 0);
  if (core(stored) >= 5 && core(next) === 0) return 'empty';
  return null;
}

/** Set finance._rev to (stored revision + 1) on an incoming Money blob. */
async function _bumpFinanceRev(db: any, userId: number, json: string): Promise<string> {
  try {
    const next = JSON.parse(json);
    if (!next || typeof next !== 'object' || Array.isArray(next)) return json;
    const [row] = await db.select({ finance: userAppData.finance }).from(userAppData).where(eq(userAppData.userId, userId)).limit(1);
    let rev = 0;
    try { rev = Number(JSON.parse((row as any)?.finance || 'null')?._rev) || 0; } catch { rev = 0; }
    next._rev = rev + 1;
    return JSON.stringify(next);
  } catch { return json; }
}

/** Everything loadEntities returns: tasks / notes / ideas + the per-item blobs. */
async function _loadEntityLists(db: any, userId: number): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {
    tasks: (await readTasks(db, userId)).tasks,
    notes: (await readNotes(db, userId)).notes,
    ideas: (await readIdeas(db, userId)).ideas,
  };
  const [row] = await db.select().from(userAppData).where(eq(userAppData.userId, userId)).limit(1);
  for (const k of [...BLOB_LIST_KINDS, ...BLOB_OBJECT_KINDS]) {
    const raw = row ? (row as any)[k] : null;
    try { out[k] = raw != null ? JSON.parse(raw) : null; } catch { out[k] = null; }
  }
  out.updatedAt = row?.updatedAt ?? null;
  return out;
}

const _OBJ_KINDS = new Set<string>(BLOB_OBJECT_KINDS as readonly string[]);
/**
 * Per key, what the client is missing (build -262). Items are hashed exactly
 * as the client hashes them (_luHash(JSON.stringify(item)), object keys as
 * {id:key, v:value}). A key the client sent no hashes for, or whose list has
 * an element without a unique id, comes back whole.
 */
export function entityDelta(lists: Record<string, unknown>, known: Record<string, Record<string, string>>) {
  const out: Record<string, any> = {};
  for (const k of ['tasks', 'notes', 'ideas', ...BLOB_LIST_KINDS, ...BLOB_OBJECT_KINDS]) {
    const v = lists[k];
    const kn = known[k];
    if (!kn || v == null) { out[k] = { full: v ?? null }; continue; }
    let items: any[];
    if (_OBJ_KINDS.has(k)) {
      if (typeof v !== 'object' || Array.isArray(v)) { out[k] = { full: v }; continue; }
      items = Object.keys(v as any).filter((key) => (v as any)[key] !== undefined).map((key) => ({ id: key, v: (v as any)[key] }));
    } else {
      if (!Array.isArray(v)) { out[k] = { full: v }; continue; }
      items = v;
    }
    const seen = new Set<string>();
    let loose = false;
    for (const x of items) {
      const ok = x && x.id != null && x.id === x.id && String(x.id) !== '';
      if (!ok || seen.has(String(x.id))) { loose = true; break; }
      seen.add(String(x.id));
    }
    if (loose) { out[k] = { full: v }; continue; }
    const changed: any[] = [];
    for (const x of items) if (kn[String(x.id)] !== _itemHash(JSON.stringify(x))) changed.push(x);
    if (!changed.length && seen.size === Object.keys(kn).length) { out[k] = { same: 1 }; continue; }
    out[k] = { order: items.map((x) => String(x.id)), changed };
  }
  return out;
}

export const appDataRouter = router({
  /**
   * Load all saved data blobs for the current user.
   * Returns an object with only the keys that have saved data (null for unsaved keys).
   */
  load: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    // null means "this account has nothing stored yet" (a new account starts
    // clean on it) — an unreachable database must never be mistaken for that.
    if (!db) { if (process.env.VITEST) return null; throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" }); }
    const rows = await db
      .select()
      .from(userAppData)
      .where(eq(userAppData.userId, ctx.user.id))
      .limit(1);

    if (!rows.length) {
      // Audit F74: no user_app_data row yet, but tasks / notes / ideas live in
      // their own tables — return those lists instead of null (null reads as
      // "nothing on the server" to a client, which could then push empty lists).
      const tasks = (await readTasks(db, ctx.user.id)).tasks;
      const notes = (await readNotes(db, ctx.user.id)).notes;
      const ideas = (await readIdeas(db, ctx.user.id)).ideas;
      if (!tasks.length && !notes.length && !ideas.length) return null;
      const empty: Record<string, unknown> = {};
      for (const key of DATA_KEYS) empty[key] = null;
      return { ...empty, tasks, notes, ideas, _tasksSource: 'relational', _notesSource: 'relational', _ideasSource: 'relational', updatedAt: null };
    }

    const row = rows[0];
    const result: Record<string, unknown> = {};
    for (const key of DATA_KEYS) {
      const raw = row[key as keyof typeof row] as string | null;
      if (raw != null) {
        try {
          result[key] = JSON.parse(raw);
        } catch {
          result[key] = null;
        }
      } else {
        result[key] = null;
      }
    }
    // Atlas is the owner's only (-253); a member's row still holding a copy
    // from before is cleared here.
    if (!(await _atlasAllowed(ctx.user))) {
      if (row.atlas != null) { try { await db.update(userAppData).set({ atlas: null }).where(eq(userAppData.userId, ctx.user.id)); } catch {} }
      result.atlas = null;
    }
    // Tasks / notes / ideas live only in their relational tables (Step 3b).
    // The _xSource fields stay for Settings → Admin → Migration Health.
    result.tasks = (await readTasks(db, ctx.user.id)).tasks; result._tasksSource = 'relational';
    result.notes = (await readNotes(db, ctx.user.id)).notes; result._notesSource = 'relational';
    result.ideas = (await readIdeas(db, ctx.user.id)).ideas; result._ideasSource = 'relational';
    result.updatedAt = row.updatedAt;
    return result;
  }),

  /**
   * Save one or more data blobs for the current user.
   * Accepts a partial object — only provided keys are updated.
   */
  // Each list is stored in a mediumtext column (16 MB); refuse anything bigger up front (-255).
  save: protectedProcedure
    .input(
      z.object({
        tasks:     z.string().max(SAVE_MAX).optional(),
        notes:     z.string().max(SAVE_MAX).optional(),
        projects:  z.string().max(SAVE_MAX).optional(),
        goals:     z.string().max(SAVE_MAX).optional(),
        journal:   z.string().max(SAVE_MAX).optional(),
        habits:    z.string().max(SAVE_MAX).optional(),
        contacts:  z.string().max(SAVE_MAX).optional(),
        ideas:     z.string().max(SAVE_MAX).optional(),
        teams:     z.string().max(SAVE_MAX).optional(),
        prefs:     z.string().max(SAVE_MAX).optional(),
        calEvents: z.string().max(SAVE_MAX).optional(),
        clusters:  z.string().max(SAVE_MAX).optional(),
        programs:  z.string().max(SAVE_MAX).optional(),
        opportunities: z.string().max(SAVE_MAX).optional(),
        atlasAnnotations: z.string().max(SAVE_MAX).optional(),
        mindmaps: z.string().max(SAVE_MAX).optional(),
        sheets: z.string().max(SAVE_MAX).optional(),
        decks: z.string().max(SAVE_MAX).optional(),
        finance: z.string().max(SAVE_MAX).optional(),
        calGrid: z.string().max(SAVE_MAX).optional(),
        aiChat: z.string().max(SAVE_MAX).optional(),
        coachTrash: z.string().max(SAVE_MAX).optional(),
        /** -266: the Money revision this device last saw (sent with finance). */
        financeBaseRev: z.number().int().nullable().optional(),
        /** -276: a confirmed Replace import may empty the budget. */
        financeAllowEmpty: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { ok: false };

      // Step 3a (blob retirement, 2026-07-12): tasks / notes / ideas no longer
      // write to their user_app_data blob columns — the relational tables are
      // the sole store. The blob columns are FROZEN with their pre-3a contents
      // as a rollback safety net until Step 3b drops them. The client payload
      // shape is unchanged.
      const updates: Partial<Record<DataKey, string>> = {};
      for (const key of DATA_KEYS) {
        const val = input[key as keyof typeof input] as string | undefined;
        if (val !== undefined) {
          updates[key as DataKey] = val;
        }
      }
      // Atlas (CommunityForce HR + finance) is the owner's only (-253): a
      // member's stale browser copy must never be written back.
      if (updates.atlas !== undefined && !(await _atlasAllowed(ctx.user))) delete updates.atlas;
      // Money: every write bumps the budget's revision so people it is shared
      // with can't overwrite it from a stale copy (see updateSharedFinance).
      // -266: the owner's own save is checked the same way when the client
      // says which revision it last saw — a co-editor's change, the bank-sync
      // job's new transactions or another of the owner's devices are no
      // longer overwritten by a stale tab. Refused → the current budget comes
      // back (financeConflict) and nothing is written. Clients that don't send
      // financeBaseRev may only replace an EMPTY stored budget (-276).
      // -276: a save that would wipe a budget with data is refused the same
      // way (financeWipeVerdict, reason set) and the client takes the
      // server's budget.
      let financeConflict: { rev: number; finance: unknown; reason?: string } | null = null;
      let financeRev: number | null = null;
      if (updates.finance !== undefined) {
        const [cur] = await db.select({ finance: userAppData.finance }).from(userAppData).where(eq(userAppData.userId, ctx.user.id)).limit(1);
        let stored: any = null;
        try { stored = JSON.parse((cur as any)?.finance || 'null'); } catch { stored = null; }
        let next: any = null;
        try { next = JSON.parse(updates.finance); } catch { next = null; }
        const storedRev = Number(stored?._rev) || 0;
        const wipe = financeWipeVerdict(stored, next, input.financeBaseRev, input.financeAllowEmpty === true);
        if (stored && input.financeBaseRev != null && storedRev > input.financeBaseRev) {
          financeConflict = { rev: storedRev, finance: stored };
          delete updates.finance;
        } else if (wipe) {
          // console.error lands in the owner's error log (Settings > Health):
          // a save that would have lost data is worth seeing.
          console.error(`[money] refused a save that would wipe the budget (${wipe}) user=${ctx.user.id} stored=${financeSize(stored)} incoming=${financeSize(next)} baseRev=${input.financeBaseRev ?? 'none'}`);
          financeConflict = { rev: storedRev, finance: stored, reason: wipe };
          delete updates.finance;
        }
      }
      if (updates.finance !== undefined) {
        updates.finance = await _bumpFinanceRev(db, ctx.user.id, updates.finance);
        try { financeRev = Number(JSON.parse(updates.finance)?._rev) || null; } catch { financeRev = null; }
      }
      const hasRelational = input.tasks !== undefined || input.notes !== undefined || input.ideas !== undefined;

      if (Object.keys(updates).length === 0 && !hasRelational) return { ok: true, financeRev, financeConflict };

      // -345: who a project / program / cluster is newly shared with (read before the write).
      const shareKinds = SHARE_KINDS.filter((k) => (updates as any)[k] !== undefined);
      let shareBefore: any = null;
      if (shareKinds.length) {
        try {
          const sel: any = {};
          for (const k of shareKinds) sel[k] = (userAppData as any)[k];
          [shareBefore] = await db.select(sel).from(userAppData).where(eq(userAppData.userId, ctx.user.id)).limit(1);
        } catch { shareBefore = null; }
      }
      if (Object.keys(updates).length > 0) {
        await db
          .insert(userAppData)
          .values({ userId: ctx.user.id, ...updates })
          .onDuplicateKeyUpdate({ set: { ...updates, updatedAt: new Date() } });
      } else if (hasRelational) {
        // Only relational entities in this save: still ensure the row exists
        // and bump updatedAt (the client's offline-merge logic dates server
        // writes by it).
        await db
          .insert(userAppData)
          .values({ userId: ctx.user.id })
          .onDuplicateKeyUpdate({ set: { updatedAt: new Date() } });
      }

      // The relational writes are now AUTHORITATIVE — a failure must surface
      // to the client as a failed save (it shows its sync-failed toast and
      // retains the dirty flag), not be swallowed like the dual-write era.
      // Full-array saves now only come from pre-226 clients (current clients
      // use syncEntity): atomic, and an obvious wipe is refused.
      if (input.tasks !== undefined) await mirrorTasksToRelational(db, ctx.user.id, input.tasks, { guard: true });
      if (input.notes !== undefined) await mirrorNotesToRelational(db, ctx.user.id, input.notes, { guard: true });
      if (input.ideas !== undefined) await mirrorIdeasToRelational(db, ctx.user.id, input.ideas, { guard: true });
      if (shareKinds.length) {
        const ns = shareKinds.flatMap((k) => diffShareLists(k, ctx.user.id, shareBefore?.[k], (updates as any)[k], ctx.user.id));
        if (ns.length) void noticeNewShares(db, ctx.user.id, ns);
      }

      return { ok: true, financeRev, financeConflict };
    }),

  /**
   * Per-item sync for tasks / notes / ideas (build -226). The client sends only
   * the items it changed and the ids it removed, each with the hash of the
   * item as it last saw it on the server; see applyEntityChanges. Replaces the
   * whole-list save, which let a stale device erase other devices' work.
   */
  syncEntity: protectedProcedure
    .input(z.object({
      kind: z.enum(['tasks', 'notes', 'ideas', ...BLOB_LIST_KINDS, ...BLOB_OBJECT_KINDS]),
      upserts: z.array(z.object({ id: z.string().min(1).max(200), raw: z.string().max(20_000_000), baseHash: z.string().max(16).nullable().optional() })).max(5000),
      deletes: z.array(z.object({ id: z.string().min(1).max(200), baseHash: z.string().max(16).nullable().optional() })).max(5000),
      order: z.array(z.string().max(200)).max(20000).nullable().optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new Error('db unavailable');
      const k = input.kind;
      const r = (k === 'tasks' || k === 'notes' || k === 'ideas')
        ? await applyEntityChanges(db, ctx.user.id, k, input)
        : await applyBlobChanges(db, ctx.user.id, k, input);
      return { ok: true as const, ...r };
    }),

  /**
   * The light refresh a tab runs when it regains focus: tasks / notes / ideas
   * (in list order) plus the per-item-synced blobs (build -232). Money and
   * the Atlas snapshot are not included.
   */
  loadEntities: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return null;
    return _loadEntityLists(db, ctx.user.id);
  }),

  /**
   * The focus refresh, sending only what changed (build -262). The client
   * passes, per list it holds cleanly (nothing unpushed, every item as the
   * server last confirmed), its per-item hashes; the answer per key is
   * {same:1}, {order, changed} (only items whose hash differs) or {full}.
   * POST because the hash maps don't fit in a query string.
   */
  pullChanges: protectedProcedure
    .input(z.object({ known: z.record(z.string(), z.record(z.string(), z.string().max(16))).optional() }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return null;
      const lists = await _loadEntityLists(db, ctx.user.id);
      return { keys: entityDelta(lists, input.known || {}), updatedAt: (lists as any).updatedAt ?? null };
    }),

  /**
   * Relational row counts per entity, for Settings → Admin → Migration Health.
   * Step 3b (migration 0052, 2026-10-14) dropped the frozen blob columns, so
   * there is no blob side to compare any more. The backfill*Relational
   * endpoints went with them: they copied the frozen July snapshot OVER the
   * live table — a data-loss trap once Step 3a had made the table the store.
   */
  tasksRelationalStatus: protectedProcedure.query(async ({ ctx }) => _relStatus(ctx.user.id, tasksTable)),
  notesRelationalStatus: protectedProcedure.query(async ({ ctx }) => _relStatus(ctx.user.id, notesTable)),
  ideasRelationalStatus: protectedProcedure.query(async ({ ctx }) => _relStatus(ctx.user.id, ideasTable)),

  /**
   * OWNER-ONLY full export of user_app_data — the prescribed backup before
   * Step 3 (dropping the legacy blob columns, which is irreversible). Returns
   * every row with all blob columns verbatim; the client downloads it as a
   * JSON file. Strictly read-only. Gated to the workspace owner (not plain
   * admins) because it contains every member's raw data.
   */
  exportUserAppDataBackup: adminProcedure.query(async ({ ctx }) => {
    // "Download a copy" (-278): the platform operator's OWN workspace — the
    // same content as workspace.export, in this endpoint's older shape. It
    // used to return every table of the database, which is every customer's
    // data in plain form; the operator manages workspaces but does not read
    // them. (The encrypted nightly backup of everything is unchanged: it is
    // disaster recovery, never a download.)
    const ws = await import('../_core/workspace');
    const owner = await ws.isOperator(ctx.user as any);
    if (!owner) return { ok: false as const, error: 'Platform operator only.' };
    const db = await getDb();
    if (!db) return { ok: false as const, error: 'db unavailable' };
    const myWs = await ws.wsIdOf(ctx.user as any);
    // Audit 3: the operator flag follows the login into every workspace — a customer who adds the
    // operator as an admin must not have their whole workspace downloadable this way. Only the
    // operator's OWN workspace (the customer's owner has workspace.export for theirs).
    if (myWs !== null) {
      const { operatorWorkspaceId } = await import('../_core/mailTrust');
      const opWs = await operatorWorkspaceId();
      if (opWs == null || myWs !== opWs) return { ok: false as const, error: "Switch to your own workspace to download its copy. A customer's workspace is exported by its owner." };
    }
    let dump: { createdAt: string; tables: Record<string, { count: number; rows: any[] }> };
    if (myWs === null) {
      // no workspace model (tests that predate workspaces): every table, as before
      const { dumpAllTables } = await import('../_core/backup');
      dump = await dumpAllTables(db);
    } else {
      const { dumpWorkspace } = await import('../_core/workspaceAdmin');
      dump = await dumpWorkspace(myWs);
    }
    const rowCount = Object.values(dump.tables).reduce((n, t) => n + t.count, 0);
    return {
      ok: true as const,
      exportedAt: dump.createdAt,
      tableCount: Object.keys(dump.tables).length,
      rowCount,
      note: 'Secret values (passwords, tokens, API keys) are redacted: after a restore, reconnect integrations and use Forgot password to sign in.',
      tables: dump.tables,
    };
  }),

  /** Last automatic backup (owner only). */
  backupStatus: adminProcedure.query(async ({ ctx }) => {
    if (!(await (await import('../_core/workspace')).isOperator(ctx.user as any))) return { ok: false as const, error: 'Platform operator only.' };
    const { backupStatus } = await import('../_core/backup');
    const { lastPrune, KEEP_DAILY, KEEP_MONTHLY } = await import('../_core/backupRetention');
    return { ok: true as const, last: await backupStatus(), prune: await lastPrune(), policy: { daily: KEEP_DAILY, monthly: KEEP_MONTHLY } };
  }),

  /** -304: what the retention rule would keep / remove right now (operator; changes nothing). */
  backupRetentionPreview: adminProcedure.query(async ({ ctx }) => {
    if (!(await (await import('../_core/workspace')).isOperator(ctx.user as any))) return { ok: false as const, error: 'Platform operator only.' };
    const { pruneBackups } = await import('../_core/backupRetention');
    return { ok: true as const, preview: await pruneBackups({ dryRun: true }) };
  }),

  /** Run an encrypted, verified backup to private storage now (owner only). */
  runBackupNow: adminProcedure.mutation(async ({ ctx }) => {
    if (!(await (await import('../_core/workspace')).isOperator(ctx.user as any))) return { ok: false as const, error: 'Platform operator only.' };
    const { runBackup } = await import('../_core/backup');
    const r = await runBackup('manual');
    return { ok: r.ok, last: r, error: r.error };
  }),

  /**
   * Phase 1 / step 2 (team-visibility): one-shot backfill of the userId-based
   * createdById / assigneeId columns (migration 0045) from the existing data.
   *   - tasks: createdById ← resolve(createdBy name) ?? row owner;
   *            assigneeId  ← resolve(assignedTo name) ?? null
   *   - notes: createdById ← row owner (notes have no createdBy column);
   *            assigneeId  ← null
   * Admin-only, idempotent (safe to re-run). Returns counts. If it throws, the
   * 0045 columns almost certainly didn't get created — the error says so.
   */
  /**
   * Team-visibility read augmentation (Phase 1, step 2c). Tasks this user
   * should SEE but does not OWN (they live in another member's blob):
   *   - regular member / admin → tasks ASSIGNED to them by someone else
   *     (assigneeId==me, owned by another user);
   *   - WORKSPACE OWNER only  → every other member's tasks (full visibility).
   *     (Was any-admin; that exposed the owner's whole workspace to invited
   *     admins — see isOwnerCtxUser.)
   * The user's OWN tasks come through the normal appData.load path. Each row is
   * tagged `_sharedFromUserId` + `_readOnly` so the client renders it read-only
   * and excludes it from the user's own blob on save. Resilient: any failure
   * returns an empty list (the app falls back to just the user's own tasks).
   */
  sharedTasksForMe: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return { ok: false as const, tasks: [] as any[] };
    try {
      const { canOverride } = await import("../_core/access");
      const admin = await isOwnerCtxUser(ctx.user as any); // -253: override UI is the owner's; canOverride() decides each write
      const owner = await isOwnerCtxUser(ctx.user as any);
      // F12: "assigned to me" is decided by numeric ids only — see
      // _taskAssignedTo (raw assignees / primaryAssigneeId, or for a legacy
      // task with no id list the owner-save stamp). The `assignedTo` name is
      // never matched against my (editable) display name or email here.
      const isMineAssigned = (r: any): boolean => _taskAssignedTo(r, ctx.user.id);
      // Tasks owned by OTHERS: assigned to me (any assignee), or all if OWNER.
      // -339: plus every task (and subtask) of a project shared with me, directly or through a portfolio.
      const othersRows = await db.select().from(tasksTable).where(await _othersCond(tasksTable, ctx.user));
      const via = owner ? new Map<any, string>() : _rowsViaSharedProjects(othersRows, await _sharedProjectIds(db, ctx.user));
      // -344: and every task (and subtask) filed directly in a cluster shared with me.
      const viaCl = owner ? new Map<any, string>() : _rowsViaSharedClusters(othersRows, await _sharedClusters(db, ctx.user));
      const sharedRows = owner ? othersRows : othersRows.filter((r: any) => isMineAssigned(r) || via.has(r) || viaCl.has(r));
      // MY OWN tasks delegated to someone else (assignee set and != me; SQL
      // `!=` already excludes the null/unassigned rows).
      const delegatedRows = await db.select().from(tasksTable).where(and(eq(tasksTable.userId, ctx.user.id), ne(tasksTable.assigneeId, ctx.user.id)));
      // External-origin tasks (Nifty/LSI, Smartsheet/CF) must NEVER appear in the
      // shared view — they render through their own external-source path (source
      // chip + annotate modal). If such a task ever lands in a native blob and
      // gets mirrored here, skip it so it can't masquerade as a "shared" task.
      const isExternalOrigin = (t: any) => !!(t && (
        t.externalId || t._externalId ||
        ['nifty', 'smartsheet'].includes(String(t.source || t._source || '').toLowerCase()) ||
        /nifty|smartsheet/i.test(String(t._url || t.url || ''))
      ));
      const mapRow = (r: any, delegated: boolean) => {
        let t: any = null;
        try { t = JSON.parse(r.raw); } catch { return null; }
        if (!t) return null;
        if (isExternalOrigin(t)) return null;
        t._sharedFromUserId = r.userId;
        t._readOnly = true;
        // -354: comments typed on a task before it had updates were only ever shown to its owner.
        // They stay that way: nobody else is sent them. What people say to each other is in chat_messages.
        if (r.userId !== ctx.user.id) delete t.comments;
        if (!delegated && via.has(r) && !isMineAssigned(r)) t._viaProject = via.get(r);
        else if (!delegated && viaCl.has(r) && !isMineAssigned(r)) t._viaCluster = viaCl.get(r);
        if (delegated) { t._delegated = true; t._assigneeName = r.assignedTo || ''; }
        return t;
      };
      const tasks = [...sharedRows.map((r: any) => mapRow(r, false)), ...delegatedRows.map((r: any) => mapRow(r, true))].filter(Boolean);
      return { ok: true as const, admin, tasks };
    } catch (e: any) {
      console.error('[appData] shared tasks for user failed:', e); // → error log (audit F74)
      return { ok: false as const, tasks: [] as any[], error: String(e?.message || e) };
    }
  }),

  /**
   * Team-visibility for PROJECTS. Projects are blob-only (no relational table),
   * so we scan every member's `projects` blob (small data) and return projects
   * ASSIGNED to me by numeric id (assignees / primaryAssigneeId — F12: the
   * assignee/assignedTo NAME never counts) — or, for the workspace owner, all
   * other members' projects. Tagged _sharedFromUserId +
   * _readOnly. Resilient: any failure returns an empty list.
   */
  sharedProjectsForMe: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return { ok: false as const, projects: [] as any[] };
    try {
      const users = await _people(ctx.user);
      const me = users.find(u => u.id === ctx.user.id);
      const myKeys = new Set(_myAssigneeKeys(users, me));
      const { canOverride } = await import("../_core/access");
      const admin = await isOwnerCtxUser(ctx.user as any); // -253: override UI is the owner's; canOverride() decides each write
      const owner = await isOwnerCtxUser(ctx.user as any);
      // Audit F71: rows unchanged since the last call are not re-read or re-parsed.
      const rows = await _allParsedBlobs(db, 'projects', [], await _scope(ctx.user));
      const out: any[] = [];
      const meId = ctx.user.id;
      const assignedToMe = (p: any) => _idAssigned(p, meId); // F12: numeric ids only
      const assignedToOthers = (p: any) => Array.isArray(p.assignees) && p.assignees.map((x: any) => Number(x)).some((n: number) => n && n !== meId);
      // -339: the projects of a portfolio shared with me come too.
      const how = new Map<string, { portfolio?: boolean; cluster?: string }>();
      const viaShare = owner ? new Map<number, Set<string>>() : await _sharedProjectIds(db, ctx.user, how);
      for (const r of rows) {
        const arr: any = r.value;
        if (!Array.isArray(arr)) continue;
        if (r.userId === ctx.user.id) {
          // MY OWN projects that I've assigned to someone else → "delegated".
          // (My own un-delegated projects come through the normal load path.)
          for (const p of arr) {
            if (!p) continue;
            const assigneeName = p.assignee || p.assignedTo || '';
            const assignee = String(assigneeName).trim().toLowerCase();
            if ((assignee && !myKeys.has(assignee)) || assignedToOthers(p)) {
              out.push({ ...p, _sharedFromUserId: r.userId, _readOnly: true, _delegated: true, _assigneeName: assigneeName });
            }
          }
        } else {
          // OTHER members' projects: assigned to me, or all of them if I'm admin.
          for (const p of arr) {
            if (!p) continue;
            if (owner || assignedToMe(p)) {
              out.push({ ...p, _sharedFromUserId: r.userId, _readOnly: true });
            } else if (viaShare.get(r.userId)?.has(String(p.id))) {
              const h = how.get(r.userId + ':' + String(p.id)) || {};
              out.push({ ...p, _sharedFromUserId: r.userId, _readOnly: true, ...(h.portfolio ? { _viaPortfolio: true } : {}), ...(h.cluster ? { _viaCluster: h.cluster } : {}) });
            }
          }
        }
      }
      return { ok: true as const, admin, projects: out };
    } catch (e: any) {
      console.error('[appData] shared projects for user failed:', e); // → error log (audit F74)
      return { ok: false as const, projects: [] as any[], error: String(e?.message || e) };
    }
  }),

  /**
   * Team-visibility for PROGRAMS (portfolio roll-ups; blob-only array, same model
   * as projects). Returns programs assigned to me (any assignee / primary) — or,
   * for admins, all other members' programs — plus my own delegated ones.
   */
  sharedProgramsForMe: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return { ok: false as const, programs: [] as any[] };
    try {
      const users = await _people(ctx.user);
      const me = users.find(u => u.id === ctx.user.id);
      const myKeys = new Set(_myAssigneeKeys(users, me));
      const { canOverride } = await import("../_core/access");
      const admin = await isOwnerCtxUser(ctx.user as any); // -253: override UI is the owner's; canOverride() decides each write
      const owner = await isOwnerCtxUser(ctx.user as any);
      // Audit F71: rows unchanged since the last call are not re-read or re-parsed.
      const rows = await _allParsedBlobs(db, 'programs', [], await _scope(ctx.user));
      const out: any[] = [];
      const meId = ctx.user.id;
      const assignedToMe = (p: any) => _idAssigned(p, meId); // F12: numeric ids only
      const assignedToOthers = (p: any) => Array.isArray(p.assignees) && p.assignees.map((x: any) => Number(x)).some((n: number) => n && n !== meId);
      for (const r of rows) {
        const arr: any = r.value;
        if (!Array.isArray(arr)) continue;
        if (r.userId === ctx.user.id) {
          for (const p of arr) {
            if (!p) continue;
            const assigneeName = p.assignedTo || '';
            const assignee = String(assigneeName).trim().toLowerCase();
            if ((assignee && !myKeys.has(assignee)) || assignedToOthers(p)) {
              out.push({ ...p, _sharedFromUserId: r.userId, _readOnly: true, _delegated: true, _assigneeName: assigneeName });
            }
          }
        } else {
          for (const p of arr) {
            if (!p) continue;
            if (owner || assignedToMe(p)) {
              out.push({ ...p, _sharedFromUserId: r.userId, _readOnly: true });
            }
          }
        }
      }
      return { ok: true as const, admin, programs: out };
    } catch (e: any) {
      console.error('[appData] shared programs for user failed:', e); // → error log (audit F74)
      return { ok: false as const, programs: [] as any[], error: String(e?.message || e) };
    }
  }),

  /**
   * Team-visibility: edit a shared/delegated PROGRAM. Admin / owner / assignee.
   * Patch: name/status/description + multi-assignee + Primary Responsible.
   */
  updateSharedProgram: protectedProcedure
    .input(z.object({
      ownerUserId: z.number().int(),
      programId: z.string().min(1),
      patch: z.object({
        name: z.string().max(200).optional(),
        status: z.string().max(40).optional(),
        description: z.string().optional(),
        assignedTo: z.string().max(255).optional(),
        assignees: z.array(z.number().int()).optional(),
        assigneeNames: z.array(z.string().max(255)).optional(),
        primaryAssigneeId: z.number().int().nullable().optional(),
      }),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      try {
        const { canOverride } = await import("../_core/access");
        // Audit F61: read-modify-write under a row lock (SELECT … FOR UPDATE in
        // a transaction) — a concurrent edit can't be lost between read and write.
        let pendingShare: NewShare | null = null; // -345: told once the write is in
        const res = await _lockedBlob(db, input.ownerUserId, 'programs', async (stored) => {
          if (!stored) return { result: { ok: false as const, error: 'program not found' } };
          let arr: any;
          try { arr = JSON.parse(stored); } catch { return { result: { ok: false as const, error: 'bad data' } }; }
          if (!Array.isArray(arr)) return { result: { ok: false as const, error: 'bad data' } };
          const prog = arr.find((x: any) => x && String(x.id) === input.programId);
          if (!prog) return { result: { ok: false as const, error: 'program not found' } };
          // F12: an assignee is named by numeric id only, never by name/email.
          const allowed = (await canOverride(ctx.user as any, input.ownerUserId)) || input.ownerUserId === ctx.user.id
            || _idAssigned(prog, ctx.user.id);
          if (!allowed) return { result: { ok: false as const, error: 'not authorized' } };
          const q = input.patch;
          const wasProg = { assignees: prog.assignees, primaryAssigneeId: prog.primaryAssigneeId };
          if (q.name != null) prog.name = q.name;
          if (q.status != null) prog.status = q.status;
          if (q.description != null) prog.description = q.description;
          if (q.assignees != null) prog.assignees = q.assignees;
          if (q.assigneeNames != null) prog.assigneeNames = q.assigneeNames;
          if (q.primaryAssigneeId !== undefined) prog.primaryAssigneeId = q.primaryAssigneeId;
          if (q.primaryAssigneeId != null && Array.isArray(q.assignees) && Array.isArray(q.assigneeNames)) {
            const idx = q.assignees.indexOf(q.primaryAssigneeId);
            if (idx >= 0) prog.assignedTo = q.assigneeNames[idx];
          } else if (q.assignedTo != null) prog.assignedTo = q.assignedTo;
          pendingShare = newShare('programs', input.ownerUserId, wasProg, prog, ctx.user.id);
          return { write: JSON.stringify(arr), result: { ok: true as const } };
        });
        if (pendingShare && (res as any)?.ok) void noticeNewShares(db, ctx.user.id, [pendingShare]);
        return res;
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  /**
   * -344: CLUSTERS shared with me — other members' clusters that name me by id (the workspace
   * owner: every member's). A shared cluster brings its projects (sharedProjectsForMe, marked
   * _viaCluster) and the tasks filed in it (sharedTasksForMe, _viaCluster).
   */
  sharedClustersForMe: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return { ok: false as const, clusters: [] as any[] };
    try {
      const owner = await isOwnerCtxUser(ctx.user as any);
      const rows = await _allParsedBlobs(db, 'clusters', [], await _scope(ctx.user));
      const out: any[] = [];
      for (const r of rows) {
        if (r.userId === ctx.user.id || !Array.isArray(r.value)) continue;
        for (const c of r.value) {
          if (!c || c.id == null) continue;
          if (owner || _idAssigned(c, ctx.user.id)) out.push({ ...c, _sharedFromUserId: r.userId, _readOnly: true });
        }
      }
      return { ok: true as const, clusters: out };
    } catch (e: any) {
      console.error('[appData] shared clusters for user failed:', e); // → error log (audit F74)
      return { ok: false as const, clusters: [] as any[], error: String(e?.message || e) };
    }
  }),

  /**
   * -344: change a cluster shared with me: its name, icon, colour and who it is shared with.
   * Which projects and tasks are in it stays the owner's to change.
   */
  updateSharedCluster: protectedProcedure
    .input(z.object({
      ownerUserId: z.number().int(),
      clusterId: z.union([z.string().min(1).max(60), z.number().int()]),
      patch: z.object({
        name: z.string().trim().min(1).max(200).optional(),
        icon: z.string().max(16).optional(),
        color: z.string().regex(/^#[0-9a-fA-F]{3,8}$/).optional(),
        assignees: z.array(z.number().int()).max(100).optional(),
        assigneeNames: z.array(z.string().max(255)).max(100).optional(),
        primaryAssigneeId: z.number().int().nullable().optional(),
      }),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      if (input.ownerUserId === ctx.user.id) return { ok: false as const, error: 'Change your own clusters on the Clusters page' };
      const { sameWorkspace } = await import("../_core/workspace");
      if (!(await sameWorkspace(ctx.user as any, input.ownerUserId))) return { ok: false as const, error: 'cluster not found' };
      try {
        const { canOverride } = await import("../_core/access");
        let pendingShare: NewShare | null = null; // -345: told once the write is in
        const res = await _lockedBlob(db, input.ownerUserId, 'clusters', async (stored) => {
          if (!stored) return { result: { ok: false as const, error: 'cluster not found' } };
          let arr: any;
          try { arr = JSON.parse(stored); } catch { return { result: { ok: false as const, error: 'bad data' } }; }
          if (!Array.isArray(arr)) return { result: { ok: false as const, error: 'bad data' } };
          const cl = arr.find((x: any) => x && String(x.id) === String(input.clusterId));
          if (!cl) return { result: { ok: false as const, error: 'cluster not found' } };
          const allowed = (await canOverride(ctx.user as any, input.ownerUserId)) || _idAssigned(cl, ctx.user.id);
          if (!allowed) return { result: { ok: false as const, error: 'not authorized' } };
          const q = input.patch;
          if (q.assignees != null) {
            // only people of this workspace can be named
            const members = new Set((await _people(ctx.user)).map((u: any) => Number(u.id)));
            if (q.assignees.some((id) => !members.has(Number(id)))) return { result: { ok: false as const, error: 'pick people from the list' } };
          }
          const wasCl = { assignees: cl.assignees, primaryAssigneeId: cl.primaryAssigneeId };
          if (q.name != null) cl.name = q.name;
          if (q.icon != null) cl.icon = q.icon;
          if (q.color != null) cl.color = q.color;
          if (q.assignees != null) cl.assignees = q.assignees;
          if (q.assigneeNames != null) cl.assigneeNames = q.assigneeNames;
          if (q.primaryAssigneeId !== undefined) cl.primaryAssigneeId = q.primaryAssigneeId;
          pendingShare = newShare('clusters', input.ownerUserId, wasCl, cl, ctx.user.id);
          return { write: JSON.stringify(arr), result: { ok: true as const } };
        });
        if (pendingShare && (res as any)?.ok) void noticeNewShares(db, ctx.user.id, [pendingShare]);
        return res;
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  /**
   * Team-visibility for MIND MAPS (blob-only array; made shareable in migration
   * 0046). Same model as projects/programs — assignees + Primary Responsible.
   */
  sharedMindMapsForMe: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return { ok: false as const, mindmaps: [] as any[] };
    try {
      const users = await _people(ctx.user);
      const me = users.find(u => u.id === ctx.user.id);
      const myKeys = new Set(_myAssigneeKeys(users, me));
      const { canOverride } = await import("../_core/access");
      const admin = await isOwnerCtxUser(ctx.user as any); // -253: override UI is the owner's; canOverride() decides each write
      const owner = await isOwnerCtxUser(ctx.user as any);
      // Audit F71: rows unchanged since the last call are not re-read or re-parsed.
      const rows = await _allParsedBlobs(db, 'mindmaps', [], await _scope(ctx.user));
      const out: any[] = [];
      const meId = ctx.user.id;
      const assignedToMe = (p: any) => _idAssigned(p, meId); // F12: numeric ids only
      const assignedToOthers = (p: any) => Array.isArray(p.assignees) && p.assignees.map((x: any) => Number(x)).some((n: number) => n && n !== meId);
      for (const r of rows) {
        const arr: any = r.value;
        if (!Array.isArray(arr)) continue;
        if (r.userId === ctx.user.id) {
          for (const p of arr) {
            if (!p) continue;
            const assignee = String(p.assignedTo || '').trim().toLowerCase();
            if ((assignee && !myKeys.has(assignee)) || assignedToOthers(p)) {
              out.push({ ...p, _sharedFromUserId: r.userId, _readOnly: true, _delegated: true, _assigneeName: p.assignedTo || '' });
            }
          }
        } else {
          for (const p of arr) {
            if (!p) continue;
            if (owner || assignedToMe(p)) {
              out.push({ ...p, _sharedFromUserId: r.userId, _readOnly: true });
            }
          }
        }
      }
      return { ok: true as const, admin, mindmaps: out };
    } catch (e: any) {
      console.error('[appData] shared mindmaps for user failed:', e); // → error log (audit F74)
      return { ok: false as const, mindmaps: [] as any[], error: String(e?.message || e) };
    }
  }),

  /**
   * Team-visibility: edit a shared/delegated MIND MAP. Admin / owner / assignee.
   * Patch: name + multi-assignee + Primary Responsible (mind-map graph data is
   * the owner's; this only changes metadata + assignment).
   */
  updateSharedMindMap: protectedProcedure
    .input(z.object({
      ownerUserId: z.number().int(),
      mindmapId: z.string().min(1),
      patch: z.object({
        name: z.string().max(200).optional(),
        assignedTo: z.string().max(255).optional(),
        assignees: z.array(z.number().int()).optional(),
        assigneeNames: z.array(z.string().max(255)).optional(),
        primaryAssigneeId: z.number().int().nullable().optional(),
      }),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      try {
        const { canOverride } = await import("../_core/access");
        // Audit F61: read-modify-write under a row lock (SELECT … FOR UPDATE in
        // a transaction) — a concurrent edit can't be lost between read and write.
        return await _lockedBlob(db, input.ownerUserId, 'mindmaps', async (stored) => {
          if (!stored) return { result: { ok: false as const, error: 'mind map not found' } };
          let arr: any;
          try { arr = JSON.parse(stored); } catch { return { result: { ok: false as const, error: 'bad data' } }; }
          if (!Array.isArray(arr)) return { result: { ok: false as const, error: 'bad data' } };
          const mm = arr.find((x: any) => x && String(x.id) === input.mindmapId);
          if (!mm) return { result: { ok: false as const, error: 'mind map not found' } };
          // F12: an assignee is named by numeric id only, never by name/email.
          const allowed = (await canOverride(ctx.user as any, input.ownerUserId)) || input.ownerUserId === ctx.user.id
            || _idAssigned(mm, ctx.user.id);
          if (!allowed) return { result: { ok: false as const, error: 'not authorized' } };
          const q = input.patch;
          if (q.name != null) { mm.name = q.name; if (mm.title !== undefined) mm.title = q.name; }
          if (q.assignees != null) mm.assignees = q.assignees;
          if (q.assigneeNames != null) mm.assigneeNames = q.assigneeNames;
          if (q.primaryAssigneeId !== undefined) mm.primaryAssigneeId = q.primaryAssigneeId;
          if (q.primaryAssigneeId != null && Array.isArray(q.assignees) && Array.isArray(q.assigneeNames)) {
            const idx = q.assignees.indexOf(q.primaryAssigneeId);
            if (idx >= 0) mm.assignedTo = q.assigneeNames[idx];
          } else if (q.assignedTo != null) mm.assignedTo = q.assignedTo;
          return { write: JSON.stringify(arr), result: { ok: true as const } };
        });
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  /**
   * Team-visibility for SHEETS (Smartsheet-like spreadsheets; blob-only array,
   * made shareable in migration 0047). Same model as mind maps — assignees +
   * Primary Responsible. Unlike mind maps, shared sheets are CO-EDITABLE (the
   * grid data itself can be patched by an assignee), so members can work the
   * sheet together.
   */
  sharedSheetsForMe: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return { ok: false as const, sheets: [] as any[] };
    try {
      const users = await _people(ctx.user);
      const me = users.find(u => u.id === ctx.user.id);
      const myKeys = new Set(_myAssigneeKeys(users, me));
      const { canOverride } = await import("../_core/access");
      const admin = await isOwnerCtxUser(ctx.user as any); // -253: override UI is the owner's; canOverride() decides each write
      const owner = await isOwnerCtxUser(ctx.user as any);
      // Audit F71: rows unchanged since the last call are not re-read or re-parsed.
      const rows = await _allParsedBlobs(db, 'sheets', [], await _scope(ctx.user));
      const out: any[] = [];
      const meId = ctx.user.id;
      const assignedToMe = (p: any) => _idAssigned(p, meId); // F12: numeric ids only
      const assignedToOthers = (p: any) => Array.isArray(p.assignees) && p.assignees.map((x: any) => Number(x)).some((n: number) => n && n !== meId);
      for (const r of rows) {
        const arr: any = r.value;
        if (!Array.isArray(arr)) continue;
        if (r.userId === ctx.user.id) {
          for (const p of arr) {
            if (!p) continue;
            const assignee = String(p.assignedTo || '').trim().toLowerCase();
            if ((assignee && !myKeys.has(assignee)) || assignedToOthers(p)) {
              out.push({ ...p, _sharedFromUserId: r.userId, _readOnly: false, _delegated: true, _assigneeName: p.assignedTo || '' });
            }
          }
        } else {
          for (const p of arr) {
            if (!p) continue;
            if (owner || assignedToMe(p) || p.shareAll === true) {
              // 'view' shareMode makes the sheet read-only for recipients
              // (admins keep their full-edit powers; owner sees all).
              out.push({ ...p, _sharedFromUserId: r.userId, _readOnly: !admin && effShareMode(p, 'edit') === 'view' });
            }
          }
        }
      }
      return { ok: true as const, admin, sheets: out };
    } catch (e: any) {
      console.error('[appData] shared sheets for user failed:', e); // → error log (audit F74)
      return { ok: false as const, sheets: [] as any[], error: String(e?.message || e) };
    }
  }),

  /**
   * Team-visibility: edit a shared/delegated SHEET. Admin / owner / assignee may
   * patch the assignment metadata AND the grid contents (columns + rows), so a
   * sheet is genuinely collaborative. Writes back into the owner's blob.
   */
  updateSharedSheet: protectedProcedure
    .input(z.object({
      ownerUserId: z.number().int(),
      sheetId: z.string().min(1),
      patch: z.object({
        title: z.string().max(200).optional(),
        assignedTo: z.string().max(255).optional(),
        assignees: z.array(z.number().int()).optional(),
        assigneeNames: z.array(z.string().max(255)).optional(),
        primaryAssigneeId: z.number().int().nullable().optional(),
        columns: z.array(z.any()).optional(),
        rows: z.array(z.any()).optional(),
        theme: z.any().optional(),
        icon: z.string().max(16).optional(),
        color: z.string().max(32).optional(),
        shareAll: z.boolean().optional(),
        shareMode: z.enum(['view', 'edit']).optional(),
      }),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      try {
        const { canOverride } = await import("../_core/access");
        // Audit F61: read-modify-write under a row lock (SELECT … FOR UPDATE in
        // a transaction) — a concurrent edit can't be lost between read and write.
        return await _lockedBlob(db, input.ownerUserId, 'sheets', async (stored) => {
          if (!stored) return { result: { ok: false as const, error: 'sheet not found' } };
          let arr: any;
          try { arr = JSON.parse(stored); } catch { return { result: { ok: false as const, error: 'bad data' } }; }
          if (!Array.isArray(arr)) return { result: { ok: false as const, error: 'bad data' } };
          const sh = arr.find((x: any) => x && String(x.id) === input.sheetId);
          if (!sh) return { result: { ok: false as const, error: 'sheet not found' } };
          const admin = (await canOverride(ctx.user as any, input.ownerUserId));
          const isItemOwner = input.ownerUserId === ctx.user.id;
          const isAssignee = _idAssigned(sh, ctx.user.id); // F12: numeric ids only
          if (!(admin || isItemOwner || isAssignee || sh.shareAll === true)) return { result: { ok: false as const, error: 'not authorized' } };
          const q = input.patch;
          // Content edits require 'edit' permission (owner/admin always may).
          const hasContent = q.title != null || q.icon != null || q.color != null || q.theme !== undefined || q.columns != null || q.rows != null;
          if (hasContent && !(admin || isItemOwner) && effShareMode(sh, 'edit') === 'view')
            return { result: { ok: false as const, error: 'view-only: the owner shared this sheet without edit permission' } };
          // Assignment changes stay with owner/admin/assignees (a share-all
          // viewer can't reassign); share settings are owner/admin only.
          const hasAssign = q.assignees != null || q.assigneeNames != null || q.primaryAssigneeId !== undefined || q.assignedTo != null;
          if (hasAssign && !(admin || isItemOwner || isAssignee)) return { result: { ok: false as const, error: 'not authorized to change assignment' } };
          if ((q.shareAll !== undefined || q.shareMode !== undefined) && !(admin || isItemOwner))
            return { result: { ok: false as const, error: 'only the owner can change share settings' } };
          if (q.shareAll !== undefined) sh.shareAll = q.shareAll;
          if (q.shareMode !== undefined) sh.shareMode = q.shareMode;
          if (q.title != null) sh.title = q.title;
          if (q.icon != null) sh.icon = q.icon;
          // -254: a co-editor's columns/rows/theme are cleaned (ids, sizes, colours, enums) — they reach the owner's markup
          const SAN = await import("../_core/deckSheetSanitize");
          if (q.theme !== undefined) sh.theme = SAN.sanitizeTheme(q.theme);
          if (q.color != null) sh.color = SAN.safeColor(q.color);
          if (q.columns != null) sh.columns = SAN.sanitizeSheetColumns(q.columns);
          if (q.rows != null) sh.rows = SAN.sanitizeSheetRows(q.rows);
          if (q.assignees != null) sh.assignees = q.assignees;
          if (q.assigneeNames != null) sh.assigneeNames = q.assigneeNames;
          if (q.primaryAssigneeId !== undefined) sh.primaryAssigneeId = q.primaryAssigneeId;
          if (q.primaryAssigneeId != null && Array.isArray(q.assignees) && Array.isArray(q.assigneeNames)) {
            const idx = q.assignees.indexOf(q.primaryAssigneeId);
            if (idx >= 0) sh.assignedTo = q.assigneeNames[idx];
          } else if (q.assignedTo != null) sh.assignedTo = q.assignedTo;
          sh.updatedAt = new Date().toISOString();
          return { write: JSON.stringify(arr), result: { ok: true as const } };
        });
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  /**
   * Team-visibility for DECKS (slide presentations; blob-only array, migration
   * 0048). Same shareable + CO-EDITABLE model as sheets — assignees + Primary
   * Responsible, and the slides themselves can be patched by an assignee.
   */
  sharedDecksForMe: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return { ok: false as const, decks: [] as any[] };
    try {
      const users = await _people(ctx.user);
      const me = users.find(u => u.id === ctx.user.id);
      const myKeys = new Set(_myAssigneeKeys(users, me));
      const { canOverride } = await import("../_core/access");
      const admin = await isOwnerCtxUser(ctx.user as any); // -253: override UI is the owner's; canOverride() decides each write
      const owner = await isOwnerCtxUser(ctx.user as any);
      // Audit F71: rows unchanged since the last call are not re-read or re-parsed.
      const rows = await _allParsedBlobs(db, 'decks', [], await _scope(ctx.user));
      const out: any[] = [];
      const meId = ctx.user.id;
      const assignedToMe = (p: any) => _idAssigned(p, meId); // F12: numeric ids only
      const assignedToOthers = (p: any) => Array.isArray(p.assignees) && p.assignees.map((x: any) => Number(x)).some((n: number) => n && n !== meId);
      for (const r of rows) {
        const arr: any = r.value;
        if (!Array.isArray(arr)) continue;
        if (r.userId === ctx.user.id) {
          for (const p of arr) {
            if (!p) continue;
            const assignee = String(p.assignedTo || '').trim().toLowerCase();
            if ((assignee && !myKeys.has(assignee)) || assignedToOthers(p)) {
              out.push({ ...p, _sharedFromUserId: r.userId, _readOnly: false, _delegated: true, _assigneeName: p.assignedTo || '' });
            }
          }
        } else {
          for (const p of arr) {
            if (!p) continue;
            if (owner || assignedToMe(p) || p.shareAll === true) {
              out.push({ ...p, _sharedFromUserId: r.userId, _readOnly: !admin && effShareMode(p, 'edit') === 'view' });
            }
          }
        }
      }
      return { ok: true as const, admin, decks: out };
    } catch (e: any) {
      console.error('[appData] shared decks for user failed:', e); // → error log (audit F74)
      return { ok: false as const, decks: [] as any[], error: String(e?.message || e) };
    }
  }),

  /**
   * Team-visibility: edit a shared/delegated DECK. Admin / owner / assignee may
   * patch assignment metadata AND the slides, so a deck is collaborative.
   */
  updateSharedDeck: protectedProcedure
    .input(z.object({
      ownerUserId: z.number().int(),
      deckId: z.string().min(1),
      patch: z.object({
        title: z.string().max(200).optional(),
        assignedTo: z.string().max(255).optional(),
        assignees: z.array(z.number().int()).optional(),
        assigneeNames: z.array(z.string().max(255)).optional(),
        primaryAssigneeId: z.number().int().nullable().optional(),
        slides: z.array(z.any()).optional(),
        theme: z.any().optional(),
        icon: z.string().max(16).optional(),
        color: z.string().max(32).optional(),
        shareAll: z.boolean().optional(),
        shareMode: z.enum(['view', 'edit']).optional(),
      }),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      try {
        const { canOverride } = await import("../_core/access");
        // Audit F61: read-modify-write under a row lock (SELECT … FOR UPDATE in
        // a transaction) — a concurrent edit can't be lost between read and write.
        return await _lockedBlob(db, input.ownerUserId, 'decks', async (stored) => {
          if (!stored) return { result: { ok: false as const, error: 'deck not found' } };
          let arr: any;
          try { arr = JSON.parse(stored); } catch { return { result: { ok: false as const, error: 'bad data' } }; }
          if (!Array.isArray(arr)) return { result: { ok: false as const, error: 'bad data' } };
          const dk = arr.find((x: any) => x && String(x.id) === input.deckId);
          if (!dk) return { result: { ok: false as const, error: 'deck not found' } };
          const admin = (await canOverride(ctx.user as any, input.ownerUserId));
          const isItemOwner = input.ownerUserId === ctx.user.id;
          const isAssignee = _idAssigned(dk, ctx.user.id); // F12: numeric ids only
          if (!(admin || isItemOwner || isAssignee || dk.shareAll === true)) return { result: { ok: false as const, error: 'not authorized' } };
          const q = input.patch;
          const hasContent = q.title != null || q.icon != null || q.color != null || q.theme !== undefined || q.slides != null;
          if (hasContent && !(admin || isItemOwner) && effShareMode(dk, 'edit') === 'view')
            return { result: { ok: false as const, error: 'view-only: the owner shared this deck without edit permission' } };
          const hasAssign = q.assignees != null || q.assigneeNames != null || q.primaryAssigneeId !== undefined || q.assignedTo != null;
          if (hasAssign && !(admin || isItemOwner || isAssignee)) return { result: { ok: false as const, error: 'not authorized to change assignment' } };
          if ((q.shareAll !== undefined || q.shareMode !== undefined) && !(admin || isItemOwner))
            return { result: { ok: false as const, error: 'only the owner can change share settings' } };
          if (q.shareAll !== undefined) dk.shareAll = q.shareAll;
          if (q.shareMode !== undefined) dk.shareMode = q.shareMode;
          if (q.title != null) dk.title = q.title;
          if (q.icon != null) dk.icon = q.icon;
          // -254: a co-editor's slides/theme are cleaned (ids, geometry, colours, enums) — they reach the owner's markup
          const SAN = await import("../_core/deckSheetSanitize");
          if (q.theme !== undefined) dk.theme = SAN.sanitizeTheme(q.theme);
          if (q.color != null) dk.color = SAN.safeColor(q.color);
          if (q.slides != null) dk.slides = SAN.sanitizeSlides(q.slides);
          if (q.assignees != null) dk.assignees = q.assignees;
          if (q.assigneeNames != null) dk.assigneeNames = q.assigneeNames;
          if (q.primaryAssigneeId !== undefined) dk.primaryAssigneeId = q.primaryAssigneeId;
          if (q.primaryAssigneeId != null && Array.isArray(q.assignees) && Array.isArray(q.assigneeNames)) {
            const idx = q.assignees.indexOf(q.primaryAssigneeId);
            if (idx >= 0) dk.assignedTo = q.assigneeNames[idx];
          } else if (q.assignedTo != null) dk.assignedTo = q.assignedTo;
          dk.updatedAt = new Date().toISOString();
          return { write: JSON.stringify(arr), result: { ok: true as const } };
        });
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  /**
   * Team-visibility for the MONEY page (personal finance). The finance blob
   * is ONE OBJECT per user (accounts/transactions/budgets/bills/goals) with
   * a `share` block {assignees, assigneeNames, primaryAssigneeId, shareAll,
   * shareMode}. Deliberately NOT owner/admin-visible-by-default like other
   * entities — finance is sensitive, so ONLY explicit per-account shares
   * (assignees) are returned — shareAll is ignored since audit F33 — and
   * there is no admin override on writes.
   * shareMode defaults to 'view' here (the safe default for money).
   */
  sharedFinanceForMe: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return { ok: false as const, budgets: [] as any[] };
    try {
      const users = await _people(ctx.user);
      // Audit F71: rows unchanged since the last call are not re-read or re-parsed.
      const rows = await _allParsedBlobs(db, 'finance', null, await _scope(ctx.user));
      const meId = ctx.user.id;
      const out: any[] = [];
      for (const r of rows) {
        if (r.userId === meId) continue;
        const fin: any = r.value;
        if (!fin || typeof fin !== 'object') continue;
        const sh = fin.share || {};
        // Audit F33: only explicit per-account shares grant access to Money.
        // "Share with everyone" (shareAll) matched every row in users — the
        // demo account included — and is no longer honoured (the client turns
        // old shareAll budgets into explicit lists).
        const mine = Array.isArray(sh.assignees) && sh.assignees.map((x: any) => Number(x)).includes(meId);
        if (!mine) continue;
        const u = users.find(x => x.id === r.userId);
        out.push({ ownerUserId: r.userId, ownerName: (u && (u.name || u.email)) || ('user ' + r.userId), finance: fin, _readOnly: effShareMode(sh, 'view') === 'view' });
      }
      return { ok: true as const, budgets: out };
    } catch (e: any) {
      console.error('[appData] shared budgets for user failed:', e); // → error log (audit F74)
      return { ok: false as const, budgets: [] as any[], error: String(e?.message || e) };
    }
  }),

  /**
   * Co-edit a budget shared with you. Whole-object replace (the Money client
   * works on the full object), EXCEPT the owner's `share` block, which is
   * preserved unless the caller IS the owner — an edit-recipient can't grant
   * themselves different permissions or reassign the share.
   */
  updateSharedFinance: protectedProcedure
    // baseRev: the budget revision the editor's copy was loaded at. A write
    // from an older copy is refused and the current budget is sent back, so a
    // stale co-editor can't wipe newer synced transactions or paid bills.
    .input(z.object({ ownerUserId: z.number().int(), finance: z.string().max(4000000), baseRev: z.number().int().nullable().optional() }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      try {
        let next: any; try { next = JSON.parse(input.finance); } catch { return { ok: false as const, error: 'bad payload' }; }
        if (!next || typeof next !== 'object' || Array.isArray(next)) return { ok: false as const, error: 'bad payload' };
        // Audit F61: the revision check and the write happen under a row lock,
        // so two co-editors (or the bank-sync job) can't both pass the check.
        return await _lockedBlob(db, input.ownerUserId, 'finance', async (stored) => {
          if (!stored) return { result: { ok: false as const, error: 'budget not found' } };
          let cur: any; try { cur = JSON.parse(stored); } catch { return { result: { ok: false as const, error: 'bad data' } }; }
          const sh = (cur && cur.share) || {};
          const meId = ctx.user.id;
          const isItemOwner = input.ownerUserId === meId;
          // Audit F33: only an explicit per-account share grants access to
          // Money — "share with everyone" (shareAll) reached every account,
          // the demo account included, and is no longer honoured.
          const isAssignee = Array.isArray(sh.assignees) && sh.assignees.map((x: any) => Number(x)).includes(meId);
          if (!(isItemOwner || isAssignee)) return { result: { ok: false as const, error: 'not authorized' } };
          if (!isItemOwner && effShareMode(sh, 'view') === 'view')
            return { result: { ok: false as const, error: 'view-only: the owner shared this budget without edit permission' } };
          if (!isItemOwner) next.share = cur.share;
          const curRev = Number(cur._rev) || 0;
          if (input.baseRev != null && Number(input.baseRev) !== curRev) {
            return { result: { ok: false as const, conflict: true as const, error: 'This budget changed since you opened it.', finance: cur } };
          }
          // -276: a co-editor can't empty the budget (a shared copy has no
          // Replace import, so no allowEmpty here).
          if (financeWipeVerdict(cur, next, curRev) === 'empty') {
            console.error(`[money] refused a shared save that would empty the budget owner=${input.ownerUserId} by=${meId}`);
            return { result: { ok: false as const, conflict: true as const, error: 'That would empty the budget, so it was not saved.', finance: cur } };
          }
          next._rev = curRev + 1;
          return { write: JSON.stringify(next), result: { ok: true as const, rev: next._rev as number } };
        });
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  /**
   * Team-visibility for REPORTS (saved reports live nested in prefs.savedReports,
   * not a top-level column — so these endpoints read/patch the prefs blob).
   */
  sharedReportsForMe: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return { ok: false as const, reports: [] as any[] };
    try {
      const users = await _people(ctx.user);
      const me = users.find(u => u.id === ctx.user.id);
      const myKeys = new Set(_myAssigneeKeys(users, me));
      const { canOverride } = await import("../_core/access");
      const admin = await isOwnerCtxUser(ctx.user as any); // -253: override UI is the owner's; canOverride() decides each write
      const owner = await isOwnerCtxUser(ctx.user as any);
      // Audit F71: rows unchanged since the last call are not re-read or re-parsed.
      const rows = await _allParsedBlobs(db, 'prefs', {}, await _scope(ctx.user));
      const out: any[] = [];
      const meId = ctx.user.id;
      const assignedToMe = (p: any) => _idAssigned(p, meId); // F12: numeric ids only
      const assignedToOthers = (p: any) => Array.isArray(p.assignees) && p.assignees.map((x: any) => Number(x)).some((n: number) => n && n !== meId);
      for (const r of rows) {
        const prefs: any = r.value || {};
        const arr = Array.isArray(prefs.savedReports) ? prefs.savedReports : [];
        if (r.userId === ctx.user.id) {
          for (const p of arr) {
            if (!p) continue;
            const assignee = String(p.assignedTo || '').trim().toLowerCase();
            if ((assignee && !myKeys.has(assignee)) || assignedToOthers(p)) {
              out.push({ ...p, _sharedFromUserId: r.userId, _readOnly: true, _delegated: true, _assigneeName: p.assignedTo || '' });
            }
          }
        } else {
          for (const p of arr) {
            if (!p) continue;
            if (owner || assignedToMe(p)) {
              out.push({ ...p, _sharedFromUserId: r.userId, _readOnly: true });
            }
          }
        }
      }
      return { ok: true as const, admin, reports: out };
    } catch (e: any) {
      console.error('[appData] shared reports for user failed:', e); // → error log (audit F74)
      return { ok: false as const, reports: [] as any[], error: String(e?.message || e) };
    }
  }),

  updateSharedReport: protectedProcedure
    .input(z.object({
      ownerUserId: z.number().int(),
      reportId: z.string().min(1),
      patch: z.object({
        name: z.string().max(200).optional(),
        assignedTo: z.string().max(255).optional(),
        assignees: z.array(z.number().int()).optional(),
        assigneeNames: z.array(z.string().max(255)).optional(),
        primaryAssigneeId: z.number().int().nullable().optional(),
      }),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      try {
        const { canOverride } = await import("../_core/access");
        // Audit F61: read-modify-write under a row lock (SELECT … FOR UPDATE in
        // a transaction) — a concurrent edit can't be lost between read and write.
        return await _lockedBlob(db, input.ownerUserId, 'prefs', async (stored) => {
          if (!stored) return { result: { ok: false as const, error: 'report not found' } };
          let prefs: any;
          try { prefs = JSON.parse(stored); } catch { return { result: { ok: false as const, error: 'bad data' } }; }
          const arr = Array.isArray(prefs.savedReports) ? prefs.savedReports : [];
          const rep = arr.find((x: any) => x && String(x.id) === input.reportId);
          if (!rep) return { result: { ok: false as const, error: 'report not found' } };
          // F12: an assignee is named by numeric id only, never by name/email.
          const allowed = (await canOverride(ctx.user as any, input.ownerUserId)) || input.ownerUserId === ctx.user.id
            || _idAssigned(rep, ctx.user.id);
          if (!allowed) return { result: { ok: false as const, error: 'not authorized' } };
          const q = input.patch;
          if (q.name != null) rep.name = q.name;
          if (q.assignees != null) rep.assignees = q.assignees;
          if (q.assigneeNames != null) rep.assigneeNames = q.assigneeNames;
          if (q.primaryAssigneeId !== undefined) rep.primaryAssigneeId = q.primaryAssigneeId;
          if (q.primaryAssigneeId != null && Array.isArray(q.assignees) && Array.isArray(q.assigneeNames)) {
            const idx = q.assignees.indexOf(q.primaryAssigneeId);
            if (idx >= 0) rep.assignedTo = q.assigneeNames[idx];
          } else if (q.assignedTo != null) rep.assignedTo = q.assignedTo;
          prefs.savedReports = arr;
          return { write: JSON.stringify(prefs), result: { ok: true as const } };
        });
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  transferReportOwnership: adminProcedure
    .input(z.object({ ownerUserId: z.number().int(), reportId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      if (input.ownerUserId === ctx.user.id) return { ok: false as const, error: 'You already own this report.' };
      // -253: admin alone is not enough — never another member's way into the owner's data.
      if (!(await (await import('../_core/access')).canOverride(ctx.user as any, input.ownerUserId))) return { ok: false as const, error: 'Only the workspace owner can take over this '+'report'+'.' };
      try {
        // Audit F66: both writes in ONE transaction with both rows locked
        // (lower user id first, so two transfers can't deadlock), and the
        // receiver is written first — a failure can no longer lose the report.
        await db.insert(userAppData).values({ userId: ctx.user.id }).onDuplicateKeyUpdate({ set: { userId: ctx.user.id } });
        const run = async (tx: any) => {
          const lockPrefs = async (uid: number): Promise<any> => {
            const q = tx.select({ prefs: userAppData.prefs }).from(userAppData).where(eq(userAppData.userId, uid)).limit(1);
            const [r] = typeof q.for === 'function' ? await q.for('update') : await q;
            try { return JSON.parse((r as any)?.prefs || '{}') || {}; } catch { return {}; }
          };
          const [first, second] = input.ownerUserId < ctx.user.id ? [input.ownerUserId, ctx.user.id] : [ctx.user.id, input.ownerUserId];
          const locked: Record<number, any> = {};
          locked[first] = await lockPrefs(first);
          locked[second] = await lockPrefs(second);
          const ownerPrefs = locked[input.ownerUserId];
          const ownerArr = Array.isArray(ownerPrefs.savedReports) ? ownerPrefs.savedReports : [];
          const idx = ownerArr.findIndex((x: any) => x && String(x.id) === input.reportId);
          if (idx < 0) return { ok: false as const, error: 'report not found' };
          const item = ownerArr[idx];
          ownerArr.splice(idx, 1);
          const prev: number[] = Array.isArray(item.assignees) ? item.assignees.map((x: any) => Number(x)).filter((n: number) => !isNaN(n)) : [];
          if (!prev.includes(input.ownerUserId)) prev.push(input.ownerUserId);
          item.assignees = prev;
          item._prevOwnerUserId = input.ownerUserId;
          ownerPrefs.savedReports = ownerArr;
          const adminPrefs = locked[ctx.user.id];
          const adminArr = Array.isArray(adminPrefs.savedReports) ? adminPrefs.savedReports : [];
          if (adminArr.some((x: any) => x && String(x.id) === input.reportId)) item.id = String(item.id) + '-' + ctx.user.id;
          adminArr.push(item);
          adminPrefs.savedReports = adminArr;
          const now = new Date();
          await tx.update(userAppData).set({ prefs: JSON.stringify(adminPrefs), updatedAt: now }).where(eq(userAppData.userId, ctx.user.id));
          await tx.update(userAppData).set({ prefs: JSON.stringify(ownerPrefs), updatedAt: now }).where(eq(userAppData.userId, input.ownerUserId));
          return { ok: true as const, newOwnerUserId: ctx.user.id };
        };
        return await (typeof db.transaction === 'function' ? db.transaction(run) : run(db));
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  deleteSharedReport: protectedProcedure
    .input(z.object({ ownerUserId: z.number().int(), reportId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      try {
        const { canOverride } = await import("../_core/access");
        if (!((await canOverride(ctx.user as any, input.ownerUserId)) || input.ownerUserId === ctx.user.id)) return { ok: false as const, error: 'not authorized' };
        // Audit F61: under a row lock, like every shared write.
        return await _lockedBlob(db, input.ownerUserId, 'prefs', async (stored) => {
          if (!stored) return { result: { ok: true as const } };
          let prefs: any;
          try { prefs = JSON.parse(stored); } catch { return { result: { ok: false as const, error: 'bad data' } }; }
          if (!Array.isArray(prefs.savedReports)) return { result: { ok: true as const } };
          prefs.savedReports = prefs.savedReports.filter((x: any) => !(x && String(x.id) === input.reportId));
          return { write: JSON.stringify(prefs), result: { ok: true as const } };
        });
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  /**
   * Team-visibility for NOTES (relational table like tasks). A member (incl.
   * admins) sees notes where they're any assignee; only the WORKSPACE OWNER
   * sees all; plus my own delegated notes.
   */
  sharedNotesForMe: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return { ok: false as const, notes: [] as any[] };
    try {
      const { canOverride } = await import("../_core/access");
      const admin = await isOwnerCtxUser(ctx.user as any); // -253: override UI is the owner's; canOverride() decides each write
      const isMineAssigned = (r: any): boolean => {
        // Same rule as tasks (F12: numeric ids only — _taskAssignedTo), plus
        // the note's own shareAll flag. No name/email string is matched.
        try { if (JSON.parse(r.raw || '{}')?.shareAll === true) return true; } catch { return false; }
        return _taskAssignedTo(r, ctx.user.id);
      };
      const owner = await isOwnerCtxUser(ctx.user as any);
      // -339: plus the notes linked to a project shared with me.
      const othersRows = await db.select().from(notesTable).where(await _othersCond(notesTable, ctx.user));
      const via = owner ? new Map<any, string>() : _rowsViaSharedProjects(othersRows, await _sharedProjectIds(db, ctx.user));
      const sharedRows = owner ? othersRows : othersRows.filter((r: any) => isMineAssigned(r) || via.has(r));
      const delegatedRows = await db.select().from(notesTable).where(and(eq(notesTable.userId, ctx.user.id), ne(notesTable.assigneeId, ctx.user.id)));
      const mapRow = (r: any, delegated: boolean) => {
        let t: any = null;
        try { t = JSON.parse(r.raw); } catch { return null; }
        if (!t) return null;
        t._sharedFromUserId = r.userId;
        t._readOnly = true;
        // Notes default to view-only for recipients (legacy behaviour);
        // shareMode 'edit' lets them edit the body. Admins and the note's
        // owner (delegated rows) always can.
        t._canEditBody = admin || delegated || effShareMode(t, 'view') === 'edit';
        if (!delegated && via.has(r) && !isMineAssigned(r)) t._viaProject = via.get(r);
        if (delegated) { t._delegated = true; t._assigneeName = t.assignedTo || ''; }
        return t;
      };
      const notes = [...sharedRows.map((r: any) => mapRow(r, false)), ...delegatedRows.map((r: any) => mapRow(r, true))].filter(Boolean);
      return { ok: true as const, admin, notes };
    } catch (e: any) {
      console.error('[appData] shared notes for user failed:', e); // → error log (audit F74)
      return { ok: false as const, notes: [] as any[], error: String(e?.message || e) };
    }
  }),

  /**
   * Team-visibility: edit a shared/delegated NOTE — title + multi-assignee +
   * Primary. Writes the owner's blob AND the relational mirror (assigneeId/raw).
   */
  updateSharedNote: protectedProcedure
    .input(z.object({
      ownerUserId: z.number().int(),
      noteId: z.string().min(1),
      patch: z.object({
        title: z.string().max(512).optional(),
        bodyHtml: z.string().max(2000000).optional(),
        // Plain text derived from bodyHtml on the client (one note body, -240).
        body: z.string().max(2000000).optional(),
        assignedTo: z.string().max(255).optional(),
        assignees: z.array(z.number().int()).optional(),
        assigneeNames: z.array(z.string().max(255)).optional(),
        primaryAssigneeId: z.number().int().nullable().optional(),
        shareAll: z.boolean().optional(),
        shareMode: z.enum(['view', 'edit']).optional(),
      }),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      try {
        // Audit F61: the row is read with SELECT … FOR UPDATE inside a
        // transaction, so a concurrent edit can't be lost between read and write.
        return await _inTx(db, async (tx: any) => {
          const [row] = await _forUpdate(tx.select().from(notesTable).where(and(eq(notesTable.userId, input.ownerUserId), eq(notesTable.noteId, input.noteId))).limit(1));
          if (!row) return { ok: false as const, error: 'note not found' };
          const { canOverride } = await import("../_core/access");
          let rawNote: any = {};
          try { rawNote = JSON.parse(row.raw || '{}') || {}; } catch {}
          const admin = (await canOverride(ctx.user as any, input.ownerUserId));
          const isItemOwner = row.userId === ctx.user.id;
          // F12: numeric ids only (raw ids; the column only for a legacy note
          // with no id list). Same rule the reader uses.
          const isAssignee = _taskAssignedTo(row, ctx.user.id);
          const allowed = admin || isItemOwner || isAssignee || rawNote.shareAll === true
            || (await _rowInSharedProject(db, ctx.user, row, notesTable)); // -339: a note of a project shared with me (body edits still need shareMode 'edit')
          if (!allowed) return { ok: false as const, error: 'not authorized' };
          const p = input.patch;
          // Body edits need 'edit' permission (notes default to view-only).
          if (p.bodyHtml != null && !(admin || isItemOwner) && effShareMode(rawNote, 'view') === 'view')
            return { ok: false as const, error: 'view-only: the owner shared this note without edit permission' };
          // A share-all viewer can't reassign; share settings are owner/admin only.
          const hasAssign = p.assignees != null || p.assigneeNames != null || p.primaryAssigneeId !== undefined || p.assignedTo != null;
          if (hasAssign && !(admin || isItemOwner || isAssignee)) return { ok: false as const, error: 'not authorized to change assignment' };
          if ((p.shareAll !== undefined || p.shareMode !== undefined) && !(admin || isItemOwner))
            return { ok: false as const, error: 'only the owner can change share settings' };
          let primaryId: number | null | undefined = undefined;
          let primaryName: string | undefined = p.assignedTo ?? undefined;
          if (p.primaryAssigneeId !== undefined) {
            primaryId = p.primaryAssigneeId;
            if (Array.isArray(p.assignees) && Array.isArray(p.assigneeNames) && p.primaryAssigneeId != null) {
              const idx = p.assignees.indexOf(p.primaryAssigneeId);
              if (idx >= 0) primaryName = p.assigneeNames[idx];
            }
          } else if (p.assignedTo != null && (isItemOwner || admin)) {
            // F12: a legacy name/email reassignment is resolved into an id only
            // when the item's owner (or an override) makes it, through the
            // unique-name/email map (an ambiguous name resolves to nobody). An
            // assignee sending a bare string changes only the label.
            const key = p.assignedTo.trim().toLowerCase();
            primaryId = key ? ((await _resolveUserIdMap(ctx.user as any)).get(key) ?? null) : null;
          }
          const applyTo = (t: any) => {
            if (p.title != null) t.title = p.title;
            if (p.bodyHtml != null) {
              t.bodyHtml = p.bodyHtml;
              if (p.body != null) t.body = p.body;
              t.updated = t.updatedAt = new Date().toISOString();
            }
            if (p.shareAll !== undefined) t.shareAll = p.shareAll;
            if (p.shareMode !== undefined) t.shareMode = p.shareMode;
            if (p.assignees != null) t.assignees = p.assignees;
            if (p.assigneeNames != null) t.assigneeNames = p.assigneeNames;
            if (p.primaryAssigneeId !== undefined) t.primaryAssigneeId = p.primaryAssigneeId;
            if (primaryName !== undefined) t.assignedTo = primaryName;
            else if (p.assignedTo != null) t.assignedTo = p.assignedTo;
          };
          // Step 3a: the relational row IS the store — the blob write that used
          // to happen here is gone (blob columns are frozen pre-3a snapshots).
          let newRaw = row.raw;
          try { const t = JSON.parse(row.raw || '{}'); applyTo(t); newRaw = JSON.stringify(t); } catch {}
          const set: Record<string, unknown> = { raw: newRaw };
          if (p.title != null) set.title = p.title.slice(0, 512);
          if (primaryId !== undefined) set.assigneeId = primaryId ?? null;
          await tx.update(notesTable).set(set).where(eq(notesTable.id, row.id));
          // The owner's history keeps the note as it was before a teammate's edit.
          if ((p.title != null || p.bodyHtml != null) && !isItemOwner && _noteTextChanged(row.raw, newRaw ?? '')) {
            const v = versionFromRaw(input.noteId, row.raw, 'shared', 'Before ' + (ctx.user.name || 'a teammate') + '’s edit');
            if (v) await recordNoteVersion(db, input.ownerUserId, v);
          }
          return { ok: true as const };
        });
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  /**
   * Team-visibility: let the ASSIGNEE (or an admin) change the STATUS of a task
   * that lives in another member's blob. Writes back to the owner's JSON blob
   * (source of truth) AND the relational mirror. Status-only — the assignee
   * can't rewrite the owner's title/notes/etc. Authorized by assigneeId.
   */
  updateSharedTaskStatus: protectedProcedure
    .input(z.object({
      ownerUserId: z.number().int(),
      taskId: z.string().min(1),
      status: z.string().min(1).max(32),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      let was = '';
      try {
        // Audit F61: the row is read with SELECT … FOR UPDATE inside a
        // transaction, so a concurrent edit can't be lost between read and write.
        const r: any = await _inTx(db, async (tx: any) => {
          const [row] = await _forUpdate(tx.select().from(tasksTable)
            .where(and(eq(tasksTable.userId, input.ownerUserId), eq(tasksTable.taskId, input.taskId)))
            .limit(1));
          if (!row) return { ok: false as const, error: 'task not found' };
          const { canOverride } = await import("../_core/access");
          const allowed = (await canOverride(ctx.user as any, row.userId)) || row.userId === ctx.user.id || _taskAssignedTo(row, ctx.user.id) // F12: numeric ids only
            || (await _rowInSharedProject(db, ctx.user, row, tasksTable)); // -339: a task of a project shared with me
          if (!allowed) return { ok: false as const, error: 'not authorized' };

          const isDone = /done|complete|completed|closed/i.test(input.status);
          const completedAt = isDone ? new Date().toISOString() : null;

          // Step 3a: relational row is the sole store (blob write removed).
          let newRaw = row.raw;
          try {
            const t = JSON.parse(row.raw || '{}');
            t.status = input.status;
            t.completedAt = completedAt;
            newRaw = JSON.stringify(t);
          } catch { /* keep old raw */ }
          await tx.update(tasksTable)
            .set({ status: input.status.slice(0, 32), completedAt: completedAt ? completedAt.slice(0, 40) : null, raw: newRaw })
            .where(eq(tasksTable.id, row.id));
          was = String(row.status ?? '');

          return { ok: true as const, status: input.status };
        });
        // -354: the task's owner hears about it (not when a status update already says so)
        if (r.ok && !(ctx as any).quietStatus) void noteTaskChange(ctx.user, input.ownerUserId, input.taskId, { status: { from: was, to: input.status } });
        return r as { ok: true; status: string } | { ok: false; error: string };
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  /**
   * Team-visibility: edit a task that lives in another member's blob (or your
   * own delegated task). Authorized by assignee / owner / admin. Applies a
   * field patch (title/status/priority/due/notes) to the owner's JSON blob AND
   * the relational mirror. Only these fields — structural fields stay the
   * owner's.
   */
  updateSharedTask: protectedProcedure
    .input(z.object({
      ownerUserId: z.number().int(),
      taskId: z.string().min(1),
      patch: z.object({
        title: z.string().max(512).optional(),
        status: z.string().max(32).optional(),
        priority: z.string().max(16).optional(),
        due: z.string().max(32).optional(),
        notes: z.string().optional(),
        assignedTo: z.string().max(255).optional(),
        // Multi-assignee model: full member list + the Primary Responsible.
        assignees: z.array(z.number().int()).optional(),
        assigneeNames: z.array(z.string().max(255)).optional(),
        primaryAssigneeId: z.number().int().nullable().optional(),
      }),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      const change: { status?: { from: string; to: string }; added?: number[] } = {};
      try {
        // Audit F61: the row is read with SELECT … FOR UPDATE inside a
        // transaction, so a concurrent edit can't be lost between read and write.
        const r: any = await _inTx(db, async (tx: any) => {
          const [row] = await _forUpdate(tx.select().from(tasksTable)
            .where(and(eq(tasksTable.userId, input.ownerUserId), eq(tasksTable.taskId, input.taskId))).limit(1));
          if (!row) return { ok: false as const, error: 'task not found' };
          const { canOverride } = await import("../_core/access");
          // Authorized: override (owner / granted admin), the task's owner, or a
          // member named on it by numeric id. F12: assignee = raw assignees /
          // primaryAssigneeId, or the owner-save stamp for a legacy task with no
          // id list — never a name/email match.
          const override = await canOverride(ctx.user as any, row.userId);
          const isItemOwner = row.userId === ctx.user.id;
          const allowed = override || isItemOwner || _taskAssignedTo(row, ctx.user.id)
            || (await _rowInSharedProject(db, ctx.user, row, tasksTable)); // -339: a task of a project shared with me
          if (!allowed) return { ok: false as const, error: 'not authorized' };
          const p = input.patch;
          const isDone = p.status != null && /done|complete|completed|closed/i.test(p.status);
          const completedAt = isDone ? new Date().toISOString() : null;
          // A legacy reassignment by name/email string (no ids in the patch):
          // resolved into the assigneeId stamp only when the task's OWNER (or an
          // override) makes it, through the unique name/email map. An assignee
          // sending a bare string changes only the label, not who has access.
          // Empty string clears the assignment.
          let newAssigneeId: number | null | undefined = undefined;
          if (p.assignedTo != null && (isItemOwner || override)) {
            const key = p.assignedTo.trim().toLowerCase();
            newAssigneeId = key ? ((await _resolveUserIdMap(ctx.user as any)).get(key) ?? null) : null;
          }
          // Multi-assignee: derive the Primary Responsible's id + display name so
          // the legacy single-assignee columns (assigneeId / assignedTo) keep
          // pointing at the primary — existing relational queries still work.
          let primaryId: number | null | undefined = newAssigneeId;
          let primaryName: string | undefined = p.assignedTo ?? undefined;
          if (p.primaryAssigneeId !== undefined) {
            primaryId = p.primaryAssigneeId;
            if (Array.isArray(p.assignees) && Array.isArray(p.assigneeNames) && p.primaryAssigneeId != null) {
              const idx = p.assignees.indexOf(p.primaryAssigneeId);
              if (idx >= 0) primaryName = p.assigneeNames[idx];
            }
          }
          const applyTo = (t: any) => {
            if (p.title != null) t.title = p.title;
            if (p.status != null) { t.status = p.status; t.completedAt = completedAt; }
            if (p.priority != null) t.priority = p.priority;
            if (p.due != null) t.due = p.due;
            if (p.notes != null) t.notes = p.notes;
            if (p.assignees != null) t.assignees = p.assignees;
            if (p.assigneeNames != null) t.assigneeNames = p.assigneeNames;
            if (p.primaryAssigneeId !== undefined) t.primaryAssigneeId = p.primaryAssigneeId;
            if (primaryName !== undefined) t.assignedTo = primaryName;
            else if (p.assignedTo != null) t.assignedTo = p.assignedTo;
          };

          // Step 3a: relational row is the sole store (blob write removed).
          let newRaw = row.raw;
          try { const t = JSON.parse(row.raw || '{}'); applyTo(t); newRaw = JSON.stringify(t); } catch { /* keep old raw */ }
          const set: Record<string, unknown> = { raw: newRaw };
          if (p.title != null) set.title = p.title.slice(0, 512);
          if (p.status != null) { set.status = p.status.slice(0, 32); set.completedAt = completedAt ? completedAt.slice(0, 40) : null; }
          if (p.priority != null) set.priority = p.priority.slice(0, 16);
          if (p.due != null) set.due = p.due.slice(0, 32);
          // Keep the relational single-assignee columns synced to the Primary.
          if (primaryName !== undefined) set.assignedTo = String(primaryName).slice(0, 255);
          else if (p.assignedTo != null) set.assignedTo = p.assignedTo.slice(0, 255);
          if (primaryId !== undefined) set.assigneeId = primaryId ?? null;
          await tx.update(tasksTable).set(set).where(eq(tasksTable.id, row.id));
          if (p.status != null) change.status = { from: String(row.status ?? ''), to: p.status };
          try { change.added = addedShareIds(JSON.parse(row.raw || '{}'), JSON.parse(String(newRaw || '{}')), ctx.user.id); } catch { /* unreadable */ }

          return { ok: true as const };
        });
        if (r.ok) void noteTaskChange(ctx.user, input.ownerUserId, input.taskId, change); // -354
        return r as { ok: true } | { ok: false; error: string };
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  /**
   * Team-visibility: edit a shared/delegated PROJECT (blob-only, no mirror).
   * Admin / owner / assignee. Patch: name/status/due/desc/assignedTo.
   */
  updateSharedProject: protectedProcedure
    .input(z.object({
      ownerUserId: z.number().int(),
      projectId: z.string().min(1),
      patch: z.object({
        name: z.string().max(200).optional(),
        status: z.string().max(40).optional(),
        due: z.string().max(40).optional(),
        desc: z.string().optional(),
        assignedTo: z.string().max(255).optional(),
        assignees: z.array(z.number().int()).optional(),
        assigneeNames: z.array(z.string().max(255)).optional(),
        primaryAssigneeId: z.number().int().nullable().optional(),
      }),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      try {
        const { canOverride } = await import("../_core/access");
        // Audit F61: read-modify-write under a row lock (SELECT … FOR UPDATE in
        // a transaction) — a concurrent edit can't be lost between read and write.
        // -339: a project of a portfolio shared with me (read before the lock is taken).
        const viaPortfolio = input.ownerUserId !== ctx.user.id
          && !!(await _sharedProjectIds(db, ctx.user)).get(input.ownerUserId)?.has(input.projectId);
        let pendingShare: NewShare | null = null; // -345: told once the write is in
        const res = await _lockedBlob(db, input.ownerUserId, 'projects', async (stored) => {
          if (!stored) return { result: { ok: false as const, error: 'project not found' } };
          let arr: any;
          try { arr = JSON.parse(stored); } catch { return { result: { ok: false as const, error: 'bad data' } }; }
          if (!Array.isArray(arr)) return { result: { ok: false as const, error: 'bad data' } };
          const proj = arr.find((x: any) => x && String(x.id) === input.projectId);
          if (!proj) return { result: { ok: false as const, error: 'project not found' } };
          // Authorize: admin, owner, or a member named on the project by numeric
          // id (assignees / primaryAssigneeId). F12: the `assignee`/`assignedTo`
          // name or email string never authorizes — both are editable.
          const allowed = (await canOverride(ctx.user as any, input.ownerUserId)) || input.ownerUserId === ctx.user.id
            || _idAssigned(proj, ctx.user.id) || viaPortfolio;
          if (!allowed) return { result: { ok: false as const, error: 'not authorized' } };
          const q = input.patch;
          const wasProj = { assignees: proj.assignees, primaryAssigneeId: proj.primaryAssigneeId };
          if (q.name != null) proj.name = q.name;
          if (q.status != null) proj.status = q.status;
          if (q.due != null) proj.due = q.due;
          if (q.desc != null) proj.desc = q.desc;
          if (q.assignees != null) proj.assignees = q.assignees;
          if (q.assigneeNames != null) proj.assigneeNames = q.assigneeNames;
          if (q.primaryAssigneeId !== undefined) proj.primaryAssigneeId = q.primaryAssigneeId;
          // Keep legacy assignedTo pointed at the Primary Responsible's name.
          if (q.primaryAssigneeId != null && Array.isArray(q.assignees) && Array.isArray(q.assigneeNames)) {
            const idx = q.assignees.indexOf(q.primaryAssigneeId);
            if (idx >= 0) proj.assignedTo = q.assigneeNames[idx];
          } else if (q.assignedTo != null) proj.assignedTo = q.assignedTo;
          pendingShare = newShare('projects', input.ownerUserId, wasProj, proj, ctx.user.id);
          return { write: JSON.stringify(arr), result: { ok: true as const } };
        });
        if (pendingShare && (res as any)?.ok) void noticeNewShares(db, ctx.user.id, [pendingShare]);
        return res;
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  /**
   * Team-visibility: delete a shared item from the owner's blob (+ relational
   * mirror for tasks/notes). ADMIN or OWNER only — destructive.
   */
  deleteSharedItem: protectedProcedure
    .input(z.object({
      ownerUserId: z.number().int(),
      kind: z.enum(['tasks', 'projects', 'goals', 'ideas', 'notes', 'programs', 'mindmaps', 'sheets', 'decks']),
      itemId: z.string().min(1),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      try {
        const { canOverride } = await import("../_core/access");
        const allowed = (await canOverride(ctx.user as any, input.ownerUserId)) || input.ownerUserId === ctx.user.id;
        if (!allowed) return { ok: false as const, error: 'not authorized' };
        // Step 3a: tasks/notes/ideas live ONLY in their relational tables now —
        // delete the row directly and leave the frozen blob untouched. The
        // other kinds are still blob-backed and keep the blob filter.
        if (input.kind === 'tasks') {
          await db.delete(tasksTable).where(and(eq(tasksTable.userId, input.ownerUserId), eq(tasksTable.taskId, input.itemId)));
          return { ok: true as const };
        }
        if (input.kind === 'notes') {
          // -253: file the note in its owner's Trash first (30 days, restorable),
          // like a delete through the normal sync path.
          const [old] = await db.select({ raw: notesTable.raw }).from(notesTable).where(and(eq(notesTable.userId, input.ownerUserId), eq(notesTable.noteId, input.itemId))).limit(1);
          if (old) {
            try {
              const { versionFromRaw, recordNoteVersion } = await import("../_core/noteVersions");
              const v = versionFromRaw(input.itemId, old.raw, 'deleted', 'deleted by ' + (ctx.user.name || ctx.user.email || 'a teammate'));
              if (v) await recordNoteVersion(db, input.ownerUserId, v);
            } catch (e) { console.warn('[deleteSharedItem] trash copy failed', e); }
          }
          await db.delete(notesTable).where(and(eq(notesTable.userId, input.ownerUserId), eq(notesTable.noteId, input.itemId)));
          return { ok: true as const };
        }
        if (input.kind === 'ideas') {
          await db.delete(ideasTable).where(and(eq(ideasTable.userId, input.ownerUserId), eq(ideasTable.ideaId, input.itemId)));
          return { ok: true as const };
        }
        // Blob-backed kinds (projects/goals/programs/mindmaps/sheets/decks).
        // Audit F61: under a row lock, like every shared write.
        return await _lockedBlob(db, input.ownerUserId, input.kind, async (cur) => {
          if (!cur) return { result: { ok: true as const } };
          let arr: any;
          try { arr = JSON.parse(cur); } catch { return { result: { ok: true as const } }; /* blob unparseable */ }
          if (!Array.isArray(arr)) return { result: { ok: true as const } };
          const next = arr.filter((x: any) => x && String(x.id) !== input.itemId);
          return { write: JSON.stringify(next), result: { ok: true as const } };
        });
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  /**
   * Admin: TAKE OWNERSHIP of a shared TASK or PROJECT — move the item out of the
   * owner's blob into the admin's own workspace (admin becomes the owner of
   * record). The previous owner is kept on the item's `assignees` so they retain
   * access. For tasks, both users' relational mirrors are rebuilt. Non-destructive
   * to the item's data; only its storage owner changes.
   */
  transferItemOwnership: adminProcedure
    .input(z.object({
      ownerUserId: z.number().int(),
      kind: z.enum(['tasks', 'projects', 'programs', 'mindmaps', 'notes', 'sheets', 'decks']),
      itemId: z.string().min(1),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      if (input.ownerUserId === ctx.user.id) return { ok: false as const, error: 'You already own this item.' };
      // -253: admin alone is not enough — never another member's way into the owner's data.
      if (!(await (await import('../_core/access')).canOverride(ctx.user as any, input.ownerUserId))) return { ok: false as const, error: 'Only the workspace owner can take over this '+'item'+'.' };
      try {
        // Step 3a: tasks/notes are table-backed — read/write their arrays via
        // the relational store; blob-backed kinds keep using their columns.
        const RELATIONAL = input.kind === 'tasks' || input.kind === 'notes';
        const colOf = (k: string) => k === 'programs' ? userAppData.programs : k === 'mindmaps' ? userAppData.mindmaps : k === 'sheets' ? userAppData.sheets : k === 'decks' ? userAppData.decks : userAppData.projects;
        const setObj = (k: string, json: string): any => k === 'programs' ? { programs: json } : k === 'mindmaps' ? { mindmaps: json } : k === 'sheets' ? { sheets: json } : k === 'decks' ? { decks: json } : { projects: json };
        const readArr = async (uid: number): Promise<any[]> => {
          if (RELATIONAL) return readEntityArray(db, uid, input.kind as 'tasks' | 'notes');
          const [r] = await db.select({ v: colOf(input.kind) }).from(userAppData).where(eq(userAppData.userId, uid)).limit(1);
          try { const a = JSON.parse((r as any)?.v || '[]'); return Array.isArray(a) ? a : []; } catch { return []; }
        };
        const writeArr = async (uid: number, arr: any[], deleteIds?: string[]) => {
          if (RELATIONAL) return writeEntityArray(db, uid, input.kind as 'tasks' | 'notes', arr, { deleteIds });
          const json = JSON.stringify(arr);
          await db.update(userAppData).set({ ...setObj(input.kind, json), updatedAt: new Date() }).where(eq(userAppData.userId, uid));
          return json;
        };
        const ownerArr = await readArr(input.ownerUserId);
        const idx = ownerArr.findIndex((x: any) => x && String(x.id) === input.itemId);
        if (idx < 0) return { ok: false as const, error: 'item not found' };
        const item = ownerArr[idx];
        ownerArr.splice(idx, 1);
        // Keep the previous owner as an assignee so they retain access.
        const prev: number[] = Array.isArray(item.assignees) ? item.assignees.map((x: any) => Number(x)).filter((n: number) => !isNaN(n)) : [];
        if (!prev.includes(input.ownerUserId)) prev.push(input.ownerUserId);
        item.assignees = prev;
        item._prevOwnerUserId = input.ownerUserId;
        const adminArr = await readArr(ctx.user.id);
        if (adminArr.some((x: any) => x && String(x.id) === input.itemId)) item.id = String(item.id) + '-' + ctx.user.id;
        adminArr.push(item);
        // Write the receiver first, then remove from the previous owner, so a
        // failure in between leaves a copy rather than losing the item.
        await writeArr(ctx.user.id, adminArr);
        await writeArr(input.ownerUserId, ownerArr, [input.itemId]);
        if (input.kind === 'tasks') await moveTaskThread(input.ownerUserId, input.itemId, ctx.user.id, String(item.id)); // -354: its updates come along
        return { ok: true as const, newOwnerUserId: ctx.user.id };
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  /**
   * DESTRUCTIVE (admin-only): delete EVERYTHING in the admin's shared view —
   * every task owned by another member, plus the admin's own delegated tasks.
   * Two safety gates:
   *   1. With no confirmCount → DRY RUN: returns the count + per-owner breakdown,
   *      deletes nothing.
   *   2. With confirmCount → only deletes if it EXACTLY matches the current
   *      computed total (forces you to have seen the preview; refuses on drift).
   * Removes from each owner's JSON blob AND the relational tasks mirror.
   */
  adminDeleteSharedTasks: adminProcedure
    .input(z.object({ confirmCount: z.number().int().optional() }))
    .mutation(async ({ ctx, input }) => {
      if (!(await isOwnerCtxUser(ctx.user as any))) return { ok: false as const, error: 'Workspace owner only.' }; // -253
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      try {
        // Scope = everything in the admin shared view:
        //   tasks owned by someone else  +  my own tasks delegated out.
        const others = await db.select().from(tasksTable).where(await _othersCond(tasksTable, ctx.user));
        const mineDelegated = await db.select().from(tasksTable).where(and(eq(tasksTable.userId, ctx.user.id), ne(tasksTable.assigneeId, ctx.user.id)));
        const rows = others.concat(mineDelegated);
        const total = rows.length;

        const users = await _people(ctx.user);
        const nameById = new Map(users.map(u => [u.id, u.name || u.email || ('user ' + u.id)]));
        const byOwnerMap = new Map<number, number>();
        for (const r of rows) byOwnerMap.set(r.userId, (byOwnerMap.get(r.userId) || 0) + 1);
        const byOwner = Array.from(byOwnerMap.entries()).map(([userId, count]) => ({ userId, name: nameById.get(userId) || ('user ' + userId), count }));

        // Gate 1: dry run.
        if (input.confirmCount == null) {
          return { ok: true as const, preview: true as const, total, byOwner, sample: rows.slice(0, 12).map(r => ({ title: r.title, owner: nameById.get(r.userId) })) };
        }
        // Gate 2: count must match exactly.
        if (input.confirmCount !== total) {
          return { ok: false as const, error: `Count mismatch (you passed ${input.confirmCount}, current is ${total}). Re-run the preview and use the new number.`, total };
        }

        // Step 3a: the relational table is the sole task store — delete the
        // rows directly; frozen blobs stay untouched.
        for (const r of rows) { await db.delete(tasksTable).where(eq(tasksTable.id, r.id)); }
        return { ok: true as const, deleted: total, byOwner };
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  /**
   * Admin cleanup: remove NATIVE task rows that are duplicates of live Nifty/LSI
   * synced tasks. These are the copies that surface in the "Shared" view; the
   * real synced versions live in `external_tasks` and are left untouched, so the
   * sync keeps working — we just drop the stray native twins (matched by title).
   * Two gates, same as adminDeleteSharedTasks:
   *   - no confirmCount → DRY RUN (count + sample + unmatched), deletes nothing.
   *   - confirmCount → must EXACTLY equal the matched count, else refuses.
   * Deletes relational rows by PRIMARY KEY (immune to Nifty's long ids being
   * truncated in taskId) and best-effort-prunes each owner's JSON blob.
   */
  adminRemoveNiftyDuplicates: adminProcedure
    .input(z.object({ confirmCount: z.number().int().optional() }))
    .mutation(async ({ ctx, input }) => {
      if (!(await isOwnerCtxUser(ctx.user as any))) return { ok: false as const, error: 'Workspace owner only.' }; // -253
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'db unavailable' };
      try {
        const norm = (s: any) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
        // Live (non-removed) Nifty synced task titles — the records we KEEP.
        const wsScope = await _scope(ctx.user);
        const niftyRows = wsScope && !wsScope.length ? [] : await db.select({ title: externalTasks.title })
          .from(externalTasks)
          .where(wsScope
            ? and(eq(externalTasks.source, 'nifty'), isNull(externalTasks.removedAt), inArray(externalTasks.userId, wsScope))
            : and(eq(externalTasks.source, 'nifty'), isNull(externalTasks.removedAt)));
        const niftyTitles = new Set(niftyRows.map((r: any) => norm(r.title)).filter(Boolean));
        if (!niftyTitles.size) return { ok: false as const, error: 'No live Nifty tasks found to match against — aborting so nothing is deleted by mistake.' };
        // The "shared pool" the admin sees: every native task owned by someone
        // else, plus the admin's own delegated tasks.
        const others = await db.select().from(tasksTable).where(await _othersCond(tasksTable, ctx.user));
        const mineDelegated = await db.select().from(tasksTable).where(and(eq(tasksTable.userId, ctx.user.id), ne(tasksTable.assigneeId, ctx.user.id)));
        const pool = others.concat(mineDelegated);
        const dupes = pool.filter((r: any) => niftyTitles.has(norm(r.title)));
        const matched = dupes.length;
        const usersAll = await _people(ctx.user);
        const nameById = new Map(usersAll.map((u: any) => [u.id, u.name || u.email || ('user ' + u.id)]));
        const byOwnerMap = new Map<number, number>();
        for (const r of dupes) byOwnerMap.set(r.userId, (byOwnerMap.get(r.userId) || 0) + 1);
        const byOwner = Array.from(byOwnerMap.entries()).map(([userId, count]) => ({ userId, name: nameById.get(userId) || ('user ' + userId), count }));
        if (input.confirmCount == null) {
          const unmatched = pool.filter((r: any) => !niftyTitles.has(norm(r.title)));
          return {
            ok: true as const, preview: true as const,
            poolTotal: pool.length, willDelete: matched, byOwner,
            sample: dupes.slice(0, 12).map((r: any) => r.title),
            unmatched: unmatched.slice(0, 12).map((r: any) => r.title),
            unmatchedCount: unmatched.length,
          };
        }
        if (input.confirmCount !== matched) {
          return { ok: false as const, error: `Count mismatch (you passed ${input.confirmCount}, current match is ${matched}). Re-run the preview and use the new number.`, willDelete: matched };
        }
        // Step 3a: relational rows are the sole store — delete by primary key;
        // frozen blobs stay untouched.
        for (const r of dupes) { await db.delete(tasksTable).where(eq(tasksTable.id, r.id)); }
        return { ok: true as const, deleted: matched, byOwner };
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  backfillTeamVisibilityIds: adminProcedure.mutation(async ({ ctx }) => {
    if (!(await isOwnerCtxUser(ctx.user as any))) return { ok: false as const, error: 'Workspace owner only.' }; // -253
    const db = await getDb();
    if (!db) return { ok: false as const, error: 'db unavailable' };
    try {
      const usersList = await _people(ctx.user);
      // Same rule as _resolveUserIdMap (it IS that map): a name or email
      // claimed by two accounts resolves to nothing, or this backfill
      // re-creates the exact leak it is used to repair.
      _invalidateUserIdMap();
      const idMap = await _resolveUserIdMap(ctx.user as any);
      // This workspace's rows only (-278).
      const wsScope = await _scope(ctx.user);
      if (wsScope && !wsScope.length) return { ok: true as const, users: 0, tasksUpdated: 0, notesUpdated: 0 };
      const resolve = (s: string | null | undefined): number | null => {
        if (!s) return null;
        return idMap.get(String(s).trim().toLowerCase()) ?? null;
      };

      // tenancy: scoped by wsScope (unscoped only under vitest)
      const taskRows = wsScope ? await db.select().from(tasksTable).where(inArray(tasksTable.userId, wsScope)) : await db.select().from(tasksTable);
      let tasksUpdated = 0;
      for (const r of taskRows) {
        const createdById = resolve(r.createdBy) ?? r.userId;
        // F12: ids in the task's JSON first; a string only for a legacy task
        // that carries no id list (same as the owner-save stamp, _taskRow).
        let t: any = null;
        try { t = JSON.parse(r.raw || '{}'); } catch { t = null; }
        const assigneeId = t ? _stampAssigneeId(t, resolve) : resolve(r.assignedTo);
        await db.update(tasksTable).set({ createdById, assigneeId }).where(eq(tasksTable.id, r.id));
        tasksUpdated++;
      }

      // tenancy: scoped by wsScope (unscoped only under vitest)
      const noteRows = wsScope ? await db.select({ id: notesTable.id, userId: notesTable.userId }).from(notesTable).where(inArray(notesTable.userId, wsScope)) : await db.select({ id: notesTable.id, userId: notesTable.userId }).from(notesTable);
      let notesUpdated = 0;
      for (const r of noteRows) {
        await db.update(notesTable).set({ createdById: r.userId, assigneeId: null }).where(eq(notesTable.id, r.id));
        notesUpdated++;
      }

      return { ok: true as const, users: usersList.length, tasksUpdated, notesUpdated };
    } catch (e: any) {
      return { ok: false as const, error: String(e?.message || e) };
    }
  }),

  /**
   * -315 "Fix sharing": projects, programs, mind maps, sheets, decks and
   * reports shared by NAME before -273 are visible only to their owner (a
   * teammate needs to be named by account id). The workspace owner previews,
   * then applies, a one-time conversion: a name that belongs to exactly one
   * account of this workspace becomes that account's id; ambiguous or unknown
   * names are reported and left alone; items that already carry ids are not
   * touched. Rules in _core/sharingFix.ts.
   */
  fixSharingIds: protectedProcedure
    .input(z.object({ apply: z.boolean().default(false) }))
    .mutation(async ({ ctx, input }) => {
      if (!(await isOwnerCtxUser(ctx.user as any))) throw new TRPCError({ code: 'FORBIDDEN', message: 'Only the workspace owner can fix sharing.' });
      const db = await getDb();
      if (!db) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Database unavailable' });
      const { sharingIndex, planSharingFix, planReportsFix } = await import('../_core/sharingFix');
      const people = (await _people(ctx.user)).map((u) => ({ id: u.id, name: u.name, email: u.email }));
      const idx = sharingIndex(people);
      const nameOf = new Map(people.map((p) => [p.id, String(p.name || p.email || ('#' + p.id))]));
      const scope = await _scope(ctx.user);
      const LIST_COLS = ['projects', 'programs', 'mindmaps', 'sheets', 'decks'] as const;
      const parse = (s: any) => { if (s == null || s === '') return null; try { return JSON.parse(String(s)); } catch { return null; } };
      const fixes: any[] = [], skips: any[] = [];
      let itemsChanged = 0;
      if (!(scope && !scope.length)) {
        const cols: any = { userId: userAppData.userId, prefs: userAppData.prefs };
        for (const c of LIST_COLS) cols[c] = (userAppData as any)[c];
        // tenancy: scoped by scope (unscoped only under vitest)
        const rows: any[] = scope ? await db.select(cols).from(userAppData).where(inArray(userAppData.userId, scope)) : await db.select(cols).from(userAppData);
        for (const row of rows) {
          const uid = Number(row.userId);
          for (const col of LIST_COLS) {
            const plan = planSharingFix(col, uid, parse(row[col]), people, idx);
            fixes.push(...plan.fixes); skips.push(...plan.skips);
            if (!input.apply || !plan.next) continue;
            // Re-plan on the locked, current copy so an edit made since the read is kept.
            itemsChanged += await _lockedBlob(db, uid, col, async (stored) => {
              const p2 = planSharingFix(col, uid, parse(stored), people, idx);
              return { write: p2.next ? JSON.stringify(p2.next) : undefined, result: p2.fixes.length ? new Set(p2.fixes.map((f) => f.itemId)).size : 0 };
            });
          }
          const rp = planReportsFix(uid, parse(row.prefs), people, idx);
          fixes.push(...rp.fixes); skips.push(...rp.skips);
          if (input.apply && rp.nextPrefs) {
            itemsChanged += await _lockedBlob(db, uid, 'prefs', async (stored) => {
              const p2 = planReportsFix(uid, parse(stored), people, idx);
              return { write: p2.nextPrefs ? JSON.stringify(p2.nextPrefs) : undefined, result: p2.fixes.length ? new Set(p2.fixes.map((f) => f.itemId)).size : 0 };
            });
          }
        }
      }
      const show = (x: any) => ({ ...x, ownerName: nameOf.get(x.ownerId) || ('#' + x.ownerId) });
      return {
        ok: true as const,
        applied: input.apply,
        itemsToFix: new Set(fixes.map((f) => f.kind + ':' + f.ownerId + ':' + f.itemId)).size,
        itemsChanged: input.apply ? itemsChanged : 0,
        fixes: fixes.slice(0, 300).map(show),
        skips: skips.slice(0, 300).map(show),
        totalFixes: fixes.length,
        totalSkips: skips.length,
      };
    }),

  /**
   * Team starter layout.
   *
   * The workspace OWNER can publish the layout new teammates begin with, so
   * they land on a workspace shaped for how this team actually works instead
   * of all ~31 pages at once. It is only a STARTING POINT — the setup wizard
   * seeds from it and the member can change anything afterwards. Nothing here
   * can hide a page from someone who has already chosen otherwise.
   *
   * Stored as one JSON row in system_settings (same key/value table the
   * notificationSender and aiKey_* settings already use), so no migration.
   */
  setTeamStarterPreset: protectedProcedure
    .input(z.object({ preset: z.string().max(40).nullable(), layout: z.any().optional() }))
    .mutation(async ({ ctx, input }) => {
      // Gate on the OWNER, not isAdminUser — invited teammates are all admins.
      if (!(await isOwnerCtxUser(ctx.user as any))) {
        return { ok: false as const, error: 'Only the workspace owner can publish a team layout' };
      }
      const db = await getDb();
      if (!db) return { ok: false as const, error: 'no database' };
      try {
        const value = JSON.stringify({
          preset: input.preset,
          layout: input.layout ?? null,
          publishedAt: new Date().toISOString(),
        });
        const { wsIdOf, setWorkspaceSetting } = await import('../_core/workspace');
        const w = await wsIdOf(ctx.user as any);
        if (w === null) {
          // no workspace model (tests that predate workspaces): the old global row
          await db
            .insert(systemSettings)
            .values({ key: TEAM_PRESET_KEY, value })
            .onDuplicateKeyUpdate({ set: { value } });
        } else {
          await setWorkspaceSetting(w, TEAM_PRESET_KEY, value);
        }
        return { ok: true as const };
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message || e) };
      }
    }),

  getTeamStarterPreset: protectedProcedure.query(async ({ ctx }) => {
    const db = await getDb();
    if (!db) return null;
    try {
      const { wsIdOf, getWorkspaceSetting } = await import('../_core/workspace');
      const w = await wsIdOf(ctx.user as any);
      if (w !== null) {
        const v = await getWorkspaceSetting(w, TEAM_PRESET_KEY);
        return v ? JSON.parse(v) : null;
      }
      const rows = await db
        .select({ value: systemSettings.value })
        .from(systemSettings)
        .where(eq(systemSettings.key, TEAM_PRESET_KEY));
      if (!rows.length) return null;
      return JSON.parse(rows[0].value);
    } catch {
      // A malformed row must not break onboarding — fall back to no preset.
      return null;
    }
  }),
});
