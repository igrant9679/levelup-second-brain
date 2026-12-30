/**
 * Decision notes in the weekly review (build -358).
 *
 * A note of type Decision carries what was chosen and why (`note.decision`,
 * filled in on the New Note form, on the note's page or by Claude). The weekly
 * review lists the ones made that week, and the earlier ones whose "look back
 * on" day has come with nothing written about how it turned out.
 *
 * The browser has the same rules in app-3-notes.js (`_decisionInfo`,
 * `_decisionsFor`); decisionNotes.test.ts runs both over the same notes.
 */
import { and, eq, like } from "drizzle-orm";
import { notesTable } from "../../drizzle/schema";
import { dayIn } from "./userTime";

export interface DecisionRow { id: string; title: string; day: string; choice: string; why: string; reviewDate: string }
export interface DecisionWeek { made: DecisionRow[]; due: DecisionRow[] }

const one = (v: unknown) => String(v == null ? "" : v).replace(/\s+/g, " ").trim();
const cut = (v: string, max: number) => (v.length > max ? v.slice(0, max - 1).trimEnd() + "…" : v);

export function isDecision(n: any): boolean {
  return !!n && !n.archived && String(n.noteType || "").trim().toLowerCase() === "decision";
}

/** What was decided and why. With no reason filled in, the start of the note itself. */
export function decisionInfo(n: any, tz: string): DecisionRow & { outcome: string } {
  const d = n?.decision && typeof n.decision === "object" ? n.decision : {};
  const text = one(String(n?.body || n?.bodyHtml || "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/[#*_>`]+|\[\[|\]\]/g, " "));
  const review = one(d.reviewDate);
  return {
    id: String(n?.id ?? ""), title: cut(one(n?.title) || "Untitled", 160),
    day: dayIn(tz, n?.decidedAt || n?.createdAt || null),
    choice: cut(one(d.choice), 240), why: cut(one(d.rationale) || one(d.context) || text, 400),
    reviewDate: /^\d{4}-\d{2}-\d{2}$/.test(review) ? review : "", outcome: one(d.actualOutcome),
  };
}

/** Decisions made from `from` to `to` (local days, both included), newest first, and those to look back on by `to`. */
export function decisionsFor(notes: any[], from: string, to: string, tz: string): DecisionWeek {
  const all = (Array.isArray(notes) ? notes : []).filter(isDecision).map((n) => decisionInfo(n, tz));
  const row = ({ outcome: _o, ...r }: DecisionRow & { outcome: string }): DecisionRow => r;
  return {
    made: all.filter((x) => x.day >= from && x.day <= to).sort((a, b) => b.day.localeCompare(a.day)).map(row),
    due: all.filter((x) => x.reviewDate && x.reviewDate <= to && !x.outcome).sort((a, b) => a.reviewDate.localeCompare(b.reviewDate)).map(row),
  };
}

/** One person's own decision notes for their review. Only decision notes are read, not every note. */
export async function readDecisions(db: any, userId: number, from: string, to: string, tz: string): Promise<DecisionWeek> {
  const rows = await db.select({ raw: notesTable.raw }).from(notesTable)
    .where(and(eq(notesTable.userId, userId), like(notesTable.raw, '%"noteType":"Decision"%')));
  const notes: any[] = [];
  for (const r of rows) { try { notes.push(JSON.parse(String(r.raw || ""))); } catch { /* unreadable: leave it out */ } }
  return decisionsFor(notes, from, to, tz);
}

const esc = (s: string) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as Record<string, string>)[c]);
const MAX_SHOWN = 12;

/** The email's section; nothing at all when there is nothing to say. */
export function decisionsHtml(w: DecisionWeek): string {
  const list = (rows: DecisionRow[], due: boolean) => `<table style="width:100%;border-collapse:collapse">${rows.slice(0, MAX_SHOWN).map((x) => `<tr><td style="padding:7px 0;font-size:13px;border-bottom:1px solid #f3f4f6">
      <strong>${esc(x.title)}</strong>
      ${x.choice ? `<div style="margin-top:2px"><span style="color:#6b7280">Decided:</span> ${esc(x.choice)}</div>` : ""}
      <div style="margin-top:2px;color:#374151"><span style="color:#6b7280">Why:</span> ${x.why ? esc(x.why) : "<em>no reason written down yet</em>"}</div>
      <div style="font-size:10px;color:#6b7280;margin-top:2px">${esc(x.day)}${x.reviewDate ? ` · look back on ${esc(x.reviewDate)}` : ""}</div>
    </td></tr>`).join("")}${rows.length > MAX_SHOWN ? `<tr><td style="padding:6px;font-size:11px;color:#6b7280">… and ${rows.length - MAX_SHOWN} more${due ? "" : " in Notes"}</td></tr>` : ""}</table>`;
  const h = (t: string, n: number) => `<h2 style="font-size:15px;color:#7c3aed;border-bottom:2px solid #7c3aed;padding-bottom:4px;margin:20px 0 6px">${t} <span style="color:#6b7280;font-weight:400;font-size:12px">(${n})</span></h2>`;
  return (w.made.length ? h("⚖️ Decided this week", w.made.length) + list(w.made, false) : "")
    + (w.due.length ? h("🔎 How did these decisions turn out?", w.due.length) + `<p style="font-size:12px;color:#6b7280;margin:6px 0">Their day to look back has come. Open the note in LevelUp and write what happened.</p>` + list(w.due, true) : "");
}
