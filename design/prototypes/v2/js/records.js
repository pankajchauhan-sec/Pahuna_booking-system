'use strict';
/* Pahuna prototype v2: Guests (profile: IDs masked, stays, consent) and Registers (police register, guest register,
   Form C for foreign guests), as in the product (apps/web/src/guests, apps/web/src/registers). Demo data only. */

const ID_NAME = {aadhaar:['Aadhaar', 'आधार'], passport:['Passport', 'पासपोर्ट'], driving_licence:['Driving licence', 'ड्राइविंग लाइसेंस']};
const VERIFIER = {typed:['Checksum OK', 'चेकसम सही'], qr:['UIDAI QR', 'UIDAI QR'], mrz:['MRZ checked', 'MRZ जाँचा']};
const STAY_STATUS = {inhouse:['In house', 'होटल में'], out:['Checked out', 'चेक-आउट'], confirmed:['Booked', 'बुक'], hold:['Hold', 'होल्ड']};
const countryOf = (g, lang = S.lang) => g.foreign ? (lang === 'hi' ? g.foreign.countryHi : g.foreign.country) : (lang === 'hi' ? 'भारत' : 'India');
const guestOf = b => DATA.guests.find(g => g.name === b.name);

/* ---------- Guests ---------- */
const GV = {q:'', limit:40, open:null, shown:{}};
register('guests', {
  title: () => L('Guests', 'मेहमान'),
  render(el){
    const q = GV.q.trim().toLowerCase(), digits = q.replace(/\D/g, '');
    const list = DATA.guests.filter(g => !q || g.name.toLowerCase().includes(q) || (digits.length >= 3 && g.phone.includes(digits)));
    el.innerHTML = `<div style="max-width:900px;margin:0 auto">
      <label class="gfind">${ic('search')}<input id="gq" data-in="guests:q" value="${esc(GV.q)}" placeholder="${L('Search guests by name or mobile', 'नाम या मोबाइल से मेहमान खोजें')}" maxlength="80" type="search" autocomplete="off" aria-label="${L('Search guests', 'मेहमान खोजें')}"></label>
      ${list.length === 0 ? `<div class="card empty">${L('No guests found.', 'कोई मेहमान नहीं मिला।')}</div> ` : `<ul class="card pad0 glist">${list.slice(0, GV.limit).map(g => `<li><button data-act="guests:open" data-v="${g.id}">
        <span class="avatar" style="background:var(--brand-soft);color:var(--brand)">${initials(g.name)}</span>
        <span class="grow" style="min-width:0"><b class="ellip" style="display:block">${esc(g.name)}${g.foreign ? ` <span class="muted xs" style="font-weight:600">${g.nat}</span>` : ''}</b><small class="muted num ellip" style="display:block">${fmtMobile(g.phone)} · ${esc(g.city)}</small></span>
        ${g.inHouse ? `<span class="tag t-occ">${L('In house', 'होटल में')}</span>` : ''}
        <span class="r small muted">${g.stays.length} ${g.stays.length === 1 ? L('stay', 'ठहराव') : L('stays', 'ठहराव')}<small style="display:block">${fDay(g.last)}</small></span></button></li>`).join('')}</ul>
        ${list.length > GV.limit ? `<div style="text-align:center;margin-top:12px"><button class="btn" data-act="guests:more">${L(`Show more (${list.length - GV.limit})`, `और दिखाएँ (${list.length - GV.limit})`)}</button></div>` : ''}`}
    </div>`;
  },
  act(n, el){
    if (n === 'open') { GV.open = el.dataset.v; openModal(guestModal, 'wide'); return; }
    if (n === 'more') { GV.limit += 60; render(); return; }
    const g = DATA.guests.find(x => x.id === GV.open); if (!g) return;
    if (n === 'show') { GV.shown[g.id] = true; renderOverlays(); toast(L('Full number shown. This look is logged with your name.', 'पूरा नंबर दिखाया। यह आपके नाम से लॉग हुआ।')); return; }
    if (n === 'consent') { g.marketing = !g.marketing; (g.consents ||= []).unshift({at:clock(Date.now()), granted:g.marketing}); renderOverlays(); toast(L('Saved', 'सेव हुआ')); }
  },
  input(n, el){ if (n === 'q') { GV.q = el.value; GV.limit = 40; render(); } }
});
function guestModal(){
  const g = DATA.guests.find(x => x.id === GV.open);
  const fullNo = g.foreign && GV.shown[g.id] ? g.foreign.passport : g.masked;
  const row = (k, v) => v ? `<dt>${k}</dt><dd>${esc(v)}</dd>` : '';
  return `<div class="mh"><div class="grow"><h2>${esc(g.name)}</h2><div class="muted small num">${[fmtMobile(g.phone), g.city, countryOf(g)].map(esc).join(' · ')}</div></div><button class="btn ghost icon" data-act="close" aria-label="${t('Close')}">${ic('x')}</button></div>
  <div class="mb stack" style="gap:18px">
    <dl class="kv kv2">${row(L('Father / husband', 'पिता / पति'), g.careOf)}${row(L('Gender', 'लिंग'), g.gender === 'F' ? L('Female', 'महिला') : L('Male', 'पुरुष'))}${row(L('Birth year', 'जन्म वर्ष'), String(g.birthYear))}${row(L('Address', 'पता'), g.address)}</dl>
    <section><h3 style="margin-bottom:8px">${L('ID documents', 'पहचान पत्र')}</h3>
      <div class="idrow"><b>${L(...ID_NAME[g.idType])}</b><span class="num" style="letter-spacing:.06em">${esc(fullNo)}</span>
        ${g.verifier ? `<span class="tag t-vac">${ic('shield')}${L(...VERIFIER[g.verifier])}</span>` : ''}
        ${g.foreign ? `<span class="small muted">${countryOf(g)} · ${L('valid till', 'वैध')} 09/2031</span>` : ''}<span class="grow"></span>
        ${g.foreign && !GV.shown[g.id] ? `<button class="btn sm" data-act="guests:show">${ic('eye', 'sm')}${L('Show full number', 'पूरा नंबर दिखाएँ')}</button>` : ''}</div>
      <p class="xs muted row" style="gap:6px;margin-top:8px">${ic('eye', 'sm')}${L('Every look at a full number or a photo is logged with your name. An Aadhaar number is never kept in full.', 'पूरा नंबर या फ़ोटो देखना आपके नाम से लॉग होता है। आधार नंबर कभी पूरा नहीं रखा जाता।')}</p></section>
    <section><h3 style="margin-bottom:8px">${L('Stays', 'ठहराव')}</h3>
      <ul class="card pad0 staylist">${g.stays.map(s => `<li><b class="num">${esc(s.ref)}</b><span>${fDay(s.ci)} – ${fDay(s.co)}</span><span class="muted">${L('Room', 'कमरा')} ${s.room}</span>
        ${s.b.with ? `<span class="tag t-brand">${L('with', 'साथ')} ${esc(s.b.with.name)}</span>` : ''}<span class="muted">${esc(s.comingFrom)} → ${esc(s.goingTo)} · ${L(...PURPOSES[s.purpose])}</span><span class="grow"></span><span class="xs muted" style="font-weight:700">${L(...STAY_STATUS[s.status] || ['', ''])}</span></li>`).join('')}</ul></section>
    <section><h3 style="margin-bottom:8px">${L('Consent', 'सहमति')}</h3>
      <div class="idrow">${ic('msg')}<span class="grow">${g.marketing ? L('Agreed to offers on WhatsApp / SMS.', 'WhatsApp / SMS पर ऑफ़र के लिए सहमत।') : L('No offers on WhatsApp / SMS.', 'WhatsApp / SMS पर ऑफ़र नहीं।')}</span>
        <button class="btn sm" data-act="guests:consent">${g.marketing ? L('Stop offers', 'ऑफ़र बंद करें') : L('Guest agrees to offers', 'मेहमान ऑफ़र चाहते हैं')}</button></div></section>
  </div>
  <div class="mf"><span class="grow"></span><button class="btn" data-act="close">${t('Close')}</button></div>`;
}

/* ---------- Registers ---------- */
const RV = {tab:'police', preset:'today', lang:null, fc:null, ref:'', copied:''};
const REG_PRESETS = [['today', 'Today', 'आज', [0, 0]], ['7', '7 days', '7 दिन', [-6, 0]], ['30', '30 days', '30 दिन', [-29, 0]]];
const REG_COLS = {
  guest:{en:'Guest register', hi:'अतिथि रजिस्टर', cols:[['serial', 'S. no.', 'क्र.'], ['arrivedOn', 'Arrival date', 'आगमन तिथि'], ['arrivedTime', 'Arrival time', 'आगमन समय'], ['name', 'Name', 'नाम'], ['party', 'Main guest / with', 'मुख्य अतिथि / साथ में'],
    ['nationality', 'Nationality', 'राष्ट्रीयता'], ['address', 'Address', 'पता'], ['phone', 'Mobile', 'मोबाइल'], ['idType', 'ID', 'पहचान पत्र'], ['idNumber', 'ID number', 'पहचान संख्या'], ['room', 'Room', 'कमरा'], ['persons', 'Persons', 'व्यक्ति'],
    ['comingFrom', 'Coming from', 'कहाँ से'], ['goingTo', 'Going to', 'कहाँ जाएँगे'], ['purpose', 'Purpose', 'उद्देश्य'], ['departedOn', 'Departure date', 'प्रस्थान तिथि'], ['departedTime', 'Departure time', 'प्रस्थान समय']]},
  police:{en:'Police register (daily guest list)', hi:'पुलिस रजिस्टर (दैनिक अतिथि सूची)', cols:[['serial', 'S. no.', 'क्र.'], ['arrivedOn', 'Arrival', 'आगमन'], ['name', 'Name', 'नाम'], ['party', 'Main guest / with', 'मुख्य अतिथि / साथ में'], ['careOf', "Father's / husband's name", 'पिता / पति का नाम'],
    ['age', 'Age', 'आयु'], ['gender', 'Gender', 'लिंग'], ['nationality', 'Nationality', 'राष्ट्रीयता'], ['address', 'Permanent address', 'स्थायी पता'], ['phone', 'Mobile', 'मोबाइल'], ['idType', 'ID type', 'पहचान पत्र'], ['idNumber', 'ID number', 'पहचान संख्या'],
    ['persons', 'Persons with them', 'साथ में व्यक्ति'], ['room', 'Room', 'कमरा'], ['comingFrom', 'Coming from', 'कहाँ से'], ['goingTo', 'Going to', 'कहाँ जाएँगे'], ['purpose', 'Purpose', 'उद्देश्य'], ['departedOn', 'Departure', 'प्रस्थान']]}
};
function registerRows(kind, r, lang){
  const Lg = (en, hi) => lang === 'hi' ? hi : en;
  const stays = DATA.guests.flatMap(g => g.stays.map(s => ({g, s}))).filter(({s}) => ['inhouse', 'out'].includes(s.status) && s.ci <= r[1] && s.co >= r[0] && s.ci <= 0)
    .sort((a, b) => a.s.ci - b.s.ci || a.s.inTime.localeCompare(b.s.inTime));
  const rows = []; let n = 0;
  stays.forEach(({g, s}) => {
    const b = s.b, dep = s.outTime ? (kind === 'police' ? `${fNum(s.co)} ${s.outTime}` : fNum(s.co)) : `(${fNum(s.co)})`;
    const base = {arrivedOn: kind === 'police' ? `${fNum(s.ci)} ${s.inTime}` : fNum(s.ci), arrivedTime:s.inTime, nationality:countryOf(g, lang), address:g.address, phone:fmtMobile(g.phone), room:s.room,
      comingFrom:s.comingFrom, goingTo:s.goingTo, purpose:Lg(...PURPOSES[s.purpose]), departedOn:dep, departedTime:s.outTime || ''};
    rows.push({...base, serial:++n, name:g.name, party:Lg('Main guest', 'मुख्य अतिथि'), careOf:g.careOf.replace(/^[SDW]\/O: /, ''), age:String(2026 - g.birthYear), gender:g.gender, idType:Lg(...ID_NAME[g.idType]), idNumber:g.masked,
      persons: String(kind === 'police' ? Math.max(0, b.pax - 1) : b.pax)});
    if (b.with) rows.push({...base, serial:++n, name:b.with.name, party:Lg(`Spouse, with ${g.name}`, `पति / पत्नी, ${g.name} के साथ`), careOf:'', age:String(2026 - b.with.birthYear), gender:b.with.gender, idType:Lg('Aadhaar', 'आधार'), idNumber:b.with.masked, persons:''});
  });
  return rows;
}
const regTable = (kind, rows, lang) => `<table class="tbl regtbl"><thead><tr>${REG_COLS[kind].cols.map(c => `<th>${lang === 'hi' ? c[2] : c[1]}</th>`).join('')}</tr></thead>
  <tbody>${rows.map(r => `<tr>${REG_COLS[kind].cols.map(([k], j) => { const v = String(r[k] ?? ''); return `<td class="${j === 0 ? 'num muted' : ''}${v.length > 22 ? ' wide' : ''}">${esc(v)}</td>`; }).join('')}</tr>`).join('')}</tbody></table>`;

// Form C: the FRRO portal's fields in its order (packages/domain FORM_C_FIELDS).
const FORM_C = [['surname', 'Surname', 'उपनाम'], ['givenName', 'Given name', 'नाम'], ['gender', 'Gender', 'लिंग'], ['birthDate', 'Date of birth', 'जन्म तिथि'], ['nationality', 'Nationality', 'राष्ट्रीयता'],
  ['addressAbroad', 'Address in country of residence', 'अपने देश का पता'], ['passportNumber', 'Passport number', 'पासपोर्ट नंबर'], ['passportIssuedAt', 'Passport: place of issue', 'पासपोर्ट: जारी करने का स्थान'],
  ['passportIssuedOn', 'Passport: date of issue', 'पासपोर्ट: जारी करने की तिथि'], ['passportExpires', 'Passport: valid till', 'पासपोर्ट: वैध तिथि'], ['visaNumber', 'Visa number', 'वीज़ा नंबर'], ['visaType', 'Visa type', 'वीज़ा प्रकार'],
  ['visaIssuedAt', 'Visa: place of issue', 'वीज़ा: जारी करने का स्थान'], ['visaIssuedOn', 'Visa: date of issue', 'वीज़ा: जारी करने की तिथि'], ['visaExpires', 'Visa: valid till', 'वीज़ा: वैध तिथि'],
  ['arrivedIndiaOn', 'Date of arrival in India', 'भारत आगमन की तिथि'], ['portOfArrival', 'Port of arrival in India', 'भारत में आगमन का पोर्ट'], ['arrivedFrom', 'Arrived from (city, country)', 'कहाँ से आए'],
  ['hotelArrival', 'Date and time of arrival at hotel', 'होटल आगमन की तिथि व समय'], ['stayDays', 'Intended stay (days)', 'ठहरने के दिन'], ['employedInIndia', 'Employed in India', 'भारत में नौकरी'],
  ['purpose', 'Purpose of visit', 'यात्रा का उद्देश्य'], ['nextDestination', 'Next destination', 'अगला गंतव्य'], ['contactIndia', 'Contact number in India', 'भारत में संपर्क नंबर'], ['roomNumber', 'Room number', 'कमरा नंबर']];
const formCs = () => DATA.guests.filter(g => g.foreign).map(g => ({g, s:g.stays[0], f:g.foreign}));
const fcDue = x => x.f.status === 'pending' ? (x.s.ci + 1 < 0 ? 'overdue' : 'pending') : 'submitted';
function formCValues({g, s, f}){
  const dmy = i => fNum(i).replaceAll('-', '/'), [given, ...rest] = g.name.split(' ');
  return {surname:rest.join(' '), givenName:given, gender:f.g, birthDate:f.born, nationality:f.country, addressAbroad:f.abroad, passportNumber:f.passport, passportIssuedAt:f.from.split(',')[1]?.trim() || f.country,
    passportIssuedOn:'12/09/2021', passportExpires:'11/09/2031', visaNumber:f.visa, visaType:f.visaType, visaIssuedAt:f.visa ? f.country : '', visaIssuedOn:f.visa ? '02/10/2026' : '', visaExpires:f.visa ? '01/01/2027' : '',
    arrivedIndiaOn:dmy(s.ci - 3), portOfArrival:f.port, arrivedFrom:f.from, hotelArrival:`${dmy(s.ci)} ${s.inTime}`, stayDays:String(s.co - s.ci), employedInIndia:'No', purpose:'Tourism', nextDestination:f.next,
    contactIndia:HOTEL.ph.replace('+91 ', '0'), roomNumber:s.room};
}
register('registers', {
  title: () => L('Registers', 'रजिस्टर'),
  badge: () => formCs().filter(x => x.f.status === 'pending').length || '',
  hot: true,
  render(el){
    const due = formCs().filter(x => x.f.status === 'pending').length;
    el.innerHTML = `<div class="tabs" role="tablist">${[['police', 'Police register', 'पुलिस रजिस्टर'], ['guest', 'Guest register', 'अतिथि रजिस्टर'], ['formc', 'Form C', 'Form C']].map(([k, en, hi]) =>
      `<button data-act="registers:tab" data-v="${k}" aria-current="${RV.tab === k ? 'page' : 'false'}">${L(en, hi)}${k === 'formc' && due ? ` <span class="cnt hot">${due}</span>` : ''}</button>`).join('')}</div>
      ${RV.tab === 'formc' ? formCList() : registerView(RV.tab)}`;
  },
  act(n, el){
    if (n === 'tab') RV.tab = el.dataset.v;
    else if (n === 'preset') RV.preset = el.dataset.v;
    else if (n === 'lang') RV.lang = el.dataset.v;
    else if (n === 'csv') { toast(L('In Pahuna this downloads the register as Excel (CSV), and the download is logged.', 'Pahuna में यह रजिस्टर Excel (CSV) में डाउनलोड करता है, और डाउनलोड लॉग होता है।')); return; }
    else if (n === 'print') { const lang = RV.lang || S.lang, k = RV.tab, rg = REG_PRESETS.find(p => p[0] === RV.preset)[3];
      printDoc(`<div class="paper a4l"><h2>${lang === 'hi' ? REG_COLS[k].hi : REG_COLS[k].en}</h2><p class="muted" style="margin:2px 0 10px">${esc(HOTEL.n)}, ${esc(HOTEL.city)} · ${fNum(rg[0])}${rg[0] !== rg[1] ? ' – ' + fNum(rg[1]) : ''}</p>${regTable(k, registerRows(k, rg, lang), lang)}</div>`, 'a4l'); return; }
    else if (n === 'fc') { RV.fc = el.dataset.v; RV.ref = ''; RV.copied = ''; openModal(formCModal, 'wide'); return; }
    else if (n === 'copy') { const x = formCs().find(y => y.g.id === RV.fc), v = formCValues(x)[el.dataset.k]; navigator.clipboard?.writeText(v).catch(() => {}); RV.copied = el.dataset.k; renderOverlays(); setTimeout(() => { if (RV.copied === el.dataset.k) { RV.copied = ''; renderOverlays(); } }, 1500); return; }
    else if (n === 'fcprint') { const x = formCs().find(y => y.g.id === RV.fc), v = formCValues(x); printDoc(`<div class="paper a4"><h2 style="margin-bottom:12px">Form C · ${esc(x.g.name)}</h2><table><tbody>${FORM_C.map(([k, en], i) => `<tr><td class="muted" style="padding:5px 8px 5px 0">${i + 1}. ${en}</td><td style="font-weight:600">${esc(v[k])}</td></tr>`).join('')}</tbody></table></div>`, 'a4'); return; }
    else if (n === 'submitted') { const x = formCs().find(y => y.g.id === RV.fc); Object.assign(x.f, {status:'submitted', ref:RV.ref.trim(), by:me().n}); S.modal = null; toast(L('Form C marked as submitted', 'Form C जमा के रूप में दर्ज')); }
    render();
  },
  input(n, el){ if (n === 'ref') { el.value = el.value.toUpperCase().replace(/[^A-Z0-9/ -]/g, '').slice(0, 40); RV.ref = el.value; } }
});
function registerView(kind){
  const lang = RV.lang || S.lang, rg = REG_PRESETS.find(p => p[0] === RV.preset)[3], rows = registerRows(kind, rg, lang), main = rows.filter(r => !r.party.includes(',')).length;
  return `<div class="toolbar">
    <div class="seg" role="group" aria-label="${L('Period', 'अवधि')}">${REG_PRESETS.map(([k, en, hi]) => `<button data-act="registers:preset" data-v="${k}" aria-pressed="${RV.preset === k}">${L(en, hi)}</button>`).join('')}</div>
    <div class="seg" role="group" aria-label="${L('Register language', 'रजिस्टर की भाषा')}"><button data-act="registers:lang" data-v="en" aria-pressed="${lang === 'en'}">English</button><button data-act="registers:lang" data-v="hi" aria-pressed="${lang === 'hi'}">हिन्दी</button></div>
    <span class="grow"></span><button class="btn" data-act="registers:csv">${ic('download')}Excel (CSV)</button><button class="btn primary" data-act="registers:print" ${rows.length ? '' : 'disabled'}>${ic('print')}${t('Print')}</button></div>
  <p class="small muted" style="margin:0 0 8px">${lang === 'hi' ? REG_COLS[kind].hi : REG_COLS[kind].en} · ${fNum(rg[0])}${rg[0] !== rg[1] ? ' – ' + fNum(rg[1]) : ''} · ${rows.length} ${L('guests', 'मेहमान')} (${main} ${L('bookings', 'बुकिंग')}) · ${L('ID numbers are masked', 'ID नंबर छिपे हुए')}</p>
  ${rows.length ? `<div class="card pad0" style="overflow:auto" data-scroll="reg">${regTable(kind, rows, lang)}</div>` : `<div class="card empty">${ic('idcard', 'lg')}<p>${L('Nobody stayed on these dates.', 'इन तारीख़ों में कोई नहीं ठहरा।')}</p></div>`}`;
}
function formCList(){
  const list = formCs().sort((a, b) => (a.f.status === 'pending' ? 0 : 1) - (b.f.status === 'pending' ? 0 : 1));
  return `<div class="note info" style="margin-bottom:14px">${ic('shield')}<span>${L('Every foreign guest is reported to the FRRO within 24 hours of arrival. Open a form, copy each field into the FRRO portal, then mark it submitted. Pahuna reminds the desk until it is done.', 'हर विदेशी मेहमान की सूचना आगमन के 24 घंटे के अंदर FRRO को देनी होती है। फ़ॉर्म खोलें, हर फ़ील्ड FRRO पोर्टल में कॉपी करें, फिर "जमा किया" दबाएँ।')}</span></div>
  <div class="stack" style="gap:8px">${list.map(x => { const st = fcDue(x), dueDay = x.s.ci + 1;
    return `<button class="card fcrow" data-act="registers:fc" data-v="${x.g.id}"><span class="tag ${st === 'submitted' ? 't-vac' : st === 'overdue' ? 't-red' : 't-dueout'}">${st === 'submitted' ? L('Submitted', 'जमा किया') : st === 'overdue' ? L('Overdue', 'देर हो गई') : L('To file', 'भरना है')}</span>
      <b class="grow">${esc(x.g.name)} <span class="muted" style="font-weight:500">· ${x.g.nat} · ${L('Room', 'कमरा')} ${x.s.room}</span></b>
      <span class="small muted">${st === 'submitted' ? `${esc(x.f.by)}${x.f.ref ? ' · ' + esc(x.f.ref) : ''}` : L(`Due by ${fDay(dueDay)} ${x.s.inTime}`, `${fDay(dueDay)} ${x.s.inTime} तक`)}</span>${ic('arrow', 'sm')}</button>`; }).join('')}</div>`;
}
function formCModal(){
  const x = formCs().find(y => y.g.id === RV.fc), v = formCValues(x), pending = x.f.status === 'pending';
  return `<div class="mh"><div class="grow"><h2>Form C · ${esc(x.g.name)}</h2><div class="muted small">${L('In the FRRO portal’s order. Opening this form is logged.', 'FRRO पोर्टल के क्रम में। यह फ़ॉर्म खोलना लॉग होता है।')}</div></div><button class="btn ghost icon" data-act="close" aria-label="${t('Close')}">${ic('x')}</button></div>
  <div class="mb"><ol class="fclist">${FORM_C.map(([k, en, hi], i) => `<li><span class="num xs muted">${i + 1}</span><span class="grow" style="min-width:0"><small class="muted">${L(en, hi)}</small><b class="ellip">${esc(v[k]) || '—'}</b></span>
    ${v[k] ? `<button class="btn ghost icon sm ${RV.copied === k ? 'copied' : ''}" data-act="registers:copy" data-k="${k}" aria-label="${L('Copy', 'कॉपी')}: ${L(en, hi)}">${ic(RV.copied === k ? 'check' : 'copy', 'sm')}</button>` : ''}</li>`).join('')}</ol>
    ${pending ? `<label class="field" style="max-width:320px;margin-top:14px">${L('FRRO reference (if shown)', 'FRRO संदर्भ (अगर दिखे)')}<input class="inp num" id="fc-ref" data-in="registers:ref" value="${esc(RV.ref)}" maxlength="40" autocomplete="off"><span class="hint">${L('Optional. Shown by the portal after you submit.', 'वैकल्पिक। जमा करने के बाद पोर्टल दिखाता है।')}</span></label>`
      : `<div class="note ok" style="margin-top:14px">${ic('check')}<span>${L('Already submitted', 'पहले ही जमा हो चुका')}${x.f.ref ? ' · ' + esc(x.f.ref) : ''}</span></div>`}</div>
  <div class="mf"><span class="grow"></span><button class="btn" data-act="close">${t('Close')}</button><button class="btn" data-act="registers:fcprint">${ic('print')}${t('Print')}</button>${pending ? `<button class="btn primary" data-act="registers:submitted">${ic('check')}${L('Mark as submitted', 'जमा किया')}</button>` : ''}</div>`;
}
