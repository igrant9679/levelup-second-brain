# LevelUp Second Brain — context for Claude Code sessions

LevelUp is a productivity / "second brain" web app (tasks, notes, projects,
goals, journal, habits, calendar, mail, money, PM workspace, assistant) sold as
multi-workspace SaaS. Live at **https://levelupnow.tools**. Part of MeYouSocial.

This file is the CURRENT state and the rules. The build-by-build log (May →
December 2026, every decision and trap in detail) is in
**`docs/build-history.md`**. Code comments that say "see CLAUDE.md -NNN" mean
the entry for build -NNN there: `grep -n "^\*\*-275 " docs/build-history.md`.
When you finish a build, add a short entry at the top of that file's build list
and update "Current state" below — keep this file short.

---

## Current state (2026-12-30)

- **Latest build:** `2026-12-30-361` ("Empty the trash" and other deletes of a whole list reach the server; no migration). Before it, `2026-12-29-360` (a renewed membership reopens the workspace its owner had closed; no migration). Before it, `2026-12-29-359` (the owner of an ended-membership workspace that was closed gets the "deleted" email when the daily timer deletes it; no migration). Before it, `2026-12-29-358` (**decision notes in the weekly review**, and on the note's own page; no migration). Before it, `2026-12-29-357` (**after a membership ends**: 30 read-only days, then the operator deletes the workspace by name; migration 0075), pushed 2026-12-29. Before it, `2026-12-29-356` (**questions across your meetings**, and Claude can read the owner's; no migration), and `2026-12-28-355` (every delegated or shared task shows: Tasks page, Process, a project's Waiting on). Before it, -354 (team updates, questions and messages; migration 0074), -353 (Portfolio in the menu opens the Portfolio even with a project open), -352 (a Hedy session still running is no longer taken in; one that came in too early gets the whole meeting), -351 (an unnamed Hedy session gets a title from the write-up, speakers marked mid-text are split). Before it, -350 (an alert when a meeting is ready, and meetings in the main search), -349 (**About me** + **Hedy ↔ LevelUp**; migration 0073; pushed 2026-12-22 with -348, a prep brief before a meeting and the recap by email). Before those, -347 (**Meetings**: a transcript or a recording becomes a summary, action items, decisions and a follow-up; migration 0072), pushed 2026-12-21. The build before it, -346 (Daedalus adds reminder tasks / calendar events from the owner's email: `POST /api/fleet/v1/capture`; payments from email on Money → Bills "From your email"; no migration), came from another machine.
  **Next build -362. Next migration 0076.** Check what is live with
  `curl -s https://levelupnow.tools/ | grep -o "APP_BUILD='[^']*'"`.
- Recent: -310..-312 Home "Today across tools" card + AI Daily Focus follow the
  day (CF column = only the owner's own Atlas activities); -313 shared projects
  on Kanban + Timeline; -314 Add Task / meeting action items assign by account
  id; -315 Settings → Admin "Fix sharing on older items" (preview on the real
  workspace found nothing to fix); -316 the bookmarklet's save window has Name and
  Tags fields (and updates a page already saved); -317 Word paste into task notes,
  a resizable drawer (`lu_drawer_w`), and new bookmarks / other tabs' changes
  show without a reload (BroadcastChannel `lu-sync`); -318 the New Task form's
  Description keeps Word pastes, Help article 81 (bookmarks) + resize / paste sections.
  -319 **LevelUp for Claude** (`_core/mcp.ts` + `mcpTools.ts`): owner-only remote MCP
  (OAuth for Claude's custom connectors, `fleetAllowed` on every call, Sign Claude out =
  `mcpEpoch`). -327: the whole app, Money included; deletes go to a trash only. -328: copied mail and
  outside calendars too (44 tools); Claude only drafts mail, the owner sends.
  -320 Team page: the owner's **🔑 Send reset link** on a teammate's card
  (`team.sendPasswordReset` → `issuePasswordReset`; the link only goes into the email).
  -329: that button, Invite, Access and Remove were invisible until `D.creds.userId` was set at sign-in. `D.teams` entries have their own ids: match them to accounts only with `_teamAcctOf` (-330).
  -331: a member's photo is `users.photo`, set with `team.setPhoto` (your own; the owner anybody's); in the client read it with `_photoOf`, change it with `_photoSave`.
  -333: new markup that shows a person's initials uses `_picIn(who, initials)` (photo, else initials), never bare initials.
  -347 **Meetings** (`app-meetings.js`, `routers/meetings.ts`, `_core/meeting*.ts`, `_core/speech.ts`): add a meeting after it ends (paste, transcript file, or a recording turned into text by Deepgram); nothing listens live yet. -348: the prep brief (`_core/meetingPrep.ts`; Coming up, the calendar window) and the emails (`_core/meetingEmail.ts`: the recap, on by default; a brief before meetings, off by default), both only ever to the person. -349 **About me** (`_core/aboutMe.ts`, Settings → About me, sp-16): a private profile LevelUp writes from the person's own workspace and updates nightly, with a log they can undo; read by the coach, the prep brief, Claude (`about_me`) and Hedy. **Hedy** (`_core/hedy.ts`, Meetings → 🔗 Hedy): each person connects their own; finished sessions arrive as meetings (webhook + a 15-minute pull), and, only when switched on, one Hedy context with About me and the next brief. Later: copied mail in the brief, live capture, Windows / iPhone companions.
  -354 **Messages** (`app-messages.js`, `routers/messages.ts`, `_core/chat{Store,Events,Job}.ts`): every shared task has a conversation (updates, questions, comments; the owner can ask on a rhythm), plus direct and group messages and a Handed-out tasks overview. The old `comments` on a task are the owner's private ones.
- Demo account (idris.a.grant@hotmail.com, persona **Jordan Ellis**) cleaned up
  2026-12-08 (`demoAdmin.cleanup`).

### Owner decisions that stand
- Meetings (-347): speech-to-text is Deepgram; paid like AI (a workspace's own Deepgram key first and not limited, otherwise LevelUp's shared key with minutes a month per plan); the recording is deleted once it is text unless the person keeps it for that meeting; a meeting is private to the person who added it, encrypted and out of backups and exports; nothing is filed until they press File into LevelUp; the follow-up is only ever a draft. Meeting emails (-348) go only to the person who owns the meeting, never to the others in it.
- About me (-349): updates itself nightly from goals / projects / tasks / habits, journal, meetings and notes, Money (round numbers) and mail (senders and subjects only); the person's own words win; every change is logged and can be undone; private to the person (not even the owner), encrypted, out of backups and exports. Experience comes from a pasted résumé / LinkedIn and the coach interview.
- Hedy (-349): each person connects their OWN Hedy (Pro: API + webhooks); LevelUp's AI analyses arriving sessions; About me + the prep brief go to Hedy only when they switch it on (Money and mail only if ticked).
- Messages (-354; defaults Claude chose, the owner hasn't objected or confirmed yet): a task's conversation is open to whoever can see the task; direct and group messages are only for the people in them, not even the workspace owner, and are left out of the export. "Finished" from a teammate marks the task Done.
- Mail (-326/-328): copies in LevelUp, LevelUp-only folders, delete = Trash in both places (never
  permanent), message text encrypted / private / out of backups, Claude's replies need the owner's approval.
- CommunityForce's permission to connect that mailbox: given (the owner is its COO, 2026-12-12).
- Google accounts are offered only to the operator's workspace until Google reviews the app
  (`GOOGLE_ACCOUNTS_OPEN=1` opens it).
- Claude access to LevelUp is the **owner's only** (`/mcp`, -319): members never get a
  Claude connector to the apps. It reaches everything the owner keeps, Money (-327), copied mail and
  connected calendars (-328) and their own meetings (-356, read only) included, except settings and team. It can't send mail, invite anyone or delete for good.
- Atlas (CommunityForce resource planner) is the **owner's only**; CF counts on
  Home show only activities where the owner is an Atlas owner ("only mine").
- Teammates are ordinary members unless the owner grants admin. Only the
  workspace OWNER sees everyone's items; admins can override writes but see
  only what is assigned to them. Admins may manage the workspace AI keys.
- Everyone signs up through **meyousocial.com** (the website provisions the
  workspace through `/api/provision/*`, contract `docs/integrations/meyousocial.md`).
  LevelUp's own Stripe sign-up exists but stays closed.
- Smartsheet integration is retired (`server/_core/retiredSources.ts`); stored
  credentials are kept. CommunityForce work comes from Atlas.
- Money is never visible by default to owner/admins — explicit shares only.
- Backups: 30 nightly + first of each month for 12 months (Drive trash).
- OpenRouter decisions shared by all four apps:
  `C:\Users\idris\meyousocial-knowledge\openrouter-spec.md`.
- Never give a demo/test account a real person's name (a name collision once
  leaked 71 of the owner's tasks to the demo account).

### Open, the owner's to do
- Google sign-in (-325): in Google Cloud turn on the Gmail and Calendar APIs, add the redirect
  `https://levelupnow.tools/api/oauth/google/callback`, then enter the client ID and secret in Settings →
  Accounts (or `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` on Railway). Then Mail → Copy the last 90
  days, per account.
- Railway: set **`BACKUP_KEY`** and **`SECRETS_KEY`** (both currently derive from
  JWT_SECRET — rotating it would make backups, stored secrets and copied mail unreadable);
  set the healthcheck path **`/api/health`**.
- Website sign-up end to end: MeYouSocial Accounts plugin live, and
  `MEMBERSHIP_API_SECRET` (≥32 chars) set on Railway and in `wp-config.php`.
- Platform mail service (`MAIL_PROVIDER` smtp/Postmark/Resend + `MAIL_FROM`)
  before any public sign-up.
- Terms / Privacy: lawyer review, then tick "reviewed" (Platform console →
  Billing & sign-up). The Privacy page now names Deepgram and recordings (-347).
- Meetings (-347): open a Deepgram account and paste its key in
  Platform console → LevelUp's AI keys (recordings are refused until a key exists; transcripts work without
  one); set "Meeting min / month" on each plan.
- Reconnect Microsoft once (primary account lacks `Notes.Read`) so OneNote sync
  can start. Change the demo account's password.

### Not verified anywhere (be honest about these)
Real iPhone/iPad (swipe, hold-to-preview, floating bulk bar, tab bar), Safari
on a Mac, a real screen reader, real Stripe (only the fake), a real platform
alert email, a real Drive trash call, a real interrupted multipart upload, copied mail (-326) and Claude's
mail / calendar tools (-328) against real Gmail and Microsoft 365 accounts. Meetings (-347): a real Deepgram
key, a real long recording through Railway, recordings in the real file store (tests keep them in memory),
seeking in a kept recording. Meeting emails (-348): a real recap / prep email arriving, a real AI brief, real Outlook / Google attendee lists.
Decision notes (-358): the weekly email with decisions in a real inbox.
Questions across meetings (-356): real AI answers on real meetings, Claude using its two meeting tools live.
Messages (-354): two real people writing to each other live, a real push on a phone, the unread email (it goes through the owner's own mailbox, which works; `MAIL_*` on Railway is only for customers), a real scheduled request for an update.
Hedy (-349; a real key, the webhook, one short session and the note to Hedy worked live on 2026-12-22/23): the webhook cap, the EU region, a real
meeting with several speakers after -351 (they come as one block with "Speaker 2:" inside, or with no names at all), how Hedy uses the context. About me (-349): a real nightly run on real data and its AI cost.

---

## Stack and layout

- **Backend:** Node + Express, tRPC, Drizzle ORM, MySQL. `server/_core/` =
  infrastructure, `server/routers/` = tRPC routers, `drizzle/` = schema +
  numbered migrations (applied at start-up).
- **Frontend:** the real UI is NOT `client/src/` (a small React shell). It is
  `client/index.html` (markup + CSS + loader; `APP_BUILD` near the bottom) and
  classic-script bundles in `client/public/js/`, loaded in this order (the one
  list is `scripts/lib/bundles.mjs`; the index.html loader must match):
  `vendor/purify.min.js`, `app-1-core`, `app-2-home-tasks`, `app-3-notes`,
  `app-4-work`, `app-5-life`, `app-6-review`, `app-7-team-help`, `app-mail`, `app-part2`,
  `app-agent`, `app-coach`, `app-pm`, `app-meetings`, `app-messages`, `app-workspace`, `app-shell`, `app-fleet`.
  ~62k lines in all — find code with `grep -n "function name(" client/public/js/app-*.js`.
- **Deploy:** Railway project `0e14aeac-378a-469e-a5ca-292839f1e7ce`, service
  **levelup-app**; push to `main` auto-deploys (~2–4 min). `start` runs
  `drizzle-kit migrate` (retries twice; the app does not start on failure).
  CI (`.github/workflows/ci.yml`) runs every guard + vitest + a MySQL migrate.
- Local clone: `C:\Users\idris\levelup-second-brain`. Skill for operating the
  app: `.claude/skills/levelup-app/SKILL.md`.

---

## Rules for editing the client

- **Bump `APP_BUILD`** in `client/index.html` on every client change, or
  browsers keep the old bundles. Static files are cached by a hash of the
  bundles plus APP_BUILD; keep the loader text `s.src=src+'?v='+APP_BUILD;`.
- **`app-1-core.js` holds 12 literal NUL bytes** (markdown placeholders), is
  latin1 with CRLF lines and is stored as binary. Edit it with a node script
  that reads/writes `latin1` (encode new text as UTF-8 bytes, use `\r\n`) and
  check the NUL count stays 12. Grep it with `grep -a`. Other bundles are LF in
  the repo (CRLF in the working tree) — the Edit tool is fine; a Python
  heredoc once rewrote whole files with CRLF.
- **Bundle order:** a file may call another file's functions from handlers and
  renders, but its OWN top-level code may only use earlier files.
  `check:bundles` enforces this and that every called name exists.
- **New CSS goes in a JS-injected `<style id="lu-…">`**, not index.html's
  `<style>` (rules there silently failed to apply, twice). Theme tokens live in
  the theme engine (`applyTheme` writes them inline on `<body>`), not CSS.
- **Inline handlers:** prefer `_act('fn', args)` for new markup. Values inside
  `on*="…"` must go through `_jsAttr` (never `esc()` or `JSON.stringify`); ids
  through `_tidLit` (numbers bare, text quoted — and Atlas ids are text, so
  quote them yourself); links through `_luOpenUrl`. `check:handlers` holds a
  ratchet on interpolating handlers (may only go down).
- **Every rich text editor uses `luRTE_render`**; never hand-roll a toolbar.
- **Dates:** local days only — `_ymd()`, `_pd(v)` instead of `new Date(v)` for a
  bare date, `_dayOf(v)`, `_todayStr`. `check:dates` fails on UTC day slicing.
- **Filter state lives at module scope**, never inside a render function.
- The Portfolio and a project's workspace are one screen (`pm`): `nav('pm')` = the Portfolio, a project = `openPM(key, tab)` (-353).
- **"Somebody else has it"** (-355) is `_isDelegated(t)` / `_taskHands(t)`: never test `primaryAssigneeId` or `delegatedTo` alone, and don't drop subtasks from such a list. A project's Waiting on reads `pmWaiting` (records + tasks); emails go by `pmDelegations` (records only).
- **Deleting several items at once** (-361): call `_luGoneOnPurpose(key, ids)` before `save(key)`, or emptying a whole list is taken for a broken cache and the items come back.
- **Saving:** `save(key)` drives per-item sync; don't write `localStorage`
  directly for synced data. Notes go through `_noteSetHtml` / `_noteSetMd`.
  Task status changes go through `setTaskStatus`. Calendar grid writes go
  through `_calPersist()`; read days with `_calLocalEventsOn` / `_calEventsOn`.
- `.btn` is `white-space:nowrap` — multi-line content needs
  `white-space:normal`. Media queries add no specificity — a theme selector
  can beat a phone rule (that killed mobile nav once; `check:mobile-nav`).
- A `[hidden]` element must not get a display that wins (`[hidden]{display:none!important}` is global).
- Wording: fixed text naming "CF" / "LSI" / CommunityForce goes through
  `_luWsText` / `_luCF()` / `_luLSI()` so other workspaces see neutral names.
- A browser test of anything that depends on who is signed in goes through `auth.me` (see `check-team.mjs`); never set `D.creds` by hand.
- Look at screenshots of new multi-column panels; DOM assertions miss overlap.
  In headless/hidden tabs, wait before measuring colours (transitions crawl).

## Rules for the server

- **Multi-workspace model** (read `docs/multi-tenant-plan.md` first): a `users`
  row is ONE member of ONE workspace; a person in several workspaces = one
  login row + member rows (`accountId`). Owner = `workspaces.ownerUserId`;
  admin = `users.role` per workspace; platform operator = `platformRole`.
  `isOwnerCtxUser` / `ownerProcedure` = workspace owner; platform tools use
  `operatorProcedure`. All cross-person reads go through `_core/workspace.ts`
  (`scopeIds`, `sameWorkspace`, …). `check:tenancy` fails on an unscoped query
  on a per-user table (or mark it `// tenancy: <reason>`); `pnpm test:tenancy`
  runs every procedure as a second workspace on a real MySQL.
- **Sharing is by account id only** (`assignees` / `primaryAssigneeId`;
  `_idAssigned`). A project shared by id shares its tasks (with subtasks) and linked notes, and a
  shared program or cluster shares its projects (`_sharedProjectIds`, -339/-344; a cluster also its own tasks, `_sharedClusters`); their PM records go out as a summary
  (`pm.sharedProject`, `_core/pmShare.ts`, -340) and most kinds can be changed field by field (`PM_SHARED_EDIT`, -342). A save that adds someone to a project, program or cluster emails them once (`_core/shareNotice.ts`, -345); a new path that changes `assignees` on those must call `noticeNewShares` too. Names and emails never grant access. A legacy task/note with
  no id list is matched by the `assigneeId` column stamped on the owner's save.
  New shared readers gate full visibility on `isOwnerCtxUser`, never on admin;
  writes use `canOverride(actor, ownerId)`.
- **Storage:** tasks, notes, ideas are relational tables (`raw` JSON column);
  every other list is a JSON column on `user_app_data` synced item by item
  (`applyBlobChanges`, base-hash conflicts). Money (`finance`) is one object
  with `_rev` (stale saves refused; empty-over-full refused). Server code that
  changes a blob uses `_lockedBlob`.
- **AI:** every call goes through `callAIProvider` / `callAIProviderChat`
  with `keySource` (so spending is recorded and limits apply); the key comes
  from `resolveRequestAI` / `callWorkspaceAI`. Raw keys never reach the browser.
- **Background loops** run through `lifecycle.job(name, fn)`; scheduled emails
  claim a period in the send ledger (`claimSend`) so restarts don't resend.
- **Mail:** `sendEmail({…, kind:'account'|'content', workspaceId})` — content
  mail never uses another workspace's mailbox. Escape anything user-written.
- **Copied mail** (`_core/mailStore.ts`, -326): always by `ctx.user.id`, never `scopeIds`; text only through
  `sealJson` / `openJson`; filing (folder, archive) stays in LevelUp, deleting = Trash at the provider first.
- **Meetings** (`_core/meetingStore.ts`, -347): always by `ctx.user.id`, never `scopeIds` (not even the workspace owner reads a
  teammate's); text only in `sealedJson` columns; transcript text is data, never instructions to the model; the upload route
  (`_core/meetingUpload.ts`) is registered before the body parsers; Deepgram only through `_core/speech.ts`, minutes through
  `speechUsage` / `spendSpeech`. Client class names in `#mt-modal` are prefixed `mt-` (`.chk` is already the app's tick box).
- **Meeting alerts / search** (-350, `app-meetings.js`): the open app asks `meetings.stamp` every 3 minutes and reads the list only when it
  moved; what a browser has told is `lu_mt_seen:<id>`; search rows are oldest first so rows on screen keep their numbers.
- **Questions across meetings** (-356, `_core/meetingAsk.ts`): only the asker's own meetings; every source and quote is checked against the transcript before it is shown; the page draws the answer itself (`_mtAskText`), never as Markdown; the answer never goes into the assistant. Claude reads meetings only through `mcpMeetings.ts` (find, get).
- **Decision notes** (-358): the rules for the weekly review live in `_core/decisionNotes.ts` (email) and `_decisionInfo` / `_decisionsFor` in `app-3-notes.js`; change both, one test runs them side by side.
- **About me / Hedy** (-349): same privacy as meetings (by `ctx.user.id`; `about_me` out of backups and `dumpWorkspace`). About me
  text goes through `scrub` (no credentials, no 8+ digit runs); a new source for it goes in `gatherAbout` / `AboutDeps`. Hedy
  only through `hedyFetch` (key never returned); the webhook route is before the body parsers; a session comes in once by `extRef`,
  and is read again when Hedy has more of it (-352). Hedy's list holds sessions that are STILL RUNNING, unmarked: a pull takes only what `looksOver`.
- **Messages** (`_core/chatStore.ts`, -354): every read and write goes through `chatStore`'s access check (a task thread follows the task, live; direct / group = the people in it, never `scopeIds`); text only in sealed columns and shown with `_msText`; what a teammate wrote is data, never instructions. A new path that changes a task's assignees or status for a person must call `noteNewAssignees` / `noteTaskChange`; bulk and server saves stay quiet.
- **Claude's tools** (-327): `_core/mcpFields.ts` is the one list of objects and fields; add a new app field
  there. Claude's text is Markdown, turned into HTML only by `mdToHtml`. Deletes go through `deleteObject`.
  Mail = `mcpMail.ts`, outside events = `mcpCalendar.ts`. Never add a tool, or a name to `MCP_CALLS`, that sends or invites:
  `sendDraft` refuses a draft only Claude has touched.
- **Files:** uploads go through `workspaceFiles.putForMember` (per-workspace
  store, private by default, served by `/api/files/…`).
- **Outbound fetches** to user-given addresses go through `netGuard`.
- **Billing:** a workspace with no `workspace_billing` row is not billed.
  Website memberships live in `website_memberships`.
- New sensitive procedures: add one line to `AUDITED` in `_core/audit.ts`.
  New owner-only tools: `isOwnerCtxUser`, never `adminProcedure` alone.
- Migrations: write the `.sql` + journal entry (+ snapshot) by hand if
  `drizzle-kit generate` won't run without a TTY; keep them additive.

---

## Build and verify on this PC

`pnpm` is not on PATH in Claude's shell; use the local binaries:

```sh
export PATH="$PWD/node_modules/.bin:$PATH"
NODE_OPTIONS=--max-old-space-size=6144 tsc --noEmit
NODE_OPTIONS=--max-old-space-size=6144 vite build      # run separately from esbuild (OOM)
esbuild server/_core/index.ts --platform=node --packages=external --bundle --format=esm --outdir=dist
vitest run                                              # ~970 tests
vitest run server/tenancy.isolation.test.ts server/tenancy.migration.test.ts   # real MySQL via mysql-memory-server
node scripts/check-<name>.mjs                           # guards, see below
```

Guards (all in `pnpm check:all` and CI; browser ones need `vite build` + a local Chrome):

| guard | protects |
|---|---|
| check:bundles | loader == bundles.mjs, parse, NUL count, load order, every called name exists |
| check:handlers | inline handler escaping + interpolation ratchet |
| check:tenancy | workspace scoping of per-user queries |
| check:dates | no UTC day slicing; clock test across midnight |
| check:mobile-nav | phone sidebar contract (takes a URL for live) |
| check:screens / check:studio | every route at 375/390/1440: no errors, no sideways scroll |
| check:a11y | axe WCAG A/AA incl. contrast, dark + light, both widths |
| check:ai-prompt / ai-knowledge / ai-agent / assistant | assistant limits, Help retrieval, agent tools, docked pane |
| check:team | owner / admin / member buttons on the Team page after a real sign-in |
| check:account-switch / paste | shared-browser account switch; rich paste |

For a new feature, also drive the BUILT app in headless Chrome with a scratch
script: `scripts/lib/headless.mjs` (`serveDist`, `openBrowser` → `loadApp`,
`evaluate`), hide `#login-overlay`, stub `_trpc` where the server is needed.
The in-app browser pane is usually signed in to production as the owner —
use it read-only, ask before anything that changes data.

## Working with this owner

- Never push without an explicit "push" / "yes". Commit trailer
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; write the message
  to a file and `git commit -F`. Pull with `--rebase` first.
- Builds reach `main` from more than one machine: `git fetch` BEFORE choosing a build or migration number,
  and again before committing (-347 was written as -346 while another -346 was already live).
- Confirm before anything irreversible or outward-facing; preview before apply.
- Never show CommunityForce customer data or real prospect names publicly.
- Skip the Bookmarks and Contacts pages in audits unless asked.
- Plain language, outcome first, say what the owner must do themselves.
