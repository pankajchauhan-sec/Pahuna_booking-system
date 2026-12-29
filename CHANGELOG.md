# Changelog

All notable changes to this project are documented here. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versioning: [SemVer](https://semver.org/).

## [Unreleased]

## [1.4.3] - 2026-12-24

### Fixed
- **The offline PC syncs again after its change numbers grow a digit.** The PC sorted its waiting changes as text, so "100" came before "99". From then on, every batch said it went "up to 99" while carrying change 100 or later, and the cloud refused it ("bad range", shown by 1.4.2's Cloud copy). Present since offline sync began. After updating, press **Send everything again** in the console once: with more than 2,000 waiting changes, the old order could have skipped some.
- **Installing over an older version no longer stops Pahuna from starting.** The installer left the previous version's screen files behind, and Pahuna's own file check refused to start ("file_added: web/assets/…"). It now removes the old screens and migrations first; the hotel's data, in C:\ProgramData\Pahuna, is not touched.

## [1.4.2] - 2026-12-24

### Fixed
- **Sync no longer breaks on large batches with Hindi text.** The PC measured each batch in letters, not bytes. Hindi takes 3 bytes a letter, so a batch could pass the cloud's 1 MB limit and be refused every time, and the PC never got past it.
- **A sync that hangs no longer stops all later syncs.** One still running after 10 minutes is treated as stuck, and the next one starts.
- **The real reason a sync or renewal failed** is kept and logged, not a plain "no internet": for example no DNS, a connection cut by a firewall or antivirus, an antivirus checking HTTPS, a slow line, or the cloud refusing the data. The log notes each problem once, and notes when syncing works again.
- **`logs\pahuna.log` is always written** when Pahuna starts, also on PCs that start it with a console window (those logged nothing).
- **Website "Hotels using Pahuna"** shows an uploaded logo, not only an https link (a client with an uploaded logo showed its initials).

### New
- **Admin → Business details → Cloud copy** (offline PC): when the hotel's data last reached the cloud, the last try, how many changes are waiting, the problem in plain words (English and Hindi), and **Sync now**.
- **Console → client → Licence and PC → Sync, as the PC reports it:** after every attempt (every 2 minutes while Pahuna runs), the PC sends a small signed note even when the sync fails, so the console shows *why* a PC isn't syncing. **Send everything again** (admin, support) makes the PC queue all its data for its next sync.
- Migration `0036`.

## [1.4.1] - 2026-12-19

### Fixed
- **On the offline PC, the plan comes from the signed licence everywhere.** The PC's access check read the plan saved in its own database, so after Cynatech changed a PC hotel's plan, screens could open while the server still said "This is not part of your plan".
- **Adding a build in Console → Releases closes its "Unknown build" alerts.** A PC that installed a build before it was registered kept the alert open after the build was added (migration `0035`).
- **Signing in on the internet to a hotel that runs on its own PC** no longer says "on this computer". It says this is the owner's online summary, that its password is separate from the PC's, and that staff sign in on the PC. (The PC's passwords never leave the PC, so the PC password doesn't work on the web address.)
- Docs: the 1.4.0 build fingerprint (install guide, 5.2).

### Website
- Restaurant page: a section on the Online orders add-on, with its own link (`#online-orders`). Home page: Online orders and free WhatsApp updates next to White label. "Ask about Online orders" fills in the enquiry message. Privacy policy: what the order page keeps.
- Docs: `docs/online-orders-go-live.md`, the steps to put a restaurant on online orders and to promote it.

## [1.4.0] - 2026-12-19

### New: online orders from the restaurant's own link and QR code (add-on, D-124)
- **The customer's order page** at `<client>.cynatech.in/order`, in English and Hindi, with no app and no sign-in. It shows the menu (sold-out dishes greyed out, veg marks, search), a cart, the customer's details (name, mobile, company, a building picked from the restaurant's list, floor, delivery time or as soon as possible, a note) and cash or UPI on delivery. Prices always come from the menu; the server works them out again. The customer's details are remembered on their phone for the next order.
- **The status page** follows the order: sent → preparing (with the promised time) → on the way → delivered, or the reason it was rejected. It refreshes by itself, has **Send order on WhatsApp** (the order written out to the restaurant's number) and **Call**, and never shows the phone number.
- **On the restaurant screen**, a new order rings every few seconds until someone answers. **Accept** with 15–90 minutes turns it into a delivery order at the customer's prices and sends the KOT. **Reject** asks for a reason (quick reasons, or the cashier's own). Then **Out for delivery** and **Delivered**, through the existing delivery flow. Each step has a one-tap message from the restaurant's own WhatsApp (free; staff press Send). **Pause orders** works at a rush hour.
- **Admin → Online orders** (owner): hours, which outlet's menu, delivery charge, minimum order, buildings, the restaurant's WhatsApp, a note, and which dishes show online. It also has the order link, a printable QR poster, and a free WhatsApp Business setup guide.
- **The offline PC** fetches new orders from the cloud every 15 seconds while it has internet, signed with its device key, and sends each change of status back. If it is silent for 3 minutes, the order page says closed, so nobody orders into a switched-off computer.
- **Console → client → Online orders** (admin): on or off, billed like white label; an offline PC picks it up at its next sync. The panel shows when the PC last fetched orders.
- Limits: 10 orders per connection in 10 minutes (counting only placed orders), and 3 unanswered orders per mobile.
- Migration `0034`; user guide "Online orders" (English and Hindi).

## [1.3.0] - 2026-12-18

### New: online updates for the offline PC (D-123)
- **Console → Releases → Offer to customers**: paste the build's signed `pahuna-update.json`, the installer's https:// download address and what's new (English and Hindi). Stop offering any time.
- Every offline PC on an older version gets the offer with its next sync (every 2 minutes), downloads the installer in the background (a broken download resumes), and checks Cynatech's release signature, the size and the SHA-256. Anything that doesn't match is deleted; an offer not signed with the release key is ignored.
- The dashboard shows **Pahuna 1.3.x is ready — Update now** to the owner (others see that an update is coming). **Nothing installs by itself.** Update now takes a backup first, then starts the installer as a one-time Windows task, so stopping Pahuna doesn't stop the installer; every screen waits and reloads into the new version.
- An install that didn't finish is shown to the owner at the next start (still on the old version, data safe) with **Try again**.
- The website server serves installers from `/downloads/` (`/var/www/pahuna-downloads`).
- The sign-in failure limit (1.2.5 security pass) now uses Fastify hooks instead of a Nest interceptor.

### Fixed
- **The screen no longer slides around.** Scrolling with a laptop touchpad past the end of a list made Edge bounce the whole app up, down or sideways and leave an empty strip at the edge (seen on a hotel's front desk). The bounce and swipe-back are off; only the page area scrolls.

## [1.2.5] - 2026-12-18

### Fixed
- **An uploaded logo could not be saved.** The server refused any field longer than 2,000 characters and an uploaded logo is about 40,000, so Save said "This is needed" under the logo. A logo may now be as long as the logo limit allows (100 KB), and a field that is really too long says "At most … characters". Upload a picture or paste a link: either one is enough.

### Changed
- **A Business details change asked for on the hotel PC now reaches Cynatech's Requests inbox**, with the uploaded logo, like a request from the website. The PC sends it over the internet, signed with its own device key (as with licence renewals), so only the activated PC can send one; a resend after a dropped connection is kept once. When Cynatech applies it, the PC gets the change within minutes (the next sync). With no internet, the screen says so and offers WhatsApp, the QR code and Copy as before.
- The test for logos now uses a real-sized upload (40 KB) instead of a 33-byte header, which is how the length limit slipped through.

### New prices (D-10, from 18 December 2026)
- **Rooms ₹499, Restaurant ₹399, Rooms + Restaurant ₹799 a month per property, + GST** (were ₹699 / ₹799 / ₹1,099). A year is still 10 months. The combo card shows its saving against buying both ("Save ₹99 every month"), worked out from the live prices, so it stays right if a price changes in the console.
- The website, its demo, the console's built-in defaults and the demo seed all use the new list; migration `0032` also moves any price already saved in the console.

### Website ready for go-live
- **White label on the product page and in the demo.** A new "Your brand. Our engine." section lists what changes (name, logo, colour, bills, e-mails, the offline PC), the add-ons (White label; your own web address on request) and a "Get the best price from Cynatech" button that fills in the enquiry for the call. A preview cycles through three example hotels in their own colours. The demo's Admin home and plan picker have the same card, where a colour swatch re-tints the whole demo.
- **A new footer on every page**: links grouped as Product, Learn and Company, shown as buttons with no underline; the page you are on is highlighted, and on the home page the section in view (Prices, White label, Contact) lights up as you scroll. "White label" is also in the top menu.
- **Privacy Policy and Terms of Service are final** (version 1.0, English and Hindi): DPDP Act 2023 and Rules, IT Act 2000, CERT-In; named Grievance Officer with reply times; what the offline PC sends; browser storage; retention; breach reporting; licence and fair use; ending and data export; liability; Dehradun courts. They are now indexed and in the sitemap.
- The demo's plan picker no longer says prices are "still to be decided".
- Removed the old `pahuna-vs-petpooja.html` redirect (D-120: no competitor names).

### Security (VAPT, 18 December 2026; report kept outside the repository)
- Sign-in doors (login, support, password and PC reset, owner reset request, invite, pairing) now allow at most 20 failed tries a minute per connection; the Cynatech console allows 10. Successful sign-ins never count.
- New setting `TRUST_PROXY` (default true, behind Caddy); the offline PC sets it to false so a device on the hotel network can't fake its address.
- Android app 1.0.2: backup of app data turned off (the session can't move to another phone through a cloud backup).
- Website: `Permissions-Policy` header (camera only for the site itself, for the demo's QR scan).
- Dependencies: i18next 26.3.4, vite 7.3.8, vitest 3.2.6; overrides for semver, ws, cross-spawn, tinypool, minimatch. `pnpm audit --prod`: no known vulnerabilities.

### Database
- Migration `0031_pc_identity_request.sql`: `identity_request.pc_nonce` and `licence_identity_request()`.
- Migration `0032_prices_2026_12.sql`: the new built-in prices.

## [1.2.4] - 2026-12-18

Feedback from installing on the first client's PC.

### Changed
- **Every password box has Show / Hide**, including the owner's reset on the hotel PC, invites, My profile and the console, so people can check what they typed.
- **Sign-in page in two halves on a laptop or PC.**
  - Left: what the software does (front desk, restaurant and kitchen, GST bills, safety) and a tip that changes every 7 seconds.
  - Right: the sign-in card.
  - On phones only the card shows.
  - With white label, the client's name replaces Pahuna and the Pahuna mark is left out.
- **Hindi names write themselves.** Typing the English name of a room type, menu item, menu category, kitchen station or stock item fills the Hindi box.
  - Works offline: a list of about 250 common hotel and menu words, plus Hindi spelling by sound for other words (Paneer Tikka → पनीर टिक्का).
  - An **Auto** mark shows until someone edits the Hindi. After that it is never overwritten.
- **Scrollbars** are thin and in the app's colours everywhere. The left menu has none (it still scrolls). The PC got this only now: 1.2.3 was built before the fix.

### Logo
- **Upload the logo as a picture.** In the console's business details and in the hotel's "Request a change":
  - PNG, JPG or WebP up to 8 MB.
  - The picture is checked, resized to 320 px and kept as a small WebP (at most 512 × 512 and 100 KB), so it also reaches offline PCs and prints on bills.
  - The server checks the type, pixel size and file size again.
- **A pasted link is test-loaded.** It tells you if the link is a web page (a Drive or Instagram page) instead of a picture, or if the picture is too big, with the size to use. Only https links are accepted.
- **Why logos didn't show on the PC:** the licence renewal never carried the logo. It does now (with white label, 2026-12-18), and 1.2.4 applies it.

### Request a change on an offline PC
- The dialog explains that **Send on WhatsApp** opens WhatsApp on that computer (the app or WhatsApp Web) with the message to Cynatech already written. It goes from the client's own WhatsApp; nothing needs setting up.
- A **QR code** opens the same message on a phone, for a PC without WhatsApp or internet.
- **Copy the request** copies it for email.
- An uploaded logo can't go inside the text, so the message says the picture follows in the same chat.

### White label, a paid add-on (2026-12-18)
- **A client's own name, colour and logo instead of Pahuna's.** Cynatech turns it on in the console: client → **White label (add-on)** → product name and brand colour, with a light and dark preview. Only an admin can (it is billed); support and sales see whether it is on. The logo is the one in Business details.
- **What changes for the client:** the sign-in page (their name, their colour, no "Powered by Pahuna"), the browser tab (their name and logo), the left panel (their logo), every button, link and highlight in their colour (dark mode gets a lighter shade worked out to stay readable), the word "Pahuna" in screen texts, the bill's "Powered by Pahuna" line and the "Pahuna · Cynatech" line under e-mailed invoices. The Help link to Pahuna's website is left out.
- **Readable by rule:** a colour that white text can't be read on (below 4.5 : 1) is refused, in the console and by the API.
- **Offline PCs** get the name, colour and logo with their next licence renewal (signed, like the GSTIN). PCs on 1.2.3 or older ignore them until updated.
- **Not covered yet:** the Windows installer and its "Pahuna is starting" page, the Android app and the help guides still say Pahuna; a client's own web address is set up by hand on the server. See D-122.
- Database: migration `0030_white_label.sql` (`property.white_label`, `brand_name`, `brand_color`; console action `set_brand`).

### App and website polish from the first client demo (2026-12-17)
- **Restaurant with no tables yet.** Dine-in showed an empty area, so a new restaurant couldn't start an order. Now it says there are no tables. The owner or manager can add ten (T1–T10, 4 seats) in one tap, or open Settings → Restaurant → Tables (`?tab=tables` opens that section). Other staff are told to ask the manager.
- **Left panel.** The menu still scrolls by wheel, touch and keyboard, but without the white scrollbar on the dark panel (`no-scrollbar` in `apps/web/src/styles.css`).
- **Website: no blank band in the feature cards.** When a card is stretched by a taller one beside it (Money and compliance next to Owner), its screenshot now fills the space instead of sitting at the bottom under a gap.
- **Website: faster on phones and tablets.**
  - The screen slider pictures are WebP instead of PNG (2.2 MB → 0.77 MB for all 12), and the home page's first load on a phone went from about 1.7 MB to 1.0 MB. The PNGs stay for link previews (`og:image`).
  - Caddy now tells browsers to keep images and fonts for a day, and the stylesheet and script for 10 minutes (`infra/native/pahuna-website.caddy`).

### Server updates with one `git pull` (2026-12-15)
- **GitHub builds the screens.** Every push to `main` or `staging` runs **Actions → Screens package** (`.github/workflows/screens.yml`). It builds them and stores the package on the GitHub release `screens`, named after the screens' sources (`infra/native/screens-key.sh`). The newest 20 are kept.
- **`deploy.sh` downloads them.** It downloads the package that matches its checkout, and waits up to 20 minutes when GitHub is still building it. There's no `pack-web.mjs` on the PC and no `scp`. `--web <package>` still works, and `--build-screens` builds on a server with AVX2.
- **The website updates with it.** `deploy.sh` packs the website on the server (`infra/site/pack.mjs`, a copy of files only) and runs `site-update.sh`, when its files changed.
- **`git pull` deploys.** `deploy.sh` installs a `post-merge` hook in the server's checkout, so a `git pull` on `main` that brings new commits deploys by itself. It does nothing while `deploy.sh` itself is pulling.
- Docs updated: install-and-migrate.md 2.6–2.8 and 2.13, and deploy-cynatech-server.md.

### Fixed: setting up a hotel PC stopped at "Cannot POST /licence/activate" (2026-12-15)
- The cloud serves the screens and the API from one address, with the API under `/api`. The hotel PCs call activation, licence renewal and sync without `/api`, so the cloud treated those calls as page requests and refused them. Setup then stopped with "Activation did not work: Cannot POST /licence/activate".
- The cloud now sends `/licence/...` and `/sync/...` to the API. This is fixed on the server alone: setup files already handed out (1.1.0 and 1.2.0) work again with no new download. A test covers it.

## [1.2.3] - 2026-12-16

### Fixed: Pahuna did not start on a laptop running on battery
- With 1.2.2 the hotel laptop stayed on "Pahuna is starting…" and `logs` stayed empty, so `pahuna.exe start` was never run. The startup task was made with `schtasks.exe`, which only starts a task on mains power and stops it after 3 days.
- The installer now makes the task with PowerShell (`StartPahuna` in `installer/pahuna.iss`). It starts at boot on battery too, keeps running on battery, has no time limit, and restarts Pahuna up to 3 times. Without PowerShell, the old `schtasks` task is the fallback.
- The task is created and started after activation, and also on an update.

## [1.2.2] - 2026-12-16

The hotel PC showed "localhost refused to connect" after installing 1.2.1, because the window opened before Pahuna had started (or Pahuna did not start), and nothing said why.

### Fixed
- **No more "can't reach this page".** The Pahuna shortcut first opens a "Pahuna is starting…" page (`installer/starting.html`, in the signed package). It checks every 1.5 seconds and opens Pahuna as soon as it answers. After two minutes it says what to do and where the log is. On a counter computer it says it is waiting for the main computer.
- **Pahuna keeps a log.** Started in the background (the Windows task at boot), Pahuna writes what it prints to `C:\ProgramData\Pahuna\logs\pahuna.log` (about 1 MB, plus one older file). A start that fails now says why there.
- Includes the fix below, from after 1.2.1.

### Fixed: Pahuna no longer closes when its database stops mid-task
- If the database stopped while a backup, sync or setup step had it open (for example the PC shutting down), Node treated the dropped connection as a crash and closed Pahuna. Now that step fails and says so ("Backup failed: …"), and Pahuna keeps running. The offline app opens these connections through `apps/offline/src/db-client.ts`.
- This made the CI tests fail after 1.2.1. All the tests passed, but this crash came up as an error during the run.

## [1.2.1] - 2026-12-16
Offline edition 1.2.1. It fixes the two problems from the first real install on a hotel PC.

### Fixed
- **"Activation did not work: The local database did not start."** PostgreSQL refuses to run with administrator rights. Both the installer (which runs activation) and the startup task (the SYSTEM account) have them, so the database never started, during setup or after a restart. The dashboard then couldn't open.
  - On Windows the database is now started with `pg_ctl`, which drops those rights first (`packages/db` `embedded.ts`).
  - A copy left running by a crash or power cut is stopped first.
  - When it still won't start, the message carries PostgreSQL's own last log lines (`C:\ProgramData\Pahuna\db\postgres.log`) instead of nothing.
- **Pahuna opened as a browser tab.** The desktop and Start shortcuts, and "Open Pahuna" at the end of setup, now open it in its own window: Microsoft Edge's app mode, with no address bar or tabs, and its own taskbar icon. Without Edge it falls back to the usual browser.
- Updates and uninstall now stop the database properly before replacing or removing files.

## [1.2.0] - 2026-12-15
Offline edition 1.2.0 and Android app 1.0.1. The release includes everything below since 1.1.0: moving in and out, and loyalty points with offers on WhatsApp.

### Installs on every hotel PC, with Pahuna's own icons (2026-12-15)
- **Android app 1.0.1** now shows Pahuna's icon instead of the framework's placeholder: an adaptive icon, a round icon and the legacy icons in every density. The splash screen is night indigo with the Pahuna logo, on Android 12+ too. Phones on 1.0.0 update over it, since the signing key is the same.
- **One installer for every PC.** It asks what the computer is for:
  - **Main computer**, which keeps the hotel's data. It needs 64-bit Windows 10 or 11.
  - **Counter computer**, which opens Pahuna from the main computer: only shortcuts to `http://<main computer>:8080`.
  - **32-bit Windows** now installs as a counter computer instead of stopping with an error. The hotel's database (PostgreSQL) has no 32-bit Windows version, so a 32-bit PC can't be the main computer.
  - Updates keep the choice made the first time, USB updates included.
- **Dependencies are included.** The installer carries Microsoft's Visual C++ 2015-2022 runtime, which PostgreSQL needs, and installs it quietly only on a PC that doesn't have it. `package.mjs` downloads it once from Microsoft and refuses it unless Windows confirms Microsoft's signature.
- **Pahuna's icon and name** are now on `pahuna.exe` (Explorer, Task Manager), the installer, the desktop and Start shortcuts, and Apps & features. Before, they showed the Node.js icon.
- `design/brand/make-app-icons.py` makes every icon and splash from the brand SVGs.
- Windows older than 10 gets a plain message with what to do, instead of the installer's default text.

### Loyalty points and offers on WhatsApp (2026-11-25, D-121)
- **Loyalty points by mobile number**, shared by a hotel guest and a restaurant customer with the same mobile. The owner turns them on in **Admin → Loyalty & offers** and sets:
  - points per ₹100;
  - what a point is worth;
  - from how many points they can be used.
- **Earned** on a restaurant bill when it is paid, and on a room bill at checkout. Only what was paid in money or on credit earns.
- **Used to pay part of a bill:**
  - at **Settle** in the restaurant (pay mode `points`), the rest paid as usual;
  - at the desk (**Take payment → Use points**), never more than is still due for the stay.
- **Points are not money.** They never come back as cash, and stay out of the collection report, the night audit's collections and the cash drawer. The restaurant settlement report has a "Paid with loyalty points" row. GST is charged on the full bill.
- A refund or credit note takes back what its bill earned, in proportion. The owner can adjust a member's points by hand, with a reason (audited).
- **Offers on WhatsApp**, only to people whose latest answer was yes. The answer is asked at the restaurant counter (new) and at check-in (as before); a "stop" is recorded at once.
  - Campaigns filter by who (everyone, room guests, restaurant customers), when they came (within N days or not for N days) and minimum points.
  - `{name}`, `{points}` and `{hotel}` are filled in, and "Reply STOP to stop these messages." is always added.
  - Each message is sent from the hotel's own WhatsApp, one tap at a time. Progress is kept, and anyone who said stop is held back.
  - At most 1,000 people per campaign.
- Guides: `loyalty.md` in English and Hindi. "Download all my data" now includes points, offer answers and campaigns.
- Website: points and offers on the homepage, the restaurant page and the Integrations page.
- Migration 0029.

### Moving in and out: bookings and old bills, no other companies named (2026-11-24, D-100, D-120)
- **No other company is named** on the website, in the screens, the import templates or the guides (compliance, D-120).
  - The comparison page is replaced by a neutral **"Moving to Pahuna"** page (`/switch-to-pahuna.html`). The old address forwards there and is not indexed.
  - The import hints now say "your old software".
  - Booking sources in the clickable prototype are generic.
- **Bookings still to come import from Excel** (Bookings → Import from Excel), one line per room.
  - Dates are read as other software writes them: Excel dates, 15/12/2026, 2026-12-15, 15-Dec-2026.
  - Each line is checked as a new booking is: the room type, the room, the meal plan, and a room free on every night, counting the file's own lines too.
  - Stays already over, and guests already in the hotel, are left out and listed. Those guests are checked in at the desk, with their ID.
  - The old booking number is kept (`booking.import_ref`), so importing the same file again leaves those bookings out.
  - **An advance paid in the old software** goes on the guest's bill as **"Paid before Pahuna"** (pay mode `earlier`, source `import`). The balance is right at checkout, but it stays out of the daily collection, the night audit's collections and the cash drawer. It still shows in "Advances held".
- **Old bills import from Excel** (Billing → Old bills). The new tab lets anyone in Billing search by bill number, name, mobile or GSTIN.
  - Up to 5,000 bills in one file. A bill brought in before (same number and date) is left out.
  - Old bills are a record only (`old_bill`, append-only). They keep their own numbers and are not part of Pahuna's GST reports.
- **Every list exports back** in the same columns the import reads: **Export (.xlsx)** in each import panel.
  - Rooms, menu and stock: owner or manager.
  - Guests, bookings and bills: owner only. The bills export is Pahuna's invoices and the old bills in one register.
  - Each export is audited (`data.export_list`).
- **"Download all my data"** now also has rooms, the menu, stock (items, moves, recipes) and old bills.
- **Website:**
  - New **Integrations** page: what Pahuna connects to today, and what it doesn't yet.
  - The homepage, the hotel page and the restaurant page now mention moving in and taking data out.
- Migration 0028.

## [1.1.0] - 2026-11-24
Offline edition 1.1.0: printers (USB and Bluetooth), stock and recipes, imports from other software, and everything below since 1.0.0. The phone app is unchanged: it loads these screens from the hotel's own Pahuna.

### Website: demo leads, search pages, blog, video tour, security & trust (2026-11-24)
- **A short form before the live demo.** Every "live demo" link first asks for name, mobile, property, town and what the visitor runs. The lead goes to the console's Enquiries, tagged **Opened the demo**.
  - It is asked once every 90 days per browser. `/demo/` opened directly goes through the form too.
  - If the form can't be saved, the visitor still gets the demo.
  - Enquiries gain `source` (`site` or `demo`); migration 0027.
- **Search landing pages:** hotel software, homestay software, restaurant and dhaba billing, and Form C.
- **A comparison page** (replaced in the next release by "Moving to Pahuna": no other company is named, D-120).
- **Blog:** GST on hotel rooms and food, a Form C guide, and 7 ways money leaks out of a small restaurant.
- **Video tour:** the real screens, captioned in English and Hindi. It switches to a recorded video once one exists; the script to record is in `docs/marketing/video-script.md`.
- **Security & trust page** in English and Hindi. It covers masked Aadhaar, encrypted passports, each hotel's data separated in the database, the audit log nobody can edit, Cynatech's limited support access, backups, and how to report a problem.
- **Every content page:** a canonical address, schema.org data (software with prices, breadcrumbs, blog posts), `sitemap.xml` and `robots.txt`. Prices on these pages follow the console's live prices.
- **Real visitor addresses behind HAProxy (PROXY protocol):**
  - `install.sh --proxy-from <ip>` sets it up on a new server;
  - the server guide has the steps for the live one, Caddy first, then HAProxy.

  Until this is done, every visitor looks like one address, and the 5-per-10-minutes form limit applies to all of them together.
- **Generator:** the pages are written by `apps/site/build-pages.mjs`; the site still deploys as plain files.

### Moving from other software (2026-11-24, D-100)
- **Their Excel exports import as they are.** Pahuna now understands the column names other software uses:
  - menus: Category Name, Item Name, Item Type (Veg / Non Veg / Egg), Price, Item Short Code;
  - room lists: Room No, Room Type, Rack Rate, Max Adult;
  - stock: Raw Material, UOM, Closing Stock, Reorder Level;
  - guests: Guest Name, Mobile No, Email ID, City.

  A title row above the headings is fine: the headings are found in the first 10 rows.
- **Two new imports:**
  - **Opening stock** (Restaurant → Stock): the items, and what is on the shelf now as a purchase at its price. Units may be written as Kgs, Ltr, Nos and so on.
  - **Guests** (Guests page): name, mobile, email and city only. Mobiles are cleaned. A guest already in Pahuna, or twice in the file, is left out. No ID numbers, and no consent is invented.
- **Left out, not stopped:** a short code that doesn't fit, a mobile or email that isn't one, or a guest already in Pahuna. These are listed in the preview while the rest still imports. Real problems still stop the whole file, as before.
- A missing column now says what to rename it to.
- The setup guide has a section on moving from other software (English and Hindi).

### Stock: items, recipes, and what is running low (2026-11-24)
- **Restaurant → Stock**, a new screen that comes with the restaurant plan:
  - **Stock:** every item with what is left, its "running low" limit and the last price per unit, with **Bought**, **Wasted** (a reason is needed) and **Count** buttons. Phones get one card per item.
  - **Recipes:** what one portion of each dish uses. It can be searched, and filtered to dishes with no recipe yet.
  - **History:** per item for 7 or 30 days: bought, spent, used by dishes, wasted, count differences. Below that, every change with who made it and which dish.
- **Dishes take their recipe off the shelf when their KOT is sent.** A database trigger does it once per dish line, so no screen or offline PC can skip or double it. Food cancelled after the KOT stays "used".
- **Who:**
  - the owner and managers set up items and recipes;
  - the **kitchen** role now opens Stock, to record purchases, wastage and counts;
  - captains and the front desk can't open it.
- **"Running low"** is a new owner alert, with what is left ("Butter · 0.43 kg").
- **Rules:**
  - Quantities are whole thousandths of the unit (1.5 kg = 1500), like paise, with no rounding drift.
  - Moves can't be changed or deleted; a mistake is put right with a count.
  - Units: kg, g, litre, ml, pcs, packet, dozen.
- The demo restaurant (Doon Dhaba) has 8 items, recipes for 8 dishes and a week of purchases, with butter running low.
- New guide "Stock" in English and Hindi. Migration 0026.

### Printers: USB and Bluetooth thermal printers, with no print window (2026-11-24)
- **New printer kind "Plugged into this PC (USB / Bluetooth)"** for the offline edition. Any printer installed in Windows gets KOTs and bills straight away, with no print window.
  - The slip goes through the Windows print spooler as a RAW job (winspool), so the bytes reach the printer exactly as a network printer gets them on port 9100. That includes the Hindi KOT picture, the cutter and 58 or 80 mm paper.
  - One PowerShell process stays open. The first slip after start waits about 3 seconds; each one after that about 0.2 s. It starts when the offline PC starts.
  - Admin → Restaurant → Kitchen & printers lists the printers Windows has; the owner picks one and presses **Test**.
  - A printer that is off or out of paper keeps the slip waiting, with the reason, and it prints when the printer is back (5 tries), as for network printers.
- **The Pahuna Hub (cloud hotels)** prints to a network address *or* to a printer installed on its own PC. It reports its Windows printers every 5 minutes, so Admin offers them by name.
- The cloud server refuses a "this PC" printer with what to do instead (use the Hub).
- **Checked:**
  - the real Windows path on a PC: listing the printers, sending a slip through the spooler, and a wrong name refused with a plain reason (`test/windows-print.test.ts`);
  - the server's queue, retries and the Hub's printer list (`test/pos.e2e.test.ts`);
  - a real bill rendered for the print window on A4 and 80 mm.
- **New guide** "Printers" in English and Hindi (`docs/manual/*/printers.md`), with driver setup, the network printer's self-test page, A4 bills, Hindi KOTs, and what to do when a slip doesn't print.
- `apps/hub/src/windows-print.mjs` is shared by the Hub and the offline PC's server. Migration 0025.

### Website: live prices, Monthly or Annual, and clients (2026-11-24)
- **One price list:** the website, its demo and the console now read the same prices.
  - The console's **Plans & pricing** feeds `GET /api/site/prices`. The website and the demo show a change within 5 minutes; if the cloud can't be reached, they keep the prices written in the page.
  - The built-in defaults are now D-10's: ₹699 Rooms, ₹799 Restaurant, ₹1,099 Rooms + Restaurant a month, and a year at 10 months. The live server no longer shows the old demo prices before someone edits them.
- **Prices section: Monthly / Annual switch** with "Save about 2 months".
  - Annual shows the yearly price, what it comes to a month, and the rupees saved.
  - Monthly shows "or ₹6,990 a year: 2 months free".
  - The FAQ and the enquiry box follow the same prices. Hindi throughout.
- **"Hotels and restaurants that run on Pahuna"** on the website (`GET /api/site/clients`).
  - A client appears once Cynatech turns on **Show on website** on its console page (admin or sales, only with the client's OK, D-116; logged in both audit logs).
  - Only the name, town and logo (an https link) are shown, and only while the trial or paid period is running.
  - With 5 or more it is a slow moving strip that pauses on hover, and stands still for reduced motion. With fewer it is a still row, a swipeable row on phones. A logo that doesn't load becomes the initials. The section stays hidden until there is one.
- **Record payment** suggests the price-list amount for the period chosen: whole years at the yearly price, the rest by the month. "Use this" fills it in.
- **Demo:** the old ₹999 / ₹999 / ₹1,699 replaced by the live prices; "Yearly · N months free" follows them.
- **Server:**
  - `deploy.sh` now also installs the website's Caddy settings (the /api/site route, and https logos allowed).
  - New `infra/native/site-update.sh` puts a new website package live, keeping the five newest versions.
  - Migration 0024.

### Fixed (2026-11-24)
- **Console sign-in said "This is needed" under a filled password**, so nobody could sign in. A field whose check became "no rule" (null) once filled kept its earlier "required" error. `useForm` now drops it. The same applied to the business-details request form and the new client's web address. A test covers it.

### Cloud without Docker (2026-11-24)
- **`infra/native`:** install the Pahuna cloud directly on Ubuntu, like the product website:
  - `install.sh` (once): Node.js 22, PostgreSQL 16, Caddy, the `pahuna` service user, keys in `/etc/pahuna/secrets`, settings in `/etc/pahuna/pahuna.env`;
  - `deploy.sh`: build into its own release folder, back up, migrate, switch, restart; the previous build comes back if the new one doesn't answer its health check;
  - `backup.sh`: the encrypted nightly backup;
  - `pahuna.service` (systemd, locked down), and the Caddy settings for the console, `api`, every hotel (on-demand certificates) and the website.
- **Screens built on a PC** for a server whose CPU has no AVX2 (the website's server, a 2012 Xeon E5-1650: the build tools crash with "Illegal instruction", the app itself runs). `node infra/native/pack-web.mjs` builds and packs them, and `deploy.sh --web <package>` builds only the API and uses the package. A package is accepted only when the server's checkout has the same screen sources (git hashes of `apps/web`, `packages/domain` and the lockfile).
- **The API can listen on one address only** (`HOST`, default `0.0.0.0`); the native setup uses `127.0.0.1`, so only Caddy reaches it.
- `docs/deploy-cynatech-server.md` now follows this setup (D-115).

### Security (2026-11-23)
- **Dependencies with published security fixes updated:**
  - Capacitor 7.4.3 → 7.6.10 (critical: remote content at the app origin; the Android app is rebuilt);
  - Fastify 5.11.3 → 5.12.8 and NestJS 11.2.8 → 11.2.11 (authentication and validation bypasses);
  - Drizzle ORM 0.44.7 → 0.45.4 (identifier escaping);
  - Zod 3 → 4.6.7 (memory exhaustion on oversized collections).

  `pnpm audit --prod` now finds nothing.
- **Zod 4 kept the same rules:**
  - The error options are renamed.
  - Object defaults use `prefault` so their own defaults still apply.
  - The split-bill categories and the cash count use `partialRecord`, so not every key is required, as before.
  - The API's `parse()` is retyped.
  - Every test passes unchanged.

- **HTTPS without a DNS token.** Caddy gets a certificate for each name over plain HTTP: `admin`, `api`, `pahuna` and `demo` at start, and each hotel's address on its first visit, after the API confirms the hotel exists (`GET /api/health/tls`). DNS needs one wildcard record at any provider (cynatech.in stays at Hostinger). The Cloudflare wildcard is kept as an alternative.
- **`api.cynatech.in`** has its own site block (the address offline PCs activate, renew and sync with).
- **The product website from the same Caddy** (`pahuna.cynatech.in`, files under `WEBSITE_DIR`), so one server can run both; its enquiry form goes straight to the API.
- `CLOUDFLARE_API_TOKEN` is optional. Steps for the first server: `docs/deploy-cynatech-server.md`.
- **Fixed: a database restart no longer stops the API.** An idle pooled connection that PostgreSQL closes (a restart, a deploy, a restore) was an uncaught error that ended the Node process; now it's a warning and the next query opens a new connection. This was also why CI failed after all tests passed.

### Release 1.0.0 (2026-11-23)
- **First production builds:** `Pahuna-Setup-1.0.0.exe` (offline edition, talks to https://api.cynatech.in; production licence and release keys) and the Android app 1.0.0 (`in.cynatech.pahuna`; a signed APK for direct install and an AAB for the Play Store). Keys and the Android upload key are kept outside the repo, on the build PC.
- **Android release signing:** `PAHUNA_ANDROID_SIGNING` points the release build at the upload key's settings file; without it the release is unsigned.
- **WhatsApp:** `WHATSAPP_TEMPLATE_LANG` (the template's language code as created in Meta) and `node apps/api/scripts/whatsapp-test.mjs`, which sends one test message with the server's settings.

### Fixed (owner's end-to-end test, round 2)
- 2026-11-23: **Counter PINs are 4 digits, numbers only.** Every PIN (switch, approvals, My profile) is exactly 4 digits. Changing your PIN asks for the current one on the keypad; **Forgot your PIN? Use your password instead** switches to the password box.
- 2026-11-23: **Setting a PIN again after a reset.** Someone whose PIN was reset (or who never had one) now appears in **Switch user** with **Set PIN**: they type their password once, then choose a new PIN twice, and the counter is theirs. Wrong passwords count towards the sign-in lock. Team PINs says where they set it. New route: `POST /auth/counter-pin`; `GET /auth/counter` now lists people without a PIN (`hasPin`).
- 2026-11-23: **Bill without KOT, no KOT made.** Pressing **Bill** or **To room** on an order the kitchen never had saves the items with no KOT: nothing prints in the kitchen, and nothing waits on the kitchen screen or in the late-KOT alerts. Once part of an order is in the kitchen, new items still go there before the bill (the API refuses otherwise).
- 2026-11-23: **Owner forgot the password: a request, not a phone number.** "Owner: forgot your password?" asks to confirm, sends the request to Cynatech's technical team, and shows "Reset request sent". It lands in the console's **Requests** (with **Reset link sent: mark done**) and on Cynatech's WhatsApp when `CYNATECH_WHATSAPP` is set. Once per 30 minutes; hidden from the hotel's own Business details requests. New route: `POST /auth/owner-reset-request`.

### Fixed (owner's end-to-end test, round 1)
- 2026-11-23: **Bill without a KOT.** In the restaurant, **Bill** and **To room** work straight after adding items: what isn't in the kitchen's record yet goes there first, and its slip prints only where the kitchen station has a printer. A dhaba with just a bill printer prints just the bill; the leak report still matches every bill to its items.
- 2026-11-23: **Switch user with the keyboard's number keys.** The PIN went into the front desk's room search (typing a digit there starts a search). The PIN pad now takes digit keys first, and the desk and bookings shortcuts wait while a sheet is open.
- 2026-11-23: **Sign-in error is readable.** "Mobile/email or password is incorrect." (Hindi too) on a dark red box with bright text. The colours of the dark sign-in screen were taken from the light theme (`@theme inline` fixes it everywhere). Edge's own eye icon no longer appears next to **Show**.
- 2026-11-23: **Owner forgot the password.** (Replaced in round 2 by a reset request.)

### Added (S16 front desk money)
- 2026-11-19: **Change a guest's room after check-in.** From the folio or the room's panel, **Change room** lists the clean rooms free for the rest of the stay. The move counts from today's business date: nights already charged stay on the old room at the old price, the folio moves with the guest, the old room goes to housekeeping as dirty and the new one shows occupied. A room of the same type needs no approval. Another type needs a manager's PIN (on the same screen) and a reason, with a choice: keep the old price (an upgrade) or the new type's list price from tonight. A room booked by someone else for any remaining night is refused, and so is a room not yet clean. Each move is kept (who, who approved, why, the prices), shows in the leak report as a new **Room moves and price changes** section, and in the guest and police registers as "105 → 206".
- 2026-11-19: **Split the bill at checkout.** One stay can end in 2 to 4 invoices, for example the company pays the room and its tax and the guest pays the food and laundry. Give whole kinds of charges (room, food, bar, laundry) or single lines to bill A, B, …; each bill has its own bill-to (the guest, a company on account, or another name with a GSTIN for a B2B invoice) and the cashier chooses which bill each advance pays. Each bill is a tax invoice (or bill of supply) of its own from the normal series, numbered one after the other in the same checkout, with GST worked out by the same rules as any bill, per line. A company's bill can go to its account (city ledger). The one-bill checkout stays the default; **Split the bill** is an extra step with a live preview of each bill.
- 2026-11-19: **Group booking with a group bill (master folio).** A booking of several rooms (a tour group, a wedding) can be made a group with a name and a payer (a company on account, or a person, with an optional GSTIN). Each room sends to the group bill nothing, its room nights, or everything; the night audit, the desk, restaurant bills put on the room and checkout all follow it. Each room settles its own extras at its checkout. When every room is out, the group bill is settled with its own invoice to the payer, paid then or put on the company's account. The booking shows the group, its rooms, the group bill's lines and balance, and takes advances towards it; the calendar shows the group's name. No rooming-list import, no allotments.
- Migration 0022 (`room_move`, `folio_line_bill`, `document.bill_part`, the group columns on `booking`, `folio.kind`, `stay.route`). New routes: `GET /desk/stays/:id/move-options`, `POST /desk/stays/:id/move`, `POST /desk/stays/:id/checkout/split/preview`, `POST /desk/stays/:id/checkout/split`, `POST /bookings/:id/group`, `POST /bookings/:id/group/payments`, `POST /bookings/:id/group/checkout`. Open questions for the CA and the owner: D-101 to D-104.

### Added (S15 restaurant)
- 2026-11-19: **Cash received and the change.** At settle the cashier types what the customer handed over, or taps a quick amount (exact, the next ₹10 / ₹50 / ₹100 / ₹500, or ₹2,000), and the screen shows the change to give back. The bill is still paid in full in cash; what was handed over is kept with the payment for the shift's cash count.
- 2026-11-19: **UPI QR with the amount at settle**, the same QR as the front desk, for the whole bill or the UPI part of a split. With no UPI ID set, the screen says where to set it. Restaurant-only hotels can now set the UPI ID in Admin → Restaurant → Outlet (the same setting as Admin → Rooms & rates).
- 2026-11-19: **Restaurant bills on credit.** A bill (or part of it) can go on a **company's account** (the same accounts the desk uses at checkout; the bill shows on the company's statement and in the city ledger) or on a **customer's name and mobile**. A manager approves with their PIN. A new **Dues** list on the restaurant screen collects what customers owe, all at once or in parts. Credit is never counted as money: the collection report lists it under "on account", the restaurant settlement shows "On credit" and "Dues collected" rows, the outstanding report has a "Restaurant customers' dues" table, the shift's cash counts dues collected in cash, and the owner's day summary has an "On credit" line. A credit bill can't be refunded in cash yet (it says so).
- 2026-11-19: **Delivery orders** (D-97), a fourth tab on the restaurant floor next to Dine-in, Takeaway and Room service, with a count. The customer's name, mobile (checked like every mobile) and address, an optional landmark, the delivery charge, the rider, and cash / UPI on delivery or prepaid. Its own KOTs ("Delivery #12"). Status: preparing → out for delivery (after the bill is made, since it goes with the rider) → delivered; it stays on the tab until delivered. The address and mobile are printed on the bill and the receipt. The delivery charge is its own bill line with the restaurant's GST rate and SAC, outside the food discount and the service charge (to be confirmed with the CA under D-04). Reports: a new "Sales by order type" table (dine-in, takeaway, room service, delivery, with delivery charges apart).
- 2026-11-19: **The customer's mobile and their visit history.** An order can carry the customer's mobile and name (optional for dine-in and takeaway, required for delivery). With a number in, the order shows their name, visits, last visit, total spent, their usual top 3 dishes and any dues. Looked up at this hotel only, by restaurant staff; there is no customer list to export. Loyalty points are not part of this.
- Migration **0021_restaurant_s15**: delivery columns on restaurant orders, cash handed over and the credit modes on restaurant payments, and two new tables for customer dues and their payments (synced from the offline PC like the other restaurant tables). New API: `POST /pos/orders/:id/customer`, `POST /pos/orders/:id/delivery`, `GET /pos/customers?phone=`, `GET /pos/companies`, `GET /pos/dues`, `POST /pos/dues/:id/payments`, `POST /pos/admin/upi`; `POST /pos/orders` takes a delivery, `POST /pos/orders/:id/settle` takes the cash handed over and credit.

### Added (S17 control and owner)
- 2026-11-20: **The leak report shows the biggest leaks first, with who, when, how much and a link.** Three new lists in Billing → Leak report: **KOTs never billed** (food the kitchen had that was on no bill when its restaurant day ended at 4 am, or billed only the next day: the #1 restaurant leak), **orders closed at ₹0 after the KOT** (cancelled once every item was taken off, or billed at ₹0) and **early checkouts with no refund** (the guest left before the booked date, had paid more in advance than the bill, and no refund was recorded). **Bills printed more than once** now also say who printed last and the bill's amount. Tapping the order or room on a line opens that order (Restaurant) or the guest's folio (Front desk). Owner and manager only. The booked departure of an early checkout is now kept (migration 0023), so this works for checkouts from this release on.
- 2026-11-20: **A day closed by the night audit is locked.** No charge, payment, discount, refund, undo, restaurant bill change or invoice can be dated on or before the last closed day. The database itself refuses it (migration 0023), so no screen or script can go round it, and the app says "That day is closed by the night audit. Post the correction today." (in Hindi too). Corrections are made today: undo today, a credit note today, a payment today. Checked: the night audit itself still runs day after day; checkouts, payments and undo today work; a restaurant bill from a closed day can still be paid; a table still eating when the day closes moves to the new day and is billed then (also when the audit hour is before the restaurant's 4 am, D-63); moving a charge to another room now dates it today. Backups still restore exactly as saved. Decisions to confirm: D-111.
- 2026-11-20: **Alerts on the owner's phone.** The owner summary opens with **Alerts**: the night audit not run, food unbilled for 2 hours, cash short at a shift close, a discount or refund of ₹2,000 or more (the amount is in Admin → Controls → "Owner alert from"), the leak report's items today, Form C due within 24 hours, and empty rooms still dirty after 12 noon. Tap an alert to see each line (who, when, how much) and open the order, folio or screen to act on. Built from what Pahuna already records; nothing new is tracked. New: `GET /owner/alerts`. Thresholds to confirm: D-110.
- 2026-11-20: **Audit log for the owner.** At the bottom of the owner summary: who did what and when, newest first, with old → new where something changed (a table moved from 3 to 7). Filter by dates (calendar), person, kind of action, or search for a room, guest or reason; tap an entry for all its details. Read-only, owner and manager only, ID numbers masked as everywhere. New: `GET /owner/audit-log`.
- 2026-11-20: **Pahuna installs on staff phones (cloud edition).** A web app manifest (Pahuna, Midnight-indigo, full screen, the Doorway P icon) and a small service worker make it installable from Chrome on Android and Safari on iPhone. **My profile** shows a small "Install Pahuna on this phone" hint with the steps (or an Install button), which can be closed for good. The service worker keeps only the app's own files (the page, scripts, styles, fonts, icons), never anything from the API, so no guest or bill data is stored on the phone. Pages always come from the network first, so a new release shows at once; each build gets its own cache version and the old one is deleted. It registers only over https or on the PC itself (localhost); phones on the offline edition's Wi-Fi (plain http) are not affected and work as before. Decision: D-113.

### Fixed (owner's third review)
- 2026-11-19: **A photo that is too small to read says so.** Measured on the owner's 5 real Aadhaar photos forwarded on WhatsApp (checked on the PC only, no details shown): WhatsApp shrinks photos to about 800–1,200 px, which leaves the QR 0.2–1.8 pixels per square. No reader can recover that (about 2.5 is needed). For a photo under 1,700 px the desk now sees: "too small: WhatsApp shrinks photos. Ask the guest to send it as a Document (or HD), or scan the QR on their phone screen with 2× zoom."
- 2026-11-17 (later): **Aadhaar QR on PVC copies, photos on a phone and DigiLocker (owner's live test: only mAadhaar read).** mAadhaar shows one big QR. A PVC card, a photo of the card on the guest's phone, or a DigiLocker / e-Aadhaar copy shows a small dense QR, whose squares came out only 2–3 camera pixels wide. Now:
  - the camera asks for 4K on phones and adds **1× / 2× / 3× zoom** buttons where the phone has zoom. It switches to 2× by itself after 4 s without a read, so the phone can be held further away and still focus;
  - the live reader also looks at the middle of the picture (the guide frame) at full sharpness, and ZXing gets it enlarged 2× on alternate looks. Looks run every 60 ms instead of every 200 ms;
  - **"Photo or screenshot of the QR"** opens the camera *or* the gallery, so a photo or screenshot the guest sends can be used. It is read at full size and then in overlapping pieces (2×2, 3×3, then 3×3 enlarged), so a QR in one corner of a whole-card photo is found;
  - more QR kinds: UIDAI's e-KYC XML (`OfflinePaperlessKyc`, `UidData/Poi/Poa`), and a print shop's own QR with the 12 digits in plain text (number checked, last 4 only). A QR that isn't Aadhaar now says what it is ("a web link: some print shops put their own QR on PVC copies", "a payment (UPI) QR") instead of a general refusal.
  Test with simulated phone and webcam pictures: the photo of a phone screen showing the card, read live at 2.5 px per square with screen moiré, which the old reader missed, now reads in 2 looks (75 ms). Whole-card photos and DigiLocker screenshots read in 0.06–0.25 s. Below about 2.5 px per square nothing can read it, so the screen tells the desk to zoom or take the photo closer.
- 2026-11-17: **A room can be booked at most 365 days ahead** (D-95). New bookings and date changes are checked in the app (the calendar stops at that day) and on the server. A walk-in is today, so it isn't affected.
- 2026-11-17: **Company accounts: the contact person's name and phone are now two separate boxes, both required** (D-95). The phone takes a mobile, or an office landline with its STD code. The company list shows "name · phone". Migration 0020 splits each existing contact: a phone found in the old text goes into the phone box and the rest becomes the name. A company with no contact yet says so and asks for one at the next edit.
- 2026-11-17: **Aadhaar QR: most cards wouldn't scan (software and demo).** Only the newer "Secure QR" (cards and e-Aadhaar from about 2019, mAadhaar) was accepted. Older cards and letters, and most shop-printed PVC cards made from them, carry the **old-style QR** (the details as plain text, no UIDAI signature), and those were refused as "not an Aadhaar QR". Now:
  - both kinds are read, by camera, by a USB scanner or pasted. The old QR fills name, gender, birth year, father's/husband's name and address. Only the last 4 digits are kept. A full number must pass the Aadhaar checksum, so a misread is refused. Because the old QR has no signature, the desk sees "Read from the old-style QR (no UIDAI signature): look at the card and the guest's face". It is never marked "verified";
  - newer Secure QR versions (V3, V4 and later) and zlib-compressed QRs are accepted, not just V1/V2 with gzip;
  - the camera asks for full-HD video with continuous autofocus. On phones, the built-in detector takes turns with the bundled ZXing reader, since each reads codes the other misses;
  - **"Take a photo of the QR"**: the phone's own camera app focuses far better on a small, dense card QR than a live web camera. The photo is read at several sizes. It also works where the live camera can't (no camera, or a page opened over plain http on the hotel network), so "Scan with camera" now shows on every device.
  Tested with generated card photos: a dense Secure QR (145×145 modules, 3,535 digits) and an old QR, tilted up to 15°, blurred and grainy. All were read in under 0.25 s.
- 2026-11-17: **The website's unused Docker files are removed** (`infra/site/Dockerfile`, `docker-compose.yml`, `Caddyfile`, `deploy.sh`, `.env.example`), with the owner's OK. The website deploys with `pack.mjs` + `install.sh` only.

### Changed (owner's third review)
- 2026-11-17: **Demo and website tested at 12 screen sizes** (320, 360, 375, 390, 414, 768, 820, 1024, 1280, 1366, 1440 and 1920 px; every demo page, the phone menu and the whole website), checking for a page wider than the screen and for script errors, plus screenshots. Fixed: rows of tabs (dates, Dine-in/Takeaway, kitchen stations, Admin) and Billing's GST table made 5 demo pages wider than a small phone, so the page slid sideways and the bottom bar drifted off-screen; the tabs now scroll inside themselves and the table has its own scroll. On tablets, "Powered by" no longer squeezes into the icon-only sidebar, the search box steps aside below 900 px so page titles stay on one line, and Admin's "Your plan" no longer stacks one word per line. Final run: no page wider than its screen and no script errors.
- 2026-11-17: **Demo on phones (owner's test on the live site):** ☰ used to apply the desktop narrow-menu layout, squeezing the whole page into a 68 px strip. On a phone it now opens the full menu as a panel sliding in from the left, with names, counts, language and sign out. Tapping a page, the dim background or Esc closes it. The "Demo hotel" banner sits above the bottom bar as a small "Talk to Cynatech" button instead of covering it. Desktop is unchanged.
- 2026-11-16: **Restaurant floor, like the demo, and one tap to open a table.** Tapping a free table opens its order straight away, with no "how many guests" step. It starts at 2 guests (1 at a one-seat table), and the captain corrects it any time before the bill by tapping "2 guests" on the order (new `POST /pos/orders/:id/covers`), so per-cover sales in the reports stay right. Takeaway also opens in one tap; room service asks only for the room. The floor now shows:
  - today at a glance: restaurant sales and bills settled, running orders and what is not yet billed, KOTs in the kitchen and how many are late (20 min+), and items out of stock;
  - Dine-in / Takeaway / Room service tabs with counts, and area tabs when the restaurant has more than one area;
  - Menu availability, Kitchen display and Today's bills buttons;
  - bigger table cards with the status, guests, minutes and captain, the amount, and "Food ready" when the kitchen has finished; free tables say "Tap to start".
  English and Hindi. The phone layout is checked.
- 2026-11-16: **The demo (/demo/) shows the pages it was missing**, with the software's wording and columns and made-up data only:
  - **Guests:** search and profile with stays, masked IDs and the offers consent switch.
  - **Registers:** police register, guest register and Form C (25 FRRO fields with copy buttons, mark as submitted) for three made-up foreign guests.
  - **Owner summary:** today, the next 7 nights, invoices and 30-day trends.
  - **Reports:** the 15 reports in 5 sections; 12 have sample tables, the other 3 say the demo has no sample data.
  Front desk sees Guests and Registers; the manager sees all four.
- 2026-11-16: **The product website is deployed on its own, without Docker** (`infra/site`), apart from the Pahuna software, so either can be changed, moved or go down without the other. `node infra/site/pack.mjs` makes `dist/pahuna-website.tar.gz` (site, clickable demo, brand files and `install.sh`; no software code, data or secrets, about 5 MB). On Ubuntu, `sudo ./install.sh` installs Caddy from its own apt repository, puts each version in `/var/www/pahuna-website/releases/<time>` behind a `current` link (instant switch and rollback), and writes only `/etc/caddy/sites/pahuna-website.caddy`. The main Caddyfile just imports `/etc/caddy/sites/*.caddy`, so the software can later share the server from its own folder and file. Until the software is live the enquiry form answers 503 and offers **"Send it on WhatsApp instead"** with the visitor's details typed in. `--api admin.cynatech.in` later forwards it over HTTPS. The Pahuna server trusts the visitor address only from `SITE_SERVER_IP`, so the enquiry limit still counts each visitor. The software's Caddy and image no longer carry the site. If the Pahuna server is down, the form says so and gives the phone number. Docs: `infra/site/README.md`, `docs/deploy.md`, `docs/runbook.md`. Not yet run on a real Ubuntu server (no Linux or Caddy on the dev PC). The package build and archive were checked on the PC. The Docker files in `infra/site` (Dockerfile, compose, deploy.sh, Caddyfile, .env.example) are an unused alternative.

### Fixed (owner's demo review)
- 2026-11-16: **Aadhaar QR by camera on every device.** "Scan with camera" was hidden on Windows PCs because their browsers have no built-in QR detector. The app now carries its own QR reader (ZXing in WebAssembly, `zxing-wasm` 3.1.6, loaded only when the camera opens, works with no internet), so the button shows wherever there is a camera and the page is https or localhost (cloud and the offline PC). Tested end to end with a camera feed of a sample Secure QR: read, decoded and "signed by UIDAI". The app's CSP allows WebAssembly (`'wasm-unsafe-eval'`) and `.wasm` is served as `application/wasm`.
- 2026-11-16: **The public demo (/demo/) behaves like the product:**
  - "Scan Aadhaar QR" opens the camera and reads a real Aadhaar card, e-Aadhaar or mAadhaar QR in the browser (name, birth year, place, last 4 digits); nothing is sent or kept. "No card handy? Use a sample" and "Fill a demo number" remain for people without a card.
  - Phone boxes (check-in, new booking, restaurant customer) keep 10 digits, drop a pasted +91 or 0, and say when a number doesn't start with 6–9.
  - The room rate can't be typed: it shows the owner's price with a lock, as in the product (discounts need a manager PIN).
  - Adults and children stop at what the room takes (Standard and Deluxe 3, Premium 4, Suite 5).

### Changed (S14 site, second review)
- 2026-11-16: **Owner's second site review.**
  - **Welcome:** the two hosts are back, redrawn, standing either side of the carved door in Garhwali dress (she in a red dhantu with nath, gulobandh and hansuli, green angra and a pleated ghagri; he in a Pahadi topi, white kurta and churidar and a brown sadri), greeting with a namaste and bowing now and then. The welcome no longer moves on by itself: it waits until the visitor scrolls down, swipes up, presses Enter or the arrow keys, or taps "Come in"; Esc still skips. A small "or scroll down" hint sits under the button.
  - **Photos:** all three are now public domain (CC0 or "public domain" on Wikimedia Commons), so no credit line is needed: Lohajung village in Chamoli under snow, paneer butter masala with butter naan, and Kedarnath and Neelkanth peaks from Ukhimath through the door. `/credits.html`, the footer link and the caption credits are removed; sources stay on record in `apps/site/img/PHOTOS.md`.
- 2026-11-16: **Form C "contact in India" takes a landline too** (D-95): a 10-digit mobile, or a landline with its STD code (stored as 0 + 10 digits, shown as 0135 2712345). Same rule on the screen and the API.

### Changed (S14 product site)
- 2026-11-16: **The product site's owner review, applied** (pahuna.cynatech.in, `apps/site/`). Every new text has its Hindi in `data-hi`; nothing claimed is new.
  - **Welcome intro, redrawn:** a carved Garhwali kholi door (rosette, rope and bead bands, a cusped lintel with a lotus, a slate drip roof) whose leaves swing inward in 3D onto Kedar peak at sunrise, with warm light spilling over the threshold and two flickering diyas; "अतिथि देवो भव / Atithi Devo Bhava" in Tiro Devanagari and Fraunces. The cartoon hosts, petals and the flat orange doorway are gone. About 2.4 s, once per visitor; a click, Esc or "Come in" skips it; never shown with reduced motion; the photo loads only when the intro runs, and the page stays hidden until the last fade.
  - **Stays & kitchens:** real, licensed photographs replace the drawings (Dhara village near Jakhol, Uttarkashi; a Pahadi meal of mandua roti and kafuli), WebP with JPEG fallback, 800/1600 px, lazy, with captions and credits. Owners can drop in their own photos under the same names (`img/CREDITS.md`). New `/credits.html` lists sources and licences (CC BY-SA 4.0).
  - **What Pahuna does today:** the 3×3 text grid is a bento of four groups (front desk, restaurant, money and compliance, owner) with line icons, hover/focus states and fresh screenshots of the real app (front desk, kitchen screen, police register, owner summary on a phone), in Hindi when the page is. The nine claims are word for word the same.
  - **Prices:** three plan cards with what each includes, Rooms + Restaurant marked Recommended, and an "Ask about …" button per plan that scrolls to the form and picks that plan; the trial, nothing-deleted and offline/online notes sit under the cards (no edition prices stated).
  - **Enquiry form:** checks now mirror the API: mobile exactly 10 digits starting 6–9 (typing allows digits only; a pasted +91 or leading 0 is removed), name 2–80 letters with no digits, property 2–120, town 2–80, rooms a whole number 1–500 or empty, email valid or empty, message up to 1000 with a counter, consent required. Errors show under each field in the page's language, linked with `aria-describedby`; the first wrong field gets focus; the button can't be pressed twice while sending.
  - **Privacy:** the "Privacy (for this form)" section is now a one-time note at the bottom of the page for new visitors (same text, "OK, got it", a link to the policy; Esc closes it; works when storage is blocked). The privacy policy now lists the third stored value.
  - **Back to top:** the footer text link is replaced by a floating button on every page (appears after a screen of scrolling, smooth unless reduced motion, labelled in both languages, hidden on phones while the form's Send button is on screen). Footers link Terms · Privacy · Photo credits.

### Changed (S14 validation)
- 2026-11-16: **Every form checks what is typed, the same way on the screen and on the server** (web, the offline .exe, the Android app). The owner found the website's phone box took more than 10 digits; now no box in the app does.
  - One set of rules in `packages/domain/src/validation.ts`, used by the forms, the API, the Excel import, the Android first screen and the offline CLI: Indian mobile (10 digits starting 6–9; +91, 91, 0, spaces and dashes are dropped; shown as 98370 10001), person names (2–80 letters in any script including Devanagari, no digits), email (≤120), GSTIN with its checksum, PAN, PIN code, Aadhaar (Verhoeff, masked), passport, money (rupees with at most 2 decimals, never negative, ₹10,00,000 a line, room rate ₹5,00,000), quantities, percentages (discount 0–100, service charge 0–10), GST slabs, room numbers, table names, note lengths, real calendar dates, stay length, date of birth, invoice prefix, slug, counter PIN, password, printer IP and port, server address, UPI ID, logo URL. Every message in English and Hindi.
  - The web app's new checked fields (`apps/web/src/ui/form.tsx`): phone boxes take digits only and stop at 10, money boxes take one decimal point and two decimals, quantity boxes take digits; pasted numbers are cleaned; the error shows under the field (linked for screen readers) once you leave it or press the button; the button never sends a form with a mistake and puts the cursor on the first one; errors the server finds show on the right field, in Hindi too. Applied to every form: check-in (with companions, ID and Form C), bookings, folio charges / payments / discounts / moves, checkout, cash shift, companies, restaurant order / discount / bill / settle / refund, admin (rooms and rates, menu, tables, printers, outlets, controls, day-end summary recipients, privacy, business details), staff, profile, sign-in, setup wizard, and the Cynatech console (new client, payments, identity, users, announcements, prices, releases).
  - The API refuses everything the screens refuse, with a plain message per field: impossible dates (31 June), names with digits, bad mobiles in the day-end summary, enquiries and Form C, a POS bill's GSTIN checksum, POS payments over ₹10,00,000, printer IPs like 192.168.1.300, room rates over ₹5,00,000, a folio line over ₹10,00,000, `javascript:` logo links, future dates of birth. No database change; existing data is untouched.
  - Android app: the hotel address box checks for an IP address (with an optional port) or a name like pineridge.cynatech.in and says what is wrong in English or Hindi; a QR that isn't a Pahuna pairing code says so.
  - Offline PC: `pahuna-local activate` checks the key's shape before calling the cloud, the owner's password follows the same policy as everywhere, and `backup-copy` / `update` check the folder exists.
  - Fixed while testing: a form could forget its checks when the screen redrew without its fields, so an invalid form could slip through.
  - The full list of fields and rules: `docs/validation.md`. Limits to confirm: D-95.

### Changed (S13 Hindi)
- 2026-11-13: **The Hindi screens are in Hindi now (D-94).** 245 labels that still showed English in Hindi were translated, in plain counter Hindi, reusing the app's existing words (बिल, किचन, कैप्टन, नकद, मंज़ूरी): restaurant setup (menu, tables, kitchen stations, printers, Hub, outlet), POS order and bill messages, cash shift, companies on credit, leak report, controls, night-audit trends and the day-end summary settings, Tally export, folio discounts and moves, checkout on a company's account, and credit notes. "Admin → Restaurant" in the POS empty state now reads एडमिन पैनल → रेस्टोरेंट.
  - Kept in Latin script on purpose (36): GST, GSTIN, CGST/SGST/IGST, HSN / SAC, UQC, UPI, KOT, ADR, RevPAR, CSV, OTA, PC, UIDAI QR, Form C, Excel (CSV), the meal-plan codes EP/CP/MAP, the "—" placeholder and the placeholder-only "{{amount}} {{dir}}". Brand and product names (Tally Prime, Pahuna Hub, WhatsApp) and Tally's own menu path (Gateway of Tally → Import → Vouchers) stay in English inside Hindi sentences.
  - The Hindi manual (`docs/manual/hi`) now quotes the Hindi labels (cash shift, companies, Tally, restaurant setup, printers, night audit), so the help pages match the screens.
  - The "Open shift" button no longer wraps onto two lines on a phone.

### Added (S12 go-to-market)
- 2026-11-12: **The product site says only what is built (D-40).** Every claim on pahuna.cynatech.in was checked against this changelog.
  - Removed: delivery orders, "advance receipts are made for you", "move online later with your data", "priced a little higher online", "internet needed only once", the "₹8k tablet".
  - Added: a plain **What Pahuna does today** section (offline edition that syncs, GST invoices and credit notes, police register and Form C, Aadhaar QR, KOT / kitchen screen / thermal printing with Hindi KOTs, manager PIN and the leak report, night audit, reports with the GSTR-1 helper and Tally, the owner's phone summary).
  - **Prices** (D-10): ₹699 Rooms, ₹799 Restaurant, ₹1,099 Rooms + Restaurant, per property per month + GST, with the 7-day trial and "nothing is deleted when a plan ends". The demo seed sets the same prices in Pahuna Admin → Plans & pricing.
  - New questions in the FAQ (trial end, guest data); the stats band now shows facts (60 days between renewals, 0 full Aadhaar numbers stored, 14 nightly backups); Terms and Privacy linked in the footer. Every text stays bilingual.
- 2026-11-12: **Staff manual, English and Hindi** (`docs/manual/en`, `docs/manual/hi`): 14 short guides by job (first-day setup, front desk, bookings, registers and Form C, restaurant and KOT, kitchen, housekeeping, bills and GST, cash shift, night audit and the owner summary, reports, backups, "what to do if…"), with real screenshots. **Printable quick cards** for the front desk, captain and kitchen, English and Hindi on one A4 page (`docs/manual/cards`).
- 2026-11-12: **Help button in the app** (top right on every screen): opens the guide for that screen in the person's language. The guides are built into the web app as static pages (`apps/web/scripts/build-help.mjs` runs before every web build), so they open on the offline PC without internet.
- 2026-11-12: **Legal drafts** in `docs/legal/`, each marked "DRAFT, for review by Cynatech's lawyer": Terms of Service, Privacy Policy (DPDP Act 2023: the hotel is the data fiduciary for guests, Cynatech the processor), offline-edition EULA, Data Processing Agreement, and a guest-data notice for the desk in English and Hindi. `/terms.html` and `/privacy.html` on the site (D-91).
- 2026-11-12: **Production deployment for the self-hosted server** (D-09: the owner's HP ProLiant with Proxmox VE, an Ubuntu VM):
  - the cloud image now serves the web app as well as the API (it served only the API before), health checks on `/api/health`;
  - two API containers behind Caddy with health checks, so a deploy restarts one at a time (D-34); PostgreSQL on a persistent volume on a network with no internet; log rotation on every container; secrets read from files outside git;
  - TLS for pahuna, admin, demo and `*.cynatech.in` by DNS challenge, or an optional Cloudflare Tunnel when there is no static IP;
  - `infra/scripts/`: nightly encrypted `pg_dump` (30 daily + 12 monthly, off-site copy hook), a restore into a scratch database that checks every hotel's audit chain, and `deploy.sh` (pull, back up, migrate, rolling restart);
  - `docs/deploy.md`: the Proxmox VM, vzdump, UPS and power loss, reaching the server, first-server steps and a pre-launch checklist. Not run yet: there is no Docker on the dev PC (YAML and scripts were syntax-checked only).
- 2026-11-12: **Public demo hotel** (`infra/demo/`, D-93): `DEMO_MODE=true` runs Pine Ridge only (`FIXED_SITE`), on its own database that `reset.sh` wipes and re-seeds every night. The sign-in page lists the demo logins (a tap fills the form), every screen says "Demo: changes are wiped every night", and the demo refuses staff changes, passwords, phone pairing, invites, support links, licences, sync, the console and enquiries. The API refuses to start in demo mode without `FIXED_SITE` or with the licence signing key.
- 2026-11-12: Tests: demo mode (12, on a real database), the Help link and the manual's English/Hindi pairs (4). No migration. Decisions closed: D-01, D-09, D-10, D-39, D-40; new: D-90 to D-94.

### Added (S11 buyer features)
- 2026-11-12: **Everyone in the room (D-60).** At check-in ("Others in the room") and later from the folio, the desk adds each extra adult and child: name, adult or child and age, relation, nationality, ID and Form C.
  - Same ID rules as the main guest: Aadhaar masked only (Verhoeff checked, never photographed), passport with MRZ check and the number encrypted, licence / voter ID last 4.
  - Every adult needs an ID; an Indian child may have none; a foreign child needs a passport and their own Form C.
  - Each foreigner gets their own Form C in the 24-hour list. Registration consent is recorded for each person; marketing is never assumed.
  - The police and guest registers have one line per person, with a "Main guest / with" column; people with them are counted once, on the main guest's line. The guest profile shows stays as a companion.
- 2026-11-12: **Optional service charge on restaurant bills (D-13).** Off by default; Admin → Restaurant → Outlet & bills sets 0–10%.
  - Its own bill line, "Service charge (optional) @ 5%", on the food after discount, with GST at the food's rate and SAC (domain `restaurantBill`, unit-tested).
  - "Remove" is one tap when the guest asks, no manager needed, recorded in the audit log and the leak report. On a printed but unpaid bill, a credit note cancels it and a new bill is made in the same step.
  - Into the GST register and tax summary, the item-wise report (by outlet), Tally (its own "Service Charge" ledger) and room service posted to a folio (its own line).
- 2026-11-12: **Refunds of paid restaurant bills (D-66).** "Refund" on a settled bill (POS → Today's bills): some or all items by quantity, cash / UPI / card, a reason, a manager's PIN. A partial credit note from the credit-note series at the bill's own rate; the last refund never gives back more than the bill. Money out in daily collection, the cashier's shift, the leak report and the restaurant settlement.
- 2026-11-12: **Send the invoice (D-48).** "Send" on any invoice or restaurant bill: "Email invoice" (HTML matching the printed bill; Hindi labels when the screen is in Hindi) through the notification outbox and SMTP, so it waits while offline and goes when the internet is back; queued / sent / failed next to the invoice; audited. "Share on WhatsApp" opens click-to-chat with the summary. HTML only, no PDF: D-85.
- 2026-11-12: **POS → Today's bills** to reopen a bill after the table has gone (reprint, email, refund). Captains see restaurant bills through the POS (`/pos/documents/:id`).
- 2026-11-12: Migration 0019: `stay_guest`, Form C one per person, `outlet.service_charge_bp`, service-charge removal on `pos_order`, `pos_refund`, partial credit notes (`document.partial`), invoice emails in `notification`, `guest.email`. New tests: domain (service-charge GST, refunds at the frozen rate, the email, Tally, companion rules) and end to end (companions and registers, RLS, roles, the manager's PIN, service charge removal before and after the bill, reports and Tally with the service charge, a refund in collection / shift / leaks, email queued then sent).
- 2026-11-12: Open decisions D-85 to D-89. Loyalty points (D-19) not built (D-89).

### Added (S10 go-live essentials)
- 2026-11-12: **My profile** for everyone signed in (the person block in the menu → My profile): change password (the current one first; every other device is signed out), set or change your own **counter PIN** (4 to 6 digits; easy ones like 1111, 1234, 1212 or 123321 are refused; changing one needs the current PIN or the password), and the language Pahuna opens in, on any PC or phone. The EN / हिंदी switch in the menu saves it too.
- 2026-11-12: **First sign-in on a shared counter** (owner, manager, front desk, captain) without a PIN asks for one on the keypad; "Later" is allowed. The PIN switch and a manager's approval take 4 to 6 digits (OK sends it; the sixth digit sends it by itself).
- 2026-11-12: **PIN reset** in Staff & access (owner) and in My profile → Team PINs (owner and managers). A reset only clears the PIN: the person sets a new one themselves, so nobody else ever knows it. Managers reset front desk and captains only; nobody resets the owner's PIN or their own. Audited (D-41).
- 2026-11-12: **Offline activation sets the owner's PC password** when the owner never opened the cloud invite: `pahuna-local activate` asks for it (typed twice, hidden). It is the PC's own; the cloud account is untouched. A reinstall keeps it (D-78).
- 2026-11-12: **PC reset code** (Pahuna Admin → a client → Licence and PC): a 10-character code like `KX7Q2-M9TRD`, shown once, read to the owner on the phone. On the PC, "Owner: forgot your password?" at sign-in takes it and a new password, **without internet**. One use; it works the day it was made and the next; two a day per hotel; five wrong codes lock it for 15 minutes; never stored or logged (only its day and slot), audited in the console and on the PC. How it is checked offline: D-80.
- 2026-11-12: **Licence reuse detection** (D-36): every renewal and sync records the PC's network (/24 or /48). Two networks used in turns at least twice each in one day (A B A B), or a second copy whose own counters go back on another network, raise a `reuse_attempt` alert, shown in System health and on the client's page with the reason. One switch to a phone hotspot (or there and back) raises nothing.
- 2026-11-12: **Unknown builds** (D-38): every sync and renewal sends the signed manifest's SHA-256 with the version; Pahuna Admin → **Releases** lists the builds Cynatech published (version, fingerprint, date, notes; admins add them, audited). Any other fingerprint raises an `unknown_build` alert once per hotel. The packaging script prints the fingerprint.
- 2026-11-12: **First-run setup wizard** (owner or manager, cloud and offline PC): opens by itself while a Rooms hotel has no rooms or a Restaurant hotel has no menu, and a banner offers "Continue setup" until it is closed. Steps: room types and rates (EP/CP/MAP) → rooms and floors → restaurant, tables and kitchen stations → menu → printers → staff. Each step can be skipped and resumed (the server remembers). The steps reuse the Admin screens and endpoints; Admin → Restaurant can now add kitchen stations. Managers may use the rooms and restaurant setup only while the wizard is open (D-81).
- 2026-11-12: **Import from Excel** (.xlsx and .csv) for rooms and the menu: a downloadable template (English or Hindi headings, with a "How to fill" sheet), a preview that names every bad line in plain words ("Room 102 is also on line 3"), then **all or nothing** in one transaction. New room types, categories and kitchen stations are created as needed. The old .xls format gets a "Save As .xlsx" hint.
- 2026-11-12: **Download all my data** (Admin → Business details, owner only, DPDP Act): one ZIP of CSV files (guests with masked ID numbers, bookings, stays, folios, invoices, payments, restaurant orders, staff, audit log and a README). No ID photos, full passport numbers, Form C details, passwords or PINs. Once an hour, audited, works on the offline PC.
- 2026-11-12: New dependency **fflate 0.8.3** (API only): unzips .xlsx files and zips the templates and the data export. It is small (no dependencies of its own), widely used, MIT, pure JavaScript, so it works on the offline PC and in the packaged exe. The few XML parts of a sheet are read in `apps/api/src/setup/sheets.ts`, so no large spreadsheet library (SheetJS's npm package is outdated; exceljs is heavy) is needed. `@node-rs/argon2` is now also a direct dependency of the offline package (activation hashes the owner's password).
- 2026-11-12: Migration 0018 (`app_user.lang`, `property_setting.setup_steps`, `pc_reset_use` / `pc_reset_issue`, `licence_seen`, `known_build`, the `unknown_build` alert, console actions `pc_reset_code`, `releases`, `add_release`). 462 tests (was 419).

### Added (S9 Cynatech console)
- 2026-11-11: **Pahuna Admin has a left menu of sections:** Overview, Clients, Renewals due, Requests, Enquiries, Announcements, Plans & pricing, System health, Console users, Audit log. English by default, Hindi one click away.
- 2026-11-11: **Clients and one client's page.** Search and filters (edition, plan, status, needs a call, trial ending, renewal due). A client's page shows identity, plan and subscription, licence and PC, sync, backups, version, people, support sessions, alerts, notes and the activity timeline.
- 2026-11-11: **New client in three steps:**
  - the GSTIN is checked (checksum) and the state is read from it;
  - edition, plan, and a 7-day trial or a paid-until date;
  - the owner's invite link is sent on WhatsApp or copied, and an offline hotel's activation key is shown once.

  "Convert to client" from an enquiry fills it in.
- 2026-11-11: **Subscription controls:**
  - change the plan and extend a trial;
  - record a payment (amount, mode, reference, period), which sets the paid-until date;
  - suspend or resume, with a reason;
  - a renewals-due list (next 15 days and lapsed).

  Cynatech's own tax invoices stay in Tally (D-75).
- 2026-11-11: **Identity only Cynatech sets.** Edits show before → after. Clients ask in the new Admin → Business details, and the request lands in the Requests inbox. On the offline PC, the request goes by WhatsApp or email instead.
- 2026-11-11: **Offline licence controls:**
  - revoke a key;
  - move to a new PC (the old binding stops, and a fresh key is shown once);
  - see the PC, its version and its keys.

  Plan, status, dates and identity reach the PC inside its signed licence. The sync reply tells the PC to renew at once when Cynatech changed something, and an empty sync still brings the reply.
- 2026-11-11: **Owner account help:**
  - a password reset link for the owner (one use, 24 hours), sent on WhatsApp or copied;
  - unlocking a locked sign-in;
  - signing out one person or everyone.
- 2026-11-11: **"Open as client".** It needs a reason, lasts 30 minutes by default (up to 60) and is read-only unless an admin allows changes. The link works once, on the hotel's own address. Everyone at the hotel sees a banner while it lasts, and the hotel's audit log records it under the agent's name. An offline hotel opens its synced cloud copy.
- 2026-11-11: **Enquiries inbox:** new, called, demo, won or lost, with notes and WhatsApp.
- 2026-11-11: **Announcements** to all or chosen hotels, shown as a banner each person can close. Cloud hotels see them at once; offline PCs get them with the next sync.
- 2026-11-11: **Console users with roles:** admin, support and sales. A new person gets a one-time password and an authenticator QR code, shown once. People can be deactivated. Every console action goes into an append-only console audit log, which admins can read.
- 2026-11-11: **Plans & pricing:** demo prices per plan (flat or per room per month), editable by admins (D-10).
- 2026-11-11: Migration 0017. The console runs every action through one database entry point that checks the session and the role again and writes the audit log. The `licences` and `platform` command lines use the same functions (`platform add … [admin|support|sales]`). New tests: roles, the audit log, identity, support sessions, owner help, and console changes reaching a real offline PC.

### Added (S8 reports)
- 2026-11-11: **Reports** (menu: Money → Reports; owners and managers, on the cloud and the offline PC alike, English and Hindi). A list of reports by section on the left; each has a calendar date picker with Today, Yesterday, This month, Last month and This FY, plain tables with a totals row, **Print** (A4: only the report, with the hotel, the dates and when it was printed; Ctrl+P prints the same) and **CSV** per table that opens cleanly in Excel (₹ amounts as plain numbers, refunds negative). Reports outside the plan show a lock.
  - **Money:** daily collection by mode and by person (rooms, restaurant and company receipts; refunds and undone payments as money out; balances put on a company's account listed apart); outstanding (guests in house, with GST, as if leaving today; companies aged 0–30, 31–60, 61–90, 90+ days); advances held (future bookings and guests in house); discounts, undone charges and payments, moved charges, credit notes, food cancelled after the KOT and cash shortages, with who did it, who approved and why (the leak report's own data).
  - **GST:** the sales register (every invoice and credit note: number, date, customer, GSTIN, place of supply, taxable value, CGST / SGST / IGST, total) with a tax summary by rate; a **GSTR-1 helper** (B2B, B2CS, CDNR, HSN/SAC summary, documents issued) for the CA, not a portal file (D-71).
  - **Rooms:** occupancy and revenue by day (closed days from the night audit, today worked out live) with ADR and RevPAR, and by room type; arrivals, departures and in-house lists for a day; bookings by source with cancellations, no-shows and the revenue lost; guests (Indian / foreign, nationality, city, repeat guests); housekeeping (rooms cleaned per person, average and longest time, failed inspections, rooms out of order).
  - **Restaurant:** item-wise sales by item, category and outlet; sales by hour (a chart); settlement by mode, posted to room and unpaid; KOT cancellations with reason and approver; kitchen prep time by station and item (KOT to Ready); captain / waiter sales and table turnover.
  - **Staff activity:** the audit log by person, action and date, read-only, 200 a page; secrets never shown and ID numbers masked.
- 2026-11-11: Totals reconcile by construction and are tested against the database after a day of real work: collection = the payment lines, the GST register = the invoices, the tax summary and GSTR-1 = the register; one hotel never sees another's numbers. 393 tests (was 367). No migration. New open decisions D-70 to D-74.

### Changed (product site)
- 2026-11-11: Cynatech's sales number **+91 94111 34142** (call or WhatsApp) on pahuna.cynatech.in: beside "Cynatech will call you", in the thank-you message after an enquiry, and in the footer (D-39).
- 2026-11-11: Email **support@cynatech.in** beside the number in the enquiry section and the footer.

### Added (S7: night audit, owner dashboard, day-end summary, Tally)
- 2026-11-08: **The night audit runs by itself.** Once the business day is over (4 am by default, D-49), each property's day is closed:
  - the night's room charge is posted for every guest in house, once (the database refuses a second);
  - guests who never came are marked no-show when nothing was paid; those with an advance are listed for the desk to decide (D-52);
  - the day's numbers are kept: rooms sold, occupancy, ADR, RevPAR, room / food / other revenue, money collected by mode, arrivals, departures, no-shows.

  An offline PC that was switched off closes the missed days in order when it starts (D-61). "Close the day now" in the owner summary does it on demand.
- 2026-11-08: **Owner summary → Last 30 days**:
  - occupancy (a line) and revenue (rooms and food, stacked), each with a hover readout, and ADR, RevPAR and total revenue;
  - "Show as a table" lists the same days;
  - the charts use a palette checked for colour-blind readers in light and dark mode.

  For offline hotels the daily numbers come through the sync, so the owner's phone shows them too.
- 2026-11-08: **The day-end summary to the owner** (Admin → Controls → Night audit and the day-end summary: up to 5 WhatsApp numbers and 5 emails, English or Hindi):
  - queued at the night audit, sent when there is internet;
  - WhatsApp through Meta's Cloud API once Cynatech's account is set up (D-05), email through SMTP;
  - a channel that isn't set up says so, and "Share yesterday on WhatsApp" opens WhatsApp with the text ready.
- 2026-11-08: **Tally Prime export** (Billing → Tally, owner and manager):
  - every invoice and credit note for any dates, as Sales / Credit Note vouchers with rooms, food and other sales and CGST / SGST / IGST on their own ledgers, plus round off;
  - companies on credit post to their own party ledger, walk-ins to "Cash Sales";
  - the ledger names are set once to match the client's Tally company;
  - a voucher that doesn't balance is never exported.
- 2026-11-08: Migration 0015. New settings `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_ID`, `WHATSAPP_TEMPLATE`, `SMTP_URL`, `SMTP_FROM` (runbook). Demo hotels get 30 days of sample numbers (marked "demo data").

### Added (S6: controls and the advanced folio)
- 2026-11-08: **A manager's PIN, on the same screen.** Some actions need a manager:
  - undoing a charge or payment;
  - a discount above the desk's limit;
  - moving a charge to another room;
  - cancelling food the kitchen already has;
  - a credit note;
  - a cash shortage at shift close.

  When front-desk staff or a captain does one, a sheet asks a manager to pick their name and type their PIN; nobody signs out. Who asked, who approved and why is kept in a table that can't be changed. Five wrong PINs lock that approver for 10 minutes.
- 2026-11-08: **Discounts** on the folio (room, food, laundry…, in ₹ or %) and on restaurant orders: their own line with a reason, never a changed price. The desk may give up to 10% alone (changeable in Admin → Controls). **A room discount is taxed on what the guest pays**: a ₹7,800 suite with ₹400 off is billed at 5%, not 18%.
- 2026-11-08: **Move a charge to another room** (a friend pays for the dinner): a correction on one folio and the charge on the other, both with the reason.
- 2026-11-08: **Credit notes**: an issued invoice is never edited.
  - A credit note from its own series (e.g. `CPR/26-27/0001`, `CPRR/…` for the restaurant) cancels it and shows "against invoice … , reason …".
  - An unpaid restaurant bill goes back to its order, to be corrected and billed again.
  - A company's account is credited.
- 2026-11-08: **Cash shifts** (Billing → Cash shift):
  - open with the float;
  - close by counting notes and coins;
  - the screen shows expected (float + cash taken − cash given back, desk and restaurant) against counted;
  - a difference beyond the tolerance (₹100 by default) needs a manager.
- 2026-11-08: **Companies on credit, the city ledger** (Billing → Companies; D-50):
  - at checkout, "on Himalaya Traders' account" puts the invoice in the company's name with its GSTIN, and the balance on its account (credit limit checked);
  - payments are recorded with the TDS the company deducted (2% suggested on the value before GST);
  - each company has a running statement.
- 2026-11-08: **Leak report** (Billing, owner and manager): food cancelled after the kitchen had it, orders dropped, charges undone, discounts, invoices cancelled, bills printed more than once, cash short or over, and rooms cleaned while nobody was booked in them. Each line shows who did it, who approved, and why.
- 2026-11-08: **Admin → Controls**: the desk's discount limit, the cash tolerance, whether cancelling cooked food needs a manager, and the approvals given lately.
- 2026-11-08: Migration 0014. Undoing a folio line no longer needs the manager to sign in: their PIN on the desk's screen is enough (D-44).

### Added (S5: restaurant, KOT, kitchen display, printing)
- 2026-11-08: **Restaurant floor**: tables by area, coloured free / running / bill printed, with the amount, minutes since opening, guests, and a "ready" badge when the kitchen has food waiting. Takeaway and room service sit beside it. Two captains can't open the same table (the database refuses the second).
- 2026-11-08: **Order screen**, on the counter PC and on a captain's phone (Menu / Order tabs):
  - categories, a search (press `/`, Enter adds the first match, short codes like "DM"), veg / non-veg marks, out-of-stock greyed out live;
  - quick notes per dish ("No onion", "Extra butter +₹30") and a free note for the kitchen;
  - **Send KOT**: one slip per station (kitchen, tandoor, beverages), numbered per outlet per day (the day turns at 4 am).
- 2026-11-08: **Changes:**
  - an item already in the kitchen can only be cancelled with a reason, which goes to the audit log (leak reports, S6);
  - **move** to a free table, **merge** two tables, **split** chosen items into their own bill.
- 2026-11-08: **Bills:**
  - a GST invoice from the **outlet's own series** (e.g. `DDR/26-27/0001`): SAC 996331, 5% (18% in specified premises, D-45), B2B with GSTIN;
  - **settle** across cash / UPI / card (must match the bill exactly);
  - print on 80 mm or A4, every print logged.
- 2026-11-08: **Post to room / room service**: the food goes on the guest's folio before tax, and the checkout invoice charges the GST, so nothing is billed twice.
- 2026-11-08: **Kitchen display**: big cards per station, oldest first, timer amber at 15 min and red at 25; Start → Ready (the captain's floor shows it) → Served. "Out of stock" greys a dish out on every phone at once. Hindi names on a Hindi screen.
- 2026-11-08: **Thermal printing (ESC/POS)**:
  - network printers on the hotel's network print straight from the offline PC (a test KOT reaches the printer well under 2 s in the automated test);
  - cloud hotels run the **Pahuna Hub** (`apps/hub`, no dependencies) on any PC in the hotel, paired once in Admin with a token shown once;
  - every slip is a print job, so a printer that was off prints when it is back, and reprints are counted.
- 2026-11-08: **Hindi KOTs**: printer fonts can't join Devanagari letters, so the screen draws the slip (big table name, dish, notes) and it prints as a picture. If the picture doesn't arrive within 4 s, the English slip prints, so the kitchen never waits.
- 2026-11-08: **Admin → Restaurant**: menu (English + Hindi, price, veg, the station that makes it, quick notes, short codes), tables by area, stations with their printer and KOT language, printers with a test print, the Hub, and the outlet's bill prefix and bill printer.
- 2026-11-08: Demo data: Doon Dhaba and Pine Ridge's restaurant, with a bilingual menu that has a Garhwali corner (kafuli, chainsoo, mandua roti, jhangora kheer) and table 4 running.
- 2026-11-08: Migration 0013 (restaurant tables also sync from the offline PC). Invoice series are now per outlet (rooms keep theirs).

### Added (S4: offline edition sync, owner's phone, fleet, updates, apps)
- 2026-11-08: **The offline PC syncs to the cloud whenever it is online** (every 2 minutes, and `pahuna-local sync`):
  - every change to a hotel table is noted on the PC; the sync agent sends the changed rows, signed with the PC's device key;
  - only the activated PC of that hotel can send;
  - resumable: after days without internet or a power cut it starts from the last change the cloud confirmed;
  - safe to repeat: the same batch sent three times stores nothing twice, and an older copy of a row never replaces a newer one;
  - **guest secrets never leave the PC**: no encrypted passport numbers, no Form C details, no ID photos, no staff, passwords or sessions.
- 2026-11-08: **Owner summary** (new menu item for owners and managers), phone first: rooms occupied, checked in / out today, money collected by mode, today's invoices, the next 7 nights and who is in house.
  - For an offline hotel opened on the cloud, it is the PC's last synced copy, with "As of 12:42". It warns after 3 days without a sync (D-16).
  - Once an offline hotel's PC is activated, the cloud opens only this summary for it. The hotel works on its PC, so nobody enters data in a copy that would never reach it.
- 2026-11-08: **Pahuna Admin** at admin.cynatech.in (Cynatech only): sign-in with password **and** a 6-digit authenticator code (a code works once; 5 wrong tries lock for 15 minutes).
  - The fleet screen shows every hotel with its edition, plan, PC, licence renewal, last sync, app version, backups and what needs a call: not activated, no sync for 3 days, old backup, no second backup copy, revoked key, serious alerts.
  - The licence alerts can be marked handled there (until now, command line only).
  - Accounts: `pnpm --filter @pahuna/db platform add <email> <name>`.
- 2026-11-08: **Second backup copy**: `pahuna-local backup-copy E:\PahunaBackups` copies every nightly backup to another disk or a USB drive, with the key for guest IDs. `pahuna-local status` shows the backups, the copy and the sync.
- 2026-11-08: **Updates from a USB drive**: `pahuna-local update E:\`. It checks Cynatech's signature, the installer's hash and that the version is newer, then runs the installer silently (data kept). Packaging now writes the signed `pahuna-update.json` next to the installer.
- 2026-11-08: **Android and iOS app** (`apps/mobile`, Capacitor): a connect screen that scans the pairing QR or takes the hotel's address (offline PC on the Wi-Fi, or the cloud), remembers it, and opens the hotel's own Pahuna. Store builds need Android Studio / Xcode and the accounts (D-15).
- 2026-11-08: Migration 0012. `/auth/site` (public name and city) answers other origins, so the phone app can check an address.

### Added (S3: guest ID, consent, encryption, registers)
- 2026-11-08: **Aadhaar Secure QR at check-in.** A USB QR scanner (or a phone camera) reads the QR on the Aadhaar card, e-Aadhaar or mAadhaar:
  - it fills the name, gender, year of birth, father's / husband's name, address and city;
  - the server checks UIDAI's RSA signature, so a fake card is refused ("not signed by UIDAI");
  - only "XXXX XXXX 1234" is kept, marked "verified by QR"; nothing else from the QR is stored or logged;
  - the scan's receipt is signed by the server, so a screen can't mark an ID verified on its own.
  - Demo: a walk-in with a scanned QR took 4 seconds in the browser.
- 2026-11-08: **Passports and Form C for foreign guests.**
  - Scan or type the two MRZ lines: every check digit is verified, and the number, country, expiry, name and date of birth fill in.
  - The full passport number is stored **encrypted** (D-47). A foreign guest can't be checked in without a passport and the Form C details (visa too, except Nepal and Bhutan).
  - Registers → Form C: every foreign guest with a 24-hour deadline (To file / Overdue / Submitted). Each field is shown in the FRRO portal's order with a copy button, and the sheet can be printed. "Mark as submitted" records who filed it, when, and the FRRO reference.
- 2026-11-08: **Encryption (envelope).**
  - A master key lives in a file outside the database and outside git: the offline PC makes `id.key` on first start, with a copy next to the backups; dev uses `./secrets/dev-id.key`.
  - Each hotel has its own data key, sealed by the master key. Passport numbers and Form C are AES-256-GCM under it.
  - Each ID photo has a key of its own, so erasing the key makes the photo unreadable even in old backups.
  - A blind index finds the same passport again without decrypting.
- 2026-11-08: **ID photos** (licence, voter ID, passport page; never Aadhaar):
  - taken with the PC's webcam or a phone camera, resized on screen, encrypted, and uploaded after check-in so the guest never waits;
  - the owner or a manager can erase one when the guest asks.
- 2026-11-08: **Guests** (new menu item): search by name or mobile. The profile shows past stays, IDs (masked; "Show full number" for passports), photos and consent, where the guest can say yes or no to offers at any time (the history is kept).
- 2026-11-08: **Who looked at what:** every look at a full passport number, an ID photo or a Form C, and every register download, goes into a log that can't be changed. It is shown in Admin → Data & privacy.
- 2026-11-08: **Registers** (new menu item):
  - the police register (daily guest list: father's / husband's name, age, ID, companions, coming from and going to) and the guest register;
  - any dates, in English or Hindi, on screen, printed (A4 landscape, only the register) or as Excel/CSV that keeps the Hindi;
  - masked IDs only; a cell starting with "=" can't become an Excel formula.
- 2026-11-08: **Retention (D-06)** in Admin → Data & privacy (defaults: photos 30 days after checkout, register details 3 years):
  - it runs by itself every day (an offline PC that was switched off catches up when it starts), or on "Run now";
  - register purge removes the address, father's name, phone, passport number and Form C, and keeps the name, which is on GST invoices.
- 2026-11-08: Check-in has a new step, "For the register": nationality, coming from / going to, purpose of visit (with Pilgrimage), and folded-away extras for the police register.
- 2026-11-08: Migration 0011. New settings `ID_KEY` / `ID_KEY_FILE` and `AADHAAR_QR_CERT_FILE` (runbook §2). `node apps/api/scripts/sample-aadhaar-qr.mjs` prints a test QR that verifies against the dev key.

### Added (S2, part 3: live updates)
- 2026-11-08: **Every screen updates on its own, in under a second.** Examples:
  - a housekeeper taps Done on her phone, and the front desk tile turns Ready (tested in a real browser and by an automated test with a < 1 s limit);
  - a booking made at one desk appears on the other desk's calendar;
  - a charge appears on the rack balance.
- 2026-11-08: **How:**
  - each change already writes an event in the same transaction; the database announces it the moment it commits (a refused or rolled-back change announces nothing);
  - the API streams it only to the screens of that hotel, and screens re-read what they show;
  - after a lost connection the screen catches up by itself; the old 15–20 s polling is now a 60 s safety net;
  - a signed-out or removed person's stream ends at the next heartbeat (25 s).
- 2026-11-08: **The sidebar dot shows it:** green = live, amber = reconnecting, grey = not live (reload).
- 2026-11-08: Folio charges and payments, stay extensions and rooms setup now announce their changes too. Migration 0010. The API declares `pg` as a runtime dependency.

### Added (S2: phone pairing, mobile sign-in offline, room inspection; decisions D-54, D-55)
- 2026-11-08: **Pair a staff phone with a QR code** (Staff & access → Pair phone):
  - the owner shows a one-time code (10 minutes); the staff member points their phone camera at it, and the phone is signed in as them, with nothing to type;
  - **a housekeeper added by the owner needs no password**: pairing their phone makes them active;
  - **on record:** who paired whose phone, when, and on what device (audit log); Staff & access shows who has a paired phone;
  - a lost phone is signed out with one tap ("Sign out phones"); removing the person signs it out too;
  - a paired phone stays signed in for 30 days;
  - on the offline PC the code carries the PC's address on the hotel Wi-Fi, so the phone can reach it even when the owner's browser is on "localhost".
- 2026-11-08: **The offline PC accepts mobile numbers at sign-in** as well as email (it was email only).
- 2026-11-08: **Room inspection, an option per hotel** (Admin → Rooms & rates → "Supervisor inspects every cleaned room"):
  - "Done" sends the room to the supervisor ("To inspect", second in the order of work); the rack keeps it out of Ready;
  - **Passed** makes it Ready;
  - **Clean again** sends it back to the same person with what to fix;
  - nobody passes their own work: the housekeeper's phone can't pass an inspection.
- 2026-11-08: Migration 0009: pairing codes (hash only, one use), phone sessions that remember who paired them, the inspection setting and status.
- 2026-11-08: **Tests:** pairing (owner only, works once, expires, unpair signs out, the record), housekeepers without a password, inspection (sent back with a note, passed, not by the cleaner), and mobile sign-in on the offline PC.

### Added (S2, part 2: housekeeping)
- 2026-11-05: **What every room needs today, most urgent first:**
  1. a booked guest arriving into a dirty room;
  2. rooms the guest has left;
  3. rooms to clean after today's checkouts;
  4. daily service for staying guests (from their second day, once a day).
  Rooms out of order need nothing.
- 2026-11-05: **Housekeeping board** (supervisor, front desk, manager, owner):
  - the team at a glance: who is cleaning which room now, rooms each still has, done today, average minutes a room;
  - every room that needs work, given to someone with one tap;
  - how many rooms nobody has yet;
  - start, done, and "fixed" for a reported problem;
  - "Needs work" or "All rooms".
- 2026-11-05: **My work (the housekeeper's phone):**
  - only my rooms, most urgent first, as big cards with one button: **Start cleaning → Done** (with the minutes taken);
  - "Wait: the guest hasn't checked out yet" for rooms to clean after checkout;
  - **Report a problem** (tap leaking, bulb gone), which shows on the front desk at once;
  - a housekeeper can only act on rooms given to them;
  - Hindi and English, touch-first.
- 2026-11-05: **Front desk:**
  - each tile shows who has the room ("Kamla · 18 min" while cleaning, "Kamla · next") and any reported problem;
  - the room drawer gives the room to someone and marks a problem fixed;
  - checkout sends the room to the person already given it;
  - "Mark clean" from the desk is the same logged step.
- 2026-11-05: **Every step is logged (migration 0008)** in an append-only room log: given to, started, cleaned, serviced, problem reported or fixed, needs cleaning, with how long each room took. It's the base for a housekeeping report.
- 2026-11-05: **Demo data:** Kamla cleaning 103 since 18 minutes ago, Raju next on 202, Sita and Kamla to clean 107 and 102 after checkout.
- 2026-11-05: **Tests: 279 in total, all passing**, including the board, the phone, "only my rooms", "not before checkout", daily service once a day, checkout handing the room on, and the log that can't be changed.

### Added (S2, part 1: bookings)
- 2026-11-05: **Bookings calendar (tape chart):**
  - 14 days, rooms grouped by type;
  - **the rooms still free each night shown for every type**;
  - a "No room yet" lane for bookings made by type;
  - holds striped, guests in house and guests who left in their own colours;
  - **drag a booking to another room or day**, click an empty day to book it, click a booking to manage it;
  - week arrows, a calendar to jump to any date, `N` for a new booking (also from the front desk).
- 2026-11-05: **New booking:**
  - dates, then one or more lines of room type × how many × meal plan, with **rooms free shown live** and the owner's prices;
  - guest (returning guests found by phone);
  - booked by phone, website, OTA (with its booking number) or company;
  - a note for the desk;
  - **confirm with an optional advance (UPI QR), or hold for 2, 6 or 24 hours** without one. A hold frees its rooms when the time runs out;
  - every booking gets a number people can say on the phone (#1009).
- 2026-11-05: **Managing a booking:** choose or change the room (same type), change dates, confirm a hold, cancel one room or all of them, or mark a no-show from the arrival day. Any advance is given back and recorded (D-52).
- 2026-11-05: **Front desk:**
  - today's arrivals on the rack (room tile "Arriving today") and in the side panel;
  - rooms free tonight per type, after today's bookings;
  - **check-in of a booked guest:** name, phone, nights, meal plan and price come from the booking; any free room of the booked type can be chosen; the advance already paid counts.
- 2026-11-05: **Never oversold:**
  - every sale of a room type (booking, walk-in, new dates, confirming a hold) locks that type, then counts what is free;
  - **two desks racing for the last Deluxe: exactly one gets it** (tested);
  - a walk-in can't take a room that booked guests without a room still need;
  - the database still refuses one room for two bookings.
- 2026-11-05: **Database (migration 0007):**
  - stays can wait for a room; holds expire;
  - cancelled and no-show stays keep their reason;
  - booking numbers come from a per-property counter;
  - **one folio per room**, so a 3-room booking checks out room by room. Upgrading an S1 database numbers the old bookings and links their folios (tested on an S1-shaped database).
- 2026-11-05: **Demo data:** Pine Ridge has 3 arrivals today (one with a room already chosen), phone, website, OTA and company bookings over the next 10 days, a hold, and a 4-room company group.
- 2026-11-05: **Tests: 265 in total, all passing.** A test that checked for any 12-digit number in the audit log sometimes failed by chance, because a record id can contain 12 digits. Ids are now removed before the check, which is still strict about Aadhaar numbers.

### Added (S1: front desk, folio, GST invoice)
- 2026-11-04: **The room price can't be changed at check-in.** The desk shows the owner's price from Rooms & rates for the room type and meal plan; the server always uses that price and ignores any price sent to it. Only the owner changes prices (Admin → Rooms & rates), and every change is in the audit log. Discounts come later with manager approval (D-51).
- 2026-11-04: **Room rack (Front desk home):**
  - every room by floor in plain words with colour and icon: Ready, Occupied, Leaving today, Needs cleaning, Out of order;
  - counts at the top that filter the rack, and tonight's occupancy;
  - search by room, guest or phone;
  - today's departures with what each guest still owes, and the rooms waiting for cleaning;
  - keyboard: `/` search, `W` walk-in, a digit jumps to a room number;
  - refreshes every 20 seconds (live updates come in S2).
- 2026-11-04: **Room drawer:** guest, stay, plan and price, masked ID, the money so far, and the one obvious action for the room's state. Out of order with a reason, back in service, mark clean, one more night.
- 2026-11-04: **Walk-in check-in on one screen, with a 60-second timer:**
  - phone first: a returning guest is found and filled in;
  - **Aadhaar is checked (Verhoeff) on the screen and masked at once.** Only `XXXX XXXX 1234` is kept in memory, sent and stored, and the database refuses anything else;
  - passport, driving licence and voter ID keep their last 4 characters;
  - nights, guests, meal plan with its price (a changed price is recorded), advance (full, 50% or none) by cash, card or UPI;
  - **UPI QR with the amount filled in**, drawn on the PC, so it works offline;
  - consent for the registration record, plus an optional, unticked marketing consent;
  - the summary uses the same bill arithmetic as the server, so the total shown is the total charged.
- 2026-11-04: **Folio:**
  - every charge and payment in order, plus the nights still to post;
  - add laundry, food to the room or an extra bed (GST is picked by the system, never by staff);
  - take a payment;
  - **lines are never edited.** A manager or the owner undoes a line with a reason, and both lines stay visible. Undoing a room night waives it.
- 2026-11-04: **Checkout → GST invoice:**
  - the bill if the guest leaves today: nights stayed, extras, GST;
  - collect the balance, or give back an advance larger than the bill (recorded as a refund);
  - optional company GSTIN, checked as you type. **A company from another state still gets CGST + SGST, and the screen and the invoice say why** (place of supply is the hotel);
  - the invoice number comes from the financial-year series (`PR/26-27/0001`), with no gaps;
  - the room goes to Needs cleaning.
- 2026-11-04: **Invoice:**
  - A4 tax invoice (or bill of supply for hotels without GST) and an 80 mm version;
  - SAC, CGST/SGST per line, round off, the amount in words, and the payments;
  - it opens centred. **Printing (button or Ctrl+P) outputs only the bill**, in its paper size;
  - every print and reprint is recorded in the audit log;
  - drawn only from a frozen copy stored at checkout, so a reprint years later is identical.
- 2026-11-04: **Billing → Invoices:** today, 7 days, 30 days or any dates; the total billed and GST collected; open any invoice to reprint it.
- 2026-11-04: **Admin → Rooms & rates** (the wizard's rooms and rates steps):
  - room types in English and Hindi, guests per room, and a price per meal plan. The GST slab is shown under each price, with a warning above ₹7,500;
  - **rooms added many at once ("101-108")**, and never deleted: a room taken out of use keeps its history;
  - the desk's UPI ID and checkout time;
  - a live preview of what a guest pays.
- 2026-11-04: **Database rules (migration 0006), so no app bug can break them:**
  - **a room can't be sold twice for the same night** (exclusion constraint), and a guest past their date still holds the room;
  - **each night is charged once**, even if checkout and the night audit both try;
  - folio lines, invoices and invoice lines can't be changed or deleted, even by the database owner;
  - a reversal must mirror its line exactly, once;
  - nothing can be added to a closed folio;
  - **invoice numbers are gap-free under concurrent checkouts**, and a failed checkout gives its number back;
  - a full Aadhaar number can't be stored;
  - keys between hotel tables carry the property, so one hotel can't point at another hotel's rows.
- 2026-11-04: **Demo data:** Hotel Pine Ridge has the prototype's 22 rooms in 4 types, 8 guests in house (3 leaving today), 3 rooms to clean and room 306 out of order. Ganga View and Himalayan Nest have rooms too. An existing development database gets them on the next `pnpm dev`.
- 2026-11-04: **Tests: 244 in total, all passing.**
  - The S1 demo story end to end over HTTP: walk-in at ₹3,900 → laundry → checkout with a Delhi GSTIN → `PR/26-27/0001` with CGST + SGST and the reason.
  - Also: 18% above ₹7,500, the bill of supply, refunds, nights already posted, view-only after the trial, other hotels, plans and roles, and rooms setup.
- 2026-11-04: Module screens load when first opened, so sign-in stays small on slow connections.

### Added (developer experience)
- 2026-11-04: **`npx pnpm@10.34.9 dev` runs everything in one terminal:**
  - the database (falls back to a free port when Windows reserves 54329);
  - migrations and demo hotels;
  - the API on :3000 and the app on :5173;
  - the demo logins, printed at the end.
  Before this, running only the app gave "ECONNREFUSED 127.0.0.1:3000".
- 2026-11-04: **When the server can't be reached**, the app says so clearly ("Can’t reach the Pahuna server") instead of showing a generic error.

### Added (S0: the real app, first screens)
- 2026-11-04: **`apps/web`**: the Pahuna app in the browser, on the decided stack (React 19 + Vite, TanStack Query, React Router, Tailwind, i18next).
  - **Design tokens** from `design/design-system.md` (Midnight indigo), with light and dark themes.
  - **Fonts** (Onest + Mukta for Devanagari) are bundled, so the offline edition needs no internet.
- 2026-11-04: **Sign-in page**, always dark (aurora, stars, ridge).
  - Mobile or email; email only on an offline PC.
  - Errors appear under each field.
  - **Warnings before sign-in:** the PC clock (behind, ahead or suspicious) and the licence (grace or expired).
- 2026-11-04: **Invite page:** staff set their password from the WhatsApp link. The token stays after `#`, so it never reaches server logs.
- 2026-11-04: **App shell:**
  - a menu by group (Hotel, Restaurant, Money, Settings), built from plan × role;
  - **modules not in the plan show a lock** and a "Call Cynatech to add it" page instead of a dead end;
  - English/Hindi switch per person;
  - light/dark theme;
  - "Online" or "This computer" status;
  - **a view-only banner** with the reason (trial ended, licence, clock);
  - sign out, and a session that ends sends you back to sign-in.
- 2026-11-04: **PIN switch** for shared counters: pick a colleague, then the 4-digit PIN, by keypad or keyboard.
  - New endpoint `GET /auth/counter` lists who can take over (names and roles only).
- 2026-11-04: **Staff & access**, wired to the API:
  - list with role, status, PIN and last active;
  - add a person, then share the invite on WhatsApp (click-to-chat) or copy it;
  - remove access with a reason and an optional hand-over;
  - restore;
  - removed people are hidden until asked for;
  - the table becomes cards on phones.
- 2026-11-04: **One server for app and API.** With `webRoot` / `WEB_ROOT`, the API serves the app:
  - `/api/...` is the API;
  - every other path is the app (`index.html` for its own pages);
  - built files are cached for good, and `index.html` gets a strict content security policy;
  - paths can't climb out of the web folder.
- 2026-11-04: **The offline edition serves the app.** `pahuna.exe start` opens the real screens at `http://localhost:8080`, and phones use the PC's IP. The release folder carries `web/`, which the signed file list covers. Tried with the real packaged exe: activate, start, Hindi sign-in, Staff & access.
- 2026-11-04: **Security:** removing someone's access now works even when the property is view-only (trial over, licence expired). Locking out a person who left must never wait for a payment.
- 2026-11-04: **Tests:** 197 in total, all passing.
  - The web app checks that Hindi and English have the same keys and placeholders, and no markup except `<b>`; the build fails otherwise.
  - The menu's plan × role rules are tested.
  - The API covers serving the app, path tricks, the counter list, and removal while view-only.

### Changed (product site, second review)
- 2026-11-03: **Welcome at the door** on the first visit (and with `?welcome`; `?welcome=0` skips it):
  - **The door:** a carved Garhwali kholi with a slate roof, a marigold toran, diyas and falling marigold and rose petals.
  - **The hosts:** a woman in Garhwali dress (ghagra, angra, pichhaura, nath, gulbandh) and a man (white kurta and churidar, black sadri, Pahadi topi), both doing namaskar.
  - **The plaque:** "अतिथि देवो भव" glows on the door.
  - **Opening:** scrolling, a swipe, the keyboard or "Come in" swings the doors open with warm light, the hosts step aside, and the site rises up.
  - **The line under it:** "pahuna" means guest in Garhwali.
- 2026-11-03: **Headline fix:** "Run your <word>" never breaks across lines, and the font size follows the column width. The rotating word no longer uses a clipping box, which had cut off Devanagari vowel signs (होमस्टे showed as हामस्ट) and shifted the baseline.
- 2026-11-03: **Hero flipped:** the screens are on the left, the words on the right. Phones keep the words first.
- 2026-11-03: **Scroll effects:**
  - a progress line at the top;
  - parallax on the sky, hills and device;
  - the hero, the stays and kitchens cards slide in from the sides, and the screen tour zooms in;
  - the day timeline draws itself as you scroll.
  All of it is off under "reduce motion".

### Changed (product site redesign, after the first review)
- 2026-11-03: **Hero:**
  - a rotating headline: "Run your homestay / hotel / restaurant / dhaba / café smarter, with or without internet", in Hindi as "अपना … चलाइए";
  - an auto-playing screenshot slider in a glowing device frame, with dots, a progress line, swipe and arrow keys;
  - floating "live" cards (room ready, KOT to the tandoor, GST bill, offline and saved);
  - a starry sky, a moving grid floor, and a hill ridge with lit homestay cottages.
- 2026-11-03: **New sections:**
  - **Numbers:** count-up stats.
  - **Built for stays and kitchens:** illustrated homestay (moonlit cottage, string lights, chimney smoke) and restaurant (glowing tandoor, steaming chai, thali, KOT) cards.
  - **A screen for every job:** a tabbed slider over 6 real screens, in English and Hindi.
  - **A day with Pahuna:** a timeline from 06:30 to 23:30.
  - **New FAQ question:** "only a restaurant or dhaba".
- 2026-11-03: **Motion and accessibility:**
  - sections reveal on scroll;
  - sliders pause on hover, when off-screen and in background tabs, and stop once someone picks a screen;
  - everything moving is off under "reduce motion";
  - the page is fully readable without JavaScript.

### Added (product site: pahuna.cynatech.in)
- 2026-11-03: **Product site** (`apps/site`, static, no build step). Hindi/English switch (follows the browser, remembered).
  - **Sections:** what you get, offline vs online edition, the enquiry form, questions owners ask, privacy.
  - **Real screenshots** of the demo; the Hindi page shows the Hindi screens.
  - **Prices are not shown** until D-10 is decided; the form says Cynatech gives the price on the call.
- 2026-11-03: **Public demo** at `/demo/?tour`: the v2 prototype opens straight on the front desk as the owner. The review controls and Cynatech's own screens are hidden, and a "Talk to Cynatech" pill links back to the form.
- 2026-11-03: **Purchase enquiries** (migration 0005, table `enquiry`, `POST /enquiry`, served at `/api/enquiry` on the site).
  - **What is collected:** name, mobile, optional email, property, town, rooms, modules, edition, a note, and consent.
  - **Protections:** a mobile-number check, the site's own header (no posting from other sites), a hidden field for bots, and 5 enquiries per connection per 10 minutes.
  - **Access:** the hotel-facing database role can add enquiries but never read them. Cynatech lists and marks them with `pnpm --filter @pahuna/db enquiries list | mark | purge`.
  - **Retention (DPDP):** enquiries that don't become clients are deleted 12 months after the last contact.
  - **Offline edition:** hotel PCs refuse the route.
- 2026-11-03: **Caddy** serves the site, demo and brand files on `pahuna.cynatech.in`, with a content security policy. Only `/api/enquiry` reaches the API from there. The Caddy image now builds from the repo root and carries the site.
- 2026-11-03: Local preview of the site: `node apps/site/serve.mjs` (forwards `/api` to a local API).
- 2026-11-03: 4 more tests (183 in total, all passing).

### Security (offline edition, step 3: one program file that checks itself)
- 2026-11-03: **`pahuna.exe`**: the whole offline app in one Windows program (a Node single executable application). `pnpm --filter @pahuna/offline package` builds `apps/offline/release/Pahuna/`: `pahuna.exe`, PostgreSQL 16, the password-hashing library, the migrations and a signed `manifest.json`.
- 2026-11-03: **Self-check at every start.** `manifest.json` lists the SHA-256 of every shipped file, signed with Cynatech's *release* key, a separate pair from the licence key. A patched `pahuna.exe`, an edited or extra migration, a swapped DLL, a deleted file, or an edited list: the app refuses to run and tells the hotel to reinstall (data is kept). It also reports `app_modified` to Cynatech: immediately if online, otherwise with the next renewal. `pahuna-local verify` runs the check by hand.
- 2026-11-03: **Closed a hole.** The licence public key could be swapped through an environment variable (`PAHUNA_LICENCE_PUBLIC_KEY`), which would have let someone sign their own licences. A packaged build now trusts only the keys baked into it at build time.
- 2026-11-03: **Fixed the database port on Windows.** Hyper-V, WSL and Docker reserve blocks of ports that can move at every reboot, and 54320 was inside one on the dev PC. At every start the app now checks the saved port and, if it's taken, picks a free one and saves it.
- 2026-11-03: **Windows installer script** (`apps/offline/installer/pahuna.iss`, Inno Setup 6):
  - asks for the activation key on first install;
  - starts Pahuna with Windows (scheduled task as SYSTEM, so no one needs to sign in to Windows);
  - opens port 8080 for phones on private Wi-Fi only;
  - adds a desktop shortcut;
  - an update stops the old copy first;
  - uninstalling keeps `C:\ProgramData\Pahuna`.
  The packaging script builds `Pahuna-Setup-<version>.exe` when Inno Setup is installed, and code-signs both files when a certificate is set (D-32).
- 2026-11-03: Tried end to end with the real `pahuna.exe` against a local cloud: activate, start offline, background renewal, sign in. A dropped-in migration was refused and showed up in Cynatech's alerts as `app_modified`.
- 2026-11-03: 8 more tests (179 in total, all passing).

### Security (offline edition, licence protection, step 2: renewal and Cynatech alerts)
- 2026-11-03: **Licence renewal.** The PC renews whenever it is online (at start and every 6 hours; the licence lasts 60 days). Each PC gets its own device key at activation, and renewals are signed with it. A copied install, or one with a faked computer id, can't renew. Each request carries a random nonce, so an old signed reply can't be replayed. `pahuna-local renew` renews by hand.
- 2026-11-03: **Alerts for Cynatech** (migration 0004, table `licence_alert`, Cynatech-only; the hotel app role can't read it):
  - `reuse_attempt`: key tried on a second PC, with which PC it is active on.
  - `revoked_key_used`, `renewal_rejected` (failed verification), `unknown_key` (someone guessing keys).
  - `tamper_reported`: an edited licence, a licence from another PC, or a clock set back. The PC queues these while offline and sends them with the next renewal.
  - `clock_wrong`: the PC clock was more than 10 minutes off at renewal.
- 2026-11-03: **An edited licence heals itself** when online: the genuine licence comes back and Cynatech is told. Offline, the app refuses to start, as before.
- 2026-11-03: **Revoking a key** (leaked or sold on): at the PC's next renewal it gets a "suspended" licence and turns view-only, with the data still readable. A **new key** moves a hotel to a new PC; the old key stays dead.
- 2026-11-03: **The sign-in screen warns about a wrong PC clock before anyone signs in** (`/auth/site` now returns `clock`, `licence` and `access` in the offline edition):
  - **behind:** shows the earliest correct date.
  - **ahead:** shows the real date from Cynatech's server, once the PC has been online.
  - **suspicious:** a date beyond any possible licence.
  New bills wait until the clock is fixed.
- 2026-11-03: **Fixes D-33.** A clock that was wrongly far ahead (BIOS) no longer leaves the hotel stuck: renewal brings the server's real time, and audit entries from before that renewal can't push the clock forward again.
- 2026-11-03: Cynatech command line on the cloud server, until the admin dashboard has it: `pnpm --filter @pahuna/db licences alerts | ack | revoke | new-key`.
- 2026-11-03: Rate limits are now separate per endpoint (activation / renewal), so hotels behind one shared internet connection don't block each other.
- 2026-11-03: Prototype:
  - Cynatech console → **Licence alerts** screen (serious / to check, mark handled, revoke key, issue new key).
  - Offline sign-in shows the clock warnings. New prototype control: "PC clock".
- 2026-11-03: 16 more tests (171 in total, all passing): renewal, copied install, edited licence healed and reported, clock behind/ahead on the sign-in screen, revoke, new key, alerts.

### Security (offline edition, licence protection, step 1)
- 2026-11-03: **The signed licence alone decides the plan and the subscription.** The local database still holds a copy (its passwords are on the hotel PC), but the API now ignores it for the offline edition. Editing plan, trial or validity in the database changes nothing.
- 2026-11-03: **The clock can't be wound back.** The app never uses a time earlier than the latest one already seen: the signed issue time, the newest audit entry and `clock.json`. A PC clock set back more than 10 minutes makes the app view-only with a clear message until it is corrected. Bills must carry the real date anyway. Deleting `clock.json` doesn't help, and nor does jumping the clock far forward and back.
- 2026-11-03: Two new view-only reasons with messages: `licence_expired` (not renewed for 60 + 30 days) and `clock_behind`. `/auth/me` shows the licence state in the offline edition.
- 2026-11-03: More reserved web-address names (`pahuna`, `demo`, `mail`, `tally`, …) so no hotel can take a Cynatech subdomain.
- 2026-11-03: 16 more tests (155 in total, all passing), including real-PostgreSQL attacks: database edit, clock set back, clock.json deleted.

### Added (offline edition, separate package)
- 2026-11-03: **`apps/offline`**, the offline edition as its own package, wrapping the shared API for one hotel PC.
  - **Activation** (internet once): checks the key's checksum locally, then the cloud ties it to this one computer and returns a licence signed by Cynatech (Ed25519) with the property and the owner's login (password hash only).
  - **Running offline:** local PostgreSQL 16 plus the same API fixed to that property. Email-only sign-in; staff switch with their PIN.
  - **Nightly backups** without extra tools (newest 14 kept). Restore brings the audit hash chain back intact.
  - Protection against edited licences and against copying a licence to another PC.
  - `pahuna-local` commands: activate, start, backup, restore, status, make-keys.
  - README explaining the hierarchy: what's shared, what's cloud only, what's offline only.
- 2026-11-03: Cloud side: `POST /licence/activate` (migration 0003: one key per PC, audited, rate-limited). The API can be fixed to one property (`FIXED_SITE`) for offline use.
- 2026-11-03: 10 more end-to-end tests (139 in total, all passing).

### Added (S0: engineering foundations)
- 2026-10-31: **Monorepo** (pnpm 10, TypeScript strict, Vitest): `packages/domain`, `packages/db`, `apps/api`, `infra/`.
- 2026-10-31: **GST engine** (`@pahuna/domain`). Pure functions, with rules as effective-dated data:
  - Room slab per night: 5% up to ₹7,500, 18% above (12%/18% before 22 Sep 2025).
  - Packages taxed on the package value.
  - Restaurant at 5%, or 18% in specified premises. Laundry at 18%. Liquor outside GST.
  - Place of supply is the property, so a company from another state still pays CGST + SGST. SEZ handled with or without LUT.
  - Composition and unregistered regimes produce a bill of supply.
  - Credit notes mirror invoices to the paisa. Round-off line to the rupee.
- 2026-10-31: **GST case table for the CA:** `packages/domain/test/tax-cases.csv`, 66 named cases with expected values from an independent calculation. Also property-based tests: CGST = SGST, totals add up, credit note = −invoice.
- 2026-10-31: Validators and rules:
  - Aadhaar (Verhoeff, masked only), GSTIN (check character, state codes), Indian mobile/email.
  - Invoice numbers (FY series, 16-character legal limit).
  - Offline activation keys (checksum).
  - Roles × plans × 7-day-trial view-only. Client web addresses.
- 2026-10-31: **Database** (`@pahuna/db`, PostgreSQL 16):
  - Row-level security on every hotel table. The API's role cannot bypass it, delete, or change property identity.
  - One owner per property. Staff mobile numbers are unique among current staff.
  - Append-only, hash-chained audit log with `verify_audit_chain`.
  - Transactional outbox (with scheduled delivery for "after checkout" pushes).
  - Offline licence keys stored as hashes. Demo seed matching the prototype.
  - Embedded PostgreSQL for development, tests and the future Windows edition.
- 2026-10-31: **API** (`apps/api`, NestJS 11 on Fastify):
  - The property comes only from the web address.
  - Server-side sessions in host-only cookies, with argon2id passwords and timing-safe failure.
  - 5-try lockout; CSRF header.
  - WhatsApp-invite flow (set password, then signed in).
  - Shared-counter PIN switch.
  - Staff & access: add, remove (signs out everywhere, reassigns work), restore.
  - Plan/role guards; 402 view-only after the trial.
- 2026-10-31: Docker Compose (cloud), Caddy wildcard HTTPS for `*.cynatech.in`, GitHub Actions CI, `.env.example`, runbook v1.
- 2026-10-31: **129 automated tests**, all passing (96 domain, 11 database, 22 API end to end).
### Fixed (found by the new tests before any client saw them)
- 2026-10-31: Rounding a tiny negative amount gave −0, which would print "−₹0.00" on a credit note.
- 2026-10-31: Timestamps from the database arrived as text, so "locked until" and "trial ends" comparisons were always false: locked accounts could keep trying, and expired trials could keep writing. Times are now compared in SQL and converted at the boundary.

### Added (S0: design v2.7, final brand)
- 2026-10-31: **Logo family approved.**
  - **Main logo:** Tibari with the doorway lamp.
  - **Monogram:** Doorway P with a tibari arch, for app icons, browser tab, push notifications, anywhere 32 px or smaller, and inside app stores at every size.
  - **New one-colour main logo** for thermal bills and stamps.
- 2026-10-31: Final files in `design/brand/`: mark (light, dark, mono), logo lockups with the PAHUNA wordmark (light and dark), monogram, and app icon.
- 2026-10-31: Brand sheet `design/brand/index.html` rebuilt: the family and when to switch, the idea, the construction grid, lockups (including Hindi), in use (phone home screen, push, browser tab, thermal bill), colours, and size and usage rules.
- 2026-10-31: The earlier Doorway-P files are kept as concepts in `design/brand/concepts/`.

### Changed (S0: design v2.6, logo family)
- 2026-10-31: You liked Tibari and Doorway lamp, so they're combined (`design/brand/tibari-lamp.html`). Three merges are shown: A tibari with the diya in the middle arch, B lit arch with diya silhouette, C Doorway P with a tibari arch.
- 2026-10-31: The prototype now uses the **family**:
  - **A** is the main logo (sign-in header, side menu "Powered by"), with the wordmark in Manrope capitals: PAHUNA.
  - **C** is the monogram (browser tab, Pahuna Admin, staff-app notifications).

### Added (S0: design v2.5, logo concepts)
- 2026-10-31: **Six logo concepts** rooted in Uttarakhand (`design/brand/concepts.html`, SVGs in `design/brand/concepts/`):
  - Doorway lamp
  - **Tibari** (carved three-arch Pahadi window, middle arch lit; recommended)
  - Peak P
  - Aipan (Kumaoni floor art on geru red)
  - Buransh (state flower)
  - प monogram

  Each is shown on light and dark, as an app icon at 96/32/16 px, as a wordmark lockup, and in use (staff push, thermal bill, browser tab), with strengths and risks.

### Added (S0: design v2.4, real sign-in, staff access, logo)
- 2026-10-31: **Pahuna logo**: a P whose inner space is an arched doorway with a lamp (diya) lit inside, "a light left on for the guest". Mark, one-colour version, app icon, light/dark lockups and a brand sheet are in `design/brand/`. Used on sign-in, the side menu, Pahuna Admin, the staff app and the browser tab.
- 2026-10-31: **Sign-in per client address** (`<slug>.cynatech.in`). The page shows that property's name and logo and only accepts its accounts. The property list after sign-in is removed. Accounts from another property get the same generic error as a wrong password.
- 2026-10-31: **Input validation on sign-in.**
  - Mobile numbers are digits only, at most 10, shown with `+91` and formatted `98370 11223`. Pasted `+91…` or `0…` numbers are cleaned.
  - Messages say what's wrong ("needs 10 digits (7 entered)", "starts with 6, 7, 8 or 9", "email not complete").
  - Caps Lock warning, 5 tries then a 15-minute lock, loading state.
- 2026-10-31: **Offline edition activation:** activation key screen (auto-format, typo check, revoked-key message), activation progress, then sign-in with the **registered email**. Pahuna Admin shows, copies and re-issues keys.
- 2026-10-31: **Admin → Staff & access** (client owner):
  - Add an employee (name, validated mobile, role) with a WhatsApp invite.
  - Remove access (signs them out everywhere, reassigns their rooms), restore access, reset password.
  - Role matrix and former-staff list.
- 2026-10-31: **Role-based menus.** Each role sees only its modules. The housekeeping supervisor sees Housekeeping only; housekeepers get only the phone app.
- 2026-10-31: **Housekeeping push notifications:**
  - Assigning a room pushes to the housekeeper's phone.
  - "After checkout" assignments are scheduled and fire the moment the desk checks the guest out.
  - The housekeeping board has a live staff-phone preview; housekeepers start and finish rooms from the phone.
- 2026-10-31: **Switch user with PIN** moved inside the app (shared counters), with wrong-PIN countdown.
- 2026-10-31: Pahuna Admin client editor gets **Sign-in & access**: web address (unique, reserved names blocked), owner login email and mobile (validated), cloud vs offline, activation key.
### Changed
- 2026-10-31: Sign-in page redesigned. The generic tagline, feature chips and floating stats card are gone. The page now shows the property itself, set in Fraunces, with "अतिथि देवो भव" and a night scene of a hill lodge with its lights on. Cynatech's page shows a network of properties instead. The background is kept.
- 2026-10-31: Cynatech sign-in moved to `admin.cynatech.in`. The Staff PIN tab is removed from the login page.

### Added (S0: design v2.3, sign-in & new look)
- 2026-10-31: **Sign-in pages** (opening `index.html` now starts here):
  - **Client sign-in:** two tabs.
    - *Owner / Manager:* mobile or email plus password, or a one-time code on WhatsApp. If the account has several properties, a property picker shows each one's plan and trial status.
    - *Staff PIN:* a shared counter (front desk PC, captain tablet). Staff pick their face and type a 4-digit PIN, then land on their own screen: front desk → Front desk, captain → Restaurant, housekeeping → Housekeeping. Wrong PINs count down to a 5-minute lock.
  - **Cynatech sign-in** (`#login/admin`, `admin.pahuna.in` in the product): separate page, `@cynatech.in` emails only, **2-step code is mandatory**, "every sign-in is recorded".
  - **Sign out** and **switch user (PIN)** in the side menu of both apps.
  - Futuristic background (aurora light, grid, stars, Himalayan ridge, glass card) in Hindi and English, phone-friendly.
### Changed
- 2026-10-31: **New colour palette, "Midnight indigo"**, replacing pine green: navy menu with a soft glow, indigo-violet brand, gradient primary buttons, cyan accents. "Arriving today" moved to magenta so it doesn't look like the brand. Green is kept only where it means "ready / available".

### Added (S0: design v2.2, Cynatech admin app & trials)
- 2026-10-30: **Pahuna Admin** (Cynatech's own app) replaces the console page inside the hotel app. It has no hotel modules. Sections:
  - **Overview:** recurring revenue at demo prices, trials ending, expired trials to convert, requests, servers needing attention.
  - **Clients:** filters, edit, activate.
  - **Requests:** change and upgrade requests from clients, with a "done" action.
  - **Plans & pricing:** editable demo prices.
  - **System health:** cloud vs local, last sync, backups, versions.
- 2026-10-30: **Support view:** "Open as client" opens the client's own app with a banner and **Back to Cynatech console**.
- 2026-10-30: **7-day free trial:**
  - The client sees a "days left" banner.
  - After expiry everything is **view-only**: viewing, printing and running orders still work, and all edits are blocked.
  - **Choose a plan** (monthly/yearly, UPI to Cynatech) activates instantly, and all trial data is editable again.
- 2026-10-30: Client "Request a change" and "Ask Cynatech to add it" now land in Pahuna Admin → Requests.

### Added (S0: design v2.1, subscriptions & client identity)
- 2026-10-30: **Cynatech console** (Cynatech staff only):
  - Client list showing plan, status, GSTIN, renewal date and owner contact.
  - Create and edit a client's name, legal name, address, GSTIN (validated), GST regime, invoice prefix and **logo upload**, with a live preview of the client's menu and invoice. Changes apply only on Save.
  - "Open as client" support view, recorded in the client's audit log.
- 2026-10-30: **Subscription plans** (Rooms / Restaurant / Rooms + Restaurant):
  - Modules outside the plan are greyed out with a lock and show an "ask Cynatech to add it" page.
  - Billing shows only the numbers that apply to the plan.
  - Room service and post-to-room are hidden without the Rooms module.
  - The admin home has a "Your plan" card.
- 2026-10-30: **Logo or initials** everywhere: menu, invoices (A4) and thermal bills.

### Fixed
- 2026-10-30: Admin → Setup → Property: the fields were not connected, so the preview and the property name never updated. Identity fields are now **read-only for clients**, with a "Request a change" button. Checkout time stays editable and updates the preview live.

### Added (S0: design v2, after review)
- 2026-10-30: **Prototype v2** (`design/prototypes/v2/`): one app shell (left menu like POS products) covering front desk, bookings, housekeeping, restaurant POS, kitchen display, billing and admin, in Hindi and English.
  - **Bookings:** Yesterday/Today/Tomorrow plus a month calendar with per-day occupancy (replaces week paging); 7/14/30-day views; drag to move or extend with clash checks; quick booking and holds; occupancy row.
  - **Housekeeping:** staff board, priority order, assign/auto-assign, start → done → inspect. **Assignments show on front-desk tiles and the room drawer**, and checkout notifies the assigned person.
  - **Billing:** period presets plus a calendar range picker; KPI tiles with trends; sales-by-day, payment-mode, busiest-hours and top-dish charts (validated palette, tooltips, table view); GST summary; bills list.
  - **Printing fixed everywhere:** documents open centred with Print/PDF/WhatsApp/Email and an A4 or 80 mm choice. Print and Ctrl+P output only the document, verified via the browser print pipeline.
  - **Restaurant:** order types; table states; item codes; modifiers; KOT split by station; customer mobile with visits and points; settle by cash (change), UPI, card, split, due or post to room; "settle & print" prints only the bill; menu availability.
  - **Kitchen display:** station filter, timers (amber 10 min, red 20 min), tap to mark ready, bump, recall.

### Added (S0: design)
- 2026-10-30: Design system v0.1 (`design/design-system.md`): principles, tokens, Hindi + English type, components.
- 2026-10-30: Slice-0 clickable prototype (`design/prototypes/slice-0/pahuna-s0.html`).
  - **Front desk:** live room rack with filters and keyboard shortcuts, and a timed walk-in/arrival check-in with returning-guest lookup.
  - **Aadhaar:** checksum validation with masked-only storage, and simulated offline QR verification.
  - **Check-in summary:** GST per the night slab, UPI advance, DPDP consent.
  - **Admin panel:** home task list, a 7-step setup wizard with live invoice/rack/KOT previews (GST regimes, GSTIN check, bulk room add, rates with the specified-premises warning, role cards), and change history with undo.
  - Design system page; both languages; cloud/local/offline banners.
- 2026-10-30: Design review guide (`design/README.md`).

### Changed
- 2026-10-30: Offline edition now installs on the hotel's own Windows i3+ PC/laptop via a native installer (no mini PC, no Docker). Background cloud sync/backup whenever online, expected every 1–2 days (D-14, D-16 closed).
- 2026-10-30: Planning docs revised to v0.2 after review. Stack approved.
  - UI/UX made the top priority, with a design-first process per slice and an expanded admin panel.
  - New **offline edition** (local mode on a box at the property, push-sync to cloud).
  - Android + iOS via PWA and Capacitor store apps.
  - Aadhaar approach decided: checksum + masked storage, optional offline QR verify.
  - Plan re-sequenced: offline edition is now slice S4, with a remote-homestay pilot from Feb 2027.

### Added
- 2026-10-30: Step 1 planning documents for approval: product requirements (`docs/01-product-requirements.md`), architecture and data model (`docs/02-architecture.md`), screen list (`docs/03-screens.md`), delivery plan (`docs/04-delivery-plan.md`), and `OPEN_DECISIONS.md`.
