'use strict';
/* Pahuna prototype v2: Housekeeping board. Assignments show live on the front desk rack and room drawer. */

const HKV = {who:'all', phone:'sita'};
function hkRows(){
  const rows = [];
  ROOMS.forEach(r => {
    const x = roomState(r.no), hk = DATA.hk[r.no];
    if (!hk || hk.state === 'clean') return;
    const arrivalToday = DATA.bookings.some(b => b.room === r.no && b.ci === 0 && b.status === 'confirmed');
    let kind, prio;
    if (hk.state === 'dirty') { kind = hk.phase === 'inspect' ? 'inspect' : 'dirty'; prio = arrivalToday ? 0 : 1; }
    else if (hk.state === 'pending') { kind = 'pending'; prio = 2; }
    else { kind = 'service'; prio = 3; }
    rows.push({r, x, hk, kind, prio, arrivalToday});
  });
  return rows.sort((a, b) => a.prio - b.prio || a.r.no.localeCompare(b.r.no));
}
register('hk', {
  title: () => t('Housekeeping'),
  badge: () => hkRows().filter(x => x.kind === 'dirty' && !x.hk.who).length || '', hot:true,
  render(el){
    const rows = hkRows(), shown = rows.filter(x => HKV.who === 'all' || (HKV.who === 'none' ? !x.hk.who : x.hk.who === HKV.who));
    const n = k => rows.filter(x => x.kind === k).length;
    const KIND = {dirty:['t-dirty', 'clean', L('Needs cleaning', 'सफ़ाई बाकी')], pending:['t-dueout', 'out', L('Guest leaving today', 'मेहमान आज जा रहे हैं')], service:['t-occ', 'user', L('Stayover · daily service', 'ठहरे हुए · रोज़ की सफ़ाई')], inspect:['t-brand', 'eye', L('Cleaned · to inspect', 'साफ़ · जाँच बाकी')]};
    const staff = HKS.map(h => {
      const mine = rows.filter(x => x.hk.who === h.id), now = mine.find(x => x.hk.phase === 'cleaning');
      return `<button class="card" style="cursor:pointer;text-align:left;font:inherit;color:inherit;${HKV.who === h.id ? 'border-color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink)' : ''}" data-act="hk:who" data-v="${h.id}">${avatar(h, '')}<span class="grow"><b>${h.n}</b><span class="small" style="display:block;${now ? 'color:var(--vac);font-weight:600' : 'color:var(--muted)'}">${now ? L(`Cleaning ${now.r.no} · ${minsAgo(now.hk.since)} min`, `${now.r.no} में सफ़ाई · ${minsAgo(now.hk.since)} मिनट`) : L('Free right now', 'अभी खाली')}</span></span><span class="tag t-gray">${mine.length}</span></button>`;
    }).join('');
    el.innerHTML = `<div class="hk-wrap"><div class="hk-main">
    <div class="kpis">
      <div class="kpi"><span class="l"><i style="background:var(--dirty)"></i>${L('To clean now', 'अभी साफ़ करने हैं')}</span><span class="v">${n('dirty')}</span><span class="d" style="color:var(--red)">${rows.filter(x => x.kind === 'dirty' && x.arrivalToday).length} ${L('with arrival today', 'में आज आगमन')}</span></div>
      <div class="kpi"><span class="l"><i style="background:var(--vac)"></i>${L('Being cleaned', 'सफ़ाई चल रही')}</span><span class="v">${rows.filter(x => x.hk.phase === 'cleaning').length}</span></div>
      <div class="kpi"><span class="l"><i style="background:var(--due)"></i>${L('After checkout', 'चेक-आउट के बाद')}</span><span class="v">${n('pending')}</span></div>
      <div class="kpi"><span class="l"><i style="background:var(--occ)"></i>${L('Daily service', 'रोज़ की सफ़ाई')}</span><span class="v">${n('service')}</span></div>
      <div class="kpi"><span class="l"><i style="background:var(--brand)"></i>${L('To inspect', 'जाँच बाकी')}</span><span class="v">${n('inspect')}</span></div>
    </div>
    <div class="staff">${staff}</div>
    <div class="toolbar"><div class="seg"><button data-act="hk:who" data-v="all" aria-pressed="${HKV.who === 'all'}">${L('Everyone', 'सभी')}</button><button data-act="hk:who" data-v="none" aria-pressed="${HKV.who === 'none'}">${t('Unassigned')} (${rows.filter(x => !x.hk.who).length})</button></div>
      <span class="grow"></span><span class="muted small">${L('Rooms with a guest arriving today are always on top.', 'आज आने वाले मेहमानों के कमरे सबसे ऊपर।')}</span>
      <button class="btn" data-act="hk:auto">${ic('users')}${L('Auto-assign', 'अपने आप सौंपें')}</button></div>
    <div class="card pad0" style="overflow:auto"><table class="tbl"><thead><tr><th>${t('Room')}</th><th>${L('What to do', 'क्या करना है')}</th><th>${L('Priority', 'प्राथमिकता')}</th><th>${L('Assigned to', 'किसे सौंपा')}</th><th>${L('Progress', 'प्रगति')}</th><th></th></tr></thead><tbody>
    ${shown.map(({r, hk, kind, arrivalToday}) => { const [cls, icn, lbl] = KIND[kind]; const h = hkBy(hk.who);
      const btn = kind === 'pending' ? `<span class="muted small">${L('Starts after checkout', 'चेक-आउट के बाद')}</span>`
        : kind === 'inspect' ? `<button class="btn sm primary" data-act="hk:ok" data-room="${r.no}">${ic('check', 'sm')}${L('Inspected, ready', 'जाँचा, तैयार')}</button>`
        : hk.phase === 'cleaning' ? `<button class="btn sm primary" data-act="hk:done" data-room="${r.no}">${ic('check', 'sm')}${L('Done', 'हो गया')}</button>`
        : `<button class="btn sm" data-act="hk:start" data-room="${r.no}" ${hk.who ? '' : 'aria-disabled="true"'}>${ic('play', 'sm')}${L('Start', 'शुरू')}</button>`;
      return `<tr><td><b class="num" style="font-size:15px">${r.no}</b><div class="muted xs">${esc(rtName(r.type))} · ${t('Floor')} ${r.floor}</div></td>
        <td><span class="tag ${cls}">${ic(icn)}${lbl}</span></td>
        <td>${arrivalToday ? `<span class="tag t-red">${ic('alert')}${L('Guest arriving today', 'आज मेहमान आ रहे हैं')}</span>` : kind === 'pending' ? `<span class="muted small">${L('Leaves by 11:00', '11 बजे तक')}</span>` : `<span class="muted small">${L('Normal', 'सामान्य')}</span>`}</td>
        <td><button class="assign ${h ? '' : 'none'}" id="hka-${r.no}" data-pop="1" data-act="hk:assignpop" data-room="${r.no}">${h ? avatar(h) + h.n : '+ ' + t('Assign')}</button></td>
        <td class="small">${hk.phase === 'cleaning' ? `<span style="color:var(--vac);font-weight:600">${L('Cleaning', 'सफ़ाई')} · ${minsAgo(hk.since)} ${L('min', 'मिनट')}</span>` : hk.phase === 'after' ? L('Waiting for checkout', 'चेक-आउट का इंतज़ार') : hk.phase === 'inspect' ? L('Waiting for supervisor', 'सुपरवाइज़र का इंतज़ार') : h ? L('Up next', 'अगला') : `<span class="muted">—</span>`}</td>
        <td class="r">${btn}</td></tr>`; }).join('') || `<tr><td colspan="6" class="empty">${L('Nothing to clean. Every room is ready.', 'कुछ साफ़ नहीं करना। सब कमरे तैयार।')}</td></tr>`}
    </tbody></table></div>
    <p class="muted small" style="margin-top:10px">${ic('alert', 'sm')} ${L('Housekeeping staff do all of this from their phone app; this board is for the supervisor and the desk.', 'हाउसकीपिंग स्टाफ़ यह सब फ़ोन ऐप से करते हैं; यह बोर्ड सुपरवाइज़र और डेस्क के लिए है।')}</p></div>${phonePanel()}</div>`;
  },
  act(n, el){
    const no = el.dataset.room, hk = no && DATA.hk[no];
    if (n === 'who') { HKV.who = HKV.who === el.dataset.v ? 'all' : el.dataset.v; render(); }
    else if (n === 'phone') { HKV.phone = el.dataset.v; render(); }
    else if (n === 'assignpop') { if (S.pop) { S.pop = null; renderOverlays(); return; } openPop('hka-' + no, () => assignMenu(no, 'hk')); }
    else if (n === 'assign') { const w = el.dataset.v; assignRoom(no, w); S.pop = null; if (w) HKV.phone = w; render();
      toast(!w ? L('Assignment removed', 'हटाया गया') : DATA.hk[no].phase === 'after' ? L(`Room ${no} → ${hkBy(w).n}. Her phone will be notified the moment the guest checks out.`, `कमरा ${no} → ${hkBy(w).n}। मेहमान के चेक-आउट होते ही फ़ोन पर सूचना जाएगी।`) : L(`Room ${no} → ${hkBy(w).n}. Push sent to her phone.`, `कमरा ${no} → ${hkBy(w).n}। फ़ोन पर सूचना भेजी।`)); }
    else if (n === 'start') { if (!hk.who) { toast(L('Assign someone first', 'पहले किसी को सौंपें')); return; } hk.phase = 'cleaning'; hk.since = Date.now(); render(); }
    else if (n === 'done') { if (hk.state === 'service') delete DATA.hk[no]; else hk.phase = 'inspect'; render(); toast(L(`Room ${no} cleaned`, `कमरा ${no} साफ़`)); }
    else if (n === 'ok') { DATA.hk[no] = {state:'clean'}; render(); toast(L(`Room ${no} is ready to sell. The desk can see it now.`, `कमरा ${no} तैयार। डेस्क पर दिख रहा है।`)); }
    else if (n === 'auto') {
      const rows = hkRows().filter(x => !x.hk.who); if (!rows.length) { toast(L('Everything is already assigned', 'सब पहले से सौंपा है')); return; }
      const load = Object.fromEntries(HKS.map(h => [h.id, hkRows().filter(x => x.hk.who === h.id).length]));
      rows.forEach(x => { const h = HKS.slice().sort((a, b) => load[a.id] - load[b.id])[0]; assignRoom(x.r.no, h.id); load[h.id]++; });
      render(); toast(L(`${rows.length} rooms assigned, balanced by workload. Everyone got a push.`, `${rows.length} कमरे सौंपे गए। सबको सूचना गई।`));
    }
  }
});

/* ---------- push notifications to housekeepers' phones (Pahuna Staff app) ----------
   Assigning a room sends a push at once. "After checkout" assignments are scheduled: the push goes out the moment
   the desk checks the guest out (or at the checkout time, whichever comes first). */
DATA.push = [];
const pushBy = () => S.role === 'cynatech' ? 'Cynatech support' : me().n;
function notifyAssign(no, who, by = pushBy(), ts = Date.now()){
  DATA.push = DATA.push.filter(n => !(n.room === no && n.status === 'scheduled'));
  if (!who) return;
  const hk = DATA.hk[no], arr = DATA.bookings.some(b => b.room === no && b.ci === 0 && b.status === 'confirmed');
  const kind = hk.phase === 'after' ? 'after' : hk.state === 'service' ? 'service' : 'assign';
  DATA.push.unshift({id:'N' + Math.random().toString(36).slice(2, 8), to:who, room:no, kind, by, urgent:arr, ts, status: kind === 'after' ? 'scheduled' : 'sent'});
}
function fireScheduled(no, at){
  DATA.push.filter(n => n.room === no && n.status === 'scheduled').forEach(n => Object.assign(n, {status:'sent', kind:'free', at, ts:Date.now()}));
}
function pushText(n){
  const r = n.room;
  if (n.kind === 'after') return [L(`Room ${r} · after checkout`, `कमरा ${r} · चेक-आउट के बाद`), L(`From ${n.by}. You’ll get a notification when the guest checks out (by ${HOTEL.checkout || '11:00'}).`, `${n.by} ने सौंपा। मेहमान के चेक-आउट (${HOTEL.checkout || '11:00'} तक) पर सूचना मिलेगी।`)];
  if (n.kind === 'free') return [L(`Room ${r} is free · start now`, `कमरा ${r} खाली · अभी शुरू करें`), L(`Guest checked out at ${n.at}.`, `मेहमान ${n.at} बजे चेक-आउट हुए।`)];
  if (n.kind === 'service') return [L(`Room ${r} · daily service`, `कमरा ${r} · रोज़ की सफ़ाई`), L(`From ${n.by}. Guest is staying on.`, `${n.by} ने सौंपा। मेहमान ठहरे हुए हैं।`)];
  return [L(`Room ${r} · clean now`, `कमरा ${r} · अभी साफ़ करें`), L(`From ${n.by}.${n.urgent ? ' Guest arriving today: do this first.' : ''}`, `${n.by} ने सौंपा।${n.urgent ? ' आज मेहमान आ रहे हैं: पहले यह करें।' : ''}`)];
}
(function seedPush(){
  const t0 = Date.now() - 95 * 60000;
  Object.entries(DATA.hk).forEach(([no, hk], i) => { if (hk.who) notifyAssign(no, hk.who, 'Meena Rawat', t0 + i * 7 * 60000); });
})();
const PH_MARK = pahunaIcon(22, 'ph');
function phoneHTML(who, framed = true){
  const h = hkBy(who);
  if (!h) return `<div class="phone"><div class="ph-body"><p class="muted small" style="padding:30px 10px;text-align:center">${L('No housekeeper selected', 'कोई हाउसकीपर नहीं चुना')}</p></div></div>`;
  const mine = DATA.push.filter(n => n.to === who), sent = mine.filter(n => n.status === 'sent'), sched = mine.filter(n => n.status === 'scheduled');
  const card = n => { const [ti, bo] = pushText(n), fresh = Date.now() - n.ts < 6000;
    return `<div class="ph-note ${n.status} ${fresh ? 'new' : ''} ${n.urgent && n.kind === 'assign' ? 'urgent' : ''}"><span class="ph-ic">${PH_MARK}</span><div class="grow"><div class="ph-nt"><b>${ti}</b><small>${n.status === 'scheduled' ? ic('clock', 'sm') + L('scheduled', 'तय') : fresh ? L('now', 'अभी') : clock(n.ts)}</small></div><p>${bo}</p></div></div>`; };
  const rooms = hkRows().filter(x => x.hk.who === who).map(({r, hk}) => {
    const act = hk.phase === 'after' ? `<span class="ph-wait">${ic('clock', 'sm')}${L('After checkout', 'चेक-आउट के बाद')}</span>`
      : hk.phase === 'cleaning' ? `<button class="ph-btn done" data-act="hk:done" data-room="${r.no}">${ic('check', 'sm')}${L('Done', 'हो गया')}</button>`
      : hk.phase === 'inspect' ? `<span class="ph-wait">${L('Supervisor checking', 'सुपरवाइज़र जाँच रहे')}</span>`
      : `<button class="ph-btn" data-act="hk:start" data-room="${r.no}">${ic('play', 'sm')}${L('Start', 'शुरू')}</button>`;
    return `<div class="ph-room ${hk.phase === 'cleaning' ? 'live' : ''}"><b class="num">${r.no}</b><div class="grow"><span>${esc(rtName(r.type))}</span><small>${hk.phase === 'cleaning' ? L(`Cleaning · ${minsAgo(hk.since)} min`, `सफ़ाई · ${minsAgo(hk.since)} मिनट`) : hk.state === 'service' ? L('Daily service', 'रोज़ की सफ़ाई') : hk.state === 'pending' ? L('Guest leaving today', 'मेहमान आज जा रहे हैं') : L('Needs cleaning', 'सफ़ाई बाकी')}</small></div>${act}</div>`; }).join('');
  const inner = `<div class="ph-status"><b class="num">${clock(Date.now())}</b><span class="ph-sig"><i></i><i></i><i></i><i></i>4G</span></div>
    <div class="ph-head"><span class="ph-ic">${PH_MARK}</span><div class="grow"><b>Pahuna Staff</b><small>${esc(HOTEL.n)}</small></div>${avatar(h, '')}</div>
    <div class="ph-body">
      <div class="ph-sec">${L('Notifications', 'सूचनाएँ')}${sent.length ? `<span>${sent.length}</span>` : ''}</div>
      ${sent.map(card).join('') || `<p class="ph-empty">${L('Nothing new', 'कुछ नया नहीं')}</p>`}
      ${sched.length ? `<div class="ph-sec">${L('Scheduled', 'तय सूचनाएँ')}</div>${sched.map(card).join('')}` : ''}
      <div class="ph-sec">${L('My rooms today', 'आज मेरे कमरे')}</div>
      ${rooms || `<p class="ph-empty">${L('No rooms assigned yet', 'अभी कोई कमरा नहीं')}</p>`}
    </div>`;
  return framed ? `<div class="phone"><span class="ph-notch"></span>${inner}</div>` : inner;
}
function phonePanel(){
  if (!hkBy(HKV.phone)) HKV.phone = HKS[0]?.id;
  return `<aside class="hk-phone"><div class="row" style="justify-content:space-between;margin-bottom:8px"><b class="small">${L('Staff phone preview', 'स्टाफ़ फ़ोन प्रीव्यू')}</b><span class="muted xs">${L('Live', 'लाइव')}</span></div>
    <div class="ph-who">${HKS.map(h => `<button data-act="hk:phone" data-v="${h.id}" aria-pressed="${HKV.phone === h.id}" title="${esc(h.n)}">${avatar(h, '')}<span>${esc(h.n.split(' ')[0])}</span></button>`).join('')}</div>
    ${phoneHTML(HKV.phone)}
    <p class="muted xs" style="margin-top:8px">${L('Housekeepers only use the Pahuna Staff app on their phone. They get a push when you assign a room, and a scheduled push the moment a guest checks out.', 'हाउसकीपर सिर्फ़ फ़ोन पर Pahuna Staff ऐप इस्तेमाल करते हैं। कमरा सौंपते ही सूचना, और चेक-आउट होते ही तय सूचना।')}</p></aside>`;
}
// What a housekeeper sees after signing in: just their phone app.
register('staffapp', {
  title: () => L('My rooms', 'मेरे कमरे'),
  render(el){
    el.innerHTML = `<div class="staffapp"><div class="sa-top"><span class="muted small">${L('Pahuna Staff app (housekeeping)', 'Pahuna Staff ऐप (हाउसकीपिंग)')}</span><button class="btn sm" data-act="signout">${ic('out', 'sm')}${L('Sign out', 'साइन आउट')}</button></div>${phoneHTML(me().id)}</div>`;
  }
});
