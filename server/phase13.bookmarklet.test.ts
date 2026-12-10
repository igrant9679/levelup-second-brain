/**
 * Audit F2 (build -273): the bookmarklet never saves on a GET, and a POST
 * needs both the session and a same-origin Origin/Referer.
 */
import { describe, expect, it, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { AddressInfo } from "net";

const created: any[] = [];
const updated: any[] = [];
let existingRow: any = null;
let knownTags: string[] = [];
vi.mock("./db", () => ({
  getBookmarkByUrl: vi.fn(async () => existingRow),
  getAllBookmarkTags: vi.fn(async () => knownTags),
  createBookmark: vi.fn(async (b: any) => { created.push(b); }),
  updateBookmark: vi.fn(async (id: number, userId: number, patch: any) => { updated.push({ id, userId, patch }); }),
}));
vi.mock("./routers/bookmarks", () => ({
  extractPageMetadata: vi.fn(async () => ({ title: "Example <b>page</b>", description: null, favicon: null, ogImage: null, siteName: null })),
}));

import { registerBookmarkletRoutes } from "./_core/bookmarklet";

let base = "";
let server: any;
let signedIn = true;
beforeAll(async () => {
  const app = express();
  app.use(express.urlencoded({ extended: true }));
  registerBookmarkletRoutes(app as any, { authenticateRequest: async () => (signedIn ? { id: 7 } : null) });
  await new Promise<void>((r) => { server = app.listen(0, "127.0.0.1", () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server?.close());
beforeEach(() => { created.length = 0; updated.length = 0; signedIn = true; existingRow = null; knownTags = []; });

const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
const post = (headers: Record<string, string>, body: Record<string, string>) =>
  fetch(base + "/api/bookmarklet/save", { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: form(body) });

describe("bookmarklet (F2)", () => {
  it("GET only shows a confirm page with an escaped, posting form — nothing saved", async () => {
    const r = await fetch(base + "/api/bookmarklet/save?url=" + encodeURIComponent("https://example.com/?q=<x>") + "&title=" + encodeURIComponent('A "quoted" <script>'));
    const html = await r.text();
    expect(r.status).toBe(200);
    expect(created.length).toBe(0);
    expect(html).toContain('method="post"');
    expect(html).not.toContain("<script>alert");
    expect(html).not.toMatch(/<script>[^<]*quoted/);
    expect(html).toContain("&lt;script&gt;");
    expect(r.headers.get("content-security-policy")).toContain("form-action 'self'");
  });
  it("refuses a cross-site POST, and one with no Origin/Referer", async () => {
    expect((await post({ origin: "https://evil.test" }, { url: "https://example.com" })).status).toBe(403);
    expect((await post({}, { url: "https://example.com" })).status).toBe(403);
    expect((await post({ referer: "https://evil.test/page" }, { url: "https://example.com" })).status).toBe(403);
    expect(created.length).toBe(0);
  });
  it("refuses a same-origin POST without a session", async () => {
    signedIn = false;
    expect((await post({ origin: base }, { url: "https://example.com" })).status).toBe(401);
    expect(created.length).toBe(0);
  });
  it("saves on a same-origin signed-in POST, http(s) only", async () => {
    const r = await post({ origin: base }, { url: "https://example.com/a", title: "Hello" });
    expect(r.status).toBe(200);
    expect(created).toEqual([expect.objectContaining({ userId: 7, url: "https://example.com/a", title: "Hello" })]);
    expect(await r.text()).toContain("Hello");
    // with no title of its own, the confirmation shows the fetched page title, escaped
    const r2 = await post({ origin: base }, { url: "https://example.com/b" });
    expect(await r2.text()).toContain("Example &lt;b&gt;page&lt;/b&gt;");
    expect((await post({ origin: base }, { url: "javascript:alert(1)" })).status).toBe(400);
    expect(created.length).toBe(2);
  });
});

describe("bookmarklet: name and tags while saving (-316)", () => {
  const get = async (url: string, title = "") => (await fetch(base + "/api/bookmarklet/save?url=" + encodeURIComponent(url) + "&title=" + encodeURIComponent(title))).text();
  it("the confirm page has a Name field (the page title) and a Tags field, and suggests existing tags safely", async () => {
    knownTags = ["research", "ai", "</script><b>x"];
    const html = await get("https://example.com/n", 'My "page"');
    expect(html).toContain('name="name" value="My &quot;page&quot;"');
    expect(html).toContain('name="tags" value=""');
    expect(html).toContain("Save bookmark");
    expect(html).toContain('"research"');
    expect(html).not.toContain("</script><b>x");
    expect(html).toContain("\\u003c/script>");
    expect(created.length + updated.length).toBe(0);
  });
  it("on a page already saved it shows that bookmark's name and tags and offers Update", async () => {
    existingRow = { id: 42, title: "Saved name", tags: JSON.stringify(["dev", "react"]) };
    const html = await get("https://example.com/s", "Page title");
    expect(html).toContain("Already in your bookmarks");
    expect(html).toContain('name="name" value="Saved name"');
    expect(html).toContain('name="tags" value="dev, react"');
    expect(html).toContain("Update bookmark");
  });
  it("saves the name and tags given (trimmed, # dropped, repeats removed); a blank name falls back to the page title", async () => {
    let r = await post({ origin: base }, { url: "https://example.com/t", title: "Page title", name: "  My   own  name ", tags: "Research, ai,  research ,#news,, " });
    expect(r.status).toBe(200);
    expect(created[0]).toMatchObject({ title: "My own name", tags: JSON.stringify(["Research", "ai", "news"]) });
    const savedHtml = await r.text();
    expect(savedHtml).toContain("#Research");
    expect(savedHtml).toContain('BroadcastChannel("lu-sync")'); // open LevelUp tabs reload their bookmarks (-317)
    r = await post({ origin: base }, { url: "https://example.com/u", title: "Page title", name: "   ", tags: "" });
    expect(created[1]).toMatchObject({ title: "Page title", tags: null });
  });
  it("updates an existing bookmark's name and tags; clearing the tags removes them; an old confirm page changes nothing", async () => {
    existingRow = { id: 42, title: "Old", tags: JSON.stringify(["dev"]) };
    let r = await post({ origin: base }, { url: "https://example.com/s", title: "x", name: "New name", tags: "dev, notes" });
    expect(await r.text()).toContain("Bookmark updated");
    expect(updated[0]).toEqual({ id: 42, userId: 7, patch: { title: "New name", tags: JSON.stringify(["dev", "notes"]) } });
    await post({ origin: base }, { url: "https://example.com/s", title: "x", name: "New name", tags: "" });
    expect(updated[1].patch).toEqual({ title: "New name", tags: null });
    r = await post({ origin: base }, { url: "https://example.com/s", title: "x" });
    expect(await r.text()).toContain("Already in your bookmarks");
    expect(updated.length).toBe(2);
    expect(created.length).toBe(0);
  });
  it("still refuses a cross-site POST that carries a name and tags", async () => {
    existingRow = { id: 42, title: "Old", tags: null };
    expect((await post({ origin: "https://evil.test" }, { url: "https://example.com/s", name: "pwned", tags: "x" })).status).toBe(403);
    expect(updated.length + created.length).toBe(0);
  });
});
