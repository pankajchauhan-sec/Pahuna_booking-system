# Putting a restaurant on online orders (go-live checklist)

For Cynatech. It covers what we do, what the restaurant does, and how to promote it. The screens themselves are explained in the user guide: [Online orders](manual/en/online-orders.md) ([हिंदी](manual/hi/online-orders.md)).

## 1. Our side (Cynatech), once per release

1. **Deploy the cloud.** On the server: `cd /opt/pahuna/app && git pull`. It must end with `running <commit>: {"ok":true,...}`.
2. **Check the cloud has online orders.** `https://<client>.cynatech.in/api/order/menu` must answer with the restaurant's name, not "not found". (`https://api.cynatech.in` itself always says "There is no property at this address". That's normal: it is the address the PCs talk to, not a restaurant's page.)
3. **Register the PC build.** Console → **Releases → Add**: the version and the **fingerprint** the build printed (the "Build fingerprint" line, also in [install-and-migrate.md](install-and-migrate.md) 5.2). Not the installer's SHA-256: that is a different number. The **PCs** column counts PCs that have synced with that build since.
4. **Offer the update.** Console → Releases → upload `Pahuna-Setup-<version>.exe` and `pahuna-update.json`, then **Offer**. Owners see "Update ready" on their dashboard and click it. Nothing installs by itself.
5. **Back up `D:\secure`** (the licence and release keys) after every build.

## 2. Our side, per restaurant

1. **Price.** Agree the add-on price (D-124) and record the payment in the console, like White label.
2. **Turn it on.** Console → client → **Online orders → On**.
   - **Cloud restaurant:** it works at once.
   - **Offline PC restaurant:** the PC picks it up at its next sync, **within about 2 minutes while it has internet**. Then the owner reloads **Admin → Online orders**. If it still says "ask Cynatech" after 5 minutes, check the client page: **Last sync** must be recent and **Version** must be 1.4.1 or later. No recent sync means the PC has no internet or isn't running.
3. **Check from outside.** Open `https://<client>.cynatech.in/order` on your own phone. Expected: the menu, or "closed" with a reason:
   - *Not taking orders right now (switched off)*: the add-on is off in the console.
   - *Paused*: the owner hasn't switched on **Taking online orders** in Admin → Online orders.
   - *Hours*: outside the hours the owner set.
   - *No menu*: no outlet or no dish marked for online.
   - *PC offline*: an offline PC that hasn't fetched orders for 3 minutes (switched off, or no internet).
4. **Place one test order** with your own mobile. Accept it on the counter, then **Reject** or **Delivered** so the day's figures stay right. Tell the owner first.

## 3. The restaurant's side (with the owner, about 30 minutes)

1. **Update the PC** to 1.4.1 or later (dashboard → Update now), if it is an offline PC.
2. **Admin → Online orders:**
   - outlet, hours, delivery charge, minimum order;
   - the **buildings** they deliver to (the IT park's towers);
   - the restaurant's **WhatsApp Business** number;
   - a short note, such as "Free delivery in the IT park";
   - untick dishes that don't travel well.
3. **Switch on Taking online orders.**
4. **Sold out:** the kitchen marks dishes sold out as usual (kitchen screen, or the menu). The order page greys them out by itself.
5. **WhatsApp Business (free):** follow "Free WhatsApp Business setup" in the user guide:
   - business profile with the order link;
   - greeting and away messages;
   - quick replies and labels;
   - WhatsApp Web linked on the counter PC.
6. **The counter:** keep the POS screen open with the sound on. A new order rings every few seconds until someone accepts or rejects it. Agree who answers, and the promise: answer within 10 minutes.
7. **Passwords:** an offline PC's passwords stay on the PC. The owner's web summary (`<client>.cynatech.in`) has its own password. If they want it, set it with "Owner: forgot your password?" on that page; we send the reset link.

## 4. Promotion

**For the restaurant (free):**
- **QR posters.** Admin → Online orders → **Print QR poster**. A4, in lifts, lobbies, canteens, reception desks, pantry areas and on the counter. Laminate them.
- **Office admins and HR.** Send the order link to the facility manager or HR of each company in the IT park for their staff WhatsApp groups. A lunch offer helps: "Free delivery to Tower B".
- **Every delivery bag.** A small QR sticker or card: "Order again: scan".
- **WhatsApp status** once a day: today's special with the order link.
- **Google Business Profile.** Add the order link as the "Order" or website link.
- **Society and office WhatsApp groups**, only where they are a member and it's allowed. Never bulk tools (they get the number banned, and we don't use unofficial WhatsApp automation).

**For Cynatech (Pahuna sales):**
- **Website.** The restaurant page now has an Online orders section (`/restaurant-billing-software.html#online-orders`). "Ask about Online orders" opens the enquiry form with the message filled in (`/?addon=online#enquire` works as a link in ads and posts too).
- **Banners and the 24 s video** (`docs/marketing/ads`) for social media and WhatsApp status. Add one line: "Now with online orders from your own QR code: no commission."
- **Pitch.** Three points:
  - customers order from the restaurant's own page, with no commission per order;
  - the menu is always right, because sold-out dishes grey out;
  - it works on the offline PC while it has internet.
- **A first reference.** Once the first restaurant has run it for 2 weeks, ask for:
  - a photo of the poster in a lobby;
  - the number of online orders a day;
  - a one-line quote.
- **Name no other company** anywhere in the material (D-120).

## 5. The phone app (APK)

There is nothing new to install. The Pahuna app is a shell that opens the restaurant's own Pahuna, so phones show online orders as soon as the PC or the cloud has them. Captains and managers see the banner and hear the ring while the app is open on the POS screen. Customers never need the app: they use the order link.

## 6. When the order page says "paused" or the console says "no sync"

The order page, its menu and its "open / paused" switch come from the PC's **cloud copy**. If the PC doesn't sync, the page keeps the old settings (for example "paused"), even though online orders are on in the console.

1. **Console → client → Licence and PC → "Sync, as the PC reports it"** (PCs on 1.4.2 or later). It shows the last try, how many changes are waiting, and the reason in plain words:
   - *No internet*: the PC isn't online.
   - *An antivirus or the office network is checking secure connections*: allow `C:\Program Files\Pahuna\pahuna.exe` in the antivirus (web protection / HTTPS scanning), or test with a phone hotspot.
   - *The connection was cut off*: a firewall or proxy is blocking pahuna.exe; allow it.
   - *The cloud didn't accept the data (code)*: our side. Check the API log on the server for that time.
2. **On the PC: Admin → Business details → Cloud copy → Sync now.** It sends at once and shows the result.
3. If the cloud copy looks incomplete after a long break, press **Send everything again** in the console. The PC queues all its data and sends it within 2 minutes.
4. More detail is in `C:\ProgramData\Pahuna\logs\pahuna.log` on the PC. From 1.4.2 it is always written; each problem is written once, and "working again" is written when it recovers.

"Licence renewed" can be recent while "Last sync" is old. Renewal is a small request; sync carries the data. The note in step 1 says which part fails.
