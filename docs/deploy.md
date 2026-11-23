# Deploying the cloud server

Step by step, for the first server and every deploy after it. The offline Windows edition doesn't use any of this.

**Where it runs (D-09, decided):** self-hosted on Cynatech's own **HP ProLiant server (Intel Xeon) running Proxmox VE**, in an **Ubuntu 24.04 VM**. Nothing below depends on that VM: any Linux machine with Docker runs the same files, which is also the way out if the server dies (see "Risk").

> **The first real server (2026-11-23):** the website's own server, DNS at Hostinger, certificates per name (on-demand for hotels, no DNS token). Its exact steps are in [deploy-cynatech-server.md](deploy-cynatech-server.md). The Caddyfile now uses on-demand certificates by default; the Cloudflare wildcard (DNS-01) below is the alternative.

> **Status (2026-11-12): written, not yet run.** Docker isn't installed on the development PC, so these files were checked by reading them, by `bash -n` on every script, and by parsing both Compose files. The first run must be on a staging VM (step 11), before any client is moved there.

## Risk: one server, one internet line

Every cloud hotel runs on one physical server behind one internet line. **If the server, its power or the ISP line is down, every cloud hotel's screens are down until it is back** (their data is safe, they just can't reach it). Offline-edition hotels are not affected: they keep working on their own PC, and only their sync to the cloud (and the owner's phone summary) waits until the server is back.

What reduces it:
- a **UPS** with clean automatic shutdown (step A4), so a power cut never becomes a hard crash;
- a **second ISP line or a 4G/5G failover router**, so one broken line doesn't take the hotels offline (with a Cloudflare Tunnel, failover needs no DNS change);
- **off-site encrypted backups every night** (step 8), never only on this server;
- a **written, tested drill to restore onto a rented VPS** in a few hours if the server itself is lost (step 9). The files here are provider-neutral for exactly that reason.

Tell cloud clients plainly that the service is run from Cynatech's own server in Dehradun, and recommend the offline edition to any hotel that can't accept a few hours of outage.

What runs on the server:

| Container | What it does |
|---|---|
| `db` | PostgreSQL 16. Data in the `pahuna_pgdata` volume. Not reachable from outside, nor from Caddy. |
| `migrate` | A one-shot job: applies new migrations and sets the app role's password. |
| `api1`, `api2` | Two identical copies of the API + the web app (screens, the staff help pages). Caddy spreads traffic over both, so a deploy restarts them one at a time with no downtime (D-34). |
| `caddy` | HTTPS for `admin.cynatech.in` (Cynatech console), `demo.cynatech.in` (demo hotel) and `*.cynatech.in` (every hotel). |
| Website (separate server) | `pahuna.cynatech.in`, the product site and its clickable demo, runs on its own machine: `infra/site` (its README has the steps). This server only receives its enquiry form, through `admin.cynatech.in`. |
| Demo stack (optional) | `infra/demo`: its own database and API for the public demo hotel, wiped every night. See "The demo hotel" below. |

Files: `infra/docker-compose.yml`, `infra/Dockerfile`, `infra/Caddyfile`, `infra/Caddy.Dockerfile`, `infra/docker-entrypoint.sh`, `infra/scripts/{deploy,backup,restore}.sh`, `infra/demo/*`, and `.env.example` (the settings template). The website's own files: `infra/site/*`.

---

## Part A: the Proxmox host and the VM

### A1. The VM

Create one VM, `pahuna-cloud`, for the main stack and the demo hotel (the demo is capped at 1 CPU and 768 MB inside it):

| Setting | Value | Why |
|---|---|---|
| OS | Ubuntu Server 24.04 LTS | what these steps assume |
| CPU | 4 vCPU, type `host` | 2 API copies, PostgreSQL, Caddy, the demo; `host` passes the Xeon's AES instructions through (TLS, encryption) |
| RAM | 8 GB, **ballooning off** | PostgreSQL plans around the memory it sees; ballooning takes it back under pressure and makes it swap |
| Disk 1 (system) | 40 GB, VirtIO SCSI single, `discard=on`, `iothread=1`, on SSD/RAID storage | Ubuntu, Docker images |
| Disk 2 (data) | 100 GB, same options, mounted at `/var/lib/docker` | Docker volumes (the database) and local backups on their own disk: easy to grow, and a full system disk can't stop the database |
| Network | VirtIO, on the LAN bridge (`vmbr0`), a fixed LAN IP (DHCP reservation or static) | the router forwards to it (option A below) |
| Options | **QEMU guest agent: on**; Start at boot: **yes**, start order `1`, startup delay 0; shutdown timeout 180 s | clean shutdowns and consistent snapshots |

Grow it later by adding vCPU/RAM (one restart) or growing disk 2 (`resize2fs`, no restart). Rough guide: this size serves 30 to 50 small cloud hotels.

In the VM after install:

```bash
apt install -y qemu-guest-agent && systemctl enable --now qemu-guest-agent
# Disk 2 for Docker's data (do this BEFORE installing Docker):
mkfs.ext4 -L pahuna-data /dev/sdb && mkdir -p /var/lib/docker
echo 'LABEL=pahuna-data /var/lib/docker ext4 defaults,noatime 0 2' >> /etc/fstab && mount -a
```

Keep the server's RAID controller cache battery healthy (iLO shows it): PostgreSQL relies on writes that the disk reports as done really being on disk.

### A2. Proxmox backups of the VM (vzdump)

In addition to the database backups (step 8), back up the whole VM with Proxmox:
- **Datacenter → Backup → Add:** VM `pahuna-cloud`, mode **Snapshot**, compression ZSTD, every night at **01:30** (before the 02:30 database backup, after most hotels close), to a **separate physical disk** (a dedicated backup disk in the ProLiant, or better a Proxmox Backup Server on another machine). Retention: keep-daily 7, keep-weekly 4, keep-monthly 3.
- With the guest agent on, Proxmox freezes the file systems for the snapshot. The **database copy inside it is still only crash-consistent**: restoring it is like restarting PostgreSQL after a power cut (it replays its log and is usually fine, but not guaranteed to be a clean point in time). So:
  - **vzdump is for getting the whole VM back fast** (OS, Docker, settings, certificates);
  - **the nightly encrypted `pg_dump` (step 8) is the source of truth for the data.** After a VM restore, if anything looks wrong, restore the latest `pg_dump` on top.
- A vzdump on the same server protects against mistakes and a broken VM, not against losing the server. That's what the off-site copy is for.

### A3. Reaching the server from the internet

Every hotel address is `<hotel>.cynatech.in`, so the server needs a **wildcard** name `*.cynatech.in`. A wildcard certificate can only be proved through DNS (the DNS-01 challenge), or it can come from Cloudflare itself. Pick one of these:

**Option A: static public IP + port forwarding** (preferred when the ISP gives a static IP without CGNAT)
- Router: forward TCP 80 and 443 (and UDP 443 for HTTP/3) to the VM's LAN IP. Nothing else.
- DNS: `A` records for `pahuna`, `admin`, `demo` and `*` → the public IP (step 4).
- Caddy gets the certificates itself through the DNS-01 challenge, with the DNS token (step 4). Hotels connect straight to Caddy.
- Check from a phone on 4G, not from the office Wi-Fi (many routers don't loop back).

**Option B: Cloudflare Tunnel** (no static IP, or the ISP uses CGNAT, which most Indian broadband and all 4G does)
- No inbound ports at all: a `cloudflared` container dials out to Cloudflare and Cloudflare sends the traffic down that connection.
- The `cynatech.in` zone must be on Cloudflare (nameservers moved to Cloudflare). Wildcard hostnames on a tunnel need that. Cloudflare's free Universal SSL certificate covers `cynatech.in` and `*.cynatech.in` (one level only, which is all Pahuna uses), so visitors see Cloudflare's certificate.
- Setup: Cloudflare dashboard → Zero Trust → Networks → Tunnels → Create (cloudflared). Copy the token into `.env` as `TUNNEL_TOKEN` and set `PAHUNA_TUNNEL=1`. Under **Public hostnames** add `admin.cynatech.in`, `demo.cynatech.in` and `*.cynatech.in`, each with service **`https://caddy:443`**, and in its TLS settings turn on **Match SNI to Host** (so Caddy picks the right certificate). Leave **HTTP Host Header** empty: the API must see the real host (`pineridge.cynatech.in`) to know which hotel it is; it never trusts anything else.
- Caddy keeps its own DNS-01 certificates behind the tunnel (DNS-01 needs no inbound port), so nothing in the Caddyfile changes and you can switch between option A and B at any time. (The alternative, Caddy on plain HTTP behind the tunnel, means a different Caddyfile and trusting the tunnel for encryption; not used.)
- Start with `--profile tunnel` (the scripts add it when `PAHUNA_TUNNEL=1`). The router needs no port forwarding; close 80/443 if they were open.
- Real visitor IPs: behind the tunnel Caddy sees cloudflared's address. Sign-in rate limits then count all visitors together; if that becomes a problem, set Caddy's `trusted_proxies` to the Docker network and pass `CF-Connecting-IP` (a small Caddyfile change, when needed).

Either way, the hotels' Wi-Fi printers and offline PCs only ever connect outwards to `*.cynatech.in`, so both options work for them.

### A4. Power: UPS and clean shutdown

- **UPS** sized for the ProLiant + the router/ONT + the switch, with at least 10 to 15 minutes at that load (typically a 1.5 to 2 kVA online/line-interactive UPS; check the server's actual draw in iLO → Power). The router must be on the UPS too, or the hotels lose the server the moment the power goes even though it is still running.
- **Clean shutdown on low battery:** connect the UPS's USB (or network card) to the Proxmox host and install **NUT** there (`apt install nut`, mode `standalone`; `upsmon` runs `shutdown -h now` at "low battery"). Or use the UPS vendor's agent, or the HP iLO power-management integration if the UPS supports it. Proxmox shuts the VMs down in reverse start order (the guest agent makes it clean; 180 s timeout) before the host powers off.
- **Coming back:** in the ProLiant BIOS (RBSU) set **Automatic power-on / "Restore on AC power loss" = On** (or "Restore last state"). Proxmox starts `pahuna-cloud` at boot (A1: Start at boot, order 1). Inside the VM, Docker starts on boot and every container has `restart: unless-stopped`, so the stack comes back by itself. Check `docker compose ps` after a power test.
- **If the power goes without a clean shutdown anyway** (UPS fault, battery dead): PostgreSQL replays its write-ahead log at the next start and comes back with every committed transaction, as long as the disks honour flushes (RAID cache battery healthy, A1). The UPS still matters because a hard power loss can corrupt the file system or the RAID array itself, which WAL can't fix. It also turns every short cut into zero downtime instead of a 5-minute reboot.
- **Test it once before launch:** pull the UPS's mains plug, watch the VM shut down and the server power off, plug it back in, and time how long until `https://admin.cynatech.in/api/health` answers.

---

## Part B: the stack inside the VM

Commands run as root in the `pahuna-cloud` VM unless shown otherwise.

### 1. Server basics

```bash
timedatectl set-timezone Asia/Kolkata          # cron times below are IST
adduser --disabled-password --gecos "" pahuna  # the account that runs deploys
usermod -aG sudo pahuna
mkdir -p /home/pahuna/.ssh && cp ~/.ssh/authorized_keys /home/pahuna/.ssh/ && chown -R pahuna: /home/pahuna/.ssh
# SSH: keys only, no root login
sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/; s/^#\?PermitRootLogin .*/PermitRootLogin no/' /etc/ssh/sshd_config
systemctl restart ssh
apt update && apt -y upgrade && apt -y install unattended-upgrades age rclone git
ufw allow 22/tcp && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp && ufw --force enable
```

Docker publishes ports past `ufw`'s own rules. That is why only Caddy publishes ports (80/443) and the database publishes none. With the Cloudflare Tunnel (A3, option B) the router forwards nothing, so 80/443 are reachable from the LAN only. Allow SSH from the LAN (or a VPN) only, never forwarded on the router.

### 2. Docker

```bash
curl -fsSL https://get.docker.com -o get-docker.sh && sh get-docker.sh   # Docker Engine + Compose plugin
usermod -aG docker pahuna
docker --version && docker compose version                            # Compose v2.24 or newer
```

### 3. The code

```bash
mkdir -p /opt/pahuna && chown pahuna: /opt/pahuna
su - pahuna
git clone git@github.com:<cynatech>/pahuna.git /opt/pahuna/app     # a read-only deploy key for this server
cd /opt/pahuna/app && git checkout release-1                          # or the release branch/tag to run
```

### 4. DNS

**Option A (static IP):** at the DNS provider for `cynatech.in`:

| Record | Points to |
|---|---|
| `A pahuna.cynatech.in` | the **website server's** IP (`infra/site`), not this one |
| `A admin.cynatech.in` | the office's public IP |
| `A demo.cynatech.in` | the office's public IP |
| `A *.cynatech.in` | the office's public IP (every hotel: `pineridge.cynatech.in`, ...) |

**Option B (Cloudflare Tunnel):** adding the tunnel's public hostnames (A3) creates the `CNAME` records to the tunnel by itself; the wildcard one may need adding by hand (`CNAME * → <tunnel id>.cfargotunnel.com`, proxied).

Either way, keep `cynatech.in` itself, `www` and mail records as they are; exact names win over the wildcard.

**Certificates use the DNS-01 challenge.** A wildcard certificate (`*.cynatech.in`) can only be proved by writing a TXT record, so Caddy needs an API token for the DNS zone:
- **Cloudflare** (built in): create an API token with **Zone → DNS → Edit** for the `cynatech.in` zone only, and nothing else. Put it in `.env` as `CLOUDFLARE_API_TOKEN`.
- **Another DNS provider:** change the plugin in `infra/Caddy.Dockerfile` (`github.com/caddy-dns/<provider>`, e.g. `route53`, `digitalocean`, `godaddy`) and the `dns cloudflare ...` line in the `(tls_dns)` block of `infra/Caddyfile`.
- Whoever holds this token can change the whole domain's DNS. It lives only in `.env` on the server (mode 600).

### 5. Secrets (files, never in git)

```bash
sudo mkdir -p /opt/pahuna/secrets/uidai && cd /opt/pahuna/secrets
openssl rand -base64 32 | sudo tee id.key >/dev/null          # guest ID master key (passports, Form C, ID photos)
# The licence-signing key: the SAME private key whose public half is baked into the offline edition builds.
# Copy it in from Cynatech's offline key store; never make a new one here, or every offline PC stops renewing.
sudo cp /path/from/usb/licence.pem licence.pem
# UIDAI's offline-verification certificate (D-57), when downloaded:
sudo cp /path/from/usb/uidai_offline.cer uidai/
sudo chown -R 1000:1000 /opt/pahuna/secrets && sudo chmod 700 /opt/pahuna/secrets /opt/pahuna/secrets/uidai && sudo chmod 400 /opt/pahuna/secrets/*.key /opt/pahuna/secrets/*.pem
```

The containers run as user 1000 (`node`), hence the owner. **Back up `id.key` and `licence.pem` outside the server** (Cynatech's password manager and a sealed USB stick): the nightly database backup doesn't contain them, and without `id.key` encrypted passports in a restored database can't be read.

### 6. Settings

```bash
cd /opt/pahuna/app
cp .env.example .env && chmod 600 .env
nano .env
```

Fill in at least: `POSTGRES_PASSWORD`, `PAHUNA_APP_PASSWORD` (two different long random values), `ACME_EMAIL`, `CLOUDFLARE_API_TOKEN`, `BACKUP_AGE_RECIPIENT` (step 8). Set `AADHAAR_QR_CERT_FILE=/run/uidai/uidai_offline.cer` once the certificate is in place. WhatsApp and email settings can stay empty until D-05.

### 7. First start

```bash
docker compose --env-file .env -f infra/docker-compose.yml --profile cloud up -d --build   # add --profile tunnel with the Cloudflare Tunnel
docker compose --env-file .env -f infra/docker-compose.yml --profile cloud ps        # db, api1, api2, caddy: healthy
curl -fsS https://admin.cynatech.in/api/health                                       # {"ok":true,...}
```

The first certificate takes a minute (DNS propagation). `docker compose ... logs caddy` shows progress.

**The first Cynatech console account** (prints a one-time password and the authenticator secret, once):

```bash
docker compose --env-file .env -f infra/docker-compose.yml run --rm \
  migrate node node_modules/@pahuna/db/dist/cli/platform.js add you@cynatech.in "Your Name" admin
```

The `migrate` service already has the owner's database address (`DATABASE_OWNER_URL`), so the command lines run inside it. Everyone else is added from Pahuna Admin → Console users. The same pattern runs `licences.js` and `enquiries.js`. **Never run the demo seed on this server's database.** The seed refuses when `NODE_ENV=production`, and the image sets it.

### 8. Backups

```bash
# On Cynatech's own (offline) machine, once: make the backup key pair. Only the PUBLIC key goes to the server.
age-keygen -o pahuna-backup.key        # prints "Public key: age1..."; store pahuna-backup.key in the password manager + USB
```

Put the `age1...` public key in `.env` as `BACKUP_AGE_RECIPIENT`. The server can write backups but can't read them, so a stolen server or bucket doesn't leak guest data.

**Off-site copy: essential, not optional.** Everything else here lives on one physical server in one building, so a fire, theft, a dead RAID array or a ransomware infection could take the database, the vzdump backups and the local `pg_dump`s together. Before launch (D-91):
- make an object-storage bucket with another company, in another city (Backblaze B2 or Cloudflare R2, or any S3-compatible storage), with an application key that can **write but not delete** if the provider allows it, and a lifecycle rule that deletes files older than 400 days;
- `rclone config` as `pahuna`: a remote for the bucket (e.g. `b2`), and on top of it an **rclone `crypt` remote** (e.g. `b2crypt`) so even file names are encrypted. The dumps are already age-encrypted; crypt is a second layer, and its password goes in the password manager with the age key;
- set `BACKUP_OFFSITE=b2crypt:pahuna` in `.env` (or `BACKUP_OFFSITE_CMD` for any other tool that takes the file as `$1`). Without it, every backup log line says **LOCAL ONLY**.

```bash
sudo mkdir -p /var/backups/pahuna && sudo chown pahuna: /var/backups/pahuna
/opt/pahuna/app/infra/scripts/backup.sh       # try it once by hand
crontab -e                                    # as pahuna:
```

```cron
30 2 * * *  /opt/pahuna/app/infra/scripts/backup.sh >> /var/log/pahuna/backup.log 2>&1
0 5 1 * *   cd /opt/pahuna/app && docker compose --env-file .env -f infra/docker-compose.yml run --rm -T migrate node node_modules/@pahuna/db/dist/cli/enquiries.js purge >> /var/log/pahuna/purge.log 2>&1
```

(`sudo mkdir -p /var/log/pahuna && sudo chown pahuna: /var/log/pahuna` first; add a `logrotate` rule for that folder, e.g. weekly, 8 kept.) The backup keeps 30 daily and 12 monthly copies on the server (`BACKUP_KEEP_*`). Every run writes one line; a failure exits non-zero, so cron's mail (or a monitor watching the log) shows it.

Container logs rotate by themselves: every container keeps at most 5 files of 10 MB (`x-logging` in the Compose file).

### 9. Restore drill (before launch, then monthly)

Copy the backup private key in for the drill only, then remove it:

```bash
scp pahuna-backup.key pahuna@server:/dev/shm/
infra/scripts/restore.sh /var/backups/pahuna/daily/pahuna-<date>.dump.age --identity /dev/shm/pahuna-backup.key
rm /dev/shm/pahuna-backup.key
```

It restores into a new scratch database, checks every hotel's audit-log hash chain (`verify_audit_chain`), prints the counts, and drops the scratch database. The live database is never touched. Write the date and result in the ops log.

**Disaster recovery** (the live database is lost or damaged): the same command with `--into-live`. It restores and checks a scratch copy first, asks you to type `RESTORE LIVE`, stops the API, renames the old database to `pahuna_before_<time>` (nothing is dropped), puts the restored one in its place, runs migrations and starts the API. On a brand-new machine, do steps 1 to 7 first (with the same `id.key` and `licence.pem`).

**Off-site restore drill (before launch, then every 3 months).** Prove the hotels could be back without the ProLiant:
1. Rent a small Ubuntu 24.04 VPS by the hour (any provider) and do steps 1 to 7 on it, with a test domain or the Cloudflare Tunnel (A3) pointed at it.
2. `rclone copy b2crypt:pahuna/daily/<latest> /var/backups/pahuna/` (with the rclone config from the password manager), then `restore.sh ... --into-live`.
3. Sign in to a test hotel, open an invoice, note how long it all took, then delete the VPS.

Write the steps you actually typed into the ops log: that is the plan for the day the server is lost. To move the real hotels, point DNS (option A) or the tunnel (option B) at the new machine.

### 10. Deploys after the first

```bash
cd /opt/pahuna/app && infra/scripts/deploy.sh
```

It pulls (fast-forward only), builds images tagged with the commit, takes a backup, runs migrations, restarts `api1`, waits until it's healthy, then `api2`, then reloads Caddy. Hotels see nothing; open screens reconnect their live updates by themselves.

**Rule for migrations:** for one deploy, the old version runs against the new database (while the second container restarts). Add columns and tables; rename or drop only in a later release.

**Rolling back:** `git checkout <previous commit> && infra/scripts/deploy.sh --no-pull`. A migration can't be rolled back this way; restore (step 9) if one was wrong.

### 11. Staging first

Do steps 1 to 10 once on a throwaway VM on the same Proxmox host (clone of the template, its own LAN IP) with a test subdomain (e.g. `BASE_DOMAINS=staging.cynatech.in`, records `*.staging.cynatech.in`, and change the four site names in the Caddyfile). Then run the checklist below against it.

---

## Pre-launch checklist

- [ ] VM sized as in A1 (ballooning off, guest agent on, data disk at `/var/lib/docker`, starts at boot).
- [ ] Proxmox vzdump job nightly to a separate disk or PBS (A2), and one VM restored from it as a test.
- [ ] UPS on the server **and** the router; NUT (or vendor agent / iLO) shuts the VMs and host down on low battery; BIOS restores power on AC return; mains-pull test done and timed (A4).
- [ ] Internet path chosen (A3): static IP with only 80/443 forwarded, or the Cloudflare Tunnel with `PAHUNA_TUNNEL=1`; checked from a phone on 4G; the real Host reaches the API (a hotel's own sign-in page shows its name).
- [ ] A second ISP line or 4G failover router, or the single-line risk accepted in writing (see "Risk").
- [ ] Staging run done: `up`, deploy with a real code change, `api1` stopped by hand while clicking around (nothing breaks), restore drill passed.
- [ ] `docker compose ... config` shows no warnings; `docker compose ... exec caddy caddy validate --config /etc/caddy/Caddyfile` passes.
- [ ] DNS: `pahuna`, `admin`, `demo` and `*` records; certificates issued for all four names (`curl -vI https://<name>` shows a valid chain).
- [ ] DNS token scoped to the `cynatech.in` zone, DNS edit only.
- [ ] `.env` mode 600, secrets folder mode 700 owned by 1000, nothing secret in git (`git status` clean, `secrets/` ignored).
- [ ] `id.key`, `licence.pem` and the backup private key stored off the server, in two places.
- [ ] `licence.pem` matches the public key in the shipped offline builds (activate a test PC against the server).
- [ ] UIDAI certificate in place (D-57) or the "signature not checked" message accepted for now.
- [ ] Backups: cron installed, one run in the log **without "LOCAL ONLY"**, the encrypted copy is in the off-site bucket (D-91), the local restore drill passed.
- [ ] Off-site restore drill onto a rented VPS done and timed; the steps written in the ops log (step 9).
- [ ] Enquiry purge cron installed (DPDP: 12 months).
- [ ] First console admin made; their authenticator works; a second admin exists (no single point of failure).
- [ ] `https://admin.cynatech.in` signs in; `https://<test-hotel>.cynatech.in` signs in; `/help/` opens in the app.
- [ ] Website server (`infra/site/README.md`): `https://pahuna.cynatech.in` shows the site; the enquiry form saves (Pahuna Admin → Enquiries); `/terms` and `/privacy` open. `SITE_SERVER_IP` is set in this server's `.env`.
- [ ] Unattended security updates on (VM and Proxmox host); SSH keys only and not forwarded on the router; `ufw status` shows 22, 80, 443 only; the Proxmox web UI and iLO reachable from the LAN only.
- [ ] Someone gets the backup log and cron mail (or a simple uptime monitor on `https://admin.cynatech.in/api/health`).
- [ ] Legal drafts reviewed by the lawyer before the Terms and Privacy pages go public.

---

## The demo hotel (demo.cynatech.in)

A public copy of **Hotel Pine Ridge** for sales calls and the website. Anyone can sign in with the demo logins shown on its sign-in page. Everything is **wiped and reloaded every night**, dated around today, so there are always arrivals, guests in house and a running table.

**Why it is safe:**
- **Its own containers and database** (`infra/demo`, Compose project `pahuna-demo`). The production database isn't on any network the demo can reach.
- `FIXED_SITE=pineridge`: whatever address is used, the demo API serves only the demo hotel. The Cynatech console routes and the enquiry route answer 404 there.
- `DEMO_MODE=true`: the sign-in page shows the demo logins, every screen shows "Demo: changes are wiped every night", and account changes are refused.
- No licence-signing key, so no offline PC can be activated against it. No WhatsApp or email settings, so nothing is sent. A throwaway ID key, so its fake passports are useless anywhere else.
- `noindex` header, so search engines don't list it.

**Same VM or a VM of its own (D-92).** The default puts the demo in the `pahuna-cloud` VM: the main Caddy reaches only `demo-api` over the `pahuna-demo-edge` network, and the demo is limited to 1 CPU and 768 MB. That is simpler (one Caddy, one certificate set). The cost: a busy demo shares the VM's disk and CPU with real hotels, and a bug in the demo container runs next to them. A second small VM on the same Proxmox host (`pahuna-demo`: 1 vCPU, 2 GB, 20 GB, its own Caddy, or its own Cloudflare Tunnel hostname) separates them at no extra cost; recommended once there are more than a handful of cloud hotels. Either way it is the same physical server, so the demo goes down with the hotels.

**Set up (same VM):**

```bash
cd /opt/pahuna/app
cp infra/demo/.env.example infra/demo/.env && chmod 600 infra/demo/.env
nano infra/demo/.env                     # new passwords; DEMO_ID_KEY=$(openssl rand -base64 32); keep PAHUNA_DEMO=1
docker compose -p pahuna-demo --env-file infra/demo/.env -f infra/demo/docker-compose.yml up -d
infra/demo/reset.sh                      # first load of the demo data
```

It uses the `pahuna-api:latest` image that `deploy.sh` builds, so the demo always runs the same version as the hotels (restart it after a deploy: `docker compose -p pahuna-demo ... up -d`).

**Nightly reset** (crontab of `pahuna`, after the night audit):

```cron
30 3 * * *  /opt/pahuna/app/infra/demo/reset.sh >> /var/log/pahuna/demo-reset.log 2>&1
```

`reset.sh` refuses to run unless `infra/demo/.env` says `PAHUNA_DEMO=1`, the database container belongs to the `pahuna-demo` project with the demo label, and it is not on the production network. During the minute it takes, `demo.cynatech.in` says the demo is being reset.

**A VM of its own:** copy `infra/demo` there, create the network once (`docker network create pahuna-demo-edge`), build or pull the image, and run a small Caddy with only the `demo.cynatech.in` block (pointing at `demo-api:3000`, on that network). Send `demo.cynatech.in` to that VM (a router port rule on another public IP, or its own tunnel hostname) and remove the block from the main Caddyfile.

Tell visitors not to type real guest details: the sign-in page and the banner say the demo is public and wiped nightly.
