/**
 * Build -303: six UI improvements.
 *
 *   1. a task opens in a panel beside the Tasks list on a wide window
 *   2. the command palette hands questions to the assistant
 *   3. the Tasks bulk-action bar floats at the bottom while selecting
 *   4. the Studio look passes the contrast scan on every screen; the setup
 *      wizard offers it
 *   5. hold a Home stat tile on a touch screen to preview it
 *   6. one Notes "Type" list; long task lists skip off-screen rows
 *
 * The SHIPPED client code runs in a vm here, like phase18 / phase19. What
 * needs a real page (layout, real mouse / keyboard / touch input) is checked
 * in headless Chrome: check:screens --studio, check:a11y --studio, and the
 * build's own browser run (see the commit message).
 */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import vm from "vm";

const read = (rel: string, enc: BufferEncoding = "utf8") => fs.readFileSync(path.join(__dirname, "..", rel), enc).replace(/\r\n/g, "\n");
const shell = read("client/public/js/app-shell.js");
const notes = read("client/public/js/app-3-notes.js");
const part2 = read("client/public/js/app-part2.js");
const core = read("client/public/js/app-1-core.js", "latin1");
const indexHtml = read("client/index.html");

function lift(src: string, name: string): string {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`${name} not found`);
  let depth = 0;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`could not read ${name}`);
}
function run(code: string, extra: Record<string, unknown> = {}) {
  const ctx: any = { console, JSON, Object, Array, String, Math, Number, esc: (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), ...extra };
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  return ctx;
}

describe("task panel beside the list (-303)", () => {
  const c = run(`var LU_TP_PAGE_MIN=760, LU_TP_MIN=400, LU_TP_MAX=520;\n${lift(shell, "_luTpWidthFor")}`);
  it("is 520px on a normal desktop window and leaves the page at least 760px", () => {
    expect(c._luTpWidthFor(1440, 0)).toBe(520);
    expect(c._luTpWidthFor(1280, 0)).toBe(520);
    expect(c._luTpWidthFor(1200, 0)).toBe(440);
    expect(1200 - c._luTpWidthFor(1200, 0)).toBe(760);
  });
  it("does not fit on a narrow window or beside a docked assistant on a laptop", () => {
    expect(c._luTpWidthFor(1100, 0)).toBeLessThan(400);
    expect(c._luTpWidthFor(1440, 420)).toBeLessThan(400);
    expect(c._luTpWidthFor(1920, 420)).toBe(520);
  });
  it("hides the Tasks page's own right sidebar while it is open, and keeps the open task marked", () => {
    expect(shell).toContain("body.lu-tp-on #s-tasks>.bg.wr{grid-template-columns:var(--side) minmax(0,1fr)!important}");
    expect(shell).toContain("body.lu-tp-on #s-tasks>.bg>.rr,body.lu-tp-on #s-tasks>.bg>.notes-resize{display:none!important}");
    expect(shell).toContain("#tasks-list .lu-tp-cur{");
  });
  it("asks before another task replaces unsaved edits", () => {
    expect(shell).toMatch(/_drIsDirty\(\)\)\{\s*if\(type==='task'&&item&&String\(item\.id\)===String\(window\._luTpId\)\)return;\s*if\(!confirm\(/);
  });
});

describe("asking from the command palette (-303)", () => {
  const c = run(lift(shell, "_luAskLike"));
  it("treats questions and requests as questions", () => {
    for (const q of ["what is overdue this week", "How do I add a habit?", "why is my budget red", "summarize my notes on Acme", "plan my day tomorrow", "tasks?"]) expect(c._luAskLike(q), q).toBe(true);
  });
  it("leaves page names and commands to the palette", () => {
    for (const q of ["tasks", "add note", "new task", "money", "what", "how about", "dark mode", ""]) expect(c._luAskLike(q), q).toBe(false);
  });
  it("says so in the search box", () => {
    expect(indexHtml).toContain('placeholder="Search, run a command, or ask a question…"');
  });
});

describe("one Notes Type list (-303)", () => {
  const c = run(notes.slice(notes.indexOf("const _NOTE_TYPES="), notes.indexOf("function _noteTypeOptions(")) + lift(notes, "_noteTypeOptions") + "\nthis._NT=_NOTE_TYPES;");
  it("the New Note form and the note's own menu use the same list", () => {
    expect(part2).toContain('<select class="fa-inp" id="fa-notetype" onchange="faUpdateNoteType(this.value)">${_noteTypeOptions(\'Note\')}</select>');
    expect(notes).toContain('<option value="">— none —</option>${_noteTypeOptions(n.noteType)}</select>');
    expect(c._NT).toEqual(expect.arrayContaining(["Note", "Meeting", "Decision", "Reading Highlight", "Web Clip", "Permanent", "Literature", "Index / MOC"]));
  });
  it("reads older names as the new ones and keeps unknown ones", () => {
    expect(c._noteTypeCanon("Meeting Notes")).toBe("Meeting");
    expect(c._noteTypeCanon("web clip")).toBe("Web Clip");
    expect(c._noteTypeCanon("")).toBe("");
    expect(c._noteTypeCanon("Strategy memo")).toBe("Strategy memo");
    const opts = c._noteTypeOptions("Meeting Notes");
    expect(opts).toContain('<option value="Meeting" selected>Meeting</option>');
    expect(c._noteTypeOptions("Strategy memo")).toContain('<option value="Strategy memo" selected>Strategy memo</option>');
  });
  it("new meeting notes are saved as Meeting everywhere", () => {
    expect(part2).toContain("if(noteType==='Meeting'){");
    expect(part2).toContain("noteType:isMeeting?'Meeting':'',");
    expect(part2).not.toContain("noteType==='Meeting Notes'");
  });
});

describe("Studio look contrast (-303)", () => {
  it("Notes count pills are flat in Studio, and the graph guide dims only the line sample", () => {
    expect(core).toContain("`${S} .nn span:last-child{background:var(--s3);border-color:var(--bd1);color:var(--t2)}`");
    expect(core).toContain("style=\"flex-shrink:0;${on?'':'opacity:.45'}\"");
    expect(core).not.toContain("margin-bottom:4px;${on?'':'opacity:.75'}");
  });
  it("the contrast and screen checks can run with Studio on", () => {
    expect(read("scripts/check-a11y.mjs")).toContain("D.prefs.studioLook=${STUDIO ? 'true' : 'false'}");
    expect(read("scripts/check-screens.mjs")).toContain("if (STUDIO) await evaluate(`D.prefs.studioLook=true;");
  });
});

describe("long task lists (-303)", () => {
  it("rows off screen are skipped only in long lists", () => {
    expect(shell).toContain("var LU_TL_BIG=150;");
    expect(shell).toContain("#tasks-list.lu-tl-big .tlc,#tasks-list.lu-tl-big .tl-row,#tasks-list.lu-tl-big .cl-task-row{content-visibility:auto;");
  });
});
