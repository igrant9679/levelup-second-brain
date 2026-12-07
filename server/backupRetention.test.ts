/**
 * Build -304: nightly backups are kept for 30 days plus one a month for 12
 * months, then removed (moved to the storage's trash on Google Drive).
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("./db", () => ({ getSystemSetting: vi.fn(async () => null), setSystemSetting: vi.fn(async () => {}) }));

import { planRetention, parseBackupName, pruneBackups, type BackupFileRef } from "./_core/backupRetention";

const ymd = (d: Date) => d.toISOString().slice(0, 10);
function nightlies(fromYmd: string, days: number, opts: { skip?: (ymd: string) => boolean } = {}): BackupFileRef[] {
  const out: BackupFileRef[] = [];
  const start = new Date(fromYmd + "T08:00:00Z");
  for (let i = 0; i < days; i++) {
    const d = new Date(start.getTime() + i * 86400e3);
    const day = ymd(d);
    if (opts.skip?.(day)) continue;
    out.push({ provider: "drive", id: "id-" + day, name: `levelup-${day}-nightly_ab12cd34.lubk`, createdAt: d.toISOString() });
  }
  return out;
}

describe("backup names", () => {
  it("reads the date and kind from our file names only", () => {
    expect(parseBackupName("levelup-2026-11-07-nightly_0f3a9c21.lubk")).toEqual({ date: "2026-11-07", reason: "nightly" });
    expect(parseBackupName("levelup-2026-11-07-manual.lubk")).toEqual({ date: "2026-11-07", reason: "manual" });
    for (const n of ["levelup-2026-11-07-nightly.zip", "notes-2026-11-07.lubk", "levelup-latest.lubk", "levelup-2026-13-45-nightly.lubk", "Copy of levelup-2026-11-07-nightly.lubk"]) expect(parseBackupName(n), n).toBeNull();
  });
});

describe("the retention rule", () => {
  it("keeps everything while there are 30 backups or fewer", () => {
    const files = nightlies("2026-11-07", 30);
    const p = planRetention(files, "2026-12-06");
    expect(p.remove).toHaveLength(0);
    expect(p.keep).toHaveLength(30);
  });

  it("keeps the last 30 days plus the first backup of each of the last 12 months", () => {
    // a nightly every day from 2025-06-01 to 2026-12-06 (554 days)
    const files = nightlies("2025-06-01", 554);
    expect(files[files.length - 1].name).toContain("2026-12-06");
    const p = planRetention(files, "2026-12-06");
    const kept = p.keep.map((f) => f.date);
    // the 30 most recent days
    expect(kept).toContain("2026-12-06");
    expect(kept).toContain("2026-11-07");
    expect(kept).not.toContain("2026-11-06");
    // first of each month, Jan 2026 .. Dec 2026 (12 months incl. this one)
    for (const m of ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]) expect(kept).toContain(m + "-01");
    expect(kept).not.toContain("2025-12-01");   // 13 months ago: gone
    expect(kept).not.toContain("2026-10-02");
    // 30 days + the 11 month-firsts outside them (Dec 1 is inside the 30 days)
    expect(p.keep).toHaveLength(30 + 11);
    expect(p.keep.length + p.remove.length).toBe(554);
    expect(Math.min(...kept.map((d) => Date.parse(d)))).toBe(Date.parse("2026-01-01"));
  });

  it("counts days that HAVE a backup, so failed nights never shorten the history", () => {
    // backups failed for the whole of November: the last 30 backup-days reach back into October
    const files = nightlies("2026-08-01", 128, { skip: (d) => d.startsWith("2026-11") });
    const p = planRetention(files, "2026-12-06");
    const kept = new Set(p.keep.map((f) => f.date));
    const recent = Array.from(new Set(files.map((f) => f.name.slice(8, 18)))).sort().reverse().slice(0, 30);
    for (const d of recent) expect(kept.has(d), d).toBe(true);
    expect(kept.has("2026-10-08")).toBe(true);
  });

  it("keeps every file of a kept day (a manual backup next to the nightly) and the first of a month by time", () => {
    const files = nightlies("2026-01-01", 340);
    files.push({ provider: "drive", id: "m1", name: "levelup-2026-12-05-manual_1111aaaa.lubk", createdAt: "2026-12-05T15:00:00Z" });
    files.push({ provider: "drive", id: "m0", name: "levelup-2026-03-01-manual_0000aaaa.lubk", createdAt: "2026-03-01T02:00:00Z" });
    const p = planRetention(files, "2026-12-06");
    const keptIds = new Set(p.keep.map((f) => f.id));
    expect(keptIds.has("m1")).toBe(true);
    expect(keptIds.has("m0")).toBe(true);              // written before that day's nightly: the month's first
    expect(keptIds.has("id-2026-03-01")).toBe(false);  // one per month
  });

  it("never touches files that are not ours", () => {
    const files = [...nightlies("2025-01-01", 600), { provider: "drive" as const, id: "x", name: "levelup-notes-export.zip", createdAt: null }, { provider: "drive" as const, id: "y", name: "levelup-2020-01-01-weekly.lubk", createdAt: null }];
    const p = planRetention(files, "2026-12-06");
    expect(p.remove.find((f) => f.id === "x" || f.id === "y")).toBeUndefined();
    expect(p.ignored.map((f) => f.id).sort()).toEqual(["x", "y"]);
  });
});

describe("the cleanup run", () => {
  it("removes at most 60 per run, reports what is left, and a dry run removes nothing", async () => {
    const files = nightlies("2026-01-01", 340);   // 340 days → 340 − 41 to remove
    const removed: string[] = [];
    const io = { list: async () => files, remove: async (f: BackupFileRef) => { removed.push(f.id); return true; } };
    const dry = await pruneBackups({ dryRun: true, now: new Date("2026-12-06T09:00:00Z") }, io);
    expect(removed).toHaveLength(0);
    expect(dry).toMatchObject({ ok: true, dryRun: true, removed: 0, kept: 41, total: 340 });
    const r = await pruneBackups({ now: new Date("2026-12-06T09:00:00Z") }, io);
    expect(removed).toHaveLength(60);
    expect(r).toMatchObject({ ok: true, removed: 60, failed: 0, left: 340 - 41 - 60, kept: 41, oldestKept: "2026-01-01" });
    // oldest first
    expect(removed[0]).toBe("id-2026-01-02");
  });

  it("a removal that fails is counted and the rest go on; a listing that fails removes nothing", async () => {
    const files = nightlies("2026-09-01", 50);
    const io = { list: async () => files, remove: async (f: BackupFileRef) => { if (f.id.endsWith("09-02")) throw new Error("403"); return true; } };
    const r = await pruneBackups({ now: new Date("2026-10-20T09:00:00Z") }, io);
    expect(r.failed).toBe(1);
    expect(r.ok).toBe(false);
    expect((r.removed || 0) + (r.failed || 0)).toBe(r.total! - r.kept!);
    let calls = 0;
    const bad = await pruneBackups({ now: new Date() }, { list: async () => { throw new Error("Drive list failed (401)"); }, remove: async () => { calls++; return true; } });
    expect(bad.ok).toBe(false);
    expect(bad.error).toContain("401");
    expect(calls).toBe(0);
  });

  it("runs only after a backup was saved and verified", async () => {
    const fs = await import("fs");
    const src = fs.readFileSync(require("path").join(__dirname, "_core", "backup.ts"), "utf8");
    expect(src).toMatch(/if \(result\.ok\) \{\s*try \{ const \{ pruneBackups \} = await import\("\.\/backupRetention"\); await pruneBackups\(\); \}/);
  });
});
