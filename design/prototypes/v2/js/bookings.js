'use strict';
/* Pahuna prototype v2: Bookings tape chart with date picker, presets, drag to move/extend, quick booking. */

const BK = {start:0, days:14, cal:monthOf(0), type:'all', drag:null, nb:null};
const live = b => b.status !== 'cancelled';
// Out-of-order blocks run for today and tomorrow in the demo; only those nights lose capacity.
const OOO_DAYS = [0, 1];
const oooOn = i => i >= OOO_DAYS[0] && i <= OOO_DAYS[1];
const sellableCount = i => ROOMS.length - (oooOn(i) ? Object.keys(DATA.ooo).length : 0);
const occOn = i => DATA.bookings.filter(b => live(b) && b.ci <= i && b.co > i).length / sellableCount(i);
function clash(room, ci, co, ignoreId){
  if (DATA.ooo[room] && ci <= OOO_DAYS[1] && co > OOO_DAYS[0]) return {why:L(`Room ${room} is out of order until ${fDay(OOO_DAYS[1] + 1)}`, `कमरा ${room} ${fDay(OOO_DAYS[1] + 1)} तक बंद है`)};
  return DATA.bookings.find(b => b.id !== ignoreId && b.room === room && live(b) && b.ci < co && b.co > ci);
}
const colW = () => BK.days === 7 ? 120 : BK.days === 14 ? 70 : 46;
const ROWH = 44, HEADH = 50, GRPH = 28, LEFTW = 168;

function tapeLayout(){
  const types = BK.type === 'all' ? Object.keys(RT) : [BK.type];
  const rows = []; let y = HEADH;
  types.forEach(tp => { rows.push({grp:tp, top:y}); y += GRPH; ROOMS.filter(r => r.type === tp).forEach(r => { rows.push({room:r.no, top:y}); y += ROWH; }); });
  return {rows, height:y};
}

register('bookings', {
  title: () => t('Bookings'),
  render(el){
    const W = colW(), N = BK.days, days = Array.from({length:N}, (_, i) => BK.start + i), {rows} = tapeLayout();
    const end = BK.start + N;
    const preset = BK.start === -1 ? 'y' : BK.start === 0 ? 't' : BK.start === 1 ? 'tm' : '';
    const bars = DATA.bookings.filter(b => live(b) && b.co > BK.start && b.ci < end).map(b => {
      const row = rows.find(r => r.room === b.room); if (!row) return '';
      const s = Math.max(b.ci, BK.start), e = Math.min(b.co, end);
      const left = LEFTW + (s - BK.start) * W + (b.ci >= BK.start ? W / 2 : 0) + 2;
      const right = LEFTW + (e - BK.start) * W + (b.co <= end ? W / 2 : 0) - 2;
      const cls = b.status === 'inhouse' ? 'inhouse' : b.status === 'out' ? 'out' : b.status === 'hold' ? 'hold' : 'confirmed';
      const tip = `<b>${esc(b.name)}</b><br>${t('Room')} ${b.room} · ${fDay(b.ci)} → ${fDay(b.co)} (${b.co - b.ci} ${L('nights', 'रातें')})<br>${b.src} · ${inr.format(b.rate)}/${L('night', 'रात')}${b.status === 'hold' ? `<br>${L('Tentative hold until', 'होल्ड')} ${b.holdUntil}` : ''}`;
      return `<div class="bar ${cls}" data-bid="${b.id}" style="left:${left}px;top:${row.top + 6}px;width:${Math.max(18, Math.min(right, LEFTW + N * W) - left)}px" data-tip="${esc(tip)}">${b.status === 'inhouse' ? ic('user', 'sm') : b.status === 'hold' ? ic('clock', 'sm') : ''}<span class="ellip">${esc(b.name)}</span>${cls !== 'out' ? '<span class="rz" style="position:absolute;right:0;top:0;bottom:0;width:8px;cursor:ew-resize"></span>' : ''}</div>`;
    }).join('');
    const ooo = Object.keys(DATA.ooo).map(no => { const row = rows.find(r => r.room === no); if (!row || BK.start > 1 || end <= 0) return ''; const s = Math.max(0, BK.start); const left = LEFTW + (s - BK.start) * W + 2; return `<div class="bar ooo" style="left:${left}px;top:${row.top + 6}px;width:${2 * W - 4}px" data-tip="${esc(DATA.ooo[no])}">${ic('wrench', 'sm')}${t('Out of order')}</div>`; }).join('');
    const head = days.map(i => { const d = dateOf(i), we = d.getDay() === 0 || d.getDay() === 6; return `<div class="hc ${we ? 'we' : ''} ${i === 0 ? 'today' : ''}">${dow(d.getDay())}<b>${d.getDate()}</b>${d.getDate() === 1 || i === BK.start ? mon(d.getMonth()) : '&nbsp;'}</div>`; }).join('');
    const body = rows.map(r => r.grp
      ? `<div class="grp" style="grid-column:1">${esc(rtName(r.grp))} · ${inr.format(RT[r.grp].r.EP)}</div><div class="grpfill" style="grid-column:2 / span ${N}"></div>`
      : `<div class="rc"><b>${r.room}</b>${DATA.ooo[r.room] ? `<span class="tag t-ooo">${ic('wrench')}</span>` : ''}</div>${days.map(i => { const d = dateOf(i); return `<div class="cell ${d.getDay() === 0 || d.getDay() === 6 ? 'we' : ''} ${i === 0 ? 'today' : ''}" data-act="bookings:cell" data-room="${r.room}" data-d="${i}"></div>`; }).join('')}`).join('');
    const occ = days.map(i => { const o = occOn(i); return `<div class="hc" data-tip="${fDay(i)}: ${Math.round(o * 100)}% · ${sellableCount(i) - Math.round(o * sellableCount(i))} ${L('free', 'खाली')}"><b style="font-size:12.5px;color:${o >= .9 ? 'var(--red)' : 'var(--ink)'}">${Math.round(o * 100)}%</b>${sellableCount(i) - Math.round(o * sellableCount(i))} ${L('free', 'खाली')}</div>`; }).join('');
    el.innerHTML = `
    <div class="toolbar">
      <div class="seg" role="group" aria-label="Quick dates">
        <button data-act="bookings:go" data-d="-1" aria-pressed="${preset === 'y'}">${t('Yesterday')}</button>
        <button data-act="bookings:go" data-d="0" aria-pressed="${preset === 't'}">${t('Today')}</button>
        <button data-act="bookings:go" data-d="1" aria-pressed="${preset === 'tm'}">${t('Tomorrow')}</button></div>
      <button class="btn" id="bkdate" data-pop="1" data-act="bookings:cal">${ic('cal')}<b>${fLong(BK.start)}</b>${ic('down', 'sm')}</button>
      <div class="seg" role="group" aria-label="Days shown">${[7, 14, 30].map(n => `<button data-act="bookings:days" data-v="${n}" aria-pressed="${BK.days === n}">${n} ${t('days')}</button>`).join('')}</div>
      <select class="inp sm" style="width:auto" data-in="bookings:type"><option value="all">${L('All room types', 'सभी प्रकार')}</option>${Object.keys(RT).map(k => `<option value="${k}" ${BK.type === k ? 'selected' : ''}>${esc(rtName(k))}</option>`).join('')}</select>
      <span class="grow"></span>
      <button class="btn primary" data-act="bookings:new">${ic('plus')}${t('New booking')}</button>
    </div>
    <div class="row wrap" style="margin-bottom:10px;gap:16px">
      <div class="legend"><span><i style="background:var(--occ)"></i>${L('In house', 'ठहरे हुए')}</span><span><i style="background:var(--arr-soft);border:1px solid var(--arr)"></i>${L('Confirmed', 'कन्फ़र्म')}</span><span><i style="background:repeating-linear-gradient(135deg,var(--amber-soft) 0 3px,var(--amber) 3px 4px)"></i>${L('Tentative hold', 'होल्ड')}</span><span><i style="background:var(--surface-3)"></i>${L('Checked out', 'चेक-आउट')}</span></div>
      <span class="muted small">${L('Drag a booking to move it, drag its right edge to extend. Click an empty day to book.', 'बुकिंग खींचकर बदलें, दायाँ किनारा खींचकर बढ़ाएँ। खाली दिन पर क्लिक करके बुक करें।')}</span>
    </div>
    <div class="tape-wrap" data-scroll="tape"><div class="tape" id="tape" style="grid-template-columns:${LEFTW}px repeat(${N}, ${W}px);grid-template-rows:${HEADH}px ${rows.map(r => r.grp ? GRPH + 'px' : ROWH + 'px').join(' ')} 46px">
      <div class="corner">${t('Room')}</div>${head}${body}
      <div class="corner occrow" style="position:sticky;bottom:0;top:auto;z-index:5;align-items:center;background:var(--surface-2);border-top:1px solid var(--line)">${L('Occupancy', 'ऑक्यूपेंसी')}</div>${occ.replaceAll('class="hc"', 'class="hc" style="position:sticky;bottom:0;top:auto;background:var(--surface-2);border-top:1px solid var(--line)"')}
      ${bars}${ooo}</div></div>`;
  },
  act(n, el){
    if (n === 'go') { BK.start = +el.dataset.d; BK.cal = monthOf(BK.start); render(); }
    else if (n === 'days') { BK.days = +el.dataset.v; render(); }
    else if (n === 'cal') { if (S.pop) { S.pop = null; renderOverlays(); return; } BK.cal = monthOf(BK.start); openPop('bkdate', () => calendarHTML({prefix:'bookings', month:BK.cal, sel:BK.start, heat:occOn, note:L('Bar = how full the hotel is', 'पट्टी = होटल कितना भरा')})); }
    else if (n === 'calnav') { BK.cal = shiftMonth(BK.cal, +el.dataset.v); renderOverlays(); }
    else if (n === 'calpick') { BK.start = +el.dataset.d; S.pop = null; render(); }
    else if (n === 'cell') newBooking(el.dataset.room, +el.dataset.d);
    else if (n === 'new') newBooking(null, Math.max(0, BK.start));
    else if (n === 'nbsave') saveNew(el.dataset.v);
    else if (n === 'nbstep') { BK.nb.nights = Math.max(1, BK.nb.nights + +el.dataset.v); render(); }
    else if (n === 'confirm') { const b = DATA.bookings.find(x => x.id === el.dataset.id); b.status = 'confirmed'; delete b.holdUntil; S.drawer = null; render(); toast(L('Hold confirmed', 'होल्ड कन्फ़र्म')); }
    else if (n === 'checkin') { S.drawer = null; location.hash = 'desk'; setTimeout(() => startCheckin(el.dataset.room), 0); }
    else if (n === 'cancel') toast(L('Cancelling needs a reason and is logged (designed in S2)', 'रद्द करने के लिए कारण चाहिए (S2)'));
  },
  input(n, el){
    if (n === 'type') { BK.type = el.value; render(); }
    else if (n === 'nb') { const f = el.dataset.f; if (f === 'rate') return; BK.nb[f] = f === 'phone' ? mobileInput(el) : el.value; if (f === 'phone' || f === 'name') return; if (el.dataset.f === 'room') BK.nb.rate = RT[ROOMS.find(r => r.no === el.value).type].r.CP; render(); }
  }
});

function bookingDrawer(id){
  openDrawer(() => {
    const b = DATA.bookings.find(x => x.id === id), f = folioOf(b);
    const tag = {inhouse:['t-occ', L('In house', 'ठहरे हुए')], confirmed:['t-arr', L('Confirmed', 'कन्फ़र्म')], hold:['t-amber', L('Tentative hold', 'होल्ड')], out:['t-gray', L('Checked out', 'चेक-आउट')]}[b.status];
    return `<div class="dh"><div class="grow"><h2>${esc(b.name)}</h2><div class="muted small">${b.ref} · ${b.src}</div><span class="tag ${tag[0]}" style="margin-top:6px">${tag[1]}</span></div><button class="btn ghost icon" data-act="close">${ic('x')}</button></div>
    <div class="db"><dl class="kv"><dt>${t('Room')}</dt><dd>${b.room} · ${esc(rtName(ROOMS.find(r => r.no === b.room).type))}</dd><dt>${L('Dates', 'तारीख')}</dt><dd>${fLong(b.ci)} → ${fLong(b.co)}</dd><dt>${L('Nights', 'रातें')}</dt><dd>${f.n}</dd>
      <dt>${L('Plan', 'प्लान')}</dt><dd>${L(...PLAN[b.plan])} · ${inr.format(b.rate)}</dd><dt>${L('Phone', 'फ़ोन')}</dt><dd class="num">${b.phone}</dd><dt>${L('Total', 'कुल')}</dt><dd class="num">${inr.format(f.total)} <span class="muted">(${t('Paid')} ${inr.format(f.paid)})</span></dd></dl>
      ${b.status === 'hold' ? `<div class="note warn">${ic('clock')}<span>${L(`Room is held until ${b.holdUntil}. It is released automatically if not confirmed.`, `${b.holdUntil} तक होल्ड। कन्फ़र्म न होने पर अपने आप छूट जाएगा।`)}</span></div>` : ''}</div>
    <div class="df">${b.status === 'hold' ? `<button class="btn primary grow" data-act="bookings:confirm" data-id="${b.id}">${L('Confirm booking', 'बुकिंग कन्फ़र्म करें')}</button>` : ''}${b.status === 'confirmed' && b.ci === 0 ? `<button class="btn primary grow" data-act="bookings:checkin" data-room="${b.room}">${t('Check in')}</button>` : ''}${b.status !== 'out' ? `<button class="btn danger" data-act="bookings:cancel">${L('Cancel booking', 'बुकिंग रद्द करें')}</button>` : `<button class="btn grow" data-act="close">${t('Close')}</button>`}</div>`;
  });
}

function newBooking(room, day){
  const r = room || ROOMS.find(x => !clash(x.no, day, day + 2))?.no || '101';
  BK.nb = {room:r, ci:day, nights:2, name:'', phone:'', rate:RT[ROOMS.find(x => x.no === r).type].r.CP, src:'Phone'};
  openModal(() => {
    const nb = BK.nb, c = clash(nb.room, nb.ci, nb.ci + nb.nights);
    const free = ROOMS.filter(x => !clash(x.no, nb.ci, nb.ci + nb.nights));
    return `<div class="mh"><h2 class="grow">${t('New booking')}</h2><button class="btn ghost icon" data-act="close">${ic('x')}</button></div>
    <div class="mb stack">
      <div class="grid2"><label class="field">${t('Room')}<select class="inp" data-in="bookings:nb" data-f="room">${ROOMS.map(x => `<option value="${x.no}" ${x.no === nb.room ? 'selected' : ''}>${x.no} · ${esc(rtName(x.type))}${clash(x.no, nb.ci, nb.ci + nb.nights) ? ' · ' + L('busy', 'बुक') : ''}</option>`).join('')}</select></label>
      <div class="field">${L('Arrival', 'आगमन')}<div class="row"><b>${fLong(nb.ci)}</b></div><span class="hint">${L('Pick another day by clicking the chart', 'चार्ट पर क्लिक करके दूसरा दिन चुनें')}</span></div></div>
      <div class="row wrap" style="gap:16px;align-items:flex-end"><div class="field">${L('Nights', 'रातें')}<div class="stepper"><button data-act="bookings:nbstep" data-v="-1">−</button><output>${nb.nights}</output><button data-act="bookings:nbstep" data-v="1">+</button></div></div>
        <div class="field">${L('Rate a night', 'किराया/रात')}<div class="ratelock">${ic('lock', 'sm')}<b class="num">${inr.format(nb.rate)}</b></div><span class="hint">${L('Owner’s price', 'मालिक का रेट')}</span></div>
        <label class="field" style="width:160px">${L('Source', 'स्रोत')}<select class="inp" data-in="bookings:nb" data-f="src">${SOURCES.map(s => `<option ${s === nb.src ? 'selected' : ''}>${s}</option>`).join('')}</select></label></div>
      <div class="grid2"><label class="field">${L('Guest name', 'मेहमान का नाम')}<input class="inp" id="nb-name" data-in="bookings:nb" data-f="name" value="${esc(nb.name)}" autofocus></label><label class="field">${L('Phone', 'फ़ोन')}<input class="inp num" id="nb-phone" data-in="bookings:nb" data-f="phone" inputmode="numeric" maxlength="11" placeholder="98370 12345" value="${esc(fmtMobile(nb.phone))}"></label></div>
      ${c ? `<div class="note warn">${ic('alert')}<span>${c.why || L(`Room ${nb.room} is already booked by ${c.name} (${fDay(c.ci)} → ${fDay(c.co)}).`, `कमरा ${nb.room} पहले से ${c.name} के नाम बुक है।`)} ${free.length ? L(`${free.length} rooms are free for these dates.`, `इन तारीख़ों पर ${free.length} कमरे खाली हैं।`) : ''}</span></div>` : `<div class="note ok">${ic('check')}<span>${L(`Room ${nb.room} is free ${fDay(nb.ci)} → ${fDay(nb.ci + nb.nights)}. Total ${inr.format(Math.round(nb.rate * nb.nights * (1 + roomGst(nb.rate) / 100)))} incl. GST.`, `कमरा ${nb.room} खाली है। कुल ${inr.format(Math.round(nb.rate * nb.nights * (1 + roomGst(nb.rate) / 100)))} GST सहित।`)}</span></div>`}
    </div>
    <div class="mf"><span class="grow"></span><button class="btn" data-act="bookings:nbsave" data-v="hold" ${c ? 'aria-disabled="true"' : ''}>${ic('clock')}${L('Hold for 24 h', '24 घंटे होल्ड')}</button><button class="btn primary" data-act="bookings:nbsave" data-v="confirmed" ${c ? 'aria-disabled="true"' : ''}>${L('Confirm booking', 'बुकिंग कन्फ़र्म करें')}</button></div>`;
  });
}
function saveNew(status){
  const nb = BK.nb; if (clash(nb.room, nb.ci, nb.ci + nb.nights)) { toast(L('That room is not free for these dates', 'उन तारीख़ों पर कमरा खाली नहीं')); return; }
  if (!nb.name.trim()) { toast(L('Enter the guest name', 'मेहमान का नाम डालें')); return; }
  if (nb.phone && !mobileOk(nb.phone)) { toast(L('Enter a 10-digit mobile starting with 6, 7, 8 or 9', '6, 7, 8 या 9 से शुरू होने वाला 10 अंकों का मोबाइल डालें')); return; }
  const b = {id:'BN' + Date.now(), ref:'PR-' + (6000 + DATA.bookings.length), room:nb.room, ci:nb.ci, co:nb.ci + nb.nights, plan:'CP', rate:nb.rate, src:nb.src, name:nb.name, phone:nb.phone || '—', city:'', pax:2, status, paid:0, holdUntil: status === 'hold' ? L('tomorrow 6 pm', 'कल शाम 6 बजे') : undefined};
  DATA.bookings.push(b); S.modal = null; render();
  toast(status === 'hold' ? L(`Room ${b.room} held for ${b.name}`, `कमरा ${b.room} होल्ड`) : L(`Booked: room ${b.room} for ${b.name}`, `बुक हुआ: कमरा ${b.room}`), () => { DATA.bookings.splice(DATA.bookings.indexOf(b), 1); });
}

/* ---------- drag to move / extend ---------- */
document.addEventListener('pointerdown', e => {
  const bar = e.target.closest('.bar[data-bid]'); if (!bar || S.route !== 'bookings') return;
  if (readOnly()) { toast(L('View-only right now', 'अभी सिर्फ़ देखने के लिए')); return; }
  const b = DATA.bookings.find(x => x.id === bar.dataset.bid);
  BK.drag = {bar, b, x:e.clientX, y:e.clientY, mode: e.target.classList.contains('rz') ? 'resize' : 'move', w:bar.offsetWidth, moved:false};
  bar.setPointerCapture(e.pointerId);
});
document.addEventListener('pointermove', e => {
  const d = BK.drag; if (!d) return;
  const dx = e.clientX - d.x, dy = e.clientY - d.y; if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true; if (!d.moved) return;
  d.bar.classList.add('dragging'); $('#tip').style.display = 'none';
  if (d.mode === 'resize') d.bar.style.width = Math.max(20, d.w + dx) + 'px';
  else d.bar.style.transform = `translate(${d.b.status === 'inhouse' ? 0 : dx}px,${dy}px)`;
});
document.addEventListener('pointerup', e => {
  const d = BK.drag; if (!d) return; BK.drag = null;
  if (!d.moved) { bookingDrawer(d.b.id); return; }
  const W = colW(), dx = e.clientX - d.x, dy = e.clientY - d.y, b = d.b;
  const prev = {room:b.room, ci:b.ci, co:b.co};
  if (b.status === 'out') { render(); toast(L('Past stays can’t be changed', 'पुराने ठहराव नहीं बदल सकते')); return; }
  let room = b.room, ci = b.ci, co = b.co;
  if (d.mode === 'resize') co = Math.max(ci + 1, b.co + Math.round(dx / W));
  else {
    const dd = b.status === 'inhouse' ? 0 : Math.round(dx / W); ci += dd; co += dd;
    const {rows} = tapeLayout(), row0 = rows.find(r => r.room === b.room), targetTop = row0.top + dy + ROWH / 2;
    const tr = rows.filter(r => r.room).find(r => targetTop >= r.top && targetTop < r.top + ROWH); if (tr) room = tr.room;
  }
  if (b.status !== 'inhouse' && ci < 0) { render(); toast(L('Can’t move a booking into the past', 'बुकिंग पुरानी तारीख पर नहीं जा सकती')); return; }
  const c = clash(room, ci, co, b.id);
  if (c) { render(); toast(c.why || L(`Not possible: room ${room} is booked by ${c.name} (${fDay(c.ci)} → ${fDay(c.co)})`, `संभव नहीं: कमरा ${room} पर ${c.name} की बुकिंग है`)); return; }
  Object.assign(b, {room, ci, co}); render();
  const what = d.mode === 'resize' ? L(`Stay extended to ${fDay(co)}`, `ठहराव ${fDay(co)} तक बढ़ाया`) : room !== prev.room ? L(`${b.name} moved to room ${room}${b.status === 'inhouse' ? '. Housekeeping told.' : ''}`, `${b.name} कमरा ${room} में`) : L(`${b.name} moved to ${fDay(ci)}`, `${b.name} की तारीख ${fDay(ci)}`);
  toast(what, () => Object.assign(b, prev));
});
