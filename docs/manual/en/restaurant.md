# Restaurant orders and KOT (captain / waiter)

![Restaurant tables](../img/app-pos.png)

**Restaurant** shows every table by area: **Free**, **Running** (with the amount, minutes and guests) or **Bill printed**. A green **ready** badge means the kitchen has food waiting for that table. **Takeaway** and **Room service** are at the top right.

It works the same on the counter PC and on your phone. On a phone, switch between the **Menu** and **Order** tabs.

## Take an order

1. Tap a free table. Type the number of **guests at the table**, then **Start order**.
2. Tap dishes on the menu, or search: press `/`, type a few letters or a short code like `DM`, press Enter.
3. Under each new dish in the order, tap a quick note ("No onion", "Extra butter +₹30") or type a note for the kitchen.
4. Press **Send KOT**. Each station (kitchen, tandoor, drinks) gets only its own dishes, on its printer or screen.

Add more dishes later and press **Send KOT** again. Only the new dishes go.

Greyed-out dishes are out of stock; the kitchen marked them.

## Change an order

- **Cancel an item** not yet sent: just remove it.
- **Cancel an item the kitchen already has:** type the reason. A manager approves with their PIN, if the owner set it so. It shows in the owner's leak report.
- **Move** to a free table, **Merge** another table into this one, or **Split bill** to bill chosen items separately.
- **Discount:** with a reason. Above the limit, a manager approves.

## Bill and settle

1. Press **Bill**. Add the customer name, and the GSTIN for a company bill.
2. **Make the bill.** It gets a number from the restaurant's own series (like `DDR/26-27/0001`).
3. **Print bill.** Every print and reprint is counted, and extra prints show in the owner's leak report.
4. **Settle**, and pick how the customer pays:
   - **Cash:** type what the customer handed you, or tap a quick amount (**Exact**, the next ₹10 / ₹50 / ₹100 / ₹500, or ₹2,000). The screen shows the change to give back. Leave it empty if they gave the exact amount.
   - **UPI:** the hotel's QR with the bill amount filled in. The customer scans it with any UPI app. Check on your phone that the money arrived, then settle. No QR? The owner adds the UPI ID in Admin → Restaurant → Outlet (or Admin → Rooms & rates).
   - **Card:** swipe on the bank's machine, then settle.
   - **Credit:** the customer pays later. Choose **Customer** (their name and mobile) or a **Company account** (the same accounts the front desk uses; the bill shows on the company's statement). A manager approves with their PIN.
   - **Split:** two or more ways (for example part cash, part UPI). The QR shows for the UPI part.
5. Press **Settle**.

## Customer dues (credit)

Press **Dues** on the restaurant screen. It lists bills put on a customer's name, with what is still due. Tap **Collect**, type what they paid (all or part) and how, then **Record payment**. The money counts in the day's collection when it comes, not when the bill was put on credit.

## The customer's mobile

On an order, tap **Add customer mobile**. Once the number is in, you see their past visits here: name, how many times they came, the last visit, what they spent and what they usually order. It is optional for dine-in and takeaway, and needed for delivery. The list of customers can't be exported.

## Food for a guest staying in the hotel

Press **To room** and choose the room. The food goes on the guest's folio and is billed with GST at checkout, so nothing is billed twice.

## Takeaway and room service

Press **Takeaway** or **Room service** at the top. The order starts at once; add items and send the KOT as usual.

## Delivery

1. Open the **Delivery** tab and tap **New delivery**.
2. Type the customer's name, mobile and address (a landmark helps the rider). Add the delivery charge if you take one, the rider if you know who goes, and how it is paid: **cash on delivery**, **UPI on delivery** or **prepaid**.
3. Add the dishes and **Send KOT** as usual.
4. **Bill**, and print it: the address and the mobile are printed on it for the rider. The delivery charge is its own line on the bill, with GST like the food.
5. When it leaves, press **Out for delivery** (type the rider's name). When the rider is back, press **Delivered**, and **Settle** with the money they bring.

A delivery stays on the Delivery tab until it is delivered, even if it was paid before it left.

## When the kitchen says "ready"

The table shows a green **ready** badge. Serve the food; the kitchen marks it **Served**.
