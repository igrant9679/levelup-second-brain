/**
 * Bookmarklet routes (audit F2, build -273): GET shows a confirm page, POST saves.
 */
import type { Express } from "express";

type Auth = { authenticateRequest(req: any): Promise<{ id: number } | null> };

export function registerBookmarkletRoutes(app: Express, sdk: Auth) {
  // ---- Bookmarklet: GET shows a confirm page, POST saves ----
  // Called by the browser bookmarklet. A GET never changes anything: it shows
  // "Save this page?" with a button that POSTs back here (audit F2 — a link on
  // another site used to be able to save a bookmark into your account, because
  // SameSite=Lax still sends the cookie on a top-level cross-site GET). The
  // POST needs the session cookie (Lax: not sent on a cross-site POST) AND a
  // same-origin Origin/Referer.
  const bmHx = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' } as any)[c]);
  const bmPage = (title: string, body: string, close = false, notify = false) => `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${bmHx(title)}</title></head><body style="font-family:system-ui,sans-serif;text-align:center;padding:16px 18px;margin:0">${body}${notify ? '<script>try{new BroadcastChannel("lu-sync").postMessage({t:"bookmarks",at:Date.now()})}catch(e){}</script>' : ''}${close ? '<script>setTimeout(()=>window.close(),1500);</script>' : ''}</body></html>`;
  const bmParse = (rawUrlIn: unknown, rawTitleIn: unknown) => {
    const rawUrl = String(rawUrlIn ?? '').slice(0, 4000);
    const rawTitle = rawTitleIn != null && rawTitleIn !== '' ? String(rawTitleIn).slice(0, 500) : undefined;
    let parsed: URL | null = null;
    try { parsed = new URL(rawUrl); } catch { parsed = null; }
    if (!rawUrl || !parsed || !/^https?:$/.test(parsed.protocol)) return null;
    return { rawUrl, rawTitle };
  };
  // -316: the person can name the bookmark and tag it while saving.
  // Tags arrive as one comma-separated field; stored as the JSON array the
  // Bookmarks page uses. Same tag twice (any case) is kept once.
  const bmName = (v: unknown): string | undefined => {
    if (v == null) return undefined;
    return String(v).replace(/\s+/g, ' ').trim().slice(0, 500);
  };
  const bmTags = (v: unknown): string[] | undefined => {
    if (v == null) return undefined;
    const out: string[] = [];
    for (const raw of String(v).slice(0, 2000).split(/[,\n]/)) {
      const t = raw.replace(/^#+/, '').replace(/\s+/g, ' ').trim().slice(0, 50);
      if (t && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
      if (out.length >= 20) break;
    }
    return out;
  };
  const bmStoredTags = (json: unknown): string[] => {
    try { const a = JSON.parse(String(json || '[]')); return Array.isArray(a) ? a.map((x) => String(x)).filter(Boolean) : []; } catch { return []; }
  };
  // JSON for an inline <script>: no "<" (so "</script>" can't end it).
  const bmJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');
  const bmField ='display:block;width:100%;box-sizing:border-box;font-size:14px;padding:7px 9px;border:1px solid #bbb;border-radius:6px;margin:2px 0 8px';
  const bmLabel = 'display:block;text-align:left;font-size:12px;color:#555;font-weight:600';
  const bmHeaders = (res: any) => {
    // form-action 'self' lets the confirm button post back here; nothing else.
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    res.setHeader('Cache-Control', 'no-store');
  };
  const bmSameOrigin = (req: any): boolean => {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
    const src = String(req.headers.origin || req.headers.referer || '');
    if (!host || !src || src === 'null') return false;
    try { return new URL(src).host.toLowerCase() === host; } catch { return false; }
  };

  app.get("/api/bookmarklet/save", async (req, res) => {
    try {
      bmHeaders(res);
      const user = await sdk.authenticateRequest(req).catch(() => null);
      if (!user) {
        const loginUrl = process.env.VITE_OAUTH_PORTAL_URL || '/';
        res.redirect(`${loginUrl}?return=/bookmarks`);
        return;
      }
      const v = bmParse(req.query.url, req.query.title);
      if (!v) { res.status(400).send(bmPage('Error', '<h2>Error: invalid or missing URL.</h2>')); return; }
      const { getBookmarkByUrl, getAllBookmarkTags } = await import('../db');
      const existing: any = await getBookmarkByUrl(v.rawUrl, user.id).catch(() => null);
      const known: string[] = await getAllBookmarkTags(user.id).catch(() => [] as string[]);
      const name = existing ? (existing.title || v.rawTitle || '') : (v.rawTitle || '');
      const tags = existing ? bmStoredTags(existing.tags).join(', ') : '';
      res.send(bmPage(existing ? 'Update bookmark?' : 'Save bookmark?', `
        <h2 style="margin:0 0 4px;font-size:18px">${existing ? 'Already in your bookmarks' : 'Save this page to LevelUp'}</h2>
        <p style="color:#666;margin:0 0 10px;font-size:12px;word-break:break-all">${bmHx(v.rawUrl)}</p>
        <form method="post" action="/api/bookmarklet/save" style="max-width:420px;margin:0 auto">
          <input type="hidden" name="url" value="${bmHx(v.rawUrl)}">
          <input type="hidden" name="title" value="${bmHx(v.rawTitle || '')}">
          <label for="bm-name" style="${bmLabel}">Name</label>
          <input id="bm-name" name="name" value="${bmHx(name)}" maxlength="500" placeholder="Page title" autofocus style="${bmField}">
          <label for="bm-tags" style="${bmLabel}">Tags <span style="font-weight:400;color:#888">(separate with commas)</span></label>
          <input id="bm-tags" name="tags" value="${bmHx(tags)}" maxlength="2000" placeholder="e.g. research, ai" list="bm-known" autocomplete="off" style="${bmField}">
          <datalist id="bm-known"></datalist>
          <button type="submit" style="font-size:15px;padding:9px 20px;border-radius:8px;border:0;background:#4338ca;color:#fff;cursor:pointer">${existing ? 'Update bookmark' : 'Save bookmark'}</button>
          <button type="button" onclick="window.close()" style="font-size:15px;padding:9px 16px;margin-left:8px;border-radius:8px;border:1px solid #ccc;background:#fff;cursor:pointer">Cancel</button>
        </form>
        <script>(function(){
          // Suggest your existing tags for the tag being typed (after the last comma), keeping the ones before it.
          var all=${bmJson(known.slice(0, 500))},i=document.getElementById('bm-tags'),d=document.getElementById('bm-known');
          function fill(){var v=i.value,k=v.lastIndexOf(','),head=k<0?'':v.slice(0,k+1).replace(/\\s*$/,' '),cur=(k<0?v:v.slice(k+1)).trim().toLowerCase();
            var have=v.toLowerCase().split(',').map(function(s){return s.trim();});
            d.textContent='';all.filter(function(t){var l=t.toLowerCase();return l.indexOf(cur)===0&&have.indexOf(l)<0;}).slice(0,30).forEach(function(t){var o=document.createElement('option');o.value=head+t;d.appendChild(o);});}
          i.addEventListener('input',fill);fill();
          var n=document.getElementById('bm-name');if(n){n.focus();n.select();}
        })();</script>`));
    } catch (err) {
      console.error('[bookmarklet] Error:', err);
      res.status(500).send(bmPage('Error', '<h2>Something went wrong. Please try again.</h2>'));
    }
  });

  app.post("/api/bookmarklet/save", async (req, res) => {
    try {
      bmHeaders(res);
      if (!bmSameOrigin(req)) { res.status(403).send(bmPage('Refused', '<h2>Refused: this request did not come from LevelUp.</h2>')); return; }
      const user = await sdk.authenticateRequest(req).catch(() => null);
      if (!user) { res.status(401).send(bmPage('Sign in', '<h2>Please sign in to LevelUp, then try again.</h2>')); return; }
      // Audit 3: a workspace locked for non-payment saves nothing (the rest of the app is locked too)
      try {
        const { wsIdOf } = await import('./workspace');
        const w = await wsIdOf(user as any);
        if (w && (await (await import('./billing')).isBillingLocked(w))) { res.status(403).send(bmPage('Locked', '<h2>This workspace is locked until a plan is chosen.</h2>')); return; }
      } catch { /* not locked */ }
      const body: any = req.body || {};
      const v = bmParse(body.url, body.title);
      if (!v) { res.status(400).send(bmPage('Error', '<h2>Error: invalid or missing URL.</h2>', true)); return; }
      const { rawUrl, rawTitle } = v;
      // Fields are absent when an older confirm page posts: then nothing changes.
      const name = bmName(body.name);
      const tags = bmTags(body.tags);

      const { createBookmark, getBookmarkByUrl, updateBookmark } = await import('../db');
      const existing: any = await getBookmarkByUrl(rawUrl, user.id);
      if (existing) {
        const patch: { title?: string; tags?: string | null } = {};
        if (name) patch.title = name;
        if (tags !== undefined) patch.tags = tags.length ? JSON.stringify(tags) : null;
        if (Object.keys(patch).length) {
          await updateBookmark(existing.id, user.id, patch);
          res.send(bmPage('Updated', `<h2>✅ Bookmark updated</h2><p style="color:#666">${bmHx(patch.title || existing.title || rawUrl)}</p>`, true, true));
          return;
        }
        res.send(bmPage('Already saved', `<h2>✅ Already in your bookmarks</h2><p style="color:#666">${bmHx(rawUrl)}</p>`, true));
        return;
      }

      const { extractPageMetadata } = await import('../routers/bookmarks');
      const meta = await extractPageMetadata(rawUrl);

      await createBookmark({
        userId: user.id,
        url: rawUrl,
        title: name || rawTitle || meta.title || new URL(rawUrl).hostname,
        description: meta.description,
        favicon: meta.favicon,
        ogImage: meta.ogImage,
        siteName: meta.siteName,
        tags: tags && tags.length ? JSON.stringify(tags) : null,
        notes: null,
        color: null,
      });

      res.send(bmPage('Saved!', `<h2>✅ Bookmark saved!</h2><p style="color:#666">${bmHx(name || rawTitle || meta.title || rawUrl)}</p>${tags && tags.length ? `<p style="color:#888;font-size:13px">${tags.map((t) => '#' + bmHx(t)).join(' ')}</p>` : ''}`, true, true));
    } catch (err) {
      console.error('[bookmarklet] Error:', err);
      res.status(500).send(bmPage('Error', '<h2>Error saving bookmark. Please try again.</h2>'));
    }
  });
}
