'use strict';
/* Pahuna prototype v2: Restaurant POS (Petpooja-style): tables, order screen, KOT by station, bill, settle, print. */

const PS = {view:'tables', type:'dine', area:'Restaurant', oid:null, cat:'Starters', q:'', settle:null, take:12};
const CATS = [...new Set(DATA.menu.map(m => m.cat))];
const CAT_HI = {'Starters':'स्टार्टर','Tandoor':'तंदूर','Main course':'मेन कोर्स','Breads':'रोटियाँ','Rice':'चावल','Beverages':'पेय','Desserts':'मिठाई'};
const orderOf = id => DATA.orders.find(o => o.id === id);
const labelOf = o => o.type === 'dine' ? L('Table', 'टेबल') + ' ' + o.table.slice(1) : o.type === 'room' ? t('Room') + ' ' + o.room : o.type === 'deliv' ? L('Delivery', 'डिलीवरी') + ' #' + o.no : L('Takeaway', 'टेकअवे') + ' #' + o.no;
function totals(o){
  const sub = sum(o.items, l => itemById(l.id).price * l.q), disc = Math.round(sub * (o.disc || 0) / 100), taxable = sub - disc, tax = Math.round(taxable * 5) / 100, raw = taxable + tax, total = Math.round(raw);
  return {sub, disc, taxable, cgst:tax / 2, sgst:tax / 2, ro:total - raw, total};
}
function newOrder(type, extra = {}){
  const o = {id:'O' + Date.now(), type, items:[], opened:Date.now(), status:'running', waiter:'Sunil', covers:2, cust:null, disc:0, no: type === 'dine' || type === 'room' ? null : PS.take++, ...extra};
  DATA.orders.push(o); return o;
}
function sendKot(o){
  const fresh = o.items.filter(l => !l.kot); if (!fresh.length) return [];
  const by = {}; fresh.forEach(l => { const st = itemById(l.id).st; (by[st] = by[st] || []).push(l); });
  const made = Object.entries(by).map(([st, lines]) => { const no = DATA.kotNo++; lines.forEach(l => l.kot = no); DATA.kots.push({no, st, label:labelOf(o), order:o.id, at:Date.now(), items:lines.map(l => ({id:l.id, q:l.q, note:l.note, done:false})), bumped:false}); return `#${no} → ${STATIONS[st][0]}`; });
  return made;
}
function makeBill(o, mode){
  const T = totals(o);
  return {id:'R' + Date.now(), kind:'rest', no:`R/26-27/${String(DATA.billNo++).padStart(4, '0')}`, day:0, time:new Date().toTimeString().slice(0, 5), hour:new Date().getHours(), who:labelOf(o), items:o.items.map(l => ({id:l.id, q:l.q})), sub:T.sub, disc:T.disc, total:T.total, mode, status: mode === 'Due' ? 'due' : 'paid', waiter:o.waiter, cust:o.cust};
}

register('pos', {
  title: () => t('Restaurant'),
  badge: () => DATA.orders.length || '',
  render(el){ el.innerHTML = PS.view === 'order' && orderOf(PS.oid) ? orderView() : tablesView(); },
  act(n, el){ posAct(n, el); },
  input(n, el){
    if (n === 'q') { PS.q = el.value; render(); }
    else if (n === 'cust') { const o = orderOf(PS.oid); const d = mobileInput(el); o.custPhone = fmtMobile(d); o.cust = d.length >= 10 ? (DATA.customers[d.slice(-10)] ? {phone:d.slice(-10), ...DATA.customers[d.slice(-10)]} : {phone:d.slice(-10), name:'', visits:0, points:0, isNew:true}) : null; render(); }
    else if (n === 'tender') { PS.settle.tender = +el.value.replace(/\D/g, '') || 0; render(); }
    else if (n === 'sroom') { PS.settle.room = el.value; render(); }
    else if (n === 'split') { PS.settle.split[+el.dataset.i].amt = +el.value.replace(/\D/g, '') || 0; render(); }
  },
  key(e){
    if (PS.view === 'order' && !S.modal && e.key === 'Escape') { PS.view = 'tables'; render(); }
  }
});

function tablesView(){
  const todayBills = DATA.bills.filter(b => b.kind === 'rest' && b.day === 0), sales = sum(todayBills, b => b.total), running = DATA.orders, runVal = sum(running, o => totals(o).total);
  const pendingK = DATA.kots.filter(k => !k.bumped).length;
  const types = [['dine', t('Dine-in'), 'food'], ['take', t('Takeaway'), 'bag'], ['deliv', t('Delivery'), 'bike'], ['room', t('Room service'), 'bed']].filter(([k]) => k !== 'room' || has('rooms'));
  let body;
  if (PS.type === 'dine') {
    const tables = DATA.tables.filter(x => x.area === PS.area);
    body = `<div class="row wrap" style="margin-bottom:12px"><div class="seg">${['Restaurant','Terrace'].map(a => `<button data-act="pos:area" data-v="${a}" aria-pressed="${PS.area === a}">${a === 'Restaurant' ? L('Main hall', 'मुख्य हॉल') : L('Terrace', 'टैरेस')}</button>`).join('')}</div><span class="grow"></span>
      <div class="legend"><span><i style="border:1.5px dashed var(--line-2)"></i>${L('Free', 'खाली')}</span><span><i style="background:var(--occ)"></i>${L('Running', 'चालू')}</span><span><i style="background:var(--amber)"></i>${L('Bill printed', 'बिल प्रिंट')}</span></div></div>
    <div class="tables">${tables.map(tb => { const o = DATA.orders.find(x => x.type === 'dine' && x.table === tb.id); const T = o && totals(o);
      return `<button class="tbl-card ${!o ? 'blank' : o.status === 'printed' ? 'printed' : 'running'}" data-act="pos:table" data-v="${tb.id}">
        <span class="tn">${tb.id.slice(1)}</span>${o ? `<span class="st tag ${o.status === 'printed' ? 't-amber' : 't-occ'}">${o.status === 'printed' ? L('Bill printed', 'बिल प्रिंट') : L('Running', 'चालू')}</span>` : ''}
        <span class="meta">${ic('users', 'sm')}${o ? `${o.covers} ${L('guests', 'मेहमान')}` : `${tb.seats} ${L('seats', 'सीटें')}`}</span>
        ${o ? `<span class="meta">${ic('clock', 'sm')}${minsAgo(o.opened)} ${L('min', 'मिनट')} · ${o.waiter}</span>` : ''}
        <span class="amt">${o ? inr.format(T.total) : `<span class="muted small" style="font-weight:500">${L('Tap to start', 'शुरू करें')}</span>`}</span></button>`; }).join('')}</div>`;
  } else {
    const list = DATA.orders.filter(o => o.type === PS.type);
    body = `<div class="row" style="margin-bottom:12px"><span class="grow muted small">${PS.type === 'room' ? L('Orders are added to the guest’s room bill unless they pay now.', 'ऑर्डर मेहमान के कमरे के बिल में जुड़ते हैं।') : PS.type === 'deliv' ? L('Zomato / Swiggy orders will appear here automatically once those integrations are switched on (later phase).', 'Zomato / Swiggy ऑर्डर बाद में यहाँ अपने आप आएँगे।') : ''}</span>
      ${PS.type === 'room' ? `<select class="inp sm" style="width:auto" id="rsroom">${DATA.bookings.filter(b => b.status === 'inhouse').map(b => `<option value="${b.room}">${t('Room')} ${b.room} · ${esc(b.name)}</option>`).join('')}</select>` : ''}
      <button class="btn primary" data-act="pos:neworder">${ic('plus')}${L('New order', 'नया ऑर्डर')}</button></div>
      <div class="tables">${list.map(o => `<button class="tbl-card ${o.status === 'printed' ? 'printed' : 'running'}" data-act="pos:open" data-v="${o.id}"><span class="tn" style="font-size:16px">${esc(labelOf(o))}</span><span class="meta">${ic('clock', 'sm')}${minsAgo(o.opened)}m${o.cust?.name ? ' · ' + esc(o.cust.name) : ''}</span><span class="amt">${inr.format(totals(o).total)}</span></button>`).join('') || `<div class="card empty" style="grid-column:1/-1">${L('No running orders', 'कोई चालू ऑर्डर नहीं')}</div>`}</div>`;
  }
  return `<div class="kpis">
      <div class="kpi"><span class="l">${L("Today's restaurant sales", 'आज की रेस्टोरेंट बिक्री')}</span><span class="v">${inr.format(sales)}</span><span class="d muted">${todayBills.length} ${L('bills settled', 'बिल')}</span></div>
      <div class="kpi"><span class="l">${L('Running orders', 'चालू ऑर्डर')}</span><span class="v">${running.length}</span><span class="d muted">${inr.format(runVal)} ${L('not yet billed', 'अभी बिल नहीं हुआ')}</span></div>
      <div class="kpi"><span class="l">${L('KOTs in kitchen', 'किचन में KOT')}</span><span class="v">${pendingK}</span><span class="d muted">${DATA.kots.filter(k => !k.bumped && minsAgo(k.at) >= 20).length} ${L('late (20 min+)', 'देर से (20 मिनट+)')}</span></div>
      <div class="kpi"><span class="l">${L('Out of stock', 'स्टॉक ख़त्म')}</span><span class="v">${DATA.menu.filter(m => m.oos).length}</span><span class="d muted">${L('items hidden from captains', 'आइटम छिपे हैं')}</span></div></div>
    <div class="pos-top"><div class="seg" role="group" aria-label="Order type">${types.map(([k, l, i]) => `<button data-act="pos:type" data-v="${k}" aria-pressed="${PS.type === k}">${ic(i, 'sm')}${l} ${DATA.orders.filter(o => o.type === k).length ? `<span class="tag t-occ" style="padding:0 6px">${DATA.orders.filter(o => o.type === k).length}</span>` : ''}</button>`).join('')}</div>
      <span class="grow"></span><button class="btn" data-act="pos:stock">${ic('alert')}${L('Menu availability', 'मेन्यू उपलब्धता')}</button><a class="btn" href="#kds">${ic('chef')}${L('Kitchen display', 'किचन डिस्प्ले')}</a><a class="btn" href="#billing">${ic('chart')}${L('Day summary', 'दिन का सारांश')}</a></div>
    ${body}`;
}

function orderView(){
  const o = orderOf(PS.oid), T = totals(o), q = PS.q.trim().toLowerCase();
  const items = DATA.menu.filter(m => q ? (m.n.toLowerCase().includes(q) || m.hi.includes(q) || m.code.toLowerCase() === q) : m.cat === PS.cat);
  const qty = id => sum(o.items.filter(l => l.id === id), l => l.q);
  const sent = {}; o.items.filter(l => l.kot).forEach(l => (sent[l.kot] = sent[l.kot] || []).push(l));
  const fresh = o.items.filter(l => !l.kot);
  const line = (l, locked) => { const it = itemById(l.id), i = o.items.indexOf(l);
    return `<div class="cl"><div><div class="nm"><span class="vg ${it.veg ? '' : 'nv'}" style="vertical-align:-2px;margin-right:6px"></span>${esc(itemName(it))}</div>${l.note ? `<div class="nt">» ${esc(l.note)}</div>` : ''}${!locked ? `<button class="btn ghost sm" style="padding:0 4px;min-height:22px;font-size:12px" id="mod-${i}" data-pop="1" data-act="pos:modpop" data-i="${i}">${ic('plus', 'sm')}${L('Note', 'नोट')}</button>` : ''}</div>
      ${locked ? `<span class="muted small num">× ${l.q}</span>` : `<div class="stepper sm"><button data-act="pos:dec" data-i="${i}">−</button><output>${l.q}</output><button data-act="pos:inc" data-i="${i}">+</button></div>`}
      <span class="amt">${inr.format(it.price * l.q)}${locked ? `<button class="btn ghost icon sm" style="width:22px;min-height:22px;margin-left:2px" title="${L('Void (needs manager PIN)', 'हटाएँ (मैनेजर PIN)')}" data-act="pos:void">${ic('x', 'sm')}</button>` : ''}</span></div>`; };
  const custBox = o.cust ? (o.cust.isNew ? `<div class="cust">${ic('star', 'sm')}<span class="grow">${L('New customer · they will start earning points', 'नए ग्राहक · पॉइंट्स शुरू होंगे')}</span></div>` : `<div class="cust">${ic('star', 'sm')}<span class="grow"><b>${esc(o.cust.name)}</b> · ${o.cust.visits} ${L('visits', 'बार आए')} · ${inr.format(o.cust.spent)} · <b>${o.cust.points} ${L('points', 'पॉइंट्स')}</b></span></div>`) : '';
  return `<div class="pos">
    <nav class="cats" aria-label="Categories">${CATS.map(c => `<button data-act="pos:cat" data-v="${c}" aria-pressed="${!q && PS.cat === c}">${S.lang === 'hi' ? CAT_HI[c] : c}<span class="xs" style="opacity:.7">${DATA.menu.filter(m => m.cat === c).length}</span></button>`).join('')}</nav>
    <div class="items-wrap">
      <div class="gsearch" style="cursor:auto;min-width:0">${ic('search', 'sm')}<input id="posq" data-in="pos:q" value="${esc(PS.q)}" placeholder="${L('Search dish or type its code, e.g. T1', 'डिश खोजें या कोड लिखें, जैसे T1')}" style="border:0;outline:0;background:none;flex:1;height:34px" autocomplete="off">${PS.q ? `<button class="btn ghost icon sm" data-act="pos:clearq">${ic('x', 'sm')}</button>` : ''}</div>
      <div class="items" data-scroll="items">${items.map(m => `<button class="item ${m.oos ? 'oos' : ''}" data-act="pos:add" data-v="${m.id}" ${m.oos ? 'aria-disabled="true"' : ''}>${qty(m.id) ? `<span class="inq">${qty(m.id)}</span>` : ''}
        <span class="row" style="gap:6px;align-items:flex-start"><span class="vg ${m.veg ? '' : 'nv'}" style="margin-top:2px"></span><span class="nm">${esc(itemName(m))}</span></span>
        <span class="pr"><span class="num">${inr.format(m.price)}</span>${m.oos ? `<span class="tag t-red">${L('Out of stock', 'ख़त्म')}</span>` : `<span class="code">${m.code}</span>`}</span></button>`).join('') || `<div class="empty" style="grid-column:1/-1">${L('No dish matches', 'कोई डिश नहीं मिली')}</div>`}</div>
    </div>
    <aside class="cart">
      <div class="cart-h"><div class="row"><button class="btn ghost icon sm" data-act="pos:back" aria-label="Back">${ic('back')}</button><b class="grow" style="font-size:16px">${esc(labelOf(o))}</b><span class="tag ${o.status === 'printed' ? 't-amber' : 't-occ'}">${o.status === 'printed' ? L('Bill printed', 'बिल प्रिंट') : L('Running', 'चालू')}</span></div>
        <div class="row small muted">${ic('user', 'sm')}${o.waiter} · ${ic('users', 'sm')}${o.covers} ${L('guests', 'मेहमान')} · ${ic('clock', 'sm')}${minsAgo(o.opened)} ${L('min', 'मिनट')}</div>
        <input class="inp sm num" id="pcust" data-in="pos:cust" inputmode="numeric" maxlength="11" value="${esc(o.custPhone || '')}" placeholder="${L('Customer mobile (for e-bill & points)', 'ग्राहक मोबाइल (ई-बिल और पॉइंट्स)')}" inputmode="tel">${custBox}</div>
      <div class="cart-b" data-scroll="cart">
        ${Object.entries(sent).map(([k, ls]) => `<div class="kot-grp">${ic('chef', 'sm')}KOT #${k} · ${STATIONS[itemById(ls[0].id).st][S.lang === 'hi' ? 1 : 0]}</div>${ls.map(l => line(l, true)).join('')}`).join('')}
        ${fresh.length ? `<div class="kot-grp" style="color:var(--brand)">${ic('plus', 'sm')}${L('New items, not sent yet', 'नए आइटम, अभी नहीं भेजे')}</div>${fresh.map(l => line(l, false)).join('')}` : ''}
        ${!o.items.length ? `<div class="empty">${ic('food', 'lg')}<p style="margin-top:6px">${L('Tap dishes to add them', 'डिश जोड़ने के लिए टैप करें')}</p></div>` : ''}</div>
      <div class="cart-f">
        <div class="sum-line"><span>${L('Sub total', 'उप-योग')}</span><span class="num">${inr2.format(T.sub)}</span></div>
        ${o.disc ? `<div class="sum-line"><span>${L('Discount', 'छूट')} ${o.disc}%</span><span class="num">− ${inr2.format(T.disc)}</span></div>` : ''}
        <div class="sum-line"><span>CGST 2.5% + SGST 2.5%</span><span class="num">${inr2.format(T.cgst + T.sgst)}</span></div>
        <div class="sum-line tot"><span>${L('Total', 'कुल')}</span><span class="num">${inr.format(T.total)}</span></div>
        <div class="row"><button class="btn sm" id="discbtn" data-pop="1" data-act="pos:discpop">${ic('rupee', 'sm')}${L('Discount', 'छूट')}</button><span class="grow"></span><span class="muted xs">${L('Prices include no service charge', 'कोई सर्विस चार्ज नहीं')}</span></div>
        <div class="btn-row"><button class="btn" data-act="pos:kot" ${fresh.length ? '' : 'aria-disabled="true"'}>${ic('chef')}KOT</button><button class="btn warn" data-act="pos:bill" ${o.items.length ? '' : 'aria-disabled="true"'}>${ic('print')}${t('Bill')}</button><button class="btn primary" data-act="pos:settle" ${o.items.length ? '' : 'aria-disabled="true"'}>${ic('rupee')}${t('Settle')}</button></div>
      </div></aside></div>`;
}

function settleModal(){
  const o = orderOf(PS.oid), T = totals(o), st = PS.settle;
  const modes = [['Cash', L('Change is worked out', 'बाकी पैसे गिने जाते हैं')], ['UPI', L('QR on screen', 'स्क्रीन पर QR')], ['Card', L('Swipe on POS machine', 'कार्ड मशीन')], ['Post to room', L('Added to room bill', 'कमरे के बिल में')], ['Due', L('Customer pays later', 'बाद में भुगतान')], ['Split', L('Two or more ways', 'दो या ज़्यादा तरीक़े')]].filter(([m]) => m !== 'Post to room' || has('rooms'));
  const inh = DATA.bookings.filter(b => b.status === 'inhouse');
  const splitSum = st.mode === 'Split' ? sum(st.split, s => s.amt) : 0;
  let detail = '';
  if (st.mode === 'Cash') detail = `<div class="row wrap" style="gap:12px;align-items:flex-end"><label class="field" style="width:180px">${L('Cash received', 'नकद मिला')}<input class="inp num big" id="tender" data-in="pos:tender" value="${st.tender || ''}" placeholder="${T.total}" inputmode="numeric"></label>
      <div class="quick">${[T.total, Math.ceil(T.total / 100) * 100, Math.ceil(T.total / 500) * 500, 2000].filter((v, i, a) => a.indexOf(v) === i && v >= T.total).map(v => `<button class="pchip" data-act="pos:tq" data-v="${v}">${inr.format(v)}</button>`).join('')}</div></div>
      ${st.tender ? `<div class="note ${st.tender >= T.total ? 'ok' : 'warn'}" style="margin-top:10px">${ic(st.tender >= T.total ? 'check' : 'alert')}<span>${st.tender >= T.total ? `<b>${L('Return change', 'वापस करें')}: ${inr.format(st.tender - T.total)}</b>` : L(`Short by ${inr.format(T.total - st.tender)}`, `${inr.format(T.total - st.tender)} कम`)}</span></div>` : ''}`;
  else if (st.mode === 'UPI') detail = `<div class="upi">${fakeQr(23)}<div><b class="num" style="font-size:20px">${inr.format(T.total)}</b><p class="small muted">${L('Customer scans. Payment is confirmed here automatically.', 'ग्राहक स्कैन करें। भुगतान अपने आप दिखेगा।')}</p></div></div>`;
  else if (st.mode === 'Post to room') detail = `<label class="field">${L('Which room?', 'कौन सा कमरा?')}<select class="inp" data-in="pos:sroom">${inh.map(b => `<option value="${b.room}" ${st.room === b.room ? 'selected' : ''}>${t('Room')} ${b.room} · ${esc(b.name)}</option>`).join('')}</select><span class="hint">${L('Confirm the guest’s name with them before posting.', 'पोस्ट करने से पहले मेहमान से नाम पक्का करें।')}</span></label>`;
  else if (st.mode === 'Due') detail = o.cust && !o.cust.isNew ? `<div class="note info">${ic('user')}<span>${L(`Added to ${o.cust.name}’s credit account. Shows in Billing → To collect.`, `${o.cust.name} के उधार खाते में जोड़ा जाएगा।`)}</span></div>` : `<div class="note warn">${ic('alert')}<span>${L('Enter the customer’s mobile number first (top of the order).', 'पहले ग्राहक का मोबाइल नंबर डालें।')}</span></div>`;
  else if (st.mode === 'Split') detail = `<div class="stack">${st.split.map((s, i) => `<div class="row"><select class="inp sm" style="width:130px" disabled><option>${s.m}</option></select><input class="inp sm num" style="width:140px" id="split${i}" data-in="pos:split" data-i="${i}" value="${s.amt}"></div>`).join('')}
      <div class="small ${splitSum === T.total ? 'status-paid' : 'status-due'}">${splitSum === T.total ? L('Adds up', 'जोड़ सही है') : L(`Remaining ${inr.format(T.total - splitSum)}`, `बाकी ${inr.format(T.total - splitSum)}`)}</div></div>`;
  else detail = `<p class="muted small">${L('Swipe the card on the bank POS machine, then settle.', 'बैंक मशीन पर कार्ड स्वाइप करें, फिर सेटल करें।')}</p>`;
  return `<div class="mh"><div class="grow"><h2>${t('Settle')} · ${esc(labelOf(o))}</h2><div class="muted small">${o.items.length} ${L('items', 'आइटम')}${o.cust?.name ? ' · ' + esc(o.cust.name) : ''}</div></div><b class="num" style="font-size:24px">${inr.format(T.total)}</b><button class="btn ghost icon" data-act="close">${ic('x')}</button></div>
    <div class="mb stack"><div class="paymodes">${modes.map(([m, d]) => `<button class="pm" data-act="pos:pm" data-v="${m}" aria-pressed="${st.mode === m}"><b>${t(m)}</b><span>${d}</span></button>`).join('')}</div>${detail}</div>
    <div class="mf"><button class="btn" data-act="pos:dosettle" data-v="wa">${ic('msg')}${L('Settle & WhatsApp e-bill', 'सेटल + WhatsApp ई-बिल')}</button><span class="grow"></span><button class="btn" data-act="pos:dosettle" data-v="">${L('Settle', 'सेटल करें')}</button><button class="btn primary lg" data-act="pos:dosettle" data-v="print" autofocus>${ic('print')}${L('Settle & print', 'सेटल + प्रिंट')}</button></div>`;
}

function posAct(n, el){
  const o = orderOf(PS.oid);
  switch (n) {
    case 'type': PS.type = el.dataset.v; break;
    case 'area': PS.area = el.dataset.v; break;
    case 'table': { let x = DATA.orders.find(y => y.type === 'dine' && y.table === el.dataset.v); if (!x) x = newOrder('dine', {table:el.dataset.v}); PS.oid = x.id; PS.view = 'order'; PS.q = ''; PS.cat = 'Starters'; break; }
    case 'open': PS.oid = el.dataset.v; PS.view = 'order'; PS.q = ''; break;
    case 'neworder': { const x = newOrder(PS.type, PS.type === 'room' ? {room:$('#rsroom')?.value} : {}); PS.oid = x.id; PS.view = 'order'; PS.q = ''; break; }
    case 'back': if (o && !o.items.length) DATA.orders.splice(DATA.orders.indexOf(o), 1); PS.view = 'tables'; break;
    case 'cat': PS.cat = el.dataset.v; PS.q = ''; break;
    case 'clearq': PS.q = ''; break;
    case 'add': { const it = itemById(el.dataset.v); if (it.oos) { toast(L(`${it.n} is out of stock`, `${it.hi} ख़त्म है`)); return; } const ex = o.items.find(l => l.id === it.id && !l.kot && !l.note); if (ex) ex.q++; else o.items.push({id:it.id, q:1, note:'', kot:null}); if (PS.q && /^[a-z]\d+$/i.test(PS.q.trim())) PS.q = ''; break; }
    case 'inc': o.items[+el.dataset.i].q++; break;
    case 'dec': { const l = o.items[+el.dataset.i]; l.q--; if (l.q <= 0) o.items.splice(+el.dataset.i, 1); break; }
    case 'modpop': { const i = +el.dataset.i; if (S.pop) { S.pop = null; renderOverlays(); return; } openPop('mod-' + i, () => `<div class="sec-title" style="margin-bottom:8px">${L('Kitchen note', 'किचन नोट')}</div><div class="chipset" style="max-width:300px">${MODIFIERS.map(m => `<button class="pchip" style="min-height:32px" data-act="pos:mod" data-i="${i}" data-v="${m}" aria-pressed="${(o.items[i].note || '').includes(m)}">${m}</button>`).join('')}</div>`); return; }
    case 'mod': { const l = o.items[+el.dataset.i], m = el.dataset.v, parts = l.note ? l.note.split(', ') : []; l.note = (parts.includes(m) ? parts.filter(x => x !== m) : [...parts, m]).join(', '); render(); return; }
    case 'discpop': if (S.pop) { S.pop = null; renderOverlays(); return; } openPop('discbtn', () => `<div class="sec-title" style="margin-bottom:8px">${L('Discount', 'छूट')}</div><div class="chipset">${[0, 5, 10, 15, 20].map(p => `<button class="pchip" data-act="pos:disc" data-v="${p}" aria-pressed="${o.disc === p}">${p ? p + '%' : L('None', 'नहीं')}</button>`).join('')}</div><p class="xs muted" style="margin-top:8px;max-width:240px">${L('Above 10% needs a reason and the manager’s PIN. Every discount is in the owner’s report.', '10% से ऊपर के लिए कारण और मैनेजर PIN चाहिए।')}</p>`); return;
    case 'disc': o.disc = +el.dataset.v; S.pop = null; if (o.disc > 10) toast(L(`${o.disc}% discount approved by manager (PIN) · logged`, `${o.disc}% छूट मैनेजर ने मंज़ूर की · दर्ज`)); break;
    case 'void': toast(L('Removing a sent item needs a reason and the manager’s PIN (S6). It appears in the owner’s KOT-cancel report.', 'भेजा गया आइटम हटाने के लिए मैनेजर PIN चाहिए (S6)।')); return;
    case 'kot': { const m = sendKot(o); if (m.length) toast(`KOT ${m.join(', ')} · ${L('printed and on kitchen display', 'प्रिंट और किचन डिस्प्ले पर')}`); break; }
    case 'bill': { if (!o.items.length) return; const m = sendKot(o); o.status = 'printed'; const prov = {...makeBill(o, L('Not settled yet', 'अभी भुगतान नहीं')), status:'due'}; DATA.billNo--; prov.no = L('Bill (unsettled)', 'बिल (बाकी)'); render(); toast((m.length ? `KOT ${m.join(', ')} · ` : '') + L('Bill printed', 'बिल प्रिंट हुआ')); printDoc(docR80(prov), 'r80'); return; }
    case 'settle': if (!o.items.length) return; PS.settle = {mode:'Cash', tender:0, room:DATA.bookings.find(b => b.status === 'inhouse')?.room, split:[{m:'Cash', amt:Math.round(totals(o).total / 2)}, {m:'UPI', amt:totals(o).total - Math.round(totals(o).total / 2)}]}; if (o.type === 'room') { PS.settle.mode = 'Post to room'; PS.settle.room = o.room; } openModal(settleModal); return;
    case 'pm': PS.settle.mode = el.dataset.v; break;
    case 'tq': PS.settle.tender = +el.dataset.v; break;
    case 'dosettle': {
      const st = PS.settle, T = totals(o);
      if (st.mode === 'Cash' && st.tender && st.tender < T.total) { toast(L('Cash received is less than the bill', 'नकद बिल से कम है')); return; }
      if (st.mode === 'Due' && (!o.cust || o.cust.isNew)) { toast(L('Add the customer’s mobile number for a credit bill', 'उधार के लिए ग्राहक का मोबाइल डालें')); return; }
      if (st.mode === 'Split' && sum(st.split, s => s.amt) !== T.total) { toast(L('Split amounts must add up to the total', 'बँटवारा कुल के बराबर हो')); return; }
      sendKot(o);
      const mode = st.mode === 'Split' ? st.split.map(s => `${s.m} ${inr.format(s.amt)}`).join(' + ') : st.mode === 'Post to room' ? `${L('Room', 'कमरा')} ${st.room}` : st.mode;
      const bill = makeBill(o, mode);
      if (st.mode === 'Post to room') { const b = DATA.bookings.find(x => x.status === 'inhouse' && x.room === st.room); if (b) (b.extras = b.extras || []).push({d:`Restaurant bill ${bill.no}`, amt:T.taxable, g:5}); bill.mode = `Posted to room ${st.room}`; }
      DATA.bills.unshift(bill);
      if (o.cust && o.cust.phone) { const c = DATA.customers[o.cust.phone] || (DATA.customers[o.cust.phone] = {name:o.cust.name || 'Guest', visits:0, spent:0, points:0, last:''}); c.visits++; c.spent += T.total; c.points += Math.floor(T.total / 50); c.last = fDay(0); }
      DATA.kots.filter(k => k.order === o.id).forEach(k => { k.items.forEach(i => i.done = true); k.bumped = true; });
      DATA.orders.splice(DATA.orders.indexOf(o), 1);
      S.modal = null; PS.view = 'tables'; PS.settle = null; render();
      const msg = st.mode === 'Cash' && st.tender > T.total ? L(` Return ${inr.format(st.tender - T.total)} change.`, ` ${inr.format(st.tender - T.total)} वापस करें।`) : '';
      if (el.dataset.v === 'print') { toast(L(`Settled ${bill.no}. Printing…`, `${bill.no} सेटल। प्रिंट हो रहा है…`) + msg); printDoc(docR80(bill), 'r80'); }
      else if (el.dataset.v === 'wa') toast(L(`Settled ${bill.no}. E-bill sent on WhatsApp.`, `${bill.no} सेटल। ई-बिल WhatsApp पर भेजा।`) + msg);
      else { toast(L(`Settled ${bill.no}.`, `${bill.no} सेटल।`) + msg); openDoc(bill, 'r80'); }
      return; }
    case 'stock': openModal(() => `<div class="mh"><h2 class="grow">${L('Menu availability', 'मेन्यू उपलब्धता')}</h2><button class="btn ghost icon" data-act="close">${ic('x')}</button></div>
      <div class="mb"><p class="muted small" style="margin-bottom:12px">${L('Switch a dish off when it runs out. Every captain’s phone greys it out instantly.', 'डिश ख़त्म हो तो बंद करें। सभी कैप्टन के फ़ोन पर तुरंत दिखेगा।')}</p>
      ${CATS.map(c => `<div class="sec-title" style="margin:12px 0 6px">${S.lang === 'hi' ? CAT_HI[c] : c}</div>${DATA.menu.filter(m => m.cat === c).map(m => `<label class="check" style="padding:6px 0;border-bottom:1px solid var(--line);align-items:center"><input type="checkbox" data-in="pos:avail" data-v="${m.id}" ${m.oos ? '' : 'checked'}><span class="grow">${esc(itemName(m))}</span>${m.oos ? `<span class="tag t-red">${L('Out of stock', 'ख़त्म')}</span>` : `<span class="tag t-vac">${L('Available', 'उपलब्ध')}</span>`}</label>`).join('')}`).join('')}</div>`); return;
  }
  render();
  if (n === 'table' || n === 'open' || n === 'neworder') setTimeout(() => $('#posq')?.focus(), 0);
}
MODS.pos.input = (orig => (n, el) => { if (n === 'avail') { const m = itemById(el.dataset.v); m.oos = !el.checked; render(); toast(m.oos ? L(`${m.n} marked out of stock. Captains see it now.`, `${m.hi} ख़त्म। कैप्टन को दिख रहा है।`) : L(`${m.n} is available again`, `${m.hi} फिर उपलब्ध`)); return; } orig(n, el); })(MODS.pos.input);
setInterval(() => { if (['pos','kds','hk'].includes(S.route) && !S.modal && !S.pop && !/INPUT|SELECT/.test(document.activeElement?.tagName)) render(); }, 30000);
