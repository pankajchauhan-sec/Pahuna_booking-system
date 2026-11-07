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

## 4. API at a glance (S0, S1)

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
| `POST /desk/walk-in` | desk roles | guest, **masked** ID, consent, stay, advance; 409 `room_taken` if someone was quicker |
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
| `POST /desk/stays/:id/check-in` | desk roles | a booked guest arrives: room, masked ID, consent, more advance |
| `GET /documents`, `GET /documents/:id`, `POST /documents/:id/printed` | billing roles | invoice list, one invoice as issued, print log (allowed when view-only) |
| `GET /setup/rooms`, `POST /setup/room-types[/:id[/remove]]`, `POST /setup/rooms[/:id]`, `POST /setup/desk` | owner | Admin → Rooms & rates |

Status codes: 401 signed out · 402 view-only (trial ended or account paused) · 403 plan/role/CSRF · 404 unknown address · 409 number already used · 410 invite expired · 422 invalid input · 429 locked.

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

## 6. Deploy (cloud, India VPS)

```bash
cp .env.example .env        # fill in passwords and the Cloudflare DNS token; never commit .env
docker compose --env-file .env -f infra/docker-compose.yml --profile cloud up -d --build
```

What this starts:
- **db:** PostgreSQL 16, not exposed outside the server.
- **migrate:** a one-shot job that applies migrations and sets the app role's password.
- **api:** read-only filesystem, non-root user.
- **caddy:** HTTPS for `*.cynatech.in` with one wildcard certificate (DNS challenge), so a new client's address works as soon as Cynatech creates it.

DNS needs a wildcard record `*.cynatech.in → server IP` (decision D-27).

> Docker files are written but have **not yet been run**, because Docker isn't installed on the development PC. The first deploy must be done on the staging VPS and checked with `curl https://pineridge.cynatech.in/health`.

## 7. Backups (to finish in S0 week 3)

- Nightly `pg_dump -Fc` to object storage (Backblaze B2 / Cloudflare R2), 30 daily + 12 monthly copies. The weekly restore test goes into a scratch database, then `verify_audit_chain` is run for every property.
- Offline edition: nightly dump to a second disk/USB drive (14 kept) + cloud copy whenever online.

## Licence controls (Cynatech, cloud server)

Until the Pahuna Admin dashboard has them, run these on the cloud server with `DATABASE_OWNER_URL` set:

| Command | What it does |
|---|---|
| `pnpm --filter @pahuna/db licences alerts` | Open alerts: key reuse, revoked key used, failed renewal, tampering reported by a PC, wrong clock, key guessing. Add `--all` to include handled ones. |
| `pnpm --filter @pahuna/db licences ack <id> <your name>` | Mark an alert as handled. |
| `pnpm --filter @pahuna/db licences revoke <slug> <your name>` | Stop a key (leaked or sold on). The PC becomes view-only at its next renewal; its data stays readable. |
| `pnpm --filter @pahuna/db licences new-key <slug> <your name>` | Move a hotel to a new PC: the old key is revoked and a new key is printed **once**. Send it to the owner only. |

On the hotel PC, `pahuna-local renew` renews by hand. Renewal also runs by itself whenever the PC is online.

## Product site and enquiries (pahuna.cynatech.in)

- **What it is:** static files in `apps/site`. The Caddy image carries them, plus the demo (`design/prototypes/v2`, opened as `/demo/?tour`) and the brand files. Rebuild the `caddy` service to publish a change. DNS: an `A` record for `pahuna.cynatech.in`, or the wildcard covers it.
- **Preview locally:** `node apps/site/serve.mjs` → http://localhost:8090. Start an API on :3000 (`pnpm dev:api`) to try the form.
- **Not yet run:** the Caddyfile hasn't been checked with Caddy or Docker yet (neither is on the dev PC). Run `docker compose -f infra/docker-compose.yml --profile cloud config`, then `caddy validate`, on the server.
- **New enquiries** (with `DATABASE_OWNER_URL` set):

| Command | What it does |
|---|---|
| `pnpm --filter @pahuna/db enquiries list [--all]` | New enquiries (or all): property, town, rooms, what they want, name, mobile. |
| `pnpm --filter @pahuna/db enquiries mark <id> called\|won\|lost <your name> [note]` | Record the call. |
| `pnpm --filter @pahuna/db enquiries purge` | DPDP: delete enquiries older than 12 months that didn't become clients. Run monthly (cron) until the nightly job does it. |
