'use strict';
/* Pahuna prototype v2: Billing: KPIs, charts, GST summary, bills list with print-ready preview. */

const BV = {preset:'7d', range:[-6, 0], outlet:'all', tab:'all', q:'', tableView:false, cal:monthOf(0), pick:null, limit:25};
const PRESETS = [['today', 'Today', 'आज', [0, 0]], ['yesterday', 'Yesterday', 'कल', [-1, -1]], ['7d', 'Last 7 days', 'पिछले 7 दिन', [-6, 0]], ['30d', 'Last 30 days', 'पिछले 30 दिन', [-29, 0]], ['month', 'This month', 'इस महीने', [-29, 0]]];
const roomSalesOn = d => sum(DATA.bookings.filter(b => b.ci <= d && b.co > d && d <= 0 && ['inhouse', 'out'].includes(b.status)), b => b.rate * (1 + roomGst(b.rate) / 100));
const restSalesOn = d => sum(DATA.bills.filter(b => b.kind === 'rest' && b.day === d), b => b.total);
const span = r => Array.from({length:r[1] - r[0] + 1}, (_, i) => r[0] + i);
// Axis max that divides into 4 round steps (e.g. 20k → 5k steps), so tick labels are clean.
function niceMax(v){ if (v <= 0) return 4; const step = v / 4, p = Math.pow(10, Math.floor(Math.log10(step))), n = step / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p * 4; }
function spark(vals, color = 'var(--ink-2)'){
  if (vals.length < 2) return '';
  const mx = Math.max(...vals, 1), mn = Math.min(...vals), w = 120, h = 28, pts = vals.map((v, i) => `${(i / (vals.length - 1) * w).toFixed(1)},${(h - 3 - (v - mn) / (mx - mn || 1) * (h - 6)).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}
/* Column chart (stacked or single). Thin marks, 4px rounded top, 2px gap between stacked segments, hover tooltip per column. */
function colChart(cols, {H = 230, money = true, hi = null} = {}){
  const W = 760, pl = 46, pr = 8, pt = 10, pb = 28, iw = W - pl - pr, ih = H - pt - pb;
  const mx = niceMax(Math.max(...cols.map(c => sum(c.segs, s => s.v)), 1)), slot = iw / cols.length, bw = Math.max(4, Math.min(30, slot * .62));
  const every = cols.length > 20 ? 5 : cols.length > 10 ? 2 : 1;
  const y = v => pt + ih - v / mx * ih;
  let g = '';
  for (let i = 0; i <= 4; i++) { const v = mx * i / 4, yy = y(v); g += `<line class="gl" x1="${pl}" x2="${W - pr}" y1="${yy}" y2="${yy}"/><text x="${pl - 6}" y="${yy + 4}" text-anchor="end">${money ? kfmt(v) : Math.round(v)}</text>`; }
  cols.forEach((c, i) => {
    const x = pl + i * slot + (slot - bw) / 2; let base = pt + ih; const segs = c.segs.filter(s => s.v > 0);
    segs.forEach((s, j) => {
      const h = s.v / mx * ih - (j > 0 ? 2 : 0); if (h <= 0) return; const top = base - h - (j > 0 ? 2 : 0) + (j > 0 ? 2 : 0);
      const yTop = j > 0 ? base - 2 - h : base - h, r = j === segs.length - 1 ? Math.min(4, h, bw / 2) : 0;
      g += `<path d="M${x},${base - (j > 0 ? 2 : 0)} V${yTop + r} Q${x},${yTop} ${x + r},${yTop} H${x + bw - r} Q${x + bw},${yTop} ${x + bw},${yTop + r} V${base - (j > 0 ? 2 : 0)} Z" fill="${s.color}" ${hi != null && hi !== i ? 'opacity=".45"' : ''}/>`;
      base = yTop; void top;
    });
    if (i % every === 0 || i === cols.length - 1) g += `<text x="${x + bw / 2}" y="${H - 9}" text-anchor="middle" style="${c.bold ? 'font-weight:700;fill:var(--ink)' : ''}">${c.label}</text>`;
    g += `<rect class="hit" x="${pl + i * slot}" y="${pt}" width="${slot}" height="${ih}" data-tip="${esc(c.tip)}"/>`;
  });
  g += `<line class="axis" x1="${pl}" x2="${W - pr}" y1="${pt + ih}" y2="${pt + ih}"/>`;
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img">${g}</svg>`;
}
const legend = items => `<div class="legend">${items.map(([c, l]) => `<span><i style="background:${c}"></i>${l}</span>`).join('')}</div>`;
const barList = (rows, total, color = 'var(--series-1)') => `<div class="barlist">${rows.map(r => `<div class="bl" data-tip="${esc(`<b>${r.label}</b><br>${inr.format(r.v)} · ${Math.round(r.v / (total || 1) * 100)}%${r.sub ? '<br>' + r.sub : ''}`)}"><span class="ellip">${esc(r.label)}</span><span class="tr"><i style="width:${Math.max(2, r.v / (rows[0]?.v || 1) * 100)}%;background:${color}"></i></span><span class="v">${inr.format(r.v)}<small>${r.sub || Math.round(r.v / (total || 1) * 100) + '%'}</small></span></div>`).join('')}</div>`;

function periodBills(r){ return DATA.bills.filter(b => b.day >= r[0] && b.day <= r[1] && (BV.outlet === 'all' || (BV.outlet === 'room' ? b.kind === 'room' : b.kind === 'rest'))); }
function stats(r){
  const days = span(r), room = sum(days, roomSalesOn), rest = sum(days, restSalesOn), bills = periodBills(r);
  const gst = sum(days, d => sum(DATA.bookings.filter(b => b.ci <= d && b.co > d && d <= 0 && ['inhouse', 'out'].includes(b.status)), b => b.rate * roomGst(b.rate) / 100)) + rest * 5 / 105;
  const due = sum(DATA.bills.filter(b => b.status === 'due'), b => b.total) + sum(DATA.bookings.filter(b => b.status === 'inhouse'), b => Math.max(0, folioOf(b).bal));
  return {room: BV.outlet === 'rest' ? 0 : room, rest: BV.outlet === 'room' ? 0 : rest, gst, n:bills.length, avg: bills.length ? sum(bills, b => b.total) / bills.length : 0, due};
}
const delta = (a, b) => { if (!b) return ''; const p = Math.round((a - b) / b * 100); return `<span class="d ${p >= 0 ? 'up' : 'down'}">${ic(p >= 0 ? 'arrow' : 'arrow', 'sm').replace('class="ic sm"', `class="ic sm" style="transform:rotate(${p >= 0 ? -45 : 45}deg)"`)}${Math.abs(p)}% <span class="muted" style="font-weight:500">${L('vs previous', 'पिछले से')}</span></span>`; };

register('billing', {
  title: () => t('Billing'),
  render(el){
    if (HOTEL.plan !== 'both') BV.outlet = HOTEL.plan === 'rooms' ? 'room' : 'rest'; // a single-module plan only sees its own numbers
    const r = BV.range, len = r[1] - r[0] + 1, prev = [r[0] - len, r[1] - len];
    const cur = stats(r), pre = stats(prev);
    const chartRange = len < 7 ? [r[1] - 6, r[1]] : r, days = span(chartRange);
    const dailyRoom = days.map(d => BV.outlet === 'rest' ? 0 : roomSalesOn(d)), dailyRest = days.map(d => BV.outlet === 'room' ? 0 : restSalesOn(d));
    const cols = days.map((d, i) => ({label: len > 7 || chartRange !== r ? String(dateOf(d).getDate()) : dow(dateOf(d).getDay()), bold: d === 0,
      segs:[{v:dailyRoom[i], color:'var(--series-1)'}, {v:dailyRest[i], color:'var(--series-2)'}],
      tip:`<b>${fLong(d)}</b><br><span class="sw" style="background:var(--series-1)"></span>${t('Room revenue')}: ${inr.format(dailyRoom[i])}<br><span class="sw" style="background:var(--series-2)"></span>${t('Restaurant sales')}: ${inr.format(dailyRest[i])}<br><b>${L('Total', 'कुल')}: ${inr.format(dailyRoom[i] + dailyRest[i])}</b>`}));
    const hiIdx = chartRange !== r ? days.indexOf(r[1]) : null;
    const pb = periodBills(r);
    const modeMap = {}; pb.forEach(b => { const k = b.mode.startsWith('Posted to room') || b.mode.startsWith('Room ') ? 'Posted to room' : b.mode.includes(' + ') ? 'Split' : b.mode; modeMap[k] = (modeMap[k] || 0) + b.total; });
    const modes = Object.entries(modeMap).map(([label, v]) => ({label, v})).sort((a, b) => b.v - a.v), modeTot = sum(modes, m => m.v);
    const restBills = pb.filter(b => b.kind === 'rest'), hours = Array.from({length:16}, (_, i) => i + 8);
    const hourCols = hours.map(h => { const v = sum(restBills.filter(b => b.hour === h), b => b.total), n = restBills.filter(b => b.hour === h).length; return {label: h > 12 ? (h - 12) + 'p' : h === 12 ? '12p' : h + 'a', segs:[{v, color:'var(--series-2)'}], tip:`<b>${h}:00–${h + 1}:00</b><br>${inr.format(v)} · ${n} ${L('bills', 'बिल')}`}; });
    const dish = {}; restBills.forEach(b => b.items.forEach(l => { const it = itemById(l.id); dish[it.id] = dish[it.id] || {label:itemName(it), v:0, q:0}; dish[it.id].v += it.price * l.q; dish[it.id].q += l.q; }));
    const dishes = Object.values(dish).sort((a, b) => b.v - a.v).slice(0, 6).map(d => ({...d, sub:`${d.q} ${L('sold', 'बिके')}`})), dishTot = sum(Object.values(dish), d => d.v);
    // GST summary for the CA.
    const gRows = {}; const addG = (k, taxable, rate, sac, lbl) => { gRows[k] = gRows[k] || {lbl, sac, rate, taxable:0}; gRows[k].taxable += taxable; };
    span(r).forEach(d => DATA.bookings.filter(b => b.ci <= d && b.co > d && d <= 0 && ['inhouse', 'out'].includes(b.status)).forEach(b => { if (BV.outlet !== 'rest') { const g = roomGst(b.rate); addG('room' + g, b.rate, g, '996311', L(`Rooms ${g === 5 ? 'up to' : 'above'} ₹7,500/night`, `कमरे ₹7,500/रात ${g === 5 ? 'तक' : 'से ऊपर'}`)); } }));
    if (BV.outlet !== 'room') addG('rest5', sum(restBills, b => b.total) / 1.05, 5, '996331', L('Restaurant (not specified premises)', 'रेस्टोरेंट'));
    const gList = Object.values(gRows);
    // Bills table
    const q = BV.q.trim().toLowerCase();
    const list = pb.filter(b => (BV.tab === 'all' || (BV.tab === 'room' && b.kind === 'room') || (BV.tab === 'rest' && b.kind === 'rest') || (BV.tab === 'due' && b.status === 'due')) && (!q || b.no.toLowerCase().includes(q) || b.who.toLowerCase().includes(q) || b.mode.toLowerCase().includes(q)));
    const presetLabel = BV.preset === 'custom' ? `${fDay(r[0])} – ${fDay(r[1])}` : L(...PRESETS.find(p => p[0] === BV.preset).slice(1, 3));
    el.innerHTML = `
    <div class="toolbar">
      <div class="seg" role="group" aria-label="Period">${PRESETS.slice(0, 4).map(([k, en, hi]) => `<button data-act="billing:preset" data-v="${k}" aria-pressed="${BV.preset === k}">${L(en, hi)}</button>`).join('')}</div>
      <button class="btn" id="bvcal" data-pop="1" data-act="billing:cal">${ic('cal')}${r[0] === r[1] ? fLong(r[0]) : `${fDay(r[0])} – ${fDay(r[1])}`}${ic('down', 'sm')}</button>
      <div class="seg" role="group" aria-label="Outlet" style="${HOTEL.plan === 'both' ? '' : 'display:none'}">${[['all', L('Hotel + restaurant', 'होटल + रेस्टोरेंट')], ['room', L('Rooms', 'कमरे')], ['rest', L('Restaurant', 'रेस्टोरेंट')]].map(([k, l]) => `<button data-act="billing:outlet" data-v="${k}" aria-pressed="${BV.outlet === k}">${l}</button>`).join('')}</div>
      <span class="grow"></span>
      <button class="btn" data-act="billing:export" data-v="gst">${ic('download')}${L('GST report', 'GST रिपोर्ट')}</button><button class="btn" data-act="billing:export" data-v="tally">${ic('download')}Tally XML</button></div>
    <div class="kpis">
      <div class="kpi"><span class="l">${t('Total sales')}</span><span class="v">${inr.format(cur.room + cur.rest)}</span>${delta(cur.room + cur.rest, pre.room + pre.rest)}${spark(days.map((d, i) => dailyRoom[i] + dailyRest[i]))}</div>
      <div class="kpi" style="${has('rooms') ? '' : 'display:none'}"><span class="l"><i style="background:var(--series-1)"></i>${t('Room revenue')}</span><span class="v">${inr.format(cur.room)}</span>${delta(cur.room, pre.room)}${spark(dailyRoom, 'var(--series-1)')}</div>
      <div class="kpi" style="${has('rest') ? '' : 'display:none'}"><span class="l"><i style="background:var(--series-2)"></i>${t('Restaurant sales')}</span><span class="v">${inr.format(cur.rest)}</span>${delta(cur.rest, pre.rest)}${spark(dailyRest, 'var(--series-2)')}</div>
      <div class="kpi"><span class="l">${t('GST collected')}</span><span class="v">${inr.format(cur.gst)}</span><span class="d muted">${L('CGST + SGST, see summary below', 'CGST + SGST, नीचे देखें')}</span></div>
      <div class="kpi"><span class="l">${t('Bills')}</span><span class="v">${cur.n}</span><span class="d muted">${L('Average', 'औसत')} ${inr.format(cur.avg)}</span></div>
      <div class="kpi" style="border-color:color-mix(in srgb,var(--red) 35%,var(--line))"><span class="l">${t('To collect')}</span><span class="v status-due">${inr.format(cur.due)}</span><span class="d muted">${L('In-house balances + credit bills', 'ठहरे मेहमान + उधार बिल')}</span></div>
    </div>
    <div class="bgrid">
      <div class="card"><div class="card-h"><h3>${L('Sales by day', 'दिन के हिसाब से बिक्री')} <span class="muted small" style="font-weight:500">· ${presetLabel}${chartRange !== r ? ' ' + L('(last 7 days shown for context)', '(संदर्भ के लिए 7 दिन)') : ''}</span></h3>
        ${legend([['var(--series-1)', t('Room revenue')], ['var(--series-2)', t('Restaurant sales')]])}
        <button class="btn sm" data-act="billing:tv" aria-pressed="${BV.tableView}">${ic(BV.tableView ? 'chart' : 'table', 'sm')}${BV.tableView ? L('Chart', 'चार्ट') : L('Table', 'तालिका')}</button></div>
        ${BV.tableView ? `<div style="max-height:240px;overflow:auto"><table class="tbl"><thead><tr><th>${L('Date', 'तारीख')}</th><th class="r">${t('Room revenue')}</th><th class="r">${t('Restaurant sales')}</th><th class="r">${L('Total', 'कुल')}</th></tr></thead><tbody>${days.slice().reverse().map(d => { const i = days.indexOf(d); return `<tr><td>${fLong(d)}</td><td class="r num">${inr.format(dailyRoom[i])}</td><td class="r num">${inr.format(dailyRest[i])}</td><td class="r num"><b>${inr.format(dailyRoom[i] + dailyRest[i])}</b></td></tr>`; }).join('')}</tbody></table></div>` : colChart(cols, {hi:hiIdx})}
      </div>
      <div class="card"><div class="card-h"><h3>${L('How guests paid', 'भुगतान कैसे हुआ')}</h3><span class="muted small">${inr.format(modeTot)}</span></div>${modes.length ? barList(modes, modeTot) : `<div class="empty">${L('No bills in this period', 'इस अवधि में कोई बिल नहीं')}</div>`}</div>
    </div>
    ${BV.outlet !== 'room' ? `<div class="bgrid">
      <div class="card"><div class="card-h"><h3>${L('Restaurant: busiest hours', 'रेस्टोरेंट: सबसे व्यस्त घंटे')}</h3><span class="muted small">${restBills.length} ${L('bills', 'बिल')}</span></div>${colChart(hourCols, {H:200})}</div>
      <div class="card"><div class="card-h"><h3>${L('Top dishes', 'सबसे ज़्यादा बिकी डिश')}</h3></div>${dishes.length ? barList(dishes, dishTot, 'var(--series-2)') : `<div class="empty">—</div>`}</div>
    </div>` : ''}
    <div class="card" style="margin-bottom:14px"><div class="card-h"><h3>${L('GST summary', 'GST सारांश')} <span class="muted small" style="font-weight:500">· ${L('for your CA and GSTR-1', 'आपके CA और GSTR-1 के लिए')}</span></h3><span class="tag t-brand">${L('Place of supply: Uttarakhand (05)', 'सप्लाई का स्थान: उत्तराखंड (05)')}</span></div>
      <div style="overflow-x:auto"><table class="tbl"><thead><tr><th>${L('Supply', 'सप्लाई')}</th><th>SAC</th><th class="r">${L('Rate', 'दर')}</th><th class="r">${L('Taxable value', 'कर योग्य मूल्य')}</th><th class="r">CGST</th><th class="r">SGST</th><th class="r">${L('Total tax', 'कुल कर')}</th></tr></thead><tbody>
      ${gList.map(g => `<tr><td>${g.lbl}</td><td>${g.sac}</td><td class="r">${g.rate}%</td><td class="r num">${inr2.format(g.taxable)}</td><td class="r num">${inr2.format(g.taxable * g.rate / 200)}</td><td class="r num">${inr2.format(g.taxable * g.rate / 200)}</td><td class="r num"><b>${inr2.format(g.taxable * g.rate / 100)}</b></td></tr>`).join('')}
      <tr><td colspan="3"><b>${L('Total', 'कुल')}</b></td><td class="r num"><b>${inr2.format(sum(gList, g => g.taxable))}</b></td><td class="r num"><b>${inr2.format(sum(gList, g => g.taxable * g.rate / 200))}</b></td><td class="r num"><b>${inr2.format(sum(gList, g => g.taxable * g.rate / 200))}</b></td><td class="r num"><b>${inr2.format(sum(gList, g => g.taxable * g.rate / 100))}</b></td></tr></tbody></table></div></div>
    <div class="card pad0">
      <div class="row wrap" style="padding:12px 14px;gap:10px;border-bottom:1px solid var(--line)"><h3 class="grow">${t('Bills')} <span class="muted small" style="font-weight:500">· ${list.length}</span></h3>
        <div class="seg">${[['all', L('All', 'सभी')], ['room', L('Room invoices', 'कमरे के इनवॉइस')], ['rest', L('Restaurant bills', 'रेस्टोरेंट बिल')], ['due', L('Unpaid', 'बाकी')]].map(([k, l]) => `<button data-act="billing:tab" data-v="${k}" aria-pressed="${BV.tab === k}">${l}</button>`).join('')}</div>
        <div class="gsearch" style="min-width:240px;cursor:auto">${ic('search', 'sm')}<input id="bq" data-in="billing:q" value="${esc(BV.q)}" placeholder="${L('Bill no., guest, table, mode', 'बिल नं., मेहमान, टेबल')}" style="border:0;outline:0;background:none;flex:1;height:34px"></div></div>
      <div style="overflow:auto"><table class="tbl"><thead><tr><th>${L('Bill no.', 'बिल नं.')}</th><th>${L('Date', 'तारीख')}</th><th>${L('Type', 'प्रकार')}</th><th>${L('Guest / table', 'मेहमान / टेबल')}</th><th>${t('Mode')}</th><th class="r">${t('Amount')}</th><th>${t('Status')}</th><th></th></tr></thead><tbody>
      ${list.slice(0, BV.limit).map(b => `<tr class="click" data-act="billing:open" data-id="${b.id}"><td class="num b">${b.no}</td><td class="num">${fDay(b.day)} <span class="muted">${b.time}</span></td><td>${b.kind === 'room' ? `<span class="tag t-occ">${ic('bed')}${L('Room', 'कमरा')}</span>` : `<span class="tag t-amber">${ic('food')}${L('Restaurant', 'रेस्टोरेंट')}</span>`}</td><td>${esc(b.who)}${b.gstin ? ` <span class="tag t-gray">B2B</span>` : ''}</td><td class="small">${esc(b.mode)}</td><td class="r num b">${inr.format(b.total)}</td><td>${b.status === 'due' ? `<span class="tag t-red">${L('Due', 'बाकी')}</span>` : `<span class="tag t-vac">${ic('check')}${t('Paid')}</span>`}</td>
        <td class="r"><button class="btn ghost icon sm" data-act="billing:print" data-id="${b.id}" aria-label="${t('Print')} ${b.no}" title="${t('Print')}">${ic('print', 'sm')}</button></td></tr>`).join('') || `<tr><td colspan="8" class="empty">${L('No bills match', 'कोई बिल नहीं मिला')}</td></tr>`}</tbody></table></div>
      ${list.length > BV.limit ? `<div style="padding:12px;text-align:center"><button class="btn" data-act="billing:more">${L(`Show more (${list.length - BV.limit})`, `और दिखाएँ (${list.length - BV.limit})`)}</button></div>` : ''}
    </div>`;
  },
  act(n, el, e){
    if (n === 'preset') { BV.preset = el.dataset.v; BV.range = PRESETS.find(p => p[0] === BV.preset)[3].slice(); BV.limit = 25; }
    else if (n === 'outlet') BV.outlet = el.dataset.v;
    else if (n === 'tab') { BV.tab = el.dataset.v; BV.limit = 25; }
    else if (n === 'tv') BV.tableView = !BV.tableView;
    else if (n === 'more') BV.limit += 50;
    else if (n === 'cal') { if (S.pop) { S.pop = null; renderOverlays(); return; } BV.pick = null; BV.cal = monthOf(BV.range[1]); openPop('bvcal', () => calendarHTML({prefix:'billing', month:BV.cal, range: BV.pick ? [BV.pick, null] : BV.range, note: BV.pick ? L('Now pick the end date', 'अब अंतिम तारीख चुनें') : L('Pick start, then end', 'शुरू, फिर अंत चुनें')})); return; }
    else if (n === 'calnav') { BV.cal = shiftMonth(BV.cal, +el.dataset.v); renderOverlays(); return; }
    else if (n === 'calpick') { const d = Math.min(0, +el.dataset.d); if (BV.pick == null) { BV.pick = d; renderOverlays(); return; } BV.range = [Math.min(BV.pick, d), Math.max(BV.pick, d)]; BV.preset = 'custom'; BV.pick = null; S.pop = null; }
    else if (n === 'open') { const b = DATA.bills.find(x => x.id === el.dataset.id); openDoc(b); return; }
    else if (n === 'print') { e.stopPropagation(); const b = DATA.bills.find(x => x.id === el.dataset.id); printDoc(docHTML(b, b.kind === 'rest' ? 'r80' : 'a4'), b.kind === 'rest' ? 'r80' : 'a4'); return; }
    else if (n === 'export') { toast(el.dataset.v === 'tally' ? L('Tally XML for this period downloaded (sales, receipts, GST ledgers)', 'Tally XML डाउनलोड हुआ') : L('GST report (Excel) downloaded: B2B, B2CS and HSN/SAC summary', 'GST रिपोर्ट (Excel) डाउनलोड हुई')); return; }
    render();
  },
  input(n, el){ if (n === 'q') { BV.q = el.value; BV.limit = 25; render(); } }
});
