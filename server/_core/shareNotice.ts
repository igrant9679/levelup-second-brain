/**
 * -345: tell a teammate when a project, a portfolio program or a cluster is shared with them.
 *
 * Sharing is a save: the owner (or a teammate allowed to change who it is shared with) adds an
 * account id to the item's `assignees` / `primaryAssigneeId`. The save paths that can do that —
 * per-item sync (applyBlobChanges), the old whole-list save, updateSharedProject /
 * updateSharedProgram / updateSharedCluster — work out who was ADDED (newShares / addedShareIds)
 * and hand the list to noticeNewShares, which emails each new person once:
 *   - only members of the sharer's workspace who are active, never the person who saved it;
 *   - one email per person, item and local day (send ledger), however often the list is saved;
 *   - not when the person turned "Email me when something is shared with me" off
 *     (prefs.notifications.shareEmails === false);
 *   - at most 40 a day per sharer;
 *   - kind "content": it names the item, so only the platform mail service or the workspace's own
 *     sender carries it.
 * Claude's tools save with `quiet` (they never send mail). The in-app notice (the bell and a toast)
 * is worked out in the teammate's own browser from what is shared with them.
 */
import { createHash } from "crypto";
import { eq } from "drizzle-orm";
import { userAppData, users } from "../../drizzle/schema";
import { sendEmail } from "./sendEmail";
import { emailTemplate } from "./emailTemplate";
import { appOrigin } from "./appOrigin";

export const SHARE_KINDS = ["projects", "programs", "clusters"] as const;
export type ShareKind = typeof SHARE_KINDS[number];
export const isShareKind = (k: string): k is ShareKind => (SHARE_KINDS as readonly string[]).includes(k);

export interface NewShare { kind: ShareKind; ownerId: number; itemId: string; name: string; added: number[] }

/** The account ids an item is shared with (assignees + primaryAssigneeId). */
export function shareIds(item: any): Set<number> {
  const out = new Set<number>();
  if (!item || typeof item !== "object") return out;
  if (Array.isArray(item.assignees)) for (const x of item.assignees) { const n = Number(x); if (Number.isInteger(n) && n > 0) out.add(n); }
  if (item.primaryAssigneeId != null) { const p = Number(item.primaryAssigneeId); if (Number.isInteger(p) && p > 0) out.add(p); }
  return out;
}
/** Who `after` is shared with that `before` was not (minus `skip`, the person saving). */
export function addedShareIds(before: any, after: any, skip?: number): number[] {
  const was = shareIds(before);
  return Array.from(shareIds(after)).filter((id) => !was.has(id) && id !== Number(skip));
}
/** One NewShare for an item, or null when nobody was added. */
export function newShare(kind: ShareKind, ownerId: number, before: any, after: any, actorId: number): NewShare | null {
  const added = addedShareIds(before, after, actorId);
  if (!added.length || !after || after.id == null) return null;
  return { kind, ownerId, itemId: String(after.id), name: String(after.name || after.title || "").slice(0, 200), added };
}
/** The whole-list save: compare the stored list with the new one. */
export function diffShareLists(kind: ShareKind, ownerId: number, beforeJson: string | null | undefined, afterJson: string | null | undefined, actorId: number): NewShare[] {
  const parse = (s: any) => { try { const v = s ? JSON.parse(s) : []; return Array.isArray(v) ? v : []; } catch { return []; } };
  const before = new Map<string, any>();
  for (const it of parse(beforeJson)) if (it && it.id != null && !before.has(String(it.id))) before.set(String(it.id), it);
  const out: NewShare[] = [];
  const seen = new Set<string>();
  for (const it of parse(afterJson)) {
    if (!it || it.id == null || seen.has(String(it.id))) continue;
    seen.add(String(it.id));
    const s = newShare(kind, ownerId, before.get(String(it.id)), it, actorId);
    if (s) out.push(s);
  }
  return out;
}

const NOUN: Record<ShareKind, string> = { projects: "project", programs: "portfolio program", clusters: "cluster" };
const COMES: Record<ShareKind, string> = {
  projects: "Its tasks, the notes linked to it and its project records come with it.",
  programs: "Every project in it comes with it, with their tasks and notes.",
  clusters: "Its projects and the tasks filed in it come with it.",
};
const PARAM: Record<ShareKind, string> = { projects: "project", programs: "program", clusters: "cluster" };
const esc = (s: string) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as any)[c]);
const firstName = (n: any) => String(n || "").trim().split(/\s+/)[0] || "";

/** The link that opens the item (the client reads ?shared=…&o=…&id=… at start-up). */
export function shareLink(s: Pick<NewShare, "kind" | "ownerId" | "itemId">): string {
  return `${appOrigin()}/?shared=${PARAM[s.kind]}&o=${Number(s.ownerId)}&id=${encodeURIComponent(s.itemId)}`;
}
export function shareEmail(s: NewShare, actorName: string, toName: string): { subject: string; html: string } {
  const who = actorName || "A teammate";
  const what = s.name || `a ${NOUN[s.kind]}`;
  const subject = `${who} shared the ${NOUN[s.kind]} “${what}” with you`;
  const hi = firstName(toName);
  const body = `${hi ? `<p>Hi ${esc(hi)},</p>` : ""}
    <p><strong>${esc(who)}</strong> shared the ${NOUN[s.kind]} <strong>${esc(what)}</strong> with you in LevelUp.</p>
    <p>${COMES[s.kind]}</p>
    <p style="font-size:12px;color:#888">You get this email because someone in your LevelUp workspace shared something with you. You can turn these emails off in LevelUp under Settings → Notifications.</p>`;
  return { subject, html: emailTemplate({ subject, body, cta: { label: `Open the ${NOUN[s.kind]}`, url: shareLink(s) } }) };
}

/** Test switches: off under vitest unless a test turns it on; `send` replaces sendEmail. */
export const _shareNotice = {
  enabled: !process.env.VITEST,
  send: null as null | ((p: Parameters<typeof sendEmail>[0]) => Promise<boolean>),
};

/** Fire-and-forget: never throws, never holds up the save. Returns how many emails went out. */
export async function noticeNewShares(db: any, actorId: number, shares: NewShare[]): Promise<number> {
  if (!_shareNotice.enabled || !db || !Array.isArray(shares)) return 0;
  const list = shares.filter((s) => s && isShareKind(s.kind) && Array.isArray(s.added) && s.added.length);
  if (!list.length) return 0;
  let sent = 0;
  try {
    const ws = await import("./workspace");
    const { claimSend, releaseSend } = await import("./sendLedger");
    const { rlHit } = await import("./rateLimit");
    const { dayIn, userTz } = await import("./userTime");
    const [actor] = await db.select({ id: users.id, name: users.name, workspaceId: users.workspaceId }).from(users).where(eq(users.id, actorId)).limit(1);
    if (!actor) return 0;
    const wsId = await ws.wsIdOf(actor as any);
    for (const s of list) {
      for (const rid of Array.from(new Set(s.added.map(Number)))) {
        if (!Number.isInteger(rid) || rid <= 0 || rid === Number(actorId)) continue;
        try {
          if (!(await ws.sameWorkspace(actor as any, rid))) continue;
          if (!(await ws.isActiveMember(rid))) continue;
          const [to] = await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(eq(users.id, rid)).limit(1);
          const addr = to?.email ? String(to.email).trim() : "";
          if (!addr) continue;
          // tenancy: the recipient's own prefs (their email choice and time zone)
          const [pr] = await db.select({ prefs: userAppData.prefs }).from(userAppData).where(eq(userAppData.userId, rid)).limit(1);
          let prefs: any = {};
          try { prefs = pr?.prefs ? JSON.parse(pr.prefs) : {}; } catch { prefs = {}; }
          if (prefs?.notifications?.shareEmails === false) continue;
          const key = "share:" + createHash("sha1").update(`${s.kind}|${s.ownerId}|${s.itemId}`).digest("hex").slice(0, 24);
          const period = dayIn(userTz(prefs), new Date());
          if (!(await claimSend(db, rid, key, period))) continue;
          if (!(await rlHit(`share-mail:${actorId}`, 40, 24 * 3_600_000))) { await releaseSend(db, rid, key, period); return sent; }
          const { subject, html } = shareEmail(s, String(actor.name || "").trim(), String(to.name || ""));
          const send = _shareNotice.send || sendEmail;
          const ok = await send({ to: addr, subject, html, senderUserId: null, workspaceId: wsId, recipientUserId: rid, kind: "content" });
          if (ok) sent++;
          else await releaseSend(db, rid, key, period);
        } catch (e) {
          console.error("[share-notice] one notice failed:", (e as Error)?.message);
        }
      }
    }
  } catch (e) {
    console.error("[share-notice] failed:", (e as Error)?.message);
  }
  return sent;
}
