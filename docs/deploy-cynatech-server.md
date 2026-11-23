# First cloud server: the website's server (103.182.161.253)

The Pahuna cloud (console, licences, every cloud hotel) on the same Ubuntu server that already serves the product website `pahuna.cynatech.in`. DNS stays at Hostinger. The general guide, with the background for each choice, is [deploy.md](deploy.md).

**What changes on the server:**
- **Today:** nginx serves the website on ports 80/443.
- **After:** Caddy (in Docker) holds 80/443 and serves:
  - `pahuna.cynatech.in`: the website, from the same kind of files;
  - `admin.cynatech.in`: the Cynatech console;
  - `api.cynatech.in`: activation, licences and sync for offline PCs;
  - `demo.cynatech.in`;
  - every hotel's address.

  nginx is switched off, not removed, so going back is one command (step 8).

**Certificates:** these come from Let's Encrypt.
- The four fixed names get theirs at the first start.
- Each hotel gets its own the first time someone opens its address. That takes a few seconds, once, and only for hotels that exist in Pahuna.
- No DNS token is needed.

Commands run on the server as a user with `sudo`, unless they say "on your PC".

---

## 0. Look at the server first (send the output to the developer)

```bash
lsb_release -ds; nproc; free -h | head -2; df -h / | tail -1
sudo nginx -T 2>/dev/null | grep -E '^\s*(server_name|root|listen)\b' | sort -u
docker --version 2>/dev/null || echo "no docker"
ls -la /var/www
```

**Minimum:** Ubuntu 22.04 or 24.04, 2 CPUs, 4 GB RAM and 30 GB free. The recommended size is 4 CPUs and 8 GB.

If nginx serves **other sites** besides `pahuna.cynatech.in`, stop here. Caddy then has to pass those sites on to nginx; that's a small change, made before step 8.

## 1. DNS (Hostinger)

hPanel → **Domains → cynatech.in → DNS / Nameservers → DNS records**. Add one record:

| Type | Name | Points to | TTL |
|---|---|---|---|
| A | `*` | `103.182.161.253` | 300 |

- That one record covers `admin`, `api`, `demo` and every hotel.
- Leave `pahuna`, `@`, `www` and the mail records as they are; exact names win over `*`.
- Check it from your PC after 5–10 minutes: `nslookup admin.cynatech.in 8.8.8.8` should show `103.182.161.253`.

## 2. Docker and tools

```bash
sudo timedatectl set-timezone Asia/Kolkata
sudo apt update && sudo apt -y upgrade && sudo apt -y install git age unattended-upgrades
curl -fsSL https://get.docker.com -o get-docker.sh && sudo sh get-docker.sh
sudo usermod -aG docker $USER      # then log out and back in once
docker --version && docker compose version
```

If `ufw` is on: `sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw allow 443/udp`. Keep 22 (SSH) open. Don't open anything else.

## 3. The code (read-only deploy key)

```bash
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

## 4. The website's files

On your PC, in the project folder:

```
node infra/site/pack.mjs
scp dist/pahuna-website.tar.gz <user>@103.182.161.253:/tmp/
```

On the server:

```bash
R=/var/www/pahuna-website/releases/$(date +%Y%m%d-%H%M)
sudo mkdir -p "$R" && sudo tar -xzf /tmp/pahuna-website.tar.gz -C "$R" --strip-components=1
sudo ln -sfn "$R" /var/www/pahuna-website/current
ls /var/www/pahuna-website/current          # site  demo  brand  ...
```

## 5. Secret files (never in git)

On your PC, copy the licence key. It's the private half of the public key built into `Pahuna-Setup-1.0.0.exe`. Never make a new one on the server, or no offline PC can activate.

```
scp D:\secure\pahuna-licence-private.pem <user>@103.182.161.253:/tmp/licence.pem
```

On the server:

```bash
sudo mkdir -p /opt/pahuna/secrets/uidai && cd /opt/pahuna/secrets
sudo mv /tmp/licence.pem licence.pem
openssl rand -base64 32 | sudo tee id.key >/dev/null        # guest ID master key
sudo chown -R 1000:1000 /opt/pahuna/secrets
sudo chmod 700 /opt/pahuna/secrets /opt/pahuna/secrets/uidai && sudo chmod 400 /opt/pahuna/secrets/id.key /opt/pahuna/secrets/licence.pem
```

Copy `id.key` to `D:\secure` as well: `scp <user>@103.182.161.253:/opt/pahuna/secrets/id.key D:\secure\` (use `sudo cat` if needed). Without it, the passports in a restored backup can't be read.

## 6. Settings (.env)

```bash
cd /opt/pahuna/app && cp .env.example .env && chmod 600 .env
for v in POSTGRES_PASSWORD PAHUNA_APP_PASSWORD; do sed -i "s|^$v=.*|$v=$(openssl rand -base64 30 | tr -d '/+=' | cut -c1-32)|" .env; done
nano .env
```

| Setting | Value |
|---|---|
| `ACME_EMAIL` | an address that's read, e.g. `support@cynatech.in` |
| `WEBSITE_DIR` | `/var/www/pahuna-website` (already set) |
| `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID` | from Meta: WhatsApp → API setup (a permanent system-user token) |
| `WHATSAPP_TEMPLATE` | the approved template's name (one `{{1}}` in its body) |
| `WHATSAPP_TEMPLATE_LANG` | `en` or `en_US`, exactly as the template was created |
| `CYNATECH_WHATSAPP` | the team's own number, e.g. `9411134142`. It must not be the number that sends. |

Leave `CLOUDFLARE_API_TOKEN`, `SITE_SERVER_IP` and `TUNNEL_TOKEN` empty, and `PAHUNA_TUNNEL=0`.

## 7. Check before switching

```bash
cd /opt/pahuna/app
docker compose --env-file .env -f infra/docker-compose.yml --profile cloud config -q && echo "compose OK"
docker compose --env-file .env -f infra/docker-compose.yml --profile cloud build      # 5–10 minutes the first time
docker compose --env-file .env -f infra/docker-compose.yml --profile cloud run --rm --no-deps --entrypoint caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
```

All three must succeed. Send the output to the developer if one doesn't.

## 8. Switch: nginx off, Pahuna on

The website is down for about a minute during the switch.

```bash
sudo systemctl stop nginx && sudo systemctl disable nginx
docker compose --env-file .env -f infra/docker-compose.yml --profile cloud up -d
docker compose --env-file .env -f infra/docker-compose.yml --profile cloud ps          # db, api1, api2, caddy: running / healthy
docker compose --env-file .env -f infra/docker-compose.yml --profile cloud logs caddy --tail 40
```

Check from your PC, or better from a phone on 4G:
- `https://pahuna.cynatech.in`: the website, with a padlock.
- `https://admin.cynatech.in/api/health` and `https://api.cynatech.in/api/health`: `{"ok":true,...}`.
- `https://admin.cynatech.in`: the console's sign-in page.

**To go back** (the website on nginx again):

```bash
docker compose --env-file .env -f infra/docker-compose.yml --profile cloud stop caddy && sudo systemctl enable --now nginx
```

## 9. The first console account

```bash
docker compose --env-file .env -f infra/docker-compose.yml run --rm migrate \
  node node_modules/@pahuna/db/dist/cli/platform.js add you@cynatech.in "Your Name" admin
```

- It prints a one-time password and an authenticator secret, once. Add the secret to Google Authenticator or Microsoft Authenticator.
- Sign in at `https://admin.cynatech.in`.
- Add a second admin from **Console users**, so the business never depends on one phone.

## 10. WhatsApp test

```bash
docker compose --env-file .env -f infra/docker-compose.yml exec api1 node scripts/whatsapp-test.mjs
```

The team's phone gets "Pahuna test message…". If it doesn't arrive, the command says why.

## 11. Register the offline build

In the console, go to **Releases → Add**:
- version `1.0.0`;
- fingerprint `19f3a2e51431ade50b092d472c2cfe344b1357e4289f904268ee09236d959044`.

## 12. Backups (before the first real hotel)

On your PC, once, make the backup key: `age-keygen -o D:\secure\pahuna-backup.key`. It prints `Public key: age1…`. Then on the server:

```bash
cd /opt/pahuna/app && nano .env          # BACKUP_AGE_RECIPIENT=age1...
sudo mkdir -p /var/backups/pahuna /var/log/pahuna && sudo chown $USER: /var/backups/pahuna /var/log/pahuna
infra/scripts/backup.sh                  # once by hand
crontab -e                               # add:  30 2 * * * /opt/pahuna/app/infra/scripts/backup.sh >> /var/log/pahuna/backup.log 2>&1
```

Set up the off-site copy (`BACKUP_OFFSITE`) as in [deploy.md](deploy.md), step 8, before real hotels move in.

## Updates after this

```bash
cd /opt/pahuna/app && infra/scripts/deploy.sh
```

It pulls `main`, backs up, migrates, and restarts the two API copies one at a time, so hotels see no downtime.
