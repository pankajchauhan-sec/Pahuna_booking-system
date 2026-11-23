# Pahuna product website: deploy on Ubuntu (no Docker)

`pahuna.cynatech.in`: what Pahuna does, the clickable demo (`/demo/?tour`), terms, privacy and the purchase
enquiry form. Only plain files: no database, no hotel data, no passwords. It is deployed **on its own**, apart from
the Pahuna software, so changing or breaking one never touches the other.

## What goes where

| On your PC (the repo) | In the package | On the server |
|---|---|---|
| `apps/site/` | `site/` | `/var/www/pahuna-website/current/site` |
| `design/prototypes/v2/` (the demo) | `demo/` | `/var/www/pahuna-website/current/demo` |
| `design/brand/` (logos) | `brand/` | `/var/www/pahuna-website/current/brand` |
| `infra/site/install.sh` | `install.sh` | writes `/etc/caddy/sites/pahuna-website.caddy` |

Each install goes into a new folder under `/var/www/pahuna-website/releases/`, and `current` points to it, so an
update switches in one step and an older version is one command away.

**Caddy** (the web server) runs directly on Ubuntu and gets the HTTPS certificate by itself. Its main file
`/etc/caddy/Caddyfile` only loads one file per project from `/etc/caddy/sites/`. When the Pahuna software comes to
this server later, it gets its own folder and its own `/etc/caddy/sites/<name>.caddy`; the website's files stay as
they are. (Or it goes to another server; nothing here changes.)

## 1. Make the package (on your PC)

```
node infra/site/pack.mjs
```

It makes `dist/pahuna-website.tar.gz` (about 5 MB): the website, the demo, the logos and `install.sh`. The `VERSION`
file inside says which commit it came from.

## 2. Before the first install

- **DNS:** an `A` record `pahuna.cynatech.in` → the server's public IP. Wait until `ping pahuna.cynatech.in` shows it.
- **Ports 80 and 443** open to the internet (router / cloud firewall). The installer opens them in `ufw` if `ufw` is on.
- Nothing else may be using ports 80 and 443 on the server (for example Apache or nginx: `sudo ss -ltnp | grep -E ':80|:443'`).

## 3. Upload and install

From the PC (PowerShell, or WinSCP if you prefer dragging the file):

```
scp dist\pahuna-website.tar.gz <user>@<server-ip>:~/
```

On the server:

```bash
tar -xzf pahuna-website.tar.gz
cd pahuna-website
sudo ./install.sh
```

The first time it asks for the address (`pahuna.cynatech.in`) and an email for the certificate, installs Caddy from
Caddy's own Ubuntu repository, copies the files and starts serving. Open `https://pahuna.cynatech.in` (the first
visit can take a minute while the certificate is issued).

## 4. Check

- `https://pahuna.cynatech.in` opens; `/demo/?tour` runs; `/terms` and `/privacy` open.
- The enquiry form: until the Pahuna software is live it can't save enquiries, so it says so and offers
  **"Send it on WhatsApp instead"** with the visitor's details already typed in (to +91 94111 34142).

## Updating the website later

Make a new package on the PC (step 1), upload it, and on the server:

```bash
rm -rf pahuna-website && tar -xzf pahuna-website.tar.gz && cd pahuna-website && sudo ./install.sh
```

It reuses the saved settings (`/etc/pahuna-website.conf`), so it asks nothing.

**Go back to the previous version:** `ls /var/www/pahuna-website/releases/`, then
`sudo ln -sfn /var/www/pahuna-website/releases/<older folder> /var/www/pahuna-website/current` (instant, no restart).

## When the Pahuna software is live

Connect the enquiry form to it (enquiries then land in Pahuna Admin → Enquiries):

```bash
cd pahuna-website && sudo ./install.sh --api admin.cynatech.in
```

and on the Pahuna server set `SITE_SERVER_IP=<this server's IP>/32`, so the enquiry limit counts each visitor.
`sudo ./install.sh --no-api` disconnects it again.

## If something is wrong

| Problem | Look at |
|---|---|
| Site doesn't open | `systemctl status caddy` and `journalctl -u caddy -n 50` |
| Certificate error | DNS not pointing here yet, or port 80 blocked; Caddy retries by itself |
| Visits | `/var/log/caddy/pahuna-website.log` |
| Which version is live | `cat /var/www/pahuna-website/current/VERSION` |

## Preview on your PC

`node apps/site/serve.mjs 8095` → http://localhost:8095 (same paths as the server).
