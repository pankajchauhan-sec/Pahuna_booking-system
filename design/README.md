# Design

| File | What it is |
|---|---|
| [design-system.md](design-system.md) | Principles, tokens, type, components, layout and keyboard rules |
| [prototypes/v2/index.html](prototypes/v2/index.html) | **Current prototype (v2).** All modules in one app shell: front desk, bookings, housekeeping, restaurant POS, kitchen display, billing, admin |
| [prototypes/slice-0/pahuna-s0.html](prototypes/slice-0/pahuna-s0.html) | First prototype (kept for reference; superseded by v2) |

Prototypes are throwaway HTML for agreeing on look and flow. The product is built in React from the same design system, not copied from these files.

## How to open v2

Double-click `prototypes/v2/index.html` (Chrome or Edge). It loads its CSS/JS from the folders next to it, so keep the folder together. Review shortcuts:

| Link | Opens |
|---|---|
| `index.html` | **Client sign-in** for pineridge.cynatech.in. Password for every demo account is `Pahuna@2026`; the yellow "Prototype only" box fills in the owner, housekeeping supervisor, housekeeper or captain |
| `index.html?client=P2#login` | **Offline edition, first run**: activation key screen ("Fill it in" uses Ganga View's key), then sign-in with the registered email |
| `index.html?client=P4#login` | Offline edition, already activated |
| `index.html#login/admin` | **Cynatech sign-in** (admin.cynatech.in): any `name@cynatech.in` email, any password, any 6-digit code |
| [`brand/index.html`](brand/index.html) | **Logo and brand sheet** |
| `index.html#desk` | Skip sign-in and open the hotel app directly |
| `index.html?lang=hi` | Everything in Hindi |
| `index.html?checkin=202#desk` | Walk-in check-in for room 202 |
| `index.html?table=T3#pos` | Table 3's running order in the POS |
| `index.html?bill=room#billing` | Latest room invoice in the print preview |

| `index.html?as=cynatech` | **Pahuna Admin**: Cynatech's own app (overview, clients, requests, plans & pricing, health) |
| `index.html?client=P4#desk` | Client whose 7-day trial ended: view-only until they choose a plan |
| `index.html?client=P2#desk` | Rooms-only homestay (restaurant and kitchen greyed out) |
| `index.html?client=P3#pos` | Restaurant-only café (rooms modules greyed out) |

**Prototype controls** (bottom-right) also link to both sign-in pages. They switch **View as: hotel owner / Cynatech admin**, cloud/local mode, internet down, and dark theme.

### Subscriptions & client identity (v2.1)
1. View as **Cynatech admin** → **Cynatech console**. Edit Hotel Pine Ridge, change the name, **upload a logo** and watch the preview. Nothing changes until **Save**; then the menu, invoices and bills all show the new name and logo.
2. Change the plan to *Rooms* or *Restaurant* and see which menu items lock in the preview.
3. **Open as client** on Doon Dhaba (restaurant only) or Ganga View (rooms only). The other modules are greyed out with an upgrade page.
4. Switch back to **Hotel owner** → Admin panel → Setup → Property: the details are locked, with **Request a change**. Checkout time is still editable.

## v2 review script (≈ 20 min)

**Front desk**
1. The tiles now show **who from housekeeping is on each room**: "Kamla · cleaning now 18m", "Sita · after checkout". The right column lists "Housekeeping now".
2. Click a room that is *Leaving today* → the drawer shows the guest, folio, balance and **housekeeping** ("Sita Rawat will clean after checkout"). Click **Change** to reassign.
3. **Check out** → collect by UPI → the tax invoice opens **in the middle of the screen with Print, PDF, WhatsApp and Email**. The room turns *Needs cleaning* and Sita is told.
4. Press `W` for a walk-in check-in (timed, Aadhaar checksum, masked storage).

**Bookings**
1. **Yesterday / Today / Tomorrow** buttons, then click the date button: a **month calendar** opens. Each day has a small bar for how full the hotel is. Jump months with the arrows and pick any date. No more clicking week by week.
2. 7 / 14 / 30 days view; filter by room type.
3. Drag a booking to another room or date. Drag its right edge to extend. Drop it on a clash and it refuses and says why.
4. Click an empty day to book or hold. The bottom row shows occupancy % and free rooms per day.

**Housekeeping**
1. Staff cards show who is free and who is cleaning what. Rooms with a guest arriving today are always on top.
2. Assign a room, then go to Front desk: the assignment is already on the tile and in the room drawer.
3. **Auto-assign** spreads unassigned rooms by workload. Start → Done → Inspected → the room turns *Ready* on the desk.

**Restaurant (Petpooja-style)**
1. Dine-in / Takeaway / Delivery / Room service. Table cards show running amount, guests, time and captain. Amber means the bill has been printed.
2. Open a table: categories, item grid (veg/non-veg marks, short codes like `T1`, out-of-stock greyed), cart grouped by KOT. Tap **Note** for modifiers ("No onion").
3. **KOT** sends new items split by station (kitchen / tandoor / bar). They appear instantly on **Kitchen** with timers (amber 10 min, red 20 min).
4. Type a customer mobile, e.g. `98370 12345`, to see visits and loyalty points.
5. **Settle**: cash (change calculated), UPI QR, card, post to room, credit (due), or split. **Settle & print prints only the 80 mm bill.**
6. **Menu availability** switches dishes off for every captain.

**Billing**
1. Period: Today / Yesterday / 7 / 30 days, or **pick any range on the calendar**. Filter by hotel + restaurant / rooms / restaurant.
2. KPI tiles with change vs the previous period and trend lines; **Sales by day** (stacked, hover for numbers, *Table* button for the numbers); **How guests paid**; **busiest hours**; **top dishes**; **GST summary** for the CA.
3. Click any bill: it opens **centred** with an A4 / 80 mm switch and Print. **Ctrl+P prints only the bill**, not the page. The printer icon on each row prints directly.

**Questions for you**
- Does the new shell (dark left menu, like most POS products) feel right to owners?
- Restaurant: which Petpooja habits do your target clients rely on that are still missing?
- Billing: which 2–3 numbers should the owner see first on their phone?
