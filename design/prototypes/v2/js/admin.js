'use strict';
/* Pahuna prototype v2: Admin panel (owner home, setup wizard with live previews, change history). */

const GA = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const gstinCheck = s14 => { let s = 0; for (let i = 0; i < 14; i++) { const p = GA.indexOf(s14[i]) * (i % 2 ? 2 : 1); s += Math.floor(p / 36) + (p % 36); } return GA[(36 - (s % 36)) % 36]; };
const gstinValid = g => /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g) && gstinCheck(g.slice(0, 14)) === g[14];
const STATE_NAMES = {'05':'Uttarakhand','07':'Delhi','09':'Uttar Pradesh','06':'Haryana','03':'Punjab','02':'Himachal Pradesh','08':'Rajasthan','27':'Maharashtra','29':'Karnataka'};

const AD = {tab:'home', step:0, done:[true, true, false, false, false, false, false], regime:'regular', gstin:HOTEL.g, prefix:'PR', range:'', rtype:'STE', rooms:ROOMS.map(r => ({no:r.no, type:r.type})),
  rates:JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(RT).map(([k, v]) => [k, {...v.r}])))), role:'Front desk',
  staff:[{n:'Ramesh Thapa', p:'98370 10001', role:'Front desk', pin:true}, {n:'Sunil Rana', p:'98370 10002', role:'Captain', pin:false}, ...HKS.map((h, i) => ({n:h.n, p:'98370 1001' + (i + 3), role:'Housekeeping', pin:i < 2}))],
  history:[{who:'Mr. Negi (Owner)', what:'Changed Deluxe “with breakfast” rate', from:'₹4,100', to:'₹4,300', when:'Today 09:12'}, {who:'Ramesh Thapa', what:'Marked “Mutton rogan josh” out of stock', from:'', to:'', when:'Today 08:40'}, {who:'Cynatech support', what:'Viewed settings (support access, reason: printer setup)', from:'', to:'', when:'28 Oct 16:05'}]};
const STEPS = [['Property', 'प्रॉपर्टी'], ['GST & invoices', 'GST और इनवॉइस'], ['Rooms', 'कमरे'], ['Rates', 'रेट'], ['Staff', 'स्टाफ़'], ['Printers & devices', 'प्रिंटर और डिवाइस'], ['Go live', 'शुरू करें']];
const invPreviewNo = (h = HOTEL) => `${h.prefix || 'INV'}/26-27/0001`;

register('admin', {
  title: () => t('Admin panel'),
  render(el){
    const nav = [['home', L('Home', 'होम'), 'home'], ['setup', L('Setup', 'सेटअप'), 'check'], ['staff', L('Staff & access', 'स्टाफ़ और एक्सेस'), 'users'], ['history', L('Change history', 'बदलाव का इतिहास'), 'history']];
    el.innerHTML = `<div class="toolbar"><div class="seg">${nav.map(([k, l, i]) => `<button data-act="admin:tab" data-v="${k}" aria-pressed="${AD.tab === k}">${ic(i, 'sm')}${l}${k === 'setup' ? ` <span class="tag t-amber" style="padding:0 6px">${AD.done.filter(x => !x).length}</span>` : ''}</button>`).join('')}</div>
      <span class="grow"></span><span class="muted small">${L('Rooms & rates, menu, staff, controls and privacy settings are designed in their own slices.', 'बाकी सेटिंग्स अपने-अपने चरण में।')}</span></div>
      ${AD.tab === 'home' ? home() : AD.tab === 'setup' ? setup() : AD.tab === 'staff' ? staffPage() : history()}`;
  },
  act(n, el){
    if (staffAct(n, el)) return;
    if (n === 'tab') AD.tab = el.dataset.v;
    else if (n === 'go') { AD.tab = 'setup'; AD.step = +el.dataset.v; }
    else if (n === 'step') AD.step = +el.dataset.i;
    else if (n === 'save') { const i = AD.step, was = AD.done[i]; AD.done[i] = true; AD.step = Math.min(6, i + 1); render(); toast(`${L('Saved', 'सेव हुआ')}: ${L(...STEPS[i])}`, () => { AD.done[i] = was; AD.step = i; }); return; }
    else if (n === 'request') { openModal(() => `<div class="mh"><h2 class="grow">${L('Request a change', 'बदलाव का अनुरोध')}</h2><button class="btn ghost icon" data-act="close">${ic('x')}</button></div>
      <div class="mb stack"><p class="muted small">${L('Property name, legal name, address, GSTIN, logo and invoice series are managed by Cynatech so your bills stay legally correct. Tell us what should change; we usually update it the same day.', 'प्रॉपर्टी का नाम, पता, GSTIN, लोगो और इनवॉइस सीरीज़ Cynatech संभालता है। बताइए क्या बदलना है।')}</p>
      <label class="field">${L('What should change?', 'क्या बदलना है?')}<textarea class="inp" style="height:110px;padding:10px" id="reqtext" autofocus placeholder="${L('e.g. New GSTIN after converting to a company', 'जैसे: कंपनी बनने के बाद नया GSTIN')}"></textarea></label></div>
      <div class="mf"><span class="grow"></span><button class="btn" data-act="close">${t('Cancel')}</button><button class="btn primary" data-act="admin:sendreq">${L('Send to Cynatech', 'Cynatech को भेजें')}</button></div>`); return; }
    else if (n === 'sendreq') { DATA.requests.unshift({id:'Q' + Date.now(), prop:HOTEL.id, kind:'identity', text:($('#reqtext')?.value || '').trim() || 'Change requested (no details given)', when:'Just now', status:'open'}); S.modal = null; render(); toast(L('Request sent. Cynatech will confirm on WhatsApp.', 'अनुरोध भेजा गया। Cynatech WhatsApp पर पुष्टि करेगा।')); return; }
    else if (n === 'addrooms') {
      const m = AD.range.trim().match(/^(\d{2,4})\s*-\s*(\d{2,4})$/) || AD.range.trim().match(/^(\d{2,4})$/);
      if (!m) { toast(L('Write it like 401-406', 'ऐसे लिखें: 401-406')); return; }
      const a = +m[1], b = +(m[2] || m[1]); if (b < a || b - a > 60) { toast(L('That range doesn’t look right', 'रेंज सही नहीं')); return; }
      const added = []; for (let x = a; x <= b; x++) if (!AD.rooms.some(r => r.no === String(x))) { AD.rooms.push({no:String(x), type:AD.rtype}); added.push(String(x)); }
      AD.range = ''; render(); toast(`${added.length} ${L('rooms added', 'कमरे जोड़े')}`, () => { AD.rooms = AD.rooms.filter(r => !added.includes(r.no)); }); return;
    }
    else if (n === 'delroom') { const i = AD.rooms.findIndex(r => r.no === el.dataset.no), [rm] = AD.rooms.splice(i, 1); render(); toast(`${t('Room')} ${rm.no} ${L('removed', 'हटाया')}`, () => AD.rooms.splice(i, 0, rm)); return; }
    else if (n === 'role') AD.role = el.dataset.v;
    else if (n === 'setpin') { AD.staff[+el.dataset.i].pin = true; toast(L('PIN setup link sent by SMS', 'PIN सेट करने का लिंक SMS से भेजा')); }
    else if (n === 'undo') { const h = AD.history.splice(+el.dataset.i, 1)[0]; toast(`${L('Undone', 'वापस लिया')}: ${h.what} → ${h.from}`); }
    else if (n === 'golive') { toast(AD.done.slice(0, 6).every(Boolean) ? L('You’re live!', 'आप लाइव हैं!') : L('Finish the remaining steps first', 'पहले बाकी चरण पूरे करें')); return; }
    else if (n === 'test') { toast(L('Test page sent to the printer', 'टेस्ट पेज प्रिंटर को भेजा')); return; }
    render();
  },
  input(n, el){
    if (staffInput(n, el)) return;
    if (n === 'checkout') { const was = HOTEL.checkout; HOTEL.checkout = el.value; if (was !== el.value) AD.history.unshift({who:'Owner', what:'Changed checkout time', from:was, to:el.value, when:'Just now'}); }
    else if (n === 'range') { AD.range = el.value; return; }
    else if (n === 'rtype') AD.rtype = el.value;
    else if (n === 'rate') { const [k, p] = el.dataset.k.split('.'); AD.rates[k][p] = +el.value.replace(/\D/g, '') || 0; }
    render();
  }
});

function home(){
  const left = AD.done.filter(x => !x).length, unpaid = DATA.bills.filter(b => b.status === 'due');
  const disc = DATA.bills.filter(b => b.kind === 'rest' && b.disc && b.day >= -6);
  const tasks = [
    ['alert', 'var(--amber)', L(`${AD.staff.filter(s => !s.pin).length} staff have no PIN yet`, `${AD.staff.filter(s => !s.pin).length} स्टाफ़ का PIN नहीं बना`), L('They can’t sign in on the shared desk PC without one.', 'PIN के बिना वे साझा डेस्क पर लॉगिन नहीं कर सकते।'), L('Set PINs', 'PIN सेट करें'), 4],
    ['rupee', 'var(--arr)', L('Long-weekend rates not set (6–8 Nov)', 'लॉन्ग वीकेंड के रेट नहीं बने (6–8 नवंबर)'), L('You were 100% full on these dates last year.', 'पिछले साल इन तारीख़ों पर 100% भरे थे।'), L('Set rates', 'रेट सेट करें'), 3],
    ['receipt', 'var(--red)', L(`${unpaid.length} credit bills unpaid · ${inr.format(sum(unpaid, b => b.total))}`, `${unpaid.length} उधार बिल बाकी`), L('Oldest is from a corporate stay. Send a reminder from Billing.', 'सबसे पुराना कॉर्पोरेट बिल है।'), L('Open billing', 'बिलिंग खोलें'), 'billing'],
    ['shield', 'var(--brand)', L(`${disc.length} discounts this week`, `इस हफ़्ते ${disc.length} छूट`), L(`Worth ${inr.format(sum(disc, b => b.disc))}. All above 10% had a manager PIN.`, `कुल ${inr.format(sum(disc, b => b.disc))}।`), L('See who gave them', 'किसने दी देखें'), 'billing'],
    ['print', 'var(--red)', L('Tandoor KOT printer is offline', 'तंदूर का KOT प्रिंटर ऑफ़लाइन'), L('No response for 20 min. KOTs are going to the kitchen printer instead.', '20 मिनट से जवाब नहीं।'), L('Test print', 'टेस्ट प्रिंट'), 5],
    ['server', 'var(--vac)', S.mode === 'local' ? L('Last cloud backup 26 h ago', 'आख़िरी क्लाउड बैकअप 26 घंटे पहले') : L('Backups are healthy', 'बैकअप ठीक है'), S.mode === 'local' ? L('It backs up automatically as soon as the internet is back.', 'इंटरनेट मिलते ही अपने आप बैकअप।') : L('Last backup today 03:00, restore-tested this week.', 'आज 03:00 बैकअप, इस हफ़्ते जाँचा।'), '', null]
  ].filter((x, i) => has([null, 'rooms', null, 'rest', 'rest', null][i])); // only tasks for modules in the plan
  return `<div class="row wrap" style="margin-bottom:16px"><div class="grow"><h1>${L('Good morning', 'नमस्ते')}</h1><p class="muted">${esc(HOTEL.n)} · ${fLong(0)}</p></div></div>
  ${left ? `<div class="card" style="margin-bottom:16px;display:flex;gap:16px;align-items:center;flex-wrap:wrap"><div class="grow" style="min-width:240px"><h3>${L(`Finish setup: ${left} steps left`, `सेटअप पूरा करें: ${left} चरण बाकी`)}</h3><div style="height:8px;border-radius:99px;background:var(--surface-3);overflow:hidden;margin:8px 0"><i style="display:block;height:100%;width:${Math.round((7 - left) / 7 * 100)}%;background:var(--brand)"></i></div><p class="small muted">${L('Most hotels finish in under 30 minutes. Everything can be changed later.', 'ज़्यादातर होटल 30 मिनट में पूरा करते हैं।')}</p></div><button class="btn primary" data-act="admin:go" data-v="${AD.done.indexOf(false)}">${L('Continue setup', 'सेटअप जारी रखें')} ${ic('arrow')}</button></div>` : ''}
  <div class="card" style="margin-bottom:16px"><div class="row wrap" style="gap:14px">${logoHTML(HOTEL, 48)}<div class="grow" style="min-width:200px"><div class="sec-title">${L('Your plan', 'आपका प्लान')}</div><h3 style="font-size:17px">${L(PLANS[HOTEL.plan].n, PLANS[HOTEL.plan].hi)} ${statusTag(HOTEL)}</h3><p class="small muted">${HOTEL.status === 'active' ? `${L('Renews', 'नवीनीकरण')}: ${esc(HOTEL.renews)}` : renewText(HOTEL)}</p></div>
    <div class="plan-mods">${[['rooms', L('Front desk', 'फ्रंट डेस्क')], ['rooms', L('Bookings', 'बुकिंग')], ['rooms', L('Housekeeping', 'हाउसकीपिंग')], ['rest', L('Restaurant POS', 'रेस्टोरेंट POS')], ['rest', L('Kitchen display', 'किचन डिस्प्ले')], [null, L('Billing & GST', 'बिलिंग और GST')], [null, L('Admin', 'एडमिन')]].map(([m, l]) => `<span class="tag ${has(m) ? 't-vac' : 't-gray'}">${ic(has(m) ? 'check' : 'lock')}${l}</span>`).join('')}</div>
    ${['trial', 'expired'].includes(HOTEL.status) ? `<button class="btn primary" data-act="buyplan">${ic('rupee')}${L('Choose a plan', 'प्लान चुनें')}</button>` : ''}${HOTEL.plan !== 'both' && HOTEL.status === 'active' ? `<button class="btn" data-act="upgrade">${ic('plus')}${L(`Add ${HOTEL.plan === 'rooms' ? 'Restaurant' : 'Rooms'}`, `${HOTEL.plan === 'rooms' ? 'रेस्टोरेंट' : 'कमरे'} जोड़ें`)}</button>` : ''}</div></div>
  ${whiteLabelCard()}
  <h2 style="margin-bottom:10px">${L('Things that need you', 'आपका ध्यान चाहिए')}</h2>
  <div class="staff" style="grid-template-columns:repeat(auto-fill,minmax(300px,1fr))">${tasks.map(([i, c, h, p, b, go]) => `<div class="card" style="flex-direction:column;align-items:stretch;gap:8px"><div class="row"><span style="color:${c}">${ic(i, 'lg')}</span><h3 class="grow">${h}</h3></div><p class="small muted">${p}</p>${b ? `<div>${typeof go === 'number' ? `<button class="btn sm" data-act="admin:go" data-v="${go}">${b}</button>` : `<a class="btn sm" href="#${go}">${b}</a>`}</div>` : ''}</div>`).join('')}</div>`;
}
function history(){
  return `<h2 style="margin-bottom:4px">${L('Change history', 'बदलाव का इतिहास')}</h2><p class="muted" style="margin-bottom:14px">${L('Every settings change: who, when, before and after. Anything can be undone.', 'हर बदलाव: किसने, कब, पहले और बाद में।')}</p>
  <div class="card"><ul class="list">${AD.history.map((h, i) => `<li><span class="avatar">${h.who[0]}</span><span class="grow"><b>${esc(h.who)}</b> · <span class="muted small">${h.when}</span><br>${esc(h.what)}${h.from ? ` <span class="muted">${esc(h.from)} → </span><b>${esc(h.to)}</b>` : ''}</span>${h.from ? `<button class="btn sm" data-act="admin:undo" data-i="${i}">${ic('undo', 'sm')}${t('Undo')}</button>` : ''}</li>`).join('')}</ul></div>`;
}
function invoiceMini(h = HOTEL){
  const reg = h.regime, base = 7800, g = 5, tax = reg === 'regular' ? base * g / 100 : 0;
  return `<div class="paper" style="padding:16px;font-size:11.5px"><div style="display:flex;justify-content:space-between;gap:10px"><div style="display:flex;gap:10px;align-items:flex-start">${h.logo ? `<img src="${h.logo}" alt="" style="height:38px;max-width:80px;object-fit:contain">` : ''}<div><b style="font-size:13px">${esc(h.n || '—')}</b><div class="muted">${esc(h.a)}${reg !== 'unregistered' && h.g ? `<br>GSTIN ${esc(h.g)}` : ''}</div></div></div><div style="text-align:right"><b>${reg === 'regular' ? 'Tax invoice' : 'Bill of supply'}</b><div class="num">${esc(invPreviewNo(h))}</div></div></div>
    <table style="margin-top:10px"><thead><tr><th>Description</th><th class="r">Taxable</th>${reg === 'regular' ? '<th class="r">CGST</th><th class="r">SGST</th>' : ''}</tr></thead><tbody><tr><td>Deluxe, 2 nights × ₹3,900</td><td class="r">${inr2.format(base)}</td>${reg === 'regular' ? `<td class="r">${inr2.format(tax / 2)}</td><td class="r">${inr2.format(tax / 2)}</td>` : ''}</tr>
    <tr class="tot"><td>Total</td><td class="r" colspan="${reg === 'regular' ? 3 : 1}">${inr.format(base + tax)}</td></tr></tbody></table>
    ${reg === 'composition' ? '<p class="muted" style="margin-top:6px">Composition taxable person, not eligible to collect tax on supplies.</p>' : reg === 'regular' ? '<p class="muted" style="margin-top:6px">Place of supply: Uttarakhand (05)</p>' : ''}
    <p class="muted" style="margin-top:10px;text-align:right">For ${esc(h.legal || h.n)}</p></div>`;
}
const lockf = (label, value) => `<div class="lockfield"><span>${ic('lock', 'sm')}${label}</span><b>${value || '—'}</b></div>`;
const managedNote = () => `<div class="note info" style="margin-bottom:14px">${ic('shield')}<span>${L('These details are set by Cynatech when your account is created, so invoices and GST returns stay correct. You can view them but not edit them.', 'ये जानकारी Cynatech खाता बनाते समय भरता है ताकि इनवॉइस और GST सही रहें। आप देख सकते हैं, बदल नहीं सकते।')} <a href="#" data-act="admin:request">${L('Request a change', 'बदलाव का अनुरोध')}</a></span></div>`;
function setup(){
  const st = AD.step;
  let form = '', prev = '';
  if (st === 0) {
    form = `<h2>${L('Property', 'प्रॉपर्टी')}</h2><p class="muted" style="margin:4px 0 14px">${L('This appears on invoices, bills and registration cards.', 'यह इनवॉइस, बिल और रजिस्ट्रेशन कार्ड पर छपता है।')}</p>${managedNote()}
    <div class="row" style="gap:14px;margin-bottom:12px">${logoHTML(HOTEL, 56)}<div><b style="font-size:16px">${esc(HOTEL.n)}</b><div class="muted small">${HOTEL.logo ? L('Logo set by Cynatech', 'लोगो Cynatech ने लगाया') : L('No logo yet: initials are shown instead', 'लोगो नहीं: नाम के पहले अक्षर दिखते हैं')}</div></div></div>
    <div class="grid2">${lockf(L('Property name', 'प्रॉपर्टी का नाम'), esc(HOTEL.n))}${lockf(L('Legal name', 'क़ानूनी नाम'), esc(HOTEL.legal))}</div>
    <div style="margin-top:12px">${lockf(L('Address', 'पता'), esc(HOTEL.a))}</div>
    <div class="grid2" style="margin-top:12px">${lockf(L('Phone', 'फ़ोन'), esc(HOTEL.ph))}<label class="field">${L('Checkout time (you can change this)', 'चेक-आउट समय (आप बदल सकते हैं)')}<input class="inp" type="time" id="ad-co" data-in="admin:checkout" value="${HOTEL.checkout}"></label></div>`;
    prev = `${invoiceMini()}<div class="card" style="margin-top:10px;padding:12px"><div class="sec-title" style="margin-bottom:6px">${L('Registration card', 'रजिस्ट्रेशन कार्ड')}</div><p class="small">${L(`Checkout by ${HOTEL.checkout}. Late checkout is subject to availability.`, `चेक-आउट ${HOTEL.checkout} तक।`)}</p></div>`;
  } else if (st === 1) {
    const regName = {regular:L('Regular GST', 'नियमित GST'), composition:L('Composition', 'कंपोज़िशन'), unregistered:L('Not GST registered', 'GST रजिस्टर्ड नहीं')}[HOTEL.regime];
    form = `<h2>${L('GST & invoices', 'GST और इनवॉइस')}</h2><p class="muted" style="margin:4px 0 14px">${L('The system applies GST rates automatically. Confirm these settings with your CA.', 'सिस्टम GST अपने आप लगाता है। अपने CA से पुष्टि करें।')}</p>${managedNote()}
    <div class="grid2">${lockf(L('GST registration', 'GST पंजीकरण'), regName)}${lockf('GSTIN', HOTEL.g ? `${HOTEL.g} <span class="tag t-vac" style="margin-left:4px">${ic('check')}${L('valid', 'सही')}</span>` : '—')}</div>
    <div class="grid2" style="margin-top:12px">${lockf(L('Invoice series', 'इनवॉइस सीरीज़'), `${esc(invPreviewNo())} <span class="muted small">(${invPreviewNo().length}/16)</span>`)}${lockf(L('Numbering', 'नंबरिंग'), L('Restarts at 0001 every 1 April. No gaps.', 'हर 1 अप्रैल को 0001 से।'))}</div>
    ${HOTEL.regime === 'regular' ? `<div class="note info" style="margin-top:14px">${ic('alert')}<span>${L('Even when a company from another state gives its GSTIN, rooms get CGST+SGST, because the place of supply is the hotel. The system handles this.', 'दूसरे राज्य की कंपनी पर भी CGST+SGST लगता है।')}</span></div>` : ''}`;
    prev = invoiceMini();
  } else if ((st === 2 || st === 3) && !has('rooms')) {
    form = `<h2>${L(...STEPS[st])}</h2><div class="note warn" style="margin-top:14px">${ic('lock')}<span>${L('Rooms are not in your plan, so there is nothing to set up here.', 'कमरे आपके प्लान में नहीं हैं।')} <a href="#" data-act="upgrade">${L('Ask Cynatech to add Rooms', 'Cynatech से कमरे जुड़वाएँ')}</a></span></div>`;
    prev = '';
  } else if (st === 2) {
    form = `<h2>${L('Rooms', 'कमरे')}</h2><p class="muted" style="margin:4px 0 16px">${L('Add many rooms at once, like “401-406”.', 'एक साथ कई कमरे जोड़ें, जैसे “401-406”।')}</p>
    <div class="row wrap" style="align-items:flex-end"><label class="field" style="width:170px">${L('Room numbers', 'कमरा नंबर')}<input class="inp num" id="ad-range" data-in="admin:range" placeholder="401-406" value="${esc(AD.range)}"></label>
    <label class="field" style="width:220px">${L('Type', 'प्रकार')}<select class="inp" data-in="admin:rtype">${Object.keys(RT).map(k => `<option value="${k}" ${AD.rtype === k ? 'selected' : ''}>${esc(rtName(k))}</option>`).join('')}</select></label><button class="btn primary" data-act="admin:addrooms">${ic('plus')}${L('Add', 'जोड़ें')}</button></div>
    <div class="stack" style="margin-top:16px">${Object.keys(RT).map(k => { const list = AD.rooms.filter(r => r.type === k); return `<div><div class="row" style="margin-bottom:6px"><b>${esc(rtName(k))}</b><span class="muted small">${list.length}</span></div><div class="chipset">${list.map(r => `<span class="tag t-gray" style="font-size:13px;padding:3px 4px 3px 10px">${r.no}<button class="btn ghost icon sm" style="width:20px;min-height:20px" data-act="admin:delroom" data-no="${r.no}" aria-label="Remove ${r.no}">${ic('x', 'sm')}</button></span>`).join('') || '<span class="muted small">—</span>'}</div></div>`; }).join('')}</div>`;
    prev = `<div class="card" style="padding:12px"><div class="sec-title" style="margin-bottom:8px">${L('Room rack preview', 'रूम रैक प्रीव्यू')}</div><div class="tiles" style="grid-template-columns:repeat(3,1fr);gap:6px">${AD.rooms.slice(-9).map(r => `<div class="tile s-vac" style="min-height:58px;padding:6px 8px"><span class="no" style="font-size:16px">${r.no}</span><span class="sb">${esc(rtName(r.type))}</span></div>`).join('')}</div><p class="small muted" style="margin-top:8px">${AD.rooms.length} ${L('rooms in total', 'कुल कमरे')}</p></div>`;
  } else if (st === 3) {
    const high = Object.values(AD.rates).some(p => Object.values(p).some(v => v > 7500));
    form = `<h2>${L('Rates', 'रेट')}</h2><p class="muted" style="margin:4px 0 16px">${L('Price per night before GST. The GST rate is shown automatically.', 'एक रात का किराया, GST से पहले।')}</p>
    <div class="card pad0" style="overflow:auto"><table class="tbl"><thead><tr><th>${L('Room type', 'कमरे का प्रकार')}</th>${['EP','CP','MAP'].map(p => `<th>${L(...PLAN[p])}</th>`).join('')}</tr></thead><tbody>
    ${Object.keys(RT).map(k => `<tr><td><b>${esc(rtName(k))}</b></td>${['EP','CP','MAP'].map(p => { const v = AD.rates[k][p]; return `<td><input class="inp sm num" id="rate-${k}-${p}" data-in="admin:rate" data-k="${k}.${p}" value="${v}" style="width:100px"><div class="xs" style="${v > 7500 ? 'color:var(--amber);font-weight:700' : 'color:var(--muted)'}">GST ${roomGst(v)}%</div></td>`; }).join('')}</tr>`).join('')}</tbody></table></div>
    ${high ? `<div class="note warn" style="margin-top:14px">${ic('alert')}<span>${L('Rooms above ₹7,500 a night get 18% GST. Also: if any room sells above ₹7,500 this financial year, your restaurant may be charged 18% GST from next year (“specified premises”). Confirm with your CA.', '₹7,500 से ऊपर के कमरे पर 18% GST। अगले साल रेस्टोरेंट पर भी 18% लग सकता है। CA से पुष्टि करें।')}</span></div>` : ''}`;
    const v = AD.rates.STE.CP, g = roomGst(v);
    prev = `<div class="card"><div class="sec-title" style="margin-bottom:8px">${L('What the guest pays', 'मेहमान क्या देगा')}</div><p class="small muted">${esc(rtName('STE'))} · ${L(...PLAN.CP)} · 2 ${L('nights', 'रातें')}</p><div class="sum-line"><span>2 × ${inr.format(v)}</span><span class="num">${inr.format(v * 2)}</span></div><div class="sum-line"><span>GST ${g}%</span><span class="num">${inr2.format(v * 2 * g / 100)}</span></div><div class="sum-line tot"><span>${L('Total', 'कुल')}</span><span class="num">${inr.format(Math.round(v * 2 * (1 + g / 100)))}</span></div></div>`;
  } else if (st === 4) {
    const ROLES = [['Front desk', L('Check-in, bookings, bills', 'चेक-इन, बुकिंग, बिल')], ['Manager', L('Approves discounts & refunds', 'छूट और रिफ़ंड मंज़ूर')], ['Captain', L('Takes table orders', 'टेबल ऑर्डर')], ['Kitchen', L('Sees KOTs, marks ready', 'KOT देखें')], ['Housekeeping', L('Marks rooms clean', 'कमरे साफ़ मार्क')], ['Accountant', L('Reports & Tally export', 'रिपोर्ट और Tally')]];
    form = `<h2>${L('Staff', 'स्टाफ़')}</h2><p class="muted" style="margin:4px 0 16px">${L('Add a person by phone and pick what they do. One person can have several roles.', 'फ़ोन से व्यक्ति जोड़ें और भूमिका चुनें।')}</p>
    <div class="card pad0" style="padding:0 14px"><ul class="list">${AD.staff.map((p, i) => `<li><span class="avatar">${p.n[0]}</span><span class="grow"><b>${esc(p.n)}</b><br><span class="muted small num">${p.p}</span></span><span class="tag t-brand">${p.role}</span>${p.pin ? `<span class="tag t-vac">${ic('check')}PIN</span>` : `<button class="btn sm" data-act="admin:setpin" data-i="${i}">${ic('key', 'sm')}${L('Set PIN', 'PIN सेट करें')}</button>`}</li>`).join('')}</ul></div>
    <div class="paymodes" style="margin-top:14px">${ROLES.map(([r, d]) => `<button class="pm" data-act="admin:role" data-v="${r}" aria-pressed="${AD.role === r}"><b>${r}</b><span>${d}</span></button>`).join('')}</div>`;
    const can = {'Front desk':['Check guests in and out', 'Take bookings and advances', 'Print bills and invoices'], 'Manager':['Everything front desk can do', 'Approve discounts, voids, refunds with PIN', 'Close the day and see cash'], 'Captain':['Take table and room-service orders', 'Send KOTs, print bills', 'Post bills to a room'], 'Kitchen':['See KOTs for their station', 'Mark dishes ready or out of stock'], 'Housekeeping':['See assigned rooms in priority order', 'Start / finish cleaning, report repairs'], 'Accountant':['See reports and GST summary', 'Export to Tally']}[AD.role];
    const cannot = {'Front desk':['Give discounts above 10% without a manager PIN', 'See the owner dashboard'], 'Manager':['Change GST rules (owner only)'], 'Captain':['Cancel a sent KOT without a manager PIN', 'See guests’ ID details'], 'Kitchen':['See bills'], 'Housekeeping':['See bills or guest ID details'], 'Accountant':['Change bills or rates']}[AD.role];
    prev = `<div class="card small"><div class="sec-title" style="margin-bottom:8px">${L(`What “${AD.role}” can do`, `“${AD.role}” क्या कर सकते हैं`)}</div>${can.map(x => `<div class="row" style="align-items:flex-start;margin-bottom:5px"><span style="color:var(--vac)">${ic('check', 'sm')}</span>${x}</div>`).join('')}<div class="sec-title" style="margin:12px 0 8px">${L('Cannot', 'नहीं कर सकते')}</div>${cannot.map(x => `<div class="row" style="align-items:flex-start;margin-bottom:5px"><span style="color:var(--red)">${ic('x', 'sm')}</span>${x}</div>`).join('')}</div>`;
  } else if (st === 5) {
    form = `<h2>${L('Printers & devices', 'प्रिंटर और डिवाइस')}</h2><p class="muted" style="margin:4px 0 16px">${L('Pair phones and tablets by scanning a QR. No passwords to type.', 'फ़ोन और टैबलेट QR स्कैन करके जोड़ें।')}</p>
    <div class="card pad0" style="padding:0 14px"><ul class="list">${[['Kitchen', 'KOT · 192.168.1.50', true], ['Tandoor', 'KOT · 192.168.1.51', false], ['Bar & beverages', 'KOT · 192.168.1.52', true], ['Front desk', 'Bills · USB · 80 mm + A4', true]].map(([n, a, ok]) => `<li>${ic('print')}<span class="grow"><b>${n}</b><br><span class="muted small num">${a}</span></span>${ok ? `<span class="tag t-vac">${ic('check')}${L('Ready', 'ठीक')}</span>` : `<span class="tag t-red">${ic('alert')}${L('Offline', 'ऑफ़लाइन')}</span>`}<button class="btn sm" data-act="admin:test">${L('Test print', 'टेस्ट प्रिंट')}</button></li>`).join('')}</ul></div>`;
    prev = `<div class="card"><div class="sec-title" style="margin-bottom:8px">${L('Pair a device', 'डिवाइस जोड़ें')}</div><div style="width:140px;margin:0 auto">${fakeQr(31)}</div><p class="small muted" style="margin-top:8px">${L('Open the Pahuna app on the captain, kitchen or housekeeping phone and scan. The code changes every 10 minutes.', 'फ़ोन पर Pahuna ऐप खोलें और स्कैन करें।')}</p></div>`;
  } else {
    form = `<h2>${L('Go live', 'शुरू करें')}</h2><p class="muted" style="margin:4px 0 16px">${L('A last check before you start.', 'शुरू करने से पहले आख़िरी जाँच।')}</p>
    <div class="card pad0" style="padding:0 14px"><ul class="list">${STEPS.slice(0, 6).map((s, i) => `<li>${AD.done[i] ? `<span class="tag t-vac">${ic('check')}</span>` : `<span class="tag t-amber">${ic('alert')}</span>`}<span class="grow">${L(...s)}</span>${AD.done[i] ? '' : `<button class="btn sm" data-act="admin:step" data-i="${i}">${L('Finish', 'पूरा करें')}</button>`}</li>`).join('')}</ul></div>
    <div class="note info" style="margin-top:14px">${ic('alert')}<span>${L('Tip: run alongside your old register for the first week. Demo data is removed in one click.', 'सुझाव: पहले हफ़्ते पुराने रजिस्टर के साथ चलाएँ।')}</span></div>`;
    prev = `<div class="card"><p class="small">${AD.done.slice(0, 6).filter(Boolean).length} / 6 ${L('steps done', 'चरण पूरे')}</p><button class="btn primary" style="margin-top:10px;width:100%" data-act="admin:golive">${L('Go live', 'शुरू करें')}</button></div>`;
  }
  return `<div style="display:grid;grid-template-columns:200px minmax(0,1fr) 340px;gap:18px;align-items:start" class="wiz">
    <ol class="list" style="position:sticky;top:70px">${STEPS.map((s, i) => `<li style="border:0;padding:2px 0"><button class="btn ghost" style="width:100%;justify-content:flex-start;${AD.step === i ? 'background:var(--surface);font-weight:700' : 'font-weight:500;color:var(--muted)'}" data-act="admin:step" data-i="${i}"><span class="sec-n" style="width:24px;height:24px;${AD.done[i] ? 'background:var(--vac);border-color:var(--vac);color:#fff' : ''}">${AD.done[i] ? ic('check', 'sm') : i + 1}</span>${L(...s)}</button></li>`).join('')}</ol>
    <div class="card">${form}<div class="row" style="margin-top:16px;justify-content:space-between"><button class="btn" data-act="admin:step" data-i="${Math.max(0, st - 1)}" ${st === 0 ? 'style="visibility:hidden"' : ''}>${ic('back')}${L('Back', 'पीछे')}</button>${st < 6 ? `<button class="btn primary" data-act="admin:save">${L('Save and continue', 'सेव करें और आगे')} ${ic('arrow')}</button>` : ''}</div></div>
    <div style="position:sticky;top:70px"><div class="sec-title" style="margin-bottom:8px">${ic('eye', 'sm')} ${L('Live preview', 'लाइव प्रीव्यू')}</div>${prev}</div></div>`;
}

/* ---------- Staff & access: the owner adds people, picks their role, and removes access when someone leaves ---------- */
const SF = {n:'', mobile:'', role:'housekeeper', invite:true, err:{}, rm:null, reassign:'', reason:'left'};
const STAFF_COLORS = ['#0E7490', '#B4307D', '#8A5800', '#4A40C9', '#127A52', '#B8505A'];
const MOD_COLS = [['desk', 'Front desk', 'फ्रंट डेस्क'], ['bookings', 'Bookings', 'बुकिंग'], ['hk', 'Housekeeping', 'हाउसकीपिंग'], ['pos', 'Restaurant', 'रेस्टोरेंट'], ['kds', 'Kitchen', 'किचन'], ['billing', 'Billing', 'बिलिंग']];
const canOpen = role => ROLES[role].routes ? MOD_COLS.filter(([r]) => ROLES[role].routes.includes(r)).map(([, en, hi]) => L(en, hi)) : [L('Everything', 'सब कुछ')];
const howSignIn = s => ROLES[s.role].how === 'app'
  ? `${ic('msg', 'sm')}${L('Staff app on phone · push alerts', 'फ़ोन पर Staff ऐप · सूचनाएँ')}`
  : `${ic('lock', 'sm')}${L('Mobile + password', 'मोबाइल + पासवर्ड')}${s.pin ? ` · ${L('PIN at counter', 'काउंटर पर PIN')}` : ''}`;
const roomsOf = id => Object.entries(DATA.hk).filter(([, h]) => h.who === id).map(([no]) => no);

function staffPage(){
  const live = DATA.staff.filter(s => s.status !== 'removed'), gone = DATA.staff.filter(s => s.status === 'removed'), o = ownerUser();
  const row = s => `<tr><td><div class="row">${avatar(s, '')}<div><b>${esc(s.n)}</b><div class="muted xs num">+91 ${fmtMobile(s.mobile)}</div></div></div></td>
    <td><span class="tag ${s.role === 'housekeeper' || s.role === 'hksup' ? 't-vac' : s.role === 'captain' || s.role === 'kitchen' ? 't-amber' : 't-brand'}">${L(...ROLES[s.role].n)}</span></td>
    <td class="small ink2"><span class="row" style="gap:6px">${howSignIn(s)}</span></td>
    <td>${s.status === 'invited' ? `<span class="tag t-amber">${ic('clock')}${L('Invite sent', 'आमंत्रण भेजा')}</span>` : `<span class="tag t-vac">${ic('check')}${L('Active', 'सक्रिय')}</span>`}</td>
    <td class="small muted">${esc(s.last)}</td>
    <td class="r"><div class="row end">${s.status === 'invited' ? `<button class="btn sm" data-act="admin:resetpw" data-id="${s.id}">${L('Resend invite', 'फिर भेजें')}</button>` : `<button class="btn sm ghost" data-act="admin:resetpw" data-id="${s.id}">${ic('key', 'sm')}${L('Reset password', 'पासवर्ड रीसेट')}</button>`}
      <button class="btn sm danger" data-act="admin:remove" data-id="${s.id}">${L('Remove access', 'एक्सेस हटाएँ')}</button></div></td></tr>`;
  return `<div class="page-h"><div class="grow"><h2>${L('Staff & access', 'स्टाफ़ और एक्सेस')}</h2><p class="sub">${L(`Everyone signs in at <b>${siteOf()}</b> with their own mobile number, so every bill, discount and room is in their name. Housekeepers only get the phone app.`, `सब <b>${siteOf()}</b> पर अपने मोबाइल नंबर से साइन इन करते हैं। हाउसकीपर को सिर्फ़ फ़ोन ऐप मिलता है।`)}</p></div>
    <button class="btn primary" data-act="admin:addstaff">${ic('plus')}${L('Add employee', 'कर्मचारी जोड़ें')}</button></div>
  <div class="card pad0" style="overflow:auto;margin-bottom:16px"><table class="tbl"><thead><tr><th>${L('Person', 'व्यक्ति')}</th><th>${L('Role', 'भूमिका')}</th><th>${L('Signs in with', 'साइन इन')}</th><th>${L('Access', 'एक्सेस')}</th><th>${L('Last active', 'आख़िरी बार')}</th><th></th></tr></thead><tbody>
    <tr><td><div class="row">${avatar(o, '')}<div><b>${esc(o.n)}</b><div class="muted xs num">+91 ${fmtMobile(o.mobile || '')}</div></div></div></td><td><span class="tag t-brand">${L('Owner', 'मालिक')}</span></td><td class="small ink2"><span class="row" style="gap:6px">${ic('lock', 'sm')}${esc(o.email)}</span></td><td><span class="tag t-vac">${ic('check')}${L('Active', 'सक्रिय')}</span></td><td class="small muted">${L('Now', 'अभी')}</td><td class="r small muted">${L('Changed only by Cynatech', 'सिर्फ़ Cynatech बदल सकता है')}</td></tr>
    ${live.map(row).join('')}</tbody></table></div>
  <div class="grid2" style="align-items:start">
    <div class="card"><h3 style="margin-bottom:10px">${L('What each role can open', 'हर भूमिका क्या खोल सकती है')}</h3>
      <div style="overflow:auto"><table class="tbl matrix"><thead><tr><th></th>${MOD_COLS.map(([, en, hi]) => `<th>${L(en, hi)}</th>`).join('')}</tr></thead><tbody>
      ${Object.entries(ROLES).filter(([k]) => k !== 'owner').map(([k, r]) => `<tr><td><b>${L(...r.n)}</b></td>${r.how === 'app' ? `<td colspan="${MOD_COLS.length}" class="muted small">${ic('msg', 'sm')} ${L('Phone app only: their rooms and notifications', 'सिर्फ़ फ़ोन ऐप: अपने कमरे और सूचनाएँ')}</td>` : MOD_COLS.map(([m]) => `<td>${r.routes.includes(m) ? `<span style="color:var(--vac)">${ic('check', 'sm')}</span>` : '<span class="muted">—</span>'}</td>`).join('')}</tr>`).join('')}
      </tbody></table></div><p class="muted xs" style="margin-top:8px">${L('Only the owner opens the Admin panel. Discounts, voids and refunds above the limit still need a manager PIN.', 'एडमिन पैनल सिर्फ़ मालिक खोलते हैं।')}</p></div>
    <div class="card"><h3 style="margin-bottom:4px">${L('Former staff', 'पुराने कर्मचारी')}</h3><p class="muted small" style="margin-bottom:10px">${L('They can’t sign in. Their past work stays in reports and the audit log.', 'वे साइन इन नहीं कर सकते। उनका पुराना काम रिपोर्ट और ऑडिट लॉग में रहता है।')}</p>
      <ul class="list">${gone.map(s => `<li>${avatar(s, '')}<span class="grow"><b>${esc(s.n)}</b> <span class="muted small">· ${L(...ROLES[s.role].n)}</span><br><span class="muted xs">${L('Removed', 'हटाया')} ${esc(s.removed)}</span></span><button class="btn sm" data-act="admin:restore" data-id="${s.id}">${L('Restore access', 'एक्सेस वापस दें')}</button></li>`).join('') || `<li class="muted small">${L('Nobody yet', 'कोई नहीं')}</li>`}</ul></div>
  </div>`;
}
function addStaffModal(){
  const e = SF.err, r = ROLES[SF.role];
  return `<div class="mh"><div class="grow"><h2>${L('Add employee', 'कर्मचारी जोड़ें')}</h2><div class="muted small">${L('They get an invite on WhatsApp to set their own password.', 'उन्हें पासवर्ड सेट करने के लिए WhatsApp पर आमंत्रण मिलेगा।')}</div></div><button class="btn ghost icon" data-act="close">${ic('x')}</button></div>
  <div class="mb stack">
    <div class="grid2">
      <label class="field">${L('Full name', 'पूरा नाम')}<input class="inp ${e.n ? 'bad' : ''}" id="sf-n" data-in="admin:sfn" value="${esc(SF.n)}" maxlength="60" autocomplete="off" placeholder="${L('e.g. Pushpa Negi', 'जैसे: पुष्पा नेगी')}" autofocus>${e.n ? `<span class="err">${e.n}</span>` : ''}</label>
      <label class="field">${L('Mobile number', 'मोबाइल नंबर')}<div class="inp-pre ${e.m ? 'bad' : ''}"><span>+91</span><input class="inp" id="sf-m" data-in="admin:sfm" value="${esc(fmtMobile(SF.mobile))}" inputmode="numeric" autocomplete="off" placeholder="98370 00000"></div>${e.m ? `<span class="err">${e.m}</span>` : `<span class="hint">${L('This is their login. 10 digits.', 'यही उनका लॉगिन है। 10 अंक।')}</span>`}</label>
    </div>
    <div class="field">${L('Role', 'भूमिका')}<div class="paymodes roles">${Object.entries(ROLES).filter(([k]) => k !== 'owner').map(([k, x]) => `<button class="pm" data-act="admin:sfrole" data-v="${k}" aria-pressed="${SF.role === k}"><b>${L(...x.n)}</b><span>${x.how === 'app' ? L('Phone app', 'फ़ोन ऐप') : canOpen(k).join(', ')}</span></button>`).join('')}</div></div>
    <div class="note info">${ic(r.how === 'app' ? 'msg' : 'lock')}<span>${r.how === 'app' ? L('Uses the <b>Pahuna Staff</b> phone app. Gets a push when a room is assigned, and when a guest checks out of a room assigned “after checkout”.', '<b>Pahuna Staff</b> फ़ोन ऐप। कमरा सौंपने और चेक-आउट होने पर सूचना।') : L(`Signs in at <b>${siteOf()}</b> with this mobile number. Can open: <b>${canOpen(SF.role).join(', ')}</b>. Nothing else is shown to them.`, `<b>${siteOf()}</b> पर इस मोबाइल नंबर से साइन इन। खोल सकते हैं: <b>${canOpen(SF.role).join(', ')}</b>।`)}</span></div>
  </div>
  <div class="mf"><span class="grow"></span><button class="btn" data-act="close">${t('Cancel')}</button><button class="btn primary" data-act="admin:savestaff">${ic('msg')}${L('Add and send invite', 'जोड़ें और आमंत्रण भेजें')}</button></div>`;
}
function removeModal(){
  const s = DATA.staff.find(x => x.id === SF.rm), rooms = roomsOf(s.id), others = HKS.filter(h => h.id !== s.id);
  const reasons = [['left', L('Left the job', 'नौकरी छोड़ दी')], ['role', L('Moved to another role', 'दूसरी भूमिका')], ['other', L('Other', 'अन्य')]];
  return `<div class="mh"><h2 class="grow">${L(`Remove ${esc(s.n)}’s access?`, `${esc(s.n)} का एक्सेस हटाएँ?`)}</h2><button class="btn ghost icon" data-act="close">${ic('x')}</button></div>
  <div class="mb stack">
    <ul class="ticks">${[L('Signed out of every phone and computer right away', 'हर फ़ोन और कंप्यूटर से तुरंत साइन आउट'), L(`+91 ${fmtMobile(s.mobile)} can’t sign in again`, `+91 ${fmtMobile(s.mobile)} से दोबारा साइन इन नहीं होगा`), L('Past work stays in reports and the audit log', 'पुराना काम रिपोर्ट और ऑडिट लॉग में रहेगा')].map(x => `<li>${ic('check', 'sm')}${x}</li>`).join('')}</ul>
    ${rooms.length ? `<div class="field">${L(`${s.n.split(' ')[0]} has ${rooms.length} room${rooms.length > 1 ? 's' : ''} assigned (${rooms.join(', ')}). Give them to:`, `${s.n.split(' ')[0]} के पास ${rooms.length} कमरे हैं (${rooms.join(', ')})। किसे दें:`)}
      <div class="seg wrap">${others.map(h => `<button data-act="admin:reassign" data-v="${h.id}" aria-pressed="${SF.reassign === h.id}">${avatar(h)} ${esc(h.n.split(' ')[0])}</button>`).join('')}<button data-act="admin:reassign" data-v="" aria-pressed="${!SF.reassign}">${L('Leave unassigned', 'किसी को नहीं')}</button></div></div>` : ''}
    <div class="field">${L('Reason (for your records)', 'कारण (रिकॉर्ड के लिए)')}<div class="seg">${reasons.map(([k, l]) => `<button data-act="admin:reason" data-v="${k}" aria-pressed="${SF.reason === k}">${l}</button>`).join('')}</div></div>
  </div>
  <div class="mf"><span class="grow"></span><button class="btn" data-act="close">${t('Cancel')}</button><button class="btn danger solid" data-act="admin:doremove">${L('Remove access', 'एक्सेस हटाएँ')}</button></div>`;
}
function staffAct(n, el){
  const s = el.dataset.id && DATA.staff.find(x => x.id === el.dataset.id);
  if (n === 'addstaff') { Object.assign(SF, {n:'', mobile:'', role:'housekeeper', err:{}}); openModal(addStaffModal); return true; }
  if (n === 'sfrole') { SF.role = el.dataset.v; renderOverlays(); return true; }
  if (n === 'savestaff') {
    SF.n = ($('#sf-n')?.value ?? SF.n).trim(); SF.err = {};
    if (SF.n.replace(/[^\p{L}]/gu, '').length < 2) SF.err.n = L('Enter their name', 'नाम लिखें');
    if (!mobileOk(SF.mobile)) SF.err.m = SF.mobile.length < 10 ? L('Mobile number needs 10 digits', 'मोबाइल नंबर 10 अंकों का होना चाहिए') : L('Indian mobile numbers start with 6, 7, 8 or 9', 'भारतीय मोबाइल नंबर 6, 7, 8 या 9 से शुरू होते हैं');
    else if (SF.mobile === HOTEL.mobile || DATA.staff.some(x => x.status !== 'removed' && x.mobile === SF.mobile)) SF.err.m = L('Someone on your staff already uses this number', 'यह नंबर पहले से किसी स्टाफ़ का है');
    if (SF.err.n || SF.err.m) { renderOverlays(); return true; }
    const id = SF.n.toLowerCase().replace(/[^a-z]/g, '').slice(0, 8) + Date.now().toString(36).slice(-3), c = STAFF_COLORS[DATA.staff.length % STAFF_COLORS.length];
    DATA.staff.push({id, n:SF.n, mobile:SF.mobile, role:SF.role, status:'invited', pin:false, last:'—', c});
    if (SF.role === 'housekeeper') HKS.push({id, n:SF.n, c});
    AD.history.unshift({who:me().n, what:`Added ${SF.n} as ${ROLES[SF.role].n[0]}`, from:'', to:'', when:'Just now'});
    S.modal = null; render(); toast(L(`${SF.n} added. Invite sent on WhatsApp to +91 ${fmtMobile(SF.mobile)}.`, `${SF.n} जोड़े गए। +91 ${fmtMobile(SF.mobile)} पर WhatsApp आमंत्रण भेजा।`)); return true;
  }
  if (n === 'remove') { SF.rm = s.id; SF.reason = 'left'; SF.reassign = HKS.find(h => h.id !== s.id)?.id || ''; if (!roomsOf(s.id).length) SF.reassign = ''; openModal(removeModal); return true; }
  if (n === 'reassign') { SF.reassign = el.dataset.v; renderOverlays(); return true; }
  if (n === 'reason') { SF.reason = el.dataset.v; renderOverlays(); return true; }
  if (n === 'doremove') {
    const x = DATA.staff.find(y => y.id === SF.rm), why = {left:'Left the job', role:'Moved to another role', other:'Other'}[SF.reason];
    roomsOf(x.id).forEach(no => { if (SF.reassign) assignRoom(no, SF.reassign); else { const h = DATA.hk[no]; delete h.who; delete h.phase; notifyAssign(no, null); } });
    DATA.push = DATA.push.filter(p => p.to !== x.id);
    const i = HKS.findIndex(h => h.id === x.id); if (i >= 0) HKS.splice(i, 1);
    Object.assign(x, {status:'removed', removed:`${fDay(0)} 2026 by ${me().n} · ${why}`});
    AD.history.unshift({who:me().n, what:`Removed ${x.n}’s access (${why})`, from:'', to:'', when:'Just now'});
    S.modal = null; render(); toast(L(`${x.n} can no longer sign in, and has been signed out everywhere.`, `${x.n} अब साइन इन नहीं कर सकते, हर जगह से साइन आउट।`)); return true;
  }
  if (n === 'restore') { s.status = 'active'; s.removed = ''; if (s.role === 'housekeeper' && !hkBy(s.id)) HKS.push({id:s.id, n:s.n, c:s.c}); render(); toast(L(`${s.n} can sign in again`, `${s.n} फिर से साइन इन कर सकते हैं`)); return true; }
  if (n === 'resetpw') { toast(s.status === 'invited' ? L(`Invite sent again to +91 ${fmtMobile(s.mobile)}`, `+91 ${fmtMobile(s.mobile)} पर फिर भेजा`) : L(`Password reset link sent on WhatsApp to ${s.n}. Their old password stops working.`, `${s.n} को WhatsApp पर रीसेट लिंक भेजा।`)); return true; }
  return false;
}
function staffInput(n, el){
  if (n === 'sfn') { SF.n = el.value; if (SF.err.n) { SF.err.n = ''; el.classList.remove('bad'); } return true; }
  if (n === 'sfm') { // digits only, max 10; pasted "+91 98370-12345" or "098370..." still works
    let d = el.value.replace(/\D/g, ''); if (d.length > 10 && d.startsWith('91')) d = d.slice(2); if (d.length > 10 && d.startsWith('0')) d = d.slice(1);
    SF.mobile = d.slice(0, 10); el.value = fmtMobile(SF.mobile); if (SF.err.m) { SF.err.m = ''; el.parentElement.classList.remove('bad'); } return true; }
  return false;
}
