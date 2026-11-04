# Pahuna offline edition (Local Server)

For remote homestays and hotels with unreliable internet. Everything runs on the hotel's own **Windows PC or laptop (Intel i3 or better, 8 GB RAM, SSD)**. It needs internet **once** to activate, and after that only now and then (every 1–2 days) for background backup and sync.

## How the pieces fit (the hierarchy)

The online and offline editions are **one product built from the same code**. The offline edition adds a thin layer around the same server:

```
Pahuna_booking-system/
│
├── packages/domain      SHARED by everything. Pure rules: GST, money, validators, roles, plans, trial, licence format.
├── packages/db          SHARED. PostgreSQL schema + migrations + row-level security, audit log, outbox.
│
├── apps/api             SHARED SERVER. The same API runs in the cloud and on the hotel PC.
│                        In the cloud it serves many hotels (one per web address).
│                        On a hotel PC it serves exactly one hotel (FIXED_SITE).
│
├── apps/offline   ◀──── OFFLINE ONLY (this folder). Wraps the shared server for one PC:
│     src/activate.ts      one-time activation with the key from Cynatech (needs internet once)
│     src/licence.ts       checks the Cynatech-signed licence; ties it to this computer
│     src/gate.ts          on every request: plan from the licence only, on a clock that can't go back
│     src/renew.ts         renews the licence when online, signed with this PC's device key; sends tamper reports
│     src/reports.ts       tampering noticed while offline, queued for Cynatech
│     src/integrity.ts     pahuna.exe checks its own files against Cynatech's signed list
│     scripts/package.mjs  builds release/Pahuna (pahuna.exe + PostgreSQL + signed manifest) and the Setup.exe
│     installer/pahuna.iss Windows installer: activation key, start with Windows, firewall, shortcut
│     src/server.ts        starts local PostgreSQL + the shared API; nightly backup
│     src/backup.ts        backup / restore (no extra tools needed)
│     src/home.ts          where data lives on the PC (C:\ProgramData\Pahuna)
│     src/cli.ts           pahuna-local activate | start | renew | backup | restore | status | verify
│
└── infra/               CLOUD ONLY. Docker, Caddy (HTTPS for every client's web address).
```

```mermaid
flowchart LR
  subgraph Cloud["Cloud (your server, your domain)"]
    API1["apps/api<br/>many hotels"] --- DB1[("PostgreSQL<br/>all online clients")]
    ACT["POST /licence/activate<br/>signs licences (private key)"] --- DB1
  end
  subgraph PC["Hotel PC (offline edition)"]
    CLI["apps/offline<br/>pahuna-local"] --> API2["apps/api<br/>this hotel only"]
    API2 --- DB2[("PostgreSQL 16<br/>embedded, this hotel")]
    CLI --> BK["Nightly backups<br/>C:\ProgramData\Pahuna\backups"]
  end
  Desk["Desk browser<br/>http://localhost:8080"] --> API2
  Phones["Staff phones on hotel Wi-Fi<br/>http://PC-IP:8080"] --> API2
  CLI -- "once: activation key" --> ACT
  CLI -. "every 1–2 days when online:<br/>backup + sync (S4)" .-> API1
```

**Who decides what:**
- **Cynatech (Pahuna Admin):** creates the client as "Offline edition", gets an activation key, and sends it with the download link. Moving a client to a new PC means issuing a new key.
- **The hotel owner:** installs the software, enters the key once, then signs in with their **registered email + password**. That is the same login as their account in the cloud.
- **Staff:** added by the owner (Staff & access). On the shared desk PC they switch with their PIN.

## The three steps on the hotel's PC

| Step | Command (the installer runs these for the owner) | Internet? |
|---|---|---|
| 1. Activate | `pahuna-local activate PHN-XXXX-XXXX-XXXX-XXXX` | **Yes, once** |
| 2. Run | `pahuna-local start` → open `http://localhost:8080` | No |
| 3. Backups | automatic every night (also `pahuna-local backup`; restore with `pahuna-local restore <file>`) | No |

What activation does:
1. Checks the key's typo-checksum locally.
2. Sends the key and this PC's id to the cloud.
3. The cloud ties the key to this one computer and returns a **licence signed by Cynatech** with the property and the owner's login. It sends the password **hash**, never the password.
4. The PC verifies the signature and creates its own PostgreSQL in `C:\ProgramData\Pahuna\db`.

Licence rules:
- It is valid for 60 days and renewed on every sync.
- Editing `licence.json` (for example, to extend a trial) or copying it to another PC stops it working.
- **Plan, trial and validity come from the signed licence only.** The local database keeps a copy for display, but changing it (its password is in `settings.json`) changes nothing.
- **The clock only moves forward.** The app remembers the latest time it has seen (signed issue time, newest audit entry, `clock.json`). If Windows' date is set back by more than 10 minutes, everything becomes view-only with a message to fix the clock.
- **The sign-in screen warns first.** A clock that is behind (or, once the PC has been online, ahead of the real time) shows a warning before anyone signs in, with the correct date.
- **Renewal** happens by itself whenever the PC is online (at start, then every 6 hours). It also corrects a wrong clock using the server's real time, and sends any tampering the PC noticed to Cynatech's dashboard.
- After 60 days without sync there are 30 days of warnings, then view-only; viewing, printing and exports never lock.

## How the protection is layered

| Attempt | What stops it | Status |
|---|---|---|
| Edit `licence.json` (longer trial, other plan) | Ed25519 signature; only Cynatech's server has the private key | Done |
| Copy the install to another PC | Licence names this PC's fingerprint | Done |
| Edit plan or trial in the local database | Ignored; the licence decides | Done |
| Set the Windows clock back | Time never goes behind the latest time seen; view-only until corrected | Done |
| Share one key across PCs (black market) | One key = one PC; every attempt on another PC alerts Cynatech; keys can be revoked and replaced | Done |
| Copy the whole install, fake the computer id | Renewal must be signed with the original PC's device key; failures alert Cynatech | Done |
| Replay an old renewal reply to wind the clock back | Each renewal has a nonce the signed reply must echo | Done |
| Keep using without renewing | 60-day licence + 30 days' grace, then view-only; revoked keys renew as "suspended" | Done |
| Change the program's code, add a migration, swap a DLL | `pahuna.exe` checks every installed file against Cynatech's signed list at start; refuses to run and alerts Cynatech | Done |
| Rewrite `pahuna.exe` *and* its self-check | Code-signing certificate in Cynatech's name (Windows shows who made it); the cloud still decides every renewal | Needs D-32 |
| Point the app at a home-made licence key | Packaged builds trust only the keys baked in at build time | Done |
| Resell a cracked copy | Bills print the licensed hotel's name and GSTIN from the signed licence | With billing (S1) |
| Delete or alter bills | Hash-chained audit log; chain head sent to the cloud at each sync | Chain done; anchoring with sync |

No software installed on someone else's computer is uncrackable. The aim is that cracking costs more than the licence, is detectable, and leaves the copy without updates, GST rate changes, backups or support.

## What's on the PC

```
C:\Program Files\Pahuna\         the program (replaced by updates)
  pahuna.exe       the whole app in one file, with Cynatech's public keys built in
  pgsql\           PostgreSQL 16
  native\          password hashing
  migrations\      database schema
  web\             the app's screens, served at http://localhost:8080 (phones: http://<PC IP>:8080)
  manifest.json    signed list of every file above; pahuna.exe checks it at every start
```

```
C:\ProgramData\Pahuna\
  settings.json    local database passwords (random, never leave the PC) and ports (DB 54320 or the next free one, app 8080)
  licence.json     signed by Cynatech
  clock.json       latest time seen (the clock may not be set back)
  device.key       this PC's private key; signs renewals (never leaves the PC)
  reports.json     tampering noticed while offline, sent with the next renewal
  db\              PostgreSQL 16 data
  backups\         pahuna-YYYYMMDD-HHMMSS.json.gz, newest 14 kept
  logs\
```

## Cloud setup needed once (Cynatech)

1. Create the licence signing keys and **keep the private key off the repo**:
   ```bash
   node apps/offline/dist/cli.js make-keys D:/secure/pahuna-licence-private.pem
   ```
2. Put the private key into the cloud server's `.env` as `LICENCE_PRIVATE_KEY` (one line, `\n` for line breaks).
3. Create a second pair, the **release key**, which stays only on the build PC: `make-keys D:/secure/pahuna-release.pem`.
4. Build the release (see below). It bakes in the public halves; no key is ever pasted into the code.

## Building a release (Windows build PC)

```bash
npx pnpm@10.34.9 build
PAHUNA_LICENCE_PUBLIC_KEY_FILE=D:/secure/pahuna-licence-private.pem.pub PAHUNA_RELEASE_KEY_FILE=D:/secure/pahuna-release.pem npx pnpm@10.34.9 --filter @pahuna/offline package
```

- **Output:** `apps/offline/release/Pahuna/` (about 185 MB). With Inno Setup 6 installed, also `release/Pahuna-Setup-<version>.exe`.
- **Code-signing:** with `PAHUNA_SIGN_PFX` and `PAHUNA_SIGN_PASSWORD` set (D-32), `pahuna.exe` and the setup are code-signed before the file list is made.
- **Before handing it out:** run `release/Pahuna/pahuna.exe verify`.

## Status

| Done (S0) | Next (S4, offline edition slice) |
|---|---|
| Activation with signed licence, one key per PC, reinstall on same PC | Compile and test the **Setup.exe** on a clean PC (D-37); code-signing certificate (D-32) |
| Local PostgreSQL 16 + the same API, fixed to one property, email-only sign-in | Background **sync to the cloud** (outbox → cloud, resumable, every 1–2 days) |
| Nightly backups, restore with audit chain verified | Copy of backups to the cloud when online; USB backup option |
| Tamper and wrong-PC protection; 41 tests (25 end to end on real PostgreSQL) | Setup screen in the app (instead of the command line), auto-update packs |
| Plan from the signed licence only; clock can't be set back; renewal with device key; alerts for Cynatech; `pahuna.exe` that checks its own files; installer script | Cloud rejects edits for offline-primary hotels (one source of truth) |
