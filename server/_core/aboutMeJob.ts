/**
 * The nightly About me update (build -349). Each member who switched About me on is updated once a
 * night, after 02:00 in their own time zone, claimed in the send ledger so a restart never runs it
 * twice; Sundays (and the first run) rebuild it from scratch. Each update runs AS that member
 * (memberContext.setMember inside learn), so their workspace's AI key and allowance answer.
 * A member whose workspace is suspended or closed is skipped.
 */
import { eq } from "drizzle-orm";
import { job, isShuttingDown } from "./lifecycle";
import { learn, type AboutDeps } from "./aboutMe";

/** Who is due now. `now` and `deps` are for tests. Returns how many profiles were updated. */
export async function aboutMePass(opts: { now?: Date; deps?: AboutDeps } = {}): Promise<number> {
  const { getDb } = await import("../db");
  const db: any = await getDb();
  if (!db) return 0;
  const { aboutMe, userAppData } = await import("../../drizzle/schema");
  const { userTz, userNow } = await import("./userTime");
  const { claimSend } = await import("./sendLedger");
  const { activeMemberIds } = await import("./workspace");
  const now = opts.now || new Date();
  // tenancy: background — the members who switched About me on; each is handled on its own
  const rows: Array<{ userId: number; lastFullAt: number | null }> = await db.select({ userId: aboutMe.userId, lastFullAt: aboutMe.lastFullAt }).from(aboutMe).where(eq(aboutMe.enabled, 1));
  const active = await activeMemberIds();
  let done = 0;
  for (const r of rows) {
    if (isShuttingDown()) break;
    const userId = Number(r.userId);
    if (active && !active.has(userId)) continue;
    try {
      // tenancy: the member's own prefs (time zone)
      const [p] = await db.select({ prefs: userAppData.prefs }).from(userAppData).where(eq(userAppData.userId, userId)).limit(1);
      let prefs: any = {};
      try { prefs = p?.prefs ? JSON.parse(String(p.prefs)) : {}; } catch { prefs = {}; }
      const un = userNow(userTz(prefs), now);
      if (un.minutes < 120) continue; // after 02:00 their time
      if (!(await claimSend(db, userId, "about-me", un.ymd))) continue;
      const res = await learn(userId, { full: un.dow === 0 || !r.lastFullAt, now: now.getTime(), deps: opts.deps });
      // a failed update waits for tomorrow (the error is shown in Settings) rather than retrying all night
      if (!res.skipped) done++;
    } catch (e) {
      console.error("[about-me] update failed for a member:", String((e as any)?.message || e).slice(0, 200));
    }
  }
  return done;
}

let started = false;
export function startAboutMeJob(): void {
  if (started) return;
  started = true;
  const tick = () => { void job("about-me", async () => { await aboutMePass(); }).catch((e: any) => console.error("[about-me] pass failed:", String(e?.message || e))); };
  setTimeout(tick, 4 * 60_000);
  setInterval(tick, 30 * 60_000);
}
