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

**In production:** deployed on its own, apart from the software, on Ubuntu with Caddy and no Docker. Caddy serves this folder, `/demo/` (the v2 prototype) and `/brand/`. Once the software is live, it forwards only `/api/enquiry` to it over HTTPS. Publish: `node infra/site/pack.mjs`, upload, `sudo ./install.sh` (`infra/site/README.md`).

**Copy rule (D-40):** the page lists only what is built (checked against CHANGELOG.md in S12). When a feature ships, add it; never describe a planned one. `terms.html` and `privacy.html` are drafts until the lawyer's review (D-91).
