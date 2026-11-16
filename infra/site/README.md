# The product website on its own server

`pahuna.cynatech.in`: what Pahuna does, the clickable demo (`/demo/?tour`), terms, privacy and the purchase
enquiry form. It runs on a **separate machine** from the Pahuna software, so either one can be rebuilt, moved or
go down without the other:

| | Website server (this folder) | Pahuna server (`infra/docker-compose.yml`) |
|---|---|---|
| Serves | `pahuna.cynatech.in` | every hotel `*.cynatech.in`, `admin.cynatech.in`, `demo.cynatech.in` |
| Holds | plain files: `apps/site`, `design/prototypes/v2` (demo), `design/brand` | the database, guest data, secrets |
| Certificate | normal (HTTP-01), no DNS token | wildcard (DNS-01, Cloudflare token) |
| Deploy | `infra/site/deploy.sh` | `infra/scripts/deploy.sh` |
| Backup | nothing to back up (everything is in git) | `infra/scripts/backup.sh` |

The only link between them: the enquiry form posts to `/api/enquiry` on the website, and the website's Caddy
forwards it over HTTPS to `https://admin.cynatech.in/api/enquiry`. If the Pahuna server is down, the website and the
demo still work; only the form shows an error.

The **clickable demo** (`/demo/`) is part of the website: made-up data that lives only in the visitor's browser. The
**live demo hotel** (`demo.cynatech.in`, real software, wiped nightly) stays on the Pahuna server (`infra/demo`).

## First set-up

Any small Linux machine with Docker (1 CPU, 1 GB RAM), or a small cloud VM.

1. DNS: `A pahuna.cynatech.in` → this machine's public IP. (Remove it from the Pahuna server's records.)
2. Open ports 80 and 443 to the internet (the certificate needs port 80 once, then every 60 days).
3. ```bash
   git clone https://github.com/pankajchauhan-sec/Pahuna_booking-system.git pahuna && cd pahuna
   cp infra/site/.env.example infra/site/.env      # check the three lines
   infra/site/deploy.sh --no-pull
   ```
4. On the **Pahuna server**, put this machine's IP in `.env` as `SITE_SERVER_IP=<ip>/32` and redeploy
   (`infra/scripts/deploy.sh`). Without it the form still works, but the enquiry limit (5 per 10 minutes) counts the
   website server as one visitor for everybody.
5. Check: `https://pahuna.cynatech.in` opens, `/demo/?tour` runs, `/terms` and `/privacy` open, and a test enquiry
   shows in Pahuna Admin → Enquiries.

## Publishing a change

```bash
infra/site/deploy.sh
```

It pulls, rebuilds the image and restarts in a few seconds; the certificate is kept in the `sitedata` volume.

## Preview on a laptop

`node apps/site/serve.mjs 8095` → http://localhost:8095 (same paths as production; start an API on :3000 to try the
form).
