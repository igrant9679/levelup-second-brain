/** Small, pure helpers for copied mail (build -326): addresses, plain text, quoting. */
import addressparser from "nodemailer/lib/addressparser/index.js";
import type { Addr } from "./mailStore";

const MAX_HTML = 1_500_000, MAX_TEXT = 100_000;
export const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;
export const escHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

/** "Pat Lee <pat@x.org>, sam@y.org" → addresses (groups flattened). */
export function parseAddrs(v: string | null | undefined): Addr[] {
  if (!v) return [];
  const flat = (list: any[]): Addr[] => list.flatMap((a) => (a?.group ? flat(a.group) : [{ n: String(a?.name || ""), e: String(a?.address || "") }]));
  return flat((addressparser as any)(v) as any[]).filter((a) => a.e || a.n);
}
/** Addresses a person typed. Throws naming the first one that can't be right. */
export function recipients(v: string): Addr[] {
  const list = parseAddrs(v.replace(/[;\n]/g, ","));
  const bad = list.find((a) => !EMAIL_RE.test(a.e));
  if (bad) throw new Error(`"${(bad.e || bad.n).slice(0, 80)}" is not an email address.`);
  return list.filter((a, i) => list.findIndex((b) => b.e.toLowerCase() === a.e.toLowerCase()) === i);
}
export const showAddr = (a: Addr) => (a.n && a.n !== a.e ? `${/[",<>@;:()]/.test(a.n) ? `"${a.n.replace(/["\\]/g, "")}"` : a.n} <${a.e}>` : a.e);

const ENT: Record<string, string> = { nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", zwnj: "", zwj: "", shy: "", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—", hellip: "…", bull: "•", copy: "©", reg: "®" };
export function htmlToText(html: string): string {
  return html.slice(0, MAX_HTML)
    .replace(/<!--[\s\S]*?-->/g, "").replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<li\b[^>]*>/gi, "\n• ").replace(/<br\s*\/?>|<\/(p|div|tr|h[1-6]|li|table|blockquote)\s*>/gi, "\n").replace(/<\/t[dh]\s*>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] !== "#") return ENT[e.toLowerCase()] ?? m;
      const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : "";
    })
    .replace(/[\u200b-\u200f\u2060\ufeff\u034f]/g, "").replace(/[ \t\u00a0]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, MAX_TEXT);
}
export const textToHtml = (t: string) => escHtml(t).replace(/\r?\n/g, "<br>");

/** One stored body from what the provider gave; a very large page keeps only its text. */
export function makeBody(html: string | null, text: string | null): { html: string | null; text: string; cut?: boolean } {
  const big = !!html && html.length > MAX_HTML;
  const t = (html ? htmlToText(html) : (text || "").replace(/\r\n/g, "\n").slice(0, MAX_TEXT)) || (text || "").slice(0, MAX_TEXT);
  return { html: big ? null : html || null, text: t, ...(big ? { cut: true } : {}) };
}
export const previewOf = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 240);

/** The inside of a page's <body>, without scripts, for quoting it in a reply. */
export function innerHtml(html: string): string {
  const b = /<body\b[^>]*>([\s\S]*?)(<\/body\s*>|$)/i.exec(html);
  return (b ? b[1] : html).replace(/<(script|head|title)\b[\s\S]*?(<\/\1\s*>|$)/gi, "").replace(/<\/?(base|meta|link|html|body)\b[^>]*>/gi, "");
}
export function whenText(at: number, tz?: string): string {
  const o: Intl.DateTimeFormatOptions = { weekday: "short", year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };
  try { return new Date(at).toLocaleString("en-US", { ...o, timeZone: tz || "UTC", ...(tz ? {} : { timeZoneName: "short" as const }) }); }
  catch { return new Date(at).toLocaleString("en-US", { ...o, timeZone: "UTC", timeZoneName: "short" }); }
}
export const subjectFor = (mode: string, subject: string) => {
  const s = subject.trim();
  if (mode === "forward") return /^fwd?:/i.test(s) ? s : `Fwd: ${s}`;
  return /^re:/i.test(s) ? s : `Re: ${s}`;
};
