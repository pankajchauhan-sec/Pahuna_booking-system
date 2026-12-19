#!/usr/bin/env node
/**
 * Writes the website's content pages from the text below, with one shared layout: the search landing pages, the
 * comparison, the blog, the video tour and the security & trust page. The site itself has no build step; this is run by
 * hand after changing a page, and its output is committed with it:
 *
 *   node apps/site/build-pages.mjs
 *
 * Copy rule (D-40): only what is built (CHANGELOG.md). Prices appear as <span data-pm="rooms">, so site.js shows the
 * console's live prices (GET /api/site/prices). Pages marked `hi` carry their Hindi in data-hi like the home page; the
 * others are English only and have no language button.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const SITE = 'https://pahuna.cynatech.in';
const TODAY = '2026-11-24';
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const pm = (k, v) => `<span data-pm="${k}">${v}</span>`;
const PRICE = { rooms: pm('rooms', '₹499'), rest: pm('rest', '₹399'), both: pm('both', '₹799'), min: pm('min', '₹399') };

function layout({ path, title, description, body, hi = false, schema = [], crumbs = [] }) {
  const url = `${SITE}${path}`;
  const ld = [
    { '@context': 'https://schema.org', '@type': 'Organization', name: 'Cynatech', url: 'https://cynatech.in', email: 'support@cynatech.in', telephone: '+91-94111-34142' },
    ...(crumbs.length ? [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ name: 'Pahuna', path: '/' }, ...crumbs].map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: `${SITE}${c.path}` })) }] : []),
    ...schema,
  ];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${url}">
<meta name="theme-color" content="#070818">
<meta property="og:type" content="${path.startsWith('/blog/') && path !== '/blog/' ? 'article' : 'website'}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${SITE}/img/desk.png">
<link rel="icon" href="/brand/pahuna-app-icon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600;700;800&family=Mukta:wght@400;500;600;700;800&family=Fraunces:opsz,wght@9..144,600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/site.css">
${ld.map(x => `<script type="application/ld+json">${JSON.stringify(x)}</script>`).join('\n')}
</head>
<body class="page">
<a class="skip" href="#main"${hi ? ' data-hi="सीधे पेज पर जाएँ"' : ''}>Skip to content</a>
<header class="top solid" id="top" data-solid>
  <div class="wrap top-in">
    <a href="/" class="logo" aria-label="Pahuna home"><img src="/brand/pahuna-logo-dark.svg" alt="Pahuna" width="174" height="36"></a>
    <nav class="page-nav" aria-label="Pages">
      <a href="/#built"${hi ? ' data-hi="क्या-क्या करता है"' : ''}>What it does</a>
      <a href="/#prices"${hi ? ' data-hi="कीमत"' : ''}>Prices</a>
      <a href="/blog/"${hi ? ' data-hi="ब्लॉग"' : ''}>Blog</a>
    </nav>
    <div class="top-act">
      ${hi ? '<button class="lang" type="button" data-lang-toggle aria-label="हिंदी में देखें">हिंदी</button>' : ''}
      <a class="btn small line-light" href="/demo/?tour"${hi ? ' data-hi="डेमो देखें"' : ''}>Try the demo</a>
      <a class="btn small" href="/#enquire"${hi ? ' data-hi="कॉल बुक करें"' : ''}>Ask for a call</a>
    </div>
  </div>
</header>
<main id="main" class="article">
${body}
</main>
${FOOTER}
<script src="/site.js"></script>
</body>
</html>
`;
}
// The footer shared by every page (also pasted into index.html, privacy.html and terms.html): footer.partial.html.
const FOOTER = readFileSync(new URL('./footer.partial.html', import.meta.url), 'utf8').trim();

const app = (offers = true) => ({ '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'Pahuna', applicationCategory: 'BusinessApplication',
  operatingSystem: 'Windows, Android, iOS, web', url: SITE, publisher: { '@type': 'Organization', name: 'Cynatech' }, inLanguage: ['en', 'hi'],
  ...(offers ? { offers: [['Rooms', 499], ['Restaurant', 399], ['Rooms + Restaurant', 799]].map(([n, p]) => ({ '@type': 'Offer', name: n, price: p, priceCurrency: 'INR', description: 'Per property per month, plus GST' })) } : {}) });

const cta = `<section class="cta-band"><div class="wrap narrow">
  <h2>See it on your own screen</h2>
  <p>Open the live demo, or tell us about your property and we'll call you. The first 7 days are free, with everything open.</p>
  <p class="cta-row"><a class="btn" href="/demo/?tour">Open the live demo</a> <a class="btn line" href="/#enquire">Ask for a call</a></p>
</div></section>`;
const list = items => `<ul class="ticks">${items.map(i => `<li>${i}</li>`).join('')}</ul>`;
const hero = (kicker, h1, lead) => `<section class="art-hero"><div class="wrap narrow"><p class="kicker">${kicker}</p><h1>${h1}</h1><p class="lead">${lead}</p>
  <p class="cta-row"><a class="btn" href="/demo/?tour">Try the live demo</a> <a class="btn line" href="/#enquire">Ask for a call</a></p></div></section>`;
const sec = (h, inner) => `<section class="art-sec"><div class="wrap narrow"><h2>${h}</h2>${inner}</div></section>`;
const priceLine = `<p class="price-line">Per property, per month, + GST: Rooms ${PRICE.rooms}, Restaurant ${PRICE.rest}, Rooms + Restaurant ${PRICE.both}. Paying for a year gets <span data-pm="free">2</span> months free. <a href="/#prices">All prices</a></p>`;

const PAGES = [];

/* ------------------------------------------------------------------ landing pages */
PAGES.push({ path: '/hotel-software.html', title: 'Hotel software for small hotels in India: front desk, GST bills, Form C · Pahuna',
  description: 'Hotel management software for small and mid-size hotels in India: front desk, bookings, housekeeping, GST invoices, police register and Form C, in Hindi and English. Works without internet.',
  schema: [app()], crumbs: [{ name: 'Hotel software', path: '/hotel-software.html' }],
  body: hero('Hotel software', 'Hotel software for small hotels in India', 'Check guests in, keep the room board right, bill with the right GST and keep the police register, from one screen. In Hindi and English, on your own computer or online.')
  + sec('What the front desk gets', list([
    '<b>A room board</b> that shows who is in, who arrives and leaves today, and which rooms are dirty or out of order.',
    '<b>Check-in in under a minute:</b> scan the Aadhaar QR (the number is kept masked, XXXX XXXX 1234), the guest\'s details fill in by themselves, and everyone in the room is registered.',
    '<b>Bookings</b> with advances, tentative holds, room moves and group bookings with one master bill.',
    '<b>GST invoices</b> with the right slab for each night (5% up to ₹7,500 a night, 18% above), split bills, company accounts with TDS, and credit notes.',
    '<b>Police register and guest register</b> ready to print, and <b>Form C</b> for foreign guests with a 24-hour countdown.',
    '<b>Housekeeping</b> on a phone: the room turns clean on the front desk the moment it is done.',
    '<b>Night audit</b> that posts room nights and closes the day, so last week\'s bills can\'t be changed afterwards.',
  ]))
  + sec('Works when the internet doesn\'t', `<p>The <b>offline edition</b> runs on the hotel's own Windows PC. Phones on the hotel's Wi-Fi use it too. It needs the internet for a few minutes once every 60 days to renew its licence; a phone hotspot is enough. It keeps 14 nightly backups on the PC, plus a copy on a pen drive.</p>
  <p>The <b>online edition</b> runs on Cynatech's server: open it from anywhere, and the owner sees today's figures on their phone.</p>`)
  + sec('Made for the owner, not only the desk', list([
    'An owner summary with occupancy, money received and the next 7 nights.',
    'Alerts for what is worth a look: a big discount, cash short at shift close, a missed night audit, Form C still pending.',
    'A leak report, a manager PIN for discounts, and an audit log nobody can edit.',
    'Reports for your CA, Tally Prime export and a GSTR-1 helper.',
  ]))
  + sec('Moving from other software', '<p>Bring your rooms and rates, guest list, bookings still to come and old bills from Excel, with a preview first. An advance already paid stays on the guest\'s bill. <a href="/switch-to-pahuna.html">How moving works</a></p>')
  + sec('Prices', priceLine + '<p>The price doesn\'t change with the number of rooms. The first 7 days are free, with everything open.</p>') + cta });

PAGES.push({ path: '/homestay-software.html', title: 'Homestay software: bookings, guest register and GST bills on your phone · Pahuna',
  description: 'Simple software for homestays and B&Bs in India: bookings, check-in with Aadhaar QR, guest and police register, Form C and GST bills, in Hindi and English. From ₹699 a month.',
  schema: [app()], crumbs: [{ name: 'Homestay software', path: '/homestay-software.html' }],
  body: hero('Homestay software', 'Software for homestays and B&Bs', 'You run a few rooms, often alone. Pahuna keeps the bookings, the guest register and the bills right, on a computer or your phone, in Hindi or English.')
  + sec('Everything a homestay needs, nothing it doesn\'t', list([
    'Bookings in a calendar, with the advance paid and the balance due.',
    'Check-in by scanning the guest\'s Aadhaar QR with the phone camera. Only the last 4 digits are kept.',
    'The guest register and police register, printed when the police ask.',
    'Form C for foreign guests, with a reminder before the 24 hours run out.',
    'A bill with the right GST, sent on WhatsApp or printed. Not registered for GST? Pahuna makes a bill of supply instead.',
    'Meals and tea added to the room\'s bill, one bill at checkout.',
  ]))
  + sec('In Hindi, for everyone who helps', '<p>Each person picks their own language. Your housekeeper can see their rooms on their phone in Hindi while you read the bills in English.</p>')
  + sec('No internet in the valley? No problem', '<p>The offline edition works on your own PC for 60 days at a time without internet. A few minutes online on a phone hotspot renews it.</p>')
  + sec('Price', `<p class="price-line">Rooms plan: ${PRICE.rooms} a month + GST, whatever the number of rooms. Add the restaurant for ${PRICE.both} in all. <a href="/#prices">All prices</a></p>`) + cta });

PAGES.push({ path: '/restaurant-billing-software.html', title: 'Restaurant and dhaba billing software: KOT, kitchen screen, GST bills, stock · Pahuna',
  description: 'Billing software for restaurants, dhabas and cafés: tables, KOT to the kitchen, kitchen display, captain app, thermal printers, UPI QR, GST bills, stock and recipes. Hindi KOTs. From ₹799 a month.',
  schema: [app()], crumbs: [{ name: 'Restaurant billing', path: '/restaurant-billing-software.html' }],
  body: hero('Restaurant billing', 'Billing for restaurants, dhabas and cafés', 'Take the order at the table, send it to the kitchen, bill in seconds and know where every plate went. In Hindi and English.')
  + sec('From table to bill', list([
    'Tables at a glance: one tap opens a table, running orders show their total.',
    'Captains order on their phone; each station gets its own KOT, with notes like "No onion".',
    '<b>KOTs in Hindi</b> for the kitchen, printed on any thermal printer.',
    'A kitchen screen that turns amber at 15 minutes and red at 25.',
    'Takeaway, delivery and room service; split, merge and move tables.',
    '<b>Loyalty points</b> on the customer\'s mobile, and <b>offers on WhatsApp</b> to customers who said yes.',
    'Settle by cash, card or UPI, with the UPI QR showing the exact amount.',
    'GST bills on 80 mm thermal or A4; customer dues and company credit.',
  ]))
  + sec('Printers that just print', '<p>Network thermal printers, and USB or Bluetooth thermal printers plugged into the counter PC, print KOTs and bills <b>without a print window</b>. Any printer, A4 too, works through the print window.</p>')
  + sec('Stock and recipes', '<p>Give each dish its recipe once. When its KOT goes to the kitchen, its ingredients come off the shelf. Record purchases, wastage and counts, and see what is running low before it runs out.</p>')
  + sec('Stop the leaks', list([
    'A leak report: KOTs never billed, bills closed at ₹0, reprints and cancellations after the kitchen started.',
    'A manager PIN for discounts and for cancelling food the kitchen already has.',
    'An audit log of every change, which nobody can edit.',
  ]))
  // 1.4.0 (D-124): the Online orders add-on. Its own anchor, so the home page and ads can link straight to it.
  + sec('Online orders from your own link and QR code', '<p><b>Add-on.</b> Customers in offices, IT parks and housing societies order from <b>your own page</b>, such as yourcafe.cynatech.in/order. They open it from a QR poster or a link you share. No app to install, and no commission on each order.</p>'
    + list([
      '<b>You run the menu.</b> Sold-out dishes grey out as soon as the kitchen marks them. Choose which dishes show online, your hours, delivery charge, minimum order and the buildings you deliver to.',
      '<b>Your counter rings</b> for every new order. Accept with a time (15 to 90 minutes) and the KOT goes to the kitchen, or reject with a reason.',
      '<b>The customer follows the order</b> on a status page: sent, preparing, on the way, delivered. Cash or UPI on delivery.',
      '<b>Free WhatsApp updates</b> from your own WhatsApp Business: each step has a ready message; staff just press Send.',
      '<b>Works with the offline PC</b> too, while it has internet. If the PC goes quiet, the page shows closed, so nobody orders into a switched-off computer.',
      'Pause orders in a rush with one tap, and print the QR poster from Pahuna.',
    ]) + '<p class="cta-row"><a class="btn line" href="/?addon=online#enquire">Ask about Online orders</a></p>').replace('<section class="art-sec">', '<section class="art-sec" id="online-orders">')
  + sec('Moving from another POS?', '<p>Export your menu, stock and old bills to Excel from your current software and import them. Pahuna understands the usual column names and shows a preview before anything is saved. <a href="/switch-to-pahuna.html">How moving works</a></p>')
  + sec('Price', `<p class="price-line">Restaurant plan: ${PRICE.rest} a month + GST. Captain app, kitchen screen, Tally export and GST reports are included. <a href="/#prices">All prices</a></p>`) + cta });

PAGES.push({ path: '/form-c-software.html', title: 'Form C and police register software for hotels and homestays · Pahuna',
  description: 'Fill Form C for foreign guests within 24 hours, and keep the guest and police registers ready to print. Passport details read from the MRZ, Aadhaar QR scan at check-in. Pahuna by Cynatech.',
  schema: [app(false)], crumbs: [{ name: 'Form C', path: '/form-c-software.html' }],
  body: hero('Form C and registers', 'Form C and the police register, without the paperwork', 'Every foreign guest needs a Form C within 24 hours of arriving. Pahuna collects the details at check-in and reminds you before time runs out.')
  + sec('At check-in', list([
    'Indian guests: scan the Aadhaar QR. Pahuna checks UIDAI\'s signature and keeps only the masked number.',
    'Foreign guests: the passport\'s machine-readable lines fill most of Form C by themselves; add the visa and arrival details.',
    'Everyone in the room is registered, not only the person who booked.',
  ]))
  + sec('After check-in', list([
    'Form C shows every field in the order the Bureau of Immigration portal asks for, with a copy button for each.',
    'A countdown to the 24-hour deadline, and an owner alert for any Form C still pending.',
    'Mark it submitted once it is filed on the portal.',
  ]))
  + sec('The registers', '<p>The guest register and the police register, by date, ready to print on A4 for an inspection. Passport images are stored encrypted, and who looked at an ID is logged.</p>'
    + '<p class="note-box">The Bureau of Immigration\'s portal has no way for software to file Form C directly: the hotel files it with its own login. Pahuna gets everything ready so that takes a minute.</p>')
  + sec('Read more', '<p><a href="/blog/form-c-guide.html">Form C for foreign guests: who, when and how</a></p>') + cta });

PAGES.push({ path: '/switch-to-pahuna.html', title: 'Moving to Pahuna from your current hotel or restaurant software',
  description: 'Bring your rooms, menu, stock, guests, upcoming bookings and old bills into Pahuna from Excel, and take your data out again whenever you want. In Hindi and English.',
  schema: [app()], crumbs: [{ name: 'Moving to Pahuna', path: '/switch-to-pahuna.html' }],
  body: hero('Moving to Pahuna', 'Moving from your current software, without typing it all again', 'Export from the software you use today to Excel, and Pahuna reads the file as it is. You see a preview of every line first, and nothing is saved until it is right.')
  + sec('What comes across', `<div class="cmp-wrap"><table class="cmp">
<thead><tr><th>What</th><th>From your old software</th><th>In Pahuna</th></tr></thead>
<tbody>
<tr><td><b>Rooms and prices</b></td><td>Room list: room number, type, rate</td><td>Room types and rooms, with EP / CP / MAP prices</td></tr>
<tr><td><b>Menu</b></td><td>Item list: category, item, price, veg / non-veg</td><td>Categories, dishes and kitchen stations</td></tr>
<tr><td><b>Stock</b></td><td>Stock list: item, unit, quantity, price</td><td>Stock items with today's opening stock</td></tr>
<tr><td><b>Guests</b></td><td>Guest list: name, mobile, email, city</td><td>Guest profiles (no ID numbers)</td></tr>
<tr><td><b>Bookings still to come</b></td><td>Reservation list: guest, dates, room type, rate, advance</td><td>Confirmed bookings on the room calendar, with the advance on the guest's bill</td></tr>
<tr><td><b>Old bills</b></td><td>Bill register: number, date, customer, tax, total</td><td>Billing → Old bills, to look up and export</td></tr>
</tbody></table></div>`)
  + sec('How it works', list([
    'Use your old software\'s own Excel export, or fill Pahuna\'s template. Common column names like "Item Name", "Room No", "Rack Rate", "Check In" or "Mobile No" are understood, and a title row on top is fine.',
    '<b>A preview first.</b> Every line with a problem is named in plain words. Nothing is imported until the whole file is right.',
    '<b>Safe to repeat.</b> A booking or bill brought in once is left out the next time, so you can import the latest file again on the day you switch.',
    '<b>Bookings are checked like new ones:</b> a room must be free on every night. An advance already paid shows on the bill as "Paid before Pahuna", so the balance is right at checkout, without counting as today\'s cash.',
    '<b>Old bills are a record.</b> They keep their old numbers and stay out of Pahuna\'s GST reports, because they were filed from the old software. Your new bills start Pahuna\'s own series.',
  ]))
  + sec('We do it with you', '<p>Send us the files and Cynatech brings them in for you during setup, in Hindi or English. Most hotels are billing in Pahuna on the same day.</p>')
  + sec('Your data stays yours', '<p>Every list exports back to Excel in the same columns: rooms, menu, stock, guests, bookings, and every bill, old and new, in one register. The owner can also download everything at any time as one file. If you ever leave, your data leaves with you.</p>')
  + sec('Is Pahuna right for you?', list([
    '<b>A hotel, homestay or guest house, with or without a restaurant:</b> rooms, check-in, Form C, the registers and the restaurant share one system and one bill.',
    '<b>A restaurant or dhaba,</b> especially where the internet comes and goes, or where the kitchen reads Hindi.',
    '<b>Not yet a fit</b> if most of your orders come from food-delivery apps and you need them to arrive by themselves, or you need a channel manager for travel sites. See <a href="/integrations.html">what Pahuna connects to today</a>.',
  ])) + cta });

PAGES.push({ path: '/integrations.html', title: 'What Pahuna connects to: accounting, UPI, WhatsApp, printers, Excel · Pahuna',
  description: 'Pahuna\'s integrations today: accounting export and GSTR-1 helper, UPI QR on every bill, WhatsApp and email, thermal printers, Aadhaar QR, Form C, Excel import and export.',
  schema: [app(false)], crumbs: [{ name: 'Integrations', path: '/integrations.html' }],
  body: hero('Integrations', 'What Pahuna connects to', 'Everything on this page works today, in every plan. What isn\'t ready yet is listed at the end, so you know before you choose.')
  + sec('Accounts and GST', list([
    '<b>Tally Prime export:</b> every invoice and credit note for any dates, as vouchers your accountant imports in one step.',
    '<b>GSTR-1 helper</b> and CSV reports for your CA: B2B and B2C sales, credit notes, the HSN / SAC summary and documents issued.',
  ]))
  + sec('Loyalty and offers', list([
    '<b>Loyalty points</b> by mobile number, on room and restaurant bills: earned when a bill is paid, used to pay part of the next one.',
    '<b>Offers on WhatsApp</b> only to people who said yes, by where and when they came, with their name and points filled in, and a way to stop.',
  ]))
  + sec('Payments', list([
    '<b>UPI QR on every bill</b>, with the exact amount filled in: the guest pays from any UPI app.',
    'Cash, card and UPI recorded on every bill and in the cash shift; company accounts with credit and TDS.',
  ]))
  + sec('Messages', list([
    '<b>WhatsApp:</b> the owner\'s day-end summary, invoices shared to the guest\'s WhatsApp, and offers to guests and customers who said yes, sent from your own number.',
    '<b>Email:</b> invoices sent from Pahuna, queued while the internet is down and sent when it is back.',
  ]))
  + sec('Printers', list([
    'Thermal printers on the network, or plugged into the PC by USB or Bluetooth: KOTs and bills print with no print window.',
    '80 mm and 58 mm paper; Hindi KOTs on any thermal printer; A4 bills on any printer.',
  ]))
  + sec('Guest ID and the police', list([
    '<b>Aadhaar QR:</b> read with the camera, the signature checked, only the masked number kept.',
    '<b>Passports:</b> the machine-readable lines fill the details. <b>Form C</b> is ready field by field for the Bureau of Immigration portal.',
    'Guest and police registers ready to print.',
  ]))
  + sec('Your data', list([
    '<b>Excel import</b> from your old software: rooms, menu, stock, guests, upcoming bookings and old bills. <a href="/switch-to-pahuna.html">How moving works</a>.',
    '<b>Excel export</b> of every list, and the whole hotel\'s data in one download.',
  ]))
  + sec('Not yet', list([
    'Orders from food-delivery apps arriving by themselves: today they are entered in Pahuna by hand.',
    'A channel manager for travel sites: bookings from them are entered by hand, with their booking number.',
    'An online payment gateway.',
  ]) + '<p>Need one of these? <a href="/#enquire">Tell us</a>: what clients ask for most is built first.</p>') + cta });

/* ------------------------------------------------------------------ blog */
const POSTS = [
  { slug: 'gst-on-hotel-rooms', title: 'GST on hotel rooms and restaurant food: a simple guide for small hotels', date: TODAY,
    description: 'Which GST rate applies to a room night and to food in a small hotel or homestay in India, how the ₹7,500 limit works, and what goes on the invoice.',
    body: `<p>For a small hotel the GST question comes up every day: is this room 5% or 18%? Does the food on the room's bill get the same rate? Here is how it works today, in plain words. Rates change, so check with your CA before you rely on any of it.</p>
<h2>Room nights: the ₹7,500 line</h2>
<p>Since 22 September 2025, a room whose price is <b>₹7,500 a night or less</b> is taxed at <b>5%</b>, without input tax credit. A room <b>above ₹7,500</b> is taxed at <b>18%</b>, with input tax credit.</p>
<ul class="ticks"><li>The test is per room, per night, on the price actually charged after any discount.</li><li>A stay can have nights on both sides of the line if the rate changes, for example a weekend rate. Each night gets its own slab.</li></ul>
<h2>Food</h2>
<p>Restaurant food is taxed at <b>5%</b> without input tax credit. The exception is a restaurant inside a hotel where any room is priced above ₹7,500 a night (a "specified premises"): there, food is <b>18%</b> with input tax credit. Food posted to a guest's room bill keeps the restaurant's rate, not the room's.</p>
<h2>What the invoice must show</h2>
<ul class="ticks"><li>Your GSTIN and the guest's, if they give one (a company booking).</li><li>The SAC code: 996311 for rooms, 996331 for restaurant service.</li><li>CGST and SGST for a guest from your state, IGST when a registered company from another state is billed.</li><li>An invoice number in one continuous series per financial year.</li></ul>
<h2>Not registered for GST?</h2>
<p>Below the turnover limit you don't charge GST at all, and you give a <b>bill of supply</b> instead of a tax invoice.</p>
<h2>How Pahuna does it</h2>
<p>Pahuna picks the slab for each night from its price, puts the restaurant's rate on food, adds the SAC codes and keeps one invoice series. It makes a bill of supply when you aren't registered. The GSTR-1 helper and the Tally export are ready for your CA at month end.</p>` },
  { slug: 'form-c-guide', title: 'Form C for foreign guests: who, when and how', date: TODAY,
    description: 'A plain guide to Form C for hotels and homestays in India: which guests need it, the 24-hour deadline, the details to collect at check-in, and how to file it.',
    body: `<p>Every hotel, homestay and guest house in India that puts up a foreign national must report it on <b>Form C</b>. Here is what that means at the front desk.</p>
<h2>Who needs a Form C</h2>
<p>Every guest who is not an Indian citizen. That includes OCI cardholders and guests from Nepal and Bhutan; check the Bureau of Immigration's current rules for them. One form is filed per foreign guest, not per room.</p>
<h2>When</h2>
<p>Within <b>24 hours of the guest's arrival</b>. A late or missing Form C is one of the first things checked in an inspection.</p>
<h2>How</h2>
<p>Form C is filed online on the Bureau of Immigration's portal (indianfrro.gov.in), with the hotel's own registered login. The property registers there once, and the local FRRO/FRO approves it.</p>
<h2>What to collect at check-in</h2>
<ul class="ticks"><li>Passport: number, place and dates of issue and expiry, nationality, date of birth.</li><li>Visa: number, type, place and dates of issue and expiry.</li><li>Arrival in India: date, and place or port.</li><li>Where they came from and where they are going next, with dates.</li><li>Address and contact in their own country, and in India if any.</li><li>A photograph.</li></ul>
<h2>Tips</h2>
<ul class="ticks"><li>The passport's two machine-readable lines at the bottom hold most of the passport details. Reading them saves typing mistakes.</li><li>Keep a copy of the passport and visa pages, stored safely, for as long as the rules ask.</li><li>Set a reminder for the 24 hours. Busy evenings are when Form C gets forgotten.</li></ul>
<h2>How Pahuna helps</h2>
<p>Pahuna reads the passport's machine-readable lines at check-in. It shows Form C's fields in the portal's order with a copy button each, and counts down the 24 hours. The owner gets an alert for any Form C still pending. Passport images are stored encrypted. <a href="/form-c-software.html">More about Form C in Pahuna</a></p>` },
  { slug: 'restaurant-leaks', title: '7 ways money leaks out of a small restaurant, and how to stop them', date: TODAY,
    description: 'Unbilled KOTs, ₹0 bills, cancelled food, quiet discounts, cash shortages, waste and reprints: where small restaurants and dhabas lose money, and simple controls that stop it.',
    body: `<p>Most small restaurants don't lose money to one big theft. They lose it a plate at a time. Here are the seven leaks we see most often, and what stops each one.</p>
<h2>1. Food that went out but was never billed</h2>
<p>A KOT goes to the kitchen, the food is served, and the bill is never made, or is made for less. <b>Stop it:</b> every KOT belongs to an order. A daily report lists the KOTs that reached no bill by the end of the restaurant day, and the owner is alerted when food has waited 2 hours with no bill.</p>
<h2>2. Bills closed at ₹0</h2>
<p>"The guest is a friend of the owner." <b>Stop it:</b> every order closed at ₹0 after the kitchen had it shows on the owner's report, with who closed it and when.</p>
<h2>3. Cancellations after the kitchen started</h2>
<p>Cancelling a dish before the kitchen has it is normal. After, the food was made. <b>Stop it:</b> after the KOT, cancelling needs a reason, and (if the owner turns it on) a manager's PIN.</p>
<h2>4. Quiet discounts</h2>
<p><b>Stop it:</b> staff may give a small discount alone; anything bigger needs a manager's PIN. The owner gets an alert for discounts above a limit they set.</p>
<h2>5. Cash short at the end of the shift</h2>
<p><b>Stop it:</b> each cashier opens and closes their own shift. The system knows what the drawer should hold; the count at close shows the difference, and who it belongs to.</p>
<h2>6. Stock that disappears</h2>
<p><b>Stop it:</b> give each dish a recipe. What the dishes used, what was wasted (with a reason) and what the shelf really holds should add up. A count that keeps coming up short is worth a look.</p>
<h2>7. Reprinted bills and changed history</h2>
<p>A bill printed, paid in cash, then changed or reprinted for less. <b>Stop it:</b> bills can't be edited after they are issued, only credited with a credit note. Every reprint is counted. An audit log nobody can edit keeps the history.</p>
<h2>In Pahuna</h2>
<p>Pahuna has a control for each of these: the leak report, manager PINs, cash shifts, stock and recipes, credit notes, the day lock and an audit log nobody can edit. The owner gets alerts for the ones that matter today. <a href="/restaurant-billing-software.html">See restaurant billing</a></p>` },
];
for (const p of POSTS) PAGES.push({ path: `/blog/${p.slug}.html`, title: `${p.title} · Pahuna blog`, description: p.description,
  crumbs: [{ name: 'Blog', path: '/blog/' }, { name: p.title, path: `/blog/${p.slug}.html` }],
  schema: [{ '@context': 'https://schema.org', '@type': 'BlogPosting', headline: p.title, description: p.description, datePublished: p.date, dateModified: p.date,
    author: { '@type': 'Organization', name: 'Cynatech' }, publisher: { '@type': 'Organization', name: 'Cynatech' }, mainEntityOfPage: `${SITE}/blog/${p.slug}.html`, inLanguage: 'en-IN' }],
  body: `<article class="post"><div class="wrap narrow"><p class="kicker"><a href="/blog/">Blog</a> · <time datetime="${p.date}">24 November 2026</time></p><h1>${p.title}</h1>${p.body}</div></article>${cta}` });
PAGES.push({ path: '/blog/', file: '/blog/index.html', title: 'Pahuna blog: running a small hotel, homestay or restaurant in India',
  description: 'Plain guides for owners of small hotels, homestays, restaurants and dhabas: GST, Form C, the registers, and stopping money leaks.',
  crumbs: [{ name: 'Blog', path: '/blog/' }],
  body: `<section class="art-hero"><div class="wrap narrow"><p class="kicker">Blog</p><h1>Guides for small hotels and restaurants</h1><p class="lead">Plain answers to the questions owners ask us: GST, Form C, the registers, and keeping the money that is yours.</p></div></section>
<section class="art-sec"><div class="wrap narrow"><ul class="post-list">${POSTS.map(p => `<li><a href="/blog/${p.slug}.html"><b>${p.title}</b><span>${p.description}</span></a></li>`).join('')}</ul></div></section>${cta}` });

/* ------------------------------------------------------------------ video tour (bilingual) */
const STEPS = [
  ['desk', 'The front desk', 'फ्रंट डेस्क', 'Who is in, who arrives today, which rooms are ready.', 'कौन ठहरा है, आज कौन आ रहा है, कौन-सा कमरा तैयार है।'],
  ['bookings', 'Bookings', 'बुकिंग', 'Every booking in a calendar, with advances and holds.', 'हर बुकिंग कैलेंडर में, एडवांस और होल्ड के साथ।'],
  ['restaurant', 'The restaurant', 'रेस्टोरेंट', 'One tap opens a table. The KOT goes to the right kitchen.', 'एक टैप से टेबल खुलती है। KOT सही किचन में जाता है।'],
  ['kitchen', 'The kitchen screen', 'किचन स्क्रीन', 'Orders turn amber at 15 minutes and red at 25.', '15 मिनट पर ऑर्डर पीला, 25 पर लाल।'],
  ['housekeeping', 'Housekeeping', 'हाउसकीपिंग', 'A room marked clean on the phone is ready at the desk at once.', 'फ़ोन पर साफ़ हुआ कमरा उसी पल डेस्क पर तैयार।'],
  ['billing', 'Bills and GST', 'बिल और GST', 'The right GST, one bill at checkout, on WhatsApp or paper.', 'सही GST, चेक-आउट पर एक बिल, WhatsApp या काग़ज़ पर।'],
];
PAGES.push({ path: '/video.html', hi: true, title: 'Pahuna in 2 minutes: a tour of the screens',
  description: 'A two-minute tour of Pahuna: front desk, bookings, restaurant, kitchen screen, housekeeping and GST bills, in English and Hindi.',
  crumbs: [{ name: 'Video tour', path: '/video.html' }],
  body: `<section class="art-hero"><div class="wrap narrow"><p class="kicker" data-hi="वीडियो टूर">Video tour</p><h1 data-hi="2 मिनट में पहुना">Pahuna in 2 minutes</h1>
<p class="lead" data-hi="पहुना की असली स्क्रीनें, एक-एक करके। या ख़ुद चलाकर देखें: लाइव डेमो खोलें।">The real screens, one at a time. Or try it yourself: open the live demo.</p></div></section>
<section class="art-sec"><div class="wrap">
  <div class="vtour" data-vtour data-video="">
    <div class="vtour-stage">${STEPS.map(([img, en, hi, cen, chi], i) => `<figure class="vtour-slide${i ? '' : ' on'}"><picture><source type="image/webp" data-hi-srcset="/img/${img}-hi.webp" srcset="/img/${img}.webp"><img src="/img/${img}.webp" data-hi-src="/img/${img}-hi.webp" alt="${en}" data-hi-alt="${hi}" width="1366" height="768" loading="${i ? 'lazy' : 'eager'}"></picture>
      <figcaption><b data-hi="${hi}">${en}</b><span data-hi="${chi}">${cen}</span></figcaption></figure>`).join('')}</div>
    <div class="vtour-bar"><button type="button" class="vtour-play" data-vtour-play aria-label="Pause" data-hi-aria="रोकें">❚❚</button>
      <div class="vtour-dots" role="tablist">${STEPS.map(([, en], i) => `<button type="button" role="tab" aria-selected="${i ? 'false' : 'true'}" aria-label="${en}" data-vtour-go="${i}"><i></i></button>`).join('')}</div></div>
  </div>
  <p class="cta-row center"><a class="btn" href="/demo/?tour" data-hi="लाइव डेमो खोलें">Open the live demo</a> <a class="btn line" href="/#enquire" data-hi="कॉल बुक करें">Ask for a call</a></p>
</div></section>` });

/* ------------------------------------------------------------------ security & trust (bilingual) */
const T2 = (en, hi) => `<span data-hi="${esc(hi)}">${en}</span>`;
const trustItem = (en, hi, ben, bhi) => `<li><b data-hi="${esc(hi)}">${en}</b> <span data-hi="${esc(bhi)}">${ben}</span></li>`;
PAGES.push({ path: '/trust.html', hi: true, title: 'Security and trust · Pahuna by Cynatech',
  description: 'How Pahuna protects hotel and guest data: masked Aadhaar, encrypted passports, separate data for every hotel, nightly backups, audit logs, and your data always yours to export.',
  crumbs: [{ name: 'Security & trust', path: '/trust.html' }],
  body: `<section class="art-hero"><div class="wrap narrow"><p class="kicker" data-hi="सुरक्षा और भरोसा">Security &amp; trust</p><h1 data-hi="आपके मेहमानों का डेटा, सुरक्षित">Your guests' data, kept safe</h1>
<p class="lead" data-hi="होटल के पास लोगों की सबसे निजी जानकारी होती है: पहचान पत्र, फ़ोन नंबर, कौन कहाँ ठहरा। पहुना इसे कैसे सुरक्षित रखता है, साफ़ शब्दों में।">A hotel holds some of the most private things about people: their ID, their phone number, where they stayed. Here is how Pahuna protects it, in plain words.</p></div></section>
${sec(T2('Guest IDs', 'मेहमानों की पहचान'), `<ul class="ticks">
${trustItem('Aadhaar is never stored in full.', 'आधार कभी पूरा सेव नहीं होता।', 'Only XXXX XXXX 1234 is kept. The database itself refuses a full number.', 'सिर्फ़ XXXX XXXX 1234 रखा जाता है। डेटाबेस ख़ुद पूरा नंबर लेने से मना कर देता है।')}
${trustItem('Aadhaar QR checked.', 'आधार QR की जाँच।', 'When the QR is scanned, UIDAI\'s digital signature is checked, so a fake card shows up.', 'QR स्कैन होने पर UIDAI का डिजिटल हस्ताक्षर जाँचा जाता है, जिससे नक़ली कार्ड पकड़ में आता है।')}
${trustItem('Passports encrypted.', 'पासपोर्ट एन्क्रिप्टेड।', 'Passport and visa images are encrypted on disk with a key kept apart from the database. Every time someone opens an ID, it is logged.', 'पासपोर्ट और वीज़ा की तस्वीरें डिस्क पर एन्क्रिप्ट होती हैं, जिसकी चाबी डेटाबेस से अलग रहती है। कोई भी ID खोले, तो लॉग होता है।')}
${trustItem('Kept only as long as needed.', 'सिर्फ़ ज़रूरत तक।', 'ID images are removed after the period the hotel sets; the register entries the police need stay.', 'होटल की तय अवधि के बाद ID की तस्वीरें हटा दी जाती हैं; पुलिस को जो रजिस्टर चाहिए, वह रहता है।')}
</ul>`)}
${sec(T2('Every hotel\'s data is its own', 'हर होटल का डेटा सिर्फ़ उसका'), `<ul class="ticks">
${trustItem('Separated in the database.', 'डेटाबेस में अलग।', 'On the online edition, the database itself lets each hotel see only its own rows, so one hotel can never see another\'s data, even through a mistake in the app.', 'ऑनलाइन एडिशन में डेटाबेस ख़ुद हर होटल को सिर्फ़ उसकी अपनी लाइनें दिखाता है, इसलिए ऐप में ग़लती होने पर भी एक होटल दूसरे का डेटा नहीं देख सकता।')}
${trustItem('Or on your own PC.', 'या आपके अपने PC पर।', 'The offline edition keeps everything on the hotel\'s computer. Nothing leaves it except the licence check.', 'ऑफ़लाइन एडिशन सब कुछ होटल के कंप्यूटर पर रखता है। लाइसेंस जाँच के अलावा कुछ बाहर नहीं जाता।')}
${trustItem('Yours to take away.', 'ले जाना आपका हक़।', 'The owner can download all of the hotel\'s data at any time. If a plan ends, nothing is deleted: you can still view, print and export.', 'मालिक कभी भी होटल का सारा डेटा डाउनलोड कर सकता है। प्लान ख़त्म होने पर भी कुछ नहीं मिटता: देख, छाप और एक्सपोर्ट कर सकते हैं।')}
</ul>`)}
${sec(T2('Who can do what', 'कौन क्या कर सकता है'), `<ul class="ticks">
${trustItem('Each person their own login.', 'हर व्यक्ति का अपना लॉगिन।', 'Staff see only the screens their role needs. Passwords are stored as strong one-way hashes (Argon2), never as text.', 'स्टाफ़ को सिर्फ़ उनके काम की स्क्रीनें दिखती हैं। पासवर्ड मज़बूत एक-तरफ़ा हैश (Argon2) में रखे जाते हैं, कभी सीधे टेक्स्ट में नहीं।')}
${trustItem('A manager\'s PIN for what matters.', 'ज़रूरी कामों पर मैनेजर का PIN।', 'Big discounts, cancelling food the kitchen has, and room moves to a dearer room need a manager.', 'बड़ी छूट, किचन में पहुँचा खाना रद्द करना, और महँगे कमरे में बदलना: इनके लिए मैनेजर चाहिए।')}
${trustItem('An audit log nobody can edit.', 'ऐसा ऑडिट लॉग जिसे कोई बदल नहीं सकता।', 'Every change is logged, and each entry is chained to the one before, so a deleted or altered entry shows.', 'हर बदलाव लॉग होता है, और हर एंट्री पिछली से जुड़ी होती है, इसलिए मिटाई या बदली गई एंट्री पकड़ में आती है।')}
${trustItem('Closed days stay closed.', 'बंद दिन बंद रहते हैं।', 'After the night audit, that day\'s bills and payments can\'t be changed; corrections are made today, with a credit note.', 'नाइट ऑडिट के बाद उस दिन के बिल और भुगतान नहीं बदले जा सकते; सुधार आज, क्रेडिट नोट से होता है।')}
${trustItem('Cynatech\'s own access is limited too.', 'Cynatech की पहुँच भी सीमित।', 'Cynatech staff sign in with a password and a code from an authenticator app. They can look at a hotel\'s screens only in a support session the hotel can see, for at most an hour.', 'Cynatech स्टाफ़ पासवर्ड और ऑथेंटिकेटर ऐप के कोड से साइन इन करते हैं। वे होटल की स्क्रीन सिर्फ़ ऐसे सपोर्ट सेशन में देख सकते हैं जो होटल को दिखता है, ज़्यादा से ज़्यादा एक घंटे।')}
</ul>`)}
${sec(T2('Backups and connections', 'बैकअप और कनेक्शन'), `<ul class="ticks">
${trustItem('Always over HTTPS.', 'हमेशा HTTPS पर।', 'Every connection to the online edition and to Cynatech\'s servers is encrypted.', 'ऑनलाइन एडिशन और Cynatech के सर्वर से हर कनेक्शन एन्क्रिप्टेड है।')}
${trustItem('Offline edition: 14 nightly backups.', 'ऑफ़लाइन एडिशन: 14 रात के बैकअप।', 'Kept on the PC, plus a copy on a pen drive. A day missed while the PC was off is caught up when it starts.', 'PC पर, और एक कॉपी पेन ड्राइव पर। PC बंद रहने से छूटा दिन, चालू होते ही पूरा हो जाता है।')}
${trustItem('Online edition: nightly encrypted backups.', 'ऑनलाइन एडिशन: हर रात एन्क्रिप्टेड बैकअप।', 'Encrypted before they are written, with the key kept off the server.', 'लिखे जाने से पहले एन्क्रिप्ट, और चाबी सर्वर से बाहर।')}
</ul>`)}
${sec(T2('Report a problem', 'कोई समस्या बताएँ'), `<p data-hi="सुरक्षा से जुड़ी कोई कमज़ोरी मिली? support@cynatech.in पर लिखें, विषय में &quot;Security&quot; लिखकर। हम दो कामकाजी दिनों में जवाब देंगे और ठीक होने तक इसे गोपनीय रखेंगे।">Found a security weakness? Write to <a href="mailto:support@cynatech.in?subject=Security">support@cynatech.in</a> with "Security" in the subject. We reply within two working days and keep it private until it is fixed.</p>
<p data-hi="डेटा और आपके अधिकारों की पूरी जानकारी: &lt;a href='/privacy.html'&gt;प्राइवेसी पॉलिसी&lt;/a&gt;।">How we handle data and your rights: <a href="/privacy.html">privacy policy</a>.</p>`)}` });

/* ------------------------------------------------------------------ write */
for (const p of PAGES) {
  const file = join(root, p.file ?? p.path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, layout(p));
}
const urls = ['/', ...PAGES.map(p => p.path), '/privacy.html', '/terms.html'];
writeFileSync(join(root, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(u => `  <url><loc>${SITE}${u}</loc><lastmod>${TODAY}</lastmod></url>`).join('\n')}\n</urlset>\n`);
writeFileSync(join(root, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /demo/\nSitemap: ${SITE}/sitemap.xml\n`);
console.log(`Wrote ${PAGES.length} pages, sitemap.xml and robots.txt.`);
