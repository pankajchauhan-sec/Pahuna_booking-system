# First cloud server: the website's server (103.182.161.253), without Docker

This guide puts the Pahuna cloud (the console, licences, and every cloud hotel) on the Ubuntu server that already serves the product website, `pahuna.cynatech.in`.

Pahuna is installed directly on the server, the same way as the website: Node.js, PostgreSQL 16 and Caddy run as ordinary Ubuntu services. The scripts that do this are in [infra/native](../infra/native). DNS stays at Hostinger. (The Docker setup in [deploy.md](deploy.md) is the alternative for a larger server later.)

**Before and after:**

| | Today | After |
|---|---|---|
| Ports 80/443 | nginx | Caddy |
| `pahuna.cynatech.in` | the website | the website (same files) |
| `admin.cynatech.in` | — | Cynatech console |
| `api.cynatech.in` | — | activation, licences and sync for offline PCs |
| `<hotel>.cynatech.in` | — | each cloud hotel |

- The Pahuna service listens on `127.0.0.1:3000` only. Caddy is the only way in from outside.
- nginx is switched off, not removed. Going back is one command (step 7).

**Certificates:** these come from Let's Encrypt, with no DNS token.
- Admin, api and the website get theirs when Caddy starts.
- Each hotel gets its own the first time someone opens its address. That takes a few seconds, once, and only for hotels that exist in Pahuna.

**Server checked on 2026-11-24:**
- Ubuntu 26.04;
- 7.3 GB RAM and 63 GB free, which is fine;
- **1 CPU.** It works, but the first build takes 15–30 minutes. Add a second CPU when the server allows it.
- nginx serves only `pahuna.cynatech.in`.

Commands run on the server, as your own user (`pankaj`), unless they say **on your PC**.

To install Pahuna on a different server, move it to another one, or find a key or a database command, see [install-and-migrate.md](install-and-migrate.md).

---

## 1. DNS (Hostinger)

hPanel → **Domains → cynatech.in → DNS / Nameservers → DNS records**. Add one record:

| Type | Name | Points to | TTL |
|---|---|---|---|
| A | `*` | `103.182.161.253` | 300 |

- That one record covers `admin`, `api` and every hotel.
- Leave `pahuna`, `@`, `www` and the mail records as they are; exact names win over `*`.
- To check it, on your PC after 5–10 minutes: `nslookup admin.cynatech.in 8.8.8.8` should show `103.182.161.253`.

## 2. The code (read-only deploy key)

```bash
sudo apt update && sudo apt -y install git
sudo mkdir -p /opt/pahuna && sudo chown $USER: /opt/pahuna
ssh-keygen -t ed25519 -f ~/.ssh/pahuna_deploy -N "" -C "pahuna-server"
cat ~/.ssh/pahuna_deploy.pub
```

1. On GitHub, open the repository → **Settings → Deploy keys → Add deploy key**. Paste the key, name it "pahuna-server", and leave **write access off**.
2. Then run:

```bash
printf 'Host github.com\n  IdentityFile ~/.ssh/pahuna_deploy\n  IdentitiesOnly yes\n' >> ~/.ssh/config
git clone git@github.com:pankajchauhan-sec/Pahuna_booking-system.git /opt/pahuna/app
cd /opt/pahuna/app && git checkout main && git log --oneline -1
```

## 3. The licence key

**On your PC:**

```
scp D:\secure\pahuna-licence-private.pem pankaj@103.182.161.253:/tmp/licence.pem
```

This is the private half of the public key built into `Pahuna-Setup-1.0.0.exe`. Never make a new one on the server, or no offline PC can activate. The next step moves it to a protected folder and deletes the copy in `/tmp`.

## 4. Install (once)

```bash
cd /opt/pahuna/app
sudo infra/native/install.sh --email support@cynatech.in
```

Use an email address someone reads; Let's Encrypt writes there about certificates. The script:
1. installs Node.js 22, PostgreSQL 16 and Caddy from their own Ubuntu repositories;
2. creates the database and the `pahuna` service user;
3. puts the licence key and a new guest ID key in `/etc/pahuna/secrets`;
4. writes the settings to `/etc/pahuna/pahuna.env`;
5. writes the Caddy settings.

It doesn't touch nginx, so the website keeps running. Running it again is safe.

At the end it prints the licence **public key**. It must match `D:\secure\pahuna-licence-private.pem.pub` on your PC.

Then copy the guest ID key to your PC. Without it, the passports in a restored backup can't be read.

```bash
sudo cat /etc/pahuna/secrets/id.key        # copy the line into D:\secure\pahuna-id.key on your PC
```

## 5. Build and start Pahuna

**The screens are built by GitHub.** This server's processor (a 2012 Xeon E5-1650) has no AVX2. The tools that build the screens crash there with "Illegal instruction", but the app itself runs fine. So every push to `main` or `staging` builds them on GitHub (Actions → Screens package), and `deploy.sh` downloads the package that matches the checkout. Nothing is built on your PC and nothing is copied with scp.

**On the server**, as yourself (not sudo):

```bash
cd /opt/pahuna/app
infra/native/deploy.sh
```

- It downloads the screens, builds the API, sets up the database tables, starts the `pahuna` service and puts the website in place. On 1 CPU this takes 10–20 minutes the first time.
- If GitHub is still building the screens for the newest commit, it waits (up to 20 minutes) and says so.
- It installs a pull hook: from then on, `git pull` in `/opt/pahuna/app` deploys by itself.
- It ends with `running <commit>: {"ok":true,...}`.

Check:

```bash
systemctl status pahuna --no-pager | head -5
curl -s http://127.0.0.1:3000/api/health
```

## 6. Settings (WhatsApp)

```bash
sudo nano /etc/pahuna/pahuna.env
```

| Setting | Value |
|---|---|
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID` | from Meta: WhatsApp → API setup (a permanent system-user token) |
| `WHATSAPP_TEMPLATE` | the approved template's name (one `{{1}}` in its body) |
| `WHATSAPP_TEMPLATE_LANG` | `en` or `en_US`, exactly as the template was created |
| `CYNATECH_WHATSAPP` | the team's own number, e.g. `9411134142`. It must not be the number that sends. |

Write one `KEY=value` per line, with no quotes. Then restart:

```bash
sudo systemctl restart pahuna
```

## 7. Switch: nginx off, Caddy on

The website is down for a few seconds.

```bash
sudo systemctl disable --now nginx && sudo systemctl enable --now caddy
sudo systemctl disable --now certbot.timer 2>/dev/null; true     # nginx's certificates no longer need renewing
systemctl status caddy --no-pager | head -5
sudo tail -n 30 /var/log/caddy/pahuna-console.log
```

Check from your phone on 4G:
- `https://pahuna.cynatech.in`: the website, with a padlock.
- `https://api.cynatech.in/api/health`: `{"ok":true,...}`.
- `https://admin.cynatech.in`: the console's sign-in page.

**To go back** (the website on nginx again):

```bash
sudo systemctl disable --now caddy && sudo systemctl enable --now nginx
```

## 8. The first console account

```bash
cd /opt/pahuna/current
sudo -u postgres env DATABASE_OWNER_URL="$(cat /etc/pahuna/owner-url)" \
  node node_modules/@pahuna/db/dist/cli/platform.js add you@cynatech.in "Your Name" admin
```

- It prints a one-time password and an authenticator secret, once. Add the secret to Google Authenticator or Microsoft Authenticator.
- Sign in at `https://admin.cynatech.in`.
- Add a second admin from **Console users**, so the business never depends on one phone.

## 9. WhatsApp test

```bash
cd /opt/pahuna/current
sudo -u pahuna bash -c 'set -a; . /etc/pahuna/pahuna.env; set +a; node scripts/whatsapp-test.mjs'
```

The team's phone gets "Pahuna test message…". If it doesn't arrive, the command says why.

## 10. Register the offline build

In the console, go to **Releases → Add**:
- version `1.0.0`;
- fingerprint `3667b5db9ca4c973a1af9f7af25cd3d5d28b0ede2a7cfce32ed533907338071d`.

Then go to **Clients → New client** to create the offline hotel for the test PC. You'll get its activation key there.

## 11. Backups (before the first real hotel)

**On your PC**, once, make the backup key:

```
age-keygen -o D:\secure\pahuna-backup.key
```

It prints `Public key: age1…`. Then on the server:

```bash
sudo nano /etc/pahuna/pahuna.env                 # BACKUP_AGE_RECIPIENT=age1...
sudo /opt/pahuna/app/infra/native/backup.sh      # once by hand: "backup ok ..."
sudo crontab -e                                  # add the line below
```

```
30 2 * * * /opt/pahuna/app/infra/native/backup.sh >> /var/log/pahuna-backup.log 2>&1
```

Set up an off-site copy (`BACKUP_OFFSITE`, see [deploy.md](deploy.md) step 8) before real hotels move in. One server isn't a backup.

---

## Updates after this

Changes go to `staging` first, then to `main`. Once they're on `main`, on the server:

```bash
cd /opt/pahuna/app && git pull
```

The pull hook runs `deploy.sh`: it gets the screens from GitHub, builds, backs up, migrates, restarts, and updates the website if it changed. `Already up to date.` means nothing new, so nothing is deployed; `infra/native/deploy.sh` deploys again anyway. The restart takes a few seconds, and Caddy holds requests meanwhile. If the new version doesn't start, the previous one is put back by itself. The five newest builds are kept in `/opt/pahuna/releases`.

## Where things are

| What | Where |
|---|---|
| Logs | `journalctl -u pahuna -f` (Pahuna), `/var/log/caddy/` (web server) |
| Settings | `/etc/pahuna/pahuna.env` (then `sudo systemctl restart pahuna`) |
| Keys | `/etc/pahuna/secrets/` |
| Database | PostgreSQL 16, database `pahuna`, local only |
| Website | `/var/www/pahuna-website/current`, served by `/etc/caddy/sites/pahuna-website.caddy` |
| Pahuna's web server settings | `/etc/caddy/sites/pahuna-cloud.caddy`, from git; each deploy copies it |

## Real visitor addresses (do this before the demo form goes live)

Every visitor reaches this server through HAProxy on the Proxmox host (192.168.29.205), so without this every visitor looks like 192.168.29.205. That matters for two reasons:
- The website's forms allow 5 sends per 10 minutes from one address. With everyone on one address, the demo form would turn people away after the fifth visitor.
- The audit log would record the wrong address.

The fix is the PROXY protocol: HAProxy tells Caddy who each visitor is. **Do Caddy first, then HAProxy.** Caddy accepts connections with or without the PROXY header, so nothing breaks in between.

**1. On this server:** in `/etc/caddy/Caddyfile`, add the `servers` block inside the first `{ … }` (the global options), under `email`:

```
	servers {
		listener_wrappers {
			proxy_protocol {
				timeout 5s
				allow 192.168.29.205/32
			}
			tls
		}
	}
```

```bash
sudo nano /etc/caddy/Caddyfile
(cd / && sudo -u caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile) && sudo systemctl reload caddy
```

**2. On the Proxmox host (pve):** in `/etc/haproxy/haproxy.cfg`, add `send-proxy-v2` at the end of the `server` line in **both** Pahuna backends (`pahuna_http` and `pahuna_https`). For example:

```
    server pahuna 192.168.29.211:443 check send-proxy-v2
```

```bash
cp /etc/haproxy/haproxy.cfg /etc/haproxy/haproxy.cfg.before-proxy-$(date +%Y%m%d-%H%M%S)
nano /etc/haproxy/haproxy.cfg
haproxy -c -f /etc/haproxy/haproxy.cfg && systemctl reload haproxy
```

Leave CallMatrix's backends as they are.

**3. Check:** open `https://pahuna.cynatech.in` from your phone on 4G, then on this server run:

```bash
sudo tail -n 3 /var/log/caddy/pahuna-website.log | grep -o '"remote_ip":"[^"]*"'
```

It should show your phone's public address, not 192.168.29.205.

**To undo:** remove `send-proxy-v2` in HAProxy and reload it, then remove the `servers` block in Caddy and reload Caddy.

A new server set up with `sudo infra/native/install.sh --email … --proxy-from 192.168.29.205` gets the Caddy part by itself.

## Updating the website (pahuna.cynatech.in and its demo)

Nothing extra: the website comes from the same checkout. `git pull` (or `deploy.sh`) packs it on the server with `node infra/site/pack.mjs`, which only copies files and needs no build tools. It then runs `site-update.sh`, but only when the website's files changed since the last time.

To put a package from a PC in place by hand:

```bash
/opt/pahuna/app/infra/native/site-update.sh /tmp/pahuna-website.tar.gz
```

- Each version gets its own folder in `/var/www/pahuna-website/releases`, and the five newest are kept. The script prints the command that goes back to the previous one.
- The website's web server settings (`pahuna-website.caddy`) come from git, and every `deploy.sh` installs them.
- Don't run the package's own `install.sh` on this server. It is for a server that has only the website, and it would rewrite those settings.

**Prices and clients come from the console:**
- Change a price in **Plans & pricing**. The website and the demo show it within 5 minutes; nothing needs uploading.
- To list a client under "Hotels and restaurants that run on Pahuna", open the client and press **Show on website**. Only do this with the client's OK.
  - Shown: the name, town and logo. The logo is the identity's logo link, and only an `https://` link is shown.
  - Without a logo, its initials are shown.
