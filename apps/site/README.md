# pahuna.cynatech.in

The product site: what Pahuna does, the two editions, the clickable demo and the purchase enquiry form. Plain HTML, CSS and JavaScript, with no build step.

| File | What it is |
|---|---|
| `index.html` | The page. Each translatable element carries its Hindi text in `data-hi`. |
| `site.js` | Hindi/English switch and the enquiry form (posts to `/api/enquiry`) |
| `site.css` | Brand tokens from `design/design-system.md` (Midnight indigo), light and dark |
| `img/` | Screenshots of the demo at 1366×768 from `/demo/?tour#<screen>`: desk, bookings, restaurant (pos), kitchen (kds), housekeeping (hk), billing; each also as `-hi.png` with `&lang=hi`. Retake them when the screens change. |
| `img/photos/` | Public-domain (CC0) photographs (stays, food, the welcome view), WebP + JPEG; no credit line needed. Sources and the file names to use for the owner's own photos: `img/PHOTOS.md`. |
| `img/app/` | Screenshots of the real web app (demo hotel) for "What Pahuna does today", `-en`/`-hi`, WebP + JPEG. |
| `serve.mjs` | Local preview with the same paths as production: `node apps/site/serve.mjs` |
| `build-pages.mjs` | Writes the content pages from their text, with one shared layout: `hotel-software.html`, `homestay-software.html`, `restaurant-billing-software.html`, `form-c-software.html`, `switch-to-pahuna.html`, `integrations.html`, `video.html`, `trust.html`, `blog/`, plus `sitemap.xml` and `robots.txt`. Change a page there, then run `node apps/site/build-pages.mjs` and commit both. |

**In production:** deployed on its own, apart from the software, on Ubuntu with Caddy and no Docker. Caddy serves this folder, `/demo/` (the v2 prototype) and `/brand/`. Once the software is live, it forwards only `/api/enquiry` to it over HTTPS. Publish: `node infra/site/pack.mjs`, upload, `sudo ./install.sh` (`infra/site/README.md`).

**Copy rule (D-40):** the page lists only what is built (checked against CHANGELOG.md in S12). When a feature ships, add it; never describe a planned one. `terms.html` and `privacy.html` are final (version 1.0, in force from 18 December 2026; D-91). Change their text in both languages, then bump the version line.

**Live demo form:** every link to `/demo/` first asks for four details (name, mobile, property, town) and what the visitor runs.
- The details go to Cynatech's enquiries as a demo lead (`source: demo`). They are kept in the browser for 90 days, so the form isn't asked again.
- If the enquiry can't be saved (offline, the cloud down, too many tries), the visitor still gets the demo.
- `/demo/` opened directly goes to `/?demo=…` first.
- Screenshots of the demo: add `&lead=skip` to the address.

**Video:** `video.html` plays the real screenshots one after another. To show a recorded video instead, put its YouTube id or `.mp4` path in `data-video` (`build-pages.mjs`). The script to record is in `docs/marketing/video-script.md`.
