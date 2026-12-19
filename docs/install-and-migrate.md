# Install, move and look after Pahuna: the owner's handbook

This guide is for Cynatech's owner. It covers how to:
- install Pahuna on a **new** Ubuntu server;
- **move** it from one server to another;
- keep the **keys and secrets** safe;
- build the **offline (Windows)** edition and the **Android** app;
- look inside the **database**;
- fix the most common problems.

**How to read it:**
- Every command is in a grey box. Copy and paste it as it is.
- `<like-this>` is a placeholder. Replace it, including the `< >`, before you press Enter.
- "**On your PC**" means the Windows development PC (PowerShell, in the project folder). Every other command runs **on the server**, as your own user (`pankaj`), not as root.
- ⚠️ **DESTRUCTIVE** marks a command that deletes or overwrites data. Read the warning first.

Everything here comes from the scripts in [infra/native](../infra/native) and from [deploy-cynatech-server.md](deploy-cynatech-server.md), which is the detailed guide for the current server. Where something is not set up yet, this guide says so.

---

## Contents

1. [What runs where](#1-what-runs-where)
2. [Fresh install on a new Ubuntu server](#2-fresh-install-on-a-new-ubuntu-server)
3. [Moving to another server](#3-moving-to-another-server)
4. [Keys and secrets](#4-keys-and-secrets)
5. [Offline (Windows) edition](#5-offline-windows-edition)
6. [Android and iOS apps](#6-android-and-ios-apps)
7. [PostgreSQL cheat-sheet](#7-postgresql-cheat-sheet)
8. [Troubleshooting](#8-troubleshooting)

---

## 1. What runs where

### The current setup

```
 Internet
    │  103.182.161.253 (public IP)
    ▼
 Proxmox host 192.168.29.205 ── HAProxy: ports 80 and 443 → the VM
    │                           (backends pahuna_http and pahuna_https)
    ▼
 Ubuntu VM 192.168.29.211  (SSH: port 2222 on the public IP, user pankaj)
    ├── Caddy (ports 80/443, HTTPS certificates)
    │     ├── pahuna.cynatech.in   → the product website + the clickable demo (/demo/)
    │     ├── admin.cynatech.in    → Cynatech console     ┐
    │     ├── api.cynatech.in      → offline PCs: activation, licences, sync ├─► pahuna service on 127.0.0.1:3000
    │     └── <hotel>.cynatech.in  → each cloud hotel     ┘
    ├── pahuna service (Node.js 22): the API and the screens
    └── PostgreSQL 16: database "pahuna", local only
```

| What | Where | Source in the repo |
|---|---|---|
| The code (git checkout) | `/opt/pahuna/app` | [deploy-cynatech-server.md](deploy-cynatech-server.md) step 2 |
| The running version | `/opt/pahuna/current` → a folder in `/opt/pahuna/releases/<time>-<commit>` (five newest kept) | `deploy.sh` |
| Settings | `/etc/pahuna/pahuna.env` (root:pahuna, 640) | `install.sh` |
| Keys | `/etc/pahuna/secrets/` (`licence.pem`, `id.key`, `uidai/`) | `install.sh` |
| How scripts reach the database as its owner | `/etc/pahuna/owner-url` | `install.sh` |
| Service | `pahuna` (`/etc/systemd/system/pahuna.service`), runs as the user `pahuna` | `pahuna.service` |
| Web server | Caddy: `/etc/caddy/Caddyfile` + `/etc/caddy/sites/pahuna-cloud.caddy` and `pahuna-website.caddy` | `install.sh`, `deploy.sh` |
| Website files | `/var/www/pahuna-website/current` → a folder in `releases/` | `site-update.sh` |
| Web server logs | `/var/log/caddy/pahuna-console.log`, `pahuna-hotels.log`, `pahuna-website.log` | the `.caddy` files |
| Database backups | `/var/backups/pahuna/daily` and `monthly` (encrypted, `.dump.age`) | `backup.sh` |
| DNS | Hostinger: `A *` → 103.182.161.253, plus the existing `pahuna` record | [deploy-cynatech-server.md](deploy-cynatech-server.md) step 1 |

**Checked against the repo. Notes and corrections:**
- **Paths and addresses:** all of these match the repo. The scripts and the guide use `pankaj@103.182.161.253` with SSH port 2222. The HAProxy section of the guide uses 192.168.29.205 (Proxmox) and `192.168.29.211:443` (the VM).
- **The demo:** the "demo" on the website is the clickable demo at `https://pahuna.cynatech.in/demo/`. It is plain files in the website package. The separate live sales demo, `demo.cynatech.in` (`DEMO_MODE`, [infra/demo](../infra/demo)), exists only in the Docker setup. It is **not set up** on this server.
- **`api.cynatech.in`:** the Caddy settings for it are ready (`pahuna-cloud.caddy`). As of 2026-11-23 it did not resolve, so it is **not live yet**. Until it is, offline PCs can't activate.
- **The CPU:** the server guide says this machine has 1 CPU (a 2012 Xeon E5-1650) with **no AVX2**. The screens therefore can't be built on it and must be built on your PC (see 2.6).
- **What's not in the repo:** the HAProxy configuration on the Proxmox host, and the forwarding of port 2222 to the VM's SSH. If you change them, write down what you changed.
- **The older Docker guides:** [deploy.md](deploy.md) and section 6 of [runbook.md](runbook.md) describe a Docker setup (`infra/scripts/*`, `docker compose`). That setup is the alternative for a bigger server later. **The live server does not use Docker.** Don't mix the two sets of scripts.

---

## 2. Fresh install on a new Ubuntu server

This builds a server like today's, from nothing. If you are **moving** an existing Pahuna, read section 3 first: it uses these steps in a particular order.

### 2.1 What you need

- **Ubuntu 22.04 or newer**, 64-bit. The current server runs 26.04.
  - At least 2 GB RAM (4 GB or more is better) and 20 GB free disk.
  - More than one CPU if you can; the first build is slow on one CPU.
- **A user with sudo** that is not root (for example `pankaj`). `install.sh` refuses to run as root directly.
- **Ports 80 and 443** reachable from the internet. This means one of:
  - forwarding on the router or HAProxy;
  - the server has its own public IP.
- On your PC:
  - Node.js 22 and git;
  - the project checked out on `main`;
  - the folder `D:\secure`.
- The **licence private key**: `D:\secure\pahuna-licence-private.pem`.

Log in to the server from your PC (PowerShell):

```
ssh -p <ssh-port> <user>@<server-ip>
```

For today's server this is `ssh -p 2222 pankaj@103.182.161.253`. It asks for your password and then shows a prompt like `pankaj@...:~$`.

### 2.2 DNS (Hostinger)

hPanel → **Domains → cynatech.in → DNS / Nameservers → DNS records**:

| Type | Name | Points to | TTL |
|---|---|---|---|
| A | `*` | `<public IP of the new server>` | 300 |
| A | `pahuna` | `<public IP of the new server>` | 300 |

- The `*` record covers `admin`, `api` and every hotel.
- Leave `@`, `www` and the mail records alone.

To check, **on your PC**, 5–10 minutes later:

```
nslookup admin.cynatech.in 8.8.8.8
```

Expected: `Address: <public IP of the new server>`.

### 2.3 Firewall

`install.sh` opens 80/tcp, 443/tcp and 443/udp by itself if `ufw` is already on. If you turn `ufw` on yourself, **allow SSH first**, or you will lock yourself out:

```bash
sudo ufw allow <ssh-port>/tcp
sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw allow 443/udp
sudo ufw --force enable
sudo ufw status
```

What this does: lets in SSH and web traffic only. Expected: `Status: active`, with your SSH port, 80 and 443 listed as `ALLOW`.

Behind HAProxy (as today), the router and HAProxy decide what reaches the VM, so `ufw` is optional.

### 2.4 The code (read-only deploy key)

These are the same steps as [deploy-cynatech-server.md](deploy-cynatech-server.md) step 2.

```bash
sudo apt update && sudo apt -y install git
sudo mkdir -p /opt/pahuna && sudo chown $USER: /opt/pahuna
ssh-keygen -t ed25519 -f ~/.ssh/pahuna_deploy -N "" -C "pahuna-server"
cat ~/.ssh/pahuna_deploy.pub
```

This installs git, makes `/opt/pahuna` yours, makes a key for GitHub and prints its **public** half (one line starting `ssh-ed25519`).

On GitHub, open the repository → **Settings → Deploy keys → Add deploy key**. Paste the line and name it after the server. Leave **write access off**. Then:

```bash
printf 'Host github.com\n  IdentityFile ~/.ssh/pahuna_deploy\n  IdentitiesOnly yes\n' >> ~/.ssh/config
git clone git@github.com:pankajchauhan-sec/Pahuna_booking-system.git /opt/pahuna/app
cd /opt/pahuna/app && git checkout main && git log --oneline -1
```

This downloads the code to `/opt/pahuna/app`. Expected: one line with the newest commit on `main` (the first time, answer `yes` to GitHub's fingerprint question).

### 2.5 The licence key, then `install.sh`

**On your PC.** This copies the licence private key to the server's `/tmp`. `install.sh` moves it into a protected folder and deletes the copy.

```
scp -P <ssh-port> D:\secure\pahuna-licence-private.pem <user>@<server-ip>:/tmp/licence.pem
```

Expected: `pahuna-licence-private.pem 100% ...`.

> Never make a new licence key on a server. Every offline PC trusts only the public half built into its `.exe`. A new key means no offline PC can activate or renew.

**On the server**, run the installer:

```bash
cd /opt/pahuna/app
sudo infra/native/install.sh --email <email-someone-reads> --proxy-from <haproxy-ip>
```

**Options** (these are all of them):

| Option | What it does |
|---|---|
| `--email <address>` | The address Let's Encrypt writes to about certificates. If you leave it out, the script asks (default `ops@cynatech.in`). |
| `--proxy-from <IPv4>` | Use this **only** when a load balancer such as HAProxy sits in front and sends the PROXY protocol (`send-proxy-v2`). Caddy then sees each visitor's real address; without it every visitor looks like the load balancer. Today this is `--proxy-from 192.168.29.205`. On a server with its own public IP, leave it out. |

The script prints seven steps, `1/7` to `7/7`. It:
1. sets the time zone to Asia/Kolkata;
2. installs Node.js 22, PostgreSQL 16, Caddy, git and age;
3. creates the `pahuna` system user, the database `pahuna` and the role `pahuna_app`, with a random password;
4. puts `licence.pem` and a **new** `id.key` in `/etc/pahuna/secrets/`;
5. writes `/etc/pahuna/pahuna.env`, the systemd service and the Caddy files.

Running it again is safe: it only adds what is missing.

**What to check in its output:**
- `PostgreSQL 16 on port <port> (local only)`. Write the port down; it is usually 5432.
- `Made a new guest ID key. Copy it to D:\secure too ...`. Do that now (2.5a).
- `Licence public key (must match D:\secure\pahuna-licence-private.pem.pub):` followed by a public key. Compare it **by eye** with the `.pub` file on your PC (open it in Notepad; it is the public half and safe to look at). They must be the same.
- `Caddy settings OK`.
- `Done. Next, as yourself (not sudo): ...`.

#### 2.5a Save the new guest ID key to `D:\secure`

> **If you are moving an existing Pahuna, don't do this.** Put the **old** `id.key` in place instead (section 3, step M5).

Without this key, the passports, Form C details and ID photos in any restored backup can never be read.

On the server, make a temporary copy that your user can read:

```bash
sudo install -m 600 -o $USER /etc/pahuna/secrets/id.key /tmp/id.key
```

**On your PC**, download it:

```
scp -P <ssh-port> <user>@<server-ip>:/tmp/id.key D:\secure\pahuna-id.key
```

Then delete the temporary copy on the server:

```bash
shred -u /tmp/id.key
```

Then copy `D:\secure` to your two offline places (section 4).

#### 2.5b Start Caddy (new servers only)

`install.sh` doesn't start Caddy. On the old server, nginx held ports 80/443 until a planned switch. On a **new** server with no nginx, start it yourself:

```bash
sudo systemctl enable --now caddy
systemctl status caddy --no-pager | head -5
```

Expected: `Active: active (running)`. If the server has nginx or Apache, follow [deploy-cynatech-server.md](deploy-cynatech-server.md) step 7 instead.

### 2.6 The screens are built by GitHub

Nothing is built on your PC. Every push to `main` or `staging` starts **Actions → Screens package** on GitHub (`.github/workflows/screens.yml`). It builds the app's screens and stores the package on the GitHub release **screens**, named after the screens' sources, for example `pahuna-web-388a6b17a3883684.tar.gz`. `deploy.sh` downloads the one that matches the server's checkout.

- One build takes about 3–5 minutes. If the server asks before it's ready, `deploy.sh` waits (up to 20 minutes) and says so.
- A change that doesn't touch the screens (only the API, the scripts or the website) reuses the package already there.
- The newest 20 packages are kept.
- **Why GitHub builds them:** the current server's CPU has no AVX2, and the build tools crash there with "Illegal instruction". The app itself runs fine. On a newer server, `deploy.sh --build-screens` builds them on the server instead.
- The repository is public, so the server needs no GitHub login. If it's ever made private, put a read-only GitHub token on the server: `sudo install -m 600 /dev/stdin /etc/pahuna/github-token`, paste the token, then Ctrl+D.

### 2.7 First deploy of the app

**On the server**, as yourself (not sudo):

```bash
cd /opt/pahuna/app
infra/native/deploy.sh
```

What it does:
1. `git pull` on `main`;
2. downloads the screens package for this checkout from GitHub (2.6), and checks it was made from the same screen sources (it refuses otherwise);
3. builds the API;
4. takes a backup (only once `BACKUP_AGE_RECIPIENT` is set);
5. creates or updates the database tables (migrations);
6. starts the `pahuna` service;
7. checks `/api/health`;
8. installs the Caddy files and reloads Caddy;
9. updates the website (pahuna.cynatech.in) when its files changed;
10. installs the **pull hook**: from now on, a plain `git pull` in `/opt/pahuna/app` that brings new commits runs all of this by itself.

The first run takes 10–20 minutes on one CPU.

Expected last line: `... pahuna running <commit>: {"ok":true,...}`.

**`deploy.sh` options** (these are all of them):

| Option | Use |
|---|---|
| *(none)* | `git pull`, get the screens from GitHub, build the API, back up, migrate, switch, restart, update the website |
| `--no-pull` | deploy what is checked out (the first time, or after `git checkout <tag>`) |
| `--no-backup` | skip the backup before migrating (not recommended) |
| `--web <package>` | use a screens package built on a PC (`node infra/native/pack-web.mjs`), for when GitHub is unreachable |
| `--build-screens` | build the screens on this server (needs a CPU with AVX2) |

If the new version doesn't answer its health check, `deploy.sh` puts the previous version back by itself, then stops with `See: journalctl -u pahuna -n 80 --no-pager`.

### 2.8 First deploy of the website

Nothing to do: `deploy.sh` (2.7) puts the website in place the first time, and again whenever its files change. It packs it on the server (`node infra/site/pack.mjs`, a copy of files with no build tools) and runs `site-update.sh`. To put a package from a PC in place by hand: `/opt/pahuna/app/infra/native/site-update.sh /tmp/pahuna-website.tar.gz`.

### 2.9 Settings (WhatsApp, email)

```bash
sudo nano /etc/pahuna/pahuna.env
```

This opens the settings file. Write one `KEY=value` per line, with no quotes. Fill in:
- the WhatsApp values (`WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, `WHATSAPP_TEMPLATE`, `WHATSAPP_TEMPLATE_LANG`, `CYNATECH_WHATSAPP`);
- email, if you use it (`SMTP_URL`, `SMTP_FROM`).

What each one means is in section 4. Save with Ctrl+O, Enter, Ctrl+X. Then:

```bash
sudo systemctl restart pahuna
```

Test WhatsApp (as in [deploy-cynatech-server.md](deploy-cynatech-server.md) step 9):

```bash
cd /opt/pahuna/current
sudo -u pahuna bash -c 'set -a; . /etc/pahuna/pahuna.env; set +a; node scripts/whatsapp-test.mjs'
```

Expected: the team's phone gets "Pahuna test message…". If it doesn't arrive, the command says why. It never prints the token.

### 2.10 The first Cynatech console user

```bash
cd /opt/pahuna/current
sudo -u postgres env DATABASE_OWNER_URL="$(cat /etc/pahuna/owner-url)" \
  node node_modules/@pahuna/db/dist/cli/platform.js add <you@cynatech.in> "<Your Name>" admin
```

This creates a console account with the role `admin`; the other roles are `support` and `sales`.

Expected output, **shown only once**:
- `Console account (admin) for ...`;
- `password: ...`;
- `authenticator secret: ...`;
- an `otpauth://` link.

Add the secret to Google Authenticator or Microsoft Authenticator. Sign in at `https://admin.cynatech.in` and change the password.

Then add a **second admin** from **Console users**, so the business never depends on one phone.

To switch an account off later:

```bash
sudo -u postgres env DATABASE_OWNER_URL="$(cat /etc/pahuna/owner-url)" \
  node node_modules/@pahuna/db/dist/cli/platform.js disable <email>
```

### 2.11 Backups (before the first real hotel)

From [deploy-cynatech-server.md](deploy-cynatech-server.md) step 11.

**On your PC**, once, make the backup key pair (needs the `age` tool on Windows):

```
age-keygen -o D:\secure\pahuna-backup.key
```

It prints `Public key: age1...`. Copy that **public** line. The file itself is the private key: it never goes to the server.

> As of 2026-11-24 there is **no** `pahuna-backup.key` in `D:\secure`, so nightly backups are not running yet.

On the server:

```bash
sudo nano /etc/pahuna/pahuna.env
```

Set `BACKUP_AGE_RECIPIENT=age1...`. Then run one backup by hand:

```bash
sudo /opt/pahuna/app/infra/native/backup.sh
```

Expected: `... pahuna backup ok: pahuna-<date>.dump.age <size> KB sha256=..., LOCAL ONLY: no off-site copy configured ...`.

Then add the nightly job:

```bash
sudo crontab -e
```

Add this line (02:30 every night), then save:

```
30 2 * * * /opt/pahuna/app/infra/native/backup.sh >> /var/log/pahuna-backup.log 2>&1
```

**Off-site copy: not set up yet.** Set `BACKUP_OFFSITE` (an rclone `remote:path`) or `BACKUP_OFFSITE_CMD` (any command that takes the file as `$1`) before real hotels move in. One server is not a backup. The rclone steps are in [deploy.md](deploy.md) step 8.

### 2.12 Checks that it works

On the server:

```bash
systemctl status pahuna --no-pager | head -5
curl -s http://127.0.0.1:3000/api/health
systemctl status caddy --no-pager | head -5
```

Expected: both services show `active (running)`, and the health check returns `{"ok":true,...}`.

From your **phone on 4G** (not the office Wi-Fi, because many routers don't loop back):

| Open | Expect |
|---|---|
| `https://pahuna.cynatech.in` | the website, with a padlock |
| `https://pahuna.cynatech.in/demo/?tour` | the clickable demo |
| `https://api.cynatech.in/api/health` | `{"ok":true,...}` |
| `https://admin.cynatech.in` | the console's sign-in page |
| `https://<hotel>.cynatech.in` | that hotel's sign-in page. The first visit takes a few seconds while its certificate is issued. |

Behind HAProxy with `--proxy-from`, also check that visitor addresses are real. Open the website from your phone, then:

```bash
sudo tail -n 3 /var/log/caddy/pahuna-website.log | grep -o '"remote_ip":"[^"]*"'
```

Expected: your phone's public address, not the HAProxy address. HAProxy itself needs `send-proxy-v2` on both Pahuna backends; see "Real visitor addresses" in [deploy-cynatech-server.md](deploy-cynatech-server.md).

### 2.13 Updates later

Changes go to `staging` first, then to `main` (the server follows `main`). Whatever changed (the screens, the API, the scripts or the website), the update is the same:

```bash
cd /opt/pahuna/app && git pull
```

The pull hook (2.7) then deploys: it gets the screens from GitHub, builds, backs up, migrates, restarts, and updates the website if it changed. It ends with `running <commit>: {"ok":true,...}`. If `git pull` says `Already up to date.`, nothing is deployed. To deploy again anyway, run `infra/native/deploy.sh`.

---

## 3. Moving to another server

**The plan in one line:** set up the new server completely, stop the old one, copy the database and the keys, restore, switch the traffic, check, and keep the old server untouched for a while in case you need to go back.

**Downtime:** from step M3 (stop the old service) until step M8 (switch). Plan it at night. During that time:
- cloud hotels can't work;
- offline hotels keep working (they retry sync later);
- the website stays up on the old server.

> There is **no restore script for this (non-Docker) setup**. `infra/scripts/restore.sh` is for the Docker setup only and won't work here. The restore below is done by hand, following what that script does.

### What must move

| Item | Old server | Needed on the new server? |
|---|---|---|
| The database | PostgreSQL database `pahuna` | **Yes**: the backup in M4 |
| Guest ID master key | `/etc/pahuna/secrets/id.key` (copy: `D:\secure\pahuna-id.key`) | **Yes, the same file.** A new one makes all passports and ID photos unreadable. |
| Licence private key | `/etc/pahuna/secrets/licence.pem` (copy: `D:\secure\pahuna-licence-private.pem`) | **Yes, the same key**, from `D:\secure` |
| UIDAI certificate(s) | `/etc/pahuna/secrets/uidai/` | Yes, if there are any (`AADHAAR_QR_CERT_FILE`) |
| Settings | `/etc/pahuna/pahuna.env` | **The values**: WhatsApp, SMTP, `BACKUP_*`. Not `DATABASE_URL`: the new server makes its own. |
| Caddy settings | `/etc/caddy/Caddyfile` and `/etc/caddy/sites/*.caddy` | No. They come from git and `install.sh` (`--proxy-from`). Keep the old one only for reference. |
| Website files | `/var/www/pahuna-website` | No. Install the package again (`site-update.sh`). |
| Uploaded files and ID photos | — | Nothing to copy. The service writes **nothing** on disk: ID photos (encrypted), logos (stored as links) and everything else are in the database. |
| Old backups | `/var/backups/pahuna` | Optional; keep them somewhere. |
| Root's crontab line (nightly backup) | `sudo crontab -l` | Yes: add it again (2.11) |
| GitHub deploy key | `~/.ssh/pahuna_deploy` | No. Make a new one on the new server (2.4) and delete the old one on GitHub at the end. |
| HTTPS certificates | Caddy's own storage | No. Caddy requests new ones by itself. |

### M1. Prepare the new server (old one still running)

On the new server, do 2.1 to 2.5, **except 2.5a**:
- git;
- the licence key;
- `install.sh`, with `--proxy-from` if it sits behind HAProxy.

**Don't** run `deploy.sh` yet. The database must be restored into an empty database first.

Also copy the settings values across: open `/etc/pahuna/pahuna.env` on both servers with `sudo nano`, and type the WhatsApp, SMTP and `BACKUP_*` values into the new one. Leave the new `DATABASE_URL` line as it is.

On your PC, build both packages (2.6) from the same `main`. Copy them to the new server's `/tmp/`.

Check which version the old server runs:

```bash
cat /opt/pahuna/current/COMMIT
```

This prints the full commit id. The new server must run the **same commit or a newer one**; migrations only add, so newer is fine. Never older.

### M2. Put the OLD guest ID key on the new server

`install.sh` made a new `id.key` on the new server. Replace it with the old one before anything is encrypted.

**On your PC:**

```
scp -P <ssh-port> D:\secure\pahuna-id.key <user>@<new-server-ip>:/tmp/id.key
```

If `D:\secure\pahuna-id.key` doesn't exist yet (see section 4), take it from the old server first, as in 2.5a.

On the **new** server:

```bash
sudo install -o root -g pahuna -m 440 /tmp/id.key /etc/pahuna/secrets/id.key
shred -u /tmp/id.key
sudo ls -l /etc/pahuna/secrets/
```

This replaces the key with the old one, with the right owner and permissions, and deletes the temporary copy. Expected: `id.key` and `licence.pem`, both `-r--r----- root pahuna`.

If there were UIDAI certificates, copy them into `/etc/pahuna/secrets/uidai/` the same way.

### M3. Stop the old service (downtime starts)

On the **old** server:

```bash
sudo systemctl stop pahuna
systemctl is-active pahuna
```

Expected: `inactive`. Nothing can change the database from now on.

### M4. Back up the old database

**Way A (preferred): the encrypted backup.** This needs `BACKUP_AGE_RECIPIENT` set (2.11).

```bash
sudo /opt/pahuna/app/infra/native/backup.sh
ls -l /var/backups/pahuna/daily | tail -2
```

Expected: `backup ok: pahuna-<date>.dump.age ...`, and the newest file listed.

**Way B: a plain dump, only if backups were never set up.** It is **not encrypted**: it holds guest names and phone numbers. Copy it straight across and shred it afterwards.

```bash
PGPORT="$(sed -n 's/.*[?&]port=\([0-9]*\).*/\1/p' /etc/pahuna/owner-url)"
cd / && sudo -u postgres pg_dump -p "$PGPORT" -d pahuna -Fc > /tmp/pahuna-move.dump
ls -lh /tmp/pahuna-move.dump
```

This reads the database port the way `backup.sh` does, then writes the whole database in PostgreSQL's custom format, the same format `backup.sh` uses. Expected: a file of more than 10 KB.

### M5. Copy the backup across

Through your PC, because the two servers may not reach each other directly.

**On your PC** (make an empty folder `D:\move` first; never inside the project folder, so it can't be committed):

```
scp -P <old-ssh-port> <user>@<old-server-ip>:/var/backups/pahuna/daily/<pahuna-DATE.dump.age> D:\move\
scp -P <new-ssh-port> D:\move\<pahuna-DATE.dump.age> <user>@<new-server-ip>:/tmp/
```

If `scp` says "Permission denied" on the first command, the backup folder is root-only. On the old server, first run:

```bash
sudo install -m 600 -o $USER /var/backups/pahuna/daily/<pahuna-DATE.dump.age> /tmp/
```

Then copy from `/tmp/` instead.

For Way B, copy `/tmp/pahuna-move.dump` the same way. Afterwards:
- run `shred -u /tmp/pahuna-move.dump` on both servers;
- delete it from `D:\move`.

For Way A, the backup's private key goes to the new server **only for the restore**, and into memory (`/dev/shm`), never onto the disk. **On your PC:**

```
scp -P <new-ssh-port> D:\secure\pahuna-backup.key <user>@<new-server-ip>:/dev/shm/
```

### M6. Restore on the new server

On the **new** server. The database `pahuna` must be **empty**: `install.sh` created it, and `deploy.sh` has not run yet.

```bash
PGPORT="$(sed -n 's/.*[?&]port=\([0-9]*\).*/\1/p' /etc/pahuna/owner-url)"
cd / && sudo -u postgres psql -p "$PGPORT" -d pahuna -Atc "select count(*) from pg_tables where schemaname='public'"
```

This counts tables in the new database. Expected: `0`. If it is not `0`, stop and read "If the new database is not empty" below.

Way A (encrypted backup):

```bash
cd / && age -d -i /dev/shm/pahuna-backup.key /tmp/<pahuna-DATE.dump.age> | sudo -u postgres pg_restore -p "$PGPORT" -d pahuna --exit-on-error
rm /dev/shm/pahuna-backup.key
```

This decrypts the backup in memory and loads it into the database, then removes the private key from the server. Expected: no output when it works. Any error stops it.

Way B (plain dump):

```bash
cd / && sudo -u postgres pg_restore -p "$PGPORT" -d pahuna --exit-on-error < /tmp/pahuna-move.dump
shred -u /tmp/pahuna-move.dump
```

**Check the restore.** These are the same checks `infra/scripts/restore.sh` makes:

```bash
cd / && sudo -u postgres psql -p "$PGPORT" -d pahuna -c "select count(*) as hotels from property" \
  -c "select count(*) as invoices from document" \
  -c "select max(name) as latest_migration from schema_migration" \
  -c "select slug, verify_audit_chain(id) from property where verify_audit_chain(id) is not null"
```

Expected:
- the same number of hotels and invoices as on the old server;
- the latest migration, for example `0027_demo_leads.sql`;
- **0 rows** in the last query. 0 rows means every hotel's audit log is intact. Any row means that backup is damaged: don't use it.

### M7. Start Pahuna on the new server and test it privately

```bash
cd /opt/pahuna/app
infra/native/deploy.sh
```

This builds, applies any newer migrations, starts the service, and installs the website. Expected:
- `running <commit>: {"ok":true,...}`;
- `website serving <time>`.

Test the new server **before** the switch, by asking it directly. Run this on the new server:

```bash
curl -s --resolve api.cynatech.in:443:127.0.0.1 -k https://api.cynatech.in/api/health
```

This asks Caddy on this server for the health page. `-k` because the certificate can't be issued until the switch. Expected: `{"ok":true,...}`.

### M8. Switch the traffic

**Behind HAProxy (as today).** On the Proxmox host, change the address in **both** Pahuna backends (`pahuna_http` and `pahuna_https`) from the old VM to the new one. Leave `send-proxy-v2`, if it is there, and leave CallMatrix's backends alone.

```bash
cp /etc/haproxy/haproxy.cfg /etc/haproxy/haproxy.cfg.before-move-$(date +%Y%m%d-%H%M%S)
nano /etc/haproxy/haproxy.cfg
haproxy -c -f /etc/haproxy/haproxy.cfg && systemctl reload haproxy
```

This saves a copy of the settings, opens them for editing, then checks and reloads HAProxy. Expected: `Configuration file is valid`, and no error from the reload.

For example, `server pahuna 192.168.29.211:443 check send-proxy-v2` becomes `server pahuna <new-vm-ip>:443 check send-proxy-v2`. Do the same for the `:80` line.

**Without HAProxy (the new server has its own public IP).** In Hostinger, change the `*` and `pahuna` A records to the new IP (2.2). It takes effect within the TTL (5 minutes at 300).

### M9. Verify

Do every check in 2.12 from a phone on 4G. Also:
- sign in to the console and open a hotel's **Licence and PC** page;
- sign in to one cloud hotel and open an invoice and a guest with a passport. If the passport number shows, the ID key is right;
- run `pahuna-local sync` on an offline PC (section 5), or wait for its next sync, and check it in the console's fleet view.

Then set up the nightly backup on the new server (2.11: `crontab` line and a manual `backup.sh` run).

### M10. Rollback (if something is wrong)

**Within the first hour, before real work happens on the new server:**
1. Point HAProxy (or DNS) back to the old server.
2. On the **old** server, start the service again:

```bash
sudo systemctl start pahuna
curl -s http://127.0.0.1:3000/api/health
```

Expected: `{"ok":true,...}`. The old server's database was never changed after M3, so it is exactly as it was.

> ⚠️ Anything saved on the **new** server after the switch (bookings, bills) is **not** on the old one. If you roll back after real work, those entries must be typed in again. That is why you decide quickly.

### M11. Decommission the old server (after 1–2 weeks)

Wait until the new server has run normally and made at least one off-site backup. Then on the **old** server:

```bash
sudo systemctl disable --now pahuna
sudo crontab -l
sudo crontab -e
```

This stops the old service for good. The last two commands show root's crontab, then open it so you can delete the backup line. Otherwise the old server keeps making backups of an old database.

Then:
- On GitHub → **Settings → Deploy keys**, delete the old server's key.
- ⚠️ **DESTRUCTIVE, only when you are sure:** wipe the old server's secrets, so the disk can't leak them later.

```bash
sudo shred -u /etc/pahuna/secrets/id.key /etc/pahuna/secrets/licence.pem
```

  This permanently deletes the old server's copies of both keys. **First check that `D:\secure` and your two offline copies have both keys.**
- Delete the VM or wipe its disk in Proxmox. Before you do, keep the last backup files from `/var/backups/pahuna` somewhere safe.

### If the new database is not empty

This happens if `deploy.sh` ran before the restore: the tables were created empty.

⚠️ **DESTRUCTIVE: only on the NEW server, and only if it holds no real data yet.** This deletes the whole database `pahuna` and creates an empty one:

```bash
sudo systemctl stop pahuna
PGPORT="$(sed -n 's/.*[?&]port=\([0-9]*\).*/\1/p' /etc/pahuna/owner-url)"
cd / && sudo -u postgres dropdb -p "$PGPORT" pahuna
cd / && sudo -u postgres createdb -p "$PGPORT" pahuna
```

Then go back to M6. Never run this on the old server, or on any server where hotels have worked.

---

## 4. Keys and secrets

### First: back up `D:\secure`

`D:\secure` on the development PC holds Cynatech's most important keys. On 2026-11-24 it contained:

```
pahuna-android-signing.properties
pahuna-android-upload.jks
pahuna-licence-private.pem
pahuna-licence-private.pem.pub
pahuna-release.pem
pahuna-release.pem.pub
```

**Missing, and needed:**
- `pahuna-id.key`: the cloud's guest ID key. Copy it there as soon as the cloud is installed (2.5a).
- `pahuna-backup.key`: the backup key. Make it with `age-keygen` (2.11).

**Rules:**
- Copy the whole of `D:\secure` to **two safe offline places**, for example two USB drives (one in the office safe, one at home) or one USB drive plus a password manager. Do it again every time a file is added.
- **Never** put these files in git, email, WhatsApp, cloud drives that aren't encrypted, or screenshots.
- **Losing `id.key` means every encrypted passport number, Form C detail and ID photo is unreadable forever.** Nobody can recover it, not Cynatech, and not any tool.
- If the PC dies and there is no copy of the licence and release keys, no offline PC can activate, renew, or accept an update.

### The table

"Never sees it" applies to everyone not named. Hotel owners and staff never see any of these.

| Name | Where it lives | What it does | What breaks if lost | Can be made again? | Who must never see it |
|---|---|---|---|---|---|
| **Licence private key** | `D:\secure\pahuna-licence-private.pem`; on the server `/etc/pahuna/secrets/licence.pem`, given to the API as `LICENCE_PRIVATE_KEY_FILE` → `LICENCE_PRIVATE_KEY` (by `start.sh`) | Signs every offline licence (activation and renewal) | Offline PCs can't activate or renew. After 60 days + 30 days' grace they become view-only. | **No, not in practice.** A new key needs a new offline build for everyone, and every PC reinstalled and reactivated. | Everyone except the Cynatech owner. It is never on a hotel PC or the demo. |
| Licence public key | `D:\secure\pahuna-licence-private.pem.pub`; **baked into every offline build** (`PAHUNA_LICENCE_PUBLIC_KEY_FILE` when packaging) | Lets each PC check that the licence is really from Cynatech | Nothing; it can be made again from the private key (`install.sh` prints it) | Yes, from the private key | Not secret |
| **Release signing key** | `D:\secure\pahuna-release.pem`, **only on the build PC** (`PAHUNA_RELEASE_KEY_FILE` when packaging) | Signs `manifest.json` (the list of program files `pahuna.exe` checks at every start; its hash is the "fingerprint") and `pahuna-update.json` (USB updates) | No update that existing PCs accept: `pahuna-local update` refuses anything not signed with this key. Each PC would need a manual reinstall with a new build. | **No** (a new key breaks updates for every installed PC) | Everyone. If it leaks, someone can sign a fake update that hotel PCs will install. |
| Release public key | `D:\secure\pahuna-release.pem.pub`; baked into builds (worked out from the private key while packaging) | Lets PCs check updates and program files | Nothing | Yes | Not secret |
| **Android upload keystore** | `D:\secure\pahuna-android-upload.jks` | Signs the Android APK and AAB | No updates to the installed app under the same name. With Play App Signing, Google can reset an upload key; for directly installed APKs, users must uninstall and reinstall. Which applies depends on the Play Console setup, which is **not in the repo**. | Only with Google's reset | Everyone |
| Android signing settings | `D:\secure\pahuna-android-signing.properties` (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`), used through `PAHUNA_ANDROID_SIGNING` | Holds the keystore's passwords | Can't sign with the keystore | Only if you remember the passwords | Everyone |
| **Guest ID master key** | Cloud: `/etc/pahuna/secrets/id.key` (`ID_KEY_FILE`); a copy should be in `D:\secure\pahuna-id.key` (**not there yet**). Offline PC: `C:\ProgramData\Pahuna\id.key`, and a copy next to its backups. | 32 random bytes. It seals each hotel's data key (`data_key.wrapped`, with `kek_id`). That key seals passport numbers and Form C details, and each ID photo's own key (`id_image.wrapped_key`). | **All encrypted guest ID data is unreadable forever**, including in every backup. The desk still works, but passports and ID photos answer 503. | **No.** A new key only works for new guests. | Everyone. Keep it apart from the database backups. |
| **Backup private key** (age) | `D:\secure\pahuna-backup.key` (**not made yet**) | Decrypts the nightly backups. The server has only the public half, so it can't read its own backups. | Every backup is unreadable. Make a new pair for future backups; the old ones are lost. | A new pair, yes; the old backups, no | Everyone. It goes on a server only during a restore, in `/dev/shm`, and is deleted straight after. |
| `BACKUP_AGE_RECIPIENT` | `/etc/pahuna/pahuna.env` | The backup key's **public** half (`age1...`) | Backups stop with an error | Yes, from the private key | Not secret |
| `BACKUP_OFFSITE` / `BACKUP_OFFSITE_CMD` and the rclone settings | `/etc/pahuna/pahuna.env`; rclone's own config file | Off-site copy of each backup | No off-site copy | Yes | Everyone (the rclone settings hold cloud storage credentials). **Not set up yet.** |
| `DATABASE_URL` (password of the role `pahuna_app`) | `/etc/pahuna/pahuna.env` | The API connects as `pahuna_app`. This role has no DELETE, can't bypass row-level security, and can't create roles. | The API can't connect | **Yes**: run `sudo infra/native/install.sh` again (it reads the password from the file and sets it), or set a new one by hand and edit the file. | Everyone |
| Database owner (`postgres`) | No password: `/etc/pahuna/owner-url` says "local socket, user postgres" | Migrations, backups, `platform.js` | — | — | Only someone with `sudo` on the server can use it |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, `WHATSAPP_TEMPLATE`, `WHATSAPP_TEMPLATE_LANG` | `/etc/pahuna/pahuna.env` | Sends invites, day-end summaries and alerts by WhatsApp | No WhatsApp messages | Yes, in Meta (a new system-user token) | Everyone (the token can send messages as Cynatech) |
| `CYNATECH_WHATSAPP` | `/etc/pahuna/pahuna.env` | The team's number for owners' "forgot password" requests | Those requests reach only the console | Yes | Not secret |
| `SMTP_URL` (holds the email password) and `SMTP_FROM` | `/etc/pahuna/pahuna.env` | Sends email (invoices by email) | No email | Yes, at the mail provider | Everyone |
| `AADHAAR_QR_CERT_FILE` | the file in `/etc/pahuna/secrets/uidai/` | UIDAI's **public** certificate for checking Aadhaar Secure QR signatures | Scans show "signature not checked" | Yes (download it again) | Not secret. **Not set up yet.** |
| `BASE_DOMAINS`, `APP_ORIGIN_TEMPLATE`, `COOKIE_SECURE`, `SESSION_HOURS`, `INVITE_HOURS` | `/etc/pahuna/pahuna.env` | Domain and session settings | — | Yes | Not secret |
| `PORT`, `HOST`, `WEB_ROOT`, `NODE_ENV`, `ID_KEY_FILE`, `LICENCE_PRIVATE_KEY_FILE` | set in `pahuna.service` | Where the service listens, and where its files and keys are | — | From git | Not secret (they are paths) |
| `FIXED_SITE`, `DEMO_MODE`, `ID_KEY`, `LICENCE_PRIVATE_KEY` | Not used on the cloud server. `FIXED_SITE` is for the offline PC, `DEMO_MODE` for the Docker demo. `ID_KEY` and `LICENCE_PRIVATE_KEY` are the "value instead of file" forms. | — | — | — | — |
| **Session, cookie or JWT secret** | **None exists.** Sign-ins are random tokens stored only as hashes in the database (`session`, `platform_session`). Invite, reset, support and hub tokens and activation keys are stored as SHA-256 hashes too. | — | Nothing to back up; they move with the database | — | — |
| Console passwords and authenticator secrets | Shown once by `platform.js` or the console; stored as a hash and a secret in `platform_user` | Cynatech staff sign-in | Make a new account or reset | Yes | Everyone but that person |
| Server SSH login (`pankaj`) and the Proxmox and HAProxy root login | Your password manager | Getting into the servers | Locked out | Through the Proxmox console | Everyone |
| GitHub deploy key | `~/.ssh/pahuna_deploy` on the server (public half on GitHub, read-only) | The server pulls the code | `git pull` fails | Yes (2.4) | Everyone |
| Hostinger account | Your password manager | DNS for `cynatech.in` | Whoever controls DNS controls every address | Through Hostinger support | Everyone |
| Code-signing certificate (`PAHUNA_SIGN_PFX`, `PAHUNA_SIGN_PASSWORD`) | — | Would code-sign `pahuna.exe` and the Setup | — | — | **Not set up yet (D-32).** |
| `CLOUDFLARE_API_TOKEN`, `TUNNEL_TOKEN`, `POSTGRES_PASSWORD`, `PAHUNA_APP_PASSWORD` | `.env` of the **Docker** setup only | — | — | — | Not used on the current server |
| On each offline PC: `settings.json` (local database passwords), `device.key` (signs renewals), `licence.json` | `C:\ProgramData\Pahuna\` | Belong to that one PC | If the PC dies, issue a new activation key: Console → the client → Licence and PC | Yes, through a new key | They never leave the PC |

---

## 5. Offline (Windows) edition

The offline edition is one installer, `Pahuna-Setup-<version>.exe`. It installs:
- `pahuna.exe`, the whole app with its own PostgreSQL;
- a start-at-boot task;
- a firewall rule for port 8080 (private networks only).

Data lives in `C:\ProgramData\Pahuna`. Details: [apps/offline/README.md](../apps/offline/README.md).

The current version is **1.3.0** (`apps/offline/package.json`).

### 5.1 Build the installer (on your PC)

You need, once: [Inno Setup 6](https://jrsoftware.org/isinfo.php) (without it you get the program folder but no `Setup.exe`).

In PowerShell, in the project folder:

```
git checkout main
git pull
npx pnpm@10.34.9 install
npx pnpm@10.34.9 build
$env:PAHUNA_LICENCE_PUBLIC_KEY_FILE="D:/secure/pahuna-licence-private.pem.pub"
$env:PAHUNA_RELEASE_KEY_FILE="D:/secure/pahuna-release.pem"
npx pnpm@10.34.9 --filter @pahuna/offline package
```

The `$env:` lines tell the packager where the keys are. It **reads** them; it never copies the private keys into the build.

Expected at the end:
- `Packaged Pahuna 1.1.0: <n> files in ...\apps\offline\release\Pahuna`;
- **`Build fingerprint for Pahuna Admin → Releases (version 1.1.0): <64 hex characters>`**: write this down;
- `USB update: copy Pahuna-Setup-1.3.0.exe and pahuna-update.json to the root of a USB drive.`;
- `Not code-signed (D-32): Windows will say "unknown publisher".`

What you get, in `apps\offline\release\`:
- `Pahuna-Setup-1.3.0.exe`: the installer, about 185 MB unpacked;
- `pahuna-update.json`: the signed description that USB updates check;
- `Pahuna\`: the unpacked program folder.

Check the build before you hand it out:

```
apps\offline\release\Pahuna\pahuna.exe verify
```

Expected: `Program files OK: Pahuna 1.1.0, <n> files match Cynatech's signed list.`

**Use the same keys every time.** A build made with other keys won't activate against the cloud, and installed PCs won't accept it as an update.

### 5.2 Register the fingerprint (Console → Releases)

In `https://admin.cynatech.in` → **Releases → Add**:
- the version, for example `1.1.0`;
- the fingerprint printed by the build.

Until you add it, every PC on that build raises an "Unknown build" alert.

| Version | Fingerprint |
|---|---|
| 1.0.0 | `3667b5db9ca4c973a1af9f7af25cd3d5d28b0ede2a7cfce32ed533907338071d` (from [deploy-cynatech-server.md](deploy-cynatech-server.md)) |
| 1.1.0 | `9dc20972808dca5195f5f253c354fb91d2bab3860a63d85077eed8dba4783ca2`. This comes from the 1.1.0 build notes (files in `D:\Pahuna-release-1.1.0`), not from the repo; compare it with what the build printed. |
| 1.2.1 | `c0116b0b54bfda7c44dda8f5dd0f9e100c22eeb33a1b3af4191b04c06d84b0b8` (built 2026-12-16; installer SHA-256 `afe34d70671068b14157b2b7dd7463cee43fd7dbf81317c2084f5b4e493bb020`, files in `D:\Pahuna-release-1.2.1`). |
| 1.2.2 | `b48b003e9ae4bee76f60e325a7a88d937c12ae180d60ccb9009dddfc06402d08` (built 2026-12-16; installer SHA-256 `e870d19e686750f7e1f5567c60d4767c85dec465ac1711d1ccb0b71f049d0e45`, files in `D:\Pahuna-release-1.2.2`). |
| 1.2.3 | `25ce0a5124e8371923c1d8aec84123c9ff39f2835e6f166df7ae8203c0d4b950` (built 2026-12-16; installer SHA-256 `212a10f3b966f709dbb7046371600d4864a3bb52966b50eceb9c6750d58e84e5`, files in `D:\Pahuna-release-1.2.3`). |
| 1.2.4 | `3f0c11a077f1f925953de0af300ffa4d65094ba8fe03b37dce921c37cd404325` (built 2026-12-18; installer SHA-256 `6c793bc0b3057a5b162b98e61d37c808ccbeef3492b22d0adc1ae8b522ac9cc1`, files in `D:\Pahuna-release-1.2.4`). |
| 1.3.0 | `d561ad4fb8be366aedcbecac8ed0b86e6a8dc2d73d92400d1149642350ceb8e9` (built 2026-12-19; installer SHA-256 `24bfbd3911d6375cbe85cc6e2455e667b23714fd6938e11e7b3678264d28b2cd`, files in `D:\Pahuna-release-1.3.0`). |
| 1.4.0 | `83a0597c74193bf4fba8ebd398018229e0d46b2c476efe0a0213779bb64c602d` (built 2026-12-19; installer SHA-256 `2b04cd58ca28d289bbb6cb2e3a6a2c02ad76cf89fcdcc8001fde84c797fae9ea`, files in `D:\Pahuna-release-1.4.0`). |
| 1.2.0 | `442ed3028246c2a4bdb505ea66655c018f554d2b32b38b8f12cf81a2a30bb6df` (built 2026-12-15; installer SHA-256 `f167ee842bc4e625d83428c75e8dddad7b625a6dab79e3d8eac93de90a8cc798`, files in `D:\Pahuna-release-1.2.0`). |

A rebuilt `.exe` has a **different** fingerprint, even with the same version number. Register each build you hand out.

### 5.3 Install on a hotel PC

**Before you go to the hotel:**
1. In the console: **Clients → New client**, choose the offline edition, and copy the **activation key** (`PHN-XXXX-XXXX-XXXX-XXXX`). It is shown once.
2. Check that `https://api.cynatech.in/api/health` answers. **Activation needs the cloud live.**

**At the hotel:**
1. Choose **one main computer**. It keeps the hotel's data and needs Windows 10 or 11, 64-bit, an Intel i3 or better, 8 GB RAM and an SSD. It needs internet **once**.
2. Run `Pahuna-Setup-1.3.0.exe`. Windows says "unknown publisher" because the build isn't code-signed yet (D-32): click **More info → Run anyway**.
3. The installer asks **"What is this computer for?"**. Choose **Main computer**.
   - If the PC doesn't have Microsoft's Visual C++ runtime, the installer adds it by itself. It is inside the installer, so no internet is needed for this.
4. Type the activation key when the installer asks. The installer activates, starts Pahuna and opens `http://localhost:8080`.
4. The owner signs in with their registered email and password. If they never opened the cloud invite, activation asks them to choose a password for this PC.
5. Set a second backup copy to a USB drive or second disk. In **Command Prompt**:

```
"C:\Program Files\Pahuna\pahuna.exe" backup-copy E:\PahunaBackups
"C:\Program Files\Pahuna\pahuna.exe" status
```

The first command makes every nightly backup, and the ID key, also go to that drive. `status` shows the licence, the last backup, the second copy, the last sync and how many changes are waiting.

> **About the command name:** the guides write `pahuna-local <command>`. On a hotel PC, that command is `"C:\Program Files\Pahuna\pahuna.exe" <command>`. The installer doesn't add a `pahuna-local` shortcut.

Phones on the hotel Wi-Fi open `http://<PC's IP>:8080`, or use the Android app (section 6).

**Other computers at the hotel (reception, restaurant counter, office): counter computers.**
1. On the main computer, find its address. It is in **Admin → Staff & access → Pair phone**, or run `ipconfig` and take the IPv4 address. Add `:8080`, for example `192.168.1.20:8080`.
2. On the other computer, run the same `Pahuna-Setup-1.2.3.exe`, choose **Counter computer**, and type that address.
3. It gets a **Pahuna** shortcut on the desktop and in Start. Nothing runs on it and it holds no data: it opens Pahuna from the main computer. No activation key is needed.

**32-bit Windows.** A 32-bit PC can only be a counter computer. The installer offers just that, with a note, instead of an error. The hotel's database (PostgreSQL) has no 32-bit Windows version. To make an old PC the main computer, check **Settings → System → About → System type**:
- **"32-bit operating system, x64-based processor"**: the PC can run 64-bit Windows. Reinstall Windows 10 or 11 64-bit (the same licence works), then install Pahuna as the main computer.
- **"x86-based processor"**: the PC is too old to be the main computer. Use it as a counter computer.

Main computers need Windows 10 or 11. Older Windows gets a plain message from the installer.

### 5.4 Update hotel PCs over the internet (1.3.0 and later)

Every offline PC on 1.3.0 or later can update itself, but **only when the owner clicks Update now**. Nothing installs by itself.

1. Build the new version (5.1) and register its fingerprint in Console → Releases (5.2), as usual.
2. Upload the installer to the website server's download folder (from your PC, in **Command Prompt**):

```
scp apps\offline\release\Pahuna-Setup-<version>.exe root@<website server>:/var/www/pahuna-downloads/
```

   Check it opens: `https://pahuna.cynatech.in/downloads/Pahuna-Setup-<version>.exe` starts a download.
3. In **Console → Releases**, find the version and click **Offer to customers**. Paste the whole of `apps\offline\release\pahuna-update.json`, the address from step 2, and one or two lines of what's new (English, and Hindi if you can). Click **Offer to customers**.
4. Within a few minutes each online PC downloads it in the background. The owner sees **Pahuna <version> is ready — Update now** on the dashboard. When they click it: a backup is taken, Pahuna stops for about 2 minutes on every screen, installs, and starts again. The screens reload by themselves.
5. Watch **Releases**: the number of PCs on the new version goes up as owners update. A PC whose install didn't finish shows the owner **Try again** (it stays on the old version; the data is safe).
6. To stop offering a version (for example a problem was found), click **Stop offering**. PCs that haven't installed it drop the offer at their next sync.

PCs on 1.2.5 or older don't have this yet: update them once by USB (5.5) to 1.3.0, and online after that.

### 5.5 Update a hotel PC by USB

1. On your PC, copy `Pahuna-Setup-<version>.exe` and `pahuna-update.json` from `apps\offline\release\` to the **root** of a USB drive (for example `E:\`).
2. Register the new fingerprint in Console → Releases (5.2) **first**.
3. On the hotel PC, plug in the drive and open **Command Prompt as administrator**. Run:

```
"C:\Program Files\Pahuna\pahuna.exe" update E:\
```

This checks that the update is signed by Cynatech and is newer, then runs the installer. Expected: `Installing Pahuna <version>. Pahuna stops for a minute and starts again by itself; the hotel's data is kept.` It refuses anything not signed with the release key, or not newer than what is installed.

4. Check:

```
"C:\Program Files\Pahuna\pahuna.exe" verify
```

Expected: `Program files OK: Pahuna <version>, <n> files match Cynatech's signed list.`

If it says `Program files do NOT match Cynatech's signed list`, the program files were changed. Reinstall from a known-good `Setup.exe`, and check the console's alerts.

### 5.5 Other offline commands

All of these are run as `"C:\Program Files\Pahuna\pahuna.exe" <command>`:

| Command | What |
|---|---|
| `status` | licence, last backup, second copy, last sync and waiting changes |
| `sync` | send the hotel's changes to the cloud now (it also runs every 2 minutes when online) |
| `renew` | renew the licence now (it also runs by itself when online) |
| `backup` | make a backup now (one is also made automatically every night; the newest 14 are kept in `C:\ProgramData\Pahuna\backups`) |
| `restore <file>` | ⚠️ **DESTRUCTIVE**: replaces this PC's data with that backup |
| `backup-copy <folder>` or `off` | turn the second copy on or off |
| `activate PHN-...` | activate (the installer does this) |
| `verify` | check the program files against Cynatech's signed list |

**Moving a hotel to a new PC:** Console → the client → **Licence and PC** → new key. The old key is revoked. Install on the new PC with the new key, then restore the hotel's latest backup there with `restore`.

**Owner forgot the PC password:** Console → the client → Licence and PC → **PC reset code**.

**Code signing: not done yet (D-32).** When a certificate is bought, set `PAHUNA_SIGN_PFX` and `PAHUNA_SIGN_PASSWORD` before packaging. Keep the `.pfx` in `D:\secure`.

---

## 6. Android and iOS apps

**The phone app is only a shell.** Its first screen finds the hotel's Pahuna, by scanning the pairing QR or by typing the address, and then loads the **screens from that hotel's own server**:
- `http://<PC IP>:8080` for an offline hotel;
- `https://<hotel>.cynatech.in` for a cloud hotel.

So a new Pahuna version **does not** need a new app. You only rebuild the app when the shell itself changes: icons, permissions, or the first screen in `apps/mobile/www`.

Current app: **1.0.1** (versionCode 2), `in.cynatech.pahuna`. 1.0.0 was built on 2026-11-23; 1.0.1 (2026-12-15) adds the Pahuna icon and splash screen. Icons and splash come from `python design/brand/make-app-icons.py`.

### Build the Android app (on your PC)

**What's in the repo:**
- [apps/mobile](../apps/mobile): the Capacitor project, with the Android project already in `apps/mobile/android`;
- release signing: `apps/mobile/android/app/build.gradle` reads `PAHUNA_ANDROID_SIGNING`, the path to the `.properties` file. Without it, the release is **unsigned**.

**What you need:**
- Android Studio, or the Android SDK plus JDK 21.
- On this PC, the 1.0.0 build used JDK 21 at `%LOCALAPPDATA%\Programs\jdk21\...` and the SDK at `%LOCALAPPDATA%\Android\Sdk`.

```
cd apps/mobile
npx @capacitor/cli@7.4.3 sync
$env:PAHUNA_ANDROID_SIGNING="D:/secure/pahuna-android-signing.properties"
cd android
.\gradlew.bat assembleRelease
.\gradlew.bat bundleRelease
```

| Command | What it does |
|---|---|
| `sync` | copies `www/` and the settings into the Android project ([apps/mobile/README.md](../apps/mobile/README.md)) |
| `$env:...` | tells the build where the signing settings are |
| `assembleRelease` | builds the APK, in `app\build\outputs\apk\release\` |
| `bundleRelease` | builds the Play Store AAB, in `app\build\outputs\bundle\release\` |

> The two `gradlew` commands are Android's standard build commands. They are **not yet written in the repo's docs**; only the signing setting is. If they fail, open `apps/mobile/android` in Android Studio and use **Build → Generate Signed Bundle / APK** with the same keystore.

Before each new store upload, raise `versionCode` (and `versionName`) in `apps/mobile/android/app/build.gradle`.

### iOS

**Not built.** It needs:
- a **Mac** with Xcode;
- an **Apple Developer account** (D-15).

The steps are in [apps/mobile/README.md](../apps/mobile/README.md) (`npx @capacitor/cli@7.4.3 add ios`, and the extra `Info.plist` entries). On iPhones, staff can use Safari meanwhile.

---

## 7. PostgreSQL cheat-sheet

This is for the **cloud** server. An offline PC has its own small database inside `C:\ProgramData\Pahuna\db`; use the app and `pahuna.exe` commands there, not this section.

### 7.1 Connect

```bash
PGPORT="$(sed -n 's/.*[?&]port=\([0-9]*\).*/\1/p' /etc/pahuna/owner-url)"; echo "port $PGPORT"
cd / && sudo -u postgres psql -p "$PGPORT" -d pahuna
```

The first line reads the database port from the file the scripts use. Expected: `port 5432`, or whatever `install.sh` printed. The second opens the database `pahuna` as its owner. You get a `pahuna=#` prompt. `\q` quits.

**Start every session read-only** unless you really mean to change something:

```sql
SET default_transaction_read_only = on;
SET TIME ZONE 'Asia/Kolkata';
```

After the first line, any write is refused for this session. The second makes dates come out in Indian time.

> **Row-level security and the `postgres` user.** Every hotel's rows are protected by row-level security. The rule is "only rows where `property_id = current_property_id()`", and `current_property_id()` reads the setting `app.property_id`. The `postgres` superuser **is not filtered**: it sees every hotel at once, which is what you want for the queries below. Always add `where p.slug = '<hotel>'` when you mean one hotel.

**To see exactly what the app sees for one hotel** (as the restricted role, inside a transaction that is undone):

```sql
BEGIN;
SELECT set_config('app.property_id', (SELECT id::text FROM property WHERE slug = '<hotel>'), true);
SET LOCAL ROLE pahuna_app;
SELECT count(*) FROM stay;          -- only that hotel's rows
ROLLBACK;
```

Without the `set_config` line, `pahuna_app` sees **no rows at all**.

### 7.2 Look around

| Command | Shows |
|---|---|
| `\dt` | all tables |
| `\d property` | the columns of one table |
| `\df verify_audit_chain` | a function |
| `\x auto` | wide rows displayed one field per line |
| `\l` | all databases (`pahuna`, and `pahuna_before_*` / `pahuna_restore_*` if a restore left one) |

**Which migrations are applied:**

```sql
SELECT name, applied_at FROM schema_migration ORDER BY name;
```

Expected: `0001_foundation.sql` … `0027_demo_leads.sql` (there is no 0016). `deploy.sh` applies new ones by itself. **Never edit an applied migration**: the migrator checks each file's hash and refuses.

### 7.3 Useful read-only queries

**Hotels (clients):**

```sql
SELECT slug, name, city, plan, status, mode, trial_ends_at::date, valid_until::date FROM property ORDER BY slug;
```

Here `plan` is rooms/rest/both, `status` is trial/active/suspended, and `mode` is cloud/local (offline).

**Users of the hotels:**

```sql
SELECT p.slug, u.name, u.role, u.status, u.email, u.mobile
FROM app_user u JOIN property p ON p.id = u.property_id
ORDER BY p.slug, u.role, u.name;
```

**Cynatech console users:**

```sql
SELECT email, name, role, active, created_at::date FROM platform_user ORDER BY email;
```

**Today's arrivals:**

```sql
SELECT p.slug, r.number AS room, g.name AS guest, s.arrival, s.departure, s.status
FROM stay s
JOIN booking b ON b.id = s.booking_id
JOIN guest g   ON g.id = b.guest_id
JOIN room r    ON r.id = s.room_id
JOIN property p ON p.id = s.property_id
WHERE s.arrival = current_date AND s.status <> 'cancelled'
ORDER BY p.slug, r.number;
```

For guests in house now, use `WHERE s.status = 'in_house'` instead.

**Invoices for one date:**

```sql
SELECT p.slug, d.number, d.doc_type, d.recipient_name, d.total_paise / 100.0 AS total_rupees
FROM document d JOIN property p ON p.id = d.property_id
WHERE d.doc_date = '2026-11-24'
ORDER BY p.slug, d.number;
```

`doc_type` is `tax_invoice`, `bill_of_supply` or `credit_note`. Money is stored in **paise**, so divide by 100.

**Stock left per item** (the same sum the app uses: all moves added up):

```sql
SELECT p.slug, i.name_en, i.unit,
       coalesce((SELECT sum(m.qty_milli) FROM stock_move m WHERE m.stock_item_id = i.id), 0) / 1000.0 AS left_qty,
       i.low_at_milli / 1000.0 AS running_low_at
FROM stock_item i JOIN property p ON p.id = i.property_id
WHERE i.active
ORDER BY p.slug, i.name_en;
```

**Website enquiries and demo leads:**

```sql
SELECT id, at::date, source, status, name, phone, hotel, city, wants, edition
FROM enquiry ORDER BY at DESC LIMIT 50;
```

`source = 'demo'` means "Opened the demo"; `source = 'site'` is the contact form. Add `WHERE source = 'demo'` to see only demo leads. The console's **Enquiries** shows the same.

**A hotel's audit log (latest 30):**

```sql
SELECT a.at, a.actor_label, a.action, a.entity, a.entity_id
FROM audit_event a JOIN property p ON p.id = a.property_id
WHERE p.slug = '<hotel>'
ORDER BY a.id DESC LIMIT 30;
```

**Check that no audit log was tampered with:**

```sql
SELECT slug, verify_audit_chain(id) FROM property WHERE verify_audit_chain(id) IS NOT NULL;
```

Expected: 0 rows. A row names the first tampered entry.

**Cynatech's console audit:**

```sql
SELECT at, actor_label, action, property_id FROM console_audit ORDER BY id DESC LIMIT 30;
```

**Releases registered:**

```sql
SELECT version, manifest_hash, released_on, added_by FROM known_build ORDER BY added_at DESC;
```

### 7.4 Health of the database

**Database size:**

```sql
SELECT pg_size_pretty(pg_database_size('pahuna'));
```

**Biggest tables:**

```sql
SELECT relname, pg_size_pretty(pg_total_relation_size(relid)) FROM pg_statio_user_tables ORDER BY pg_total_relation_size(relid) DESC LIMIT 10;
```

**Active connections:**

```sql
SELECT usename, state, count(*) FROM pg_stat_activity WHERE datname = 'pahuna' GROUP BY 1, 2;
```

Normally you see a few `pahuna_app` connections, mostly `idle`.

**Vacuum and statistics:** PostgreSQL does this by itself (autovacuum). To run it by hand, at a quiet time, in a session that is **not** read-only:

```sql
VACUUM (ANALYZE);
```

It is safe and doesn't delete data, but it can be slow on a big database.

### 7.5 Backup and restore by hand

**Backup:** normally `sudo /opt/pahuna/app/infra/native/backup.sh` (encrypted). A plain dump in the same format, for example before a risky change:

```bash
PGPORT="$(sed -n 's/.*[?&]port=\([0-9]*\).*/\1/p' /etc/pahuna/owner-url)"
cd / && sudo -u postgres pg_dump -p "$PGPORT" -d pahuna -Fc > /tmp/pahuna-$(date +%Y%m%d-%H%M).dump
```

> This file is **not encrypted** (guest names and phone numbers). Move it somewhere safe or delete it with `shred -u` when done.

**Restore drill (safe): into a new scratch database.** The live database isn't touched.

```bash
cd / && sudo -u postgres createdb -p "$PGPORT" pahuna_restore_test
cd / && sudo -u postgres pg_restore -p "$PGPORT" -d pahuna_restore_test --exit-on-error < /tmp/<file>.dump
cd / && sudo -u postgres psql -p "$PGPORT" -d pahuna_restore_test -c "select count(*) from property" -c "select slug from property where verify_audit_chain(id) is not null"
```

This makes an empty scratch database, loads the dump into it, and checks it. For an encrypted `.dump.age`, use `age -d -i /dev/shm/pahuna-backup.key <file> | ` in front of `sudo -u postgres pg_restore ...` instead of `< file`, as in M6.

When done, delete the scratch database. ⚠️ **DESTRUCTIVE**: check the name twice; it must be `pahuna_restore_test`, never `pahuna`.

```bash
cd / && sudo -u postgres dropdb -p "$PGPORT" pahuna_restore_test
```

**Restoring OVER the live database.** ⚠️ **DESTRUCTIVE**: everything since that backup is lost. This setup has no script for it. Do it the safe way: **rename, don't drop**.
1. Restore into a scratch database as above and check it.
2. `sudo systemctl stop pahuna`.
3. In `psql` (not read-only), connected to the database `postgres` (`... psql -p "$PGPORT" -d postgres`):
   - `ALTER DATABASE pahuna RENAME TO pahuna_before_<date>;`
   - `ALTER DATABASE pahuna_restore_test RENAME TO pahuna;`
4. `cd /opt/pahuna/app && infra/native/deploy.sh --no-pull`. This runs the migrations and starts the service.
5. Keep `pahuna_before_<date>` until you are sure; then `dropdb` it (⚠️ destructive).

If step 3 says the database is in use, `pahuna` is still running; check step 2.

### 7.6 What you can't change (by design)

These tables are **append-only**. A database trigger refuses any `UPDATE` or `DELETE`, even from `postgres`:

| Table | What it holds |
|---|---|
| `audit_event` | each hotel's audit log (hash-chained) |
| `console_audit` | the Cynatech console log |
| `stock_move` | stock moves |
| `document`, `document_line` | invoices and credit notes |
| `folio_line`, `folio_line_bill` | folio charges |
| `pos_payment`, `pos_refund`, `pos_due`, `pos_due_payment` | restaurant money |
| `ledger_entry` | company ledger |
| `approval` | approvals |
| `day_kpi` | day-end figures |
| `room_status_event` | room status changes |
| `room_move` | room moves |
| `id_access` | who viewed an ID |
| `consent` | consents |

Mistakes are corrected with a **new** row: a credit note, or a stock count. That keeps the books and the audit honest. Don't try to work around the triggers.

The API's role, `pahuna_app`, has no `DELETE` on anything.

**Never run** `DROP`, `DELETE`, `TRUNCATE` or `UPDATE` by hand on the live database without a fresh backup and a clear reason. Hotel data is legal and tax records.

---

## 8. Troubleshooting

### Services and logs

| Command | What it shows |
|---|---|
| `systemctl status pahuna --no-pager` | Is Pahuna running? (`active (running)`) |
| `journalctl -u pahuna -n 80 --no-pager` | Pahuna's last 80 log lines. `deploy.sh` points here when a version doesn't start. |
| `journalctl -u pahuna -f` | Pahuna's log live (Ctrl+C to stop) |
| `sudo systemctl restart pahuna` | Restart Pahuna, for example after editing `pahuna.env` |
| `curl -s http://127.0.0.1:3000/api/health` | `{"ok":true,...}` means the app and its database answer |
| `systemctl status caddy --no-pager` | Is the web server running? |
| `journalctl -u caddy -n 50 --no-pager` | Caddy's log: certificate errors show here |
| `sudo tail -n 30 /var/log/caddy/pahuna-console.log` | requests to admin and api |
| `sudo tail -n 30 /var/log/caddy/pahuna-hotels.log` | requests to the hotels |
| `sudo tail -n 30 /var/log/caddy/pahuna-website.log` | requests to the website |
| `systemctl status postgresql --no-pager` | Is the database running? |
| `pg_lsclusters` | PostgreSQL clusters, ports and status (`16 main ... online`) |
| `tail -n 5 /var/log/pahuna-backup.log` | the last backups. Each line says `backup ok`, or `ERROR`. |

**Common messages when Pahuna won't start** (in `journalctl -u pahuna`):

| Message | Fix |
|---|---|
| `Bad configuration: ...` | A line in `/etc/pahuna/pahuna.env` is wrong. For example, `SMTP_URL` must be a full URL. |
| `pahuna: cannot read /etc/pahuna/secrets/...` | A key file is missing or has the wrong permissions. Use `sudo ls -l /etc/pahuna/secrets/`; it should be `root pahuna`, mode 440. |
| `ID_KEY must be 32 bytes, base64` | `id.key` is damaged. Put back the copy from `D:\secure\pahuna-id.key`. |

### Caddy: check and reload

After any change to `/etc/caddy/Caddyfile`:

```bash
(cd / && sudo -u caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile) && sudo systemctl reload caddy
```

This checks the settings, and reloads only if they are valid. Expected: `Valid configuration`, and no error.

Don't edit `/etc/caddy/sites/pahuna-cloud.caddy` or `pahuna-website.caddy` on the server. Every `deploy.sh` overwrites them from git; change them in git instead.

### HAProxy: check (on the Proxmox host)

```bash
haproxy -c -f /etc/haproxy/haproxy.cfg
systemctl status haproxy --no-pager
```

The first command checks the settings (expect `Configuration file is valid`); the second checks it is running. After a change: `systemctl reload haproxy`.

If every visitor in the Caddy logs shows `192.168.29.205`, the PROXY protocol is not on. See "Real visitor addresses" in [deploy-cynatech-server.md](deploy-cynatech-server.md).

If the sites stopped working right after a HAProxy change, the PROXY settings may not match:
- HAProxy sends `send-proxy-v2` but Caddy doesn't expect it;
- or Caddy expects it from another address.

Both sides must match. Undo the last change.

### Disk space

```bash
df -h /
sudo du -sh /opt/pahuna/releases /var/backups/pahuna /var/log/caddy /var/lib/postgresql
sudo journalctl --disk-usage
```

These show:
1. free space on the main disk;
2. what Pahuna's folders use;
3. how much the system log takes.

Keep at least 20% free.

To free space:
- **System log:** `sudo journalctl --vacuum-time=14d` keeps 14 days of logs.
- **Old builds:** `deploy.sh` already keeps only five; don't delete `/opt/pahuna/current`.
- **Backups:** lower `BACKUP_KEEP_DAILY` in `pahuna.env`.
- **Leftover databases:** a `pahuna_before_*` or `pahuna_restore_*` database from a restore is a full copy. Drop it once you are sure (7.5, ⚠️ destructive).

### Website: "current is a folder, not a link" (one-time fix)

`site-update.sh` stops with this when the website was first installed by hand, so `/var/www/pahuna-website/current` is a real folder. Fix it once, exactly as the script says:

```bash
sudo mkdir -p /var/www/pahuna-website/releases && sudo mv /var/www/pahuna-website/current /var/www/pahuna-website/releases/first && sudo ln -s /var/www/pahuna-website/releases/first /var/www/pahuna-website/current
```

This moves the old files into `releases/first` and makes `current` a link to them; nothing is deleted. Then run `site-update.sh` again.

**Going back to the previous website version:** `site-update.sh` prints the exact command at the end, `sudo ln -sfn <previous folder> /var/www/pahuna-website/current`.

### Going back to the previous app version

`deploy.sh` does this by itself when the new version fails its health check. To do it by hand:

```bash
cd /opt/pahuna/app && git log --oneline -5
git checkout <previous-commit> && infra/native/deploy.sh --no-pull
```

The first command lists recent versions. The second rebuilds and starts the chosen one, with its screens package from GitHub (the newest 20 are kept; for an older one, build it on a PC at that commit with `node infra/native/pack-web.mjs` and add `--web <package>`). Afterwards, `git checkout main` before the next normal deploy.

A migration can't be undone this way: migrations only add, so an older app still runs on the newer tables. If a migration itself was wrong, restore a backup (7.5).

### Certificates

- **A hotel's address shows a certificate error:**
  - Does the hotel exist and is it a cloud client? Caddy asks `http://127.0.0.1:3000/api/health/tls` before requesting a certificate, so Pahuna must be running.
  - Run `journalctl -u caddy -n 50 --no-pager`.
- **Nothing gets a certificate:** port 80 or 443 isn't reaching the server (router or HAProxy), or the DNS points elsewhere (`nslookup admin.cynatech.in 8.8.8.8`).
