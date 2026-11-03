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
│     src/server.ts        starts local PostgreSQL + the shared API; nightly backup
│     src/backup.ts        backup / restore (no extra tools needed)
│     src/home.ts          where data lives on the PC (C:\ProgramData\Pahuna)
│     src/cli.ts           pahuna-local activate | start | backup | restore | status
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
- After 60 days without sync there are 30 days of warnings; billing, checkout and exports never lock.

## What's on the PC

```
C:\ProgramData\Pahuna\
  settings.json    local database passwords (random, never leave the PC) and ports (DB 54320, app 8080)
  licence.json     signed by Cynatech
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
3. Paste the printed public key into `EMBEDDED_PUBLIC_KEY` in `src/licence.ts` before building the installer.
4. Set `PAHUNA_CLOUD_URL` in the installer to your server, e.g. `https://api.<your-domain>`.

## Status

| Done (S0) | Next (S4, offline edition slice) |
|---|---|
| Activation with signed licence, one key per PC, reinstall on same PC | Windows **installer** (one signed `.exe`) and **Windows services** that start on boot |
| Local PostgreSQL 16 + the same API, fixed to one property, email-only sign-in | Background **sync to the cloud** (outbox → cloud, resumable, every 1–2 days) and licence renewal |
| Nightly backups, restore with audit chain verified | Copy of backups to the cloud when online; USB backup option |
| Tamper and wrong-PC protection | Setup screen in the app (instead of the command line), auto-update packs |
| 10 end-to-end tests on real PostgreSQL | Cloud rejects edits for offline-primary hotels (one source of truth) |
