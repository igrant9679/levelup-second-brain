# Signing up for LevelUp from meyousocial.com

How a membership sold on **meyousocial.com** (WordPress + MemberPress) creates and keeps a **LevelUp** workspace in
step. Owner's decision (2026-11-28): everyone signs up through meyousocial.com. LevelUp's side is built (build -300,
`server/_core/websiteMembership.ts`, `server/_core/provisionApi.ts`, migration 0067); this page is the contract the
website builds against. It has the same shape as Producer Studio's provisioning API
(`producer-studio/docs/integrations/meyousocial.md`): the differences are the header names (`X-LevelUp-…`), the
secret's name, the `server` value of ping, and that LevelUp has no claim flow (below).

## The flows

1. **Join on the website** (new or existing member). Checkout completes on meyousocial.com → the website's server calls
   `POST /api/provision/signup` → LevelUp makes the workspace (and the account, when the email has none) and answers
   with a one-time `signIn.url` → the website redirects the member's browser to it → they land signed in to their new
   workspace. An account made this way has no password: the link page asks them to choose one (or "Later").
2. **Open LevelUp from the website** (an account page button). `POST /api/provision/sign-in-links` → redirect to the
   `url` it returns.
3. **LevelUp's own sign-up sends people to the website.** The sign-in page's "Don't have an account? Join on
   meyousocial.com" link, the public front page (`/welcome`: header, hero, pricing section, footer) and old
   `/?start=signup` links all go to the membership site while LevelUp's own sign-up is closed (the default). The address
   is a Platform console setting: **Billing & sign-up → Membership site** (https only; default
   `https://www.meyousocial.com/membership/`). Invitations to an existing workspace work as before.

Then, for the membership's life, MemberPress events → `PUT /api/provision/memberships/:externalId` (plan, status, seats).

There is **no claim flow** (Producer Studio's `claim` / `ps_claim`): a workspace made in LevelUp can't be attached to a
membership. A `claim` field in a signup body is ignored.

## What a membership does in LevelUp

| status | the workspace |
|---|---|
| `active` | fully usable |
| `past_due`, `paused` | **paused**: its members are refused; its owner can still open and read everything (no changes) and export it; background jobs (digests, check-ins, syncs, AI) skip it; invitations can't be accepted; public file links stop. Nothing is deleted, however long it lasts. `active` again restores it at once. |
| `cancelled`, `expired` | **ended**: paused in the same way, and **read-only for 30 days** from the day LevelUp is told (the published terms). `active` within that time, or later while the workspace still exists, restores it at once and clears the end date, and reopens it if its owner had closed it (next section). After 30 days it is listed for LevelUp's operator as due for deletion. Nothing is deleted by itself: a person deletes it (a workspace that was also closed goes by itself 30 days after it was closed). Once deleted, every call about that membership answers 404; signing the member up again makes a new, empty workspace. |

**A closed workspace.** Its owner (or LevelUp's operator) can close a workspace; it is deleted 30 days later. While the
membership runs, nothing the website sends reopens it: not `active`, a plan, seats or an email. **A renewal does**: `active`
for a membership that is `cancelled` or `expired` opens the workspace its owner had closed, as it was left, and it is no
longer deleted. One the operator closed stays closed (the `PUT` still answers 200; sign-in links answer 409), and so does
one whose deletion has begun. Renew with `PUT` on the **same** `externalId`: a signup never reopens a closed workspace
(409 for the same id; another id makes a second, empty workspace, and the closed one is deleted on its day).

**Send `cancelled` or `expired` only when the paid time is over**, because the 30 days start then. If `cancelled` is
sent early and `expired` follows, the 30 days are counted again from the `expired` call. Repeating a status never moves
the date. (MeYouSocial Accounts sends `expired` when access has really ended, and also when LevelUp is taken off a
member's tools: that starts the 30 days too.)

**Emails to the workspace's owner** (LevelUp sends them; the website needn't): when the membership ends (read-only until
which day), 7 days before the workspace is listed for deletion, and when it has been deleted. Once a
workspace has been closed, only the last one is sent.

- **Billing.** A workspace made this way is billed by meyousocial.com. It has no LevelUp billing row, needs no LevelUp
  plan, and LevelUp never charges it (Checkout, trials and the operator's billing controls refuse it). Its owner sees
  **Workspace settings → Membership** (plan, status, seats, a link to the membership site) instead of Plan & billing.
- **seats** (optional, `null` = no limit): the most people the workspace may hold, counting members **and** open
  invitations. An invitation past it is refused with a message pointing to the membership site. Lowering seats removes
  nobody.
- **plan** is stored and shown. Expected slugs: `member`, `contributor`, `steward`, `founder`, `trial` (any lowercase
  slug is accepted). It doesn't change LevelUp's behaviour: LevelUp's own plans (solo / team / business) are Stripe
  products with their own limits and don't correspond to these tiers, so the workspace gets the platform's default
  daily AI and email allowances, like any workspace LevelUp doesn't bill.

## Setting it up

1. **The secret.** Make a long random value (32+ characters), e.g. `openssl rand -hex 32`. Never paste it in chat or
   commit it.
2. **LevelUp (Railway).** In the LevelUp service's variables (project `levelup-second-brain / production`), set
   `MEMBERSHIP_API_SECRET` to that value. Shorter or unset = provisioning is off and every call answers 404. Railway
   redeploys; nothing else is needed. (It is an environment variable, like `STRIPE_WEBHOOK_SECRET` and
   `MAIL_INBOUND_SECRET`: a secret one other server signs with, not something an owner manages in the app.)
3. **WordPress.** Keep the same secret server-side only, e.g. in `wp-config.php`:
   `define('LU_PROVISION_SECRET', '…');` and `define('LU_API', 'https://levelupnow.tools');`. Never send it to a browser.
4. **Check it.** `POST /api/provision/ping` with `{}` must answer `{ "ok": true, "server": "levelup" }`.

## Signing every call

Every call is a JSON `POST`/`PUT` from the website's server with two headers:

```
X-LevelUp-Timestamp: <milliseconds since 1970 (seconds also accepted)>
X-LevelUp-Signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<raw JSON body>" keyed with MEMBERSHIP_API_SECRET>
Content-Type: application/json
```

- The timestamp must be within **5 minutes** of the server's clock; each signature works **once** (a replay is 401,
  also across restarts). Two calls with the same body need two timestamps (the helper below does that).
- Sign the exact bytes you send (encode the JSON once, sign that string, send that string). Bodies up to 64 KB.
- Errors are JSON `{ "error": "<what's wrong, in words>", "code": "…" }`:
  400 `invalid` bad body (the message names the fields), 401 `unauthorized` signature or timestamp, 404 `not_found`
  unknown membership or provisioning off, 409 `conflict` (the membership's workspace was closed; LevelUp busy with the
  same signup, or with deleting this membership's workspace — retry), 429 `quota` too many sign-in links for one account in an hour (30). 500 `internal`: retry later.

PHP helper for the website (WordPress):

```php
/** Call LevelUp's provisioning API. Returns [status, decoded body]. */
function lu_provision($method, $path, array $body = []) {
    $json = wp_json_encode((object) $body);
    $ts   = (string) round(microtime(true) * 1000);
    $sig  = hash_hmac('sha256', $ts . '.' . $json, LU_PROVISION_SECRET);
    $res  = wp_remote_request(rtrim(LU_API, '/') . $path, [
        'method'  => $method,
        'timeout' => 20,
        'headers' => [
            'Content-Type'        => 'application/json',
            'X-LevelUp-Timestamp' => $ts,
            'X-LevelUp-Signature' => 'sha256=' . $sig,
        ],
        'body'    => $json,
    ]);
    if (is_wp_error($res)) return [0, ['error' => $res->get_error_message()]];
    return [wp_remote_retrieve_response_code($res), json_decode(wp_remote_retrieve_body($res), true)];
}
```

## Endpoints

Base: `https://levelupnow.tools`. `source` defaults to `"meyousocial"` everywhere and may be left out (a lowercase slug,
for a second website some day).

### `POST /api/provision/ping`

Body `{}` → `200 { "ok": true, "server": "levelup", "time": 1764300000000 }`. Changes nothing.

### `POST /api/provision/signup`

```json
{
  "externalId": "mp-sub-1234",
  "email": "maya@example.com",
  "name": "Maya Lee",
  "plan": "member",
  "status": "active",
  "seats": 1,
  "workspaceName": "Maya Films"
}
```

- `externalId` (required, ≤120 chars): **the website's own id for this membership**, stable for its whole life (a
  MemberPress subscription id, e.g. `mp-sub-<id>`; for a one-off purchase `mp-txn-<id>`). The call is **idempotent** on
  it: the same `externalId` again returns the same workspace and makes nothing new (safe to retry); it doesn't change
  the plan, status or seats either (that is what `PUT` is for).
- `email`, `name` (required, `name` ≤128): the member. A new email gets a new account with **no password** (the website
  took the address at checkout). An email that already has an account (any case) gets a **new workspace** on that
  account; the account itself (password, name, other workspaces) is untouched.
- `plan` (required, lowercase slug), `status` (default `active`; one of the five above), `seats` (optional, integer
  1–10000 or `null`).
- `workspaceName` (optional, ≤120): the new workspace's name (default "Maya's workspace").

`200`:

```json
{
  "user":       { "id": 42, "email": "maya@example.com", "created": true, "needsPassword": true },
  "workspace":  { "id": 17, "name": "Maya Films", "created": true },
  "membership": { "source": "meyousocial", "externalId": "mp-sub-1234", "workspaceId": 17, "plan": "member",
                  "status": "active", "seats": 1, "email": "maya@example.com",
                  "createdAt": 1764300000000, "updatedAt": 1764300000000 },
  "signIn":     { "url": "https://levelupnow.tools/?signin-link#<token>", "expiresAt": 1764300900000 }
}
```

`user.id` is the account (its sign-in), `workspace.id` the workspace; ids are numbers. Redirect the member to
`signIn.url` straight away (`wp_redirect`). It works **once**, for **15 minutes**, and each new link cancels the one
before (a retried webhook: use the latest). The token is in the `#` part, so it never reaches a server log. `signIn` is
`null` if the account had 30 links this hour. Opening it signs that browser in to the workspace; an account with no
password is asked to choose one, with **Later** allowed.

### `PUT /api/provision/memberships/:externalId`

Body (any of): `{ "plan": "steward", "status": "cancelled", "seats": 4, "email": "new@example.com" }` →
`200 { "membership": { … } }`. 404 for an `externalId` never provisioned, or whose workspace was deleted after the membership ended.
A `status` change applies at once (see the
table above). The `membership` in every answer also carries `endedAt` and `readOnlyUntil` (milliseconds, `null` unless
it ended). `email` is the address the website has for the member; it doesn't change the account's sign-in email.

### `POST /api/provision/memberships/:externalId/read`

Body `{}` → `200 { "membership": { … } }` (a signed read: POST so the body is signed). 404 if unknown.

### `POST /api/provision/sign-in-links`

Body `{ "externalId": "mp-sub-1234" }` → `200 { "url": "…/?signin-link#<token>", "expiresAt": … }` for the workspace's
owner, opening that workspace. 404 when there's no such membership, 409 when its workspace was closed, 429 after 30
links for that account in an hour. Same rules as `signIn.url`. (Producer Studio also takes `{ "email" }`; LevelUp
doesn't.)

**Before asking for a link to an existing account, the website must have confirmed the member's email address** —
whoever holds the link is signed in as that account.

## Suggested MemberPress wiring (to check against the installed MemberPress)

| MemberPress moment | Call |
|---|---|
| a signup or first transaction completes (`mepr-event-transaction-completed` / `mepr-event-member-signup-completed`) | `POST /signup` with `externalId` = the subscription (or transaction) id, `plan` from the membership's slug, `seats` from the tier; then redirect to `signIn.url` |
| renewed / resumed (`subscription-resumed`, a recurring `transaction-completed`) | `PUT /memberships/:id` `{ "status": "active" }` |
| upgraded / downgraded (`subscription-upgraded`, `subscription-downgraded`) | `PUT` the **same** `externalId` with the new `plan` and `seats`. MemberPress may make a new subscription on an upgrade: keep the first one's id as the `externalId` (in user meta) so the member keeps their workspace |
| payment failed (`transaction-failed`) | `PUT` `{ "status": "past_due" }` |
| paused (`subscription-paused`) | `PUT` `{ "status": "paused" }` |
| cancelled (`subscription-stopped`) | nothing yet: keep `active` until the paid period ends, then `expired` (`cancelled` starts the 30 read-only days at once) |
| expired (`subscription-expired`, `transaction-expired`) | `PUT` `{ "status": "expired" }` |
| "Open LevelUp" on the account page | `POST /sign-in-links` `{ "externalId": … }`, redirect |

The event names are MemberPress's usual ones and weren't checked against this site's MemberPress version. If the plugin
already calls Producer Studio, the LevelUp calls are the same with `LU_` constants and `X-LevelUp-` headers.

## Security notes

- The secret signs everything: keep it in server-side config only; rotate it by changing it in both places together.
- `signIn.url` is a credential: redirect to it, don't email it, log it or show it. LevelUp stores only a SHA-256 of
  the token, and never logs the secret, a signature or a link.
- A signed request can't be replayed, and its timestamp must be fresh: keep the WordPress server's clock in sync (NTP).
- Every call with a good signature is in LevelUp's audit log (`membership.ping`, `membership.provisioned`,
  `membership.updated`, `membership.read`, `membership.signin_link`, and `membership.refused` for one that ended in an
  error), with the workspace when there is one; a link being used is `account.link_signin`.

## Trying it

```bash
# with MEMBERSHIP_API_SECRET in the environment
body='{}'; ts=$(($(date +%s)*1000))
sig=$(printf '%s' "$ts.$body" | openssl dgst -sha256 -hmac "$MEMBERSHIP_API_SECRET" -hex | sed 's/^.* //')
curl -s https://levelupnow.tools/api/provision/ping -H "Content-Type: application/json" \
  -H "X-LevelUp-Timestamp: $ts" -H "X-LevelUp-Signature: sha256=$sig" -d "$body"
```

A test signup makes a real account and workspace: use an address you own, and close the workspace afterwards in the app
(Workspace settings → Export & close) or ask the operator to.
