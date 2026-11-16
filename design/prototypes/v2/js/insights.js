'use strict';
/* Pahuna prototype v2: Owner summary (the day at a glance + the last 30 days) and Reports (the product's report list,
   sections and columns: apps/web/src/owner, apps/web/src/reports). Demo data only; uses billing.js chart helpers. */

const soldOn = d => DATA.bookings.filter(b => b.ci <= d && b.co > d && (d <= 0 ? ['inhouse', 'out'].includes(b.status) : ['inhouse', 'confirmed', 'hold'].includes(b.status)));
const roomNetOn = d => sum(soldOn(d), b => b.rate);
const availRooms = () => ROOMS.length - Object.keys(DATA.ooo).length;
const payMode = m => /UPI/.test(m) ? 'UPI' : /Card/.test(m) ? 'Card' : /Cash/.test(m) ? 'Cash' : /OTA/.test(m) ? 'Bank' : null; // posted to room / company credit is not money in
const MODE_HI = {Cash:'नकद', UPI:'UPI', Card:'कार्ड', Bank:'बैंक'};
const modeName = m => L(m === 'Bank' ? 'Bank transfer' : m, MODE_HI[m]);

/* ---------- Owner summary ---------- */
const OV = {hover:null, table:false};
register('owner', {
  title: () => L('Owner summary', 'मालिक सारांश'),
  render(el){
    const states = ROOMS.map(r => roomState(r.no).s), occ = states.filter(s => s === 'occ' || s === 'dueout').length, peak = availRooms();
    const arrived = DATA.bookings.filter(b => b.ci === 0 && b.status === 'inhouse').length, expected = DATA.bookings.filter(b => b.ci === 0 && ['confirmed', 'hold'].includes(b.status)).length;
    const left = DATA.bookings.filter(b => b.co === 0 && b.status === 'out').length, toLeave = DATA.bookings.filter(b => b.co === 0 && b.status === 'inhouse').length;
    const today = DATA.bills.filter(b => b.day === 0), byMode = {};
    today.forEach(b => { const m = payMode(b.mode); if (m) byMode[m] = (byMode[m] || 0) + b.total; });
    const collected = sum(Object.values(byMode)), tax = sum(today, b => b.kind === 'rest' ? b.total * 5 / 105 : b.total - b.total / (1 + (b.lines[0]?.g || 12) / 100));
    const next7 = Array.from({length:7}, (_, i) => ({d:i + 1, n:new Set(soldOn(i + 1).map(b => b.room)).size}));
    const inHouse = DATA.bookings.filter(b => b.status === 'inhouse').sort((a, b) => a.room.localeCompare(b.room));
    // last 30 closed days (the night audit's numbers)
    const days = Array.from({length:30}, (_, i) => i - 30);
    const D = days.map(d => { const sold = soldOn(d).length, rr = roomNetOn(d), fb = restSalesOn(d) / 1.05; return {d, sold, occ:Math.round(sold / peak * 100), rr, fb, adr: sold ? rr / sold : 0}; });
    const totSold = sum(D, x => x.sold), totRR = sum(D, x => x.rr), totFB = sum(D, x => x.fb);
    const tile = (icon, l, v, s) => `<div class="kpi"><span class="l">${ic(icon, 'sm')}${l}</span><span class="v">${v}</span><span class="d muted ellip" style="display:block">${s}</span></div>`;
    el.innerHTML = `<div class="ownerv">
      <div class="kpis k4">
        ${tile('bed', L('Rooms occupied', 'भरे कमरे'), `${occ}/${peak}`, `${Math.round(occ / peak * 100)}%${ROOMS.length - peak ? ` · ${ROOMS.length - peak} ${L('out of order', 'ख़राब')}` : ''}`)}
        ${tile('in', L('Checked in today', 'आज चेक-इन'), arrived, L(`${expected} more expected`, `${expected} और आने हैं`))}
        ${tile('out', L('Checked out today', 'आज चेक-आउट'), left, L(`${toLeave} still to leave`, `${toLeave} जाने बाकी`))}
        ${tile('rupee', L('Collected today', 'आज मिला पैसा'), inr.format(collected), Object.entries(byMode).map(([m, v]) => `${modeName(m)} ${inr.format(v)}`).join(' · ') || '—')}
      </div>
      <div class="bgrid even">
        <div class="card"><div class="card-h"><h3>${L('Next 7 nights (rooms booked)', 'अगली 7 रातें (बुक कमरे)')}</h3></div>
          <div class="n7" role="img" aria-label="${next7.map(x => `${fDay(x.d)}: ${x.n}`).join(', ')}">${next7.map(x => `<div><span class="num xs b">${x.n}</span><i style="height:${Math.max(4, Math.min(1, x.n / peak) * 150)}px"></i><span class="xs muted">${dow(dateOf(x.d).getDay())}</span></div>`).join('')}</div></div>
        <div class="card"><div class="card-h" style="margin-bottom:4px"><h3>${L('Invoices today', 'आज के बिल')}</h3></div>
          <div class="num" style="font-size:28px;font-weight:800">${inr.format(sum(today, b => b.total))}</div><p class="small muted">${today.length} ${L('invoices', 'बिल')} · GST ${inr.format(tax)}</p>
          <ul class="list" style="margin-top:8px">${today.slice(0, 5).map(b => `<li><span class="num muted xs">${b.no}</span><span class="grow ellip">${esc(b.who)}</span><b class="num">${inr.format(b.total)}</b></li>`).join('')}</ul></div>
      </div>
      <div class="card pad0" style="margin-bottom:14px"><h3 style="padding:14px 16px 6px">${L(`In house (${inHouse.length})`, `होटल में (${inHouse.length})`)}</h3>
        <ul class="list ihl">${inHouse.map(b => `<li><b class="num" style="width:44px">${b.room}</b><span class="grow ellip">${esc(b.name)}</span>${b.co === 0 ? `<span class="small b" style="color:var(--due)">${L('Leaving today', 'आज जा रहे हैं')}</span>` : `<span class="small muted">${L(`until ${fDay(b.co)}`, `${fDay(b.co)} तक`)}</span>`}</li>`).join('')}</ul></div>
      <div class="row wrap" style="margin-bottom:8px"><h3 class="grow" style="font-size:17px">${L('Last 30 days', 'पिछले 30 दिन')}</h3>
        <button class="btn" data-act="owner:share">${ic('msg')}${L('Share yesterday on WhatsApp', 'कल का सार WhatsApp पर भेजें')}</button><button class="btn" data-act="owner:close">${ic('clock')}${L('Close the day now', 'दिन अभी बंद करें')}</button></div>
      <p class="small muted" style="margin:0 0 10px">${L(`Night audit done up to ${fDay(-1)} (the day ends at 3:00)`, `नाइट ऑडिट ${fDay(-1)} तक हो चुका (दिन 3:00 बजे ख़त्म होता है)`)} · ${L('summary sent to Mr. Negi', 'सार Mr. Negi को भेजा गया')}</p>
      <div class="kpis k4">
        <div class="kpi"><span class="l">${L('Occupancy', 'ऑक्यूपेंसी')}</span><span class="v">${Math.round(totSold / (peak * 30) * 100)}%</span></div>
        <div class="kpi" title="${L('average room rate per room sold', 'हर बिके कमरे का औसत किराया')}"><span class="l">ADR</span><span class="v">${inr.format(totRR / (totSold || 1))}</span><span class="d muted">${L('average room rate per room sold', 'हर बिके कमरे का औसत किराया')}</span></div>
        <div class="kpi"><span class="l">RevPAR</span><span class="v">${inr.format(totRR / (peak * 30))}</span><span class="d muted">${L('room revenue per available room', 'हर उपलब्ध कमरे पर आमदनी')}</span></div>
        <div class="kpi"><span class="l">${L('Revenue', 'आमदनी')}</span><span class="v">${inr.format(totRR + totFB)}</span><span class="d muted">${L('before GST', 'GST से पहले')}</span></div>
      </div>
      <div class="bgrid even">
        <div class="card"><div class="card-h" style="margin-bottom:4px"><h3>${L('Occupancy', 'ऑक्यूपेंसी')} <span class="muted xs" style="font-weight:500">${L('per night', 'हर रात')}</span></h3></div>${occLine(D)}</div>
        <div class="card"><div class="card-h" style="margin-bottom:4px"><h3>${L('Revenue', 'आमदनी')}</h3>${legend([['var(--series-1)', L('Rooms', 'कमरे')], ['var(--series-2)', L('Food', 'खाना')]])}</div>
          ${colChart(D.map(x => ({label:String(dateOf(x.d).getDate()), segs:[{v:x.rr, color:'var(--series-1)'}, {v:x.fb, color:'var(--series-2)'}], tip:`<b>${fLong(x.d)}</b><br>${L('Rooms', 'कमरे')}: ${inr.format(x.rr)}<br>${L('Food', 'खाना')}: ${inr.format(x.fb)}`})), {H:200})}</div>
      </div>
      <button class="btn sm" data-act="owner:table" aria-pressed="${OV.table}">${ic('table', 'sm')}${L('Show as a table', 'तालिका में दिखाएँ')}</button>
      ${OV.table ? `<div class="card pad0" style="overflow:auto;margin-top:10px"><table class="tbl"><thead><tr><th>${L('Day', 'दिन')}</th><th class="r">${L('Rooms sold', 'बिके कमरे')}</th><th class="r">${L('Occupancy', 'ऑक्यूपेंसी')}</th><th class="r">ADR</th><th class="r">${L('Rooms ₹', 'कमरे ₹')}</th><th class="r">${L('Food ₹', 'खाना ₹')}</th></tr></thead>
        <tbody>${D.slice().reverse().map(x => `<tr><td>${fLong(x.d)}</td><td class="r num">${x.sold}</td><td class="r num">${x.occ}%</td><td class="r num">${inr.format(x.adr)}</td><td class="r num">${inr.format(x.rr)}</td><td class="r num">${inr.format(x.fb)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    </div>`;
  },
  act(n){
    if (n === 'table') { OV.table = !OV.table; render(); }
    else if (n === 'share') toast(L('In Pahuna this opens WhatsApp with yesterday’s numbers, ready to send.', 'Pahuna में यह कल के आँकड़ों के साथ WhatsApp खोलता है।'));
    else if (n === 'close') toast(L('Nothing to close yet: the day ends at the audit hour.', 'अभी बंद करने को कुछ नहीं: दिन ऑडिट के समय ख़त्म होता है।'));
  }
});
function occLine(D){
  const W = 640, H = 200, pl = 40, pr = 8, pt = 10, pb = 26, iw = W - pl - pr, ih = H - pt - pb;
  const x = i => pl + i * iw / (D.length - 1), y = p => pt + ih - p / 100 * ih;
  let g = [0, 50, 100].map(p => `<line class="gl" x1="${pl}" x2="${W - pr}" y1="${y(p)}" y2="${y(p)}"/><text x="${pl - 6}" y="${y(p) + 4}" text-anchor="end">${p}%</text>`).join('');
  g += `<polyline points="${D.map((v, i) => `${x(i).toFixed(1)},${y(v.occ).toFixed(1)}`).join(' ')}" fill="none" stroke="var(--series-1)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  g += `<text x="${pl}" y="${H - 8}">${fDay(D[0].d)}</text><text x="${W - pr}" y="${H - 8}" text-anchor="end">${fDay(D.at(-1).d)}</text>`;
  g += D.map((v, i) => `<rect class="hit" x="${x(i) - iw / D.length / 2}" y="${pt}" width="${iw / D.length}" height="${ih}" data-tip="${esc(`<b>${fLong(v.d)}</b><br>${v.occ}% (${v.sold}/${availRooms()})`)}"/>`).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${L('Occupancy by day', 'रोज़ की ऑक्यूपेंसी')}">${g}</svg>`;
}

/* ---------- Reports ---------- */
const RP_SECTIONS = [['money', 'Money', 'पैसा'], ['gst', 'GST', 'GST'], ['rooms', 'Rooms', 'कमरे'], ['restaurant', 'Restaurant', 'रेस्टोरेंट'], ['people', 'Staff', 'स्टाफ़']];
const RP = [
  ['collection', 'money', 'rng', 'Daily collection', 'रोज़ की वसूली', 'Money received by mode and by person, rooms and restaurant together. Refunds count as money out.', 'मोड और व्यक्ति के हिसाब से आया पैसा, कमरे और रेस्टोरेंट साथ। रिफ़ंड घटकर दिखते हैं।'],
  ['outstanding', 'money', 'none', 'Outstanding', 'बकाया', 'What guests in house owe if they leave today, and what companies owe, by age.', 'अंदर ठहरे मेहमानों का आज तक का बकाया, और कंपनियों का बकाया, कितना पुराना है।'],
  ['advances', 'money', 'none', 'Advances held', 'जमा एडवांस', 'Deposits taken for future bookings and from guests in house.', 'आने वाली बुकिंग और ठहरे मेहमानों से लिया एडवांस।', 'rooms'],
  ['exceptions', 'money', 'rng', 'Discounts, voids, credit notes', 'छूट, रद्द, क्रेडिट नोट', 'Who did it, who approved it, and why. The same entries as the leak report.', 'किसने किया, किसने मंज़ूर किया, और क्यों। लीक रिपोर्ट वाली ही एंट्री।'],
  ['gst_register', 'gst', 'rng', 'GST sales register', 'GST बिक्री रजिस्टर', 'Every invoice and credit note, with a tax summary by rate.', 'हर इनवॉइस और क्रेडिट नोट, दर के हिसाब से टैक्स का सार।'],
  ['gstr1', 'gst', 'rng', 'GSTR-1 helper', 'GSTR-1 सहायक', 'B2B, B2CS, credit notes, HSN/SAC summary and documents issued, for your CA.', 'B2B, B2CS, क्रेडिट नोट, HSN/SAC सार और जारी दस्तावेज़, आपके CA के लिए।'],
  ['occupancy', 'rooms', 'rng', 'Occupancy & revenue', 'ऑक्यूपेंसी और आमदनी', 'Rooms sold, occupancy, room revenue, ADR and RevPAR by day and by room type.', 'रोज़ और कमरे के प्रकार के हिसाब से बिके कमरे, ऑक्यूपेंसी, आमदनी, ADR, RevPAR।', 'rooms'],
  ['frontdesk', 'rooms', 'date', 'Arrivals, departures, in house', 'आगमन, प्रस्थान, अंदर ठहरे', 'The front desk’s lists for one day, ready to print.', 'एक दिन की फ़्रंट डेस्क सूची, प्रिंट के लिए तैयार।', 'rooms'],
  ['bookings', 'rooms', 'rng', 'Bookings by source', 'स्रोत के हिसाब से बुकिंग', 'Where bookings come from, and what cancellations and no-shows cost.', 'बुकिंग कहाँ से आईं, और रद्द व नो-शो से कितना नुक़सान हुआ।', 'rooms'],
  ['guests', 'rooms', 'rng', 'Guests', 'मेहमान', 'Indian and foreign guests, where they come from, who comes back.', 'भारतीय और विदेशी मेहमान, कहाँ से आए, कौन दोबारा आया।', 'rooms'],
  ['housekeeping', 'rooms', 'rng', 'Housekeeping', 'हाउसकीपिंग', 'Rooms cleaned per person and how long they take; rooms out of order.', 'हर व्यक्ति ने कितने कमरे साफ़ किए, कितना समय लगा; ख़राब कमरे।', 'rooms'],
  ['items', 'restaurant', 'rng', 'Item-wise sales', 'आइटम के हिसाब से बिक्री', 'Quantity and amount by item, category and outlet; sales by hour; settlement by mode.', 'आइटम, कैटेगरी और आउटलेट के हिसाब से; घंटेवार बिक्री; मोड के हिसाब से भुगतान।', 'rest'],
  ['kot', 'restaurant', 'rng', 'KOT cancellations & prep time', 'KOT रद्द और बनने का समय', 'Food cancelled after the KOT, with reason and approver; how long the kitchen takes.', 'KOT के बाद रद्द खाना, कारण और मंज़ूरी सहित; किचन को कितना समय लगता है।', 'rest'],
  ['captains', 'restaurant', 'rng', 'Captains & tables', 'कैप्टन और टेबल', 'Sales per captain or waiter, and how often each table turns.', 'हर कैप्टन/वेटर की बिक्री, और हर टेबल कितनी बार भरी।', 'rest'],
  ['activity', 'people', 'rng', 'Staff activity', 'स्टाफ़ की गतिविधि', 'Who did what and when, from the audit log. Read-only; ID numbers masked.', 'किसने क्या कब किया, ऑडिट लॉग से। सिर्फ़ देखने के लिए; ID नंबर छिपे।']
].map(([key, section, period, en, hi, den, dhi, mod]) => ({key, section, period, en, hi, den, dhi, mod}));
const RP_PRESETS = [['today', 'Today', 'आज', [0, 0]], ['yesterday', 'Yesterday', 'कल', [-1, -1]], ['this_month', 'This month', 'इस महीने', [-29, 0]], ['last_month', 'Last month', 'पिछले महीने', [-60, -30]]];
const RV2 = {key:'collection', preset:'this_month'};
const DESK_PEOPLE = ['Ramesh Thapa', 'Pooja Negi', 'Mr. Negi'];
const rpLocked = r => r.mod && !has(r.mod);
const money = v => inr.format(Math.round(v));

/** One report's tables: [{title, cols:[[label, numeric?]], rows:[[cells]], total:[cells]|null, note}] */
function reportTables(k, r){
  const inR = d => d >= r[0] && d <= r[1], bills = DATA.bills.filter(b => inR(b.day));
  const T = (title, cols, rows, total = null, note = '') => ({title, cols, rows, total, note});
  const N = s => [s, true], X = s => [s, false];
  if (k === 'collection') {
    const modes = ['Cash', 'UPI', 'Card', 'Bank'], by = {}, per = {};
    bills.forEach(b => { const m = payMode(b.mode); if (!m) return; (by[m] ||= {rooms:0, rest:0})[b.kind === 'room' ? 'rooms' : 'rest'] += b.total;
      const who = b.kind === 'rest' ? b.waiter : DESK_PEOPLE[hashOf(b.no) % 3]; (per[who] ||= {Cash:0, UPI:0, Card:0, Bank:0})[m] += b.total; });
    const mr = modes.filter(m => by[m]).map(m => [modeName(m), money(by[m].rooms), money(by[m].rest), money(by[m].rooms + by[m].rest)]);
    const tot = f => sum(modes.filter(m => by[m]), f);
    return [T(L('By mode', 'मोड के हिसाब से'), [X(L('Mode', 'मोड')), N(L('Rooms', 'कमरे')), N(L('Restaurant', 'रेस्टोरेंट')), N(L('Total', 'कुल'))], mr, [L('Total', 'कुल'), money(tot(m => by[m].rooms)), money(tot(m => by[m].rest)), money(tot(m => by[m].rooms + by[m].rest))]),
      T(L('By person', 'व्यक्ति के हिसाब से'), [X(L('Person', 'व्यक्ति')), ...modes.map(m => N(modeName(m))), N(L('Total', 'कुल'))], Object.entries(per).sort().map(([p, v]) => [p, ...modes.map(m => money(v[m])), money(sum(modes, m => v[m]))]))];
  }
  if (k === 'outstanding') {
    const ih = DATA.bookings.filter(b => b.status === 'inhouse').map(b => ({b, f:folioOf(b)}));
    const due = DATA.bills.filter(b => b.status === 'due');
    return [T(L('Guests in house', 'अंदर ठहरे मेहमान'), [X(L('Room', 'कमरा')), X(L('Guest', 'मेहमान')), X(L('Arrival', 'आगमन')), X(L('Departure', 'प्रस्थान')), N(L('Bill so far', 'अब तक का बिल')), N(L('Paid', 'भुगतान')), N(L('Balance', 'बकाया'))],
      ih.map(({b, f}) => [b.room, b.name, fDay(b.ci), fDay(b.co), money(f.total), money(f.paid), money(f.bal)]), [L('Total', 'कुल'), '', '', '', money(sum(ih, x => x.f.total)), money(sum(ih, x => x.f.paid)), money(sum(ih, x => x.f.bal))], L('With GST, as if each guest left today.', 'GST सहित, जैसे हर मेहमान आज जा रहा हो।')),
      T(L('Companies (city ledger) by age', 'कंपनियाँ (सिटी लेजर), उम्र के हिसाब से'), [X(L('Company', 'कंपनी')), X('GSTIN'), N(L('0–30 days', '0–30 दिन')), N(L('31–60 days', '31–60 दिन')), N(L('Owed', 'बकाया'))],
      due.length ? [[`${due[0].who.split(' ')[1] || 'Uttam'} Infra Pvt Ltd`, due[0].gstin, money(sum(due, b => b.day > -30 ? b.total : 0)), money(sum(due, b => b.day <= -30 ? b.total : 0)), money(sum(due, b => b.total))]] : [])];
  }
  if (k === 'advances') {
    const fut = DATA.bookings.filter(b => b.ci > 0 && b.paid > 0).slice(0, 40);
    return [T(L('Future bookings', 'आने वाली बुकिंग'), [X(L('Ref.', 'संदर्भ')), X(L('Guest', 'मेहमान')), X(L('Arrival', 'आगमन')), X(L('Source', 'स्रोत')), N(L('Held', 'जमा'))], fut.map(b => [b.ref, b.name, fDay(b.ci), b.src, money(b.paid)]), [L('Total', 'कुल'), '', '', '', money(sum(fut, b => b.paid))])];
  }
  if (k === 'exceptions') {
    const d = bills.filter(b => b.disc > 0);
    return [T(L('Discounts', 'छूट'), [X(L('When', 'कब')), X(L('Ref.', 'संदर्भ')), X(L('For', 'किसका')), N(L('Amount', 'राशि')), X(L('By', 'किसने')), X(L('Approved by', 'मंज़ूरी')), X(L('Reason', 'कारण'))],
      d.map(b => [`${fDay(b.day)} ${b.time}`, b.no, b.who, money(b.disc), b.waiter || 'Ramesh Thapa', 'Pooja Negi', [L('Regular guest', 'नियमित मेहमान'), L('Food was late', 'खाना देर से आया'), L('Owner’s friend', 'मालिक के परिचित')][hashOf(b.no) % 3]]), [L('Total', 'कुल'), '', '', money(sum(d, b => b.disc)), '', '', ''])];
  }
  if (k === 'gst_register') {
    const rate = b => b.kind === 'rest' ? 5 : b.lines[0].g, taxable = b => b.total / (1 + rate(b) / 100);
    const rows = bills.slice(0, 200).map(b => [b.no, fDay(b.day), b.who, b.gstin || '', `${rate(b)}%`, money(taxable(b)), money((b.total - taxable(b)) / 2), money((b.total - taxable(b)) / 2), money(b.total)]);
    const rates = [...new Set(bills.map(rate))].sort((a, b) => a - b);
    return [T(L('Sales register', 'बिक्री रजिस्टर'), [X(L('Number', 'नंबर')), X(L('Date', 'तारीख़')), X(L('Customer', 'ग्राहक')), X('GSTIN'), N(L('Rate %', 'दर %')), N(L('Taxable value', 'कर योग्य मूल्य')), N('CGST'), N('SGST'), N(L('Invoice value', 'बिल राशि'))], rows,
      [L('Total', 'कुल'), '', '', '', '', money(sum(bills, taxable)), money(sum(bills, b => (b.total - taxable(b)) / 2)), money(sum(bills, b => (b.total - taxable(b)) / 2)), money(sum(bills, b => b.total))], bills.length > 200 ? L(`Showing the first 200 rows; the totals cover all ${bills.length}.`, `पहली 200 पंक्तियाँ; कुल सभी ${bills.length} का है।`) : ''),
      T(L('Tax summary by rate', 'दर के हिसाब से टैक्स'), [N(L('Rate %', 'दर %')), N(L('Documents', 'दस्तावेज़')), N(L('Taxable value', 'कर योग्य मूल्य')), N('CGST'), N('SGST')], rates.map(g => { const l = bills.filter(b => rate(b) === g); return [`${g}%`, String(l.length), money(sum(l, taxable)), money(sum(l, b => (b.total - taxable(b)) / 2)), money(sum(l, b => (b.total - taxable(b)) / 2))]; }))];
  }
  if (k === 'occupancy') {
    const days = span([Math.max(r[0], -60), Math.min(r[1], 0)]), av = availRooms();
    const rows = days.map(d => { const s = soldOn(d).length, rv = roomNetOn(d); return [fLong(d), String(av), String(s), `${Math.round(s / av * 100)}%`, money(rv), money(s ? rv / s : 0), money(rv / av)]; });
    const S2 = sum(days, d => soldOn(d).length), RV3 = sum(days, roomNetOn);
    const types = Object.keys(RT).map(k2 => { const rooms = ROOMS.filter(x => x.type === k2).length, sl = sum(days, d => soldOn(d).filter(b => ROOMS.find(x => x.no === b.room).type === k2).length), rv = sum(days, d => sum(soldOn(d).filter(b => ROOMS.find(x => x.no === b.room).type === k2), b => b.rate));
      return [rtName(k2), String(rooms * days.length), String(sl), `${Math.round(sl / (rooms * days.length) * 100)}%`, money(rv), money(sl ? rv / sl : 0)]; });
    return [T(L('By day', 'दिन के हिसाब से'), [X(L('Day', 'दिन')), N(L('Available', 'उपलब्ध')), N(L('Sold', 'बिके')), N(L('Occupancy', 'ऑक्यूपेंसी')), N(L('Room revenue', 'कमरों की आय')), N('ADR'), N('RevPAR')], rows,
      [L('Total', 'कुल'), String(av * days.length), String(S2), `${Math.round(S2 / (av * days.length) * 100)}%`, money(RV3), money(S2 ? RV3 / S2 : 0), money(RV3 / (av * days.length))], L('Before GST.', 'GST से पहले।')),
      T(L('By room type', 'कमरे के प्रकार के हिसाब से'), [X(L('Type', 'प्रकार')), N(L('Available', 'उपलब्ध')), N(L('Sold', 'बिके')), N(L('Occupancy', 'ऑक्यूपेंसी')), N(L('Room revenue', 'कमरों की आय')), N('ADR')], types)];
  }
  if (k === 'frontdesk') {
    const d = r[0], cols = [X(L('Room', 'कमरा')), X(L('Guest', 'मेहमान')), X(L('Phone', 'फ़ोन')), N(L('Guests', 'मेहमान')), X(L('Plan', 'प्लान')), X(L('Status', 'स्थिति'))];
    const row = b => [b.room, b.name, `XXXXXX${b.phone.slice(-4)}`, String(b.pax), L(...PLAN[b.plan]), L(...(STAY_STATUS[b.status] || ['', '']))];
    return [T(L('Arrivals', 'आगमन'), cols, DATA.bookings.filter(b => b.ci === d).map(row)), T(L('Departures', 'प्रस्थान'), cols, DATA.bookings.filter(b => b.co === d).map(row)),
      T(L('Guests in house', 'अंदर ठहरे मेहमान'), cols, DATA.bookings.filter(b => b.ci < d && b.co > d && b.status !== 'hold').map(row))];
  }
  if (k === 'bookings') {
    const bk = DATA.bookings.filter(b => inR(b.ci)), src = {};
    bk.forEach(b => { const s = src[b.src] ||= {n:0, nights:0, rev:0}; s.n++; s.nights += b.co - b.ci; s.rev += b.rate * (b.co - b.ci); });
    const tot = sum(Object.values(src), s => s.rev);
    return [T(L('By source', 'स्रोत के हिसाब से'), [X(L('Source', 'स्रोत')), N(L('Bookings', 'बुकिंग')), N(L('Nights', 'रातें')), N(L('Room revenue', 'कमरों की आय')), N(L('Share', 'हिस्सा'))],
      Object.entries(src).sort((a, b) => b[1].rev - a[1].rev).map(([s, v]) => [s, String(v.n), String(v.nights), money(v.rev), `${Math.round(v.rev / (tot || 1) * 100)}%`]), [L('Total', 'कुल'), String(bk.length), String(sum(bk, b => b.co - b.ci)), money(tot), '100%'], L('By arrival date in this demo. Value is before GST.', 'इस डेमो में आगमन की तारीख़ से। राशि GST से पहले।'))];
  }
  if (k === 'guests') {
    const gs = DATA.guests.filter(g => g.stays.some(s => inR(s.ci) && s.ci <= 0)), ind = gs.filter(g => !g.foreign), cities = {};
    ind.forEach(g => { cities[g.city] = (cities[g.city] || 0) + 1; });
    return [T(L('Indian and foreign', 'भारतीय और विदेशी'), [X(L('Kind', 'प्रकार')), N(L('Guests', 'मेहमान')), N(L('Stays', 'ठहराव'))], [[L('Indian', 'भारतीय'), String(ind.length), String(sum(ind, g => g.stays.filter(s => inR(s.ci)).length))], [L('Foreign', 'विदेशी'), String(gs.length - ind.length), String(sum(gs.filter(g => g.foreign), g => g.stays.filter(s => inR(s.ci)).length))]]),
      T(L('Indian guests by city', 'शहर के हिसाब से भारतीय मेहमान'), [X(L('City', 'शहर')), N(L('Guests', 'मेहमान'))], Object.entries(cities).sort((a, b) => b[1] - a[1]).map(([c, n]) => [c, String(n)]), null, L('Pahuna keeps the city, not the state, of each guest.', 'Pahuna हर मेहमान का शहर रखता है, राज्य नहीं।')),
      T(L('Repeat guests', 'दोबारा आए मेहमान'), [X(L('Name', 'नाम')), X(L('Phone', 'फ़ोन')), N(L('Visits', 'बार')), X(L('First visit', 'पहली बार')), X(L('Last visit', 'आख़िरी बार'))], DATA.guests.filter(g => g.stays.length > 1).slice(0, 30).map(g => [g.name, `XXXXXX${g.phone.slice(-4)}`, String(g.stays.length), fDay(g.stays.at(-1).ci), fDay(g.stays[0].ci)]))];
  }
  if (k === 'housekeeping') {
    const nd = r[1] - r[0] + 1;
    return [T(L('By housekeeper', 'हाउसकीपर के हिसाब से'), [X(L('Person', 'व्यक्ति')), N(L('Rooms cleaned', 'साफ़ कमरे')), N(L('Daily service', 'रोज़ की सफ़ाई')), N(L('Average (min)', 'औसत (मिनट)')), N(L('Longest', 'सबसे लंबा')), N(L('Failed inspection', 'जाँच में फ़ेल'))],
      HKS.map((h, i) => { const s = hashOf(h.id); return [h.n, String(Math.round(nd * (2.2 + (s % 9) / 10))), String(Math.round(nd * (1 + (s % 5) / 10))), String(22 + s % 9), String(38 + s % 15), String(Math.floor(nd / 12) + (i === 2 ? 1 : 0))]; })),
      T(L('Rooms out of order', 'ख़राब कमरे'), [X(L('Room', 'कमरा')), X(L('Reason', 'कारण')), N(L('Days', 'दिन'))], Object.entries(DATA.ooo).map(([no, why]) => [no, why, '1']))];
  }
  if (k === 'items' || k === 'captains') {
    const rb = bills.filter(b => b.kind === 'rest');
    if (k === 'captains') {
      const by = {}; rb.forEach(b => { const w = by[b.waiter || 'Sunil'] ||= {n:0, g:0, d:0}; w.n++; w.g += b.sub; w.d += b.disc; });
      return [T(L('By captain / waiter', 'कैप्टन / वेटर के हिसाब से'), [X(L('Person', 'व्यक्ति')), N(L('Orders', 'ऑर्डर')), N(L('Gross', 'कुल')), N(L('Discount', 'छूट')), N(L('Net', 'शुद्ध'))],
        Object.entries(by).map(([p, v]) => [p, String(v.n), money(v.g), money(v.d), money(v.g - v.d)]), [L('Total', 'कुल'), String(rb.length), money(sum(rb, b => b.sub)), money(sum(rb, b => b.disc)), money(sum(rb, b => b.sub - b.disc))], L('Before GST.', 'GST से पहले।'))];
    }
    const it = {}, cat = {};
    rb.forEach(b => b.items.forEach(l => { const m = itemById(l.id), a = m.price * l.q; (it[m.id] ||= {m, q:0, a:0}); it[m.id].q += l.q; it[m.id].a += a; (cat[m.cat] ||= {q:0, a:0}); cat[m.cat].q += l.q; cat[m.cat].a += a; }));
    const list = Object.values(it).sort((a, b) => b.a - a.a);
    return [T(L('By item', 'आइटम के हिसाब से'), [X(L('Item', 'आइटम')), X(L('Category', 'कैटेगरी')), N(L('Qty', 'मात्रा')), N(L('Amount', 'राशि'))], list.map(x => [itemName(x.m), x.m.cat, String(x.q), money(x.a)]), [L('Total', 'कुल'), '', String(sum(list, x => x.q)), money(sum(list, x => x.a))], L('Before the bill’s discount and GST.', 'बिल की छूट और GST से पहले।')),
      T(L('By category', 'कैटेगरी के हिसाब से'), [X(L('Category', 'कैटेगरी')), N(L('Qty', 'मात्रा')), N(L('Amount', 'राशि'))], Object.entries(cat).sort((a, b) => b[1].a - a[1].a).map(([c, v]) => [c, String(v.q), money(v.a)]))];
  }
  return null; // gstr1, kot, activity: not filled in the demo
}
register('reports', {
  title: () => L('Reports', 'रिपोर्ट'),
  render(el){
    const info = RP.find(x => x.key === RV2.key), locked = rpLocked(info);
    const r = info.period === 'none' ? [0, 0] : info.period === 'date' ? (RV2.preset === 'yesterday' ? [-1, -1] : [0, 0]) : RP_PRESETS.find(p => p[0] === RV2.preset)[3];
    const tables = locked ? null : reportTables(info.key, r);
    const period = info.period === 'none' ? L(`As of ${fLong(0)}`, `${fLong(0)} की स्थिति`) : r[0] === r[1] ? fLong(r[0]) : `${fDay(r[0])} – ${fDay(r[1])}`;
    el.innerHTML = `<div class="repgrid">
      <nav class="card repnav" aria-label="${L('Reports', 'रिपोर्ट')}">${RP_SECTIONS.map(([s, en, hi]) => `<p class="nav-h2">${L(en, hi)}</p>${RP.filter(x => x.section === s).map(x =>
        `<button data-act="reports:pick" data-v="${x.key}" aria-current="${x.key === info.key ? 'page' : 'false'}" class="${rpLocked(x) ? 'locked' : ''}" title="${rpLocked(x) ? L('Not in your plan. Ask Cynatech to add it.', 'आपके प्लान में नहीं है।') : ''}"><span class="grow">${L(x.en, x.hi)}</span>${rpLocked(x) ? ic('lock', 'sm') : ''}</button>`).join('')}`).join('')}</nav>
      <section style="min-width:0">
        <select class="inp repsel" data-in="reports:pick" aria-label="${L('Report', 'रिपोर्ट')}">${RP_SECTIONS.map(([s, en, hi]) => `<optgroup label="${L(en, hi)}">${RP.filter(x => x.section === s).map(x => `<option value="${x.key}" ${x.key === info.key ? 'selected' : ''}>${L(x.en, x.hi)}</option>`).join('')}</optgroup>`).join('')}</select>
        <h2 style="font-size:20px">${L(info.en, info.hi)}</h2><p class="small muted" style="margin:2px 0 12px">${L(info.den, info.dhi)}</p>
        ${locked ? `<div class="card empty">${ic('lock', 'lg')}<p>${L('Not in your plan. Ask Cynatech to add it.', 'आपके प्लान में नहीं है। Cynatech से जुड़वाएँ।')}</p></div>` : `
        <div class="toolbar">${info.period === 'none' ? `<span class="small muted">${period}</span>` : `<div class="seg" role="group" aria-label="${L('Dates', 'तारीख़')}">${(info.period === 'date' ? RP_PRESETS.slice(0, 2) : RP_PRESETS).map(([k, en, hi]) => `<button data-act="reports:preset" data-v="${k}" aria-pressed="${RV2.preset === k || (info.period === 'date' && k === 'today' && RV2.preset !== 'yesterday')}">${L(en, hi)}</button>`).join('')}</div><span class="small muted">${period}</span>`}
          <span class="grow"></span><button class="btn" data-act="reports:csv">${ic('download')}CSV</button><button class="btn primary" data-act="reports:print" ${tables ? '' : 'disabled'}>${ic('print')}${L('Print', 'प्रिंट')}</button></div>
        ${tables ? tables.map(rpTable).join('') : `<div class="card empty">${ic('report', 'lg')}<p>${L('This report is in Pahuna, but the demo has no sample data for it.', 'यह रिपोर्ट Pahuna में है, पर डेमो में इसका नमूना डेटा नहीं है।')}</p></div>`}`}
      </section></div>`;
  },
  act(n, el){
    if (n === 'pick') RV2.key = el.dataset.v;
    else if (n === 'preset') RV2.preset = el.dataset.v;
    else if (n === 'csv') { toast(L('In Pahuna this downloads each table as CSV for Excel.', 'Pahuna में यह हर तालिका Excel के लिए CSV में डाउनलोड करता है।')); return; }
    else if (n === 'print') { const info = RP.find(x => x.key === RV2.key), r = info.period === 'none' ? [0, 0] : info.period === 'date' ? (RV2.preset === 'yesterday' ? [-1, -1] : [0, 0]) : RP_PRESETS.find(p => p[0] === RV2.preset)[3];
      printDoc(`<div class="paper a4"><h2>${L(info.en, info.hi)}</h2><p class="muted" style="margin:2px 0 12px">${esc(HOTEL.n)} · ${r[0] === r[1] ? fLong(r[0]) : `${fDay(r[0])} – ${fDay(r[1])}`} · ${L('Printed', 'प्रिंट')} ${fLong(0)}</p>${reportTables(info.key, r).map(t2 => `<h3 style="margin:14px 0 6px">${esc(t2.title)}</h3>${rpTableHTML(t2)}`).join('')}</div>`, 'a4'); return; }
    render();
  },
  input(n, el){ if (n === 'pick') { RV2.key = el.value; render(); } }
});
const rpTableHTML = t2 => `<table class="tbl"><thead><tr>${t2.cols.map(([c, num]) => `<th class="${num ? 'r' : ''}">${esc(c)}</th>`).join('')}</tr></thead><tbody>
  ${t2.rows.length ? t2.rows.map(row => `<tr>${row.map((c, i) => `<td class="${t2.cols[i][1] ? 'r num' : ''}">${esc(c)}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${t2.cols.length}" class="empty">${L('Nothing in these dates.', 'इन तारीख़ों में कुछ नहीं।')}</td></tr>`}
  ${t2.total && t2.rows.length ? `<tr class="tot">${t2.total.map((c, i) => `<td class="${t2.cols[i][1] ? 'r num' : ''}"><b>${esc(c)}</b></td>`).join('')}</tr>` : ''}</tbody></table>`;
const rpTable = t2 => `<div class="card pad0 reptable"><div class="card-h" style="padding:12px 14px 0"><h3>${esc(t2.title)}</h3><span class="xs muted">${t2.rows.length}</span></div>
  ${t2.note ? `<p class="xs muted" style="margin:4px 14px 8px">${esc(t2.note)}</p>` : ''}<div style="overflow:auto;max-height:520px">${rpTableHTML(t2)}</div></div>`;
