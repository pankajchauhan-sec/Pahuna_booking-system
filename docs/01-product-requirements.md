# Product Requirements: Pahuna (working name)

**Status:** v0.2: stack approved; revised for UX priority, offline edition and mobile apps · **Owner:** Cynatech · **Date:** 2026-10-30

Hotel front desk, bookings, and restaurant POS/KOT for 5 to 80 room hotels, homestays, B&Bs and resorts in Uttarakhand. It is built for patchy internet, 3-person teams, and the May–June rush.

---

## 1. Name

| Option | Meaning | For | Against |
|---|---|---|---|
| **Pahuna** (recommended) | पाहुना: "guest" in Hindi and the pahadi dialects | Already used in the demo. Warm, regional, easy to say in Hindi and English, and the name describes the job. | Also a common Marathi word, so a trademark search is needed |
| Dehri | देहरी: the threshold where a guest is welcomed | Echoes Dehradun, short, and makes a good logo | Abstract to non-Hindi speakers |
| Basera | बसेरा: a place to stay | Instantly understood | Used by many hotels, so it would be hard to own |
| Theher | ठहर: "stay" | Distinctive | Spelling is ambiguous (Thehar, Thahar) |

Recommendation: keep **Pahuna**, with "Pahuna Desk" and "Pahuna POS" as module names. Before the first client sees it, check the trademark (IP India, classes 9 and 42) and the domain. This is decision D-01 in [OPEN_DECISIONS.md](../OPEN_DECISIONS.md).

---

## 2. Personas

| Persona | Device | What they need | What "great" looks like |
|---|---|---|---|
| **Front desk (Ramesh, 24)**: hotel management diploma, 6 months in the job, switches between Hindi and English | Front desk PC (Windows) and a USB QR scanner | Check in the guest in front of them while 4 more wait. Not make billing mistakes that come out of his salary. | Taps a room, scans the ID, takes the advance, done. No GST thinking at all. |
| **Owner (Mr. Negi, 52)**: owns 1 hotel, maybe a second one; lives in Dehradun, hotel is in Mussoorie | Android phone, WhatsApp | Know the real cash, real occupancy, and who gave which discount. Stop rooms being sold "off the book". | One WhatsApp message at 7 am that he trusts, and a phone screen with today's numbers |
| **Manager**: often the owner's son or daughter, or a senior desk person | Phone + desk PC | Approve discounts, voids, refunds; close the day | Approves with a PIN in 3 seconds and sees why |
| **Captain/waiter (Sunil)** | His own Android phone or a shared one | Take the order at the table, fire it to the kitchen, know what's out of stock | Order taken in under 30 seconds, no walking to the kitchen |
| **Kitchen/tandoor/bar** | ₹8k Android tablet, a TV, or just a thermal printer | See what to cook, in order, with modifiers | Big text, one tap to "ready", red when late |
| **Housekeeping (Kamla)**: may not read English | Phone (often a shared one) | See which rooms to clean first, mark them done | Icons + Hindi, one big button |
| **Accountant/CA** | Laptop, Tally Prime | Correct GST registers and vouchers that import into Tally without retyping | Import on the 5th of the month with zero errors |
| **Cynatech support (you)** | Laptop | Onboard a hotel in under 2 hours and fix issues without SSH-ing into prod | Admin console, audited "view as" access, runbook |

**Common reality:** in a 3-person property one person is desk + billing + captain. Roles are therefore **permissions, not separate apps**: one login can hold several roles, and a shared desk PC supports a **fast PIN switch** between staff.

---

## 2a. UX is the top priority

The **front desk** and the **admin panel** (hotel back office: setup, rates, users, reports) are where we win or lose. Competitors work; they are just painful. Rules:

1. **Design before code, every slice.** First a hi-fi clickable prototype built on our real design system, then your review, then a timed task test with 2–3 real staff, and only then the build. Changing a prototype costs an hour; changing shipped code costs a week.
2. **A design system from day one:** colour/type/spacing tokens, Hindi-ready typography (Noto Sans Devanagari / Mukta alongside Inter), and a fixed component set (room tile, drawer, money input, approval sheet, empty states, toasts). Every screen is built from it, so the whole product feels like one thing.
3. **The admin panel is not a settings dump.**
   - A guided setup wizard for a new hotel, with sensible defaults (a 20-room hotel is configured in under 30 minutes).
   - A live preview of the effect of each change, e.g. an invoice preview when GST settings change.
   - Search across all settings.
   - Undo, and "who changed this".
4. **Speed you can feel.** Optimistic UI, no full-page reloads, keyboard shortcuts on the desk PC, and the right thing pre-filled.
5. **Quality bar:** SUS score ≥ 80 with desk staff; every core task ≤ 3 taps/clicks from home; zero "where do I click?" moments in task tests.

---

## 3. A busy May Saturday: the scenarios we design for

1. 11:00–13:00: 18 checkouts. Each must close in under 90 s, including restaurant bills posted to the room and a UPI payment.
2. 13:00–16:00: 18 check-ins plus 6 walk-ins asking "room hai?". Housekeeping must turn rooms fast, and the desk must see "ready" the second a room is marked clean.
3. 20:00–22:30: restaurant full, 40 covers, 3 stations, room-service orders. The internet drops for 15 minutes at 21:10.
4. 23:30: the owner wants to know why the cash is ₹2,300 short.
5. 03:00: night audit runs by itself, because nobody is awake to run it.

---

## 4. MVP scope (the cut)

"MVP" means what a pilot hotel needs to **replace their register and billing book** by March 2027, before peak season.

| # | Feature (your list) | MVP | Phase 2 (before May 2027 peak) | Later |
|---|---|---|---|---|
| 1 | 60-s check-in | Walk-in and arrival check-in in one screen. **Aadhaar Secure QR via USB scanner** (offline signature check), masked number only. DL/Voter ID photo + manual entry. Passport manual entry with **MRZ check-digit validation**. DPDP consent, encrypted ID images, retention auto-delete, view log. Guest register export (CSV/XLSX/PDF). **Form C data pack**. | Phone-camera MRZ scan, **pre-arrival web check-in** link | DigiLocker / Aadhaar-app verification (see challenge C-1) |
| 2 | Live room rack | ✅ All 6 states, real-time on every device | | |
| 3 | Tape chart | ✅ Drag move/extend, hard double-booking prevention, expiring holds, simple group booking (one group, N rooms, one master folio) | Group rooming lists, allotments | |
| 4 | GST module | ✅ Configurable effective-dated rates/slabs/SAC, CGST/SGST/IGST per line, FY invoice series, credit notes, B2B, **bill of supply for unregistered/composition properties**, receipt vouchers for advances | | e-Invoice (IRN) for >₹5 cr turnover |
| 5 | Folio | ✅ Advances, split bill, transfer between rooms, post restaurant to room, discounts with reason/approval, refunds, **company credit (city ledger) with TDS settlement** | | |
| 6 | Restaurant | ✅ Captain PWA, KOT by station, KDS with timers, modifiers, table merge/transfer, split bill, out-of-stock broadcast, room service, takeaway | **LAN offline mode** for restaurant | Recipe inventory, QR table ordering |
| 6b | **Restaurant: Petpooja parity** (added 2026-10-30) | ✅ Order types (dine-in, takeaway, delivery, room service); table states with running amount and timer; item short codes; out-of-stock switch; KOT split by station; customer mobile → visit history + simple loyalty points; e-bill on WhatsApp; settle by cash (change calc), UPI QR, card, split, credit (due), post to room; item-wise, hour-wise, captain-wise and discount reports; day summary | Customer credit ledger with reminders | **Zomato/Swiggy order integration** (needs partner APIs, D-18), recipe inventory, QR table ordering |
| 7 | Anti-theft | ✅ Reason + manager PIN, tamper-evident audit log, shift open/close with cash count and variance, **plus the leak reports owners actually need** (see §6) | Remote approval on owner's phone | |
| 8 | Night audit | ✅ Auto room-charge posting, no-shows, hold expiry, day lock, summary by email + in-app + **WhatsApp** (D-05) | | |
| 9 | Tally export | ✅ Sales, receipts, credit notes, GST ledgers, as Tally Prime XML with per-hotel ledger mapping | Direct push to Cynatech Tally Cloud | |
| 10 | Booking widget | ❌ moved out (C-4) | ✅ Widget + hotel's own payment gateway + UPI intent | |
| 11 | Owner dashboard | ✅ Mobile-first: occupancy, ADR, RevPAR, F&B, cash in hand, alerts, audit log | | |
| 12 | Hindi + English | ✅ From day one: UI, KOT print, housekeeping. Menu item names in both. | | Garhwali/Kumaoni labels for housekeeping, if pilots ask |
| – | Channel manager | ❌ | iCal import/export (Airbnb, Booking.com, homestay sites) | Partner with an existing Indian channel manager's PMS API (C-6) |
| – | Multi-property | Data model ready, one property per login in UI | | Chain dashboard |
| – | **Offline edition** (remote properties) | ✅ **Local mode:** the full system runs on a box at the property with zero internet, and syncs to the cloud whenever a connection appears (C-2) | | Single-device mode for 3–5 room homestays (D-17) |
| – | **Mobile apps** | ✅ PWA on Android + iOS. Capacitor store apps (Play Store + App Store) ship with the offline edition (C-10). | | |

---

## 5. Deliberately left out of MVP (and why)

- **Booking widget with online payment** goes to phase 2. It needs a per-hotel payment-gateway onboarding (KYC takes days), and it makes no money until the hotel's website drives traffic. It isn't on the critical path for a pilot to replace their register.
- **Pre-arrival web check-in** goes to phase 2. Asking guests to upload ID images to a link makes us handle the most sensitive data through the least controlled channel, and in practice it saves under 30 seconds at the desk once QR scanning works. It is worth doing after the desk flow is proven.
- **Two-way (multi-master) sync** between a local box and the cloud. Each property has exactly one source of truth (see C-2). This rules out the hardest class of offline bugs.
- **Channel manager APIs**: OTA API certification is a months-long project per OTA. We will partner instead of building it (C-6).
- **Inventory, recipes, purchase**: a different product with a different buyer conversation.
- **e-Invoicing (IRN)**: only for >₹5 cr turnover. Few target properties are that size. Flag it at onboarding.
- **Online Aadhaar authentication / eKYC**: never. Neither the law nor this product needs it.
- **Auto-submitting to government portals (FRRO Form C, police, tourism)**: never. We prepare the data; a human submits it.
- **Payroll, attendance, HR**: not our problem.
- **Native apps**: PWAs only. No Play Store release cycle to maintain.

---

## 6. Where I'm challenging the brief

**C-1. Aadhaar: decided 2026-10-30.**
Competitors put the full Aadhaar number in a free-text field with no validation. That is a liability: the Aadhaar Act s.29 and UIDAI rules restrict storing full numbers, and a leak is the hotel's problem *and* ours. Our approach costs staff no extra time:
- **Default:** staff type the 12 digits (or scan the QR). We check the **Verhoeff checksum** offline, which catches typos instantly. Then we store **only the masked number `XXXX XXXX 1234`**. The full number is never saved, logged or sent anywhere.
- **Optional fast path:** if the card or e-Aadhaar has the Secure QR, a **₹1,500–2,500 USB 2D scanner** reads it in under 1 s. It fills in name, gender, year of birth and address, and shows a **"QR signature verified"** badge (checked offline against UIDAI's public key, so it works in local mode too). It never blocks check-in.
- No online authentication. No Aadhaar photo stored by default. A photo of the ID card is kept only where the local police register requires it, encrypted and auto-deleted.
- **Watch item:** UIDAI has signalled OVSE registration for entities doing offline verification. The verifier is pluggable, so if that becomes mandatory we switch on the Aadhaar-app flow. This doesn't block building.

**C-2. Offline: two deployment modes, one codebase.** (Revised 2026-10-30: remote homestays must work with no internet at all.)
- **Cloud mode** (default; most hotels). The server is in the cloud. The **Hub** on the desk PC does printing and, in phase 2, keeps the restaurant running through short outages. We recommend a ₹2–3k dual-SIM 4G failover router.
- **Local mode (offline edition)** for remote properties. The *complete* Pahuna server (same code, same PostgreSQL) is installed on the hotel's own **Windows PC or laptop (Intel i3 or better, 8 GB RAM, SSD)**, so there's no extra hardware to buy. Every device on the hotel Wi-Fi talks to it. It works **indefinitely with zero internet**: check-in, tape chart, folio, GST invoices, restaurant, KOT, printing, reports, Tally export, and Aadhaar QR verification (which is offline by design).
- **Background sync whenever online** (expected at least every 1–2 days; even a phone hotspot for 10 minutes is enough): the local server **pushes** its data to the cloud. That gives the owner's phone dashboard ("as of 14:05"), an offsite backup, and queued WhatsApp summaries. It **pulls** software and tax-rule updates.
- **One property = one source of truth.** A property is either cloud-primary or local-primary, never both. So there are no merge conflicts and no double bookings across devices, and the hard part of "offline sync" disappears. In MVP the owner's phone is read-only for local-mode properties. Later, owner edits become commands applied at the next sync.
- **Gotchas already designed for:**
  - Phones need HTTPS for the camera and app install, and a LAN with no internet can't get a trusted certificate. So in local mode phones use the **Android/iOS store apps** (C-10), which talk to the box directly. The desk PC uses `localhost`, which browsers treat as secure.
  - **Licence:** a signed file valid for 60 days, with a grace period, so a box offline for weeks never locks the hotel out.
  - **Updates:** automatic when online, with a USB update pack as a fallback.
  - **Backups:** nightly to a second disk/USB drive, plus the cloud copy whenever online.

**C-3. GST: the rules are subtler than "5% / 18% and CGST+SGST vs IGST".**
- **CGST+SGST vs IGST:** for accommodation, the place of supply is **the location of the property** (IGST Act s.12(3)). Restaurant/catering is where it's performed (s.12(4)). So a Delhi company's GSTIN on an invoice from a Mussoorie hotel **still gets CGST+SGST**, not IGST. (The company can't claim that ITC, which is a known complaint and not our bug.) Exceptions to support: **SEZ recipients** (zero-rated) and services that fall under the general rule s.12(2), e.g. arguably laundry/transport billed to a registered recipient. Our engine therefore decides place of supply **per charge code**, not per invoice.
- **Slab is per unit per night on the actual transaction value** (after discount, including the meal-plan component if CP/MAP is sold as a package). One stay can have nights at 5% and nights at 18%.
- **Restaurant rate depends on "specified premises"**: from FY 2025-26 this is driven by whether any room's value exceeded ₹7,500 in the *previous* FY (or a voluntary declaration). We'll store it per property per FY, and **warn the owner** when this year's tariffs will flip next year's restaurant rate.
- **Liquor is outside GST** (state VAT). A bar station needs a non-GST tax category on the same bill. This is a common mistake in competitor products.
- **Advances:** GST is due on advance receipt for services, so we issue **receipt vouchers** and adjust them on the final invoice.
- **Many homestays are unregistered or under composition**, so they issue a **bill of supply** with no GST. The tax regime is a property setting.
- Invoice numbers: max 16 characters, unique per FY, multiple series allowed (one per outlet, and later per Hub).
All of this will be in the README with a **"rates and rules must be confirmed with your CA"** banner. I'd like 1 hour of a CA's time to review the test cases (D-04).

**C-4. Booking widget + UPI payment link: careful about touching money.**
If guest payments flow through a Cynatech account and we pay hotels out, we act as a payment aggregator, which needs an RBI licence. *Proposal (phase 2):* each hotel connects **its own** Razorpay/Cashfree/PhonePe PG keys, or we show a plain UPI-intent QR for the hotel's own VPA with manual "payment received" confirmation. Cynatech never holds guest money.

**C-5. WhatsApp: start the paperwork now.**
The owner summary is a strong selling point, but it needs WhatsApp Business Platform (Cloud API): Meta business verification for Cynatech, an approved *utility* template, and a per-message cost (low, a few paise to ~₹0.15). *Proposal:* one Cynatech sender number for owner summaries in MVP, sent as "Pahuna for <Hotel>". The wa.me click-to-chat links (free, no approval) are used for anything guest-facing until phase 2. **Start Meta verification this month** (D-05).

**C-6. Channel manager: partner, don't build.**
Direct certification with Booking.com, Agoda, MakeMyTrip/Goibibo and Expedia is slow, and each demands ongoing maintenance. *Proposal:* iCal in phase 2 (covers Airbnb and many homestays), then integrate with one Indian channel manager's PMS-connectivity API. They already hold the OTA connections. Until then, OTA bookings are entered manually. That's acceptable for the MVP segment, but say so in sales calls.

**C-7. DPDP: Cynatech is a processor, and the hotel is the fiduciary.**
The DPDP Rules were notified in Nov 2025 and most obligations apply from ~May 2027, which is exactly peak season, so "compliant out of the box" is a real selling point. It also means we need: a **Data Processing Agreement** in the client contract; per-purpose consent text in Hindi and English; breach-notification runbook (72 h); and a retention policy that resolves the **conflict between DPDP erasure and legal register-keeping** (police/Sarai register, Form C). Proposal: separate retention for **ID images** (default 30 days after checkout, configurable) and **register data** (default per local rule, configurable). This is D-06.

**C-8. Anti-theft: the real leaks aren't only discounts.** The MVP includes these leak reports:
- **KOTs never billed**: the kitchen cooked it, but no bill exists. This is the #1 restaurant leak.
- **Bills printed then changed, reprints, and tables closed with ₹0.**
- **Ghost occupancy**: housekeeping cleaned a room that the system says was vacant, which is the classic "room sold for cash off the book". This needs housekeeping and the desk on one system, which we have.
- **Room moves / rate changes after check-in, and early checkouts with no refund record.**
- Shift cash variance by person.

**C-9. Police/tourism registration formats differ by district and change.** Build export *templates* (column mappings) as data, not code, so a new format is a config change.

**C-10. Android and iOS: one codebase, three wrappers.**
- **Browser** on the desk PC.
- **Installable PWA** on Android and iOS for cloud mode. It needs no store, and updates instantly.
- **Store apps** built with **Capacitor** from the same React code (Google Play + Apple App Store). We need these for local mode (LAN access without certificates), Bluetooth printers and a better camera scan.

Costs: Apple Developer ~₹8.5k/year and Google Play ~₹2k one-time. Apple's review needs a demo login, and our demo mode covers that. Store apps ship with the offline-edition slice. We don't build separate native apps.

---

## 7. Success metrics

**Speed (measured in-app, p50 / p95)**
| Metric | Target |
|---|---|
| Walk-in check-in with Aadhaar QR (tap room → room key) | **≤ 60 s / 90 s** |
| Returning guest check-in (phone lookup) | ≤ 30 s |
| Checkout incl. invoice + payment | ≤ 90 s |
| KOT "send" → KDS visible / printer starts | **≤ 2 s** p95 on 4G |
| Room status change → visible on all devices | ≤ 1 s p95 |
| Rack screen load on desk PC | ≤ 1.5 s |

**Learnability**
- A new desk hire completes a walk-in check-in unaided after a **10-minute** walkthrough (tested with 3 real staff per pilot).
- A captain takes an order with modifiers unaided after 5 minutes.
- **SUS (System Usability Scale) ≥ 80** for desk staff and owners at each pilot.
- A new 20-room hotel is configured through the admin setup wizard in **≤ 30 minutes**.
- Local mode: 30 days with no internet in a soak test, then a clean sync with zero data loss.

**Correctness (release gates: any failure blocks a release)**
- 0 double bookings: concurrency test suite passes, and production has a DB constraint.
- 100% pass on GST test cases reviewed by a CA.
- Folio balances to the paisa: invariant tests (charges − payments − credits = balance) on every commit.
- Tally import of 30 days of seed data has 0 errors.

**Reliability**
- Uptime ≥ 99.5% monthly (outside planned windows); RPO ≤ 15 min, RTO ≤ 2 h; restore tested monthly by an automated job.
- No lost or duplicated KOT across a forced network drop (E2E test).

**Business**
- 3 pilot properties live by **31 Mar 2027**, at least one with a restaurant.
- 15 paying properties by **31 Jul 2027** (end of peak).
- Owner opens the dashboard or summary ≥ 5 days/week.
- New-hotel onboarding ≤ 2 h of Cynatech time.
- Support load ≤ 1 h/week per 10 hotels after the first month, which is critical given your full-time job.

---

## 8. Non-functional requirements (summary)

- **Languages:** Hindi + English UI, switchable per user/device. Bilingual menu names. KOT language per station.
- **Devices:** Windows desk PC (Chrome/Edge). Android 9+ Chrome for PWAs. Cheap tablets: 2 GB RAM, 720p.
- **Accessibility:** big touch targets (≥ 44 px), works in direct sunlight (high contrast), no colour-only status (icon + text).
- **Security & privacy:** see [02-architecture.md §10–11](02-architecture.md).
- **Data residency:** host in an India region.
- **Time:** all in Asia/Kolkata. A "business date" separate from calendar date (rolls at night audit).

## 9. Assumptions (correct me)

- Typical client: 15–40 rooms, 1 restaurant with 2–3 stations, 1 desk PC, 2–6 Android phones, Wi-Fi on premises.
- Hotels are GST-registered in Uttarakhand (code 05). A few homestays are unregistered.
- Most properties run in cloud mode. A minority (remote homestays) run in local mode and come online only occasionally.
- You'll have ~12–15 h/week; I write most code and docs, and you review, demo and talk to clients.
- One VPS serves the first ~50 hotels.
