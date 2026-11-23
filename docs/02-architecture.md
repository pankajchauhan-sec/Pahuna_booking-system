# Architecture: Pahuna

**Status:** Draft v0.1 for approval · **Date:** 2026-10-30

Guiding principle: **boring, few moving parts, money logic in pure tested functions, the database enforces what must never happen.**

---

## 1. System overview

```mermaid
flowchart LR
  subgraph Hotel["Hotel premises (LAN)"]
    Desk["Desk PC<br/>browser"]
    Cap["Captain PWA<br/>Android"]
    KDS["KDS PWA<br/>tablet / TV"]
    HK["Housekeeping PWA"]
    Hub["Pahuna Hub<br/>(Node service on desk PC)"]
    P1["KOT printers<br/>ESC/POS"]
    P2["Bill printer"]
    Scan["USB 2D QR scanner"]
    Scan --> Desk
    Hub --> P1
    Hub --> P2
  end

  subgraph Cloud["VPS (India region) - Docker Compose"]
    Caddy["Caddy<br/>TLS, static, reverse proxy"]
    API["API<br/>NestJS + Socket.IO"]
    Worker["Worker<br/>pg-boss jobs"]
    PG[("PostgreSQL 16")]
    OBJ[("Object storage<br/>encrypted ID images")]
    Caddy --> API
    API --> PG
    Worker --> PG
    API --> OBJ
  end

  Desk -- HTTPS/WSS --> Caddy
  Cap -- HTTPS/WSS --> Caddy
  KDS -- HTTPS/WSS --> Caddy
  HK -- HTTPS/WSS --> Caddy
  Hub -- "outbound WSS only" --> Caddy
  Owner["Owner phone"] -- HTTPS --> Caddy
  Worker --> WA["WhatsApp Cloud API"]
  Worker --> Mail["Email (SMTP)"]
  Worker --> Backup[("Offsite backup<br/>B2 / R2")]
```

This is **cloud mode**. Remote properties run in **local mode**, where the same API, worker and Postgres run on a box at the property and sync to the cloud when online (§6.1). In phase 2, cloud-mode hotels also get a restaurant LAN fallback through the Hub (§6.2).

---

## 2. Stack and why

| Layer | Choice | Why | Rejected |
|---|---|---|---|
| Language | **TypeScript** everywhere, strict mode | Your preference. One language for the API, web, Hub and shared tax/folio code. | – |
| Monorepo | **pnpm workspaces** (no Turborepo/Nx) | Shared `@pahuna/domain` package used by the API, web and Hub. Plain pnpm keeps tooling small. | Nx/Turbo: extra concepts to maintain |
| API | **NestJS 11** on Fastify adapter | Well documented. Modules map onto our bounded contexts. Guards make RBAC declarative. Built-in WebSocket gateway and testing module. Easy for a future hire to pick up. | Plain Fastify: you'd end up inventing structure. Next.js API routes: poor fit for WebSockets and long-running jobs. |
| DB | **PostgreSQL 16** | Exclusion constraints (no double booking), row-level security (tenant isolation), `SELECT … FOR UPDATE`, JSONB for snapshots. | – |
| DB access | **Drizzle ORM** + SQL migrations | Close to SQL, typed, and doesn't hide transactions. Raw SQL is easy for RLS policies, `EXCLUDE` constraints and triggers. | Prisma: awkward with RLS session variables and exclusion constraints, and its query engine is one more component |
| Jobs | **pg-boss** (Postgres-backed queue) | No Redis to run. Covers night audit, WhatsApp sends, retention purge, exports and hold expiry. | BullMQ: needs Redis |
| Realtime | **Socket.IO** | Auto-reconnect and rooms per property/station. Survives flaky mobile networks better than raw WS. Redis adapter later if we go multi-node. | Raw `ws`: we'd rebuild reconnection and rooms |
| Web | **React 19 + Vite**, TanStack Query, React Router, **Tailwind + shadcn/ui** (components copied into the repo) | SPA, no SEO need. Vite PWA plugin for installable captain/KDS/HK apps. shadcn components are our code, so there are no upgrade surprises. | Next.js: SSR adds complexity with no benefit here |
| i18n | **i18next**, `hi` + `en` JSON catalogues, ICU plurals | Standard. A CI check fails the build if a key is missing in either language. | – |
| Validation | **Zod** schemas in `@pahuna/domain`, shared API ↔ web | One definition of every command | – |
| Money | **Integer paise** (`bigint` in DB, `number` safe-integer in TS); rates in **basis points** | No floating-point errors | decimal.js: not needed if we never use floats |
| Auth | Server-side sessions in Postgres, `httpOnly` `Secure` `SameSite=Lax` cookie, **argon2id** passwords, **staff PIN switch** on trusted devices | Revocable instantly (sacked employee = logged out everywhere). PIN switch suits shared desk PCs. | JWT: hard to revoke |
| Files | S3-compatible object storage (**MinIO** in Compose, or Cloudflare R2 / Backblaze B2) | ID images don't belong in DB backups | Postgres `bytea`: bloats backups |
| PDF | Server-rendered HTML → PDF with **Playwright/Chromium** in the worker | Same HTML template as the screen preview. Hindi fonts render correctly. | pdfkit: manual layout, poor Devanagari |
| Mobile apps | **PWA** (Android + iOS) for cloud mode; **Capacitor** wrapper of the same web build for Play Store / App Store, needed for local mode, Bluetooth printers and native camera | One codebase. Store apps are thin shells, and the app updates are the web build. | React Native/Flutter: a second UI codebase to maintain |
| Design system | Tokens in Tailwind config + documented component library (Storybook-lite page in `/dev/ui`), Inter + Noto Sans Devanagari | UX is the top priority, so every screen uses the same parts | – |
| Hub | Node 22, packaged as a single executable, installed as a **Windows service** (also runs on Linux/Raspberry Pi) | Same language. Outbound-only connection, so no port forwarding at the hotel. | Electron: heavy |
| Proxy/TLS | **Caddy** | Automatic HTTPS, one tiny config file | Nginx + certbot: more moving parts |
| Tests | **Vitest** (unit), **Testcontainers** Postgres (integration), **Playwright** (E2E) | Real Postgres in tests, because constraints are part of the logic | – |
| Errors/uptime | **GlitchTip** or Sentry free tier, **Uptime Kuma** / healthchecks.io | Cheap, and alerts reach your phone | – |

### Repo layout
```
apps/
  api/            NestJS: modules per context (auth, property, rooms, bookings, guests, folio, tax, invoicing, pos, kds, housekeeping, audit, shifts, night-audit, reports, exports, notify, platform-admin)
  worker/         pg-boss consumers (shares api modules)
  web/            React SPA: /desk, /captain, /kds, /hk, /owner, /admin (one build, role shells, per-shell PWA manifest)
  hub/            print bridge + (phase 2) LAN relay
  widget/         (phase 2) booking widget, vanilla TS bundle
packages/
  domain/         PURE functions + Zod: tax engine, folio maths, night-audit maths, invoice numbering, GSTIN/MRZ validators, Aadhaar QR decoder. No I/O. ≈100% test coverage.
  db/             Drizzle schema, migrations, RLS policies, seed
  ui/             shared components, i18n catalogues
  escpos/         ESC/POS + raster renderer (Devanagari)
infra/            docker-compose.yml, Caddyfile, backup scripts, restore-test script
docs/             PRD, architecture, runbook, ADRs
```

---

## 3. Bounded contexts

| Context | Owns | Talks to |
|---|---|---|
| Identity & access | tenants, users, memberships, roles, devices, sessions, PINs | everything (guards) |
| Property setup | property, room types, rooms, rate plans, outlets, stations, printers, tax settings | – |
| Reservations | bookings, stays, holds, groups, inventory, tape chart | Folio, Housekeeping |
| Guests & ID | guest profiles, ID documents (encrypted), consent, access log, registers | Reservations |
| Folio & billing | folios, folio lines, payments, transfers, city ledger, invoices, credit notes, receipt vouchers | Tax, Audit |
| Tax | tax categories, rules (effective-dated), place-of-supply → **pure engine in `domain`** | – |
| POS | outlets, tables, menu, orders, KOTs, bills | Folio (post to room), Tax, Printing |
| Housekeeping | room status, tasks, maintenance | Reservations |
| Controls | approvals, audit events, shifts, cash movements, leak reports | all money contexts |
| Night audit | business days, auto-posting, KPI snapshots, summaries | Folio, Reservations, Notify |
| Exports | Tally XML, GST registers, guest/police registers, Form C pack | read-only |

Cross-context side effects go through a **transactional outbox** (`outbox_event` table, written in the same DB transaction). The worker relays outbox rows to Socket.IO rooms, the Hub, and WhatsApp/email. So: **no event without a committed change, and no lost event after a commit.**

---

## 4. Multi-tenancy

- **Shared database, shared schema.** Every tenant-owned row has `tenant_id` (and `property_id` where relevant).
- **Two locks on the door:**
  1. The app layer: every request resolves `tenant_id` from the session, never from the URL/body. Repositories require it.
  2. **Postgres row-level security** on every tenant table: `USING (tenant_id = current_setting('app.tenant_id')::uuid)`. The API connects as a non-owner role that **cannot bypass RLS**. Each request runs in a transaction with `SET LOCAL app.tenant_id = …`.
- An integration test suite tries to read/write across tenants through every repository and must get zero rows.
- Platform admin (Cynatech) uses a separate role. "View as hotel" is time-boxed, needs a reason, and is written to the tenant's audit log (the owner can see that support looked).
- `tenant → property` hierarchy from day one, so chains are just UI later.

---

## 4a. Subscriptions and locked property identity (added 2026-10-30)

- **Plans:** `rooms` (front desk, bookings, housekeeping), `rest` (restaurant POS, kitchen display) and `both`. Billing, reports and the admin panel come with every plan. A plan is stored on the property as `plan`, `status` (`trial | active | suspended`) and `valid_until`, plus a list of enabled **modules** so add-ons can be sold later without schema changes.
- **Enforced on the server, not just hidden in the UI.** Every API route declares its module (`@RequiresModule('rest')`). A request for a module outside the plan returns `403 module_not_in_plan`. Socket rooms and background jobs check the same thing. In the UI, those modules are greyed out with a lock and show an "ask Cynatech to add it" page.
- **Downgrading never deletes data.** Turning a module off hides it, and turning it back on restores everything. Room service and post-to-room only exist when both modules are on.
- **Free trial: 7 days, everything included** (decided 2026-10-30).
  - When it ends, the account becomes **view-only**. The client can log in, view and print everything, and export their data, but cannot create or change anything. The same applies to a paused (suspended) account. Keeping access matters for GST record-keeping.
  - **Nothing is ever deleted.**
  - When the client pays, the plan activates automatically: a payment-gateway webhook on Cynatech's own merchant account, or Cynatech clicks "Activate". The same data becomes editable again instantly. There is no restore step, because nothing was removed.
  - View-only is enforced by the API: `402 subscription_inactive` on writes. The UI's disabled buttons are only a convenience.
- **Cynatech platform admin is a separate app** ("Pahuna Admin", `/admin` on a separate sub-domain): Overview, Clients, Requests, Plans & pricing, System health. It never shows hotel modules.
  - Staff reach a client's screens only through **"Open as client"**, a time-boxed, audited support session with a visible banner and an Exit button.
- **Prices are data, not code.** The `plan_price` table holds monthly and yearly prices per plan, editable in Pahuna Admin. Demo values are in use until D-10 is decided.
- **Local mode:** the signed licence file carries the plan and modules, and the local server enforces them the same way.
- **Identity is owned by Cynatech.** These fields are editable only through the platform console (`platform_admin` role):
  - property name and legal name
  - address and phone
  - GSTIN and GST regime
  - invoice prefix
  - logo

  Client roles, including the owner, can read them but never write them. The API rejects the write, and an "identity change request" goes to Cynatech instead.
- **Owner-editable operational settings** include checkout time, rooms and rates, menu, staff and printers.
- **Audit:** every identity or plan change is audit-logged in the client's own audit trail ("changed by Cynatech support"). Changing the invoice prefix mid-year starts a new numbering series. Old invoices keep their number and their snapshot of the old name and logo.
- **Logo:** stored in object storage (PNG/JPG/SVG, ≤ 500 KB, re-encoded to PNG server-side) and printed on A4 invoices and thermal bills (greyscale). Without a logo, the property's initials are shown, skipping words like "Hotel" and "The".

```mermaid
erDiagram
  TENANT ||--o{ PROPERTY : owns
  PROPERTY ||--|| SUBSCRIPTION : has
  SUBSCRIPTION ||--o{ SUBSCRIPTION_MODULE : enables
  PROPERTY ||--o{ IDENTITY_CHANGE_REQUEST : raises
  SUBSCRIPTION {
    uuid property_id FK
    text plan
    text status
    date valid_until
    date trial_ends
  }
  SUBSCRIPTION_MODULE {
    uuid property_id FK
    text module
    date enabled_from
  }
  IDENTITY_CHANGE_REQUEST {
    uuid id PK
    uuid property_id FK
    text message
    text status
    uuid handled_by
  }
```

## 4b. Sign-in, staff access and staff notifications (added 2026-10-31)

**One address per client (cloud).** Each property gets `<slug>.cynatech.in`, set by Cynatech in Pahuna Admin.
- Caddy serves `*.cynatech.in` with a wildcard certificate (DNS-01 challenge). The API resolves `Host` → `property_id` before anything else. Unknown slugs get a plain "no property here" page.
- Sign-in is scoped to that property. An account from another property does not exist there, so there is **no property picker and no list of businesses**.
- Errors are generic ("mobile/email or password is not right"), so the page never reveals whether an account exists.
- Reserved slugs: `admin, www, api, app, console, mail, help, status, cdn`. Slugs are unique and 3–30 characters of `[a-z0-9-]`.
- `admin.cynatech.in` serves Pahuna Admin only: `@cynatech.in` accounts with mandatory TOTP.

**Offline edition (Windows).**
- The installer is generic. On first run it asks for an **activation key** (`PHN-XXXX-XXXX-XXXX-XXXX`, 32-character alphabet without 0/O/1/I, last character a checksum so typos are caught before any network call).
- Activation needs internet once. The server checks the key, binds it to the machine fingerprint, returns the property's signed licence and setup, and enables background backup.
- One key works on one computer. Pahuna Admin can issue a new key, which revokes the old one; the old PC then stops at the activation screen.
- After activation, the owner/manager signs in with their **registered email + password**. Other staff switch user with their PIN at that counter.

**Staff accounts are the client owner's job** (Admin → Staff & access). Cynatech never creates staff.
- **Add employee:** name, Indian mobile (10 digits, 6–9 first, unique within the property), role. A WhatsApp invite sets their password; until then they are `invited` and can't sign in.
- **Remove access:** the account becomes `removed`. Every session is revoked at once, the mobile number can no longer sign in, and assigned rooms are reassigned (or unassigned) in the same transaction. History stays in reports and `audit_event`. **Restore access** is available.
- **Roles** (server-enforced like plan modules; the UI hides what the role can't open):

| Role | Opens |
|---|---|
| Owner | Everything, including Admin. Identity fields stay Cynatech-only. |
| Manager | Front desk, Bookings, Housekeeping, Restaurant, Kitchen, Billing |
| Front desk | Front desk, Bookings, Housekeeping, Billing |
| Captain / waiter | Restaurant, Kitchen |
| Kitchen | Kitchen |
| Housekeeping supervisor | Housekeeping only |
| Housekeeping | Pahuna Staff phone app only (their rooms + notifications) |

- **Switch user (PIN)** on shared counters: the signed-in device stays trusted, and a 4-digit PIN (argon2id-hashed, 5 tries then a 5-minute lock) changes the acting user. Everything after is attributed to them.

**Housekeeping notifications.**
- Housekeepers use the **Pahuna Staff** app (Capacitor build of the same PWA) with FCM/APNs push.
- Assigning a room sends a push at once via the outbox → `notify` worker.
- Assigning a room "after checkout" creates a **scheduled notification**. It fires on the `stay.checked_out` event, or a pg-boss job at the property's checkout time if the desk is late, whichever is first. Only one fires (idempotency key = assignment id).
- Reassigning or unassigning cancels pending notifications.
- In local mode, pushes leave when the server is online. On the LAN the app also polls the local server, so housekeepers still see their list without internet.

## 5. Key invariants enforced by the database

| Invariant | Mechanism |
|---|---|
| No room double-booked | `stay` table: `EXCLUDE USING gist (property_id WITH =, room_id WITH =, nights WITH &&) WHERE (status IN ('hold','confirmed','in_house'))` (with `btree_gist`) |
| Unassigned bookings can't oversell a room type | `inventory_day(property_id, room_type_id, date, capacity, sold)` row-locked + `CHECK (sold <= capacity)` |
| Holds expire | `expires_at`, swept every minute by pg-boss, **and** released in-line if a conflicting insert finds an expired hold |
| Invoice numbers gap-free per series per FY | `invoice_series.next_number` incremented with `UPDATE … RETURNING` in the same transaction as the invoice insert |
| Issued invoices never change | trigger rejects UPDATE on `invoice`/`invoice_line` after `status='issued'`; corrections only via credit/debit notes |
| Folio lines are append-only | no UPDATE/DELETE grants. A void is a negative reversing line linked to the original + approval id. |
| Audit log tamper-evident | INSERT-only grant; each row stores `prev_hash` and `hash = sha256(prev_hash ‖ payload)` per property; nightly chain verification job |
| Night audit posts each stay-night once | `UNIQUE (stay_id, business_date, charge_code)` on auto-posted lines |
| Idempotent writes | `idempotency_key` table `(tenant_id, key) UNIQUE` storing the response, so a client retry returns the original result |

---

## 6. Resilience and offline

### 6.1 Two deployment modes, one codebase

```mermaid
flowchart LR
  subgraph CM["Cloud mode (most hotels)"]
    D1["Desk / phones"] -- HTTPS --> C1["Cloud API + Postgres<br/>(source of truth)"]
    H1["Hub: print + phase-2 LAN restaurant"] -- outbound WSS --> C1
  end
  subgraph LM["Local mode (remote properties)"]
    D2["Desk PC (localhost)<br/>Store apps on phones (LAN)"] --> B["Local box: same API + worker + Postgres<br/>(source of truth)"]
    B --> PR["Printers"]
    B -. "push when online:<br/>data replica, backup, WhatsApp queue" .-> C2["Cloud"]
    C2 -. "pull: updates, tax rules, licence" .-> B
    O["Owner phone"] -- "read-only, 'as of 14:05'" --> C2
  end
```

- **Source of truth per property:** the column `property.primary_location` is `cloud` or `local:<box_id>`. The cloud API **rejects writes** for local-primary properties, apart from the sync endpoint, so two-way conflicts can't happen.
- **Local server ("box"):** the hotel's own **Windows 10/11 64-bit PC or laptop, Intel i3 (8th gen+) or better, 8 GB RAM, SSD**, decided 2026-10-30. The same API and worker code runs with `PAHUNA_MODE=local` and a single tenant.
  - **Windows installer** (not Docker; Docker Desktop on front-desk PCs is too fragile). It bundles the Node runtime and a private PostgreSQL 16, both registered as Windows services that start on boot. One signed `.exe`, about 150 MB.
  - Linux (same services via systemd) is supported for anyone who prefers it.
  - The local server replaces the Hub for that property, since it prints directly.
  - **Desk-PC realities handled by the installer and services:**
    - Sleep is disabled while plugged in, and Windows Update "active hours" are set so it doesn't restart mid-shift.
    - Night audit **catches up automatically** if the PC was off at the scheduled time.
    - An antivirus exclusion is added for the data folder.
    - A low-disk warning appears on the desk screen.
    - A laptop's battery acts as a built-in UPS. For a desktop, we recommend a ₹3k UPS.
- **Background sync, whenever online:** the server checks connectivity every minute and, when online, syncs silently in the background with no staff action. Properties are expected to be online at least every 1–2 days. The owner and Cynatech get an alert if a property hasn't synced for 3 days.
- **Sync (box → cloud):** every committed change already writes to `outbox_event` (§3). The sync agent ships outbox rows in sequence order over HTTPS in batches. The cloud applies them idempotently, keyed by `(box_id, seq)`, into that property's rows and acknowledges the last applied seq. It can resume after any interruption, and it works over a slow hotspot because it's compressed and batched. ID images are **not** synced by default (privacy, bandwidth).
- **Cloud → box:** signed bundles for app updates, tax-rule rows, licence renewal and menu/rate edits made centrally (phase 2). These are applied by the box itself as ordinary local commands.
- **Licence:** an Ed25519-signed file valid 60 days, renewed on each sync. After expiry there are 30 days of warnings before *new* bookings are restricted. Billing, checkout and exports never lock.
- **LAN access in local mode:**
  - The desk PC opens `http://localhost`, which is a secure context.
  - Phones and tablets use the **Capacitor store apps**, which call `http://<box>.local` / the box's IP directly. There is no mixed-content issue, and camera access comes from the native plugin.
  - Browsers on other devices are supported only if the box has fetched a DNS-01 certificate while online.
- **Updates offline:** a USB update pack (signed tarball of images + migrations), applied with one command or the admin screen.
- **Backups (local):** nightly `pg_dump` to a second disk/USB drive (keeping 14), plus the cloud replica whenever online. The restore procedure is in the runbook and is tested on a spare box.
- **Moving a property between modes** is a scripted, audited migration: export → import → flip `primary_location`.

### 6.2 Resilience levels for cloud-mode properties

| Level | When | What works without internet |
|---|---|---|
| **L0: resilient online** | MVP | Client UUIDv7 ids + idempotency keys on every command; automatic retry; outbox queue in IndexedDB for *non-inventory* actions (housekeeping "clean", KOT "ready") that replays on reconnect; persistent "Offline" banner; the rack shows last-known state, greyed. Hub buffers print jobs. **Plus a recommended 4G failover router.** |
| **L1: restaurant LAN mode** | Phase 2, before May 2027 | In-hotel devices load the app from `https://<property>.hub.pahuna.in`. DNS points to the Hub's LAN IP, and the cert is a Let's Encrypt DNS-01 wildcard issued by the cloud (the approach Plex uses). This avoids browser mixed-content and private-network blocks. When the cloud is unreachable, the Hub accepts orders, routes KOTs to KDS/printers, and settles bills from a **Hub-owned invoice series** (e.g. `MR/H1/26-27/0042`), so GST numbering stays legal with no gaps and no collisions. Orders are append-only, so syncing back is a merge with no conflicts. Post-to-room while offline is queued and applied on reconnect. |
| **L2: desk read-only** | Phase 2 | Cached rack, arrivals/departures, in-house list, guest register for the day; printable paper GRC for check-ins during outage, entered on reconnect. |
| L3: full offline | Any time | Switch the property to **local mode** (§6.1). The whole system runs on-site. |

**Design-now decisions (S0) that keep both modes cheap:**
- Commands, not CRUD.
- Client-generated IDs.
- Every change goes through the outbox, which drives real-time updates, sync and the Hub.
- Per-device/per-Hub/per-box invoice series in the schema from day one.
- KOT and order items modelled as an append-only event stream.
- No cloud-only dependency in the core request path. WhatsApp, email, object storage and the payment gateway are all behind interfaces with local fallbacks: queued messages and filesystem storage.
- CI runs the E2E suite in **both** `cloud` and `local` modes.

---

## 7. Real-time

- **Built in S2 (2026-11-08) with Server-Sent Events instead of Socket.IO** (D-56):
  - every outbox insert fires `pg_notify('pahuna_live', {property, topic})` when its transaction commits (migration 0010);
  - the API listens on one connection and streams `GET /events` to the screens of that property only;
  - screens re-read what they show (TanStack Query invalidation, bursts folded into one), so an event never carries data a person isn't allowed to see;
  - on reconnect, the server's `hello` makes the screen catch up; polling every 60 s is the safety net;
  - SSE is plain HTTP, so it works through Caddy, the offline PC's Wi-Fi and proxies, with no extra library.
- Still planned: per-entity versions (`updated_seq`) when screens need to merge changes instead of re-reading, and a two-way channel for the print Hub and KDS (S5), where Socket.IO or WebSockets may still fit.
- Latency budget for KOT ≤ 2 s: command commit ≈ 50 ms → outbox relay via `LISTEN/NOTIFY` (no polling) ≈ 20 ms → socket push ≈ 100–300 ms over 4G → Hub prints.

---

## 8. Tax engine (`packages/domain/tax`)

**Pure function, no I/O, fully table-driven:**

```ts
computeInvoiceTax(input: {
  supplier: { stateCode: '05'; regime: 'regular' | 'composition' | 'unregistered' };
  supplyDate: LocalDate;
  recipient?: { gstin?: string; stateCode?: string; isSez?: boolean };
  lines: Array<{
    chargeCode: string;             // ROOM, ROOM_CP, FNB, FNB_ROOMSVC, LIQUOR, LAUNDRY, EXTRA_BED...
    taxableValuePaise: number;      // after line discount
    unitDayValuePaise?: number;     // per room per night, for slab selection
    date: LocalDate;
  }>;
  rules: TaxRuleSet;                // loaded from DB, effective-dated
  property: { specifiedPremises: boolean; rounding: 'line' | 'invoice' };
}): TaxResult
```

- `tax_rule` rows: `tax_category, min_value_paise, max_value_paise, rate_bp, cess_bp, sac, effective_from, effective_to, legal_ref, itc_note`. Seeded with today's values (rooms: 5% ≤ ₹7,500, 18% above; restaurant: 5% / 18% for specified premises; liquor: outside GST with state VAT as a separate category). **Changing a rate = adding a row with a new `effective_from`.** Old invoices keep their snapshot.
- **Place of supply per charge code** (`property_location` | `performance_location` | `recipient_if_registered`). Intra-state → CGST+SGST split; inter-state → IGST; SEZ → zero-rated with LUT note.
- Slab picked per line on `unitDayValuePaise` for that date. Meal-plan composite packages pick the slab on the **package** value.
- Rounding: tax computed per line to the paisa (half-up), invoice total rounded to the rupee with a **"Round off"** line (maps to Tally's Round Off ledger).
- Regime `unregistered`/`composition` → bill of supply, no tax lines, mandatory wording.
- **Tests:** a table of ≥ 60 named cases (boundary ₹7,500.00 vs ₹7,500.01, discount crossing the slab, mixed-slab stays, CP package, SEZ, specified premises on/off, liquor on a mixed bill, credit note reversal, rate change mid-stay across `effective_from`), plus property-based tests (fast-check): `cgst == sgst`, `sum(lines) == total ± round-off`, never negative. The case table is a readable CSV your CA can review.

---

## 9. Folio and money model

- **Folio** = an account. A booking has ≥ 1 folio (guest, company, extras). A group has a master folio.
- **Folio line** = immutable entry: `charge | payment | adjustment | transfer_in | transfer_out | reversal`, each with `business_date`, `amount_paise`, tax snapshot, source (`night_audit`, `pos_bill:{id}`, `manual`), `approval_id` where required.
- **Balance** = Σ lines, computed rather than stored (cached in a view). Invariant tests: transfers net to zero across folios; reversal + original = 0; split bill parts sum to whole.
- **Split bill**: move lines to a new folio (transfer pair). **Transfer between rooms**: same mechanism across bookings.
- **City ledger**: on checkout to company credit, the folio balance moves to `ar_entry` for that company. Receipts later settle it, including a **TDS deducted** settlement type so corporate payments net of TDS reconcile.
- **Advance** → `payment` line + **receipt voucher** document (with GST if regular regime). Adjusted against the final invoice.
- **Invoice** = a frozen snapshot of selected folio lines + tax result + series number. Documents types: `tax_invoice`, `bill_of_supply`, `credit_note`, `debit_note`, `receipt_voucher`, `refund_voucher`. Restaurant walk-in bills are tax invoices from the outlet's series. Restaurant bills posted to a room become folio lines and appear on the checkout invoice.

### Controls (anti-theft)
- A policy table maps **action → needs approval?** (thresholds configurable): KOT cancel after fire, item void, bill reopen, discount > X%, complimentary, refund, rate override below floor, room move after check-in, folio reversal, back-dated anything.
- An approval needs a **reason (pick list + text)** + the manager's PIN on the same device (phase 2: push to the owner's phone). It creates an `approval` row linked from the money change and an `audit_event`.
- **Shift:** open with a counted float. Every cash payment/refund/payout is tied to the open shift. Close with a denomination-wise count → variance recorded, and the owner is alerted above a threshold.

---

## 10. Guest ID and privacy

- **Aadhaar typed (default):** `domain/aadhaar.verhoeff()` validates the 12 digits in the browser. The client sends **only** `last4` + `checksumValid` to the server, so the full number never leaves the screen's memory and is never logged. The input field is masked after blur.
- **Aadhaar Secure QR (optional fast path):** the scanner types a long decimal string → `domain/aadhaar` decodes it (big-int → bytes → decompress) → parses the fields → **verifies the RSA-SHA256 signature against UIDAI's published certificate (bundled; rotation via config)** → returns `{name, dob/yob, gender, address, last4, photoJp2?, signatureValid}`. **Never stored:** the raw QR payload or the full reference ID. **Stored:** masked `XXXX-XXXX-1234`, verified flag, verifier version, timestamp. The photo is kept only if the property enables it (D-03).
- **Passport:** MRZ parsed + check digits validated (`domain/mrz`). Visa: type, number, issue/expiry, place of issue. **Form C pack**: a screen with each FRRO field in portal order, with copy buttons, plus a printable sheet. Status tracked as "Submitted by <user> at <time>" after the human confirms.
- **Encryption:** envelope encryption. A master key (KEK) comes from an env-mounted secret file, never from the DB. There is a per-tenant data key (DEK) wrapped by the KEK. ID numbers and images use **AES-256-GCM**. Images are encrypted before upload, and each image has its own DEK, so **deleting the key row = crypto-shredding**, even in old backups. An HMAC "blind index" of the ID number allows the duplicate/returning-guest lookup without decrypting.
- **Consent:** versioned consent text (hi/en) per purpose (stay registration – legal obligation; marketing – optional, unticked). Stored: version, timestamp, method (signature on tablet / printed GRC signed / tick by staff with attestation).
- **Every view** of an ID image or full ID number writes `id_access_log` (who, when, why). Only roles with `guest.id.view` can view. The owner sees the log.
- **Retention** job (daily): purges ID images N days after checkout and register data after M years, both per property. Purges are logged.
- **Exports:** guest register / police / tourism formats are **column-mapping templates stored as data** (CSV/XLSX/PDF).
- **Built in S3 (2026-11-08):** as above, with these choices: the UIDAI certificate is a config file (`AADHAAR_QR_CERT_FILE`, D-57); the QR is decoded and checked on the server, which returns a signed 30-minute receipt that check-in needs to mark the ID verified; ID photos are stored encrypted in PostgreSQL in both modes (D-59); the master key is `ID_KEY_FILE` (offline: `id.key` in the data folder, copied next to the backups, D-58); register templates live in `packages/domain/src/guest-id.ts` (CSV export with a BOM and formula-injection guard; PDF is the browser print).

---

## 11. Security (OWASP Top 10 mapping)

| Risk | Control |
|---|---|
| A01 Broken access control | RBAC guards on every route (deny by default), RLS in DB, tenant id only from session, cross-tenant test suite |
| A02 Crypto failures | TLS everywhere (HSTS), argon2id, AES-256-GCM envelope encryption, secrets only in env files outside git |
| A03 Injection | Parameterised queries via Drizzle; Zod validation on every input; output encoding in React; CSP header |
| A04 Insecure design | Threat model per slice; approvals and audit for money; limits on discount/refund |
| A05 Misconfiguration | Hardened Compose (non-root containers, read-only FS where possible, DB not exposed), security headers via Caddy |
| A06 Vulnerable components | Renovate (weekly, batched), `pnpm audit` in CI, pinned base images |
| A07 Auth failures | Rate limiting on login/PIN (per user + per IP, lockout with backoff), session rotation on login, idle timeout per role, device pairing for PWAs, optional TOTP for owner/admin; **mandatory TOTP for Cynatech staff**, whose sign-in lives on a separate host (`admin.cynatech.in`) and only accepts `@cynatech.in` accounts |
| A08 Integrity failures | Signed Hub updates; lockfile; audit hash chain |
| A09 Logging failures | Structured logs (pino) without PII; audit log for business events; alerts on spikes of failed logins/voids |
| A10 SSRF | No user-supplied URLs fetched server-side, except the webhook allowlist |

CSRF: SameSite cookies + a custom header requirement on mutating requests. File uploads: type sniffing and size limits; ID images are never served publicly (short-lived signed URL after an access-log write).

---

## 12. Printing (Hub)

- The Hub pairs with a property via a one-time code and connects **outbound** over WSS (it survives NAT, needs no port forwarding).
- Printers: network (TCP 9100), USB (Windows spooler raw), Bluetooth (later). Routing table: station → printer(s), with copies and fallback printer.
- **Devanagari can't be printed with printer fonts**, so Hindi KOTs/bills are rendered to a **raster image** (`packages/escpos`). English can use fast text mode.
- Job lifecycle: `queued → sent → printed | failed` with a retry, reported back so the desk sees "KOT printer offline" in red.
- Auto-update: signed release manifest, checked daily, updated at 4 am.

---

## 13. Integrations

| Integration | MVP | Notes |
|---|---|---|
| WhatsApp Cloud API | Owner day-end summary (utility template), alerts | Cynatech WABA; one sender; cost per message logged per tenant |
| Email (SMTP, e.g. Amazon SES Mumbai / Zoho) | Invoices, summaries, fallback | |
| Tally Prime | XML export: ledger masters + Sales, Receipt, Credit Note, Journal (city ledger) vouchers | Per-property ledger mapping screen; validated against a Tally Prime import in CI-adjacent manual test |
| Payment gateway | Phase 2 | Hotel's own keys only |
| iCal | Phase 2 | Import blocks (Airbnb/Booking.com), export per room type |
| Channel manager | Later | Through a partner's PMS API |

---

## 14. Data model

Conventions: `uuid` ids (UUIDv7, client-generatable); every tenant table has `tenant_id`, `created_at`, `created_by`, `version`; money in `bigint` paise; dates of stay as `daterange` of nights; financial rows carry `business_date`.

### 14.1 Tenancy, access, controls
```mermaid
erDiagram
  TENANT ||--o{ PROPERTY : owns
  TENANT ||--o{ USER_ACCOUNT : employs
  USER_ACCOUNT ||--o{ MEMBERSHIP : has
  PROPERTY ||--o{ MEMBERSHIP : grants
  PROPERTY ||--o{ DEVICE : pairs
  USER_ACCOUNT ||--o{ SESSION : opens
  DEVICE ||--o{ SESSION : hosts
  PROPERTY ||--o{ APPROVAL : records
  PROPERTY ||--o{ AUDIT_EVENT : records
  PROPERTY ||--o{ SHIFT : runs
  SHIFT ||--o{ CASH_MOVEMENT : contains
  PROPERTY ||--o{ BUSINESS_DAY : closes
  PROPERTY ||--o{ HUB : has

  TENANT {
    uuid id PK
    text name
    text plan
    text status
  }
  PROPERTY {
    uuid id PK
    uuid tenant_id FK
    text name
    text gstin
    text state_code
    text tax_regime
    text timezone
    jsonb settings
  }
  USER_ACCOUNT {
    uuid id PK
    uuid tenant_id FK
    text phone
    text name
    text password_hash
    text pin_hash
    text locale
  }
  MEMBERSHIP {
    uuid user_id FK
    uuid property_id FK
    text_array roles
  }
  DEVICE {
    uuid id PK
    uuid property_id FK
    text kind
    text label
    timestamptz last_seen
  }
  SESSION {
    uuid id PK
    uuid user_id FK
    uuid device_id FK
    timestamptz expires_at
  }
  APPROVAL {
    uuid id PK
    text action
    text reason_code
    text reason_text
    uuid requested_by
    uuid approved_by
    bigint amount_paise
  }
  AUDIT_EVENT {
    bigint seq PK
    uuid property_id FK
    text action
    text entity
    uuid entity_id
    jsonb before
    jsonb after
    uuid actor
    bytea prev_hash
    bytea hash
  }
  SHIFT {
    uuid id PK
    uuid user_id FK
    timestamptz opened_at
    bigint float_paise
    bigint counted_paise
    bigint variance_paise
  }
  CASH_MOVEMENT {
    uuid id PK
    uuid shift_id FK
    text kind
    bigint amount_paise
    uuid source_id
  }
  BUSINESS_DAY {
    date business_date PK
    uuid property_id FK
    text status
    jsonb kpi_snapshot
  }
  HUB {
    uuid id PK
    uuid property_id FK
    text invoice_series_code
    timestamptz last_seen
  }
```

### 14.2 Rooms, reservations, guests, housekeeping
```mermaid
erDiagram
  PROPERTY ||--o{ ROOM_TYPE : defines
  ROOM_TYPE ||--o{ ROOM : contains
  ROOM_TYPE ||--o{ INVENTORY_DAY : tracks
  PROPERTY ||--o{ RATE_PLAN : sells
  RATE_PLAN ||--o{ RATE_PRICE : prices
  BOOKING_GROUP ||--o{ BOOKING : groups
  GUEST ||--o{ BOOKING : books
  BOOKING ||--|{ STAY : has
  ROOM ||--o{ STAY : occupies
  STAY ||--o{ STAY_GUEST : lists
  GUEST ||--o{ STAY_GUEST : is
  GUEST ||--o{ ID_DOCUMENT : presents
  ID_DOCUMENT ||--o{ ID_ACCESS_LOG : logs
  GUEST ||--o{ CONSENT : gives
  ROOM ||--o{ ROOM_STATUS_EVENT : logs
  ROOM ||--o{ HK_TASK : needs

  ROOM_TYPE {
    uuid id PK
    text code
    text name_en
    text name_hi
    int max_occupancy
  }
  ROOM {
    uuid id PK
    uuid room_type_id FK
    text number
    text floor
    text hk_status
    text ooo_reason
  }
  INVENTORY_DAY {
    uuid room_type_id FK
    date day
    int capacity
    int sold
  }
  RATE_PLAN {
    uuid id PK
    text code
    text meal_plan
    boolean composite_package
  }
  RATE_PRICE {
    uuid rate_plan_id FK
    uuid room_type_id FK
    daterange valid
    bigint price_paise
    bigint floor_paise
  }
  BOOKING_GROUP {
    uuid id PK
    text name
    uuid master_folio_id
  }
  BOOKING {
    uuid id PK
    text ref
    uuid guest_id FK
    text source
    text ota_ref
    text status
    timestamptz hold_expires_at
    text company_gstin
  }
  STAY {
    uuid id PK
    uuid booking_id FK
    uuid room_type_id FK
    uuid room_id FK
    daterange nights
    text status
    bigint nightly_rate_paise
    uuid rate_plan_id FK
    int adults
    int children
  }
  GUEST {
    uuid id PK
    text name
    text phone
    text email
    text city
    text state_code
    text nationality
    bytea id_blind_index
  }
  STAY_GUEST {
    uuid stay_id FK
    uuid guest_id FK
    boolean primary_guest
  }
  ID_DOCUMENT {
    uuid id PK
    uuid guest_id FK
    text doc_type
    text masked_number
    bytea number_enc
    boolean verified
    text verifier
    jsonb visa_enc
    text image_key
    timestamptz purge_after
  }
  ID_ACCESS_LOG {
    bigint id PK
    uuid id_document_id FK
    uuid viewer
    text purpose
    timestamptz at
  }
  CONSENT {
    uuid id PK
    uuid guest_id FK
    text purpose
    text text_version
    text method
    timestamptz at
  }
  ROOM_STATUS_EVENT {
    bigint id PK
    uuid room_id FK
    text from_status
    text to_status
    uuid actor
    timestamptz at
  }
  HK_TASK {
    uuid id PK
    uuid room_id FK
    text kind
    text priority
    text status
    uuid assignee
  }
```

### 14.3 Money: folio, tax, invoices
```mermaid
erDiagram
  BOOKING ||--o{ FOLIO : bills
  BOOKING_GROUP ||--o| FOLIO : master
  COMPANY ||--o{ FOLIO : billed_to
  FOLIO ||--o{ FOLIO_LINE : contains
  CHARGE_CODE ||--o{ FOLIO_LINE : classifies
  TAX_CATEGORY ||--o{ CHARGE_CODE : taxes
  TAX_CATEGORY ||--o{ TAX_RULE : versions
  FOLIO_LINE }o--o| APPROVAL : authorised_by
  FOLIO ||--o{ DOCUMENT : issues
  DOC_SERIES ||--o{ DOCUMENT : numbers
  DOCUMENT ||--|{ DOCUMENT_LINE : contains
  DOCUMENT ||--o{ DOCUMENT : credit_note_of
  COMPANY ||--o{ AR_ENTRY : owes
  DOCUMENT ||--o{ AR_ENTRY : creates
  PROPERTY ||--o{ EXPORT_BATCH : exports

  COMPANY {
    uuid id PK
    text name
    text gstin
    text state_code
    boolean is_sez
    bigint credit_limit_paise
    int credit_days
  }
  FOLIO {
    uuid id PK
    uuid booking_id FK
    uuid company_id FK
    text label
    text status
  }
  FOLIO_LINE {
    uuid id PK
    uuid folio_id FK
    text kind
    text charge_code FK
    date business_date
    bigint amount_paise
    bigint unit_day_value_paise
    uuid reverses_id
    uuid transfer_pair_id
    text source
    uuid stay_id
    uuid approval_id
  }
  CHARGE_CODE {
    text code PK
    text name_en
    text name_hi
    text tax_category FK
    text place_of_supply_rule
    text tally_ledger
  }
  TAX_CATEGORY {
    text code PK
    text kind
  }
  TAX_RULE {
    uuid id PK
    text tax_category FK
    bigint min_value_paise
    bigint max_value_paise
    int rate_bp
    text sac
    date effective_from
    date effective_to
    text legal_ref
  }
  DOC_SERIES {
    uuid id PK
    text doc_type
    text prefix
    text fy
    int next_number
    uuid hub_id
  }
  DOCUMENT {
    uuid id PK
    text doc_type
    text number
    date doc_date
    text recipient_gstin
    text place_of_supply
    bigint taxable_paise
    bigint cgst_paise
    bigint sgst_paise
    bigint igst_paise
    bigint round_off_paise
    bigint total_paise
    jsonb snapshot
    text status
  }
  DOCUMENT_LINE {
    uuid id PK
    uuid document_id FK
    text description
    text sac
    int rate_bp
    bigint taxable_paise
    bigint cgst_paise
    bigint sgst_paise
    bigint igst_paise
  }
  AR_ENTRY {
    uuid id PK
    uuid company_id FK
    text kind
    bigint amount_paise
    bigint tds_paise
    date business_date
  }
  EXPORT_BATCH {
    uuid id PK
    text kind
    daterange period
    text file_key
    uuid created_by
  }
```

### 14.4 Restaurant / POS
```mermaid
erDiagram
  PROPERTY ||--o{ OUTLET : runs
  OUTLET ||--o{ DINING_TABLE : has
  OUTLET ||--o{ MENU_CATEGORY : groups
  MENU_CATEGORY ||--o{ MENU_ITEM : lists
  STATION ||--o{ MENU_ITEM : prepares
  MENU_ITEM ||--o{ MODIFIER_GROUP : offers
  MODIFIER_GROUP ||--|{ MODIFIER : contains
  STATION ||--o{ PRINTER_ROUTE : prints_to
  OUTLET ||--o{ POS_ORDER : takes
  DINING_TABLE ||--o{ POS_ORDER : seats
  POS_ORDER ||--|{ ORDER_ITEM : contains
  POS_ORDER ||--o{ KOT : fires
  KOT ||--|{ KOT_ITEM : lists
  ORDER_ITEM ||--o{ KOT_ITEM : sent_as
  STATION ||--o{ KOT : receives
  POS_ORDER ||--o{ DOCUMENT : settled_by
  POS_ORDER }o--o| STAY : posted_to_room

  OUTLET {
    uuid id PK
    text name
    text bill_series_code
    boolean service_charge_optional
  }
  DINING_TABLE {
    uuid id PK
    text label
    text area
    int seats
  }
  STATION {
    uuid id PK
    text name_en
    text name_hi
    text kot_language
    int amber_min
    int red_min
  }
  MENU_ITEM {
    uuid id PK
    text name_en
    text name_hi
    bigint price_paise
    text charge_code
    boolean veg
    boolean out_of_stock
    uuid station_id FK
  }
  MODIFIER {
    uuid id PK
    text name_en
    text name_hi
    bigint price_delta_paise
  }
  POS_ORDER {
    uuid id PK
    text kind
    uuid table_id FK
    uuid stay_id FK
    uuid captain_id
    text status
    int covers
    uuid merged_into
  }
  ORDER_ITEM {
    uuid id PK
    uuid order_id FK
    uuid menu_item_id FK
    int qty
    jsonb modifiers
    text note
    text status
    uuid void_approval_id
  }
  KOT {
    uuid id PK
    text number
    uuid station_id FK
    timestamptz fired_at
    timestamptz ready_at
    int print_count
  }
  KOT_ITEM {
    uuid kot_id FK
    uuid order_item_id FK
    int qty
    text status
  }
  PRINTER_ROUTE {
    uuid station_id FK
    uuid hub_id FK
    text printer_address
    int copies
  }
```

---

## 15. Deployment, backup, operations

- **One VPS, India region** (e.g. DigitalOcean Bangalore or AWS Lightsail Mumbai), 4 vCPU / 8 GB to start, ≈ ₹3–5k/month. That comfortably serves 50+ properties.
- `docker compose` services: `caddy`, `api`, `worker`, `postgres`, `minio` (or external R2), `backup`. Images are built in GitHub Actions, tagged by git SHA, pulled on the server. Deploy = `./infra/deploy.sh <sha>`, which runs migrations then a rolling restart. Rollback = the previous SHA. Migrations are expand-then-contract only, so rollbacks are safe.
- **Backups:** (1) nightly `pg_dump -Fc`, encrypted with `age`, uploaded to Backblaze B2/R2, keeping 30 daily + 12 monthly copies; (2) **WAL-G continuous archiving** for point-in-time recovery (RPO ≈ 5 min); (3) the object-storage bucket is replicated offsite. **Monthly automated restore test:** a job restores the latest dump into a throwaway container, runs sanity queries (row counts, last invoice number, audit chain verification), and pings healthchecks.io on success, which alerts you if it doesn't.
- **Local servers:** installed with the signed Windows installer (`apps/local-installer`), which bundles Node + PostgreSQL as services. A Linux script is also available. Each box has an id, a licence and a sync key. A fleet screen in `/admin` shows each box's last sync, version, disk space and backup status.
- **Release freeze 15 May – 30 June** each year: hotfixes only.
- Runbook (docs/runbook.md, written in slice 1): deploy, rollback, backup, restore, add hotel, rotate keys, incident/breach response.

---

## 16. Testing strategy

| Layer | Tool | Scope | Gate |
|---|---|---|---|
| Unit | Vitest + fast-check | `packages/domain`: tax, folio maths, night audit, numbering, Aadhaar QR, MRZ, GSTIN | ≥ 95% branch coverage on `domain`; CA-reviewed case table |
| Integration | Vitest + Testcontainers (real Postgres) | Booking conflicts incl. **concurrent** inserts (50 parallel attempts → exactly 1 wins), RLS isolation, invoice numbering under concurrency, idempotency, approvals | All green |
| E2E | Playwright | Walk-in check-in → checkout → invoice; arrival check-in; KOT send → KDS → bill → post to room; network-drop KOT test; Hindi UI smoke | All green |
| Load (pre-pilot) | k6 | 50 properties × peak-hour traffic | p95 targets from PRD |
| Restore | scripted | Monthly | Alert on failure |

CI (GitHub Actions) runs on every push: typecheck, lint, unit, integration, E2E (headless) and an i18n completeness check.
