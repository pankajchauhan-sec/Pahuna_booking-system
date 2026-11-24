# Printers: KOTs and bills

Pahuna prints KOTs to the kitchen and bills at the counter **with no print window**, on any of these:

| Your printer | How it is connected | Choose in Pahuna |
|---|---|---|
| Thermal printer with a network (LAN) port | A cable to the router, or Wi-Fi | **On the network (IP address)** |
| Thermal printer with USB | A USB cable to the Pahuna PC | **Plugged into this PC (USB / Bluetooth)** |
| Thermal printer with Bluetooth | Paired with the Pahuna PC | **Plugged into this PC (USB / Bluetooth)** |
| A4 or any other printer | Anything | **Print window (any printer, A4 too)** |

Both 80 mm and 58 mm paper work. Thermal printers that understand ESC/POS work: TVS, Epson TM, Posiflex, Rugtek, Everycom, Retsol, Xprinter and most others sold for billing.

**Cloud hotels** print through the **Pahuna Hub**, a small program on a PC in the hotel. The Hub prints to network printers and to printers plugged into its own PC.

## A USB or Bluetooth thermal printer

1. **Install the driver** from the printer's maker. It comes on a CD or from their website; search for "<model> driver". A Bluetooth printer: pair it first in Windows **Settings → Bluetooth & devices**.
2. In Windows, open **Settings → Printers & scanners**. The printer is listed there; open it and print a **test page**. If the test page doesn't come out, Pahuna can't print either: fix the driver or cable first.
3. In Pahuna, open **Admin panel → Restaurant → Kitchen & printers**:
   - **Name:** for example "Counter printer";
   - **Connected:** "Plugged into this PC (USB / Bluetooth)";
   - **Printer in Windows:** choose it from the list;
   - **Paper:** 80 mm or 58 mm.
4. Press **Add printer**, then **Test**. A short slip "Pahuna test print" comes out.
5. Give the printer to the stations (KOTs) and to the outlet (bills).

The printer must stay switched on and plugged in. If it is off or out of paper, the slip waits and prints by itself within a minute of the printer being ready again (up to 5 tries). The printer shows "waiting" in Admin meanwhile.

## A network thermal printer

1. Print the printer's **self-test page**: hold the FEED button while switching it on. It shows the printer's IP address, for example 192.168.1.50.
2. Give that address a fixed IP in your router ("DHCP reservation"), so it never changes.
3. In Pahuna: **Connected:** "On the network (IP address)", **Address:** 192.168.1.50. Add, then **Test**.

## Bills on A4

Choose **Print window** for the outlet's bill printer, or press **Print** on any bill and pick A4 or 80 mm. Windows asks which printer to use each time; that is how the print window works.

## Hindi KOTs

A Hindi KOT is sent as a picture, so it prints on every thermal printer, even one without Hindi letters. If the picture doesn't arrive in 4 seconds, the English slip prints instead, so the kitchen always gets the order.

## When a slip doesn't print

- **Admin shows "waiting":** the printer is off, has no paper, or the cover is open. Fix it; the slip prints by itself.
- **"No printer called … on this computer":** the printer was renamed or removed in Windows. Choose it again in Pahuna.
- **Strange characters instead of the slip:** the printer isn't an ESC/POS thermal printer, or its driver is set to a "text" or "graphics" mode. Use the maker's driver, or choose **Print window** for that printer.
- **Cloud hotel, nothing prints:** check that the Hub is running on the hotel PC. Admin → Restaurant → Hub shows when it was last seen.
