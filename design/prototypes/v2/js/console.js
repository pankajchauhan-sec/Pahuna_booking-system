'use strict';
/* Pahuna prototype v2: Cynatech admin app. Cynatech staff manage clients here: identity (name, GSTIN, logo),
   subscription plan and trial, requests, pricing and system health. No hotel modules appear here; "Open as client"
   starts an audited support session inside the client's own app. */

const CV = {edit:null, draft:null, q:'', filter:'all'};
const blankProp = () => ({id:'P' + (DATA.props.length + 1), n:'', legal:'', city:'', a:'', g:'', regime:'regular', prefix:'', ph:'', upi:'', outlet:'', logo:null, checkout:'11:00',
  plan:'both', status:'trial', since:fDay(0) + ' 2026', renews:'', billing:'monthly', trialEnd:TRIAL_DAYS, rooms:0, contact:'', slug:'', email:'', mobile:'', key:'', activated:false, device:'', mode:'cloud', lastSync:'—', backup:'—', version:'0.1.0', isNew:true});
const propById = id => DATA.props.find(p => p.id === id);
const planTag = p => `<span class="tag ${p === 'both' ? 't-brand' : p === 'rooms' ? 't-occ' : 't-amber'}">${L(PLANS[p].n, PLANS[p].hi)}</span>`;
const mrr = () => sum(DATA.props.filter(p => p.status === 'active'), p => p.billing === 'yearly' ? DATA.prices[p.plan].y / 12 : DATA.prices[p.plan].m);
const slugFree = d => slugOk(d.slug || '') && !DATA.props.some(p => p.id !== d.id && p.slug === d.slug);
function draftErrors(d){
  const e = [];
  if (!d.n.trim()) e.push(L('Property name', 'प्रॉपर्टी का नाम'));
  if (!d.a.trim()) e.push(L('Address', 'पता'));
  if (d.regime !== 'unregistered' && !gstinValid(d.g)) e.push('GSTIN');
  if (!/^[A-Z]{1,5}$/.test(d.prefix)) e.push(L('Invoice prefix', 'इनवॉइस प्रीफ़िक्स'));
  if (!slugFree(d)) e.push(L('Web address', 'वेब पता'));
  if (!emailOk(d.email || '')) e.push(L('Owner email', 'मालिक का ईमेल'));
  if (!mobileOk(d.mobile || '')) e.push(L('Owner mobile', 'मालिक का मोबाइल'));
  return e;
}

register('console', {
  title: () => L('Cynatech console', 'Cynatech कंसोल'),
  render(el){
    const tab = consoleTab();
    if (tab !== 'clients') { CV.draft = null; CV.edit = null; }
    el.innerHTML = tab === 'clients' ? (CV.draft ? editView() : clientsView()) : tab === 'requests' ? requestsView() : tab === 'plans' ? plansView() : tab === 'health' ? healthView() : tab === 'licences' ? licencesView() : overviewView();
  },
  act(n, el){
    const id = el.dataset.id;
    if (n === 'edit') { location.hash = 'console/clients'; CV.edit = id; CV.draft = JSON.parse(JSON.stringify(propById(id))); }
    else if (n === 'new') { location.hash = 'console/clients'; CV.edit = null; CV.draft = blankProp(); }
    else if (n === 'cancel') { CV.draft = null; CV.edit = null; }
    else if (n === 'filter') CV.filter = el.dataset.v;
    else if (n === 'plan') CV.draft.plan = el.dataset.v;
    else if (n === 'regime') CV.draft.regime = el.dataset.v;
    else if (n === 'nologo') CV.draft.logo = null;
    else if (n === 'extend') { const p = CV.draft || propById(id); p.trialEnd = Math.max(0, p.trialEnd ?? 0) + TRIAL_DAYS; p.status = 'trial'; if (!CV.draft) toast(L(`Trial extended to ${fDay(p.trialEnd)}`, `ट्रायल ${fDay(p.trialEnd)} तक बढ़ाया`)); }
    else if (n === 'activate') { const p = CV.draft || propById(id); activatePlan(p, p.plan, p.billing || 'monthly'); if (!CV.draft) toast(L(`${p.n} activated. Their data is editable again.`, `${p.n} सक्रिय। डेटा फिर से बदला जा सकता है।`)); }
    else if (n === 'suspend') { const p = CV.draft; p.status = p.status === 'suspended' ? 'active' : 'suspended'; }
    else if (n === 'billing') CV.draft.billing = el.dataset.v;
    else if (n === 'mode') { const d = CV.draft; d.mode = el.dataset.v; if (d.mode === 'local' && !d.key) { d.key = makeKey(d.id + Date.now()); d.activated = false; } }
    else if (n === 'newkey') { const d = CV.draft; d.key = makeKey(d.id + Date.now()); d.activated = false; d.device = ''; toast(L('New key issued. The old key stops working, and the computer using it must be activated again.', 'नई key जारी। पुरानी key बंद, कंप्यूटर फिर से चालू करना होगा।')); }
    else if (n === 'copykey') { navigator.clipboard?.writeText(CV.draft.key).catch(() => {}); toast(L('Key copied', 'Key कॉपी हुई')); return; }
    else if (n === 'save') {
      const d = CV.draft, errs = draftErrors(d);
      if (errs.length) { toast(L(`Fix before saving: ${errs.join(', ')}`, `सेव करने से पहले ठीक करें: ${errs.join(', ')}`)); return; }
      const target = d.isNew ? null : propById(CV.edit), before = target ? {...target} : null;
      delete d.isNew;
      if (target) Object.assign(target, d); else DATA.props.push(d);
      const changed = before ? ['n', 'legal', 'a', 'g', 'prefix', 'plan', 'status', 'logo'].filter(k => before[k] !== d[k]) : [];
      AD.history.unshift({who:'Cynatech support', what: before ? `Updated ${d.n}: ${changed.join(', ') || 'no changes'}` : `Created client ${d.n}`, from:'', to:'', when:'Just now'});
      CV.draft = null; CV.edit = null; render();
      toast(before ? L(`Saved. ${d.n} sees the new details right away.`, `सेव हुआ। ${d.n} को नई जानकारी तुरंत दिखेगी।`) : L(`${d.n} created with a ${TRIAL_DAYS}-day trial. Send the owner their login link.`, `${d.n} बना, ${TRIAL_DAYS} दिन का ट्रायल।`));
      return;
    }
    else if (n === 'openas') { HOTEL = propById(id); S.support = id; S.drawer = null; S.modal = null; location.hash = has('rooms') ? 'desk' : 'pos'; route(); return; }
    else if (n === 'reqdone') { const q = DATA.requests.find(x => x.id === id); q.status = 'done'; toast(L('Marked done. The client is notified on WhatsApp.', 'पूरा। क्लाइंट को WhatsApp पर सूचना गई।')); }
    else if (n === 'lcack') { DATA.licenceAlerts.find(a => a.id === id).status = 'done'; toast(L('Marked as handled. Recorded with your name.', 'संभाला गया। आपके नाम से दर्ज।')); }
    else if (n === 'lcrevoke') { const p = propById(id); p.keyRevoked = true; toast(L(`Key of ${p.n} revoked. Their PC turns view-only at its next renewal; data stays readable.`, `${p.n} की key बंद। अगले रिन्यूअल पर PC सिर्फ़ देखने लायक़।`)); }
    else if (n === 'lcnewkey') { const p = propById(id); p.key = makeKey(p.id + Date.now()); p.keyRevoked = false; p.activated = false; toast(L(`New key for ${p.n}: ${p.key}. The old key is dead. Send the new one to the owner only.`, `${p.n} की नई key: ${p.key}। पुरानी key बंद।`)); }
    else if (n === 'price') return;
    render();
  },
  input(n, el){
    if (n === 'q') { CV.q = el.value; render(); return; }
    if (n === 'f') { const k = el.dataset.f; let v = el.value;
      if (k === 'slug') v = v.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 30);
      else if (k === 'mobile') { v = v.replace(/\D/g, ''); if (v.length > 10 && v.startsWith('91')) v = v.slice(2); v = v.slice(0, 10); }
      else if (k === 'email') v = v.replace(/\s/g, '');
      CV.draft[k] = ['g', 'prefix'].includes(k) ? v.toUpperCase().trim() : v; render(); return; }
    if (n === 'price') { const [k, per] = el.dataset.k.split('.'); DATA.prices[k][per] = +el.value.replace(/\D/g, '') || 0; render(); return; }
    if (n === 'logo') {
      const file = el.files && el.files[0]; if (!file) return;
      if (!/^image\//.test(file.type)) { toast(L('Choose an image file (PNG, JPG or SVG)', 'इमेज फ़ाइल चुनें')); return; }
      if (file.size > 500 * 1024) { toast(L('Logo must be under 500 KB', 'लोगो 500 KB से छोटा हो')); return; }
      const r = new FileReader(); r.onload = () => { if (CV.draft) { CV.draft.logo = r.result; render(); } }; r.readAsDataURL(file);
    }
  }
});

function overviewView(){
  const P = DATA.props, c = s => P.filter(p => p.status === s).length;
  const trials = P.filter(p => p.status === 'trial').sort((a, b) => a.trialEnd - b.trialEnd), expired = P.filter(p => p.status === 'expired');
  const openReq = DATA.requests.filter(q => q.status === 'open'), stale = P.filter(p => /day/.test(p.lastSync));
  const clientRow = (p, right) => `<li>${logoHTML(p, 30)}<span class="grow"><b>${esc(p.n)}</b><span class="muted xs" style="display:block">${esc(p.city)} · ${L(PLANS[p.plan].n, PLANS[p.plan].hi)}</span></span>${right}</li>`;
  return `<div class="kpis">
    <div class="kpi"><span class="l">${L('Monthly recurring revenue (demo prices)', 'मासिक आय (डेमो)')}</span><span class="v">${inr.format(mrr())}</span><span class="d muted">${c('active')} ${L('paying clients', 'भुगतान करने वाले')}</span></div>
    <div class="kpi"><span class="l"><i style="background:var(--vac)"></i>${L('Active', 'सक्रिय')}</span><span class="v">${c('active')}</span></div>
    <div class="kpi"><span class="l"><i style="background:var(--amber)"></i>${L('On free trial', 'फ़्री ट्रायल पर')}</span><span class="v">${c('trial')}</span><span class="d muted">${TRIAL_DAYS} ${L('days each', 'दिन')}</span></div>
    <div class="kpi"><span class="l"><i style="background:var(--red)"></i>${L('Trial ended (view-only)', 'ट्रायल ख़त्म')}</span><span class="v">${c('expired')}</span><span class="d muted">${L('follow up to convert', 'बात करके बदलें')}</span></div>
    <div class="kpi"><span class="l">${L('Open requests', 'खुले अनुरोध')}</span><span class="v">${openReq.length}</span></div>
  </div>
  <div class="bgrid" style="grid-template-columns:repeat(auto-fit,minmax(320px,1fr))">
    <div class="card"><div class="card-h"><h3>${ic('clock')} ${L('Trials ending soon', 'जल्द ख़त्म होने वाले ट्रायल')}</h3></div><ul class="list">${trials.map(p => clientRow(p, `<span class="tag t-amber">${p.trialEnd} ${L('days', 'दिन')}</span><button class="btn sm" data-act="console:extend" data-id="${p.id}">+${TRIAL_DAYS} ${L('days', 'दिन')}</button>`)).join('') || `<li class="muted">${L('No active trials', 'कोई ट्रायल नहीं')}</li>`}</ul></div>
    <div class="card"><div class="card-h"><h3>${ic('lock')} ${L('Trial ended, not yet bought', 'ट्रायल ख़त्म, प्लान नहीं लिया')}</h3></div><ul class="list">${expired.map(p => clientRow(p, `<button class="btn sm primary" data-act="console:activate" data-id="${p.id}">${L('Activate plan', 'प्लान चालू करें')}</button>`)).join('') || `<li class="muted">${L('None', 'कोई नहीं')}</li>`}</ul>
      <p class="xs muted" style="margin-top:8px">${L('Their data is kept. Activating (or the client paying) restores full access instantly.', 'उनका डेटा सुरक्षित है। चालू करते ही पूरी पहुँच वापस।')}</p></div>
    <div class="card"><div class="card-h"><h3>${ic('msg')} ${L('Requests from clients', 'क्लाइंट के अनुरोध')}</h3><a class="btn sm" href="#console/requests">${L('All', 'सभी')}</a></div><ul class="list">${openReq.slice(0, 4).map(q => clientRow(propById(q.prop), `<span class="small muted ellip" style="max-width:160px">${esc(q.text)}</span>`)).join('') || `<li class="muted">${L('Nothing waiting', 'कुछ बाकी नहीं')}</li>`}</ul></div>
    <div class="card"><div class="card-h"><h3>${ic('server')} ${L('Needs attention', 'ध्यान दें')}</h3><a class="btn sm" href="#console/health">${L('Health', 'स्वास्थ्य')}</a></div><ul class="list">${stale.map(p => clientRow(p, `<span class="tag t-red">${L('Not synced', 'सिंक नहीं')} ${esc(p.lastSync)}</span>`)).join('') || `<li class="muted">${L('All servers healthy', 'सब ठीक')}</li>`}</ul></div>
  </div>`;
}

function clientsView(){
  const q = CV.q.trim().toLowerCase(), P = DATA.props.filter(p => (CV.filter === 'all' || p.status === CV.filter) && (!q || (p.n + p.city + p.contact).toLowerCase().includes(q)));
  return `<div class="page-h"><div class="grow"><p class="sub">${L('Clients cannot change their name, legal details, GSTIN, invoice series, logo or plan. Only Cynatech can, here.', 'क्लाइंट अपना नाम, GSTIN, लोगो या प्लान नहीं बदल सकते। सिर्फ़ Cynatech यहाँ से।')}</p></div>
    <button class="btn primary" data-act="console:new">${ic('plus')}${L('New client', 'नया क्लाइंट')}</button></div>
  <div class="card pad0"><div class="row wrap" style="padding:12px 14px;border-bottom:1px solid var(--line);gap:10px"><div class="gsearch" style="cursor:auto;min-width:260px">${ic('search', 'sm')}<input id="cvq" data-in="console:q" value="${esc(CV.q)}" placeholder="${L('Search client, city, contact', 'क्लाइंट, शहर, संपर्क खोजें')}" style="border:0;outline:0;background:none;flex:1;height:34px"></div>
    <div class="seg">${[['all', L('All', 'सभी')], ['active', L('Active', 'सक्रिय')], ['trial', L('Trial', 'ट्रायल')], ['expired', L('Trial ended', 'ट्रायल ख़त्म')]].map(([k, l]) => `<button data-act="console:filter" data-v="${k}" aria-pressed="${CV.filter === k}">${l}</button>`).join('')}</div></div>
  <div style="overflow:auto"><table class="tbl"><thead><tr><th>${L('Client', 'क्लाइंट')}</th><th>${L('Plan', 'प्लान')}</th><th>${t('Status')}</th><th>GSTIN</th><th>${L('Renews', 'नवीनीकरण')}</th><th>${L('Owner contact', 'मालिक')}</th><th></th></tr></thead><tbody>
  ${P.map(p => `<tr><td><div class="row">${logoHTML(p, 36)}<div><b>${esc(p.n)}</b><div class="muted xs">${esc(p.city)} · ${p.mode === 'local' ? L('Offline edition', 'ऑफ़लाइन संस्करण') : L('Cloud', 'क्लाउड')}</div></div></div></td>
    <td>${planTag(p.plan)}</td><td>${statusTag(p)}</td><td class="num small">${p.g || `<span class="muted">${L('Not registered', 'रजिस्टर्ड नहीं')}</span>`}</td><td class="small">${renewText(p)}</td><td class="small">${esc(p.contact)}</td>
    <td class="r"><div class="row end">${p.status === 'expired' ? `<button class="btn sm primary" data-act="console:activate" data-id="${p.id}">${L('Activate', 'चालू करें')}</button>` : ''}<button class="btn sm" data-act="console:edit" data-id="${p.id}">${L('Edit', 'बदलें')}</button><button class="btn sm" data-act="console:openas" data-id="${p.id}" title="${L('Support view, logged', 'सपोर्ट व्यू, दर्ज')}">${ic('eye', 'sm')}${L('Open as client', 'क्लाइंट के रूप में खोलें')}</button></div></td></tr>`).join('') || `<tr><td colspan="7" class="empty">${L('No clients match', 'कोई क्लाइंट नहीं')}</td></tr>`}</tbody></table></div></div>`;
}

function editView(){
  const d = CV.draft, errs = draftErrors(d), gFull = d.g.length === 15, gOk = gstinValid(d.g), orig = CV.edit && propById(CV.edit);
  const losing = orig && orig.plan !== d.plan && d.plan !== 'both';
  const fld = (k, label, attrs = '') => `<label class="field">${label}<input class="inp" id="cv-${k}" data-in="console:f" data-f="${k}" value="${esc(d[k])}" ${attrs}></label>`;
  const navItems = [['bed', L('Front desk', 'फ्रंट डेस्क'), 'rooms'], ['cal', L('Bookings', 'बुकिंग'), 'rooms'], ['clean', L('Housekeeping', 'हाउसकीपिंग'), 'rooms'], ['food', L('Restaurant', 'रेस्टोरेंट'), 'rest'], ['chef', L('Kitchen', 'किचन'), 'rest'], ['chart', L('Billing', 'बिलिंग'), null], ['settings', L('Admin panel', 'एडमिन पैनल'), null]];
  const on = m => !m || d.plan === 'both' || d.plan === m;
  const ro = ['expired', 'suspended'].includes(d.status);
  return `<div class="page-h"><button class="btn ghost icon" data-act="console:cancel" aria-label="Back">${ic('back')}</button><div class="grow"><h2>${d.isNew ? L('New client', 'नया क्लाइंट') : esc(orig.n)}</h2><p class="sub">${L('Only Cynatech can change these. The client sees them locked.', 'इन्हें सिर्फ़ Cynatech बदल सकता है।')}</p></div>
    <button class="btn" data-act="console:cancel">${t('Cancel')}</button><button class="btn primary" data-act="console:save" ${errs.length ? 'aria-disabled="true"' : ''}>${ic('check')}${d.isNew ? L('Create client', 'क्लाइंट बनाएँ') : L('Save changes', 'बदलाव सेव करें')}</button></div>
  <div style="display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:18px;align-items:start" class="wiz">
  <div class="stack">
    <div class="card"><h3 style="margin-bottom:12px">${L('Identity', 'पहचान')}</h3>
      <div class="row wrap" style="gap:16px;margin-bottom:14px">${logoHTML(d, 64)}<div class="stack" style="gap:6px"><div class="row wrap"><label class="btn sm" style="cursor:pointer">${ic('download', 'sm')}${d.logo ? L('Change logo', 'लोगो बदलें') : L('Upload logo', 'लोगो अपलोड करें')}<input type="file" accept="image/*" data-in="console:logo" style="display:none"></label>${d.logo ? `<button class="btn sm ghost" data-act="console:nologo">${L('Remove', 'हटाएँ')}</button>` : ''}</div>
        <span class="muted xs">${d.logo ? L('Shown on the menu, invoices and bills.', 'मेन्यू, इनवॉइस और बिल पर दिखेगा।') : L(`No logo: the initials “${esc(initials(d.n || '?'))}” are shown instead. PNG, JPG or SVG, under 500 KB.`, `लोगो नहीं: “${esc(initials(d.n || '?'))}” दिखेगा।`)}</span></div></div>
      <div class="grid2">${fld('n', L('Property name (shown everywhere)', 'प्रॉपर्टी का नाम'), 'autofocus')}${fld('legal', L('Legal name (on invoices)', 'क़ानूनी नाम'))}</div>
      <div style="margin-top:12px">${fld('a', L('Address', 'पता'))}</div>
      <div class="grid3" style="margin-top:12px">${fld('city', L('City', 'शहर'))}${fld('ph', L('Phone', 'फ़ोन'))}${fld('contact', L('Owner contact', 'मालिक का संपर्क'))}</div></div>
    <div class="card"><h3 style="margin-bottom:4px">${L('Sign-in & access', 'साइन इन और एक्सेस')}</h3><p class="muted small" style="margin-bottom:12px">${L('The owner signs in with these. Staff are added by the owner from Staff & access.', 'मालिक इनसे साइन इन करते हैं। स्टाफ़ को मालिक जोड़ते हैं।')}</p>
      <div class="grid3">
        <label class="field">${L('Web address', 'वेब पता')}<div class="inp-pre suf ${d.slug && !slugFree(d) ? 'bad' : ''}"><input class="inp" id="cv-slug" data-in="console:f" data-f="slug" value="${esc(d.slug)}" maxlength="30" spellcheck="false" placeholder="pineridge"><span>.cynatech.in</span></div>${d.slug && !slugFree(d) ? `<span class="err">${RESERVED_SLUGS.includes(d.slug) ? L('That name is reserved', 'यह नाम आरक्षित है') : !slugOk(d.slug) ? L('3–30 letters, numbers or dashes', '3–30 अक्षर, अंक या डैश') : L('Already used by another client', 'दूसरे क्लाइंट का है')}</span>` : `<span class="hint">${L('Changing it breaks old bookmarks', 'बदलने पर पुराने बुकमार्क नहीं चलेंगे')}</span>`}</label>
        <label class="field">${L('Owner email (login)', 'मालिक का ईमेल (लॉगिन)')}<input class="inp ${d.email && !emailOk(d.email) ? 'bad' : ''}" id="cv-email" data-in="console:f" data-f="email" value="${esc(d.email)}" maxlength="254" spellcheck="false">${d.email && !emailOk(d.email) ? `<span class="err">${L('Not a complete email', 'ईमेल पूरा नहीं')}</span>` : ''}</label>
        <label class="field">${L('Owner mobile (login)', 'मालिक का मोबाइल (लॉगिन)')}<div class="inp-pre ${d.mobile && !mobileOk(d.mobile) ? 'bad' : ''}"><span>+91</span><input class="inp num" id="cv-mobile" data-in="console:f" data-f="mobile" value="${esc(fmtMobile(d.mobile || ''))}" inputmode="numeric"></div>${d.mobile && !mobileOk(d.mobile) ? `<span class="err">${L('10 digits, starting 6–9', '10 अंक, 6–9 से शुरू')}</span>` : ''}</label>
      </div>
      <div class="seg" style="margin-top:14px"><button data-act="console:mode" data-v="cloud" aria-pressed="${d.mode === 'cloud'}">${ic('cloud', 'sm')}${L('Cloud (web address)', 'क्लाउड (वेब पता)')}</button><button data-act="console:mode" data-v="local" aria-pressed="${d.mode === 'local'}">${ic('server', 'sm')}${L('Offline edition (Windows)', 'ऑफ़लाइन संस्करण (Windows)')}</button></div>
      ${d.mode === 'local' ? `<div class="keybox"><div class="grow"><span class="muted xs">${L('Activation key · send it to the owner with the download link', 'Activation key · डाउनलोड लिंक के साथ मालिक को भेजें')}</span><code>${d.key || '—'}</code><span class="muted xs">${d.activated ? L(`In use on ${esc(d.device || 'one computer')}`, `${esc(d.device || 'एक कंप्यूटर')} पर चालू`) : L('Not activated yet', 'अभी चालू नहीं')}</span></div>
        <button class="btn sm" data-act="console:copykey">${ic('download', 'sm')}${L('Copy', 'कॉपी')}</button><button class="btn sm danger" data-act="console:newkey">${L('Issue new key', 'नई key')}</button></div>` : ''}
    </div>
    <div class="card"><h3 style="margin-bottom:12px">${L('GST & invoices', 'GST और इनवॉइस')}</h3>
      <div class="paymodes">${[['regular', L('Regular GST', 'नियमित GST')], ['composition', L('Composition', 'कंपोज़िशन')], ['unregistered', L('Not registered', 'रजिस्टर्ड नहीं')]].map(([k, l]) => `<button class="pm" data-act="console:regime" data-v="${k}" aria-pressed="${d.regime === k}"><b>${l}</b></button>`).join('')}</div>
      <div class="grid2" style="margin-top:12px">${d.regime !== 'unregistered' ? `<label class="field">GSTIN<input class="inp num ${gFull ? (gOk ? 'good' : 'bad') : ''}" id="cv-g" data-in="console:f" data-f="g" maxlength="15" value="${esc(d.g)}" style="text-transform:uppercase;letter-spacing:.05em">${gFull ? (gOk ? `<span class="ok">${ic('check')}${L('Valid', 'सही')} · ${STATE_NAMES[d.g.slice(0, 2)] || d.g.slice(0, 2)}</span>` : `<span class="err">${ic('alert')}${L('Check character doesn’t match', 'आख़िरी अक्षर मेल नहीं खाता')}</span>`) : `<span class="hint">${L('15 characters', '15 अक्षर')}</span>`}</label>` : '<div></div>'}
      <label class="field">${L('Invoice prefix', 'इनवॉइस प्रीफ़िक्स')}<input class="inp" id="cv-prefix" data-in="console:f" data-f="prefix" maxlength="5" value="${esc(d.prefix)}" style="text-transform:uppercase"><span class="hint">${L('First invoice', 'पहला इनवॉइस')}: <b class="num">${esc(invPreviewNo(d))}</b>${orig && orig.prefix !== d.prefix ? ` · <span style="color:var(--amber)">${L('changing it mid-year starts a new series', 'साल के बीच बदलने पर नई सीरीज़')}</span>` : ''}</span></label></div></div>
    <div class="card"><h3 style="margin-bottom:12px">${L('Subscription', 'सब्सक्रिप्शन')}</h3>
      <div class="paymodes">${Object.entries(PLANS).map(([k, p]) => `<button class="pm" data-act="console:plan" data-v="${k}" aria-pressed="${d.plan === k}"><b>${L(p.n, p.hi)}</b><span>${L(...p.desc)}</span><span class="num">${inr.format(DATA.prices[k].m)}/${L('mo', 'माह')} · ${inr.format(DATA.prices[k].y)}/${L('yr', 'साल')}</span></button>`).join('')}</div>
      ${losing ? `<div class="note warn" style="margin-top:12px">${ic('alert')}<span>${L(`${d.plan === 'rooms' ? 'Restaurant and kitchen' : 'Rooms, bookings and housekeeping'} will be greyed out for this client. Their past data is kept and comes back if the module is turned on again.`, 'ये मॉड्यूल ग्रे होंगे। पुराना डेटा सुरक्षित रहेगा।')}</span></div>` : ''}
      <div class="row wrap" style="gap:16px;margin-top:14px;align-items:center">
        <div class="field">${L('Billing', 'बिलिंग')}<div class="seg"><button data-act="console:billing" data-v="monthly" aria-pressed="${d.billing === 'monthly'}">${L('Monthly', 'मासिक')}</button><button data-act="console:billing" data-v="yearly" aria-pressed="${d.billing === 'yearly'}">${L('Yearly', 'सालाना')}</button></div></div>
        <div class="field">${t('Status')}<div>${statusTag(d)}</div></div><span class="grow"></span>
        ${d.status === 'trial' || d.status === 'expired' ? `<button class="btn" data-act="console:extend">+${TRIAL_DAYS} ${L('days trial', 'दिन ट्रायल')}</button>` : ''}
        ${d.status !== 'active' ? `<button class="btn primary" data-act="console:activate">${ic('check')}${L('Activate (payment received)', 'चालू करें (भुगतान मिला)')}</button>` : `<button class="btn danger" data-act="console:suspend">${L('Pause account', 'खाता रोकें')}</button>`}
      </div>
      <p class="small muted" style="margin-top:10px">${ro ? L('Right now the client can only view and print. Activating restores full access with all their data.', 'अभी क्लाइंट सिर्फ़ देख और प्रिंट कर सकते हैं। चालू करते ही पूरा डेटा वापस।') : d.status === 'trial' ? L(`New clients get a ${TRIAL_DAYS}-day free trial with everything. After that the account becomes view-only until a plan is bought; nothing is deleted.`, `${TRIAL_DAYS} दिन का फ़्री ट्रायल, फिर प्लान लेने तक सिर्फ़ देखना।`) : `${L('Renews', 'नवीनीकरण')}: ${esc(d.renews)}`}</p></div>
  </div>
  <div class="stack" style="position:sticky;top:70px">
    <div class="sec-title">${ic('eye', 'sm')} ${L('What the client will see', 'क्लाइंट को क्या दिखेगा')}</div>
    <div class="mock-side"><div class="row" style="padding:2px 4px 10px">${logoHTML(d, 32)}<div><b style="font-size:14px">${esc(d.n || L('Property name', 'प्रॉपर्टी का नाम'))}</b><div style="font-size:11.5px;color:var(--side-muted)">${esc(d.city || '—')} · ${L(PLANS[d.plan].n, PLANS[d.plan].hi)}</div></div></div>
      ${navItems.map(([i, l, m]) => `<div class="it ${on(m) ? '' : 'off'}">${ic(i, 'sm')}<span class="grow">${l}</span>${on(m) ? (ro ? `<span style="font-size:10.5px;opacity:.7">${L('view', 'देखें')}</span>` : '') : ic('lock', 'sm')}</div>`).join('')}</div>
    ${invoiceMini(d)}
    ${errs.length ? `<div class="note warn">${ic('alert')}<span>${L('Still needed', 'अभी बाकी')}: <b>${errs.join(', ')}</b></span></div>` : `<div class="note ok">${ic('check')}<span>${L('Ready to save', 'सेव करने के लिए तैयार')}</span></div>`}
  </div></div>`;
}

function requestsView(){
  const K = {identity:[L('Change details', 'जानकारी बदलें'), 't-occ'], upgrade:[L('Plan change', 'प्लान बदलें'), 't-amber'], purchase:[L('Plan bought', 'प्लान लिया'), 't-vac']};
  return `<p class="sub muted" style="margin-bottom:12px">${L('Clients can’t edit their own identity or plan, so they ask here. Mark a request done when you’ve made the change; the client gets a WhatsApp message.', 'क्लाइंट यहाँ अनुरोध भेजते हैं। बदलाव के बाद पूरा मार्क करें।')}</p>
  <div class="card pad0"><table class="tbl"><thead><tr><th>${L('Client', 'क्लाइंट')}</th><th>${L('Type', 'प्रकार')}</th><th>${L('Request', 'अनुरोध')}</th><th>${L('When', 'कब')}</th><th></th></tr></thead><tbody>
  ${DATA.requests.map(q => { const p = propById(q.prop); return `<tr><td><div class="row">${logoHTML(p, 28)}<b>${esc(p.n)}</b></div></td><td><span class="tag ${K[q.kind][1]}">${K[q.kind][0]}</span></td><td class="small">${esc(q.text)}</td><td class="small muted">${q.when}</td>
    <td class="r"><div class="row end">${q.status === 'open' ? `<button class="btn sm" data-act="console:edit" data-id="${p.id}">${L('Open client', 'क्लाइंट खोलें')}</button><button class="btn sm primary" data-act="console:reqdone" data-id="${q.id}">${ic('check', 'sm')}${L('Done', 'पूरा')}</button>` : `<span class="tag t-gray">${ic('check')}${L('Done', 'पूरा')}</span>`}</div></td></tr>`; }).join('')}</tbody></table></div>`;
}

function plansView(){
  return `<div class="note warn" style="margin-bottom:14px">${ic('alert')}<span>${L('Demo prices. Final pricing is still open (D-10); change them here and every screen uses the new numbers.', 'डेमो कीमतें। अंतिम कीमत बाद में तय (D-10)।')}</span></div>
  <div class="tasks" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px">${Object.entries(PLANS).map(([k, p]) => `<div class="card stack">
    <div><h3>${L(p.n, p.hi)}</h3><p class="small muted">${L(...p.desc)} · ${L('billing, GST, reports and admin included', 'बिलिंग, GST, रिपोर्ट और एडमिन शामिल')}</p></div>
    <div class="grid2"><label class="field">${L('Monthly (₹)', 'मासिक (₹)')}<input class="inp num" id="pr-${k}-m" data-in="console:price" data-k="${k}.m" value="${DATA.prices[k].m}"></label><label class="field">${L('Yearly (₹)', 'सालाना (₹)')}<input class="inp num" id="pr-${k}-y" data-in="console:price" data-k="${k}.y" value="${DATA.prices[k].y}"></label></div>
    <p class="small muted">${L('Clients on this plan', 'इस प्लान पर क्लाइंट')}: <b>${DATA.props.filter(x => x.plan === k).length}</b> · ${L('prices exclude 18% GST', '18% GST अलग')}</p></div>`).join('')}</div>
  <div class="card" style="margin-top:14px"><h3>${L('Trial rules', 'ट्रायल नियम')}</h3><ul class="list" style="margin-top:6px">
    <li>${ic('clock', 'sm')}${L(`Every new client gets ${TRIAL_DAYS} days free with everything.`, `हर नए क्लाइंट को ${TRIAL_DAYS} दिन सब कुछ फ़्री।`)}</li>
    <li>${ic('lock', 'sm')}${L('When the trial ends, the account becomes view-only: they can see and print everything, but cannot add or change anything.', 'ट्रायल ख़त्म होने पर सिर्फ़ देखना और प्रिंट।')}</li>
    <li>${ic('shield', 'sm')}${L('Nothing is deleted. When they buy a plan (or you activate it), everything becomes editable again instantly.', 'कुछ नहीं मिटता। प्लान लेते ही सब फिर से चालू।')}</li></ul></div>`;
}

function healthView(){
  return `<div class="card pad0"><table class="tbl"><thead><tr><th>${L('Client', 'क्लाइंट')}</th><th>${L('Runs on', 'कहाँ चलता है')}</th><th>${L('Last sync', 'आख़िरी सिंक')}</th><th>${L('Last backup', 'आख़िरी बैकअप')}</th><th>${L('Version', 'संस्करण')}</th><th>${t('Status')}</th></tr></thead><tbody>
  ${DATA.props.map(p => { const bad = /day/.test(p.lastSync); return `<tr><td><div class="row">${logoHTML(p, 28)}<b>${esc(p.n)}</b></div></td><td>${p.mode === 'local' ? `<span class="tag t-brand">${ic('server')}${L('Local server', 'लोकल सर्वर')}</span>` : `<span class="tag t-gray">${ic('cloud')}${L('Cloud', 'क्लाउड')}</span>`}</td>
    <td class="${bad ? 'status-due' : ''}">${esc(p.lastSync)}</td><td>${esc(p.backup)}</td><td class="num">${p.version}${p.version !== '0.1.0' ? ` <span class="tag t-amber">${L('update pending', 'अपडेट बाकी')}</span>` : ''}</td>
    <td>${bad ? `<span class="tag t-red">${ic('alert')}${L('Not synced for 3+ days: call the owner', '3+ दिन सिंक नहीं: मालिक को कॉल करें')}</span>` : `<span class="tag t-vac">${ic('check')}${L('Healthy', 'ठीक')}</span>`}</td></tr>`; }).join('')}</tbody></table></div>
  <p class="small muted" style="margin-top:10px">${L('Local (offline edition) servers back up to the cloud whenever they are online. An alert is raised if one has not synced for 3 days.', 'लोकल सर्वर ऑनलाइन होते ही बैकअप करते हैं। 3 दिन सिंक न हो तो अलर्ट।')}</p>`;
}

// Licence alerts: raised by the cloud at activation and renewal; offline PCs report tampering with their next renewal.
const LC_KIND = {
  reuse_attempt:   ['SERIOUS', 't-red',   a => L(`Key tried on a second computer <b>${esc(a.device)}</b> from ${esc(a.ip)}. It is active on ${esc(a.activeOn)}. Refused.`, `Key दूसरे कंप्यूटर <b>${esc(a.device)}</b> पर आज़माई गई। मना किया।`), L('Possible resale of the key. Call the owner.', 'Key बेची गई हो सकती है। मालिक को कॉल करें।')],
  revoked_key_used:['SERIOUS', 't-red',   a => L(`A revoked key was used on <b>${esc(a.device)}</b>.`, `बंद key <b>${esc(a.device)}</b> पर इस्तेमाल हुई।`), L('The PC was made view-only.', 'PC सिर्फ़ देखने लायक़ किया गया।')],
  renewal_rejected:['SERIOUS', 't-red',   a => L(`Renewal from <b>${esc(a.device)}</b> failed verification (copied install or faked computer id).`, `<b>${esc(a.device)}</b> से रिन्यूअल सत्यापित नहीं हुआ।`), L('Likely a cracked copy.', 'शायद क्रैक कॉपी।')],
  tamper_reported: ['SERIOUS', 't-red',   a => L(`<b>${esc(a.device)}</b> reported: ${a.what === 'licence_tampered' ? 'the licence file was edited' : a.what === 'clock_behind' ? 'the clock was set back' : a.what === 'app_modified' ? 'the program files were changed (cracked copy?)' : 'a licence from another PC'}. Genuine licence restored.`, `<b>${esc(a.device)}</b> ने छेड़छाड़ बताई। असली लाइसेंस वापस।`), L('Ask the owner who changed it.', 'मालिक से पूछें किसने बदला।')],
  unknown_key:     ['Check',   't-amber', a => L(`${a.tries} unknown keys tried from <b>${esc(a.ip)}</b> (${esc(a.device)}).`, `<b>${esc(a.ip)}</b> से ${a.tries} अनजान keys आज़माई गईं।`), L('Someone guessing keys. Blocked after 10 a minute.', 'कोई key अंदाज़ा लगा रहा है।')],
  clock_wrong:     ['Check',   't-amber', a => L(`PC clock was <b>${esc(a.pcTime)}</b> at renewal. Corrected from the server’s time.`, `रिन्यूअल पर PC की घड़ी <b>${esc(a.pcTime)}</b> थी। ठीक की गई।`), L('Usually a BIOS battery. New bills waited until it was fixed.', 'अक्सर BIOS बैटरी।')],
};
function licencesView(){
  const open = DATA.licenceAlerts.filter(a => a.status === 'open'), done = DATA.licenceAlerts.filter(a => a.status !== 'open');
  const serious = a => LC_KIND[a.kind][0] === 'SERIOUS';
  const row = a => { const p = a.prop && propById(a.prop), [, cls, what, hint] = LC_KIND[a.kind];
    return `<tr${a.status !== 'open' ? ' style="opacity:.55"' : ''}><td><span class="tag ${cls}">${ic(serious(a) ? 'alert' : 'clock')}${serious(a) ? L('Serious', 'गंभीर') : L('Check', 'देखें')}</span></td>
      <td>${p ? `<div class="row">${logoHTML(p, 28)}<b>${esc(p.n)}</b></div>${p.keyRevoked ? `<span class="tag t-red xs">${L('key revoked', 'key बंद')}</span>` : ''}` : `<span class="muted">${L('Unknown key', 'अनजान key')}</span>`}</td>
      <td>${what(a)}<span class="xs muted" style="display:block">${hint}</span></td><td class="small">${esc(a.when)}</td>
      <td style="white-space:nowrap">${a.status === 'open' ? `<button class="btn sm" data-act="console:lcack" data-id="${a.id}">${ic('check', 'sm')}${L('Handled', 'संभाला')}</button>` : `<span class="xs muted">${L('Handled', 'संभाला')}</span>`}
        ${p && serious(a) && !p.keyRevoked ? `<button class="btn sm" data-act="console:lcrevoke" data-id="${p.id}">${ic('lock', 'sm')}${L('Revoke key', 'Key बंद')}</button>` : ''}
        ${p && p.keyRevoked ? `<button class="btn sm primary" data-act="console:lcnewkey" data-id="${p.id}">${L('Issue new key', 'नई key')}</button>` : ''}</td></tr>`; };
  return `<div class="kpis">
    <div class="kpi"><span class="l"><i style="background:var(--red)"></i>${L('Serious, open', 'गंभीर, खुले')}</span><span class="v">${open.filter(serious).length}</span><span class="d muted">${L('key reuse, tampering, failed renewal', 'key दोबारा, छेड़छाड़')}</span></div>
    <div class="kpi"><span class="l"><i style="background:var(--amber)"></i>${L('To check', 'देखने को')}</span><span class="v">${open.filter(a => !serious(a)).length}</span><span class="d muted">${L('wrong clocks, key guessing', 'ग़लत घड़ी, key अंदाज़ा')}</span></div>
    <div class="kpi"><span class="l">${L('Offline licences', 'ऑफ़लाइन लाइसेंस')}</span><span class="v">${DATA.props.filter(p => p.mode === 'local').length}</span><span class="d muted">${L('each renews online, at least every 60 days', 'हर 60 दिन में रिन्यू')}</span></div>
  </div>
  <div class="card pad0" style="margin-top:14px"><table class="tbl"><thead><tr><th>${L('Level', 'स्तर')}</th><th>${L('Client', 'क्लाइंट')}</th><th>${L('What happened', 'क्या हुआ')}</th><th>${L('When', 'कब')}</th><th></th></tr></thead>
    <tbody>${[...open, ...done].map(row).join('') || `<tr><td colspan="5" class="muted">${L('No licence alerts', 'कोई अलर्ट नहीं')}</td></tr>`}</tbody></table></div>
  <p class="small muted" style="margin-top:10px">${L('Alerts from activation arrive instantly. An offline PC reports tampering it noticed the next time it is online (at least every 60 days); a PC that never comes back online stops working when its licence runs out.', 'एक्टिवेशन के अलर्ट तुरंत आते हैं। ऑफ़लाइन PC अगली बार ऑनलाइन होने पर बताता है।')}</p>`;
}
