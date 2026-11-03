# Delivery plan: Pahuna

**Status:** v0.2: stack approved; UX-first process, offline edition and store apps added · **Date:** 2026-10-30 · **Hard deadline:** pilots stable before the **May 2027** peak.

Assumes ~12–15 h/week of your time (reviewing, demoing, client conversations). I do most of the building. Each slice:
1. **starts with a clickable prototype** of its screens (`design/prototypes/slice-N/`) for your review, plus a quick timed test with real staff;
2. **ends with working software, all tests green, a CHANGELOG entry, and a demo script** (`docs/demos/slice-N.md`) you can run in front of a client.

Gaps found in between are added as we go (logged in OPEN_DECISIONS / CHANGELOG). Once the MVP is stable with pilots, we move to full development of the remaining features.

## Timeline

```mermaid
gantt
  dateFormat YYYY-MM-DD
  axisFormat %d %b
  section MVP
  S0 Design system + foundations       :s0, 2026-11-02, 21d
  S1 Rack, walk-in, invoice            :s1, after s0, 21d
  S2 Bookings, tape, HK, realtime      :s2, after s1, 21d
  S3 ID, consent, registers            :s3, after s2, 14d
  S4 Offline edition + store apps      :s4, after s3, 21d
  S5 Restaurant, KOT, KDS, Hub         :s5, after s4, 28d
  S6 Controls + advanced folio         :s6, after s5, 14d
  S7 Night audit, owner, Tally, WhatsApp :s7, after s6, 14d
  section Pilot
  Remote homestay pilot (local mode)   :p0, 2027-02-15, 60d
  Hotel pilots (cloud mode)            :p1, 2027-04-05, 40d
  section Phase 2
  Restaurant LAN fallback, pre-arrival, iCal :p2, 2027-04-05, 39d
  section Peak
  Release freeze                       :crit, 2027-05-15, 46d
```

**Honest note on the timeline:** it is tight. If anything slips, the booking widget and pre-arrival check-in move to July (after the freeze), not the core MVP. Christmas–New Year is a hill-station peak, so pilots won't start then anyway.

## Slices

### S0: Design system + foundations (3 weeks)
- **Design (week 1, your review gate):**
  - Design tokens and the component set, in Hindi and English.
  - **Hi-fi prototypes of the front desk home (room rack + check-in) and the admin panel home + setup wizard**, so we agree the look and feel before anything else.
- **Engineering:**
  - Monorepo, CI, Docker Compose with `cloud` and `local` profiles, Caddy, Postgres with RLS, migrations.
  - Auth (password + PIN switch), tenancy, audit log with hash chain, i18n.
  - Outbox + Socket.IO skeleton.
  - **Tax engine in `packages/domain` with the full case table, plus the Aadhaar Verhoeff validator.**
  - Seed framework, demo mode, runbook v1.

**Demo:**
- Click through the prototypes.
- Run the tax case table.
- Show two hotels that can't see each other's data.
- Start the same stack in local mode with the network cable pulled.
- Restore last night's backup.

### S1: Room rack + walk-in check-in + checkout + GST invoice (3 weeks)
- Live rack and admin setup wizard (rooms, rates, GST).
- Walk-in check-in, with Aadhaar typed → checksum → masked.
- Folio: room charge, extras, advance, payment.
- Checkout → tax invoice from the FY series, PDF + print.
- B2B invoice with GSTIN validation.

**Demo:**
- Configure a 20-room hotel in the wizard in under 30 minutes.
- Walk-in for 2 nights at ₹3,900 → laundry → checkout with a Delhi company GSTIN → the invoice shows CGST+SGST, and why.

### S2: Bookings, tape chart, housekeeping, real-time (3 weeks)
Reservations, holds with expiry, unassigned-by-type inventory, drag move/extend, simple groups, arrivals/departures, no-shows, housekeeping PWA, < 1 s status updates on every device.

**Demo:**
- Two staff race for the last Deluxe room; exactly one wins.
- Housekeeping marks a room clean on a phone, and the desk rack turns green.

### S3: ID, consent, encryption, registers (2 weeks)
- Aadhaar Secure QR scan with offline signature check.
- Passport MRZ validation and Form C pack.
- DL/Voter ID photo capture, with envelope encryption.
- ID access log, consent capture, retention purge.
- Police/guest register export templates.

**Demo:** check-in timed with a stopwatch: under 60 s with the QR scanner.

### S4: Offline edition + store apps (3 weeks)
- **Windows installer** for the hotel's own i3+ PC/laptop (Node + PostgreSQL as services), `PAHUNA_MODE=local`, with night-audit catch-up after the PC was off.
- Sync agent (outbox → cloud, resumable), cloud read-only replica, owner phone "as of" view.
- Signed licence with grace period.
- USB update pack.
- Local nightly backup to a second disk.
- **Capacitor Android + iOS apps** (desk-lite, housekeeping), LAN discovery of the box.
- `/admin` fleet screen.

**Demo:**
- Unplug the router.
- Run a full day: bookings, check-ins, invoices.
- Plug the router back in, and the owner's phone shows the day within a minute.
- Survive a power cut mid-invoice (the UPS + DB transaction protect it).

**Tests:** E2E suite in both modes; sync idempotency (replay the same batch 3 times → no duplicates); 30-day offline soak (simulated clock).

→ **Remote homestay pilot starts (≈ mid-Feb 2027).**

### S5: Restaurant, KOT, KDS, print Hub (4 weeks)
- Menu builder (bilingual), modifiers, stations.
- Captain app, KOT routing, KDS with timers, out-of-stock broadcast.
- Table move/merge/split, bills from the outlet series, post to room, room service, takeaway.
- Hub (cloud mode) and direct printing (local mode), ESC/POS with Devanagari raster.

**Demo:**
- Order "no onion" for table 4, and the tandoor and kitchen tickets print in < 2 s.
- Mark dal makhani out of stock, and it greys out on the captain's phone.
- Post the bill to room 204.

### S6: Controls + advanced folio (2 weeks)
Approval policies + manager PIN sheet, shifts with cash count/variance, discounts, refunds, credit notes, folio transfer/split, city ledger with TDS, leak reports (unbilled KOTs, reprints, ghost occupancy).

### S7: Night audit, owner dashboard, Tally, WhatsApp (2 weeks)
- Auto night audit, KPI snapshots, owner mobile dashboard.
- WhatsApp + email day-end summary (queued in local mode until online).
- Tally Prime XML export with ledger mapping.

**Milestone M1 (≈ early Apr 2027): MVP complete → cloud-mode hotel pilots.**

### Phase 2 (Apr – mid-May 2027, reusing S4's local code)
- Restaurant LAN fallback for cloud-mode hotels: the Hub runs the S4 local stack for the restaurant only.
- Pre-arrival web check-in.
- iCal.
- Remote approvals on the owner's phone.
- Booking widget, if time allows; otherwise July.

**Milestone M2 (15 May 2027):** freeze. Only hotfixes until 30 June.

### Full development (Jul 2027 →)
- All remaining features, prioritised from pilot feedback.
- Booking widget + payment gateway, channel manager via a partner, recipe inventory.
- Multi-property dashboard, Google reviews, e-invoicing (IRN), direct push to Cynatech Tally Cloud.
- Single-device mode for tiny homestays, if demand exists.

## Definition of done (every slice)
- [ ] Prototype reviewed before build; UX checklist passed (both languages, 1366×768, 360 px phone, keyboard path, empty/error/offline states)
- [ ] Works in **cloud and local mode**
- [ ] Unit + integration + relevant E2E tests green in CI
- [ ] Money changes covered by audit events
- [ ] Seed/demo data updated
- [ ] CHANGELOG + demo script + docs updated
- [ ] No secrets in git
