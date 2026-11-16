# Pahuna (working name)

Front desk, bookings, housekeeping, restaurant POS/KOT and GST billing for small and mid-size hotels, homestays and restaurants in Uttarakhand. Built by Cynatech, Dehradun.

> **Status:** slice S0 (foundations) in progress. The design is agreed (prototype + brand). The backend foundations are built and tested: GST engine, multi-tenant PostgreSQL with row-level security, sign-in, staff access. The real web app (React) starts in S1.

## Documents

| Document | What's in it |
|---|---|
| [docs/01-product-requirements.md](docs/01-product-requirements.md) | Personas, MVP scope, what's left out, where the brief is challenged, success metrics |
| [docs/02-architecture.md](docs/02-architecture.md) | Stack and why, tenancy, sign-in and staff access, offline strategy, tax engine, security, data model |
| [docs/03-screens.md](docs/03-screens.md) | Every screen, by app |
| [docs/04-delivery-plan.md](docs/04-delivery-plan.md) | Slices, milestones, pilot, release freeze |
| [docs/runbook.md](docs/runbook.md) | **Developers and ops:** set up, run, test, deploy, back up |
| [docs/deploy.md](docs/deploy.md) | **Ops:** the self-hosted server (Proxmox VM), backups, TLS, the demo hotel, pre-launch checklist |
| [docs/manual/en/index.md](docs/manual/en/index.md) · [हिंदी](docs/manual/hi/index.md) | **Hotel staff:** short guides by job, quick cards; also the app's Help button |
| [docs/legal/](docs/legal/README.md) | Drafts for Cynatech's lawyer: terms, privacy, EULA, DPA, guest notice |
| [design/](design/README.md) | Clickable prototype (v2) and the brand: logo family, colours, rules |
| [OPEN_DECISIONS.md](OPEN_DECISIONS.md) | Decisions waiting for the product owner |
| [CHANGELOG.md](CHANGELOG.md) | What changed, when |

## Code

```
packages/domain   Pure business rules (no I/O): GST engine + CA case table, money in paise, invoice numbering,
                  Aadhaar/GSTIN/mobile validators, activation keys, roles × plans × trial access, input schemas
packages/db       PostgreSQL 16: SQL migrations with row-level security, hash-chained audit log, outbox,
                  tenant-scoped transactions, demo seed, embedded Postgres for dev/tests/offline edition
apps/api          SHARED SERVER (cloud + offline). NestJS on Fastify: property from the web address, sessions,
                  sign-in, invites, PIN switch, Staff & access, plan/role/trial guards, licence activation
apps/offline      OFFLINE EDITION ONLY: activation, signed licence, local PostgreSQL + the same API, backups, pahuna.exe
apps/web          THE APP (cloud + offline): sign-in, shell, room rack, bookings calendar, walk-in and booked check-in, housekeeping board and phone, folio, checkout → GST invoice, billing, Rooms & rates, Staff & access
apps/site         pahuna.cynatech.in: product site, public demo (/demo/?tour), purchase enquiry form
infra/            CLOUD ONLY: Dockerfile, docker-compose, Caddy (wildcard HTTPS for the hotels and console)
infra/site/       the product website's own server (pahuna.cynatech.in + clickable demo), apart from the software
```

**Online vs offline:** both are the same product from the same code. The cloud runs `apps/api` for many hotels, one per web address. The offline edition (`apps/offline`) runs the same `apps/api` on one hotel's PC for that hotel only, after a one-time activation. See [apps/offline/README.md](apps/offline/README.md) for the full picture.

Quick start (Windows, macOS or Linux; Node 22; no Docker needed). Details are in the [runbook](docs/runbook.md).

```bash
npx pnpm@10.34.9 install && npx pnpm@10.34.9 -r build
npx pnpm@10.34.9 -r test          # 367 tests: GST table, real-Postgres isolation, API and offline edition end to end
npx pnpm@10.34.9 db:up            # PostgreSQL 16 on :54329 (leave running)
```

> ⚠️ **GST and legal note.** Tax rates, slabs, SAC codes, place-of-supply rules and ID-handling rules in this software are configurable and change over time. **Every hotel must confirm its rates and settings with its Chartered Accountant before going live** (the case table is `packages/domain/test/tax-cases.csv`). Cynatech provides the software, not tax or legal advice.
