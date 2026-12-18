'use strict';
/* Pahuna prototype v2: core (shell, i18n, state, overlays, calendar, charts helpers, print). */

/* ---------- icons ---------- */
const P = {
  check:'M5 12l5 5L20 7', user:'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  out:'M10 4H5v16h5M14 8l4 4-4 4M18 12H9', in:'M14 4h5v16h-5M9 8l4 4-4 4M13 12H3',
  clean:'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6',
  wrench:'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z',
  search:'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM21 21l-4.3-4.3', plus:'M12 5v14M5 12h14', minus:'M5 12h14', x:'M18 6L6 18M6 6l12 12',
  cloud:'M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 7.9z', server:'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01',
  qr:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2M14 18h2v2M18 18h2v2',
  clock:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2', alert:'M12 9v4M12 17h.01M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  print:'M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z',
  msg:'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z', home:'M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  bed:'M3 18V6M21 18v-5a3 3 0 0 0-3-3H3M3 14h18M7 10V8', users:'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 3.1a4 4 0 0 1 0 7.8M22 21a7 7 0 0 0-4-6.3',
  food:'M4 3v8a3 3 0 0 0 3 3v7M7 3v8M10 3v8M17 3c-2 0-3 3-3 7h3v11', receipt:'M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2zM9 8h6M9 12h6',
  cal:'M4 5h16v16H4zM4 10h16M9 3v4M15 3v4', chef:'M6 14h12v6H6zM6 14a4 4 0 0 1-1-7.9A5 5 0 0 1 12 3a5 5 0 0 1 7 3.1A4 4 0 0 1 18 14',
  chart:'M4 20V10M10 20V4M16 20v-7M22 20H2', settings:'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-1-3-2 .2-1.3-1.3.2-2-3-1-1 2h-1.8l-1-2-3 1 .2 2L5.3 7.2 3.3 7 2.3 10l2 1v1.8l-2 1 1 3 2-.2 1.3 1.3-.2 2 3 1 1-2h1.8l1 2 3-1-.2-2 1.3-1.3 2 .2 1-3-2-1z',
  shield:'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z', history:'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l4 2',
  undo:'M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3', rupee:'M6 4h12M6 9h12M14 20L7 13h3a4 4 0 0 0 0-9', idcard:'M3 5h18v14H3zM7 15a2 2 0 1 1 4 0M9 11a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM14 9h4M14 13h4',
  wifioff:'M2 2l20 20M8.5 16.4a5 5 0 0 1 7 0M5 12.9a10 10 0 0 1 5.2-2.7M19 12.9a10 10 0 0 0-2-1.6M2 8.8a15 15 0 0 1 4.2-2.6M22 8.8A15 15 0 0 0 10.7 5M12 20h.01',
  arrow:'M5 12h14M13 6l6 6-6 6', back:'M19 12H5M11 18l-6-6 6-6', left:'M15 18l-6-6 6-6', right:'M9 18l6-6-6-6', down:'M6 9l6 6 6-6',
  lock:'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4', key:'M15 7a4 4 0 1 1-3.9 5H3v3h3v3h3v-3h2.1A4 4 0 0 1 15 7z',
  download:'M12 3v12M7 10l5 5 5-5M4 21h16', mail:'M3 5h18v14H3zM3 6l9 7 9-7', table:'M3 4h18v16H3zM3 10h18M3 15h18M9 4v16',
  bag:'M5 8h14l-1 13H6zM9 8V6a3 3 0 0 1 6 0v2', bike:'M5 17a3 3 0 1 0 0-.01M19 17a3 3 0 1 0 0-.01M5 17l4-8h6l4 8M9 9l3 8', star:'M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z',
  menu:'M4 6h16M4 12h16M4 18h16', play:'M7 4l13 8-13 8z', eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', split:'M16 3h5v5M8 3H3v5M21 3l-7 7M3 3l7 7M12 14v7',
  copy:'M9 9h11v11H9zM5 15H4V4h11v1', report:'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7'
};
const ic = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[n] || ''}"/></svg>`;

/* ---------- i18n (prototype: key strings; product uses full i18next catalogues) ---------- */
const HI = {
  'Front desk':'फ्रंट डेस्क','Bookings':'बुकिंग','Housekeeping':'हाउसकीपिंग','Restaurant':'रेस्टोरेंट','Kitchen':'किचन','Billing':'बिलिंग','Admin panel':'एडमिन पैनल',
  'Hotel':'होटल','Money':'पैसा','Settings':'सेटिंग्स','Guests':'मेहमान','Registers':'रजिस्टर','Owner summary':'मालिक सारांश','Reports':'रिपोर्ट',
  'Ready':'तैयार','Occupied':'ठहरे हुए','Leaving today':'आज जा रहे हैं','Arriving today':'आज आ रहे हैं','Needs cleaning':'सफ़ाई बाकी','Out of order':'बंद',
  'Free tonight':'आज रात खाली','All rooms':'सभी कमरे','Floor':'मंज़िल','Walk-in':'वॉक-इन','New booking':'नई बुकिंग','Search':'खोजें',
  'Check in':'चेक-इन करें','Check out':'चेक-आउट करें','Mark clean':'साफ़ हो गया','Business date':'कारोबारी तारीख','Online':'ऑनलाइन',
  'Today':'आज','Yesterday':'कल (बीता)','Tomorrow':'कल (आने वाला)','Pick a date':'तारीख चुनें','days':'दिन',
  'Cleaning now':'अभी सफ़ाई','After checkout':'चेक-आउट के बाद','Assigned':'सौंपा गया','Unassigned':'किसी को नहीं','Assign':'सौंपें',
  'Print':'प्रिंट','Close':'बंद करें','Undo':'वापस लें','Cancel':'रद्द करें','Save':'सेव करें',
  'Dine-in':'डाइन-इन','Takeaway':'टेकअवे','Delivery':'डिलीवरी','Room service':'रूम सर्विस','Settle':'भुगतान लें','Bill':'बिल','Send KOT':'KOT भेजें',
  'Cash':'नकद','Card':'कार्ड','UPI':'UPI','Due':'उधार','Post to room':'कमरे में जोड़ें','Split':'बाँटें',
  "Today's arrivals":'आज के आगमन',"Today's departures":'आज के प्रस्थान','Tonight':'आज रात','occupancy':'ऑक्यूपेंसी',
  'Total sales':'कुल बिक्री','Room revenue':'कमरों की आय','Restaurant sales':'रेस्टोरेंट बिक्री','GST collected':'GST वसूला','Bills':'बिल','To collect':'वसूली बाकी',
  'Guest':'मेहमान','Room':'कमरा','Table':'टेबल','Amount':'राशि','Status':'स्थिति','Paid':'भुगतान हुआ','Mode':'तरीका'
};
const t = (s, v) => { let o = (S.lang === 'hi' && HI[s]) || s; if (v) for (const k in v) o = o.replaceAll('{' + k + '}', v[k]); return o; };
const L = (en, hi) => S.lang === 'hi' ? hi : en;

/* ---------- utils ---------- */
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const inr = new Intl.NumberFormat('en-IN', {style:'currency', currency:'INR', maximumFractionDigits:0});
const inr2 = new Intl.NumberFormat('en-IN', {style:'currency', currency:'INR', minimumFractionDigits:2});
const kfmt = v => v >= 1e5 ? '₹' + (v / 1e5).toFixed(v >= 1e6 ? 0 : 1) + 'L' : v >= 1000 ? '₹' + Math.round(v / 1000) + 'k' : '₹' + v;
const sum = (a, f = x => x) => a.reduce((s, x) => s + f(x), 0);
function mulberry(a){ return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t2 = Math.imul(a ^ a >>> 15, 1 | a); t2 = t2 + Math.imul(t2 ^ t2 >>> 7, 61 | t2) ^ t2; return ((t2 ^ t2 >>> 14) >>> 0) / 4294967296; }; }

/* Day index 0 = business date. */
const BIZ = new Date(2026, 9, 30);
const dateOf = i => new Date(BIZ.getFullYear(), BIZ.getMonth(), BIZ.getDate() + i);
const idxOf = d => Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - BIZ) / 864e5);
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const MON_HI = ['जन','फ़र','मार्च','अप्रै','मई','जून','जुला','अग','सित','अक्टू','नव','दिस'];
const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const DOW_HI = ['रवि','सोम','मंगल','बुध','गुरु','शुक्र','शनि'];
const mon = m => S.lang === 'hi' ? MON_HI[m] : MON[m];
const dow = d => S.lang === 'hi' ? DOW_HI[d] : DOW[d];
const fDay = i => { const d = dateOf(i); return `${d.getDate()} ${mon(d.getMonth())}`; };
const fLong = i => { const d = dateOf(i); return `${dow(d.getDay())}, ${d.getDate()} ${mon(d.getMonth())} ${d.getFullYear()}`; };
const fNum = i => { const d = dateOf(i); return `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`; };
const minsAgo = ts => Math.max(0, Math.floor((Date.now() - ts) / 60000));
const clock = ts => new Date(ts).toTimeString().slice(0, 5);

/* ---------- state ---------- */
const S = {route:'desk', lang:'en', mode:'cloud', offline:false, collapsed:false, modal:null, drawer:null, pop:null, sheet:null, printable:null, role:'owner', support:null, user:null, pcClock:'ok'};
const MODS = {};
const register = (name, mod) => { MODS[name] = mod; };

/* ---------- subscription: which modules a property has ---------- */
const PLANS = {
  rooms:{n:'Rooms', hi:'कमरे', desc:['Front desk, bookings, housekeeping', 'फ्रंट डेस्क, बुकिंग, हाउसकीपिंग']},
  rest:{n:'Restaurant', hi:'रेस्टोरेंट', desc:['Restaurant POS and kitchen display', 'रेस्टोरेंट POS और किचन डिस्प्ले']},
  both:{n:'Rooms + Restaurant', hi:'कमरे + रेस्टोरेंट', desc:['Everything', 'सब कुछ']}
};
const ROUTE_MOD = {desk:'rooms', bookings:'rooms', hk:'rooms', guests:'rooms', registers:'rooms', pos:'rest', kds:'rest', staffapp:'rooms'}; // billing, owner, reports + admin are in every plan
const has = mod => !mod || HOTEL.plan === 'both' || HOTEL.plan === mod;
// Cynatech staff work in the console. "Open as client" starts a support session that shows the client's own app.
const inConsole = () => S.role === 'cynatech' && !S.support;
const routeOpen = r => r === 'console' ? inConsole() : !inConsole() && has(ROUTE_MOD[r]) && roleAllows(r);
// After the 7-day trial (or when suspended) everything is view-only. Data is never deleted.
const readOnly = () => !inConsole() && ['expired', 'suspended'].includes(HOTEL.status);
const TRIAL_DAYS = 7;

/* ---------- people: what each role can open (set by the client's owner in Admin → Staff & access) ---------- */
const ROLES = {
  owner:{n:['Owner', 'मालिक'], routes:null, how:'web'},
  manager:{n:['Manager', 'मैनेजर'], routes:['desk','bookings','hk','guests','registers','pos','kds','billing','owner','reports'], how:'web'},
  frontdesk:{n:['Front desk', 'फ्रंट डेस्क'], routes:['desk','bookings','hk','guests','registers','billing'], how:'web'},
  captain:{n:['Captain / waiter', 'कैप्टन / वेटर'], routes:['pos','kds'], how:'web'},
  kitchen:{n:['Kitchen', 'किचन'], routes:['kds'], how:'web'},
  hksup:{n:['Housekeeping supervisor', 'हाउसकीपिंग सुपरवाइज़र'], routes:['hk'], how:'web'},
  housekeeper:{n:['Housekeeping', 'हाउसकीपिंग'], routes:['staffapp'], how:'app'}
};
const ownerUser = (p = HOTEL) => ({id:'owner', n:(p.contact || 'Owner').split(' · ')[0], role:'owner', mobile:p.mobile, email:p.email, status:'active', pin:true, c:'#4A40C9'});
const me = () => S.user || ownerUser();
// Cynatech support sessions see everything the owner sees.
const roleAllows = r => { if (S.role === 'cynatech' || r === 'console') return r !== 'staffapp'; const R = ROLES[me().role]; return R.routes ? R.routes.includes(r) : r !== 'staffapp'; };
const HOME_ORDER = ['desk', 'pos', 'hk', 'kds', 'billing', 'admin', 'staffapp'];
const homeRoute = () => HOME_ORDER.find(r => MODS[r] && routeOpen(r)) || 'billing';

/* ---------- offline edition: activation keys (PHN-XXXX-XXXX-XXXX-XXXX, last character is a checksum) ---------- */
const KEY_AB = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I, so keys can be read out on the phone
const keyCheck = body => KEY_AB[[...body].reduce((a, c, i) => a + (i + 1) * KEY_AB.indexOf(c), 0) % 32];
// Demo only: real keys are random, issued and stored by the Cynatech server.
const makeKey = seed => { let x = [...seed].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 7), b = ''; for (let i = 0; i < 15; i++) { x = (Math.imul(x, 1103515245) + 12345) >>> 0; b += KEY_AB[(x >>> 16) % 32]; } const k = b + keyCheck(b); return 'PHN-' + k.match(/.{4}/g).join('-'); };
const keyBody = k => k.toUpperCase().replace(/^PHN-?/, '').replace(/[^A-Z0-9]/g, '');
const keyValid = k => { const b = keyBody(k); return b.length === 16 && [...b].every(c => KEY_AB.includes(c)) && keyCheck(b.slice(0, 15)) === b[15]; };
const fmtKey = b => b ? 'PHN-' + b.match(/.{1,4}/g).join('-') : '';
// Client web addresses: <slug>.cynatech.in
const RESERVED_SLUGS = ['admin', 'www', 'api', 'app', 'console', 'mail', 'help', 'status', 'cdn', 'pahuna', 'demo', 'docs', 'support', 'blog', 'shop', 'portal', 'login', 'billing', 'dev', 'staging', 'test', 'beta', 'ftp', 'smtp', 'imap', 'pop', 'webmail', 'vpn', 'ns1', 'ns2', 'tally', 'cloud', 'static', 'assets', 'media', 'files', 'download', 'downloads', 'update', 'updates'];
const slugOk = s => /^[a-z0-9](?:[a-z0-9-]{1,28}[a-z0-9])$/.test(s) && !RESERVED_SLUGS.includes(s);
const siteOf = (p = HOTEL) => `${p.slug || 'yourhotel'}.cynatech.in`;
const mobileOk = m => /^[6-9]\d{9}$/.test(m);
const emailOk = e => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e);
const fmtMobile = d => d.length > 5 ? d.slice(0, 5) + ' ' + d.slice(5) : d;
// Same rule as the product (packages/domain/validation.ts): digits only, at most 10; a pasted +91 or 0 is dropped.
const typeMobile = raw => { let d = String(raw).replace(/\D/g, ''); if (d.length > 10 && d.startsWith('91')) d = d.slice(2); return d.replace(/^0+/, '').slice(0, 10); };
const mobileErr = d => !d || d.length < 10 ? '' : mobileOk(d) ? '' : L('A mobile number starts with 6, 7, 8 or 9.', 'मोबाइल नंबर 6, 7, 8 या 9 से शुरू होता है।');
/** Keep a phone box to 10 digits as someone types or pastes; returns the digits. */
function mobileInput(el){ const d = typeMobile(el.value); const f = fmtMobile(d); if (el.value !== f) el.value = f; return d; }
// Status label + renewal text, shared by the client admin panel and the Cynatech console.
const statusTag = p => p.status === 'active' ? `<span class="tag t-vac">${L('Active', 'सक्रिय')}</span>`
  : p.status === 'trial' ? `<span class="tag t-amber">${L(`Trial · ${p.trialEnd} days left`, `ट्रायल · ${p.trialEnd} दिन`)}</span>`
  : p.status === 'expired' ? `<span class="tag t-red">${ic('lock')}${L('Trial ended · view-only', 'ट्रायल ख़त्म · सिर्फ़ देखना')}</span>`
  : `<span class="tag t-red">${L('Suspended', 'निलंबित')}</span>`;
const renewText = p => p.status === 'trial' ? L(`Trial ends ${fDay(p.trialEnd)}`, `ट्रायल ${fDay(p.trialEnd)} तक`) : p.status === 'expired' ? L(`Trial ended ${fDay(p.trialEnd)}`, `ट्रायल ${fDay(p.trialEnd)} को ख़त्म`) : esc(p.renews);
const WRITE_ACTS = new Set(['desk:walkin','desk:checkin','desk:checkout','desk:docheckout','desk:do','desk:clean','desk:assign','desk:assignpop','desk:backin',
  'bookings:cell','bookings:new','bookings:nbsave','bookings:confirm','bookings:checkin','bookings:cancel',
  'hk:start','hk:done','hk:ok','hk:assign','hk:assignpop','hk:auto','pos:neworder','pos:add','pos:inc','pos:dec','pos:kot','pos:bill','pos:settle','pos:dosettle','pos:mod','pos:modpop','pos:disc','pos:discpop','pos:void',
  'kds:item','kds:bump','admin:addstaff','admin:savestaff','admin:remove','admin:doremove','admin:restore','admin:resetpw','admin:save','admin:setpin','admin:addrooms','admin:delroom','admin:undo','admin:golive','doc:credit']);
const WRITE_INPUTS = new Set(['admin:checkout','admin:rate','pos:avail','pos:cust']);
const initials = name => (name || '?').split(/\s+/).filter(w => !/^(hotel|the|and|&)$/i.test(w)).slice(0, 2).map(w => w[0]).join('').toUpperCase() || name[0].toUpperCase();
const logoHTML = (p, size = 34) => p.logo ? `<span class="logo" style="width:${size}px;height:${size}px"><img src="${p.logo}" alt=""></span>` : `<span class="logo" style="width:${size}px;height:${size}px;font-size:${Math.round(size * .42)}px">${esc(initials(p.n))}</span>`;

/* Pahuna brand family (design/brand/tibari-lamp.html):
   main mark = Tibari façade (Garhwali/Kumaoni three-arch window) with the doorway lamp lit in the middle arch;
   monogram  = Doorway P with a tibari arch, for app icons, tabs and notifications. */
const MARK_LAMP = 'M27.6 21.2C29.4 23.4 29.5 25 29.3 26a2.3 2.3 0 0 1-4.6-.2c.1-1.6 1.7-2.7 2.9-4.6z M23.9 28.8h6.2a3.1 1.7 0 0 1-6.2 0z';
const TIB_ARCH = x => `M${x} 41V29.2a2.3 2.3 0 0 1 2.1-2.3a1.75 1.75 0 0 1 2.8 0a2.3 2.3 0 0 1 2.1 2.3V41z`;
const pahunaMark = (size = 34, u = 'pm', t = 'dark') => { const ink = t === 'dark' ? '#E9E6FF' : '#1B1F4B', roof = t === 'dark' ? '#8F86FF' : '#5046E4';
  return `<svg class="pmark" width="${size}" height="${size}" viewBox="0 0 48 48" aria-hidden="true"><defs><radialGradient id="${u}g" cx="24" cy="36" r="7" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#FFC567" stop-opacity=".95"/><stop offset="1" stop-color="#FFB547" stop-opacity="0"/></radialGradient></defs>`
    + `<path d="M3.5 17.5 10.5 9h27l7 8.5z" fill="${roof}" stroke="${roof}" stroke-width="1" stroke-linejoin="round"/><path fill="${ink}" fill-rule="evenodd" d="M7 20h34v21H7z ${TIB_ARCH(10)} ${TIB_ARCH(20.5)} ${TIB_ARCH(31)}"/>`
    + `<path d="${TIB_ARCH(20.5)}" fill="#0B0D1F"/><path d="${TIB_ARCH(20.5)}" fill="url(#${u}g)" opacity=".55"/><path transform="translate(24 35) scale(.8) translate(-27 -25.4)" fill="#FFB547" d="${MARK_LAMP}"/></svg>`; };
const pahunaIcon = (size = 34, u = 'pi') => `<svg class="picon" width="${size}" height="${size}" viewBox="0 0 48 48" aria-hidden="true"><defs><linearGradient id="${u}g" x1="12" y1="6" x2="40" y2="44" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#B9B3FF"/><stop offset=".55" stop-color="#7C6FFF"/><stop offset="1" stop-color="#5046E4"/></linearGradient></defs><rect width="48" height="48" rx="11" fill="#0B0D1F"/><g transform="translate(6 6) scale(.75)"><path fill="url(#${u}g)" stroke="url(#${u}g)" stroke-width="1.4" stroke-linejoin="round" fill-rule="evenodd" d="M13 7h14a15 15 0 0 1 0 30h-5v5h-9z M22 31V21.6a2.9 2.9 0 0 1 2.6-2.9a2.3 2.3 0 0 1 4.8 0a2.9 2.9 0 0 1 2.6 2.9V31z"/><path fill="#FFB547" d="${MARK_LAMP}"/></g></svg>`;

/* ---------- shell ---------- */
const NAV = [
  ['Hotel', [['desk','Front desk','bed'],['bookings','Bookings','cal'],['hk','Housekeeping','clean'],['guests','Guests','users'],['registers','Registers','idcard']]],
  ['Restaurant', [['pos','Restaurant','food'],['kds','Kitchen','chef']]],
  ['Money', [['billing','Billing','chart'],['owner','Owner summary','home'],['reports','Reports','report']]],
  ['Settings', [['admin','Admin panel','settings']]]
];
function renderShell(){
  if (inConsole()) { renderConsoleShell(); return; }
  const badge = r => { if (!routeOpen(r)) return ic('lock', 'sm').replace('class="ic sm"', 'class="ic sm lockic"'); const n = MODS[r]?.badge?.(); return n ? `<span class="cnt ${MODS[r].hot ? 'hot' : ''}">${n}</span>` : ''; };
  const nav = NAV.map(([h, items]) => [h, items.filter(([r]) => roleAllows(r))]).filter(([, items]) => items.length);
  const u = me(), counter = ['owner', 'manager', 'frontdesk', 'captain'].includes(u.role);
  const conn = S.mode === 'local'
    ? `<div class="conn ${S.offline ? 'off' : ''}">${ic('server', 'sm')}<span>${L('Local server', 'लोकल सर्वर')} · ${S.offline ? L('backup 26 h ago', 'बैकअप 26 घं पहले') : L('backed up 2 min ago', 'बैकअप 2 मिनट पहले')}</span><i class="dot"></i></div>`
    : `<div class="conn ${S.offline ? 'off' : ''}">${ic(S.offline ? 'wifioff' : 'cloud', 'sm')}<span>${S.offline ? L('Offline, saving locally', 'ऑफ़लाइन, सेव हो रहा है') : t('Online')}</span><i class="dot"></i></div>`;
  $('#side').innerHTML = `
    <div class="brand">${logoHTML(HOTEL)}<div><b class="ellip" style="max-width:160px">${esc(HOTEL.n)}</b><small>${esc(HOTEL.city)} · ${L(PLANS[HOTEL.plan].n, PLANS[HOTEL.plan].hi)}</small></div></div>
    ${nav.map(([h, items]) => `<div class="nav-h">${t(h)}</div><nav class="nav">${items.map(([r, l, i]) => `<a href="#${r}" class="${routeOpen(r) ? '' : 'locked'}" ${S.route === r ? 'aria-current="page"' : ''} title="${routeOpen(r) ? t(l) : L('Not in your plan', 'आपके प्लान में नहीं')}">${ic(i)}<span>${t(l)}</span>${badge(r)}</a>`).join('')}</nav>`).join('')}
    <div class="poweredby">${pahunaMark(14, 'pb')}<span class="pb-t"><span>${L('Powered by <b>Pahuna</b>', '<b>Pahuna</b> द्वारा संचालित')}</span> <span>· Cynatech</span></span></div>
    <div class="side-foot">${conn}
      <div class="lang" role="group" aria-label="Language"><button data-act="lang" data-v="en" aria-pressed="${S.lang === 'en'}">EN</button><button data-act="lang" data-v="hi" aria-pressed="${S.lang === 'hi'}">हिंदी</button></div>
      ${S.role === 'cynatech' ? `<button class="me" data-act="soon"><span class="avatar cyna">C</span><span>Cynatech admin<small>${L('Support access · logged', 'सपोर्ट एक्सेस · दर्ज')}</small></span></button>` : `<button class="me" data-act="${counter ? 'switchuser' : 'soon'}" title="${counter ? L('Switch user with PIN', 'PIN से यूज़र बदलें') : ''}"><span class="avatar" style="background:${u.c}">${initials(u.n)}</span><span>${esc(u.n)}<small>${L(...ROLES[u.role].n)}${counter ? ' · ' + L('switch with PIN', 'PIN से बदलें') : ''}</small></span></button>`}
      <button class="signout" data-act="signout">${ic('out', 'sm')}<span>${L('Sign out', 'साइन आउट')}</span></button>
    </div>`;
  const m = MODS[S.route];
  $('#topbar').innerHTML = `<button class="btn ghost icon" data-act="collapse" aria-label="${L('Menu', 'मेन्यू')}" aria-expanded="${phone() ? S.mnav : !S.collapsed}">${ic('menu')}</button>
    <h1>${esc(m?.title?.() || '')}</h1><span class="grow"></span>
    <div class="gsearch" data-act="soon">${ic('search', 'sm')}<span>${L('Search guest, room, bill…', 'मेहमान, कमरा, बिल खोजें…')}</span><span class="kbd">Ctrl K</span></div>
    <span class="bizdate">${t('Business date')}: <b>${fLong(0)}</b></span>`;
  $('#banner').innerHTML = bannerHTML();
  $('#app').className = 'shell' + (S.collapsed ? ' collapsed' : '') + (S.mnav ? ' mnav' : '') + (S.route === 'staffapp' ? ' appmode' : '');
  // Phone: the menu slides in over the page, with a dim backdrop that closes it.
  let back = $('#mnav-back');
  if (!back) { back = document.createElement('div'); back.id = 'mnav-back'; back.className = 'mnav-back'; back.dataset.act = 'mnavclose'; document.body.append(back); }
  back.hidden = !S.mnav;
}
/** Phone width: the side menu is a bar at the bottom, and ☰ opens the full menu as a panel. */
const phone = () => matchMedia('(max-width:640px)').matches;
function bannerHTML(){
  const b = [];
  if (S.support) b.push(`<div class="banner" style="background:var(--arr-soft)">${ic('eye')}<span class="grow">${L(`<b>Support view</b> of ${esc(HOTEL.n)}. Everything you do here is recorded in their audit log.`, `${esc(HOTEL.n)} का <b>सपोर्ट व्यू</b>। सब कुछ उनके ऑडिट लॉग में दर्ज होता है।`)}</span><button class="btn sm" data-act="exitsupport">${ic('back', 'sm')}${L('Back to Cynatech console', 'Cynatech कंसोल पर वापस')}</button></div>`);
  if (HOTEL.status === 'expired') b.push(`<div class="banner" style="background:var(--red-soft)">${ic('lock')}<span class="grow">${L(`<b>Your ${TRIAL_DAYS}-day free trial has ended.</b> Everything is view-only and printing still works. Your data is safe: choose a plan and you continue exactly where you left off.`, `<b>${TRIAL_DAYS} दिन का फ़्री ट्रायल ख़त्म।</b> सब कुछ सिर्फ़ देखने के लिए है। आपका डेटा सुरक्षित है: प्लान लें और वहीं से जारी रखें।`)}</span><button class="btn sm primary" data-act="buyplan">${L('Choose a plan', 'प्लान चुनें')}</button></div>`);
  else if (HOTEL.status === 'suspended') b.push(`<div class="banner" style="background:var(--red-soft)">${ic('lock')}<span class="grow">${L('<b>Account paused.</b> Everything is view-only. Please contact Cynatech.', '<b>खाता रुका हुआ है।</b> सिर्फ़ देख सकते हैं। Cynatech से संपर्क करें।')}</span></div>`);
  else if (HOTEL.status === 'trial') b.push(`<div class="banner local">${ic('clock')}<span class="grow">${L(`<b>Free trial: ${HOTEL.trialEnd} day${HOTEL.trialEnd === 1 ? '' : 's'} left</b> (ends ${fDay(HOTEL.trialEnd)}). Everything is included while you try it.`, `<b>फ़्री ट्रायल: ${HOTEL.trialEnd} दिन बाकी</b> (${fDay(HOTEL.trialEnd)} तक)।`)}</span><button class="btn sm" data-act="buyplan">${L('Choose a plan', 'प्लान चुनें')}</button></div>`);
  if (S.offline && S.mode === 'cloud') b.push(`<div class="banner offline">${ic('wifioff')}<span>${L('Internet is down. Everything you do is saved and will sync automatically.', 'इंटरनेट बंद है। सब सेव हो रहा है और अपने आप सिंक होगा।')}</span></div>`);
  return b.join('');
}
/* Cynatech's own admin app: no hotel modules, only client management. */
const CONSOLE_NAV = [['overview', 'Overview', 'अवलोकन', 'chart'], ['clients', 'Clients', 'क्लाइंट', 'users'], ['requests', 'Requests', 'अनुरोध', 'msg'], ['plans', 'Plans & pricing', 'प्लान और कीमत', 'rupee'], ['health', 'System health', 'सिस्टम स्वास्थ्य', 'server'], ['licences', 'Licence alerts', 'लाइसेंस अलर्ट', 'shield']];
const consoleTab = () => location.hash.split('/')[1] || 'overview';
function renderConsoleShell(){
  const badge = k => { const n = k === 'requests' ? DATA.requests.filter(q => q.status === 'open').length : k === 'health' ? DATA.props.filter(p => /day/.test(p.lastSync)).length : k === 'clients' ? DATA.props.filter(p => p.status === 'trial' || p.status === 'expired').length : k === 'licences' ? DATA.licenceAlerts.filter(a => a.status === 'open').length : 0; return n ? `<span class="cnt ${k === 'health' || k === 'licences' ? 'hot' : ''}">${n}</span>` : ''; };
  $('#side').innerHTML = `<div class="brand"><span class="pm-logo">${pahunaIcon(34, 'cs')}</span><div><b>Pahuna Admin</b><small>Cynatech · ${L('internal', 'आंतरिक')}</small></div></div>
    <div class="nav-h">${L('Manage', 'प्रबंधन')}</div><nav class="nav">${CONSOLE_NAV.map(([k, en, hi, i]) => `<a href="#console/${k}" ${consoleTab() === k ? 'aria-current="page"' : ''}>${ic(i)}<span>${L(en, hi)}</span>${badge(k)}</a>`).join('')}</nav>
    <div class="side-foot"><div class="lang" role="group" aria-label="Language"><button data-act="lang" data-v="en" aria-pressed="${S.lang === 'en'}">EN</button><button data-act="lang" data-v="hi" aria-pressed="${S.lang === 'hi'}">हिंदी</button></div>
      <button class="me" data-act="soon"><span class="avatar cyna">C</span><span>Cynatech admin<small>${L('Staff account', 'स्टाफ़ खाता')}</small></span></button>
      <button class="signout" data-act="signout">${ic('out', 'sm')}<span>${L('Sign out', 'साइन आउट')}</span></button></div>`;
  $('#topbar').innerHTML = `<button class="btn ghost icon" data-act="collapse" aria-label="Collapse menu">${ic('menu')}</button><h1>${esc(L(...CONSOLE_NAV.find(x => x[0] === consoleTab())?.slice(1, 3) || ['Overview', 'अवलोकन']))}</h1><span class="grow"></span><span class="bizdate">${fLong(0)}</span>`;
  $('#banner').innerHTML = '';
  $('#app').className = 'shell' + (S.collapsed ? ' collapsed' : '');
}
/* White label add-on (D-122): the client's own name, colour and logo instead of Pahuna's. In the demo, a swatch re-tints
   the whole app so the visitor sees it in "their" colour; the button asks Cynatech for the best price. */
const WL_SWATCHES = [['#5046E4', 'Pahuna'], ['#0F766E', 'Teal'], ['#B45309', 'Saffron'], ['#BE185D', 'Rose'], ['#1D4ED8', 'Royal blue'], ['#7C2D12', 'Walnut']];
let WL_PICK = '#5046E4';
const wlAskUrl = () => (location.pathname.startsWith('/demo/') ? '/' : 'https://pahuna.cynatech.in/') + '?addon=whitelabel#enquire';
function wlTry(c){
  WL_PICK = c;
  const r = document.documentElement.style, dark = document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
  if (c === '#5046E4') { for (const k of ['--brand', '--brand-600', '--brand-soft', '--grad']) r.removeProperty(k); return; }
  const b = dark ? `color-mix(in srgb, ${c} 55%, white)` : c;
  r.setProperty('--brand', b); r.setProperty('--brand-600', `color-mix(in srgb, ${b} 82%, ${dark ? 'white' : 'black'})`);
  r.setProperty('--brand-soft', `color-mix(in srgb, ${c} ${dark ? 28 : 12}%, var(--surface))`);
  r.setProperty('--grad', `linear-gradient(135deg, ${b} 0%, color-mix(in srgb, ${b} 70%, #0891B2) 120%)`);
}
function whiteLabelCard(compact = false){
  const pros = [
    L('Your hotel’s name and logo on the sign-in page, every screen and the browser tab', 'साइन-इन पेज, हर स्क्रीन और ब्राउज़र टैब पर आपके होटल का नाम और लोगो'),
    L('Your brand colour across the app, checked to stay readable in light and dark', 'पूरे ऐप में आपका ब्रांड रंग, लाइट और डार्क दोनों में पढ़ने लायक'),
    L('Bills and invoice e-mails carry only your brand', 'बिल और इनवॉइस ई-मेल पर सिर्फ़ आपका ब्रांड'),
    L('Works on the offline PC too; Cynatech sets it up for you', 'ऑफ़लाइन PC पर भी; सेट-अप Cynatech करता है'),
    L('Optional: your own web address, e.g. app.yourhotel.in', 'चाहें तो अपना वेब पता, जैसे app.yourhotel.in')];
  return `<div class="card wl-card"${compact ? ' style="margin-top:4px"' : ' style="margin-bottom:16px"'}>
    <div class="row wrap" style="gap:12px;align-items:flex-start"><span class="wl-badge">${ic('star', 'sm')}${L('Add-on', 'ऐड-ऑन')}</span>
      <div class="grow" style="min-width:220px"><h3 style="font-size:17px">${L('White label: Pahuna in your own brand', 'व्हाइट लेबल: Pahuna आपके अपने ब्रांड में')}</h3>
      <p class="small muted">${L('Guests and staff see your hotel’s software, not ours.', 'मेहमान और स्टाफ़ आपके होटल का सॉफ़्टवेयर देखते हैं, हमारा नहीं।')}</p></div></div>
    ${compact ? '' : `<ul class="wl-pros">${pros.map(p => `<li>${ic('check', 'sm')}<span>${p}</span></li>`).join('')}</ul>`}
    <div class="wl-try"><span class="small"><b>${L('Try it now:', 'अभी आज़माएँ:')}</b> ${L('pick a colour', 'रंग चुनें')}</span>
      <span class="wl-sw" role="group" aria-label="${L('Brand colour', 'ब्रांड रंग')}">${WL_SWATCHES.map(([c, n]) => `<button class="wl-dot" data-act="wltry" data-v="${c}" style="--c:${c}" aria-label="${n}" aria-pressed="${WL_PICK === c}"></button>`).join('')}</span></div>
    <a class="btn primary lg wl-cta" href="${wlAskUrl()}" target="_top">${ic('rupee')}${L('Get the best price from Cynatech', 'Cynatech से सबसे अच्छी कीमत पाएँ')} ${ic('arrow')}</a>
  </div>`;
}
/* Client buys a plan: in the product this activates automatically when the payment confirms. */
const BUY = {plan:'both', period:'monthly', step:'choose'};
const planPrice = (plan, period) => period === 'yearly' ? DATA.prices[plan].y : DATA.prices[plan].m;
function openBuyPlan(){
  BUY.plan = HOTEL.plan; BUY.period = HOTEL.billing || 'monthly'; BUY.step = 'choose';
  openModal(() => {
    const amt = planPrice(BUY.plan, BUY.period), gst = Math.round(amt * .18), tot = amt + gst;
    if (BUY.step === 'pay') return `<div class="mh"><h2 class="grow">${L('Pay for your plan', 'प्लान का भुगतान')}</h2><button class="btn ghost icon" data-act="close">${ic('x')}</button></div>
      <div class="mb"><div class="upi" style="margin:0">${fakeQr(41)}<div><b class="num" style="font-size:24px">${inr.format(tot)}</b><p class="small">${L(PLANS[BUY.plan].n, PLANS[BUY.plan].hi)} · ${BUY.period === 'yearly' ? L('1 year', '1 साल') : L('1 month', '1 महीना')} · ${inr.format(amt)} + 18% GST</p><p class="xs muted">${L('Pay to', 'भुगतान करें')}: cynatech@okhdfc · ${L('GST invoice from Cynatech is emailed to you', 'Cynatech का GST इनवॉइस ईमेल होगा')}</p></div></div>
      <div class="note info" style="margin-top:12px">${ic('shield')}<span>${L('As soon as the payment is confirmed, your plan switches on automatically and everything you entered during the trial is back, editable.', 'भुगतान होते ही प्लान अपने आप चालू होगा और ट्रायल का सारा डेटा वापस मिलेगा।')}</span></div></div>
      <div class="mf"><button class="btn" data-act="buystep" data-v="choose">${ic('back')}${L('Back', 'पीछे')}</button><span class="grow"></span><button class="btn primary lg" data-act="buypaid">${ic('check')}${L('Payment received (demo)', 'भुगतान हो गया (डेमो)')}</button></div>`;
    return `<div class="mh"><div class="grow"><h2>${L('Choose a plan', 'प्लान चुनें')}</h2><div class="muted small">${L('Per property, + 18% GST. The price doesn’t change with the number of rooms.', 'हर प्रॉपर्टी के लिए, + 18% GST। कमरों की संख्या से कीमत नहीं बदलती।')}</div></div><button class="btn ghost icon" data-act="close">${ic('x')}</button></div>
      <div class="mb stack"><div class="seg" style="align-self:flex-start"><button data-act="buyperiod" data-v="monthly" aria-pressed="${BUY.period === 'monthly'}">${L('Monthly', 'मासिक')}</button><button data-act="buyperiod" data-v="yearly" aria-pressed="${BUY.period === 'yearly'}">${(f => f > 0 ? L(`Yearly · ${f} months free`, `सालाना · ${f} महीने फ़्री`) : L('Yearly', 'सालाना'))(12 - Math.round(DATA.prices[BUY.plan].y / DATA.prices[BUY.plan].m))}</button></div>
      <div class="paymodes">${Object.entries(PLANS).map(([k, p]) => `<button class="pm" data-act="buypick" data-v="${k}" aria-pressed="${BUY.plan === k}"><b>${L(p.n, p.hi)}</b><span>${L(...p.desc)}</span><b class="num" style="margin-top:6px;font-size:18px">${inr.format(planPrice(k, BUY.period))}<span class="muted" style="font-size:12px;font-weight:500"> / ${BUY.period === 'yearly' ? L('year', 'साल') : L('month', 'महीना')}</span></b></button>`).join('')}</div>
      ${HOTEL.plan !== BUY.plan && !(BUY.plan === 'both') ? `<div class="note warn">${ic('alert')}<span>${L(`Your trial used ${PLANS[HOTEL.plan].n}. With ${PLANS[BUY.plan].n} the other modules are greyed out, but their data is kept.`, 'दूसरे मॉड्यूल ग्रे होंगे, डेटा सुरक्षित रहेगा।')}</span></div>` : ''}
      <div class="sum-line"><span>${L(PLANS[BUY.plan].n, PLANS[BUY.plan].hi)}</span><span class="num">${inr.format(amt)}</span></div><div class="sum-line"><span>GST 18%</span><span class="num">${inr.format(gst)}</span></div><div class="sum-line tot"><span>${L('Total', 'कुल')}</span><span class="num">${inr.format(tot)}</span></div>${whiteLabelCard(true)}</div>
      <div class="mf"><span class="grow"></span><button class="btn" data-act="close">${t('Cancel')}</button><button class="btn primary lg" data-act="buystep" data-v="pay">${L('Continue to payment', 'भुगतान पर जाएँ')} ${ic('arrow')}</button></div>`;
  });
}
function activatePlan(p, plan, period){
  Object.assign(p, {plan, status:'active', trialEnd:null, billing:period, renews: fLong(period === 'yearly' ? 365 : 30)});
}

/* ---------- render loop (keeps focus + scroll) ---------- */
function render(){
  if (S.route === 'login') { renderLogin(); renderOverlays(); return; }
  const a = document.activeElement, fid = a && a.id, sel = a && 'selectionStart' in a ? [a.selectionStart, a.selectionEnd] : null;
  const scrolls = $$('[data-scroll]').map(el => [el.dataset.scroll, el.scrollTop, el.scrollLeft]);
  document.documentElement.lang = S.lang;
  renderShell();
  if (routeOpen(S.route)) MODS[S.route]?.render($('#content')); else lockedPage($('#content'));
  renderOverlays();
  scrolls.forEach(([k, top, left]) => { const el = document.querySelector(`[data-scroll="${k}"]`); if (el) { el.scrollTop = top; el.scrollLeft = left; } });
  if (fid) { const n = document.getElementById(fid); if (n && n !== document.activeElement) { n.focus({preventScroll:true}); if (sel) try { n.setSelectionRange(sel[0], sel[1]); } catch(_) {} } }
}
function renderOverlays(){
  const on = !!(S.modal || S.drawer);
  $('#scrim').classList.toggle('on', on);
  const md = $('#modal');
  if (S.modal) { md.className = 'modal on ' + (S.modal.cls || ''); md.innerHTML = S.modal.render(); } else { md.className = 'modal'; }
  const dr = $('#drawer');
  if (S.drawer) { dr.classList.add('on'); dr.innerHTML = S.drawer.render(); } else dr.classList.remove('on');
  const sh = $('#sheet');
  if (S.sheet) { sh.classList.add('on'); sh.innerHTML = S.sheet.render(); } else { sh.classList.remove('on'); sh.innerHTML = ''; }
  const pop = $('#pop');
  if (S.pop) { pop.style.display = 'block'; pop.innerHTML = S.pop.render(); placePop(); } else pop.style.display = 'none';
}
function placePop(){
  const anchor = document.getElementById(S.pop.anchor), pop = $('#pop'); if (!anchor) return;
  const r = anchor.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
  let x = Math.min(r.left, innerWidth - w - 12), y = r.bottom + 6; if (y + h > innerHeight - 8) y = Math.max(8, r.top - h - 6);
  pop.style.left = Math.max(8, x) + 'px'; pop.style.top = y + 'px';
}
const openModal = (render, cls = '') => { S.modal = {render, cls}; S.pop = null; renderOverlays(); setTimeout(() => $('#modal [autofocus]')?.focus(), 30); };
const openDrawer = render => { S.drawer = {render}; S.pop = null; renderOverlays(); };
const openPop = (anchorId, render) => { S.pop = {anchor:anchorId, render}; renderOverlays(); };
function closeTop(){
  if (S.pop) S.pop = null; else if (S.modal) { S.modal = null; S.printable = null; } else if (S.drawer) S.drawer = null; else if (S.sheet) { S.sheet.onClose?.(); S.sheet = null; }
  render();
}

/* ---------- toast + tooltip ---------- */
function toast(msg, undo){
  const el = document.createElement('div'); el.className = 'toast';
  el.innerHTML = `<span>${msg}</span>${undo ? `<button>${t('Undo')}</button>` : ''}`;
  if (undo) el.querySelector('button').onclick = () => { undo(); el.remove(); render(); };
  $('#toasts').appendChild(el); setTimeout(() => el.remove(), 5000);
}
document.addEventListener('mouseover', e => { const el = e.target.closest('[data-tip]'); const tip = $('#tip'); if (!el) { tip.style.display = 'none'; return; } tip.innerHTML = el.dataset.tip; tip.style.display = 'block'; });
document.addEventListener('mousemove', e => { const tip = $('#tip'); if (tip.style.display !== 'block') return; const w = tip.offsetWidth, h = tip.offsetHeight; let x = e.clientX + 14, y = e.clientY + 14; if (x + w > innerWidth - 8) x = e.clientX - w - 14; if (y + h > innerHeight - 8) y = e.clientY - h - 14; tip.style.left = x + 'px'; tip.style.top = y + 'px'; });

/* ---------- calendar (single date or range, with optional occupancy heat) ---------- */
function calendarHTML({prefix, month, sel = null, range = null, heat = null, note = ''}){
  const first = new Date(month.y, month.m, 1), start = new Date(month.y, month.m, 1 - ((first.getDay() + 6) % 7));
  const days = Array.from({length:42}, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const dws = S.lang === 'hi' ? ['सो','मं','बु','गु','शु','श','र'] : ['Mo','Tu','We','Th','Fr','Sa','Su'];
  return `<div class="cal"><div class="cal-h"><button class="btn ghost icon sm" data-act="${prefix}:calnav" data-v="-1" aria-label="Previous month">${ic('left')}</button><b>${mon(month.m)} ${month.y}</b><button class="btn ghost icon sm" data-act="${prefix}:calnav" data-v="1" aria-label="Next month">${ic('right')}</button></div>
  <div class="cal-g">${dws.map(d => `<span class="dow">${d}</span>`).join('')}${days.map(d => {
    const i = idxOf(d), out = d.getMonth() !== month.m, h = heat ? heat(i) : null;
    const inR = range && range[0] != null && range[1] != null && i > Math.min(...range) && i < Math.max(...range);
    const isSel = sel === i || (range && (range[0] === i || range[1] === i));
    return `<button class="${out ? 'out' : ''} ${i === 0 ? 'today' : ''} ${isSel ? 'sel' : ''} ${inR ? 'inrange' : ''}" data-act="${prefix}:calpick" data-d="${i}" ${h != null ? `data-tip="${fDay(i)}: <b>${Math.round(h * 100)}%</b> ${L('occupied', 'भरा')}"` : ''}>${d.getDate()}${h != null ? `<span class="heat"><i style="width:${Math.round(h * 100)}%"></i></span>` : ''}</button>`;
  }).join('')}</div>
  <div class="cal-foot"><span>${note}</span><button class="btn sm" data-act="${prefix}:calpick" data-d="0">${t('Today')}</button></div></div>`;
}
const monthOf = i => { const d = dateOf(i); return {y:d.getFullYear(), m:d.getMonth()}; };
const shiftMonth = (mo, n) => { const d = new Date(mo.y, mo.m + n, 1); return {y:d.getFullYear(), m:d.getMonth()}; };

/* ---------- print: only the document, never the app ---------- */
function setPageSize(format){
  let st = document.getElementById('page-style'); if (!st) { st = document.createElement('style'); st.id = 'page-style'; document.head.appendChild(st); }
  st.textContent = format === 'r80' ? '@page{size:80mm auto;margin:3mm}' : format === 'a4l' ? '@page{size:A4 landscape;margin:10mm}' : '@page{size:A4 portrait;margin:12mm}';
}
function printDoc(html, format){
  $('#print-root').innerHTML = html; setPageSize(format);
  document.body.classList.add('printing-doc');
  setTimeout(() => window.print(), 30);
}
/* Ctrl+P while a document is open prints that document. */
window.addEventListener('beforeprint', () => { if (S.printable && !document.body.classList.contains('printing-doc')) { $('#print-root').innerHTML = S.printable.html(); setPageSize(S.printable.format); document.body.classList.add('printing-doc'); } });
window.addEventListener('afterprint', () => document.body.classList.remove('printing-doc'));

/* ---------- fake QR (prototype) ---------- */
function fakeQr(seed = 7){
  let s = seed, cells = ''; const rnd = () => (s = (s * 9301 + 49297) % 233280) / 233280;
  for (let y = 0; y < 25; y++) for (let x = 0; x < 25; x++) {
    const fin = (x < 7 && y < 7) || (x > 17 && y < 7) || (x < 7 && y > 17);
    const on = fin ? ((x % 18 === 0 || x % 18 === 6 || y % 18 === 0 || y % 18 === 6) || (x % 18 >= 2 && x % 18 <= 4 && y % 18 >= 2 && y % 18 <= 4)) : rnd() > .5;
    if (on) cells += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
  }
  return `<svg viewBox="0 0 25 25" fill="#141A17" aria-label="QR code">${cells}</svg>`;
}

/* ---------- events ---------- */
document.addEventListener('click', e => {
  if (S.pop && !e.target.closest('#pop') && !e.target.closest('[data-pop]')) { S.pop = null; renderOverlays(); }
  const a = e.target.closest('[data-act]'); if (!a) return;
  const act = a.dataset.act;
  if (a.tagName === 'A' && a.getAttribute('href') === '#') e.preventDefault();
  if (readOnly() && (WRITE_ACTS.has(act) || (act === 'pos:table' && !DATA.orders.some(o => o.type === 'dine' && o.table === a.dataset.v)))) { e.preventDefault(); toast(HOTEL.status === 'expired' ? L('View-only: the free trial has ended. Choose a plan to continue.', 'सिर्फ़ देखने के लिए: ट्रायल ख़त्म। जारी रखने के लिए प्लान चुनें।') : L('View-only: account paused.', 'सिर्फ़ देखने के लिए: खाता रुका है।')); return; }
  if (act.includes(':')) { const [m, n] = act.split(':'); MODS[m]?.act?.(n, a, e); return; }
  switch (act) {
    case 'lang': S.lang = a.dataset.v; render(); break;
    case 'close': closeTop(); break;
    case 'collapse': if (phone()) S.mnav = !S.mnav; else S.collapsed = !S.collapsed; render(); break;
    case 'mnavclose': S.mnav = false; render(); break;
    case 'print': if (S.printable) printDoc(S.printable.html(), S.printable.format); break;
    case 'soon': toast(L('Designed in a later slice', 'यह अगले चरण में डिज़ाइन होगा')); break;
    case 'upgrade': DATA.requests.unshift({id:'Q' + Date.now(), prop:HOTEL.id, kind:'upgrade', text:`Wants to change plan from ${PLANS[HOTEL.plan].n}.`, when:'Just now', status:'open'}); toast(L('Request sent to Cynatech. They will call you to add it to your plan.', 'Cynatech को अनुरोध भेजा गया। वे आपको कॉल करेंगे।')); break;
    case 'buyplan': openBuyPlan(); break;
    case 'wltry': wlTry(a.dataset.v); render(); toast(a.dataset.v === '#5046E4' ? L('Back to Pahuna’s colours', 'Pahuna के रंग वापस') : L('This is your staff’s app in your colour. Your logo and name go in too.', 'यह आपके रंग में आपके स्टाफ़ का ऐप है। आपका लोगो और नाम भी लगेगा।')); break;
    case 'buypick': BUY.plan = a.dataset.v; renderOverlays(); break;
    case 'buyperiod': BUY.period = a.dataset.v; renderOverlays(); break;
    case 'buystep': BUY.step = a.dataset.v; renderOverlays(); break;
    case 'buypaid': { const wasExpired = HOTEL.status === 'expired'; activatePlan(HOTEL, BUY.plan, BUY.period); DATA.requests.unshift({id:'Q' + Date.now(), prop:HOTEL.id, kind:'purchase', text:`Bought ${PLANS[BUY.plan].n}, ${BUY.period}: ${inr.format(Math.round(planPrice(BUY.plan, BUY.period) * 1.18))} incl. GST.`, when:'Just now', status:'done'}); S.modal = null; render(); toast(wasExpired ? L('Plan active. Everything is editable again, and all your trial data is right where you left it.', 'प्लान चालू। सब फिर से बदल सकते हैं, ट्रायल का सारा डेटा वहीं है।') : L('Plan active. Thank you!', 'प्लान चालू। धन्यवाद!')); break; }
    case 'signout': { const adm = S.role === 'cynatech'; S.support = null; S.user = null; AU.step = 'cred'; AU.err = ''; location.hash = adm ? 'login/admin' : 'login'; toast(L('Signed out', 'साइन आउट हो गया')); break; }
    case 'switchuser': openSwitchUser(); break;
    case 'exitsupport': S.support = null; location.hash = 'console/clients'; route(); break;
  }
});
const onField = e => { const el = e.target; const k = el.dataset.in; if (!k) return; if (readOnly() && WRITE_INPUTS.has(k)) { toast(L('View-only right now', 'अभी सिर्फ़ देखने के लिए')); render(); return; } const [m, n] = k.split(':'); MODS[m]?.input?.(n, el, e); };
document.addEventListener('input', onField);
document.addEventListener('change', e => {
  const el = e.target;
  if (el.name === 'pmode') { S.mode = el.value; render(); return; }
  if (el.name === 'prole') { S.role = el.value; S.support = null; location.hash = S.role === 'cynatech' ? 'console/overview' : 'admin'; route(); return; }
  if (el.type === 'file') { onField(e); return; }
  if (el.id === 'pc-off') { S.offline = el.checked; render(); return; }
  if (el.id === 'pc-dark') { document.documentElement.dataset.theme = el.checked ? 'dark' : 'light'; return; }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && (S.pop || S.modal || S.drawer || S.sheet)) { e.preventDefault(); closeTop(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); toast(L('Global search comes in S1', 'ग्लोबल सर्च S1 में')); return; }
  MODS[S.route]?.key?.(e);
});
window.addEventListener('resize', () => { if (S.pop) placePop(); });
/* Shown instead of a module that isn't in the property's subscription. */
function lockedPage(el){
  const mod = ROUTE_MOD[S.route], need = mod === 'rooms' ? 'rooms' : 'rest';
  el.innerHTML = S.route === 'console' ? `<div class="card empty" style="max-width:520px;margin:60px auto">${ic('lock', 'lg')}<h2 style="margin:10px 0 6px;color:var(--ink)">${L('Cynatech staff only', 'सिर्फ़ Cynatech स्टाफ़')}</h2><p>${L('Client accounts are created and managed by Cynatech.', 'क्लाइंट खाते Cynatech बनाता और संभालता है।')}</p></div>`
  : `<div class="card" style="max-width:620px;margin:50px auto;text-align:center;padding:32px">
    <div style="width:56px;height:56px;border-radius:16px;background:var(--surface-3);display:grid;place-items:center;margin:0 auto 14px;color:var(--muted)">${ic('lock', 'lg')}</div>
    <h2>${L(`${need === 'rooms' ? 'Rooms, bookings and housekeeping are' : 'Restaurant and kitchen are'} not in your plan`, `${need === 'rooms' ? 'कमरे, बुकिंग और हाउसकीपिंग' : 'रेस्टोरेंट और किचन'} आपके प्लान में नहीं हैं`)}</h2>
    <p class="muted" style="margin:8px 0 18px">${L(`You are on the <b>${PLANS[HOTEL.plan].n}</b> plan. Add ${need === 'rooms' ? 'Rooms' : 'Restaurant'} to get ${PLANS[need].desc[0].toLowerCase()}, sharing the same guests, billing and reports.`, `आप <b>${PLANS[HOTEL.plan].hi}</b> प्लान पर हैं। ${PLANS[need].hi} जोड़ने पर ${PLANS[need].desc[1]} मिलेंगे।`)}</p>
    <div class="row" style="justify-content:center;gap:8px"><button class="btn primary" data-act="upgrade">${ic('arrow')}${L('Ask Cynatech to add it', 'Cynatech से जुड़वाएँ')}</button><a class="btn" href="#billing">${L('Go to billing', 'बिलिंग पर जाएँ')}</a></div></div>`;
}
function route(){
  let r = location.hash.slice(1).split('/')[0];
  if (r === 'login') { S.route = 'login'; S.loginKind = location.hash.split('/')[1] === 'admin' ? 'admin' : 'client'; S.pop = null; S.drawer = null; S.modal = null; S.printable = null; render(); window.scrollTo(0, 0); return; }
  document.body.classList.remove('auth-on');
  if (inConsole()) r = 'console';
  else if (!r || !MODS[r] || (r === 'console' && S.support) || !roleAllows(r)) r = homeRoute();
  S.route = MODS[r] ? r : 'desk'; S.pop = null; S.drawer = null; S.modal = null; S.printable = null; S.mnav = false;
  render(); window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
// The phone menu closes when a page in it is tapped (also the page already open, which fires no hashchange), or on Esc.
document.addEventListener('click', e => { if (S.mnav && e.target.closest('#side a[href^="#"]')) { S.mnav = false; render(); } });
document.addEventListener('keydown', e => { if (S.mnav && e.key === 'Escape') { S.mnav = false; render(); } });
window.addEventListener('resize', () => { if (S.mnav && !phone()) { S.mnav = false; render(); } });
