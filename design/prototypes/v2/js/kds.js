'use strict';
/* Pahuna prototype v2: Kitchen display (per station, timers amber 10 min / red 20 min). */

const KV = {st:'all', recall:false};
register('kds', {
  title: () => t('Kitchen'),
  badge: () => DATA.kots.filter(k => !k.bumped).length || '',
  render(el){
    const list = DATA.kots.filter(k => (KV.recall ? k.bumped : !k.bumped) && (KV.st === 'all' || k.st === KV.st)).sort((a, b) => KV.recall ? b.at - a.at : a.at - b.at).slice(0, KV.recall ? 12 : 99);
    el.innerHTML = `<div class="toolbar"><div class="seg">${[['all', L('All stations', 'सभी स्टेशन')], ...Object.entries(STATIONS).map(([k, v]) => [k, S.lang === 'hi' ? v[1] : v[0]])].map(([k, l]) => `<button data-act="kds:st" data-v="${k}" aria-pressed="${KV.st === k}">${l} <span class="tag t-gray" style="padding:0 6px">${DATA.kots.filter(x => !x.bumped && (k === 'all' || x.st === k)).length}</span></button>`).join('')}</div>
      <span class="grow"></span><div class="legend"><span><i style="background:var(--surface-3)"></i>${L('On time', 'समय पर')}</span><span><i style="background:var(--amber)"></i>10+ ${L('min', 'मिनट')}</span><span><i style="background:var(--red)"></i>20+ ${L('min', 'मिनट')}</span></div>
      <button class="btn" data-act="kds:recall" aria-pressed="${KV.recall}">${ic('history')}${KV.recall ? L('Back to live', 'लाइव पर वापस') : L('Recall served', 'परोसे हुए')}</button></div>
    <div class="kds">${list.map(k => { const m = minsAgo(k.at), cls = KV.recall ? '' : m >= 20 ? 'red' : m >= 10 ? 'amber' : '';
      return `<div class="kot ${cls}"><div class="kot-h"><b>KOT #${k.no}</b><span class="tag t-gray">${STATIONS[k.st][S.lang === 'hi' ? 1 : 0]}</span><span class="grow"></span><span class="t">${ic('clock', 'sm')} ${m} ${L('min', 'मिनट')}</span></div>
        <div class="row small" style="padding:8px 12px 0"><b>${esc(k.label)}</b><span class="muted">· ${clock(k.at)}</span></div>
        <ul>${k.items.map((it, i) => `<li class="${it.done ? 'done' : ''}" data-act="kds:item" data-k="${k.no}" data-i="${i}"><span class="q">${it.q}×</span><span class="grow">${esc(itemName(itemById(it.id)))}${it.note ? `<span class="md">» ${esc(it.note)}</span>` : ''}</span>${it.done ? ic('check') : ''}</li>`).join('')}</ul>
        ${KV.recall ? '' : `<div style="padding:10px 12px"><button class="btn ${k.items.every(i => i.done) ? 'primary' : ''}" style="width:100%" data-act="kds:bump" data-k="${k.no}">${ic('check')}${L('All ready, bump', 'सब तैयार')}</button></div>`}</div>`; }).join('') || `<div class="card empty" style="grid-column:1/-1">${KV.recall ? L('Nothing served yet', 'अभी कुछ नहीं परोसा') : L('All caught up. New KOTs appear here instantly.', 'सब हो गया। नए KOT यहाँ तुरंत आएँगे।')}</div>`}</div>
    <p class="muted small" style="margin-top:12px">${L('Runs full-screen on a ₹8k Android tablet or a TV at each station. Tap a dish when it’s ready, and the captain gets notified.', 'हर स्टेशन पर टैबलेट या टीवी पर फ़ुल-स्क्रीन चलता है।')}</p>`;
  },
  act(n, el){
    if (n === 'st') KV.st = el.dataset.v;
    else if (n === 'recall') KV.recall = !KV.recall;
    else if (n === 'item') { const k = DATA.kots.find(x => x.no === +el.dataset.k); if (KV.recall) return; const it = k.items[+el.dataset.i]; it.done = !it.done; }
    else if (n === 'bump') { const k = DATA.kots.find(x => x.no === +el.dataset.k); k.items.forEach(i => i.done = true); k.bumped = true; toast(L(`KOT #${k.no} ready. ${k.label}: captain notified.`, `KOT #${k.no} तैयार। कैप्टन को सूचना गई।`), () => { k.bumped = false; }); }
    render();
  }
});
