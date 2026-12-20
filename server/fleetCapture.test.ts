/**
 * Build -346: Mission Control adds a reminder task or a calendar event from the owner's email, and sends the
 * payments its email mentions for Money → Bills. Pure rules, then the REST door on a real express server.
 */
import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import express from "express";
import type { AddressInfo } from "net";

vi.mock("./db", () => ({ getDb: vi.fn(async () => null), getUserById: vi.fn(async () => null) }));

import { cleanCapture, captureArgs, createdId, alreadyOnDay, cleanMoneyFeed } from "./_core/fleetCapture";
import { makeFleetKey } from "./_core/fleet";
import { _setFleetStoreForTests, type FleetStore } from "./_core/fleetStore";
import { registerFleetRoutes } from "./_core/fleetApi";
import { _resetRateLimits } from "./_core/rateLimit";
import { runTool } from "./_core/mcpTools";
import { memory } from "./mcpMemory";

describe("capture rules", () => {
  it("cleans a task and turns it into create_task's arguments", () => {
    const c = cleanCapture({ kind: "task", ref: "mail:due:f-1", title: "Pay <Anthropic> $200", notes: "From your email", due: "2026-12-28", reminder: "2026-12-27T09:00", tags: ["Payment", "from email!"], priority: "High" });
    expect("error" in c).toBe(false);
    const { tool, args } = captureArgs(c as any);
    expect(tool).toBe("create_task");
    expect(args).toEqual({ title: "Pay ‹Anthropic› $200", notes: "From your email", due: "2026-12-28", reminder: "2026-12-27T09:00", tags: ["payment", "from-email"], priority: "High" });
  });
  it("drops a bad due day, reminder or priority rather than failing", () => {
    const c: any = cleanCapture({ kind: "task", ref: "r1", title: "x", due: "Friday", reminder: "tomorrow", priority: "Urgent" });
    expect(c.due).toBeNull();
    expect(c.reminder).toBeNull();
    expect(c.priority).toBeNull();
    expect(captureArgs(c).args).toEqual({ title: "x" });
  });
  it("needs a plain ref, a title and a known kind", () => {
    expect(cleanCapture({ kind: "task", title: "x" })).toEqual({ error: "ref is missing or not a plain id" });
    expect(cleanCapture({ kind: "task", ref: "a b", title: "x" })).toHaveProperty("error");
    expect(cleanCapture({ kind: "task", ref: "r" })).toEqual({ error: "title is missing" });
    expect(cleanCapture({ kind: "note", ref: "r", title: "x" })).toEqual({ error: "kind is task or event" });
  });
  it("events: a day, a start unless all day, an end only after the start", () => {
    expect(cleanCapture({ kind: "event", ref: "r", title: "x", date: "22 Dec" })).toHaveProperty("error");
    expect(cleanCapture({ kind: "event", ref: "r", title: "x", date: "2026-12-22" })).toHaveProperty("error");
    const c: any = cleanCapture({ kind: "event", ref: "inv:1", title: "Design review", date: "2026-12-22", start: "15:00", end: "14:00", location: "Teams" });
    expect(c.end).toBeNull();
    expect(captureArgs(c)).toEqual({ tool: "create_event", args: { title: "Design review", date: "2026-12-22", start: "15:00", location: "Teams" } });
    const all: any = cleanCapture({ kind: "event", ref: "inv:2", title: "Offsite", date: "2026-12-22", allDay: true, start: "09:00", notes: "From Sam" });
    expect(captureArgs(all).args).toEqual({ title: "Offsite", date: "2026-12-22", all_day: true, description: "From Sam" });
  });
  it("reads the id a tool made", () => {
    expect(createdId({ changed: { id: "42" } } as any)).toBe("42");
    expect(createdId({} as any)).toBeNull();
  });
  it("finds an event already on that day by its words", () => {
    const listing = "Calendar (1 day):\n2026-12-22 (Tue): \n  - 15:00 Design Review – Q1–16:00 · Teams · event #9";
    expect(alreadyOnDay(listing, "Design review: Q1")).toBe(true);
    expect(alreadyOnDay(listing, "Budget call")).toBe(false);
    expect(alreadyOnDay("2026-12-22 (Tue): nothing", "nothing")).toBe(false); // the heading line is not an event
  });
  it("cleans the money list", () => {
    const items = cleanMoneyFeed([
      { id: "due:f-1", kind: "due", merchant: "Anthropic", amount: "200", date: "2026-12-28", subject: "Your invoice", repeats: "monthly", mailbox: "Gmail", autopay: true },
      { id: "due:f-1", kind: "due", merchant: "dup" },
      { id: "pay:p-1", kind: "paid", merchant: "OpenRouter", amount: -5, date: "soon", currency: "eur" },
      { id: "x", kind: "refund", merchant: "Nope" },
      { id: "y", kind: "paid", merchant: "" },
    ]);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ amount: 200, currency: "USD", repeats: "monthly", autopay: true, date: "2026-12-28" });
    expect(items[1]).toMatchObject({ amount: null, date: null, currency: "USD", repeats: null, autopay: false });
    expect(cleanMoneyFeed("nope")).toEqual([]);
  });
});

describe("the arguments work with LevelUp for Claude's own tools", () => {
  it("a reminder task", async () => {
    const m = memory();
    const c: any = cleanCapture({ kind: "task", ref: "r", title: "Pay Railway $20", notes: "Due Jan 1 (from your email)", due: "2027-01-01", reminder: "2026-12-31T09:00", tags: ["payment", "email"], priority: "High" });
    const { tool, args } = captureArgs(c);
    const out = await runTool(tool, args, m.env());
    expect(out.isError).toBeFalsy();
    expect(createdId(out)).toBeTruthy();
    const t = JSON.parse(Array.from(m.tasks.values())[0] as string);
    expect(t).toMatchObject({ title: "Pay Railway $20", due: "2027-01-01", reminder: "2026-12-31T09:00", priority: "High", tags: ["payment", "email"] });
  });
  it("an event, timed and all day", async () => {
    const m = memory();
    for (const b of [{ kind: "event", ref: "a", title: "Design review", date: "2026-12-22", start: "15:00", end: "16:00", location: "Teams", notes: "Invited by Sam" }, { kind: "event", ref: "b", title: "Offsite", date: "2026-12-23", allDay: true }]) {
      const { tool, args } = captureArgs(cleanCapture(b) as any);
      const out = await runTool(tool, args, m.env());
      expect(out.isError, out.text).toBeFalsy();
      expect(createdId(out)).toBeTruthy();
    }
    const listing = await runTool("calendar", { from: "2026-12-22", to: "2026-12-23" }, m.env());
    expect(alreadyOnDay(listing.text.split("\n").filter((l) => !l.startsWith("2026-12-23") && !l.includes("Offsite")).join("\n"), "Design review")).toBe(true);
  });
});

describe("the capture and money doors", () => {
  const view = new Map<number, any>();
  const store = {
    async viewData(u: number) { return { ...(view.get(u) || {}) }; },
    async viewPatch(u: number, fn: (c: any) => any) { view.set(u, fn({ ...(view.get(u) || {}) })); },
  } as unknown as FleetStore;
  const k = makeFleetKey(1, 1);
  const calls: { name: string; args: any }[] = [];
  let calendarText = "Calendar:\n2026-12-22 (Tue): nothing";
  let server: any, base = "";
  beforeEach(async () => {
    _resetRateLimits();
    _setFleetStoreForTests(store);
    calls.length = 0;
    if (server) return;
    const app = express();
    app.use(express.json());
    registerFleetRoutes(app, {
      readKey: async (ws) => (ws === 1 ? k.stored : undefined),
      loadUser: async (id) => ({ id }),
      allowed: async () => true,
      seen: async () => {},
      notifyMode: async () => "off",
      push: async () => {},
      audit: async () => {},
      tool: async (_u, name, args) => {
        calls.push({ name, args });
        if (name === "calendar") return { text: calendarText };
        if (name === "create_task") return { text: "Added task #77", changed: { kind: "task", id: "77", action: "create" } };
        if (name === "create_event") return args.title === "Bad" ? { text: "Couldn't read the time.", isError: true } : { text: "Added event #9", changed: { kind: "event", id: "9", action: "create" } };
        return { text: "?", isError: true };
      },
    });
    await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => { server?.close(); _setFleetStoreForTests(null); });
  const send = (path: string, method: string, body: unknown, key = k.key) => fetch(base + path, { method, headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, j: await r.json() }));

  it("refuses a wrong key", async () => {
    expect((await send("/api/fleet/v1/capture", "POST", { kind: "task", ref: "a", title: "x" }, "luf_1_1_wrongwrongwrongwrongwrong")).status).toBe(401);
  });
  it("makes a task once per ref", async () => {
    const one = await send("/api/fleet/v1/capture", "POST", { kind: "task", ref: "mail:due:f-1", title: "Pay Anthropic", due: "2026-12-28" });
    expect(one).toMatchObject({ status: 200, j: { ok: true, existed: false, id: "77" } });
    const again = await send("/api/fleet/v1/capture", "POST", { kind: "task", ref: "mail:due:f-1", title: "Pay Anthropic", due: "2026-12-28" });
    expect(again.j).toMatchObject({ ok: true, existed: true, id: "77" });
    expect(calls.filter((c) => c.name === "create_task")).toHaveLength(1);
  });
  it("an event already on that day is not added again", async () => {
    calendarText = "Calendar:\n2026-12-22 (Tue): \n  - 15:00 Design review–16:00 · Work · event #3";
    const r = await send("/api/fleet/v1/capture", "POST", { kind: "event", ref: "inv:a", title: "Design review", date: "2026-12-22", start: "15:00" });
    expect(r.j).toMatchObject({ ok: true, existed: true, onCalendar: true });
    expect(calls.map((c) => c.name)).toEqual(["calendar"]);
    calendarText = "Calendar:\n2026-12-22 (Tue): nothing";
    const r2 = await send("/api/fleet/v1/capture", "POST", { kind: "event", ref: "inv:b", title: "Budget call", date: "2026-12-22", start: "10:00", end: "10:30" });
    expect(r2.j).toMatchObject({ ok: true, existed: false, id: "9" });
    expect(calls.find((c) => c.name === "create_event")!.args).toEqual({ title: "Budget call", date: "2026-12-22", start: "10:00", end: "10:30" });
  });
  it("says what the tool refused, and remembers nothing", async () => {
    const r = await send("/api/fleet/v1/capture", "POST", { kind: "event", ref: "inv:bad", title: "Bad", date: "2026-12-22", start: "10:00" });
    expect(r).toMatchObject({ status: 422, j: { error: "Couldn't read the time." } });
    expect(view.get(1)?.captured?.["inv:bad"]).toBeUndefined();
    expect((await send("/api/fleet/v1/capture", "POST", { kind: "event", ref: "inv:x", title: "x", date: "soon" })).status).toBe(400);
  });
  it("keeps the money list", async () => {
    const r = await send("/api/fleet/v1/money", "PUT", { items: [{ id: "due:1", kind: "due", merchant: "Railway", amount: 20, date: "2027-01-01" }, { id: "bad", kind: "x", merchant: "y" }] });
    expect(r.j).toEqual({ ok: true, count: 1 });
    expect(view.get(1).money.items[0]).toMatchObject({ merchant: "Railway", amount: 20 });
    expect(view.get(1).captured).toBeTruthy(); // the earlier captures are kept beside it
  });
});
