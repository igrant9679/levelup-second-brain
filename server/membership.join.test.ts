/**
 * Build -300: everyone signs up through the membership website (owner's decision
 * 2026-11-28). The app's side of it, run as SHIPPED (lifted out of the bundles
 * and index.html into a vm, as phase18/19 do):
 *
 *   - the sign-in page's "Don't have an account?" link goes to the membership
 *     site (Platform console setting, default meyousocial.com) while LevelUp's
 *     own sign-up is closed, and back to "Create one" if the operator opens it;
 *   - an old "Start free trial" link (/?start=signup) goes there too;
 *   - a one-time sign-in link (/?signin-link#<token>): index.html takes the token
 *     out of the address bar before any other script runs, the old session on the
 *     browser does not start underneath, and the page signs in with the token.
 *
 * The front page's entry points are in publicPages.test.ts; the API in
 * provision.flow.test.ts.
 */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import vm from "vm";
import { DEFAULT_MEMBERSHIP_URL } from "./_core/plans";

const read = (rel: string) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8").replace(/\r\n/g, "\n");
const ws = read("client/public/js/app-workspace.js");
const part2 = read("client/public/js/app-part2.js");
const indexHtml = read("client/index.html");

function lift(src: string, name: string): string {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`${name} not found`);
  let depth = 0;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) return src.slice((src.lastIndexOf("async ", start) === start - 6 ? start - 6 : start), i + 1); }
  }
  throw new Error(`could not read ${name}`);
}
const constOf = (src: string, name: string) => {
  const m = new RegExp(`var ${name}='([^']+)'`).exec(src);
  if (!m) throw new Error(`${name} not found`);
  return m[1];
};

function fakeLink() {
  const attrs: Record<string, string> = { href: DEFAULT_MEMBERSHIP_URL, rel: "noopener" };
  return {
    textContent: "Join on meyousocial.com", onclick: null as any,
    setAttribute(k: string, v: string) { attrs[k] = v; }, removeAttribute(k: string) { delete attrs[k]; }, getAttribute(k: string) { return attrs[k] ?? null; },
    attrs,
  };
}
function joinCtx(pub: any) {
  const link = fakeLink();
  const shown: string[] = [];
  const ctx: any = {
    _wsPub: pub, URL, String,
    document: { getElementById: (id: string) => (id === "login-join-link" ? link : null) },
    showLoginTab: (t: string) => shown.push(t),
  };
  vm.createContext(ctx);
  vm.runInContext(`var _WS_JOIN_DEFAULT='${constOf(ws, "_WS_JOIN_DEFAULT")}';\n${lift(ws, "_wsJoinTarget")}\n${lift(ws, "_wsJoinLink")}`, ctx);
  return { ctx, link, shown };
}

describe("the sign-in page sends people to the membership site", () => {
  it("index.html: the link works before any script runs, and points at the default site", () => {
    const box = indexHtml.slice(indexHtml.indexOf('id="login-box-signin"'), indexHtml.indexOf("<!-- Forgot Password form -->"));
    expect(box).toContain(`<a id="login-join-link" href="${DEFAULT_MEMBERSHIP_URL}"`);
    expect(box).toContain("Join on meyousocial.com");
    expect(box).not.toContain("showLoginTab('register')");   // the old "Create one"
    // the client's fallback is the server's default
    expect(constOf(ws, "_WS_JOIN_DEFAULT")).toBe(DEFAULT_MEMBERSHIP_URL);
  });

  it("follows the Platform console's setting while LevelUp's own sign-up is closed", () => {
    const a = joinCtx({ signupOpen: false, membershipUrl: "https://join.example.org/levelup", membershipSite: "join.example.org" });
    a.ctx._wsJoinLink();
    expect(a.link.attrs.href).toBe("https://join.example.org/levelup");
    expect(a.link.textContent).toBe("Join on join.example.org");
    expect(a.link.onclick).toBeNull();
    // the server's answer missing (offline, old server): the default site
    const b = joinCtx(null);
    b.ctx._wsJoinLink();
    expect(b.link.attrs.href).toBe(DEFAULT_MEMBERSHIP_URL);
    expect(b.link.textContent).toBe("Join on meyousocial.com");
    // only https is followed
    const c = joinCtx({ signupOpen: false, membershipUrl: "javascript:alert(1)" });
    expect(c.ctx._wsJoinTarget(c.ctx._wsPub)).toEqual({ mode: "site", url: DEFAULT_MEMBERSHIP_URL, name: "meyousocial.com" });
  });

  it("goes back to LevelUp's own sign-up only when the operator opens it", () => {
    const o = joinCtx({ signupOpen: true, membershipUrl: DEFAULT_MEMBERSHIP_URL });
    o.ctx._wsJoinLink();
    expect(o.link.textContent).toBe("Create one");
    let prevented = false;
    o.link.onclick({ preventDefault() { prevented = true; } });
    expect(prevented).toBe(true);
    expect(o.shown).toEqual(["register"]);
  });

  it("an old /?start=signup link goes to the membership site while sign-up is closed", () => {
    const init = lift(ws, "_wsBillInit");
    expect(init).toContain("_wsJoinLink();");
    expect(init).toMatch(/q\.get\('start'\)==='signup'&&jt\.mode==='site'\)\{location\.assign\(jt\.url\);return;\}/);
  });
});

describe("a one-time sign-in link from the website", () => {
  const early = (() => {
    const at = indexHtml.indexOf("window.__luLinkPending=true");
    const start = indexHtml.lastIndexOf("(function(){try{", at);
    const end = indexHtml.indexOf("}catch(e){}})();", at) + "}catch(e){}})();".length;
    return indexHtml.slice(start, end);
  })();
  const token = "a1".repeat(32);

  function runEarly(href: string) {
    const u = new URL(href);
    const calls: string[] = [];
    const ctx: any = {
      location: { search: u.search, hash: u.hash, pathname: u.pathname },
      history: { replaceState: (_s: any, _t: any, url: string) => { calls.push(url); ctx.location.hash = ""; } },
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(early, ctx);
    return { ctx, calls };
  }

  it("index.html takes the token out of the address bar first (no error report or bookmark carries it)", () => {
    // it runs before the bundles: it is the first inline script, ahead of the loader
    expect(indexHtml.indexOf("window.__luLinkPending=true")).toBeLessThan(indexHtml.indexOf("var APP_BUILD="));
    const { ctx, calls } = runEarly(`https://levelupnow.tools/?signin-link#${token}`);
    expect(ctx.__luLinkPending).toBe(true);
    expect(ctx.__luSignInLink).toBe(token);
    expect(calls).toEqual(["/?signin-link"]);                 // the #token is gone
    const none = runEarly("https://levelupnow.tools/?signin#x");
    expect(none.ctx.__luLinkPending).toBeUndefined();
    expect(none.calls).toEqual([]);
  });

  it("the page reads the token once and only a well-formed one", () => {
    const ctx: any = { window: null as any, location: { search: "", hash: "" }, __luSignInLink: token };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(lift(ws, "_wsLinkTokenFromPage"), ctx);
    expect(ctx._wsLinkTokenFromPage()).toBe(token);
    expect(ctx.__luSignInLink).toBe("");                     // not kept around
    ctx.__luSignInLink = "not-a-token";
    expect(ctx._wsLinkTokenFromPage()).toBe("");
  });

  it("a session the browser already had does not start underneath (its syncs would carry the new cookie)", () => {
    const run = (pending: boolean) => {
      const asked: string[] = [];
      const el = () => ({ style: {} as any });
      const ctx: any = {
        window: null as any, URLSearchParams, setTimeout: () => 0,
        document: { getElementById: el },
        _trpc: (p: string) => { asked.push(p); return new Promise(() => {}); },
        showLoginTab: () => {}, doLoginSuccess: () => {},
      };
      ctx.window = ctx;
      ctx.window.location = { search: "" };
      if (pending) ctx.__luLinkPending = true;
      vm.createContext(ctx);
      vm.runInContext(lift(part2, "initLoginScreen"), ctx);
      ctx.initLoginScreen();
      return asked;
    };
    expect(run(false)).toEqual(["auth.me"]);
    expect(run(true)).toEqual([]);
  });

  it("the page signs in with the token, wipes the old cache, and offers a password with Later", async () => {
    const calls: Array<[string, any]> = [];
    let wiped = 0, replaced = "";
    const nodes: Record<string, any> = {};
    const body: any = { appendChild: (n: any) => { nodes.page = n; } };
    const ctx: any = {
      window: null as any, String, Promise,
      document: {
        body,
        createElement: () => ({ setAttribute() {}, set innerHTML(v: string) { this._html = v; }, get innerHTML() { return this._html; } }),
        getElementById: () => null,
      },
      history: { replaceState: (_a: any, _b: any, u: string) => { replaced = u; } },
      location: { replace: (u: string) => { ctx._went = u; } },
      localStorage: { setItem() {} },
      _wsCSS() {}, _wsEsc: (s: any) => String(s ?? ""), _wsAct: (fn: string) => ` data-act="${fn}"`,
      _luWipeLocalCache: () => { wiped++; },
      _trpc: async (p: string, input: any) => { calls.push([p, input]); return { success: true, userId: 7, workspaceId: 3, workspaceName: "Maya's workspace", email: "maya@example.com", needsPassword: true }; },
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(lift(ws, "_wsSignInLinkPage"), ctx);
    await ctx._wsSignInLinkPage(token);
    expect(replaced).toBe("/");
    expect(calls).toEqual([["emailAuth.signInWithLink", { token }]]);
    expect(wiped).toBe(1);
    const html = nodes.page.innerHTML;
    expect(html).toContain("Choose a password");
    expect(html).toContain('data-act="wsLinkSavePassword"');
    expect(html).toContain('data-act="wsLinkLater"');
    expect(ctx._went).toBeUndefined();                       // waits for the person
    // an account that already has a password goes straight in
    ctx._trpc = async (p: string, input: any) => { calls.push([p, input]); return { success: true, userId: 7, needsPassword: false }; };
    await ctx._wsSignInLinkPage(token);
    expect(ctx._went).toBe("/");
  });
});
