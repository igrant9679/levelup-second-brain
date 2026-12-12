/**
 * Gmail (build -326). First every message since the start date, newest first; then Gmail's change
 * history from the point noted before that first pass began, so nothing in between is missed.
 * Spam, drafts and chats are not copied. Gmail has labels, not folders: a message's place here
 * follows INBOX / SENT / TRASH, and everything else is "archive".
 */
import MailComposer from "nodemailer/lib/mail-composer/index.js";
import type { Attachment, Box, PulledMail } from "./mailStore";
import { escHtml, innerHtml, makeBody, parseAddrs, previewOf, showAddr, textToHtml, whenText } from "./mailText";
import { MailError, type Outgoing, type Sink } from "./mailTypes";
import { afterSend } from "./mailMicrosoft";

const G = "https://gmail.googleapis.com/gmail/v1/users/me";
const PAGE = 100, AT_ONCE = 8;

type Part = { partId?: string; mimeType?: string; filename?: string; headers?: Array<{ name: string; value: string }>; body?: { size?: number; data?: string; attachmentId?: string }; parts?: Part[] };
type GMail = { id: string; threadId?: string; labelIds?: string[]; internalDate?: string; snippet?: string; payload?: Part };
export interface GmailState { hist?: string; listed?: boolean; page?: string }

export async function gmail(token: string, path: string, init: { method?: string; json?: unknown; body?: Buffer; type?: string; timeoutMs?: number } = {}): Promise<any> {
  let resp: Response;
  try {
    resp = await fetch(path.startsWith("https://") ? path : G + path, {
      method: init.method || "GET",
      headers: { Authorization: `Bearer ${token}`, ...(init.json !== undefined ? { "Content-Type": "application/json" } : init.type ? { "Content-Type": init.type } : {}) },
      ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : init.body ? { body: init.body as any } : {}),
      signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
    });
  } catch { throw new MailError("Google didn't answer.", 0); }
  if (!resp.ok) {
    let msg = "", reason = "";
    try { const j: any = await resp.json(); msg = String(j?.error?.message || ""); reason = String(j?.error?.errors?.[0]?.reason || j?.error?.status || ""); } catch { /* not JSON */ }
    // Gmail reports "too fast" as 403 as well as 429
    const status = resp.status === 403 && /rateLimit|RESOURCE_EXHAUSTED/i.test(reason) ? 429 : resp.status;
    throw new MailError(`Google answered ${resp.status}${msg ? `: ${msg.slice(0, 200)}` : ""}`, status, Number(resp.headers.get("retry-after")) || 0, reason);
  }
  if (resp.status === 204) return null;
  return resp.json();
}

/** Run over a list, a few at a time, stopping at the first failure. */
export async function each<T>(list: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) await fn(list[i++]); }));
}

export function boxOf(labels: string[]): Box {
  if (labels.includes("TRASH") || labels.includes("SPAM")) return "trash";
  return labels.includes("INBOX") ? "inbox" : labels.includes("SENT") ? "sent" : "archive";
}
const wanted = (l: string[]) => !l.includes("DRAFT") && !l.includes("CHAT");

function decode(data: string, charset: string): string {
  const buf = Buffer.from(data, "base64url");
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch { /* not UTF-8: what the message says it is */ }
  try { return new TextDecoder(charset || "windows-1252").decode(buf); } catch { return buf.toString("latin1"); }
}
const head = (p: Part | undefined, name: string) => p?.headers?.find((h) => h.name.toLowerCase() === name)?.value || "";

export async function fromGmail(m: GMail, big?: (attachmentId: string) => Promise<string>): Promise<PulledMail> {
  const labels = m.labelIds || [];
  const html: string[] = [], text: string[] = [], atts: Attachment[] = [];
  const walk = async (p?: Part): Promise<void> => {
    if (!p) return;
    const type = (p.mimeType || "").toLowerCase(), cid = head(p, "content-id").replace(/^<|>$/g, ""), disp = head(p, "content-disposition").toLowerCase();
    if (p.parts?.length) { for (const x of p.parts) await walk(x); return; }
    const isText = (type === "text/html" || type === "text/plain") && !p.filename && !disp.startsWith("attachment");
    if (isText) {
      const data = p.body?.data || (p.body?.attachmentId && big ? await big(p.body.attachmentId) : "");
      const cs = /charset="?([^";\s]+)/i.exec(head(p, "content-type"))?.[1] || "";
      if (data) (type === "text/html" ? html : text).push(decode(data, cs));
      return;
    }
    if (p.filename || p.body?.attachmentId) atts.push({ i: String(p.partId || ""), name: p.filename || "attachment", type: type || "application/octet-stream", size: Number(p.body?.size) || 0, ...(cid ? { cid } : {}), ...(cid && !disp.startsWith("attachment") ? { inline: true } : {}) });
  };
  await walk(m.payload);
  const body = makeBody(html.length ? html.join("\n") : null, text.join("\n"));
  const h = (n: string) => head(m.payload, n);
  const rt = parseAddrs(h("reply-to"));
  return {
    extId: m.id, threadId: m.threadId || m.id, src: null, box: boxOf(labels), at: Number(m.internalDate) || Date.now(),
    read: !labels.includes("UNREAD"), flagged: labels.includes("STARRED"), hasAtt: atts.some((a) => !a.inline),
    head: { from: parseAddrs(h("from"))[0] || { n: "", e: "" }, to: parseAddrs(h("to")), cc: parseAddrs(h("cc")), ...(rt.length ? { rt } : {}), subject: h("subject"), preview: previewOf(body.text) || previewOf(m.snippet || ""), ...(h("message-id") ? { mid: h("message-id") } : {}), ...(h("references") ? { refs: h("references").slice(0, 4000) } : {}) },
    body: { ...body, atts },
  };
}

/** Copy these ids: in full when new, only their labels when already here. */
async function take(token: string, ids: string[], sink: Sink): Promise<void> {
  const row = await sink.known(ids);
  const found: PulledMail[] = [];
  await each(Array.from(new Set(ids)), AT_ONCE, async (id) => {
    const r = row(id);
    let m: GMail;
    try { m = await gmail(token, `/messages/${id}?format=${r?.has ? "minimal" : "full"}`); }
    catch (e) {
      if (!(e instanceof MailError && e.status === 404)) throw e;
      if (r) await sink.deleted(r);
      return;
    }
    const l = m.labelIds || [], box = boxOf(l);
    if (r?.has) {
      const trashed = box === "trash";
      await sink.remote(r, { read: !l.includes("UNREAD"), flagged: l.includes("STARRED"), ...(!trashed && (r.box !== box || r.goneAt) ? { box } : {}) });
      if (trashed && r.box !== "trash") await sink.deleted(r);
    } else if (wanted(l) && box !== "trash") {
      found.push(await fromGmail(m, async (a) => String((await gmail(token, `/messages/${id}/attachments/${a}`))?.data || "")));
    }
  });
  await sink.save(found);
}

/** One slice of copying. Returns true when everything there is has been copied. */
export async function pullGmail(token: string, st: GmailState, since: number, sink: Sink): Promise<boolean> {
  if (!st.hist) { st.hist = String((await gmail(token, "/profile"))?.historyId || ""); delete st.listed; delete st.page; await sink.checkpoint(); }
  while (!st.listed) {
    if (sink.outOfTime()) return false;
    let r: any;
    try { r = await gmail(token, `/messages?maxResults=${PAGE}&q=${encodeURIComponent(`after:${Math.floor(since / 1000)} -in:drafts -in:chats`)}${st.page ? `&pageToken=${encodeURIComponent(st.page)}` : ""}`); }
    catch (e) { if (e instanceof MailError && e.status === 400 && st.page) { delete st.page; continue; } throw e; } // an old page marker: list again, quickly past what is here
    await take(token, (r?.messages || []).map((m: any) => String(m.id)), sink);
    if (r?.nextPageToken) st.page = r.nextPageToken; else { st.listed = true; delete st.page; }
    await sink.checkpoint();
  }
  let page = "";
  const from = st.hist!; // a page marker belongs to the point it was asked from
  for (;;) {
    if (sink.outOfTime()) return false;
    let r: any;
    try { r = await gmail(token, `/history?startHistoryId=${encodeURIComponent(from)}&maxResults=200${page ? `&pageToken=${encodeURIComponent(page)}` : ""}`); }
    catch (e) {
      // Gmail keeps about a week of history: older than that, list everything again
      if (e instanceof MailError && e.status === 404) { delete st.hist; delete st.listed; await sink.checkpoint(); return false; }
      throw e;
    }
    const ids = new Set<string>();
    for (const h of r?.history || []) for (const k of ["messagesAdded", "messagesDeleted", "labelsAdded", "labelsRemoved"]) for (const x of h[k] || []) if (x?.message?.id) ids.add(String(x.message.id));
    await take(token, Array.from(ids), sink);
    page = r?.nextPageToken || "";
    const last = (r?.history || []).at(-1)?.id;
    st.hist = String((!page && r?.historyId) || last || st.hist);
    await sink.checkpoint();
    if (!page) return true;
  }
}

// ── changes made in LevelUp ──────────────────────────────────────────────────
export function gmFlags(token: string, id: string, p: { read?: boolean; flagged?: boolean }) {
  const add: string[] = [], del: string[] = [];
  if (p.read !== undefined) (p.read ? del : add).push("UNREAD");
  if (p.flagged !== undefined) (p.flagged ? add : del).push("STARRED");
  return gmail(token, `/messages/${id}/modify`, { method: "POST", json: { addLabelIds: add, removeLabelIds: del } });
}
export const gmTrash = (token: string, id: string) => gmail(token, `/messages/${id}/trash`, { method: "POST" });
export async function gmRestore(token: string, id: string, box: Box): Promise<void> {
  await gmail(token, `/messages/${id}/untrash`, { method: "POST" });
  if (box === "inbox") await gmail(token, `/messages/${id}/modify`, { method: "POST", json: { addLabelIds: ["INBOX"] } });
}

/** Gmail's attachment ids change on every read, so a file is found again by its place in the message. */
export async function gmAttachmentBytes(token: string, id: string, partId: string): Promise<Buffer> {
  const m: GMail = await gmail(token, `/messages/${id}?format=full`, { timeoutMs: 120_000 });
  const find = (p?: Part): Part | undefined => (!p ? undefined : p.partId === partId && !p.parts?.length ? p : (p.parts || []).map(find).find(Boolean));
  const part = find(m.payload);
  if (!part) throw new MailError("That file is no longer in the message.", 404);
  const data = part.body?.data || (part.body?.attachmentId ? (await gmail(token, `/messages/${id}/attachments/${part.body.attachmentId}`, { timeoutMs: 120_000 }))?.data : "");
  return Buffer.from(String(data || ""), "base64url");
}

const MAX_FORWARD = 20 * 1024 * 1024;
export async function gmSend(token: string, o: Outgoing): Promise<void> {
  let html = o.html, attachments: any[] = [], threadId: string | undefined;
  const orig = o.mode === "new" ? undefined : o.original;
  if (orig) {
    const was = orig.body?.html ? innerHtml(orig.body.html) : textToHtml(orig.body?.text || "");
    const who = (l: { n: string; e: string }[]) => escHtml(l.map(showAddr).join(", "));
    if (o.mode === "forward") {
      html += `<br><br><div>---------- Forwarded message ----------<br>From: ${who([orig.head.from])}<br>Date: ${escHtml(whenText(orig.at, o.tz))}<br>Subject: ${escHtml(orig.head.subject)}<br>To: ${who(orig.head.to)}${orig.head.cc.length ? `<br>Cc: ${who(orig.head.cc)}` : ""}</div><br>${was}`;
      const files = orig.body?.atts || [];
      if (files.reduce((n, a) => n + a.size, 0) > MAX_FORWARD) throw new MailError("The files on this message are too large to forward from LevelUp (20 MB at most). Forward it from Gmail.", 400);
      for (const a of files) attachments.push({ filename: a.name, contentType: a.type, content: await gmAttachmentBytes(token, orig.extId, a.i), ...(a.cid ? { cid: a.cid } : {}), ...(a.inline ? { contentDisposition: "inline" } : {}) });
    } else {
      html += `<br><br><div class="gmail_quote"><div>On ${escHtml(whenText(orig.at, o.tz))}, ${who([orig.head.from])} wrote:</div><blockquote class="gmail_quote" style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${was}</blockquote></div>`;
      threadId = (await gmail(token, `/messages/${orig.extId}?format=minimal`).catch(() => null))?.threadId;
    }
  }
  const list = (l: Outgoing["to"]) => l.map((a) => ({ name: a.n, address: a.e }));
  const reply = orig && o.mode !== "forward" && orig.head.mid;
  const node: any = new (MailComposer as any)({
    from: { name: o.from.n, address: o.from.e }, to: list(o.to), cc: list(o.cc), bcc: list(o.bcc), subject: o.subject, html, attachments,
    ...(reply ? { inReplyTo: orig!.head.mid, references: `${orig!.head.refs || ""} ${orig!.head.mid}`.trim().split(/\s+/) } : {}),
    disableFileAccess: true, disableUrlAccess: true,
  }).compile();
  node.keepBcc = true; // Gmail delivers to the Bcc header of what it is given (and removes it from the copies)
  const raw: Buffer = await node.build();
  try {
    if (raw.length < 3_000_000) await gmail(token, "/messages/send", { method: "POST", json: { raw: raw.toString("base64url"), ...(threadId ? { threadId } : {}) }, timeoutMs: 90_000 });
    else {
      const b = `lu_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
      const body = Buffer.concat([Buffer.from(`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(threadId ? { threadId } : {})}\r\n--${b}\r\nContent-Type: message/rfc822\r\n\r\n`), raw, Buffer.from(`\r\n--${b}--`)]);
      await gmail(token, "https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart", { method: "POST", body, type: `multipart/related; boundary=${b}`, timeoutMs: 180_000 });
    }
  } catch (e) { throw afterSend(e); }
}
