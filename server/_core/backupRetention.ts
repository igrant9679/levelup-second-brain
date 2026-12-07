/**
 * How long nightly backups are kept (build -304).
 *
 * Before this, every nightly backup stayed in private storage for ever, and
 * the Privacy page had a "[backup retention period]" placeholder.
 *
 * The rule (owner's choice, 2026-12-06):
 *   - the backups of the 30 most recent DAYS that have one (every file of
 *     those days, nightly and manual) — counted by days that have a backup,
 *     not by calendar, so a run of failed nights never eats into it;
 *   - plus the FIRST backup of each of the last 12 calendar months
 *     (this month included);
 *   - everything older goes.
 *
 * Safety:
 *   - it runs only right after a backup was made AND verified (runBackup);
 *   - nothing is removed while there are no more than 30 backups;
 *   - only files named like ours ("levelup-YYYY-MM-DD-nightly|manual….lubk")
 *     are ever considered — anything else in the folder is left alone;
 *   - at most 60 removals per run;
 *   - on Google Drive a removed backup goes to the Drive TRASH (recoverable
 *     for about 30 days), not deleted outright.
 *
 * The plan is pure (planRetention) and the storage calls are injectable, so
 * the rule is tested without a real store (server/backupRetention.test.ts).
 */
import { getSystemSetting, setSystemSetting } from "../db";

export const KEEP_DAILY = 30;
export const KEEP_MONTHLY = 12;
export const MAX_REMOVE_PER_RUN = 60;

const NAME_RE = /^levelup-(\d{4}-\d{2}-\d{2})-(nightly|manual)(?:_[0-9a-z]{1,16})?\.lubk$/i;

export type BackupFileRef = { provider: "drive" | "s3"; id: string; name: string; createdAt: string | null };
export type DatedBackup = BackupFileRef & { date: string; reason: "nightly" | "manual" };

export function parseBackupName(name: string): { date: string; reason: "nightly" | "manual" } | null {
  const m = NAME_RE.exec(String(name || ""));
  if (!m) return null;
  const date = m[1];
  if (Number.isNaN(Date.parse(date + "T00:00:00Z"))) return null;
  return { date, reason: m[2].toLowerCase() as "nightly" | "manual" };
}

function monthsBack(todayYmd: string, n: number): Set<string> {
  const y = Number(todayYmd.slice(0, 4)), m = Number(todayYmd.slice(5, 7)) - 1;
  const out = new Set<string>();
  for (let i = 0; i < n; i++) {
    const d = new Date(Date.UTC(y, m - i, 1));
    out.add(d.toISOString().slice(0, 7));
  }
  return out;
}

/** Which backups stay and which go. Files that don't look like ours are in neither list. */
export function planRetention(
  files: BackupFileRef[],
  todayYmd: string,
  opts: { daily?: number; monthly?: number } = {},
): { keep: DatedBackup[]; remove: DatedBackup[]; ignored: BackupFileRef[] } {
  const daily = opts.daily ?? KEEP_DAILY, monthly = opts.monthly ?? KEEP_MONTHLY;
  const dated: DatedBackup[] = [];
  const ignored: BackupFileRef[] = [];
  for (const f of files) {
    const p = parseBackupName(f.name);
    if (p) dated.push({ ...f, ...p }); else ignored.push(f);
  }
  // oldest first: by date, then by when the file was written, then by name
  dated.sort((a, b) => a.date.localeCompare(b.date) || String(a.createdAt || "").localeCompare(String(b.createdAt || "")) || a.name.localeCompare(b.name));
  if (dated.length <= daily) return { keep: dated, remove: [], ignored };

  const days = Array.from(new Set(dated.map((f) => f.date))).sort().reverse();
  const keepDays = new Set(days.slice(0, daily));
  const months = monthsBack(todayYmd, monthly);
  const firstOfMonth = new Map<string, DatedBackup>();
  for (const f of dated) {
    const ym = f.date.slice(0, 7);
    if (months.has(ym) && !firstOfMonth.has(ym)) firstOfMonth.set(ym, f);
  }
  const monthKeep = new Set(Array.from(firstOfMonth.values()));
  const keep: DatedBackup[] = [], remove: DatedBackup[] = [];
  for (const f of dated) (keepDays.has(f.date) || monthKeep.has(f) ? keep : remove).push(f);
  return { keep, remove, ignored };
}

export type PruneResult = {
  at: string; ok: boolean; dryRun?: boolean;
  total?: number; kept?: number; removed?: number; failed?: number; left?: number;
  oldestKept?: string | null; removedNames?: string[]; error?: string;
};

export type PruneIo = {
  list: () => Promise<BackupFileRef[]>;
  remove: (f: BackupFileRef) => Promise<boolean>;
};

const realIo: PruneIo = {
  list: async () => (await import("../storage")).listPrivateBackups(),
  remove: async (f) => (await import("../storage")).removePrivateBackup(f),
};

export async function pruneBackups(opts: { dryRun?: boolean; now?: Date; record?: boolean } = {}, io: PruneIo = realIo): Promise<PruneResult> {
  const now = opts.now || new Date();
  const at = now.toISOString();
  let result: PruneResult;
  try {
    const files = await io.list();
    const plan = planRetention(files, at.slice(0, 10));
    const batch = plan.remove.slice(0, MAX_REMOVE_PER_RUN);
    let removed = 0, failed = 0;
    const removedNames: string[] = [];
    if (!opts.dryRun) {
      for (const f of batch) {
        let okOne = false;
        try { okOne = await io.remove(f); } catch (e) { console.warn("[backup] could not remove", f.name, String((e as Error)?.message || e).slice(0, 160)); }
        if (okOne) { removed++; removedNames.push(f.name); } else failed++;
      }
    }
    result = {
      at, ok: failed === 0, dryRun: !!opts.dryRun,
      total: plan.keep.length + plan.remove.length,
      kept: plan.keep.length,
      removed: opts.dryRun ? 0 : removed,
      failed,
      left: opts.dryRun ? plan.remove.length : plan.remove.length - removed,
      oldestKept: plan.keep[0]?.date ?? null,
      removedNames: opts.dryRun ? batch.map((f) => f.name) : removedNames,
    };
    if (!opts.dryRun && removed) console.log(`[backup] retention: removed ${removed} old backup(s), kept ${plan.keep.length}${failed ? `, ${failed} could not be removed` : ""}`);
  } catch (e: any) {
    result = { at, ok: false, error: String(e?.message || e).slice(0, 300) };
    console.error("[backup] retention cleanup failed:", result.error);
  }
  if (!opts.dryRun && opts.record !== false) {
    try { await setSystemSetting("lastBackupPrune", JSON.stringify({ ...result, removedNames: (result.removedNames || []).slice(0, 20) })); } catch { /* status only */ }
  }
  return result;
}

export async function lastPrune(): Promise<PruneResult | null> {
  try { const v = await getSystemSetting("lastBackupPrune"); return v ? JSON.parse(v) : null; } catch { return null; }
}
