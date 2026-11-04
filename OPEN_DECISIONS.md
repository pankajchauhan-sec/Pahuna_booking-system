# Open decisions

The items you need to decide. Each has my recommendation. Closed decisions move to the bottom with the date and outcome.

| ID | Decision | My recommendation | Needed by | Status |
|---|---|---|---|---|
| D-01 | Product name | **Pahuna**, after a trademark search (IP India, classes 9 & 42) and a domain check | Before first client demo | Open |
| D-04 | CA review of GST rules and test cases (slab per night, meal-plan packages, laundry place of supply, advances/receipt vouchers, liquor/VAT, specified premises) | 1–2 paid hours with a CA who handles hotel clients | Before S1 ends (mid-Dec) | Open |
| D-05 | WhatsApp: Cynatech WABA (single sender) vs each hotel's own number | Cynatech single sender for owner summaries; **start Meta business verification now** | Start now; needed by S7 | Open |
| D-06 | Default retention: ID images N days after checkout; register data M years | Images 30 days, register data 3 years, both configurable; quick legal check | Before S3 | Open |
| D-09 | Hosting provider (India region) | DigitalOcean Bangalore or AWS Lightsail Mumbai; backups to Backblaze B2 / Cloudflare R2 | Before S0 ends | Open |
| D-10 | Real prices per plan | **Deferred by product owner.** Demo prices in use (Rooms ₹999/mo, Restaurant ₹999/mo, Both ₹1,699/mo; yearly = 10 months), editable in Pahuna Admin → Plans & pricing. Still to decide: final numbers, price by room count, offline edition surcharge. | Before first paid client | Open |
| D-24 | How clients pay Cynatech | UPI/payment-gateway link to **Cynatech's own** merchant account, auto-activating on payment (webhook), with a GST invoice from Cynatech. Manual "Activate" in Pahuna Admin as fallback. | Before first paid client | Open |
| D-32 | Code-signing certificate for the offline installer (in Cynatech's name) | Buy an OV code-signing certificate (~₹20–30k/yr). Without it Windows warns "unknown publisher" and a tampered installer is harder to tell apart from the real one. | Before the first offline install (S4) | Open |
| D-36 | Two PCs renewing as one (a cracker copies the device key *and* fakes the computer id) | Can't be told apart by signatures alone. Next: the cloud flags one licence renewing from two different networks within the same day as a `reuse_attempt`. Raises the bar further; the signed `.exe` (S4) makes faking the id much harder. | With S4 | Open |
| D-37 | Inno Setup on the build PC | The installer script is written but not yet compiled (this PC has no Inno Setup). Install Inno Setup 6 (free) on the build PC, run `pnpm --filter @pahuna/offline package`, and try the setup on a clean Windows 10/11 PC before the pilot. | Before the pilot | Open |
| D-38 | Tell the cloud which build is running | Send the signed manifest's version and hash with each renewal; the cloud alerts on builds Cynatech never released. A cracker can fake what is sent, so this is an extra signal, not proof. | S4 | Open |
| D-39 | Contact details on the product site | The site has no phone number, WhatsApp or email for Cynatech yet (none were invented). Add the sales number and email to the footer and the thank-you message, and set who gets notified of a new enquiry (email or WhatsApp) instead of checking the command line. | Before the site goes live | Open |
| D-40 | Site copy vs what is built | The site describes the planned v1 (check-in in under a minute, KOT routing, police register export, Tally export, Aadhaar QR scanner). Some of these arrive in S1–S5. Keep the site private, or label future features "coming", until they ship. | Before the site goes live | Open |
| D-41 | Who sets counter PINs, and where | The PIN switch works, but there is no screen yet to set or reset a PIN (the demo data has them). Proposal: each person sets their own PIN after first sign-in (Profile), and the owner can reset one in Staff & access. | S1 | Open |
| D-42 | Sending staff invites | The invite link is made and can be sent with WhatsApp click-to-chat or copied. Automatic sending needs the WhatsApp Business Platform (D-05) and the outbox worker. Until then the owner taps "Send on WhatsApp". | With D-05 | Open |
| D-31 | Invoice prefix length | The legal limit is 16 characters. `PREFIX/26-27/NNNN` leaves room for **9,999 invoices a year with a 5-letter prefix**, or 99,999 with 4 letters. Busy restaurants should use a prefix of 4 letters or fewer. Enforced in code. | Before S1 | Open |
| D-11 | Pilot properties | One remote homestay (local mode, from Feb), one city hotel, one hill-station hotel with a restaurant | By Jan 2027 | Open |
| D-13 | Service charge on restaurant bills (optional, must be removable per CCPA guidelines) | Off by default; if enabled, shown as optional and removable at billing | Before S5 | Open |
| D-15 | App store accounts: Apple Developer (~₹8.5k/yr) + Google Play (~₹2k once), under Cynatech's name | Accept; Apple needs a D-U-N-S number for an organisation account, which takes 1–2 weeks, so start in December | Before S4 | Open |
| D-17 | Single-device mode (one phone/tablet runs everything, no box) for 3–5 room homestays | Not in MVP: it needs a second database engine. Revisit after pilots if demand is real. | After pilot | Open |
| D-18 | Zomato / Swiggy order integration (a big Petpooja selling point) | Later phase. It needs an integration partnership with each aggregator. Delivery orders are entered manually in MVP. | After MVP | Open |
| D-19 | Loyalty points: in MVP as simple "1 point per ₹50, redeem as discount" or wait? | Capture customer mobile + visit history in MVP (cheap, useful); points redemption in phase 2 | Before S5 | Open |
| D-20 | Default print path: thermal printer for restaurant bills, A4 for room invoices? | Yes; switchable per document, and remembered per device | Before S5 | Open |

## Closed

| ID | Decision | Outcome | Date |
|---|---|---|---|
| D-02 | Approve PRD, architecture, plan | **Stack approved.** Changes: UI/UX is top priority (desk + admin panel); full offline edition for remote properties; Android + iOS apps; fill gaps as we go; full development after a stable MVP. Docs revised to v0.2. | 2026-10-30 |
| D-03 | Aadhaar approach | Verhoeff checksum + **masked storage only** by default; optional offline Secure QR verification with a USB scanner; no online auth; OVSE registration kept as a watch item via the pluggable verifier. | 2026-10-30 |
| D-07 | Offline strategy | Superseded: two modes, **cloud** and **local** (full offline, one source of truth per property, push-sync to cloud). Restaurant LAN fallback for cloud hotels in phase 2. | 2026-10-30 |
| D-08 | Widget + pre-arrival in phase 2 | Accepted (pre-arrival in phase 2; widget phase 2 or July). | 2026-10-30 |
| D-22 | Who uploads the client logo | **Cynatech only**, from Pahuna Admin. | 2026-10-30 |
| D-23 | Trial | **7 days**, everything included. Then **view-only** (view, print, export; no changes). Nothing deleted; buying a plan makes all data editable again automatically. | 2026-10-30 |
| D-25 | Cynatech's own admin | Separate "Pahuna Admin" app (Overview, Clients, Requests, Plans & pricing, System health) without hotel modules; client screens only via audited "Open as client" support sessions. | 2026-10-30 |
| D-21 | Subscription plans and locked identity | Three plans (Rooms, Restaurant, Rooms + Restaurant); modules outside the plan are greyed out and blocked by the server. Property name, legal details, GSTIN, invoice series and logo are set only by Cynatech; clients see them read-only and can request changes. | 2026-10-30 |
| D-14 | Offline edition hardware | Installed on the hotel's own **Windows PC/laptop, Intel i3 or better** (8 GB RAM + SSD recommended). Native Windows installer (Node + PostgreSQL as services), not Docker. | 2026-10-30 |
| D-16 | Internet for local installs | Online at least every 1–2 days; **automatic background sync/backup to cloud whenever online**; alert after 3 days without sync. | 2026-10-30 |
| D-28 | Logo | **Family:** main logo = Tibari with the doorway lamp; monogram/app icon = Doorway P with a tibari arch (≤ 32 px, all app-store icons). One-colour version for thermal bills. Still to do: a designer outlines the wordmark and makes print files, after the name check (D-01). | 2026-10-31 |
| D-30 | Development database | **Embedded PostgreSQL 16** (started from Node) for development, tests and CI. Docker only on servers. Same approach as the offline Windows edition. | 2026-10-31 |
| D-29 | Who manages staff and how they sign in | Client owner adds/removes staff in Admin → Staff & access. Cloud: `<slug>.cynatech.in` + mobile/email + password (or WhatsApp code). Offline: activation key, then registered email + password; staff switch with PIN. Housekeepers: phone app with push; supervisor sees Housekeeping only. | 2026-10-31 |
| D-26 | Sign-in and look | Client sign-in = owner/manager password or WhatsApp OTP, plus staff PIN on shared counters. Cynatech sign-in on a separate host with mandatory 2-step. Brand palette changed from pine green to "Midnight indigo". | 2026-10-31 |
| D-27 | Web addresses | **`pahuna.cynatech.in`** = product site (details, demo, purchase enquiry). Online clients = **`<hotel>.cynatech.in`** (short; kedarvista.com kept separate because it is a guest-facing listing site: trust and cookie-security reasons). Cynatech's own subdomain names are reserved and can't be given to a hotel. Move to a dedicated product domain once the name is final (D-01); it's a config change. | 2026-11-03 |
| D-34 | Offline edition is the main product | 80–90% of clients are offline. Priority: licence security against tampering, cracked copies and black-market keys. Cloud: two app containers behind HAProxy/nginx; standby PostgreSQL to follow. | 2026-11-03 |
| D-33 | A PC clock that was briefly far ahead, then corrected | Fixed by renewal: the cloud's signed real time resets the clock mark, and audit entries from before the renewal can't push it forward again. The sign-in screen tells staff to fix the clock first. | 2026-11-03 |
| D-35 | Licence alerts for Cynatech | Activation and renewal raise alerts (key reuse, revoked key, failed renewal, tampering reported by the PC, wrong clock, key guessing). Shown on the Pahuna Admin dashboard (designed in the prototype; command line until the admin app is built). An offline PC can only report when it is next online; one that never comes online stops when its licence runs out. | 2026-11-03 |
| D-12 | Git + GitHub private repo + Actions | Accepted with the stack; repo initialised at the start of S0. | 2026-10-30 |
