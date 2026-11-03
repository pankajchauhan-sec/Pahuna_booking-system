'use strict';
/* Pahuna prototype v2: printable documents (A4 tax invoice, 80 mm thermal bill) and the shared preview window. */

function words(n){
  n = Math.round(n);
  const a = ['','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'];
  const b = ['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
  const two = x => x < 20 ? a[x] : b[Math.floor(x / 10)] + (x % 10 ? ' ' + a[x % 10] : '');
  const three = x => (x >= 100 ? a[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' : '') : '') + (x % 100 ? two(x % 100) : '');
  if (n === 0) return 'Zero';
  const cr = Math.floor(n / 1e7), lk = Math.floor(n / 1e5) % 100, th = Math.floor(n / 1000) % 100, rest = n % 1000;
  return [cr && two(cr) + ' Crore', lk && two(lk) + ' Lakh', th && two(th) + ' Thousand', rest && three(rest)].filter(Boolean).join(' ');
}
const paperHead = (title, no, day, extra = '') => `
  <div style="display:flex;justify-content:space-between;gap:20px;align-items:flex-start">
    <div style="display:flex;gap:14px;align-items:flex-start">${HOTEL.logo ? `<img src="${HOTEL.logo}" alt="" style="height:56px;max-width:120px;object-fit:contain">` : ''}<div><h2>${esc(HOTEL.n)}</h2><div class="muted">${esc(HOTEL.a)}<br>${HOTEL.g ? 'GSTIN ' + HOTEL.g + ' · ' : ''}${esc(HOTEL.ph)}</div></div></div>
    <div style="text-align:right"><div style="font-size:16px;font-weight:800">${title}</div><div class="num" style="font-weight:700">${no}</div><div class="muted">${fNum(day)}</div>${extra}</div>
  </div>`;

/* A4 tax invoice for a room folio (also used for restaurant bills when A4 is chosen). */
function docA4(bill){
  const isRoom = bill.kind === 'room';
  const lines = isRoom ? bill.lines : bill.items.map(l => { const it = itemById(l.id); return {d:it.n, sac:'996331', qty:l.q, rate:it.price, amt:it.price * l.q, g:5}; });
  if (!isRoom && bill.disc) lines.push({d:'Discount', sac:'', qty:1, rate:-bill.disc, amt:-bill.disc, g:5});
  const taxable = sum(lines, l => l.amt), cg = sum(lines, l => l.amt * l.g / 200), total = taxable + 2 * cg, ro = bill.total - total;
  const rows = lines.map(l => `<tr><td>${esc(l.d)}${isRoom && l.sac === '996311' ? `<div class="muted">${l.qty} night${l.qty > 1 ? 's' : ''} × ${inr.format(l.rate)}</div>` : !isRoom && l.qty > 1 ? `<div class="muted">${l.qty} × ${inr.format(l.rate)}</div>` : ''}</td><td>${l.sac}</td><td class="r">${inr2.format(l.amt)}</td><td class="r">${l.g / 2}%<br>${inr2.format(l.amt * l.g / 200)}</td><td class="r">${l.g / 2}%<br>${inr2.format(l.amt * l.g / 200)}</td><td class="r">${inr2.format(l.amt * (1 + l.g / 100))}</td></tr>`).join('');
  return `<div class="paper a4">
    ${paperHead('Tax invoice', bill.no, bill.day, bill.status === 'paid' ? '<div style="margin-top:8px"><span class="stamp">PAID</span></div>' : '')}
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:22px 0 14px;padding:12px 0;border-top:1px solid #e1e5e2;border-bottom:1px solid #e1e5e2">
      <div><div class="muted">Billed to</div><b style="font-size:14px">${esc(bill.who)}</b>${bill.gstin ? `<div>GSTIN ${bill.gstin}</div><div class="muted">Delhi (07). Place of supply: Uttarakhand (05)</div>` : ''}</div>
      <div><div class="muted">${isRoom ? 'Stay' : 'Order'}</div>${isRoom ? `Room ${bill.room} · checkout ${fNum(bill.day)} ${bill.time}` : `${esc(bill.who)} · ${bill.time}${bill.waiter ? ' · ' + bill.waiter : ''}`}<div class="muted">Payment: ${esc(bill.mode)}</div></div>
    </div>
    <table><thead><tr><th>Description</th><th>SAC</th><th class="r">Taxable</th><th class="r">CGST</th><th class="r">SGST</th><th class="r">Amount</th></tr></thead><tbody>${rows}</tbody></table>
    <table style="width:300px;margin-left:auto;margin-top:12px"><tbody>
      <tr><td>Taxable value</td><td class="r">${inr2.format(taxable)}</td></tr><tr><td>CGST</td><td class="r">${inr2.format(cg)}</td></tr><tr><td>SGST</td><td class="r">${inr2.format(cg)}</td></tr>
      ${Math.abs(ro) >= .01 ? `<tr><td>Round off</td><td class="r">${inr2.format(ro)}</td></tr>` : ''}
      <tr class="tot"><td>Total</td><td class="r">${inr2.format(bill.total)}</td></tr></tbody></table>
    <p style="margin-top:10px"><b>Rupees ${words(bill.total)} only</b></p>
    <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-top:60px;gap:20px">
      <p class="muted" style="max-width:420px">Room tariff up to ₹7,500 a night attracts 5% GST; above ₹7,500, 18%. This is a computer-generated invoice. Thank you for staying with us. Please visit again.</p>
      <div style="text-align:center"><div style="height:40px"></div><div style="border-top:1px solid #141A17;padding-top:4px;min-width:180px">For ${esc(HOTEL.legal || HOTEL.n)}</div></div>
    </div></div>`;
}
/* 80 mm thermal bill, as printed at the restaurant counter. */
function docR80(bill){
  const isRoom = bill.kind === 'room';
  const lines = isRoom ? bill.lines.map(l => ({n:l.d, q:l.qty, amt:l.amt})) : bill.items.map(l => { const it = itemById(l.id); return {n:it.n, q:l.q, amt:it.price * l.q}; });
  const sub = isRoom ? sum(bill.lines, l => l.amt) : bill.sub, disc = bill.disc || 0, tax = isRoom ? sum(bill.lines, l => l.amt * l.g / 100) : (sub - disc) * .05;
  return `<div class="paper r80">
    <div class="c">${HOTEL.logo ? `<img src="${HOTEL.logo}" alt="" style="height:40px;max-width:160px;object-fit:contain;filter:grayscale(1)"><br>` : ''}<b style="font-size:14px">${esc(HOTEL.n)}</b><br>${isRoom || !HOTEL.outlet ? '' : esc(HOTEL.outlet) + '<br>'}${esc(HOTEL.city)} · ${esc(HOTEL.ph)}${HOTEL.g ? '<br>GSTIN ' + HOTEL.g : ''}</div>
    <hr class="hr"><div class="c"><b>${isRoom ? 'TAX INVOICE' : 'TAX INVOICE / BILL'}</b></div>
    <table><tbody><tr><td>No: ${bill.no}</td><td class="r">${fNum(bill.day)}</td></tr><tr><td>${esc(bill.who)}</td><td class="r">${bill.time}</td></tr>${bill.waiter ? `<tr><td colspan="2">Captain: ${bill.waiter}</td></tr>` : ''}</tbody></table>
    <hr class="hr"><table><thead><tr><th>Item</th><th class="r">Qty</th><th class="r">Amt</th></tr></thead><tbody>
    ${lines.map(l => `<tr><td>${esc(l.n)}</td><td class="r">${l.q}</td><td class="r">${l.amt.toFixed(2)}</td></tr>`).join('')}</tbody></table>
    <hr class="hr"><table><tbody>
      <tr><td>Sub total</td><td class="r">${sub.toFixed(2)}</td></tr>${disc ? `<tr><td>Discount</td><td class="r">-${disc.toFixed(2)}</td></tr>` : ''}
      <tr><td>CGST ${isRoom ? '' : '2.5%'}</td><td class="r">${(tax / 2).toFixed(2)}</td></tr><tr><td>SGST ${isRoom ? '' : '2.5%'}</td><td class="r">${(tax / 2).toFixed(2)}</td></tr>
      <tr><td><b style="font-size:14px">TOTAL</b></td><td class="r"><b style="font-size:14px">₹${bill.total.toFixed(2)}</b></td></tr>
      <tr><td>Paid by</td><td class="r">${esc(bill.mode)}</td></tr></tbody></table>
    <hr class="hr"><div class="c">SAC ${isRoom ? '996311' : '996331'} · Prices incl. of service<br>Thank you! Visit again.<br><span style="font-size:10px">Powered by Pahuna</span></div></div>`;
}
const docHTML = (bill, format) => format === 'r80' ? docR80(bill) : docA4(bill);

/* Shared preview window: centered, with Print / PDF / WhatsApp / Email. Ctrl+P prints only the document. */
const DOCUI = {bill:null, format:'a4'};
function openDoc(bill, format){
  DOCUI.bill = bill; DOCUI.format = format || (bill.kind === 'rest' ? 'r80' : 'a4');
  S.printable = {html: () => docHTML(DOCUI.bill, DOCUI.format), get format(){ return DOCUI.format; }};
  openModal(() => {
    const b = DOCUI.bill;
    return `<div class="mh"><div class="grow"><h2>${b.kind === 'room' ? L('Tax invoice', 'टैक्स इनवॉइस') : L('Restaurant bill', 'रेस्टोरेंट बिल')} <span class="num">${b.no}</span></h2>
        <div class="muted small">${esc(b.who)} · ${fDay(b.day)} ${b.time} · ${b.status === 'due' ? `<b class="status-due">${L('Payment due', 'भुगतान बाकी')}</b>` : `<span class="status-paid">${L('Paid', 'भुगतान हुआ')}</span>`} · ${esc(b.mode)}</div></div>
      <div class="seg" role="group" aria-label="Paper size"><button data-act="doc:fmt" data-v="a4" aria-pressed="${DOCUI.format === 'a4'}">A4</button><button data-act="doc:fmt" data-v="r80" aria-pressed="${DOCUI.format === 'r80'}">80 mm</button></div>
      <button class="btn ghost icon" data-act="close" aria-label="${t('Close')}">${ic('x')}</button></div>
      <div class="doc-stage" data-scroll="doc">${docHTML(b, DOCUI.format)}</div>
      <div class="mf"><span class="muted xs grow">${ic('lock', 'sm')} ${L('Every print and reprint is recorded in the audit log.', 'हर प्रिंट और दोबारा प्रिंट ऑडिट लॉग में दर्ज होता है।')} <span class="kbd">Ctrl P</span> ${L('prints only this bill', 'सिर्फ़ यह बिल प्रिंट करता है')}</span>
        <button class="btn" data-act="doc:credit">${ic('undo')}${L('Credit note', 'क्रेडिट नोट')}</button>
        <button class="btn" data-act="doc:mail">${ic('mail')}${L('Email', 'ईमेल')}</button>
        <button class="btn" data-act="doc:wa">${ic('msg')}WhatsApp</button>
        <button class="btn" data-act="doc:pdf">${ic('download')}PDF</button>
        <button class="btn primary" data-act="print" autofocus>${ic('print')}${t('Print')}</button></div>`;
  }, 'xl');
}
register('doc', {act(n, el){
  if (n === 'fmt') { DOCUI.format = el.dataset.v; render(); }
  else if (n === 'wa') toast(L(`Bill sent on WhatsApp${DOCUI.bill.kind === 'room' ? '' : ' as an e-bill'}`, 'बिल WhatsApp पर भेजा गया'));
  else if (n === 'mail') toast(L('Invoice emailed as PDF', 'इनवॉइस PDF ईमेल किया गया'));
  else if (n === 'pdf') { toast(L('Choose “Save as PDF” in the print window (the product downloads the PDF directly)', 'प्रिंट विंडो में “Save as PDF” चुनें')); printDoc(docHTML(DOCUI.bill, DOCUI.format), DOCUI.format); }
  else if (n === 'credit') toast(L('A credit note needs a reason and the manager’s PIN (designed in S6)', 'क्रेडिट नोट के लिए कारण और मैनेजर PIN चाहिए (S6)'));
}});
