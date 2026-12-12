/**
 * Outlook / Microsoft 365 mail (build -326).
 *
 * Copying: every folder except Deleted Items, Junk, Drafts, Outbox and the system ones, each read
 * with Graph's "delta" list: newest first from the start date, then only what changed. Graph stops a
 * dated delta at 5,000 messages, so a fuller folder's older part is read with the plain list.
 * Every request asks for immutable ids: an ordinary id changes when a message moves.
 */
import type { Attachment, Box, PulledMail } from "./mailStore";
import { srcKeyOf } from "./mailStore";
import { makeBody, previewOf } from "./mailText";
import { MailError, type Sink, type Outgoing } from "./mailTypes";

const G = "https://graph.microsoft.com/v1.0/me";
const FIELDS = "id,conversationId,parentFolderId,receivedDateTime,isRead,flag,isDraft,hasAttachments,subject,bodyPreview,from,toRecipients,ccRecipients,replyTo,internetMessageId,body";
const SKIP = ["deleteditems", "junkemail", "drafts", "outbox", "conversationhistory", "syncissues", "recoverableitemsdeletions"];
const DELTA_CAP = 4900;
const OTHER_FOLDERS_EVERY = 60 * 60_000;

type Person = { emailAddress?: { name?: string; address?: string } } | null | undefined;
type GraphMail = {
  id: string; "@removed"?: { reason?: string }; conversationId?: string; parentFolderId?: string; receivedDateTime?: string; isRead?: boolean; isDraft?: boolean; flag?: { flagStatus?: string };
  hasAttachments?: boolean; subject?: string; bodyPreview?: string; from?: Person; toRecipients?: Person[]; ccRecipients?: Person[]; replyTo?: Person[]; internetMessageId?: string; body?: { contentType?: string; content?: string };
};
type FolderState = { box: Box; next?: string; delta?: string; n?: number; min?: number; older?: string; total?: number; unread?: number; seen?: number };
export interface MsState { skip?: string[]; inbox?: string; sent?: string; folders?: Record<string, FolderState>; gone?: Array<[string, string]> }

export async function graph(token: string, url: string, init: { method?: string; json?: unknown; timeoutMs?: number; raw?: boolean } = {}): Promise<any> {
  const full = url.startsWith("https://") ? url : G + url;
  // nextLink / deltaLink come back from Graph and are stored: never send the token anywhere else
  if (!full.startsWith("https://graph.microsoft.com/")) throw new MailError("Unexpected address from Microsoft.", 0);
  let resp: Response;
  try {
    resp = await fetch(full, {
      method: init.method || "GET",
      headers: { Authorization: `Bearer ${token}`, Prefer: 'IdType="ImmutableId", odata.maxpagesize=50', ...(init.json !== undefined ? { "Content-Type": "application/json" } : {}) },
      ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : {}),
      signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
    });
  } catch { throw new MailError("Microsoft didn't answer.", 0); }
  if (!resp.ok) {
    let msg = "", code = "";
    try { const j: any = await resp.json(); msg = String(j?.error?.message || ""); code = String(j?.error?.code || ""); } catch { /* not JSON */ }
    throw new MailError(`Microsoft answered ${resp.status}${msg ? `: ${msg.slice(0, 200)}` : ""}`, resp.status, Number(resp.headers.get("retry-after")) || 0, code);
  }
  if (init.raw) return resp;
  if (resp.status === 202 || resp.status === 204) return null;
  return resp.json();
}

const addr = (p: Person) => ({ n: String(p?.emailAddress?.name || ""), e: String(p?.emailAddress?.address || "") });
const addrs = (l?: Person[]) => (l || []).map(addr).filter((a) => a.e || a.n);

export function fromGraph(m: GraphMail, box: Box, folderId: string): PulledMail {
  const html = m.body?.contentType?.toLowerCase() === "html" ? m.body.content || null : null;
  const body = makeBody(html, html ? null : m.body?.content || "");
  return {
    extId: m.id, threadId: m.conversationId || m.id, src: srcKeyOf(folderId), box, at: Date.parse(m.receivedDateTime || "") || Date.now(),
    read: m.isRead !== false, flagged: m.flag?.flagStatus === "flagged",
    hasAtt: !!m.hasAttachments,
    head: { from: addr(m.from), to: addrs(m.toRecipients), cc: addrs(m.ccRecipients), ...(m.replyTo?.length ? { rt: addrs(m.replyTo) } : {}), subject: m.subject || "", preview: previewOf(m.bodyPreview || body.text), ...(m.internetMessageId ? { mid: m.internetMessageId } : {}) },
    body,
  };
}

async function wellKnown(token: string, name: string): Promise<string | null> {
  try { return (await graph(token, `/mailFolders/${name}?$select=id`))?.id ?? null; }
  catch (e) { if (e instanceof MailError && (e.status === 404 || e.status === 400)) return null; throw e; }
}

type GraphFolder = { id: string; childFolderCount?: number; totalItemCount?: number; unreadItemCount?: number };
async function allFolders(token: string, skip: Set<string>): Promise<GraphFolder[]> {
  const out: GraphFolder[] = [];
  const todo = ["/mailFolders"];
  while (todo.length && out.length < 300) {
    let url: string | null = `${todo.shift()}?$top=100&$select=id,childFolderCount,totalItemCount,unreadItemCount`;
    while (url) {
      const r: any = await graph(token, url);
      for (const f of r?.value || []) {
        if (skip.has(f.id)) continue;
        out.push(f);
        if (f.childFolderCount) todo.push(`/mailFolders/${encodeURIComponent(f.id)}/childFolders`);
      }
      url = r?.["@odata.nextLink"] || null;
    }
  }
  return out;
}

/** One slice of copying. Returns true when everything there is has been copied. */
export async function pullMicrosoft(token: string, st: MsState, since: number, sink: Sink): Promise<boolean> {
  if (!st.skip) {
    const ids: string[] = [];
    for (const n of SKIP) { const id = await wellKnown(token, n); if (id) ids.push(id); }
    st.inbox = (await wellKnown(token, "inbox")) || undefined;
    st.sent = (await wellKnown(token, "sentitems")) || undefined;
    st.skip = ids;
  }
  const folders = (st.folders ||= {});
  const live = await allFolders(token, new Set(st.skip));
  for (const f of live) folders[f.id] ||= { box: f.id === st.inbox ? "inbox" : f.id === st.sent ? "sent" : "archive" };
  for (const id of Object.keys(folders)) if (!live.some((f) => f.id === id)) delete folders[id]; // removed in Outlook: its messages turn up as moved or deleted
  const main = (id: string) => (id === st.inbox ? 0 : id === st.sent ? 1 : 2);
  const now = Date.now();
  const due = live.filter((f) => {
    const s = folders[f.id];
    return main(f.id) < 2 || !s.delta || s.next || s.older || s.total !== f.totalItemCount || s.unread !== f.unreadItemCount || now - (s.seen || 0) > OTHER_FOLDERS_EVERY;
  }).sort((a, b) => main(a.id) - main(b.id));

  for (const f of due) {
    const s = folders[f.id];
    const first = `/mailFolders/${encodeURIComponent(f.id)}/messages/delta?$select=${FIELDS}&$filter=${encodeURIComponent(`receivedDateTime ge ${new Date(since).toISOString()}`)}&$orderby=${encodeURIComponent("receivedDateTime desc")}`;
    let initial = !s.delta, finished = false;
    while (!finished) {
      if (sink.outOfTime()) return false;
      let page: any;
      try { page = await graph(token, s.next || s.delta || first); }
      catch (e) {
        // the saved position expired: read the folder again (known messages keep how they were filed)
        if (e instanceof MailError && (e.status === 410 || /syncState/i.test(e.code)) && (s.next || s.delta)) { delete s.next; delete s.delta; s.n = 0; delete s.min; initial = true; continue; }
        if (e instanceof MailError && e.status === 404) { delete folders[f.id]; break; } // deleted meanwhile
        throw e;
      }
      const items: GraphMail[] = page?.value || [];
      await take(token, items, s, f.id, sink, st);
      if (initial) { s.n = (s.n || 0) + items.length; for (const m of items) { const t = Date.parse(m.receivedDateTime || ""); if (t && (!s.min || t < s.min)) s.min = t; } }
      if (page?.["@odata.nextLink"]) s.next = page["@odata.nextLink"];
      else {
        delete s.next;
        if (page?.["@odata.deltaLink"]) s.delta = page["@odata.deltaLink"];
        if (initial && (s.n || 0) >= DELTA_CAP && s.min && s.min > since) {
          s.older = `/mailFolders/${encodeURIComponent(f.id)}/messages?$select=${FIELDS}&$top=50&$filter=${encodeURIComponent(`receivedDateTime ge ${new Date(since).toISOString()} and receivedDateTime le ${new Date(s.min).toISOString()}`)}&$orderby=${encodeURIComponent("receivedDateTime desc")}`;
        }
        delete s.n; delete s.min;
        s.total = f.totalItemCount; s.unread = f.unreadItemCount; s.seen = now;
        finished = true;
      }
      await sink.checkpoint();
    }
  }
  for (const f of due) {
    const s = folders[f.id];
    while (s?.older) {
      if (sink.outOfTime()) return false;
      const page = await graph(token, s.older);
      await take(token, page?.value || [], s, f.id, sink, st);
      if (page?.["@odata.nextLink"]) s.older = page["@odata.nextLink"]; else delete s.older;
      await sink.checkpoint();
    }
  }
  return settleGone(token, st, sink);
}

async function take(token: string, items: GraphMail[], s: FolderState, folderId: string, sink: Sink, st: MsState): Promise<void> {
  const src = srcKeyOf(folderId);
  const rows = await sink.known(items.map((m) => m.id));
  const save: PulledMail[] = [];
  for (const m of items) {
    if (m["@removed"]) { (st.gone ||= []).push([folderId, m.id]); continue; }
    if (m.isDraft) continue;
    const row = rows(m.id);
    if (m.receivedDateTime && m.body) { save.push(fromGraph(m, s.box, folderId)); continue; }
    // a changed message can come with only the fields that changed
    if (row?.has) await sink.remote(row, { read: m.isRead, flagged: m.flag ? m.flag.flagStatus === "flagged" : undefined, ...(row.src !== src ? { box: s.box, src } : {}) });
    else {
      try {
        const full: GraphMail = await graph(token, `/messages/${encodeURIComponent(m.id)}?$select=${FIELDS}`);
        if (!full.isDraft) save.push(fromGraph(full, s.box, folderId));
      } catch (e) { if (!(e instanceof MailError && e.status === 404)) throw e; }
    }
  }
  await sink.save(save);
}

/** Messages that left a folder: moved (another folder listed them by now), or deleted. */
async function settleGone(token: string, st: MsState, sink: Sink): Promise<boolean> {
  while (st.gone?.length) {
    if (sink.outOfTime()) return false;
    const part = st.gone.slice(0, 50);
    const rows = await sink.known(part.map((g) => g[1]));
    for (const [folderId, id] of part) {
      const row = rows(id);
      if (!row || row.src !== srcKeyOf(folderId) || row.box === "trash" || row.goneAt) continue;
      let now: string | null = null;
      try { now = (await graph(token, `/messages/${encodeURIComponent(id)}?$select=id,parentFolderId`))?.parentFolderId ?? null; }
      catch (e) { if (!(e instanceof MailError && e.status === 404)) throw e; }
      if (!now || st.skip?.includes(now)) await sink.deleted(row);
      else if (now !== folderId) await sink.remote(row, { box: st.folders?.[now]?.box || "archive", src: srcKeyOf(now) });
    }
    st.gone = st.gone.slice(part.length);
    await sink.checkpoint();
  }
  return true;
}

// ── changes made in LevelUp ──────────────────────────────────────────────────
const msg = (id: string) => `/messages/${encodeURIComponent(id)}`;
export const msFlags = (token: string, id: string, p: { read?: boolean; flagged?: boolean }) =>
  graph(token, msg(id), { method: "PATCH", json: { ...(p.read !== undefined ? { isRead: p.read } : {}), ...(p.flagged !== undefined ? { flag: { flagStatus: p.flagged ? "flagged" : "notFlagged" } } : {}) } });
export const msTrash = (token: string, id: string) => graph(token, `${msg(id)}/move`, { method: "POST", json: { destinationId: "deleteditems" } });
/** Back to the folder it came from; the Inbox when that one no longer exists. */
export async function msRestore(token: string, id: string, box: Box, src: string | null, st: MsState): Promise<void> {
  const back = Object.keys(st.folders || {}).find((f) => srcKeyOf(f) === src) || (box === "sent" ? "sentitems" : "inbox");
  const move = (to: string) => graph(token, `${msg(id)}/move`, { method: "POST", json: { destinationId: to } });
  await move(back).catch((e) => { if (e instanceof MailError && e.status === 404 && back !== "inbox") return move("inbox"); throw e; });
}

export async function msAttachments(token: string, id: string): Promise<Attachment[]> {
  const r = await graph(token, `${msg(id)}/attachments?$select=id,name,contentType,size,isInline,microsoft.graph.fileAttachment/contentId`);
  return (r?.value || []).map((a: any) => ({ i: String(a.id), name: String(a.name || "attachment"), type: String(a.contentType || "application/octet-stream"), size: Number(a.size) || 0, ...(a.contentId ? { cid: String(a.contentId).replace(/^<|>$/g, "") } : {}), ...(a.isInline ? { inline: true } : {}) }));
}
export async function msAttachmentBytes(token: string, id: string, att: string): Promise<Buffer> {
  const r: Response = await graph(token, `${msg(id)}/attachments/${encodeURIComponent(att)}/$value`, { raw: true, timeoutMs: 120_000 });
  return Buffer.from(await r.arrayBuffer());
}

/**
 * Send. A reply or forward is made by Outlook itself (it adds the quoted original, its pictures and
 * files, and keeps the conversation together), then our text goes on top and it is sent.
 */
export async function msSend(token: string, o: Outgoing): Promise<void> {
  const list = (l: Outgoing["to"]) => l.map((a) => ({ emailAddress: { address: a.e, ...(a.n ? { name: a.n } : {}) } }));
  const people = { toRecipients: list(o.to), ccRecipients: list(o.cc), bccRecipients: list(o.bcc) };
  if (o.mode === "new" || !o.original) {
    await graph(token, "/sendMail", { method: "POST", timeoutMs: 60_000, json: { message: { subject: o.subject, body: { contentType: "HTML", content: o.html }, ...people }, saveToSentItems: true } }).catch((e) => { throw afterSend(e); });
    return;
  }
  const act = o.mode === "forward" ? "createForward" : o.mode === "replyAll" ? "createReplyAll" : "createReply";
  const draft = await graph(token, `${msg(o.original.extId)}/${act}`, { method: "POST", json: {}, timeoutMs: 60_000 });
  const quoted = String(draft?.body?.content || "");
  const at = /<body\b[^>]*>/i.exec(quoted);
  const html = at ? quoted.slice(0, at.index + at[0].length) + o.html + quoted.slice(at.index + at[0].length) : o.html + quoted;
  try { await graph(token, msg(draft.id), { method: "PATCH", json: { subject: o.subject, body: { contentType: "HTML", content: html }, ...people }, timeoutMs: 60_000 }); }
  catch (e) {
    await graph(token, `${msg(draft.id)}/move`, { method: "POST", json: { destinationId: "deleteditems" } }).catch(() => {}); // don't leave a half-made reply in Drafts
    throw e;
  }
  await graph(token, `${msg(draft.id)}/send`, { method: "POST", timeoutMs: 60_000 }).catch((e) => { throw afterSend(e); });
}
/** No answer, or a server error, to the sending request itself: it may have gone out. */
export function afterSend(e: unknown): unknown {
  if (e instanceof MailError && (e.status === 0 || e.status >= 500)) e.unsure = true;
  return e;
}
