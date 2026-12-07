/**
 * The browser checks (check:screens, check:dates, check:a11y, …) start a
 * headless Chrome. On a busy CI machine the first start sometimes fails, which
 * turned whole CI runs red with nothing wrong in the code (2026-12-07). They
 * now try up to three times.
 */
import { describe, it, expect } from "vitest";
// @ts-ignore — plain ESM helper shared by the check scripts
import { withRetries, LAUNCH_ATTEMPTS } from "../scripts/lib/headless.mjs";

describe("starting Chrome for the browser checks", () => {
  it("a failed start is tried again, and the first that works is used", async () => {
    let n = 0; const log: string[] = [];
    const got = await withRetries(async () => { n++; if (n < 3) throw new Error("Chrome did not start."); return "browser"; }, { pause: 1, log: (m: string) => log.push(m) });
    expect(got).toBe("browser");
    expect(n).toBe(3);
    expect(log).toEqual([
      "[headless] Chrome start 1 of 3 failed (Chrome did not start.) — trying again",
      "[headless] Chrome start 2 of 3 failed (Chrome did not start.) — trying again",
    ]);
  });
  it("gives up after three tries with the last error", async () => {
    let n = 0;
    await expect(withRetries(async () => { n++; throw new Error(`no ${n}`); }, { pause: 1, log: () => {} })).rejects.toThrow("no 3");
    expect(n).toBe(LAUNCH_ATTEMPTS);
    expect(LAUNCH_ATTEMPTS).toBe(3);
  });
  it("a start that works the first time is not repeated", async () => {
    let n = 0;
    expect(await withRetries(async () => { n++; return 1; }, { pause: 1, log: () => {} })).toBe(1);
    expect(n).toBe(1);
  });
});
