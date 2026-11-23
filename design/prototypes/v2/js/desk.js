'use strict';
/* Pahuna prototype v2: Front desk (room rack, room drawer with housekeeping, check-in, checkout). */

// Verhoeff checksum for Aadhaar. Same algorithm will live in packages/domain/aadhaar.
const VD = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VP = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
const VINV = [0,4,3,2,1,5,6,7,8,9];
const verhoeffValid = n => { let c = 0; n.split('').reverse().map(Number).forEach((d, i) => { c = VD[c][VP[i % 8][d]]; }); return c === 0; };
const verhoeffDigit = n => { let c = 0; n.split('').reverse().map(Number).forEach((d, i) => { c = VD[c][VP[(i + 1) % 8][d]]; }); return VINV[c]; };
const aadhaarValid = n => /^[2-9]\d{11}$/.test(n) && verhoeffValid(n);
const sampleAadhaar = () => { let b = String(2 + Math.floor(Math.random() * 8)); for (let i = 0; i < 10; i++) b += Math.floor(Math.random() * 10); return b + verhoeffDigit(b); };
const fmtA = d => d.replace(/\D/g, '').slice(0, 12).replace(/(\d{4})(?=\d)/g, '$1 ');

/* Housekeeping status line, shared with the housekeeping module. */
function hkLine(no, long){
  const hk = DATA.hk[no]; if (!hk || !hk.who) return '';
  const h = hkBy(hk.who);
  if (hk.phase === 'cleaning') return long ? L(`${h.n} is cleaning now · started ${clock(hk.since)} (${minsAgo(hk.since)} min)`, `${h.n} अभी सफ़ाई कर रही हैं · ${clock(hk.since)} से (${minsAgo(hk.since)} मिनट)`) : `${t('Cleaning now')} · ${minsAgo(hk.since)}m`;
  if (hk.phase === 'after') return long ? L(`${h.n} will clean after checkout (guest leaves by 11:00)`, `${h.n} चेक-आउट के बाद सफ़ाई करेंगी (मेहमान 11 बजे तक जाएँगे)`) : t('After checkout');
  if (hk.phase === 'inspect') return long ? L(`${h.n} finished. Waiting for inspection.`, `${h.n} ने सफ़ाई कर दी। जाँच बाकी।`) : L('To inspect', 'जाँच बाकी');
  if (hk.state === 'service') return long ? L(`${h.n} will do the daily service`, `${h.n} रोज़ की सफ़ाई करेंगी`) : L('Daily service', 'रोज़ की सफ़ाई');
  return long ? L(`${h.n} will clean it next`, `${h.n} अगली सफ़ाई करेंगी`) : L('Up next', 'अगला');
}
function hkChip(no){
  const hk = DATA.hk[no]; if (!hk || !hk.who) return '';
  const h = hkBy(hk.who);
  return `<span class="hkchip ${hk.phase === 'cleaning' ? 'live' : ''}" title="${esc(hkLine(no, true))}">${avatar(h)}<span class="ellip">${h.n.split(' ')[0]} · ${hkLine(no)}</span></span>`;
}
function assignMenu(no, prefix){
  const load = id => Object.values(DATA.hk).filter(x => x.who === id && x.state !== 'clean').length;
  const cur = DATA.hk[no]?.who;
  return `<div class="menu"><div class="sec-title" style="padding:4px 10px 6px">${L(`Assign room ${no} to`, `कमरा ${no} किसे सौंपें`)}</div>
    ${HKS.map(h => `<button data-act="${prefix}:assign" data-room="${no}" data-v="${h.id}">${avatar(h)}${h.n}${cur === h.id ? ` ${ic('check', 'sm')}` : ''}<small>${load(h.id)} ${L('rooms', 'कमरे')}</small></button>`).join('')}
    ${cur ? `<button data-act="${prefix}:assign" data-room="${no}" data-v="">${ic('x', 'sm')}${L('Remove assignment', 'हटाएँ')}</button>` : ''}</div>`;
}
function assignRoom(no, who){
  const r = roomState(no); let hk = DATA.hk[no];
  if (!who) { if (hk) { delete hk.who; delete hk.phase; } notifyAssign(no, null); return; }
  if (!hk) hk = DATA.hk[no] = {state: r.s === 'dueout' ? 'pending' : r.s === 'occ' ? 'service' : 'dirty', why: r.s === 'dueout' ? 'departure' : r.s === 'occ' ? 'stayover' : 'departure'};
  hk.who = who; hk.phase = r.s === 'dueout' ? 'after' : hk.phase === 'cleaning' ? 'cleaning' : 'queued';
  notifyAssign(no, who);
}

const DK = {filter:'all', q:''};
register('desk', {
  title: () => t('Front desk'),
  badge: () => DATA.bookings.filter(b => b.ci === 0 && b.status === 'confirmed').length || '',
  render(el){
    const st = ROOMS.map(r => ({...r, x:roomState(r.no)}));
    const c = k => st.filter(r => r.x.s === k).length;
    const sellable = st.filter(r => r.x.s !== 'ooo').length, sold = st.filter(r => ['occ','dueout','arr'].includes(r.x.s)).length;
    const chips = [['arr','Arriving today','var(--arr)'],['dueout','Leaving today','var(--due)'],['occ','Occupied','var(--occ)'],['dirty','Needs cleaning','var(--dirty)'],['ooo','Out of order','var(--ooo)'],['free','Free tonight','var(--vac)']];
    const nFree = c('vac') + c('dirty');
    const q = DK.q.trim().toLowerCase();
    const tileHTML = r => {
      const x = r.x, [label, icon] = STATUS[x.s], b = x.b;
      const match = !q || r.no.includes(q) || (b && (b.name.toLowerCase().includes(q) || b.phone.includes(q)));
      const inF = DK.filter === 'all' || DK.filter === x.s || (DK.filter === 'free' && (x.s === 'vac' || x.s === 'dirty'));
      const f = b ? folioOf(b) : null;
      const sub = x.s === 'occ' ? `${L('Night', 'रात')} ${-b.ci + 1} ${L('of', 'में से')} ${b.co - b.ci} · ${L('till', 'तक')} ${fDay(b.co)}`
        : x.s === 'dueout' ? L('Leaving by 11:00 am', '11 बजे तक जाना है')
        : x.s === 'arr' ? (x.notClean ? L('Arriving · not cleaned yet', 'आ रहे हैं · सफ़ाई बाकी') : `${b.co - b.ci} ${L('nights', 'रातें')} · ${b.src}`)
        : x.s === 'dirty' ? `${L('Guest left at', 'मेहमान गए')} ${x.left?.leftAt || '10:30'}`
        : x.s === 'ooo' ? DATA.ooo[r.no] : `${inr.format(RT[r.type].r.EP)} · ${t('Tonight')}`;
      return `<button class="tile s-${x.s} ${(!inF || !match) ? 'dim' : ''} ${q && /^\d{3}$/.test(q) && r.no === q ? 'hit' : ''}" id="tile-${r.no}" data-act="desk:room" data-no="${r.no}">
        <span class="top"><span class="no">${r.no}</span><span class="ty">${esc(rtName(r.type))}</span></span>
        <span class="st">${ic(icon)}${t(label)}</span>
        ${b ? `<span class="gn ellip">${esc(b.name)}</span>` : ''}
        <span class="sb ellip">${esc(sub)}</span>
        <span class="ft">${hkChip(r.no)}${f && f.bal > 0 && x.s !== 'arr' ? `<span class="duechip">${inr.format(f.bal)} ${L('due', 'बाकी')}</span>` : ''}</span></button>`;
    };
    const arrivals = DATA.bookings.filter(b => b.ci === 0 && b.status === 'confirmed');
    const departures = DATA.bookings.filter(b => b.co === 0 && b.status === 'inhouse');
    const working = Object.entries(DATA.hk).filter(([, h]) => h.who && h.state !== 'clean');
    el.innerHTML = `
    <div class="kpis">
      <button class="kpi" data-act="desk:filter" data-k="all" aria-pressed="${DK.filter === 'all'}"><span class="l">${t('All rooms')}</span><span class="v">${ROOMS.length}</span><span class="d muted">${sold}/${sellable} ${L('sold tonight', 'आज रात बिके')}</span></button>
      ${chips.map(([k, l, col]) => `<button class="kpi" data-act="desk:filter" data-k="${k}" aria-pressed="${DK.filter === k}"><span class="l"><i style="background:${col}"></i>${t(l)}</span><span class="v">${k === 'free' ? nFree : c(k)}</span></button>`).join('')}
    </div>
    <div class="toolbar">
      <div class="gsearch" style="min-width:300px;cursor:auto">${ic('search', 'sm')}<input id="dq" data-in="desk:q" value="${esc(DK.q)}" placeholder="${L('Room number, guest name or phone', 'कमरा नंबर, मेहमान या फ़ोन')}" style="border:0;outline:0;background:none;flex:1;height:34px" autocomplete="off"><span class="kbd">/</span></div>
      <span class="grow"></span>
      <a class="btn" href="#bookings">${ic('cal')}${t('New booking')} <span class="kbd">N</span></a>
      <button class="btn primary" data-act="desk:walkin">${ic('user')}${t('Walk-in')} <span class="kbd" style="background:transparent;color:inherit;border-color:rgba(255,255,255,.45)">W</span></button>
    </div>
    <div class="desk"><div>
      ${['1','2','3'].map(f => `<section class="floor"><div class="floor-h"><h3>${t('Floor')} ${f}</h3><hr></div><div class="tiles">${st.filter(r => r.floor === f).map(tileHTML).join('')}</div></section>`).join('')}
    </div>
    <aside class="stack panel">
      <div class="card"><h3>${ic('bed')}${t('Tonight')}</h3>
        <div class="row" style="align-items:baseline;gap:6px;margin-top:4px"><b style="font-size:30px;letter-spacing:-.02em" class="num">${Math.round(sold / sellable * 100)}%</b><span class="muted">${t('occupancy')}</span></div>
        <div style="height:8px;border-radius:99px;background:var(--surface-3);overflow:hidden;margin:6px 0"><i style="display:block;height:100%;width:${Math.round(sold / sellable * 100)}%;background:var(--brand)"></i></div>
        <div class="muted small">${sold} / ${sellable} ${L('rooms sold', 'कमरे बिके')} · ${nFree} ${L('free', 'खाली')}</div></div>
      <div class="card"><h3>${ic('in')}${t("Today's arrivals")} <span class="tag t-arr">${arrivals.length}</span></h3>
        <ul class="list">${arrivals.map(b => `<li><span class="rn">${b.room}</span><span class="grow"><span class="ellip" style="display:block">${esc(b.name)}</span><span class="muted xs">${b.co - b.ci} ${L('nights', 'रातें')} · ${b.src}</span></span><button class="btn sm" data-act="desk:checkin" data-no="${b.room}">${t('Check in')}</button></li>`).join('') || `<li class="muted">${L('No more arrivals today', 'आज और कोई आगमन नहीं')}</li>`}</ul></div>
      <div class="card"><h3>${ic('out')}${t("Today's departures")} <span class="tag t-dueout">${departures.length}</span></h3>
        <ul class="list">${departures.map(b => { const f = folioOf(b); return `<li><span class="rn">${b.room}</span><span class="grow"><span class="ellip" style="display:block">${esc(b.name)}</span><span class="xs ${f.bal > 0 ? 'status-due' : 'muted'}">${f.bal > 0 ? inr.format(f.bal) + ' ' + L('to collect', 'वसूली बाकी') : L('Fully paid', 'पूरा भुगतान')}</span></span><button class="btn sm" data-act="desk:checkout" data-no="${b.room}">${t('Check out')}</button></li>`; }).join('') || `<li class="muted">${L('Everyone has checked out', 'सब चेक-आउट हो गए')}</li>`}</ul></div>
      <div class="card"><h3>${ic('clean')}${L('Housekeeping now', 'अभी हाउसकीपिंग')}</h3>
        <ul class="list">${working.map(([no]) => `<li><span class="rn">${no}</span>${avatar(hkBy(DATA.hk[no].who))}<span class="grow small">${esc(hkLine(no, true))}</span></li>`).join('') || `<li class="muted">${L('Nobody assigned', 'किसी को नहीं सौंपा')}</li>`}</ul>
        <a class="btn sm" style="margin-top:8px" href="#hk">${L('Open housekeeping board', 'हाउसकीपिंग बोर्ड खोलें')} ${ic('arrow', 'sm')}</a></div>
    </aside></div>`;
  },
  act(n, el){
    const no = el.dataset.no;
    if (n === 'filter') { DK.filter = DK.filter === el.dataset.k && el.dataset.k !== 'all' ? 'all' : el.dataset.k; render(); }
    else if (n === 'room') roomDrawer(no);
    else if (n === 'walkin') { const r = ROOMS.find(x => roomState(x.no).s === 'vac'); if (r) startCheckin(r.no); else toast(L('No ready rooms right now', 'अभी कोई कमरा तैयार नहीं')); }
    else if (n === 'checkin') startCheckin(no);
    else if (n === 'checkout') openCheckout(no);
    else if (n === 'clean') { const prev = DATA.hk[no]; DATA.hk[no] = {state:'clean'}; S.drawer = null; render(); document.getElementById('tile-' + no)?.classList.add('flash'); toast(`${t('Room')} ${no}: ${t('Ready')}`, () => { DATA.hk[no] = prev; }); }
    else if (n === 'assignpop') openPop('hkassign', () => assignMenu(el.dataset.room, 'desk'));
    else if (n === 'assign') { const prev = DATA.hk[el.dataset.room] ? {...DATA.hk[el.dataset.room]} : null; assignRoom(el.dataset.room, el.dataset.v); S.pop = null; render();
      toast(el.dataset.v ? L(`Room ${el.dataset.room} assigned to ${hkBy(el.dataset.v).n}. They got a notification.`, `कमरा ${el.dataset.room} ${hkBy(el.dataset.v).n} को सौंपा गया।`) : L('Assignment removed', 'हटाया गया'), () => { if (prev) DATA.hk[el.dataset.room] = prev; else delete DATA.hk[el.dataset.room]; }); }
    else if (n === 'backin') { delete DATA.ooo[no]; DATA.hk[no] = {state:'dirty', why:'maintenance'}; S.drawer = null; render(); toast(L(`Room ${no} is back. Housekeeping will check it first.`, `कमरा ${no} चालू। पहले हाउसकीपिंग जाँचेगी।`)); }
    else if (n === 'soon') toast(L('Designed in a later slice', 'अगले चरण में'));
    else if (n === 'docheckout') doCheckout(el.dataset.no);
    else if (n === 'comode') { CO.mode = el.dataset.v; render(); }
    else ciAct(n, el);
  },
  input(n, el){ if (n === 'q') { DK.q = el.value; render(); } else ciInput(n, el); },
  key(e){
    if (S.sheet) { if (e.key === 'Enter' && CI && !CI.done && !ciMissing().length && document.activeElement?.tagName !== 'BUTTON') { e.preventDefault(); ciAct('do'); } return; }
    if (S.modal || S.drawer || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName)) { if (e.key === 'Enter' && document.activeElement?.id === 'dq') { const r = ROOMS.find(x => x.no === DK.q.trim()); if (r) roomDrawer(r.no); } return; }
    if (e.key === '/') { e.preventDefault(); $('#dq')?.focus(); }
    else if (e.key.toLowerCase() === 'w' && readOnly()) toast(L('View-only right now', 'अभी सिर्फ़ देखने के लिए'));
    else if (e.key.toLowerCase() === 'w') { e.preventDefault(); this.act('walkin', {dataset:{}}); }
    else if (e.key.toLowerCase() === 'n') { e.preventDefault(); location.hash = 'bookings'; }
    else if (/^\d$/.test(e.key)) { e.preventDefault(); DK.q = e.key; render(); $('#dq')?.focus(); }
  }
});

function roomDrawer(no){
  openDrawer(() => {
    const r = ROOMS.find(x => x.no === no), x = roomState(no), [label, icon] = STATUS[x.s], b = x.b, f = b ? folioOf(b) : null, hk = DATA.hk[no];
    const guest = b ? `<div><div class="sec-title" style="margin-bottom:8px">${t('Guest')}</div><dl class="kv">
      <dt>${L('Name', 'नाम')}</dt><dd>${esc(b.name)} <span class="muted small">· ${esc(b.city)}</span></dd><dt>${L('Phone', 'फ़ोन')}</dt><dd class="num">${b.phone}</dd>
      <dt>${L('Stay', 'ठहराव')}</dt><dd>${fDay(b.ci)} → ${fDay(b.co)} · ${f.n} ${L('nights', 'रातें')}</dd><dt>${L('Plan', 'प्लान')}</dt><dd>${L(...PLAN[b.plan])} · ${inr.format(b.rate)}/${L('night', 'रात')}</dd>
      <dt>${L('Source', 'स्रोत')}</dt><dd>${b.src} · <span class="muted">${b.ref}</span></dd></dl></div>
      <div class="card" style="padding:12px;background:var(--surface-2)"><div class="sum-line"><span>${L('Folio total', 'कुल बिल')}</span><b class="num">${inr.format(f.total)}</b></div><div class="sum-line"><span>${t('Paid')}</span><span class="num">${inr.format(f.paid)}</span></div><div class="sum-line"><span>${L('Balance', 'बाकी')}</span><b class="num ${f.bal > 0 ? 'status-due' : 'status-paid'}">${inr.format(f.bal)}</b></div></div>` : '';
    const needsHk = hk && hk.state !== 'clean' || ['dirty','dueout'].includes(x.s);
    const hkSec = `<div><div class="sec-title" style="margin-bottom:8px">${t('Housekeeping')}</div><div class="hkbox">
      ${hk && hk.who ? `<div class="who">${avatar(hkBy(hk.who), '')}<div class="grow"><b>${hkBy(hk.who).n}</b><div class="small ${hk.phase === 'cleaning' ? '' : 'muted'}" style="${hk.phase === 'cleaning' ? 'color:var(--vac);font-weight:600' : ''}">${esc(hkLine(no, true))}</div></div></div>`
        : `<div class="small muted">${needsHk ? L('Not assigned yet. Assign someone so the room is ready on time.', 'अभी किसी को नहीं सौंपा। समय पर तैयार करने के लिए किसी को सौंपें।') : L('Clean and inspected. Nothing to do.', 'साफ़ और जाँचा हुआ।')}</div>`}
      ${needsHk || hk?.who ? `<div class="row"><button class="btn sm" id="hkassign" data-pop="1" data-act="desk:assignpop" data-room="${no}">${ic('users', 'sm')}${hk?.who ? L('Change', 'बदलें') : t('Assign')}</button>${['dirty'].includes(x.s) || x.notClean ? `<button class="btn sm" data-act="desk:clean" data-no="${no}">${ic('check', 'sm')}${t('Mark clean')}</button>` : ''}</div>` : ''}
    </div></div>`;
    let actions = '';
    if (x.s === 'dueout') actions = `<button class="btn primary grow" data-act="desk:checkout" data-no="${no}">${ic('out')}${t('Check out')}${f.bal > 0 ? ' · ' + inr.format(f.bal) : ''}</button>`;
    else if (x.s === 'occ') actions = `<button class="btn grow" data-act="desk:soon">${ic('plus')}${L('Add a charge', 'चार्ज जोड़ें')}</button><button class="btn grow" data-act="desk:soon">${ic('receipt')}${L('Folio', 'फ़ोलियो')}</button>`;
    else if (x.s === 'arr') actions = `<button class="btn primary grow" data-act="desk:checkin" data-no="${no}">${ic('key')}${t('Check in')}</button>`;
    else if (x.s === 'vac') actions = `<button class="btn primary grow" data-act="desk:checkin" data-no="${no}">${ic('user')}${L('Walk-in check in', 'वॉक-इन चेक-इन')}</button><a class="btn" href="#bookings">${t('New booking')}</a>`;
    else if (x.s === 'dirty') actions = `<button class="btn primary grow" data-act="desk:clean" data-no="${no}">${ic('check')}${t('Mark clean')}</button>`;
    else actions = `<button class="btn grow" data-act="desk:backin" data-no="${no}">${L('Back in service', 'फिर से चालू')}</button>`;
    return `<div class="dh"><div class="grow"><h2>${t('Room')} ${no}</h2><div class="muted small">${esc(rtName(r.type))} · ${t('Floor')} ${r.floor}</div><span class="tag t-${x.s}" style="margin-top:6px">${ic(icon)}${t(label)}</span></div><button class="btn ghost icon" data-act="close" aria-label="${t('Close')}">${ic('x')}</button></div>
      <div class="db">${x.notClean ? `<div class="note warn">${ic('alert')}<span>${L('Guest arriving today and the room is not clean yet.', 'मेहमान आज आ रहे हैं और कमरा अभी साफ़ नहीं है।')}</span></div>` : ''}${x.s === 'ooo' ? `<div class="note warn">${ic('wrench')}<span>${esc(DATA.ooo[no])}</span></div>` : ''}${guest}${hkSec}
      ${x.s === 'vac' ? `<p>${L('Ready to sell tonight.', 'आज रात बेचने के लिए तैयार।')} ${L(...PLAN.EP)} ${inr.format(RT[r.type].r.EP)} · ${L(...PLAN.CP)} ${inr.format(RT[r.type].r.CP)}</p>` : ''}</div>
      <div class="df">${actions}</div>`;
  });
}

/* ---------- checkout: folio → payment → invoice (print) → room to housekeeping ---------- */
const CO = {mode:'UPI', gstin:''};
function openCheckout(no){
  const b = DATA.bookings.find(x => x.room === no && x.status === 'inhouse'); if (!b) return;
  S.drawer = null; CO.mode = 'UPI'; CO.gstin = '';
  openModal(() => {
    const f = folioOf(b);
    return `<div class="mh"><div class="grow"><h2>${t('Check out')} · ${t('Room')} ${no}</h2><div class="muted small">${esc(b.name)} · ${fDay(b.ci)} → ${fDay(b.co)}</div></div><button class="btn ghost icon" data-act="close">${ic('x')}</button></div>
    <div class="mb stack">
      <table class="tbl"><thead><tr><th>${L('Item', 'विवरण')}</th><th class="r">${t('Amount')}</th></tr></thead><tbody>
        <tr><td>${L('Room', 'कमरा')} ${no} · ${f.n} × ${inr.format(b.rate)} <span class="muted">(${L(...PLAN[b.plan])})</span></td><td class="r num">${inr.format(f.base)}</td></tr>
        <tr><td>GST ${f.g}% <span class="muted small">(CGST ${f.g / 2}% + SGST ${f.g / 2}%)</span></td><td class="r num">${inr2.format(f.tax)}</td></tr>
        <tr><td><b>${L('Total', 'कुल')}</b></td><td class="r num"><b>${inr.format(f.total)}</b></td></tr>
        <tr><td>${L('Already paid', 'पहले जमा')}</td><td class="r num">− ${inr.format(f.paid)}</td></tr></tbody></table>
      <div class="field">${L('Collect by', 'भुगतान का तरीका')}<div class="chipset">${['UPI','Cash','Card','Company credit'].map(m => `<button class="pchip" data-act="desk:comode" data-v="${m}" aria-pressed="${CO.mode === m}">${t(m)}</button>`).join('')}</div></div>
      ${CO.mode === 'UPI' && f.bal > 0 ? `<div class="upi">${fakeQr(11)}<div><b class="num" style="font-size:20px">${inr.format(f.bal)}</b><p class="small muted">${L('Guest scans with any UPI app. Payment shows here automatically.', 'मेहमान किसी भी UPI ऐप से स्कैन करें।')}</p></div></div>` : ''}
      <label class="field">${L('Company GSTIN on invoice (optional)', 'इनवॉइस पर कंपनी GSTIN (वैकल्पिक)')}<input class="inp num" id="cogst" data-in="desk:cogst" value="${esc(CO.gstin)}" maxlength="15" placeholder="07AABCU9603R1ZM" style="text-transform:uppercase"><span class="hint">${L('Other-state companies still get CGST + SGST: the place of supply is the hotel.', 'दूसरे राज्य की कंपनी पर भी CGST + SGST लगेगा।')}</span></label>
      ${DATA.hk[no]?.who ? `<div class="note info">${ic('clean')}<span>${L(`${hkBy(DATA.hk[no].who).n} will be told to clean room ${no} as soon as you check out.`, `चेक-आउट होते ही ${hkBy(DATA.hk[no].who).n} को कमरा ${no} साफ़ करने की सूचना जाएगी।`)}</span></div>` : ''}
    </div>
    <div class="mf"><span class="grow"></span><button class="btn" data-act="close">${t('Cancel')}</button><button class="btn primary lg" data-act="desk:docheckout" data-no="${no}">${f.bal > 0 ? L(`Collect ${inr.format(f.bal)} & check out`, `${inr.format(f.bal)} लें और चेक-आउट करें`) : L('Check out', 'चेक-आउट करें')}</button></div>`;
  });
}
function doCheckout(no){
  const b = DATA.bookings.find(x => x.room === no && x.status === 'inhouse'), f = folioOf(b);
  b.status = 'out'; b.co = 0; b.leftAt = new Date().toTimeString().slice(0, 5); b.paid = f.total;
  const hk = DATA.hk[no], who = hk?.who;
  DATA.hk[no] = {state:'dirty', why:'departure', who, phase: who ? 'queued' : undefined};
  if (who) fireScheduled(no, b.leftAt); // the scheduled push to the housekeeper goes out now
  const bill = {id:'I' + b.id, kind:'room', no:`${HOTEL.prefix}/26-27/${String(DATA.invNo++).padStart(4, '0')}`, day:0, time:b.leftAt, who: b.name, room:no, booking:b.id,
    lines:[{d:`Room ${no}, ${RT[ROOMS.find(r => r.no === no).type].n}, ${PLAN[b.plan][0].toLowerCase()}`, sac:'996311', qty:f.n, rate:b.rate, amt:f.base, g:f.g}], total:f.total, mode: CO.mode, status: CO.mode === 'Company credit' ? 'due' : 'paid', gstin: CO.gstin};
  DATA.bills.unshift(bill);
  S.modal = null;
  toast(who ? L(`Room ${no} checked out. ${hkBy(who).n} has been told to clean it.`, `कमरा ${no} चेक-आउट। ${hkBy(who).n} को सूचना गई।`) : L(`Room ${no} checked out and sent to housekeeping.`, `कमरा ${no} चेक-आउट, हाउसकीपिंग को भेजा।`));
  openDoc(bill, 'a4'); render();
}
// Editing a masked Aadhaar starts fresh: the full number was never kept.
document.addEventListener('focusin', e => { if (e.target.id === 'ci-aadhaar' && CI && CI.masked) { CI.masked = ''; CI.aState = 'empty'; CI.qr = 'idle'; e.target.value = ''; e.target.classList.remove('good'); } });

/* ---------- check-in sheet ---------- */
let CI = null, ciTimer = null;
function startCheckin(no){
  const x = roomState(no), arriving = x.s === 'arr', b = x.b;
  const type = ROOMS.find(r => r.no === no).type;
  CI = {no, booking: arriving ? b : null, phone: arriving ? b.phone : '', name: arriving ? b.name : '', city:'', found:null, idType:'Aadhaar', aadhaar:'', aState:'empty', masked:'', qr:'idle', passport:'', nat:'', idno:'',
        nights: arriving ? b.co - b.ci : 1, adults:2, children:0, plan: arriving ? b.plan : 'CP', rate: arriving ? b.rate : RT[type].r.CP, adv:'half', mode:'UPI', consent:false, marketing:false, t0:Date.now(), done:null, warnDirty: !!x.notClean};
  S.drawer = null; S.modal = null;
  S.sheet = {render: ciRender, onClose(){ clearInterval(ciTimer); CI = null; }};
  render();
  clearInterval(ciTimer); ciTimer = setInterval(ciTick, 500);
  setTimeout(() => $('#ci-phone')?.focus(), 30);
}
const ciElapsed = () => Math.floor(((CI.done || Date.now()) - CI.t0) / 1000);
const mmss = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
function ciTick(){ const el = $('#ci-timer'); if (!el || !CI) return; const s = ciElapsed(); el.className = 'timer ' + (s <= 60 ? 'g' : s <= 90 ? 'a' : 'r'); el.lastElementChild.textContent = mmss(s); }
function ciTotals(){ const g = roomGst(CI.rate), base = CI.rate * CI.nights, tax = Math.round(base * g) / 100, total = Math.round(base + tax), adv = CI.adv === 'full' ? total : CI.adv === 'half' ? Math.round(total / 2 / 100) * 100 : 0; return {g, base, tax, total, adv, bal:total - adv}; }
function ciMissing(){
  const m = [];
  if (!CI.name.trim()) m.push(L('name', 'नाम'));
  if (!mobileOk(CI.phone)) m.push(L('phone', 'फ़ोन'));
  const idOk = CI.idType === 'Aadhaar' ? CI.aState === 'valid' : CI.idType === 'Passport' ? CI.passport.trim().length >= 6 && CI.nat.trim() : CI.idno.trim().length >= 5;
  if (!idOk) m.push(L('valid ID', 'सही आईडी'));
  if (!CI.consent) m.push(L('consent', 'सहमति'));
  return m;
}
function ciRender(){
  if (!CI) return '';
  const type = ROOMS.find(r => r.no === CI.no).type;
  if (CI.done) {
    const s = ciElapsed();
    return `<div class="sh-body"><div class="success card"><div class="big">${ic('check', 'lg')}</div><h1>${L('Checked in', 'चेक-इन हो गया')}: ${t('Room')} ${CI.no}</h1><p class="muted" style="margin-top:6px">${esc(CI.name)} · ${CI.nights} ${L('nights', 'रातें')}</p>
      <p style="margin:14px 0"><span class="timer ${s <= 60 ? 'g' : s <= 90 ? 'a' : 'r'}">${ic('clock')}<span>${L('Time taken', 'लगा समय')}: ${mmss(s)}</span></span></p>
      <div class="row wrap" style="justify-content:center"><button class="btn" data-act="desk:soon">${ic('print')}${L('Print registration card', 'रजिस्ट्रेशन कार्ड प्रिंट करें')}</button><button class="btn" data-act="desk:soon">${ic('msg')}${L('Send welcome on WhatsApp', 'WhatsApp पर स्वागत भेजें')}</button></div>
      <button class="btn primary lg" style="margin-top:16px" data-act="close">${L('Back to rooms', 'कमरों पर वापस')}</button></div></div>`;
  }
  const T = ciTotals(), missing = ciMissing(), s1 = CI.name.trim() && mobileOk(CI.phone), s2 = !missing.includes(L('valid ID', 'सही आईडी'));
  const aMsg = CI.aState === 'valid' ? `<span class="ok">${ic('check')}${L('Number is valid. Only the last 4 digits will be saved.', 'नंबर सही है। सिर्फ़ आख़िरी 4 अंक सेव होंगे।')}</span>`
    : CI.aState === 'bad' ? `<span class="err">${ic('alert')}${L('This number has a typo. Please check the card again.', 'नंबर में गलती है। कार्ड दोबारा देखें।')}</span>`
    : `<span class="hint">${L('Type the 12 digits or scan the QR on the card.', '12 अंक लिखें या कार्ड का QR स्कैन करें।')}</span>`;
  const idBody = CI.idType === 'Aadhaar' ? `<div class="row wrap" style="align-items:flex-end"><label class="field grow" style="min-width:240px">${L('Aadhaar number', 'आधार नंबर')}
      <input class="inp big num ${CI.aState === 'valid' ? 'good' : CI.aState === 'bad' ? 'bad' : ''}" id="ci-aadhaar" data-in="desk:aadhaar" inputmode="numeric" autocomplete="off" maxlength="14" value="${esc(CI.masked || fmtA(CI.aadhaar))}" placeholder="0000 0000 0000"></label>
      <button class="btn lg" data-act="desk:scanqr">${ic('qr')}${L('Scan Aadhaar QR', 'आधार QR स्कैन करें')}</button></div>
      <div class="field" style="margin-top:6px">${aMsg}</div>
      ${CI.qr === 'ok' || CI.qr === 'sample' ? `<div class="verified">${ic('shield')}<div><b>${CI.qr === 'ok' ? L('Read from the Aadhaar QR', 'आधार QR से पढ़ा गया') : L('Sample card (demo)', 'सैंपल कार्ड (डेमो)')}</b><br><span class="small">${L('Details filled from the card.', 'जानकारी कार्ड से भरी गई।')} ${[CI.qrInfo?.name, CI.qrInfo?.birthYear, CI.qrInfo?.place].filter(Boolean).map(esc).join(' · ')}</span>${CI.qr === 'ok' && CI.qrInfo?.old ? `<br><span class="xs muted">${L('Old-style QR (cards before 2019): it has no UIDAI signature, so look at the card and the guest’s face too.', 'पुराना QR (2019 से पहले के कार्ड): इसमें UIDAI हस्ताक्षर नहीं होता, इसलिए कार्ड और मेहमान का चेहरा भी देखें।')}</span>` : CI.qr === 'ok' ? `<br><span class="xs muted">${L('In Pahuna, UIDAI’s digital signature on the QR is checked too, so a fake card is caught.', 'Pahuna में QR पर UIDAI का डिजिटल सिग्नेचर भी जाँचा जाता है, ताकि नकली कार्ड पकड़ा जाए।')}</span>` : ''}</div></div>` : ''}
      <p class="xs muted" style="margin-top:8px">${ic('lock', 'sm')} ${L('The full Aadhaar number is never stored.', 'पूरा आधार नंबर कभी सेव नहीं होता।')} <a href="#" data-act="desk:sample">${L('Fill a demo number', 'डेमो नंबर डालें')}</a></p>`
    : CI.idType === 'Passport' ? `<div class="grid3"><label class="field">${L('Passport number', 'पासपोर्ट नंबर')}<input class="inp" id="ci-pp" data-in="desk:f" data-f="passport" value="${esc(CI.passport)}"></label><label class="field">${L('Nationality', 'राष्ट्रीयता')}<input class="inp" id="ci-nat" data-in="desk:f" data-f="nat" value="${esc(CI.nat)}" placeholder="GBR"></label><label class="field">${L('Visa number', 'वीज़ा नंबर')}<input class="inp" id="ci-visa"></label></div>
      <div class="note info" style="margin-top:10px">${ic('alert')}<span>${L('Foreign guest: Form C details will be prepared for the FRRO portal.', 'विदेशी मेहमान: FRRO पोर्टल के लिए Form C तैयार होगा।')}</span></div>`
    : `<div class="row wrap" style="align-items:flex-end"><label class="field grow">${L('ID number', 'आईडी नंबर')}<input class="inp" id="ci-idno" data-in="desk:f" data-f="idno" value="${esc(CI.idno)}"></label><button class="btn lg" data-act="desk:soon">${ic('idcard')}${L('Take photo of ID', 'आईडी की फ़ोटो लें')}</button></div>`;
  const stepper = (k, min, max) => `<div class="stepper"><button data-act="desk:dec" data-k="${k}" data-min="${min}" ${CI[k] <= min ? 'disabled' : ''}>−</button><output>${CI[k]}</output><button data-act="desk:inc" data-k="${k}" data-max="${max}" ${CI[k] >= max ? 'disabled' : ''}>+</button></div>`;
  return `<div class="sh-top"><button class="btn ghost icon" data-act="close" aria-label="${t('Cancel')}">${ic('back')}</button>
    <h2 class="grow" style="font-size:17px">${CI.booking ? t('Check in') : L('Walk-in check in', 'वॉक-इन चेक-इन')} · ${t('Room')} ${CI.no} <span class="muted small" style="font-weight:500">${esc(rtName(type))}</span></h2>
    <span class="muted small">${L('Target 60 s', 'लक्ष्य 60 सेकंड')}</span><span class="timer g" id="ci-timer">${ic('clock')}<span>0:00</span></span></div>
  <div class="sh-body" data-scroll="ci"><div class="ci-wrap"><div>
    ${CI.warnDirty ? `<div class="note warn" style="margin-bottom:12px">${ic('alert')}<span>${L('Room not cleaned yet. You can check in and housekeeping will be told it’s urgent.', 'कमरा अभी साफ़ नहीं है। चेक-इन कर सकते हैं, हाउसकीपिंग को तुरंत बताया जाएगा।')}</span></div>` : ''}
    <section class="sec ${s1 ? 'done' : ''}"><div class="sec-h"><span class="sec-n">${s1 ? ic('check', 'sm') : 1}</span><h3>${t('Guest')}</h3></div>
      <div class="grid2"><label class="field">${L('Guest phone', 'मेहमान का फ़ोन')}<input class="inp num ${mobileErr(CI.phone) ? 'bad' : ''}" id="ci-phone" data-in="desk:f" data-f="phone" inputmode="numeric" maxlength="11" value="${esc(fmtMobile(CI.phone))}" placeholder="98370 12345" autocomplete="off">${mobileErr(CI.phone) ? `<span class="err">${mobileErr(CI.phone)}</span>` : `<span class="hint">${L('10-digit mobile. Returning guests are found by phone.', '10 अंकों का मोबाइल। पुराने मेहमान फ़ोन से मिल जाते हैं।')}</span>`}</label>
      <label class="field">${L('Full name', 'पूरा नाम')}<input class="inp" id="ci-name" data-in="desk:f" data-f="name" value="${esc(CI.name)}" autocomplete="off"></label></div>
      ${CI.found ? `<div class="found">${ic('users')}<span class="grow"><b>${L('Returning guest', 'पुराने मेहमान')}:</b> ${esc(CI.found.name)}, ${esc(CI.found.city)} · ${L('6 stays, last in Oct', '6 बार ठहरे, आख़िरी अक्टूबर')}</span><button class="btn sm" data-act="desk:usefound">${L('Use these details', 'यही जानकारी लें')}</button></div>` : ''}
    </section>
    <section class="sec ${s2 ? 'done' : ''}"><div class="sec-h"><span class="sec-n">${s2 ? ic('check', 'sm') : 2}</span><h3>${L('ID proof', 'पहचान पत्र')}</h3></div>
      <div class="seg" style="margin-bottom:12px">${['Aadhaar','Passport','Driving licence','Voter ID'].map(k => `<button data-act="desk:idtype" data-v="${k}" aria-pressed="${CI.idType === k}">${L(k, {Aadhaar:'आधार', Passport:'पासपोर्ट', 'Driving licence':'ड्राइविंग लाइसेंस', 'Voter ID':'वोटर आईडी'}[k])}</button>`).join('')}</div>
      ${idBody}</section>
    <section class="sec done"><div class="sec-h"><span class="sec-n">${ic('check', 'sm')}</span><h3>${L('Stay', 'ठहराव')}</h3></div>
      <div class="row wrap" style="gap:18px;align-items:flex-end">
        <div class="field">${L('Nights', 'रातें')}${stepper('nights', 1, 30)}</div><div class="field">${L('Adults', 'वयस्क')}${stepper('adults', 1, roomCap(type) - CI.children)}</div><div class="field">${L('Children', 'बच्चे')}${stepper('children', 0, roomCap(type) - CI.adults)}</div>
        <div class="field">${L('Rate a night', 'एक रात का किराया')}<div class="ratelock" title="${L('Set by the owner in Rooms & rates', 'मालिक ने रूम्स और रेट में तय किया')}">${ic('lock', 'sm')}<b class="num">${inr.format(CI.rate)}</b></div><span class="hint">${CI.booking ? L('As booked', 'बुकिंग के अनुसार') : L('Owner’s price. Discounts need a manager PIN.', 'मालिक का रेट। छूट के लिए मैनेजर PIN।')}</span></div>
        <span class="muted small">${L('Checkout', 'चेक-आउट')}: <b>${fDay(CI.nights)}</b></span></div>
      <div class="field" style="margin-top:12px">${L('Meal plan', 'भोजन प्लान')}<div class="chipset">${['EP','CP','MAP'].map(k => `<button class="pchip" data-act="desk:plan" data-v="${k}" aria-pressed="${CI.plan === k}">${L(...PLAN[k])} <small>${inr.format(RT[type].r[k])}</small></button>`).join('')}</div></div></section>
    <section class="sec done"><div class="sec-h"><span class="sec-n">${ic('check', 'sm')}</span><h3>${L('Advance', 'एडवांस')}</h3></div>
      <div class="row wrap" style="gap:16px"><div class="seg">${[['full', L('Full stay', 'पूरा')],['half','50%'],['none', L('None', 'कुछ नहीं')]].map(([k, l]) => `<button data-act="desk:adv" data-v="${k}" aria-pressed="${CI.adv === k}">${l}</button>`).join('')}</div>
      <div class="seg">${['Cash','UPI','Card'].map(k => `<button data-act="desk:mode" data-v="${k}" aria-pressed="${CI.mode === k}">${t(k)}</button>`).join('')}</div></div>
      ${CI.mode === 'UPI' && T.adv > 0 ? `<div class="upi">${fakeQr()}<div><b class="num" style="font-size:20px">${inr.format(T.adv)}</b><p class="small muted">${L('Guest scans with any UPI app. Payment shows here automatically.', 'मेहमान किसी भी UPI ऐप से स्कैन करें।')}</p><p class="xs muted">${HOTEL.upi}</p></div></div>` : ''}</section>
    <section class="sec ${CI.consent ? 'done' : ''}"><div class="sec-h"><span class="sec-n">${CI.consent ? ic('check', 'sm') : 5}</span><h3>${L('Consent', 'सहमति')}</h3></div>
      <label class="check"><input type="checkbox" data-in="desk:consent" ${CI.consent ? 'checked' : ''}><span>${L('Guest agrees that their ID details are kept for police and government records as the law requires, and the ID photo is deleted 30 days after checkout.', 'मेहमान सहमत हैं कि उनकी पहचान की जानकारी क़ानून के अनुसार रखी जाएगी, और आईडी फ़ोटो चेक-आउट के 30 दिन बाद मिटा दी जाएगी।')}</span></label>
      <label class="check" style="margin-top:8px"><input type="checkbox" data-in="desk:marketing" ${CI.marketing ? 'checked' : ''}><span class="muted">${L('Send offers on WhatsApp (optional)', 'WhatsApp पर ऑफ़र भेजें (वैकल्पिक)')}</span></label></section>
  </div>
  <aside class="summary"><div class="card"><h3 style="margin-bottom:8px">${L('Summary', 'सारांश')}</h3>
    <div class="sum-line"><span>${t('Room')} ${CI.no} · ${CI.nights} × ${inr.format(CI.rate)}</span><span class="num">${inr.format(T.base)}</span></div>
    <div class="sum-line"><span>GST ${T.g}% <span class="muted xs">(${T.g === 5 ? L('up to ₹7,500/night', '₹7,500 तक/रात') : L('above ₹7,500/night', '₹7,500 से ऊपर/रात')})</span></span><span class="num">${inr2.format(T.tax)}</span></div>
    <div class="sum-line tot"><span>${L('Total', 'कुल')}</span><span class="num">${inr.format(T.total)}</span></div>
    <div class="sum-line"><span>${L('Advance now', 'अभी एडवांस')} · ${t(CI.mode)}</span><span class="num">${inr.format(T.adv)}</span></div>
    <div class="sum-line"><span>${L('Still to collect', 'बाकी वसूली')}</span><b class="num ${T.bal ? 'status-due' : 'status-paid'}">${inr.format(T.bal)}</b></div>
    <button class="btn primary lg" style="width:100%;margin-top:12px" data-act="desk:do" aria-disabled="${missing.length > 0}">${ic('key')}${t('Check in')}${T.adv ? ' · ' + inr.format(T.adv) : ''}</button>
    <p class="small" style="margin-top:8px;color:var(--muted)">${missing.length ? `${L('Still needed', 'अभी बाकी')}: <b style="color:var(--amber)">${missing.join(', ')}</b>` : L('All set. Press Enter.', 'सब तैयार है। Enter दबाएँ।')}</p>
  </div></aside></div></div>`;
}
function ciAct(n, el){
  if (!CI) return;
  if (n === 'usefound') { CI.name = CI.found.name; CI.city = CI.found.city; CI.found = null; }
  else if (n === 'idtype') CI.idType = el.dataset.v;
  else if (n === 'scanqr') {
    openAadhaarScanner({
      onRead: r => { if (!CI) return; Object.assign(CI, {aState:'valid', aadhaar:'', masked:'XXXX XXXX ' + r.last4, qr:'ok', qrInfo:r, name:r.name || CI.name, city:r.place || CI.city}); render(); toast(L('Aadhaar QR read. Details filled from the card.', 'आधार QR पढ़ लिया। जानकारी कार्ड से भरी गई।')); },
      onSample: () => { if (!CI) return; Object.assign(CI, {aState:'valid', aadhaar:'', masked:'XXXX XXXX ' + sampleAadhaar().slice(-4), qr:'sample', qrInfo:{name:'Rohit Bisht', birthYear:1991, place:'Vasant Vihar, Dehradun'}}); if (!CI.name) CI.name = 'Rohit Bisht'; CI.city = 'Vasant Vihar, Dehradun'; render(); },
    });
    return;
  }
  else if (n === 'sample') { CI.aState = 'valid'; CI.masked = 'XXXX XXXX ' + sampleAadhaar().slice(-4); CI.qr = 'idle'; }
  else if (n === 'inc') { if (CI[el.dataset.k] < +el.dataset.max) CI[el.dataset.k]++; else toast(L('That’s the most this room takes.', 'इस कमरे में इससे ज़्यादा नहीं।')); }
  else if (n === 'dec') CI[el.dataset.k] = Math.max(+el.dataset.min, CI[el.dataset.k] - 1);
  else if (n === 'plan') { CI.plan = el.dataset.v; CI.rate = RT[ROOMS.find(r => r.no === CI.no).type].r[CI.plan]; }
  else if (n === 'adv') CI.adv = el.dataset.v;
  else if (n === 'mode') CI.mode = el.dataset.v;
  else if (n === 'do') {
    const m = ciMissing(); if (m.length) { toast(`${L('Still needed', 'अभी बाकी')}: ${m.join(', ')}`); return; }
    const T = ciTotals();
    if (CI.booking) Object.assign(CI.booking, {status:'inhouse', name:CI.name, phone:CI.phone, plan:CI.plan, rate:CI.rate, co:CI.booking.ci + CI.nights, paid:CI.booking.paid + T.adv});
    else DATA.bookings.push({id:'BW' + Date.now(), ref:'PR-' + (5000 + DATA.bookings.length), room:CI.no, ci:0, co:CI.nights, plan:CI.plan, rate:CI.rate, src:'Walk-in', name:CI.name, phone:CI.phone, city:CI.city || 'Dehradun', pax:CI.adults, status:'inhouse', paid:T.adv});
    if (DATA.hk[CI.no] && DATA.hk[CI.no].state === 'dirty') DATA.hk[CI.no].urgent = true;
    CI.done = Date.now(); clearInterval(ciTimer);
  }
  else if (n === 'docheckout') { doCheckout(el.dataset.no); return; }
  else if (n === 'comode') CO.mode = el.dataset.v;
  render();
}
function ciInput(n, el){
  if (n === 'cogst') { CO.gstin = el.value.toUpperCase(); return; }
  if (!CI) return;
  if (n === 'aadhaar') {
    if (CI.masked) { CI.masked = ''; }
    const d = el.value.replace(/\D/g, '').slice(0, 12); CI.aadhaar = d; CI.qr = 'idle';
    CI.aState = d.length < 12 ? 'empty' : aadhaarValid(d) ? 'valid' : 'bad';
    if (CI.aState === 'valid') { CI.masked = 'XXXX XXXX ' + d.slice(-4); CI.aadhaar = ''; el.blur(); } // full number dropped from memory
    render(); return;
  }
  if (n === 'consent' || n === 'marketing') { CI[n] = el.checked; render(); return; }
  const k = el.dataset.f;
  if (k === 'rate') return; // the price comes from Rooms & rates; staff can't type one
  if (k === 'phone') { const d = mobileInput(el); CI.phone = d; CI.found = d.length === 10 && DATA.customers[d] && !CI.name ? {name:DATA.customers[d].name, city:'Dehradun'} : null; }
  else CI[k] = el.value;
  render();
}
