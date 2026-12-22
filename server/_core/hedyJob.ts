/**
 * Hedy in the background (build -349), every 5 minutes:
 *   - every 15 minutes per connection, bring in sessions that the webhook did not (a deploy, a
 *     failed delivery, sessions recorded while LevelUp was unreachable);
 *   - for people who switched "Send background to Hedy" on: about an hour before a timed calendar
 *     meeting that has something behind it, put its prep brief into the note at Hedy (kept until two
 *     hours after it starts), otherwise keep the note to About me. Written only when it changed.
 * Each member is handled as themself (setMember), so their workspace's AI key and allowance answer.
 */
import { createHash } from "crypto";
import { isShuttingDown, job } from "./lifecycle";
import * as src from "./meetingSources";
import { pushContext, syncHedy } from "./hedy";

export const PULL_EVERY = 15 * 60_000;
export const BRIEF_LEAD = 60;

export async function hedyPass(opts: { now?: Date; grid?: (userId: number) => Promise<any[]>; deps?: any } = {}): Promise<{ synced: number; sent: number }> {
  const now = opts.now || new Date();
  const { getDb } = await import("../db");
  const db: any = await getDb();
  if (!db) return { synced: 0, sent: 0 };
  const { activeMemberIds } = await import("./workspace");
  const active = await activeMemberIds();
  let synced = 0, sent = 0;
  for (const { userId } of await src.allSources()) {
    if (isShuttingDown()) break;
    if (active && !active.has(Number(userId))) continue;
    try {
      const conn = await src.getSource(userId);
      if (!conn) continue;
      if (conn.settings.import && (!conn.lastSyncAt || now.getTime() - conn.lastSyncAt >= PULL_EVERY)) {
        await syncHedy(userId, { now: now.getTime() });
        synced++;
      }
      if (conn.settings.sendContext && (await contextPass(db, userId, now, opts))) sent++;
    } catch (e) {
      console.error("[hedy] pass failed for a member:", String((e as any)?.message || e).slice(0, 200));
    }
  }
  return { synced, sent };
}

/** The note at Hedy for one member. True when it was written. */
async function contextPass(db: any, userId: number, now: Date, opts: { grid?: (userId: number) => Promise<any[]>; deps?: any }): Promise<boolean> {
  const { userTz, userNow, shiftDays } = await import("./userTime");
  const { claimSend } = await import("./sendLedger");
  const me = await import("./meetingEmail");
  const prefs = await me.prefsOf(db, userId);
  const un = userNow(userTz(prefs), now);
  const grid = opts.grid ? await opts.grid(userId) : await me.gridOf(db, userId);
  const evs = me.eventsStartingSoon(grid, prefs?.calSources?.hidden, un.ymd, shiftDays(un.ymd, 1), un.minutes, BRIEF_LEAD);
  for (const ev of evs) {
    const tag = createHash("sha1").update(`${ev.id}|${ev.title}`).digest("hex").slice(0, 12);
    const period = `${ev.date} ${ev.start} ${tag}`;
    if (!(await claimSend(db, userId, "hedy-context", period))) continue;
    (await import("./memberContext")).setMember(userId);
    const { buildPrep, factsEmpty, realPrepDeps } = await import("./meetingPrep");
    const deps = opts.deps || { ...realPrepDeps, ask: (await import("./meetingJob")).meetingIo().ask };
    const { facts, markdown } = await buildPrep(userId, ev, deps, now.getTime());
    if (factsEmpty(facts)) continue;
    const [h, m] = String(ev.start || "0:0").split(":").map(Number);
    const startMin = (ev.date === un.ymd ? 0 : 1440) + h * 60 + m;
    const until = now.getTime() + (startMin - un.minutes + 120) * 60_000;
    return (await pushContext(userId, { brief: { title: `${ev.title} at ${ev.start}`.slice(0, 160), md: markdown, until }, now: now.getTime() })) === "sent";
  }
  // no meeting coming up: keep the note to About me (and drop a brief whose meeting is over)
  const conn = await src.getSource(userId);
  const stale = conn?.settings.brief && conn.settings.brief.until <= now.getTime();
  return (await pushContext(userId, { ...(stale ? { brief: null } : {}), now: now.getTime() })) === "sent";
}

let started = false;
export function startHedyJob(): void {
  if (started) return;
  started = true;
  const tick = () => { void job("hedy", async () => { await hedyPass(); }).catch((e: any) => console.error("[hedy] pass failed:", String(e?.message || e))); };
  setTimeout(tick, 2 * 60_000);
  setInterval(tick, 5 * 60_000);
}
