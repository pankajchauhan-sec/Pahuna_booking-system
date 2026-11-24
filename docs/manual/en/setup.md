# First-day setup (owner)

Do this once, before the first guest. Most hotels finish in under an hour. Cynatech can do it with you on a call.

## 1. Sign in

- **Online edition:** Cynatech sends you an invite link on WhatsApp. Open it, set your password, and sign in at your hotel's address (for example `yourhotel.cynatech.in`) with your mobile number or email.
- **Offline edition:** Cynatech (or the installer) activates the PC once with your activation key. It needs internet for that one step. Then open **Pahuna** from the desktop (it opens `http://localhost:8080`) and sign in with your **registered email** and password.

> If the sign-in page shows a yellow warning about the date, fix the PC's date and time first. See [What to do if…](troubleshooting.md).

## 2. Check your business details

Open **Admin panel → Business details**. The hotel name, legal name, address, GSTIN, invoice prefix and logo are printed on every bill. Only Cynatech can change them, so bills stay correct. If something is wrong, press **Request a change**.

## 3. Rooms and prices

Open **Admin panel → Rooms & rates**.

1. **Add a room type** (Standard, Deluxe…): name in English and Hindi, how many guests, and the price a night before GST. Breakfast and dinner plans are optional.
2. **Add rooms** many at once: type `101-108`, choose the floor and type, press **Add rooms**.
3. Under **Front desk**, type your **UPI ID** (like `hotelname@okaxis`) so the desk can show a payment QR with the amount filled in. Set the checkout time.
4. Optional: turn on **Supervisor inspects every cleaned room**.

GST is worked out from the price. Above ₹7,500 a night, rooms have 18% GST; the screen warns you. Only the owner changes prices, and staff can't change a price at check-in.

## 4. Staff

Open **Admin panel → Staff & access**.

1. Press **Add a person**: name, mobile number, role (Manager, Front desk, Captain / waiter, Kitchen, Housekeeping supervisor, Housekeeping).
2. Press **Send on WhatsApp**. They set their own password from the link.
3. Housekeepers don't need a password: press **Pair phone** next to their name and let them point their phone camera at the QR code. Their phone must be on the hotel Wi-Fi.
4. Counter PINs (for **Switch user** and a manager's approval): ask Cynatech to set them for now. There is no screen for it yet.

When someone leaves, press **Remove access** at once. They are signed out of every device, and their past work stays in the reports.

## 5. Restaurant (if your plan has it)

Open **Admin panel → Restaurant**.

1. **Menu:** each dish in English and Hindi, price before GST, veg or non-veg, the station that makes it (kitchen, tandoor, drinks), quick notes like "No onion", and a short code like `DM` for fast typing.
2. **Tables:** name, area (Garden, Hall) and seats.
3. **Kitchen & printers:** add each printer (on the network, plugged into this PC by USB or Bluetooth, or the print window) and press **Test**; see [Printers](printers.md). Then give every station its printer (or "Kitchen screen only") and its KOT language. Cloud hotels pair the **Pahuna Hub** on a PC in the hotel; offline hotels print straight from the Pahuna PC.
4. **Outlet & bills:** the bill prefix (1 to 5 letters; 4 or fewer for a busy restaurant) and the bill printer.

## 6. Controls

Open **Admin panel → Controls**.

- How much discount the desk may give alone (10% unless you change it). More needs a manager's PIN.
- How much cash may be short or over at shift close (₹100 unless you change it).
- Whether cancelling food the kitchen already has needs a manager (recommended).
- **Night audit and the day-end summary:** when the business day ends (4 am), and the WhatsApp numbers and emails that get the day's numbers.

## 7. Guest data

Open **Admin panel → Data & privacy**. ID photos are erased 30 days after checkout and register details after 3 years, unless you change it. Confirm these numbers with your local police station.

## Moving from other software

You don't have to type everything again. Export from your old software to Excel, then bring the file into Pahuna:

| What | Export from the old software | In Pahuna |
|---|---|---|
| Rooms and prices | The room list (room number, room type, rate) | Setup → Rooms → Import from Excel |
| Menu | The menu or item list (category, item, price, veg / non-veg) | Setup → Menu → Import from Excel |
| Stock | The stock or raw-material list (item, unit, quantity, price) | Restaurant → Stock → Import from Excel |
| Guests | The guest list (name, mobile, email, city) | Guests → Import from Excel |
| Bookings still to come | The reservation list (guest, dates, room type, rate, advance) | Bookings → Import from Excel |
| Old bills | The bill register, bill-wise (number, date, customer, tax, total) | Billing → Old bills → Import from Excel |

- Pahuna understands the column names most programs use, like "Item Name", "Item Type", "Room No", "Rack Rate", "Check In" or "Mobile No". A title row above the headings is fine. Dates can be 15/12/2026 (day first), 2026-12-15 or 15-Dec-2026.
- You see a **preview** first. Every line with a problem is listed in plain words, and nothing is imported until the file is right.
- Some things are left out on purpose and listed separately; the rest still imports. For example, a short code longer than 6 characters, a guest whose mobile is already in Pahuna, or a booking or bill brought in before. So the same file can be imported again safely.
- Guests come in with their name, mobile, email and city only: no ID numbers, and no permission for offers.
- **Bookings:** one line per room. Each must have a room free on every night, as when you book by hand. An advance the guest already paid shows on their bill as **"Paid before Pahuna"**: it is taken off what they owe at checkout, but it is not counted in today's collection or the cash drawer. Stays already over are left out (bring them in as old bills), and guests already in the hotel are left out: check them in at the desk, with their ID.
- **Old bills** are a record: look one up by number, name or mobile in **Billing → Old bills**. They keep their old numbers and are not part of Pahuna's GST reports, because they were filed from the old software. They can't be changed.
- If a column isn't recognised, Pahuna says which one is missing. Rename it in Excel, or download Pahuna's template and copy the columns across.

### Taking your data out

Every import panel has **Export (.xlsx)**: the same list, in the same columns, to keep or to take to other software. Rooms, the menu and stock: owner or manager. Guests, bookings and bills (Pahuna's invoices and the old ones in one register): owner only. **Admin → Business → Download all my data** gives everything, as one ZIP of CSV files.

## Before the first guest

- Check your GST rates with your CA.
- Do one test check-in and checkout, print the bill, then check the test guest out.
- Offline edition: plug in a pen drive for a second backup copy. See [Backups](backups.md).
