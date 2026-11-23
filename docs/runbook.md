# Runbook v1

For Cynatech developers and whoever operates the servers. Commands assume the repo root.

## 1. Developer setup (Windows, macOS, Linux)

Needs **Node 22** and git. Docker is not needed for development: PostgreSQL 16 runs embedded from Node, the same way the offline Windows edition will ship.

```bash
npx pnpm@10.34.9 install          # or: corepack enable && pnpm install
npx pnpm@10.34.9 -r build
```

If `corepack` complains about a missing `pnpm.cjs`, its cache is broken. Use `npx pnpm@10.34.9 …`, which always works.

## 2. Run it locally

**One command (recommended):**

```bash
npx pnpm@10.34.9 dev
```

It does all of this in one terminal:
- builds what the API needs;
- starts PostgreSQL 16 in `./.pgdata` (kept between runs; it reuses a running `pnpm db:up`);
- applies migrations and loads the demo hotels;
- starts the API on :3000 and the app on :5173;
- prints the addresses and logins.

Then open **http://pineridge.localhost:5173**. Ctrl+C stops everything.

**If the app shows "Can’t reach the Pahuna server",** the API isn't running: start the app with `pnpm dev` (above), not with `--filter @pahuna/web dev` alone.

**Windows can reserve the database port** (Hyper-V, WSL and Docker reserve port blocks, which can move at every reboot). When 54329 is unavailable, `pnpm dev` uses a free port and prints it.

**Guest ID keys (S3).** `pnpm dev` makes two developer-only keys in `./secrets` (git ignores the folder): `dev-id.key`, the master key that encrypts passports and ID photos, and a stand-in for UIDAI's QR signing key. To try the Aadhaar scanner without a card, run `node apps/api/scripts/sample-aadhaar-qr.mjs` and paste the number into the check-in scan box (or show it as a QR to a USB scanner). Deleting `./secrets` makes earlier passports and photos in your dev database unreadable.

| Setting | Where | What |
|---|---|---|
| `ID_KEY_FILE` (or `ID_KEY`) | cloud: a secret file mounted into the container; offline: `C:\ProgramData\Pahuna\id.key`, made on first start | 32 random bytes, base64. **Back it up separately**: without it, encrypted passports and photos can't be read. Without the setting, the desk works but passports and ID photos are refused (503). |
| `AADHAAR_QR_CERT_FILE` | file path(s), `;` between several | UIDAI's certificate(s) for Secure QR signatures (D-57). Without it, a scan fills the form but shows "signature not checked". |

**Doing it by hand** takes three terminals (commands are bash / Git Bash syntax; in PowerShell set variables with `$env:NAME="value"` first).

```bash
# 1. Database: PostgreSQL 16 in ./.pgdata on port 54329, migrated. Leave it running; Ctrl+C stops it cleanly.
npx pnpm@10.34.9 db:up

# 2. Demo data (safe to run twice). Prints the client addresses and offline activation keys.
DATABASE_OWNER_URL=postgres://postgres:dev-owner-only@127.0.0.1:54329/pahuna npx pnpm@10.34.9 db:seed

# 3. API on http://localhost:3000
cd apps/api
DATABASE_URL=postgres://pahuna_app:dev-app-only@127.0.0.1:54329/pahuna COOKIE_SECURE=false \
APP_ORIGIN_TEMPLATE='http://{slug}.localhost:3000' npx pnpm@10.34.9 dev
```

```bash
# 4. The app (screens) on http://pineridge.localhost:5173. It sends /api to the API above, with the same site name.
npx pnpm@10.34.9 --filter @pahuna/web dev
```

**Client sites on your laptop:** browsers treat `*.localhost` as your own machine, so `http://pineridge.localhost:3000` is Hotel Pine Ridge and `http://doondhaba.localhost:3000` is Doon Dhaba. With curl, send the `Host` header:

```bash
curl -H "Host: pineridge.localhost:3000" localhost:3000/auth/site
curl -c ck.txt -H "Host: pineridge.localhost:3000" -H "x-pahuna: 1" -H "content-type: application/json" \
     -d '{"id":"98370 00001","password":"Pahuna@2026"}' localhost:3000/auth/login
curl -b ck.txt -H "Host: pineridge.localhost:3000" localhost:3000/auth/me
```

Every demo account's password is `Pahuna@2026`. Counter PINs are `1234`.

| Address | Who | Sign in with |
|---|---|---|
| pineridge | Owner Mr. Negi | `negi@pineridge.in` or `98370 00001` |
| pineridge | Meena Rawat, housekeeping supervisor (sees only Housekeeping) | `98370 10004` |
| pineridge | Kamla Devi, housekeeper (phone app only) | `98370 10015` |
| doondhaba | Owner Aman Chauhan (restaurant-only plan) | `aman@doondhaba.com` |
| gangaview | Ritu Bhatt, offline edition, trial | `ritu.bhatt@gmail.com` (email only) |
| himalayannest | Deepak Rana, offline edition, **trial ended → view-only** | `deepak@himalayannest.in` |

## 3. Tests

```bash
npx pnpm@10.34.9 -r test
```

- `packages/domain`: 96 tests, including **every row of `test/tax-cases.csv`**. That CSV is the GST table for the CA to review. Its expected values come from a separate Python calculation (`test/make-tax-cases.py`), so the engine is checked against a second implementation. Add or adjust cases there, re-run the script, then run the tests.
- `packages/db`: row-level security, people rules and the audit chain, on a throwaway PostgreSQL 16 (it starts in a temp folder and is deleted afterwards).
- `apps/api`: end-to-end HTTP tests (sign-in, roles, plans, staff, PIN switch, trial view-only) against a throwaway PostgreSQL.

## 4. API at a glance (S0–S11)

All errors are `{ code, message }`. `code` is stable for the UI, and `message` is meant to be shown to people. Every write must send the header `x-pahuna: 1` (CSRF protection).

| Route | Who | Notes |
|---|---|---|
| `GET /health` | anyone | no property needed |
| `GET /auth/site` | anyone | name, city, logo and sign-in methods for this address |
| `POST /auth/login` | anyone | `{ id: mobile or email, password }`; 5 wrong tries → 15-minute lock |
| `POST /auth/accept-invite` | invitee | `{ token, password }` from the WhatsApp link |
| `GET /auth/me` | signed in | user, property, access mode, areas they can open |
| `POST /auth/switch` | counter roles | `{ userId, pin }`; the old session ends |
| `POST /auth/logout` | signed in | works even when view-only |
| `GET /staff`, `POST /staff`, `POST /staff/:id/remove`, `POST /staff/:id/restore` | owner | Staff & access |
| `GET /desk/rack` | desk roles | every room, its state tonight, the guest and the balance |
| `POST /desk/walk-in` | desk roles | guest, **masked** ID (`qrToken` from a scan; `passport` details for a passport), `registration` (register details, Form C), consent, stay, advance; 409 `room_taken` if someone was quicker |
| `GET /desk/stays/:id` | desk roles | the folio: lines, nights still to post, the bill as planned and if leaving today |
| `POST /desk/stays/:id/charges`, `…/payments`, `…/extend` | desk roles | extras (GST picked by the system), payments, one more night |
| `POST /desk/lines/:id/reverse` | owner, manager | `{ reason }`; a mirror line, never an edit |
| `POST /desk/stays/:id/checkout` | desk roles | `{ payments, billTo?, refundMode? }` → `{ documentId, number }`; 422 `balance_due` / `refund_due` |
| `POST /desk/rooms/:id/clean`, `…/out-of-order` | desk roles | housekeeping status until the housekeeping app (S2) |
| `GET /bookings/tape?from&days`, `GET /bookings/availability?arrival&nights` | booking roles | the tape chart; rooms free per type |
| `POST /bookings`, `GET /bookings/:id` | booking roles | new booking or hold (`holdHours`); 409 `sold_out` with how many are free |
| `POST /bookings/stays/:id/room`, `…/dates`, `POST /bookings/:id/confirm`, `…/cancel` | booking roles | choose the room, new dates, confirm a hold, cancel or no-show (`refundMode` when an advance was paid) |
| `GET /hk/board`, `POST /hk/rooms/:id/assign`, `…/start`, `…/done`, `…/issue` | housekeeping roles | the board; `issue: null` marks a problem fixed |
| `GET /my-work`, `POST /my-work/rooms/:id/start`, `…/done`, `…/issue` | housekeeper | only rooms given to them (403 `not_yours`) |
| `POST /staff/:id/pair`, `POST /auth/pair`, `POST /staff/:id/unpair`, `GET /staff/lan` | owner / the phone | one-time pairing code (10 min) → the phone's session (30 days); sign phones out; the PC's LAN addresses for the QR |
| `GET /events` | signed in | live updates (Server-Sent Events): `data: {"t":"room.hk"}` when something changes at this property |
| `POST /hk/rooms/:id/inspect` | housekeeping roles | `{ pass, note }` when inspection is on |
| `POST /desk/stays/:id/check-in` | desk roles | a booked guest arrives: room, ID (masked; passport encrypted), register details, Form C, consent, more advance |
| `POST /guests/aadhaar-qr` | desk roles | `{ data }` = what the scanner typed → name, address, masked number, `signature: valid / not_checked`, and a receipt (`token`, 30 min) for check-in; 422 `qr_not_genuine` / `not_secure_qr` |
| `GET /guests?q`, `GET /guests/:id` | desk roles | search; profile with stays, masked IDs, photos, consents |
| `GET /guests/:id/ids/:docId/number` | desk roles | a passport's full number (logged) |
| `POST /guests/stays/:id/id-image`, `GET /guests/images/:id`, `POST /guests/images/:id/erase` | desk roles; erase: owner, manager | ID photo (JPEG, base64) upload, view (logged), erase (crypto-shred) |
| `POST /guests/:id/consent` | desk roles | `{ marketing }`; a new row each time |
| `GET /registers/police`, `GET /registers/guest` | desk roles | `?from&to&lang=en/hi[&format=csv]` (CSV downloads are logged) |
| `GET /registers/form-c`, `GET /registers/form-c/:id`, `POST /registers/form-c/:id/submitted` | desk roles | foreign guests; one Form C in portal order (logged); `{ frroRef }` |
| `GET /admin/privacy`, `POST /admin/privacy`, `POST /admin/privacy/run` | owner | retention settings, access log, run retention now |
| `GET /pos/setup`, `GET /pos/floor` | POS roles | menu, stations, tables, printers, rooms in house; the floor with running orders |
| `POST /pos/orders`, `GET /pos/orders/:id`, `POST /pos/orders/:id/lines` (`sendKot`), `…/kot` | POS roles | open a table / takeaway / room service; add items; KOTs per station; 409 `table_busy`, `out_of_stock` |
| `POST /pos/lines/:id/cancel`, `POST /pos/orders/:id/move`, `…/merge`, `…/split`, `…/cancel` | POS roles | a sent item needs `{ reason }` |
| `POST /pos/orders/:id/bill`, `…/settle`, `…/post-to-room`, `…/reprint` | POS roles | GST invoice from the outlet series; payments must match; folio line for a guest |
| `POST /pos/kots/:id/raster` | POS roles | the Hindi KOT as a 1-bit picture `{ width, height, bits }` (else English after 4 s) |
| `GET /kds?stationId`, `POST /kds/kots/:id/status`, `POST /kds/items/:id/availability` | kitchen, captains | kitchen display; out of stock |
| `GET /pos/admin`, `POST /pos/admin/{outlets,stations,items,printers,hubs}[/:id]`, `…/outlets/:id/{categories,tables}`, `…/printers/:id/test` | owner | Admin → Restaurant |
| any write that answers 403 `approval_needed` | — | send it again with `approval: { approverId, pin }` (a manager's PIN); `GET /approvers` lists who can approve |
| `POST /desk/stays/:id/discounts`, `POST /desk/lines/:id/transfer` | desk roles | `{ chargeCode, amountPaise, reason }`; `{ toStayId, reason }` |
| `POST /pos/orders/:id/discount` | POS roles | `{ amountPaise, reason }` (0 removes it) |
| `POST /documents/:id/credit-note` | billing roles | `{ reason }` → `{ documentId, number }` |
| `GET /shifts`, `POST /shifts/open`, `POST /shifts/close` | cashiers | `{ openingPaise }`; `{ counts: { "500": 4, … }, note }` |
| `GET /companies`, `POST /companies[/:id]`, `GET /companies/:id`, `POST /companies/:id/payments` | billing roles | city ledger; `{ amountPaise, tdsPaise, mode, reference }` |
| `GET /reports/leaks?from&to` | owner, manager | the leak report |
| `GET /admin/controls`, `POST /admin/controls` | owner | `{ discountPctDesk, cashTolerancePaise, kotCancelApproval }` |
| `GET /audit`, `POST /audit/run`, `GET /owner/trends?days` | owner, manager | night-audit status; close due days now; the last N days' numbers |
| `GET /admin/summary`, `POST /admin/summary` | owner | `{ auditHour, enabled, phones, emails, lang }` and which channels are set up |
| `GET /admin/tally`, `POST /admin/tally`, `GET /exports/tally?from&to` | owner, manager | ledger names; the Tally Prime XML |
| `GET /reports/options` | owner, manager | filters for reports: staff, action groups, outlets |
| `GET /reports/:key?from&to` (or `?date` for `frontdesk`; none for `outstanding`, `advances`), `&lang=en\|hi` | owner, manager | S8 reports, each a list of tables with a totals row: `collection`, `outstanding`, `advances`, `exceptions`, `gst_register`, `gstr1`, `occupancy`, `frontdesk`, `bookings`, `guests`, `housekeeping` (rooms module), `items` (`&outlet`), `kot`, `captains` (restaurant module), `activity` (`&staff&action&page`, 200 a page). Range at most a year. Read-only (works in view-only mode). Not on the cloud copy of an offline hotel (open them on the hotel's PC). |
| `GET /hub/jobs`, `POST /hub/jobs/:id/done` | the paired Hub (`Authorization: Bearer`) | print jobs for "hub" printers |
| `POST /sync/push` | the activated offline PC | `{ batch, signature }` signed with the PC's device key → `{ ackedTo }`; replays are harmless |
| `GET /owner/today` | owner, manager | the owner's day; for an activated offline hotel on the cloud: the synced copy with `asOf` and `stale` |
| `POST /platform/login`, `GET /platform/me`, `POST /platform/logout` | Cynatech, at admin.<domain> only | password + 6-digit authenticator code |
| `GET /platform/fleet`, `GET /platform/alerts[?all=1]`, `POST /platform/alerts/:id/ack` | Cynatech | every hotel's licence, sync, backup and warnings; licence alerts |
| `GET /platform/me` | Cynatech | the person, their role (`admin`, `support`, `sales`) and the console actions they `can` do |
| `GET /platform/overview`, `GET /platform/clients`, `GET /platform/clients/:id`, `GET /platform/renewals` | any console role | counts for the overview; every client with warnings and `renewal`; one client (identity, keys, people, payments, notes, alerts, requests, support sessions, timeline); renewals due in 15 days or lapsed |
| `POST /platform/clients` | admin, sales | new client `{ slug, name, legalName, address, city, gstin, regime, invoicePrefix, mode, plan, trialDays, validUntil?, owner: { name, mobile, email }, enquiryId? }` → `{ id, inviteUrl, activationKey }` (both shown once) |
| `POST /platform/clients/:id/plan`, `…/trial`, `…/payments`, `…/suspend`, `…/resume` | admin | `{ plan }`; `{ days }`; `{ amountPaise, mode, reference, from, to, note }` (sets paid-until); `{ reason }` |
| `POST /platform/clients/:id/identity` | admin, support | `{ fields, requestId?, reply? }`; before / after go to the console audit log and the hotel's audit log |
| `GET /platform/requests?status=open\|done\|declined\|all`, `POST /platform/requests/:rid` | admin, support | identity change requests; `{ status: done\|declined, reply }` |
| `POST /platform/clients/:id/notes` | any console role | `{ body }` |
| `POST /platform/clients/:id/revoke-key`, `…/move-pc` | admin, support | `{ reason }`; move-pc returns a fresh `activationKey` (shown once) |
| `POST /platform/clients/:id/owner-reset`, `…/unlock`, `…/sign-out` | admin, support | reset link for the owner (a new invite if they never set a password); `{ userId }`; `{ userId? }` ends sessions |
| `POST /platform/clients/:id/support`, `POST /platform/support/:sid/end` | admin, support | "Open as client": `{ reason, minutes (5–60, default 30), readOnly (false: admins only) }` → one-time `url` on the hotel's address |
| `GET /platform/enquiries?status`, `POST /platform/enquiries/:eid` | admin, sales | product-site enquiries; `{ status: new\|called\|demo\|won\|lost, note }` |
| `GET /platform/announcements`, `POST /platform/announcements`, `POST /platform/announcements/:aid/end` | admin, support | `{ en, hi?, tone: info\|warn, properties: [ids] \| null (all), until }` |
| `GET /platform/users`, `POST /platform/users`, `POST /platform/users/:uid/deactivate` | admin | `{ email, name, role }` → one-time password, TOTP secret and `otpauth` link |
| `GET /platform/audit[?propertyId]` | admin | the console audit log (append-only) |
| `GET /platform/prices`, `POST /platform/prices/:plan` | read: any role; change: admin | demo prices `{ basis: flat\|per_room, monthlyPaise, yearlyMonths }` |
| `GET /admin/identity`, `POST /admin/identity/requests` | owner | Admin → Business details: the identity (read-only) and `{ changes, note }` to ask Cynatech; 409 `ask_by_phone` on the offline PC |
| `POST /auth/support` | the support link | `{ token }` → signed in as the owner, labelled as the agent; writes answer 403 `support_read_only` |
| `POST /auth/reset-password` | the owner's reset link | `{ token, password }`; every other session of that person ends |
| `GET /auth/notices` | signed in | Cynatech's announcements for this hotel (cloud: live; offline PC: from the last sync) |
| `GET /documents`, `GET /documents/:id`, `POST /documents/:id/printed` | billing roles | invoice list, one invoice as issued, print log (allowed when view-only) |
| `GET /setup/rooms`, `POST /setup/room-types[/:id[/remove]]`, `POST /setup/rooms[/:id]`, `POST /setup/desk` | owner (a manager too while the setup wizard is open, D-81) | Admin → Rooms & rates |
| `GET /profile`, `POST /profile/password`, `POST /profile/pin`, `POST /profile/lang` | signed in (not a support session) | S10 My profile: `{ current, password }` (other sessions end); `{ pin, current? }` 4–6 digits, not trivial, `current` (PIN or password) when changing one; `{ lang: en\|hi }`. Allowed when view-only |
| `GET /pins`, `POST /pins/:id/reset` | owner, manager | counter PINs of the team; a reset clears the PIN (owner: anyone else; manager: front desk and captains; never the owner's or your own) and the person sets a new one |
| `GET /auth/me` → `profile` | signed in | S10: `{ hasPin, lang, counter }`; the shell asks a counter role without a PIN to set one |
| `POST /auth/pc-reset` | anyone, **offline PC only** | `{ code, password }`: the owner's one-time reset code from the console (D-77); 422 `wrong_code`, 410 `code_used` / `code_expired`, 429 after 5 wrong codes (15 minutes). `GET /auth/site` says `pcReset: true` on the PC |
| `GET /setup/wizard`, `POST /setup/wizard` | owner, manager | S10 first-run setup: `{ needed, closed, steps: [{ step, state }], counts }`; `{ step, state: done\|skipped\|open }` or `{ close: true }` |
| `GET /setup/import/:kind/template?format=xlsx\|csv&lang=en\|hi`, `POST /setup/import/:kind` | owner, manager; `rooms` needs the Rooms module, `menu` the Restaurant | `{ fileName, data: base64, commit }`: preview (rows, `errors: [{ line, column, message }]`, summary) or import, all or nothing (422 `import_errors`) |
| `GET /exports/all` | owner | S10 "Download all my data" (DPDP): a ZIP of CSVs, masked IDs only; once an hour (429 `too_soon`); audited; works on the offline PC |
| `POST /platform/clients/:id/pc-reset-code` | admin, support | S10 (D-77): `{ code, validUntil, owner }`, shown once; two a day per hotel (409 `no_slot`); the PC must have renewed within 60 days |
| `GET /platform/releases`, `POST /platform/releases` | read: any console role; add: admin | S10 (D-38): `{ version, hash, releasedOn, notes }`; a renewal or sync with any other manifest hash raises an `unknown_build` alert |
| `POST /desk/walk-in`, `POST /desk/stays/:id/check-in` with `companions: [...]` | desk roles | S11 (D-60): others in the room, in the same transaction: `{ name, ageGroup: adult\|child, age?, gender?, relation, nationality, idProof (masked; null only for an Indian child), formC (foreigners) }`; the head count grows to fit |
| `POST /desk/stays/:id/companions` | desk roles | `{ companions: [...] }` someone added later (in-house stays); each foreigner gets their own Form C; audited `stay.companions_added`. `GET /desk/stays/:id` lists them under `companions` |
| `POST /pos/orders/:id/service-charge` | POS roles | S11 (D-13): `{ on, reason? }`. Running order: removed (or added back) at once. Billed, not paid: a credit note cancels the bill and a new bill without it is made, in one step. Paid: 409 `already_settled` (refund instead). No PIN; audited |
| `POST /pos/orders/:id/refund` | POS roles + a manager's PIN | S11 (D-66): `{ items: [{ lineId, qty }], mode: cash\|upi\|card, reason }` on a settled bill → `{ documentId, number, amountPaise, full }` (partial credit note from the credit-note series); 422 `too_many` / 409 `not_settled` |
| `GET /pos/bills?date&outletId` | POS roles | today's (restaurant business day) bills, with refunds, to reopen one after the table has gone |
| `GET /pos/documents/:id`, `POST /pos/documents/:id/printed` | POS roles | a restaurant bill or its credit note as issued, and its print log (captains have no Billing area) |
| `POST /documents/:id/email`, `GET /documents/:id/emails` | billing roles | S11 (D-48): `{ to?, lang: en\|hi }` (default: the room guest's email on file, kept when typed) → queued in the notification outbox, sent by SMTP now or when the internet is back; `{ guestEmail, emails: [{ to, status: queued\|sent\|failed\|not_set_up, error }] }` |
| `POST /pos/orders/:id/email`, `GET /pos/orders/:id/emails` | POS roles | the same for a restaurant bill |
| `POST /pos/admin/outlets/:id` | owner | now also `serviceChargeBp` (0–1000; 0 = off, the default) |

Status codes: 401 signed out · 402 view-only (trial ended or account paused) · 403 plan/role/CSRF · 404 unknown address · 409 number already used · 410 invite expired · 422 invalid input · 429 locked.

## 4b. Offline edition commands (S4)

| Command | What |
|---|---|
| `pahuna-local status` | licence, last backup, second copy, last sync and how many changes wait |
| `pahuna-local sync` | send the hotel's changes to the cloud now (it also runs every 2 minutes when online) |
| `pahuna-local backup-copy E:\PahunaBackups` / `off` | also copy every nightly backup (and the ID key) to a second disk or USB drive |
| `pahuna-local update E:\` | install an update from a USB drive; refuses anything not signed by Cynatech or not newer |
| `pahuna-local activate PHN-…` (S10) | if the owner never opened the cloud invite, it asks for the owner's password for this PC (typed twice, not shown). That password is the PC's own; the cloud account is not changed (D-78) |

**Owner forgot the PC password (S10, D-77):** Pahuna Admin → Clients → the hotel → Licence and PC → **PC reset code**. Read the 10 characters to the owner on the phone; on the PC they tap "Owner: forgot your password?" at sign-in, type it and choose a new password, with no internet. One use, the day it was made and the next; two codes a day per hotel. The code is never stored or logged.

**Releases (S10, D-38):** `pnpm --filter @pahuna/offline package` prints "Build fingerprint for Pahuna Admin → Releases". Add it (with the version) in Pahuna Admin → Releases before sending the build to hotels; until then every PC on it raises an "Unknown build" alert. Unpackaged development runs report version `dev` and raise nothing.

**Licence reuse (S10, D-36):** every renewal and sync records the PC's public network (/24 or /48), at most one sync row per half hour per network, in `licence_seen` (cloud). Two networks in turns at least twice each on one day (A B A B), or a growing counter (audit sequence, sync position) seen lower from another network, raise a `reuse_attempt` alert with `detail.rule` = `networks` or `sessions`. Purge rows older than 90 days monthly until a job does it: `DELETE FROM licence_seen WHERE at < now() - interval '90 days'` (owner connection).

Cynatech's console: http://admin.localhost:5173 in development (`ops@cynatech.in`, the demo password, and the code from `node apps/api/scripts/console-code.mjs`). In production, make accounts with `DATABASE_OWNER_URL=… pnpm --filter @pahuna/db platform add <email> <name>`.

## 4d. Night audit and the day-end summary (S7)

- The audit runs in the API process, checked every hour (first check 5 minutes after start); nothing to schedule. Each property closes its day after its audit hour.
- WhatsApp: `WHATSAPP_TOKEN` (a permanent system-user token), `WHATSAPP_PHONE_ID` (the sender number's id), and `WHATSAPP_TEMPLATE` (an approved template with one body parameter, D-68). `CYNATECH_WHATSAPP`: Cynatech's own number, where an owner's "forgot password" request is sent (it always reaches the console's Requests too).
  - `WHATSAPP_TEMPLATE_LANG`: the template's language code as created in Meta (`en` by default; often `en_US`).
  - Check the settings on the server: `node apps/api/scripts/whatsapp-test.mjs` sends one test message to `CYNATECH_WHATSAPP` (or to a number given after it). It never prints the token.
- Email: `SMTP_URL=smtps://user:password@smtp.example.com:465` and `SMTP_FROM="Pahuna <noreply@cynatech.in>"`. Plain `smtp://` is only for a relay on the same network.
- On the offline PC these come from the same settings. Without internet, messages stay queued.
- Invoices by email (S11, D-48) use the same SMTP settings and the same outbox: "Email invoice" queues the HTML invoice and tries at once; anything still queued is tried again by the hourly job and with each new send. The invoice screen shows queued / sent / failed.

## 4c. Restaurant printers (S5)

- **Offline PC:** add each thermal printer in Admin → Restaurant → Kitchen & printers as "On the network" with its IP address (port 9100). Give it a fixed IP in the router. "Test print" proves the address, the paper width and the cutter.
- **Cloud hotel:** add the printers as "through the Hub", pair a Hub (the token is shown once), and on a PC in the hotel run `node apps/hub/src/hub.mjs --site https://<hotel>.cynatech.in --token <token>` (D-64: packaged as a service later).
- **No thermal printer:** "This PC's printer" uses the browser's print window (80 mm or A4). Stations without a printer show their KOTs only on the kitchen screen.

## 5. Database rules worth knowing

- Migrations live in `packages/db/migrations/NNNN_name.sql` and are applied in order, once each. **Never edit an applied migration.** The migrator refuses (it checks a hash), so add a new file instead.
- Two roles:
  - The owner role runs migrations.
  - The API uses `pahuna_app`. It has no `DELETE` anywhere, can't change property identity, and can't bypass row-level security.
- Every query for hotel data goes through `withTenant(db, propertyId, …)`. Without it, the app role sees no rows at all.
- The audit log is append-only and hash-chained. Check it with `select verify_audit_chain('<property id>')`: `NULL` means intact, otherwise it returns the id of the first tampered row.
- Money rules held by the database (migration 0006):
  - `stay_no_double_booking`: one stay per room per night;
  - `folio_line_one_room_night`: one charge per stay per night;
  - folio lines, invoices and invoice lines are append-only;
  - `doc_series`: gap-free invoice numbers per financial year (`nextDocSeq`).
- **Selling a room type:** lock the type first (`lockTypes`), then count (`freeNights`), then write, all in one transaction (`apps/api/src/bookings/inventory.ts`). Skipping the lock lets two desks sell the last room.
- Read `date` columns as `::text` and `bigint` money as text, then convert (`apps/api/src/desk/data.ts`). A JS `Date` at local midnight is the classic off-by-one-day bug.
- Timestamps from raw `db.execute` come back as **text**. Compare times in SQL (`locked_until > now()`), or convert with `toDate()`. A test caught this bug once already.

## 6. Deploy (cloud server)

The cloud runs in an Ubuntu VM on Cynatech's own HP ProLiant / Proxmox VE server (D-09). **The full step-by-step is [docs/deploy.md](deploy.md)**: the VM, Proxmox backups, UPS and power, reaching the server (static IP or Cloudflare Tunnel), DNS and certificates, secrets, backups with the off-site copy, restore drills, the single-server risk, the pre-launch checklist and the demo hotel. In short:

```bash
cp .env.example .env                       # passwords, DNS token, backup public key; never commit .env
docker compose --env-file .env -f infra/docker-compose.yml --profile cloud up -d --build   # first start
infra/scripts/deploy.sh                    # every deploy after that: pull, backup, migrate, api1 then api2
```

- **db:** PostgreSQL 16 on its own internal network (no internet, no proxy), data in a named volume.
- **migrate:** one-shot job: migrations and the app role's password. The command lines (`platform.js`, `licences.js`, `enquiries.js`) run inside it.
- **api1, api2:** API + web app (`WEB_ROOT`), read-only, non-root. Caddy balances over both and checks `/api/health`, so deploys don't interrupt hotels (D-34).
- **caddy:** HTTPS for `pahuna`, `admin`, `demo` and `*.cynatech.in` (wildcard certificate through the DNS challenge).
- Secrets are files in `SECRETS_DIR` (`id.key`, `licence.pem`, `uidai/`), mounted read-only. Container logs rotate (5 × 10 MB).

> Written and checked by reading, `bash -n` and a YAML parse; **not yet run** (no Docker on the development PC). Run it on a staging server first.

## 7. Backups

- **Cloud:** `infra/scripts/backup.sh` from cron at 02:30: `pg_dump -Fc` encrypted with `age` to Cynatech's public key (the server can't read its own backups), 30 daily + 12 monthly, optional off-site copy (rclone or any command). `infra/scripts/restore.sh` restores into a scratch database and runs `verify_audit_chain` for every property; drill it monthly. `--into-live` is for disaster recovery (it keeps the old database).
- **Offline edition:** nightly backup on the PC (14 kept), `pahuna-local backup-copy` to a second disk or USB drive, and the cloud copy whenever online.

## Pahuna Admin: the Cynatech console (S9)

- **Where:** `https://admin.cynatech.in` (dev: `http://admin.localhost:5173`, demo account `ops@cynatech.in`, code from `node apps/api/scripts/console-code.mjs`).
- **Roles:** `admin` (everything), `support` (clients and their accounts, no money or plan changes), `sales` (enquiries and new clients). The API checks the role, and the database checks the session and the role again inside `platform_call()` (migration 0017). Every change is written to `console_audit` (append-only) in the same transaction; changes to a hotel also go into that hotel's own audit log as "Cynatech: <name>".
- **First admin on a new server:** `pnpm --filter @pahuna/db platform add <email> <name> admin`, then add everyone else from Console users.
- **Offline hotels:** plan, status, trial / paid-until dates, identity and a revoked or moved key reach the PC only inside its signed licence. The sync reply says when Cynatech last changed the licence (`licenceChangedAt`); a PC holding an older licence renews at once. Announcements come with the sync reply too.
- **Shown once, never logged:** activation keys, invite / reset / support links, new console passwords and authenticator secrets. Only SHA-256 hashes of keys and tokens are stored (the TOTP secret is stored as before, since the server computes codes).

## Licence controls (Cynatech, cloud server)

The console does all of this (Clients → a client → Licence and PC). The command line still works, with `DATABASE_OWNER_URL` set, and uses the same database functions:

| Command | What it does |
|---|---|
| `pnpm --filter @pahuna/db licences alerts` | Open alerts: key reuse, revoked key used, failed renewal, tampering reported by a PC, wrong clock, key guessing. Add `--all` to include handled ones. |
| `pnpm --filter @pahuna/db licences ack <id> <your name>` | Mark an alert as handled. |
| `pnpm --filter @pahuna/db licences revoke <slug> <your name>` | Stop a key (leaked or sold on). The PC becomes view-only at its next renewal; its data stays readable. |
| `pnpm --filter @pahuna/db licences new-key <slug> <your name>` | Move a hotel to a new PC: the old key is revoked and a new key is printed **once**. Send it to the owner only. |

On the hotel PC, `pahuna-local renew` renews by hand. Renewal also runs by itself whenever the PC is online.

## Product site and enquiries (pahuna.cynatech.in)

- **What it is:** static files in `apps/site`, plus the demo (`design/prototypes/v2`, opened as `/demo/?tour`) and the brand files, on **their own server**, apart from the software (`infra/site`), served by Caddy installed directly on Ubuntu (no Docker). Publish a change: `node infra/site/pack.mjs`, upload `dist/pahuna-website.tar.gz`, run `sudo ./install.sh` from the unpacked folder (`infra/site/README.md`). DNS: an `A` record for `pahuna.cynatech.in` pointing at the website server.
- **If the website is down:** hotels are not affected (they run on the Pahuna server). On the website server: `systemctl status caddy`, `journalctl -u caddy -n 50`; go back a version by pointing `/var/www/pahuna-website/current` at an older folder in `releases/`.
- **If the Pahuna server is down:** the website and demo still open; the enquiry form says it couldn't send and offers WhatsApp with the details typed in.
- **Preview locally:** `node apps/site/serve.mjs` → http://localhost:8090. Start an API on :3000 (`pnpm dev:api`) to try the form.
- **Not yet run:** neither Caddyfile has been checked with Caddy or Docker yet (neither is on the dev PC). On the Pahuna server run `docker compose ... config` and `caddy validate` (`infra/Caddyfile`); the website's `install.sh` runs `caddy validate` itself before reloading.
- **New enquiries** (with `DATABASE_OWNER_URL` set):

| Command | What it does |
|---|---|
| `pnpm --filter @pahuna/db enquiries list [--all]` | New enquiries (or all): property, town, rooms, what they want, name, mobile. |
| `pnpm --filter @pahuna/db enquiries mark <id> called\|won\|lost <your name> [note]` | Record the call. |
| `pnpm --filter @pahuna/db enquiries purge` | DPDP: delete enquiries older than 12 months that didn't become clients. Run monthly (cron) until the nightly job does it. |
