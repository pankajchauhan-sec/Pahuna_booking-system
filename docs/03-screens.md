# Screens: Pahuna

**Status:** v0.2 (UX made top priority, admin panel expanded) · Starting point: the clickable demo (`Pahuna hotel and restaurant demo.html`)

## UX process (top priority)

1. **S0 delivers the design system:** tokens, type scale (Latin + Devanagari), the component set, and a `/dev/ui` page showing every component in both languages, light and dark.
2. **Every slice starts with a hi-fi clickable prototype** of its screens, built from the design system. You review it, and 2–3 real staff do a timed task test before any feature code is written. Prototypes live in `design/prototypes/slice-N/`.
3. **Front desk and the admin panel get the most design time.** The admin panel is task-based ("Add a room", "Change tonight's rates", "Add a staff member"), not a wall of forms. Every settings change shows a live preview (the invoice, the KOT slip, the rack tile) and can be undone.
4. Each slice demo includes a **UX checklist:** both languages, 1366×768 desk screen, 360 px phone, sunlight contrast, keyboard path, empty/loading/error states, offline banner.

## Rules added after the v2 review (2026-10-30)

- **Printing:** every bill, invoice, KOT and report has a visible **Print** button. Printing (button *or* Ctrl+P) outputs **only the document**, in its paper size (A4 invoice, 80 mm thermal bill/KOT), never the screen around it. Documents open **centred**, not in a side panel.
- **Dates:** every date filter offers *Yesterday / Today / Tomorrow* (or *Today / 7 / 30 days* for reports) **plus a month calendar** to jump to any date or range. Never page week by week.
- **Housekeeping is visible on the front desk:** room tiles and the room drawer show who is assigned and whether they are cleaning now, up next, or will clean after checkout. Checkout notifies the assigned person automatically.
- **Charts** follow the dataviz rules: one axis, fixed colours (rooms = blue, restaurant = orange), a legend, a hover tooltip on every mark, and a table view.

## UX rules (every screen)

1. **One primary action per screen**, a big button at the bottom right on desktop and full-width at the bottom on phones.
2. **Plain words, not hotel jargon.** Use "Leaving today", not "Due out", and "Needs cleaning", not "VD". The demo got this right; keep it.
3. **Status = colour + icon + text.** Never colour alone, so it works in sunlight and for colour-blind users.
4. **Hindi/English toggle** in the header on every app, remembered per user/device.
5. **No GST decisions for staff.** The system picks the rate and SAC, and staff never see a tax dropdown.
6. **Keyboard-first on the desk PC** (`/` search, `N` new booking, `W` walk-in, numbers for rooms). Touch-first on phones.
7. **Every destructive or money-reducing action** opens the same "Reason + manager PIN" sheet, so staff learn it once.
8. **Learnable in 10 minutes:** each app has ≤ 5 top-level destinations.

## Desk (desktop web, `/desk`)

| # | Screen | Purpose | Notes / from demo |
|---|---|---|---|
| D1 | **Sign in / PIN switch** | Password once per device per day, then 4–6 digit PIN to switch staff | Shows who is on shift |
| D2 | **Room rack (home)** | Grid by floor, 6 states, counts strip (arriving, leaving, in-house, dirty, OOO, free tonight), search | Demo's rack is the base. Add a filter chip row and the "free tonight by type" strip. |
| D3 | **Room drawer** | Context actions for the tapped room: check in, check out, post charge, move, extend, mark OOO, view folio | Demo pattern kept |
| D4 | **Check-in (walk-in & arrival)** | One screen: phone lookup → **scan ID** → guests → rate/plan → advance → consent → done | Target ≤ 60 s. Replaces the demo's "ID number" free-text with a scan + masked display. |
| D5 | **ID capture sheet** | Aadhaar QR result (✓ verified), passport/visa entry with MRZ check, DL/Voter photo capture | Opened from D4 |
| D6 | **Bookings (tape chart)** | 14/30-day grid, drag to move/extend, unassigned row per room type, holds shown hatched with expiry | Demo has the grid; add drag, holds, groups |
| D7 | **New booking / hold** | Dates → type → availability → rate → guest → source/OTA ref → advance | Availability shown live |
| D8 | **Group booking** | N rooms, one contact, master folio, rooming list | Simple in MVP |
| D9 | **Arrivals / Departures / In-house lists** | Today's work queues with one-tap actions | |
| D10 | **Folio** | Lines by date, add charge, payment, discount, transfer, split, route to company | Approvals inline |
| D11 | **Checkout** | Balance, payment(s) incl. UPI QR, choose invoice recipient (guest or company GSTIN), print/WhatsApp/email invoice | ≤ 90 s |
| D12 | **Invoice / document viewer** | Tax invoice, bill of supply, credit note, receipt voucher; print, PDF, reissue as credit note | |
| D13 | **Guest search & profile** | Past stays, preferences, masked IDs, consent record | ID image view logs access |
| D14 | **Companies (city ledger)** | Company list, GSTIN, credit limit, outstanding, record receipt (incl. TDS) | |
| D15 | **Shift** | Open with float, cash in/out, close with denomination count, variance | |
| D16 | **Registers & compliance** | Guest/police register export, Form C pack per foreign guest (copy fields, mark submitted) | |
| D17 | **Reports** | Day summary, GST sales register, invoice list, payments by mode, leak reports, occupancy | |
| D18 | **Night audit** | Status of last run, pre-checks (unsettled tables, open shifts), manual run, day lock | Auto by default |

## Captain (PWA, Android, `/captain`)

| # | Screen | Notes |
|---|---|---|
| C1 | **Tables** | Floor/area tabs. Colour by state (free, seated, food sent, bill printed). Room-service and takeaway tabs. |
| C2 | **Order** | Category chips, search, item tiles (veg/non-veg mark, **greyed when out of stock, live**), modifiers sheet, note, covers. "Send to kitchen" splits by station automatically. |
| C3 | **Table actions** | Move, merge, split bill, transfer items, reprint KOT, void item (reason + PIN) |
| C4 | **Bill & settle** | Print bill, settle by cash/UPI/card/split, **post to room** (shows in-house guest name for confirmation) |

## Kitchen display (PWA, tablet/TV, `/kds`)

| # | Screen | Notes |
|---|---|---|
| K1 | **Station board** | Ticket cards in fired order. Timer turns amber at 10 min and red at 20 (configurable per station). Modifiers highlighted. Tap item → ready, tap card → all ready. Large font. Works on a 32" TV in landscape. |
| K2 | **Item availability** | Mark dish out of stock / back. Captains see it instantly. |
| K3 | **Recall** | Last 20 served tickets |

## Housekeeping (PWA, `/hk`)

| # | Screen | Notes |
|---|---|---|
| H1 | **My rooms** | Priority order: arrivals first, then departures, then stayovers. Big icons, Hindi default. |
| H2 | **Room** | "Clean ✓" big button, "Needs repair" with photo, lost & found note |
| H3 | **Supervisor view** | All rooms, assign, inspect |

## Owner (mobile web, `/owner`)

| # | Screen | Notes |
|---|---|---|
| O1 | **Today** | Occupancy %, rooms sold, ADR, RevPAR, room revenue, F&B sales, cash in hand (by shift), pending balances, arrivals left |
| O2 | **Alerts** | Voids, discounts, refunds, cash variance, KOTs not billed, ghost occupancy, failed prints, backups |
| O3 | **Audit log** | Filter by person/action, tap to see before/after |
| O4 | **Trends** | 30-day occupancy/revenue, by source (walk-in vs OTA vs direct) |
| O5 | **Day-end archive** | Each night's summary (same as WhatsApp) |

## Reports (`/reports`, owners and managers; S8)

| # | Screen | Notes |
|---|---|---|
| R1 | **Report list + report** | Sections Money, GST, Rooms, Restaurant, Staff on the left (a dropdown on phones); locked reports show a lock. Calendar date picker with presets; filters only where needed (person / action, outlet). Tables with a totals row; charts only for occupancy by day and sales by hour. Print = A4, only the report; CSV per table for Excel. |

## Admin panel (hotel back office, desktop-first, works on tablet)

Home is a **task list**, not a menu: "Finish setup (3 steps left)", "Rates for next weekend", "2 staff without PIN", "Printer offline". Then:

| # | Screen | Notes |
|---|---|---|
| AP1 | **Setup wizard** | Property → GST → rooms (bulk add "101–110 Deluxe") → rates → staff → printers → menu. Resumable, with sensible defaults. Target: 20-room hotel in ≤ 30 min. |
| AP2 | **Rooms & rates calendar** | Spreadsheet-like grid by date × room type; drag to fill a weekend rate; floor-price guard |
| AP3 | **Staff & roles** | Add a person by phone number, pick a role card ("Front desk", "Captain"…) instead of ticking permissions; set PIN |
| AP4 | **Menu builder** | Bulk paste from Excel, Hindi names, station, price, modifiers; live KOT slip preview |
| AP5 | **Billing & GST** | Regime, GSTIN, series, specified-premises per FY; **live invoice preview**; rule table read-only with effective dates |
| AP6 | **Devices** | Pair captain/KDS/HK devices by QR; Hub or local box status, printers test-print |
| AP7 | **Controls** | Approval thresholds, reason lists, who can approve |
| AP8 | **Data & privacy** | Retention, consent text, export/delete a guest's data, ID access log |
| AP9 | **Change history** | Every settings change: who, when, before/after, undo |

### Settings detail (inside the admin panel)

S1 Property & GST (GSTIN, regime, specified-premises per FY, invoice series) · S2 Rooms & types · S3 Rate plans & prices · S4 Charge codes & tax (read-only rule table with effective dates; edits are platform-admin only, with audit) · S5 Users, roles, PINs · S6 Devices & Hub pairing · S7 Printers & station routing · S8 Menu, modifiers, stations · S9 Approval policies & thresholds · S10 Retention & consent text · S11 Tally ledger mapping · S12 Notifications (owner numbers, summary time)

## Platform admin (Cynatech, `/admin`)

A0 Local box fleet (last sync, version, disk, backup, licence expiry) · A1 Tenants & properties · A2 Onboarding wizard (property → rooms → rates → menu → users → Hub) · A3 Audited "view as" · A4 Job & backup health · A5 Tax rule publishing (new effective-dated rows pushed to all tenants)

## Guest-facing (phase 2)

G1 Pre-arrival check-in link · G2 Booking widget · G3 Invoice download link (MVP: a signed link sent on WhatsApp/email)
