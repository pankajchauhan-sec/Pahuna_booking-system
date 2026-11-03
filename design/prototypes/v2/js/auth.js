'use strict';
/* Sign-in.
   Cloud clients: their own address <slug>.cynatech.in, so the page already knows the property and an account only works there.
   Offline edition (Windows): activated once with a key from Cynatech, then the owner signs in with the registered email.
   Staff accounts are created and removed by the owner (Admin → Staff & access); on a shared counter they switch user with a PIN.
   Cynatech staff: admin.cynatech.in, @cynatech.in accounts, 2-step code. */

const AU = {step:'cred', id:'', pw:'', show:false, err:'', fe:{}, otp:'', tries:5, busy:false, email:'', code:'', key:'', act:0, caps:false, shake:false};
const isAdminLogin = () => S.loginKind === 'admin';
const isLocal = () => HOTEL.mode === 'local';
const idKind = v => /[a-z@]/i.test(v) ? 'email' : 'mobile';
function authEl(){ let el = $('#auth'); if (!el) { el = document.createElement('div'); el.id = 'auth'; document.body.appendChild(el); } return el; }

/* ---------- art: background ridge, a hill lodge with its lights on, and (for Cynatech) a network of properties ---------- */
const RIDGE = `<svg class="au-ridge" viewBox="0 0 1440 320" preserveAspectRatio="none" aria-hidden="true">
  <path d="M0 230L120 170l90 35 120-85 100 70 110-50 100 60 120-105 120 85 100-50 120 70 120-90 110 70 110-30V320H0z" fill="rgba(124,114,255,.10)"/>
  <path d="M0 260l150-50 110 35 140-70 120 65 140-50 140 60 130-50 130 55 140-50 120 40 120-30V320H0z" fill="rgba(80,70,228,.16)"/>
  <path d="M0 290l180-35 140 30 150-35 150 40 160-28 160 33 160-30 160 27 180-22V320H0z" fill="rgba(7,9,24,.85)"/></svg>`;
const deodar = (x, y, h, c) => { let d = ''; for (let i = 0; i < 6; i++) { const top = y - h + i * h * .15, bot = top + h * .26, w = 4 + i * h * .045; d += `M${x} ${top}L${x + w} ${bot}L${x - w} ${bot}z`; } return `<path d="${d}" fill="${c}"/><rect x="${x - 1.5}" y="${y - h * .1}" width="3" height="${h * .1}" fill="${c}"/>`; };
function lodgeScene(){
  const win = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.5" fill="url(#lw)"/><path d="M${x + w / 2} ${y}v${h}M${x} ${y + h * .45}h${w}" stroke="#171B3A" stroke-width="1.6"/>`;
  const lanterns = [[296, 276], [272, 288], [246, 299], [217, 308], [186, 315], [154, 321]].map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="1.7" fill="#FFC567" class="lant" style="animation-delay:${i * .4}s"/>`).join('');
  return `<svg class="au-scene" viewBox="0 0 760 420" preserveAspectRatio="xMinYMax meet" aria-hidden="true">
  <defs><radialGradient id="lglow" cx="318" cy="236" r="200" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#FFB547" stop-opacity=".28"/><stop offset=".4" stop-color="#FF8A3D" stop-opacity=".07"/><stop offset="1" stop-color="#FF8A3D" stop-opacity="0"/></radialGradient>
    <linearGradient id="lw" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFD991"/><stop offset="1" stop-color="#FF9F40"/></linearGradient>
    <filter id="lblur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="7"/></filter></defs>
  <circle cx="318" cy="236" r="200" fill="url(#lglow)"/>
  ${deodar(120, 300, 120, '#0A0C20')}${deodar(166, 290, 150, '#0A0C20')}${deodar(452, 284, 132, '#0A0C20')}${deodar(500, 296, 104, '#0A0C20')}
  <path d="M0 420V296c96-26 196-42 302-38 112 4 214 34 304 72 66 28 116 56 154 90z" fill="#080A1B"/>
  <g class="smoke"><path d="M357 124c-6-10 6-16 0-26s6-16 0-26" stroke="rgba(210,210,255,.10)" stroke-width="5" fill="none" stroke-linecap="round"/></g>
  <rect x="352" y="126" width="11" height="28" fill="#0D0F26"/>
  <rect x="262" y="214" width="112" height="46" fill="#10132B"/><path d="M268 226h22M300 238h26M340 226h24M276 250h30M332 250h22" stroke="#191D3D" stroke-width="2"/>
  <rect x="254" y="168" width="128" height="48" fill="#161A39"/>
  <path d="M234 174L318 120l84 54z" fill="#0C0E24"/><path d="M234 174h168" stroke="#2A2F62" stroke-width="3" stroke-linecap="round"/><path d="M262 156l56-36 56 36M280 145l38-25 38 25" stroke="#151839" stroke-width="2" fill="none"/>
  <g filter="url(#lblur)" opacity=".75"><rect x="266" y="178" width="22" height="26" fill="#FFB547"/><rect x="307" y="178" width="22" height="26" fill="#FFB547"/><rect x="348" y="178" width="22" height="26" fill="#FFB547"/><path d="M306 260v-26a12 12 0 0 1 24 0v26z" fill="#FFB547"/></g>
  ${win(268, 180, 18, 22)}${win(309, 180, 18, 22)}${win(350, 180, 18, 22)}
  <path d="M248 216h140" stroke="#262B57" stroke-width="3"/>${Array.from({length:17}, (_, i) => `<path d="M${252 + i * 8} 206v10" stroke="#262B57" stroke-width="1.6"/>`).join('')}<path d="M248 206h140" stroke="#262B57" stroke-width="2"/>
  <path d="M308 260v-25a10 10 0 0 1 20 0v25z" fill="url(#lw)"/><path d="M318 238c2 2.4 2.6 4 2.4 5.2a2.4 2.4 0 0 1-4.8-.2c.1-1.6 1.2-2.8 2.4-5z" fill="#B4530F" opacity=".55"/>
  <rect x="276" y="228" width="13" height="15" rx="1" fill="url(#lw)" opacity=".55"/><rect x="348" y="228" width="13" height="15" rx="1" fill="url(#lw)" opacity=".4"/>
  <ellipse cx="318" cy="262" rx="64" ry="7" fill="#FFB547" opacity=".13"/>
  ${lanterns}
  ${deodar(70, 360, 150, '#06081A')}${deodar(560, 372, 118, '#06081A')}${deodar(604, 384, 92, '#06081A')}
</svg>`;
}
function netScene(){
  const N = [[120, 300], [190, 230], [260, 290], [330, 210], [400, 270], [470, 200], [540, 250], [220, 360], [380, 350], [610, 320]];
  const E = [[0, 1], [1, 2], [1, 3], [3, 4], [3, 5], [5, 6], [2, 7], [4, 8], [6, 9], [4, 6], [2, 4]];
  return `<svg class="au-scene net" viewBox="0 0 760 420" preserveAspectRatio="xMinYMax meet" aria-hidden="true">
    ${E.map(([a, b]) => `<path d="M${N[a][0]} ${N[a][1]}L${N[b][0]} ${N[b][1]}" stroke="rgba(103,232,249,.22)" stroke-width="1.2"/>`).join('')}
    ${N.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="10" fill="rgba(103,232,249,.10)" class="ping" style="animation-delay:${i * .37}s"/><circle cx="${x}" cy="${y}" r="3.2" fill="${i % 4 === 0 ? '#FFB547' : '#67E8F9'}"/>`).join('')}</svg>`;
}

/* ---------- page ---------- */
function renderLogin(){
  document.body.classList.add('auth-on');
  document.documentElement.lang = S.lang;
  const a = document.activeElement, fid = a && a.id, admin = isAdminLogin();
  const el = authEl();
  el.className = 'auth' + (admin ? ' admin' : '');
  el.innerHTML = `<div class="au-bg" aria-hidden="true"><i class="b1"></i><i class="b2"></i><i class="b3"></i><div class="au-grid"></div><div class="au-stars"></div><span class="au-moon"></span>${RIDGE}${admin ? netScene() : lodgeScene()}</div>
  <header class="au-top"><div class="au-brand">${pahunaMark(30, 'au')}<b>pahuna${admin ? '<span> admin</span>' : ''}</b></div>
    <div class="au-lang" role="group" aria-label="Language"><button data-act="lang" data-v="en" aria-pressed="${S.lang === 'en'}">EN</button><button data-act="lang" data-v="hi" aria-pressed="${S.lang === 'hi'}">हिंदी</button></div></header>
  <div class="au-wrap">${admin ? heroAdmin() : heroClient()}<main class="au-card ${AU.shake ? 'shake' : ''}">${admin ? cardAdmin() : isLocal() ? (HOTEL.activated ? cardLocal() : cardActivate()) : cardCloud()}</main></div>
  <footer class="au-foot"><span>${L('Data stays in India · Aadhaar is never stored in full', 'डेटा भारत में · आधार कभी पूरा सेव नहीं')}</span><span class="grow"></span><span>${L('Pahuna by Cynatech', 'Pahuna · Cynatech')}</span></footer>`;
  AU.shake = false;
  const n = fid && document.getElementById(fid);
  if (n) n.focus({preventScroll:true}); else { const f = el.querySelector('[data-autofocus]'); if (f && window.innerWidth > 640) f.focus({preventScroll:true}); }
}
const nowLine = () => `<span class="num" data-clock>${new Date().toLocaleTimeString('en-IN', {hour:'numeric', minute:'2-digit'})}</span> · ${fLong(0)}`;
function heroClient(){
  if (isLocal() && !HOTEL.activated) return `<section class="au-hero">
    <p class="au-site">${ic('server', 'sm')}<span>${L('Pahuna for Windows · offline edition', 'Pahuna for Windows · ऑफ़लाइन संस्करण')}</span></p>
    <h1 class="au-name">${L('Welcome.<br>Let’s set up<br>this computer.', 'स्वागत है।<br>इस कंप्यूटर को<br>तैयार करें।')}</h1>
    <div class="au-rule"></div>
    <p class="au-place">${L('Works without internet. Backs up to the cloud whenever it’s online.', 'बिना इंटरनेट के चलता है। ऑनलाइन होते ही क्लाउड पर बैकअप।')}</p></section>`;
  return `<section class="au-hero">
    <p class="au-site">${isLocal() ? `${ic('server', 'sm')}<span>${L('Pahuna for Windows · works without internet', 'Pahuna for Windows · बिना इंटरनेट के')}</span>` : `${ic('lock', 'sm')}<span>${siteOf()}</span>`}</p>
    <div class="au-prop">${logoHTML(HOTEL, 56)}</div>
    <h1 class="au-name">${esc(HOTEL.n)}</h1>
    <p class="au-place">${esc(HOTEL.city)}, Uttarakhand</p>
    <div class="au-rule"></div>
    <p class="au-time">${nowLine()}</p>
    <p class="au-quote" lang="hi">अतिथि देवो भव<small>${L('the guest is god', 'अतिथि देवता के समान है')}</small></p></section>`;
}
function heroAdmin(){
  return `<section class="au-hero">
    <p class="au-site">${ic('shield', 'sm')}<span>admin.cynatech.in · ${L('restricted', 'प्रतिबंधित')}</span></p>
    <h1 class="au-name">${L('Control room', 'कंट्रोल रूम')}</h1>
    <p class="au-place">${L('Pahuna Admin · Cynatech staff', 'Pahuna Admin · Cynatech स्टाफ़')}</p>
    <div class="au-rule"></div>
    <p class="au-time">${nowLine()}</p>
    <p class="au-place" style="margin-top:14px">${L('Every sign-in and every client you open is recorded.', 'हर साइन-इन और हर खोला गया क्लाइंट दर्ज होता है।')}</p></section>`;
}
const errHTML = () => AU.err ? `<div class="au-err" role="alert">${ic('alert', 'sm')}<span>${AU.err}</span></div>` : '';
const fErr = k => AU.fe[k] ? `<span class="au-ferr" id="fe-${k}">${AU.fe[k]}</span>` : '';
const pwField = (ph = L('Your password', 'आपका पासवर्ड')) => `<label class="au-f"><span class="au-lab">${L('Password', 'पासवर्ड')}<button type="button" class="au-link sm" data-act="login:forgot">${L('Forgot?', 'भूल गए?')}</button></span>
  <div class="au-inpw ${AU.fe.pw ? 'bad' : ''}">${ic('lock', 'sm')}<input id="au-pw" class="au-inp" type="${AU.show ? 'text' : 'password'}" autocomplete="current-password" maxlength="128" value="${esc(AU.pw)}" data-in="login:pw" placeholder="${ph}" ${AU.fe.pw ? 'aria-invalid="true" aria-describedby="fe-pw"' : ''}><button type="button" class="au-eye" data-act="login:show" aria-label="${AU.show ? 'Hide password' : 'Show password'}" aria-pressed="${AU.show}">${ic('eye', 'sm')}</button></div>
  ${fErr('pw')}<span class="au-caps" ${AU.caps ? '' : 'hidden'}>${ic('alert', 'sm')}${L('Caps Lock is on', 'Caps Lock चालू है')}</span></label>`;
const submitBtn = (act, label) => `<button class="au-btn" data-act="login:${act}" ${AU.busy || AU.tries <= 0 ? 'disabled' : ''}>${AU.busy ? `<span class="au-spin"></span>${L('Checking…', 'जाँच रहे हैं…')}` : `${label}${ic('arrow', 'sm')}`}</button>`;
const demoHint = items => `<div class="au-demo"><b>${L('Prototype only', 'सिर्फ़ प्रोटोटाइप')}</b>${items}</div>`;

function cardCloud(){
  if (AU.step === 'otp') return `<div class="au-h"><h2>${L('Enter the code', 'कोड डालें')}</h2><p>${L(`Sent on WhatsApp to <b>+91 ${esc(fmtMobile(AU.id.replace(/\D/g, '')))}</b>`, `<b>+91 ${esc(fmtMobile(AU.id.replace(/\D/g, '')))}</b> पर WhatsApp से भेजा`)}</p></div>
    ${errHTML()}<label class="au-f"><span class="au-lab">${L('6-digit code', '6 अंकों का कोड')}</span><input id="au-otp" class="au-inp code ${AU.fe.otp ? 'bad' : ''}" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="••••••" value="${esc(AU.otp)}" data-in="login:otp" data-autofocus>${fErr('otp')}</label>
    ${submitBtn('verify', L('Verify and sign in', 'सत्यापित करें'))}
    <div class="row" style="justify-content:space-between"><button class="au-link" data-act="login:step" data-v="cred">${ic('back', 'sm')}${L('Back', 'पीछे')}</button><button class="au-link" data-act="login:resend">${L('Resend code', 'कोड फिर भेजें')}</button></div>
    ${demoHint(`<span>${L('Any 6 digits work.', 'कोई भी 6 अंक।')}</span>`)}`;
  const tel = idKind(AU.id) === 'mobile' && /\d/.test(AU.id);
  return `<div class="au-h"><h2>${L('Sign in', 'साइन इन')}</h2><p>${L(`to ${esc(HOTEL.n)}`, `${esc(HOTEL.n)} में`)}</p></div>
    ${errHTML()}
    <label class="au-f"><span class="au-lab">${L('Mobile number or email', 'मोबाइल नंबर या ईमेल')}</span>
      <div class="au-inpw ${tel ? 'tel' : ''} ${AU.fe.id ? 'bad' : ''}">${ic('user', 'sm')}<em class="au-pre">+91</em><input id="au-id" class="au-inp" autocomplete="username" inputmode="${tel ? 'numeric' : 'email'}" maxlength="254" value="${esc(AU.id)}" data-in="login:id" placeholder="98370 00000 ${L('or', 'या')} you@hotel.in" spellcheck="false" ${AU.fe.id ? 'aria-invalid="true" aria-describedby="fe-id"' : ''} data-autofocus></div>${fErr('id')}</label>
    ${pwField()}
    <label class="au-check"><input type="checkbox" checked> <span>${L('Keep me signed in on this device', 'इस डिवाइस पर साइन इन रहें')}</span></label>
    ${submitBtn('signin', L('Sign in', 'साइन इन'))}
    <button class="au-btn ghost" data-act="login:sendotp">${ic('msg', 'sm')}${L('Get a code on WhatsApp instead', 'WhatsApp पर कोड पाएँ')}</button>
    <p class="au-hint">${L('No account? Your owner adds you from Admin → Staff & access.', 'खाता नहीं है? मालिक आपको एडमिन → स्टाफ़ और एक्सेस से जोड़ेंगे।')}</p>
    ${demoHint(`<span>${L('Password for every demo account', 'हर डेमो खाते का पासवर्ड')}: <code>${DEMO_PW}</code></span><span class="au-fill">${[['owner', HOTEL.email, L('Owner', 'मालिक')], ['meena', '98370 10004', L('HK supervisor', 'HK सुपरवाइज़र')], ['kamla', '98370 10015', L('Housekeeper', 'हाउसकीपर')], ['sunil', '98370 10002', L('Captain', 'कैप्टन')]].map(([k, v, l]) => `<button data-act="login:fill" data-v="${esc(v)}">${l}</button>`).join('')}</span>`)}`;
}
function cardActivate(){
  if (AU.step === 'activating') {
    const steps = [L('Checking the key with Cynatech', 'Cynatech से key जाँच रहे हैं'), L('Downloading your property’s setup', 'आपकी प्रॉपर्टी का सेटअप डाउनलोड'), L('Preparing the local database', 'लोकल डेटाबेस तैयार'), L('Turning on automatic cloud backup', 'अपने आप क्लाउड बैकअप चालू')];
    return `<div class="au-h"><h2>${L('Activating…', 'चालू कर रहे हैं…')}</h2><p>${L('This needs internet once. Please keep it connected.', 'सिर्फ़ इस बार इंटरनेट चाहिए।')}</p></div>
      <ol class="au-steps">${steps.map((s, i) => `<li class="${i < AU.act ? 'done' : i === AU.act ? 'now' : ''}">${i < AU.act ? ic('check', 'sm') : i === AU.act ? '<span class="au-spin"></span>' : '<i></i>'}<span>${s}</span></li>`).join('')}</ol>`;
  }
  return `<div class="au-h"><h2>${L('Activate Pahuna', 'Pahuna चालू करें')}</h2><p>${L('Enter the activation key Cynatech sent you on WhatsApp or email.', 'Cynatech ने WhatsApp या ईमेल पर जो activation key भेजी है, वह डालें।')}</p></div>
    ${errHTML()}
    <label class="au-f"><span class="au-lab">${L('Activation key', 'Activation key')}</span><input id="au-key" class="au-inp key ${AU.fe.key ? 'bad' : ''}" autocomplete="off" spellcheck="false" maxlength="23" value="${esc(AU.key)}" data-in="login:key" placeholder="PHN-XXXX-XXXX-XXXX-XXXX" ${AU.fe.key ? 'aria-invalid="true" aria-describedby="fe-key"' : ''} data-autofocus>${fErr('key') || `<span class="au-hint">${L('Keys never use 0, O, 1 or I, so they’re easy to read out on the phone.', 'Key में 0, O, 1 या I कभी नहीं होते।')}</span>`}</label>
    ${submitBtn('activate', L('Activate this computer', 'यह कंप्यूटर चालू करें'))}
    <div class="au-conn">${ic('wifioff', 'sm')}<span>${L('After this, it works without internet. One key works on one computer; Cynatech can move it if you change PCs.', 'इसके बाद बिना इंटरनेट के चलेगा। एक key एक कंप्यूटर पर।')}</span></div>
    ${demoHint(`<span>${L('Key for Ganga View Homestay', 'Ganga View की key')}: <code>${DATA.props.find(p => p.id === 'P2').key}</code></span><span class="au-fill"><button data-act="login:fillkey">${L('Fill it in', 'भरें')}</button></span>`)}`;
}
// Offline edition: the server reports the PC clock on /auth/site, so a wrong date is fixed before anyone signs in.
function clockWarn(){
  if (S.pcClock === 'behind') return `<div class="au-warn" role="alert">${ic('clock', 'sm')}<span>${L(`<b>This computer’s date is in the past</b> (${fLong(-5)}). It should be ${fLong(0)} or later. Correct the date and time in Windows, then reload. Until then you can view and print, but not make new bills.`, `<b>इस कंप्यूटर की तारीख़ पीछे है</b> (${fLong(-5)})। सही तारीख़ ${fLong(0)} या बाद की होनी चाहिए। Windows में ठीक करें, फिर रीलोड करें।`)}</span></div>`;
  if (S.pcClock === 'ahead') return `<div class="au-warn" role="alert">${ic('clock', 'sm')}<span>${L(`<b>This computer’s date is wrong</b> (1 Jan 2030). The real date, from Cynatech’s server, is ${fLong(0)}. Correct it in Windows (often a weak BIOS battery), then reload. Until then you can view and print, but not make new bills.`, `<b>इस कंप्यूटर की तारीख़ ग़लत है</b> (1 Jan 2030)। असली तारीख़ ${fLong(0)} है। Windows में ठीक करें।`)}</span></div>`;
  return '';
}
function cardLocal(){
  return `<div class="au-h"><h2>${L('Sign in', 'साइन इन')}</h2><p>${L(`to ${esc(HOTEL.n)} on this computer`, `इस कंप्यूटर पर ${esc(HOTEL.n)} में`)}</p></div>
    ${clockWarn()}
    ${errHTML()}
    <label class="au-f"><span class="au-lab">${L('Registered email', 'रजिस्टर्ड ईमेल')}</span><div class="au-inpw ${AU.fe.id ? 'bad' : ''}">${ic('mail', 'sm')}<input id="au-id" class="au-inp" type="email" autocomplete="username" maxlength="254" value="${esc(AU.id)}" data-in="login:id" placeholder="you@hotel.in" spellcheck="false" ${AU.fe.id ? 'aria-invalid="true" aria-describedby="fe-id"' : ''} data-autofocus></div>${fErr('id')}</label>
    ${pwField()}
    ${submitBtn('signin', L('Sign in', 'साइन इन'))}
    <div class="au-conn">${ic('server', 'sm')}<span>${L(`Licensed to ${esc(HOTEL.n)} · ${HOTEL.device || 'this computer'}`, `${esc(HOTEL.n)} के लिए लाइसेंस · ${HOTEL.device || 'यह कंप्यूटर'}`)}</span><i></i></div>
    <p class="au-hint">${L('Staff on this computer switch with their PIN after the owner or manager signs in.', 'मालिक या मैनेजर के साइन इन के बाद स्टाफ़ अपने PIN से बदलते हैं।')}</p>
    ${demoHint(`<span>${esc(HOTEL.email)} · <code>${DEMO_PW}</code></span><span class="au-fill"><button data-act="login:fill" data-v="${esc(HOTEL.email)}">${L('Fill in', 'भरें')}</button></span>`)}`;
}
function cardAdmin(){
  if (AU.step === '2fa') return `<div class="au-h"><h2>${L('Two-step check', '2-चरण जाँच')}</h2><p>${L('Enter the 6-digit code from your authenticator app.', 'ऑथेंटिकेटर ऐप से 6 अंकों का कोड डालें।')}</p></div>
    ${errHTML()}<label class="au-f"><span class="au-lab">${L('Code', 'कोड')}</span><input id="au-code" class="au-inp code ${AU.fe.code ? 'bad' : ''}" inputmode="numeric" maxlength="6" autocomplete="one-time-code" placeholder="••••••" value="${esc(AU.code)}" data-in="login:code" data-autofocus>${fErr('code')}</label>
    <label class="au-check"><input type="checkbox"> <span>${L('Trust this laptop for 7 days', 'इस लैपटॉप पर 7 दिन भरोसा करें')}</span></label>
    ${submitBtn('admin2', L('Verify', 'सत्यापित करें'))}
    <button class="au-link" data-act="login:step" data-v="cred">${ic('back', 'sm')}${L('Back', 'पीछे')}</button>
    ${demoHint(`<span>${L('Any 6 digits work.', 'कोई भी 6 अंक।')}</span>`)}`;
  return `<div class="au-h"><h2>${L('Staff sign-in', 'स्टाफ़ साइन इन')}</h2><p>${L('Cynatech accounts only', 'सिर्फ़ Cynatech खाते')}</p></div>
    ${errHTML()}
    <label class="au-f"><span class="au-lab">${L('Work email', 'ऑफ़िस ईमेल')}</span><div class="au-inpw ${AU.fe.email ? 'bad' : ''}">${ic('mail', 'sm')}<input id="au-email" class="au-inp" type="email" autocomplete="username" maxlength="254" value="${esc(AU.email)}" data-in="login:email" placeholder="you@cynatech.in" spellcheck="false" data-autofocus></div>${fErr('email')}</label>
    ${pwField()}
    ${submitBtn('admin1', L('Continue', 'आगे बढ़ें'))}
    ${demoHint(`<span>${L('Any', 'कोई भी')} <code>name@cynatech.in</code>, ${L('any password, any 6-digit code', 'कोई भी पासवर्ड और 6 अंकों का कोड')}</span>`)}`;
}

/* ---------- logic ---------- */
function loginFail(msg){ AU.err = msg; AU.shake = true; AU.busy = false; renderLogin(); }
function enterApp(){ Object.assign(AU, {err:'', fe:{}, step:'cred', pw:'', code:'', otp:'', busy:false, tries:5}); document.body.classList.remove('auth-on'); location.hash = homeRoute(); route(); }
function validateId(){
  const v = AU.id.trim();
  if (!v) return isLocal() ? L('Enter your registered email.', 'रजिस्टर्ड ईमेल डालें।') : L('Enter your mobile number or email.', 'मोबाइल नंबर या ईमेल डालें।');
  if (isLocal() || idKind(v) === 'email') { if (isLocal() && idKind(v) === 'mobile') return L('On this computer, sign in with your registered email.', 'इस कंप्यूटर पर रजिस्टर्ड ईमेल से साइन इन करें।'); return emailOk(v) ? '' : L('That email doesn’t look complete, e.g. name@hotel.in', 'ईमेल पूरा नहीं लगता, जैसे name@hotel.in'); }
  const d = v.replace(/\D/g, '');
  if (d.length < 10) return L(`Mobile number needs 10 digits (${d.length} entered).`, `मोबाइल नंबर 10 अंकों का होना चाहिए (${d.length} डाले)।`);
  if (!mobileOk(d)) return L('Indian mobile numbers start with 6, 7, 8 or 9.', 'भारतीय मोबाइल नंबर 6, 7, 8 या 9 से शुरू होते हैं।');
  return '';
}
// The address decides the property: an account from another property simply doesn't exist here.
function findAccount(v){
  const accts = [ownerUser(HOTEL), ...DATA.staff];
  return idKind(v) === 'email' ? accts.find(x => x.email && x.email.toLowerCase() === v.trim().toLowerCase()) : accts.find(x => x.mobile === v.replace(/\D/g, ''));
}
function signIn(a){
  if (!a) {
    AU.tries--;
    return loginFail(AU.tries > 0 ? L(`Mobile/email or password is not right. ${AU.tries} tries left.`, `मोबाइल/ईमेल या पासवर्ड सही नहीं। ${AU.tries} कोशिश बाकी।`) : L('Too many tries. Wait 15 minutes, or reset your password with a WhatsApp code.', 'बहुत ज़्यादा कोशिशें। 15 मिनट रुकें या WhatsApp कोड से पासवर्ड बदलें।'));
  }
  if (a.status === 'removed') return loginFail(L(`This account no longer has access to ${esc(HOTEL.n)}. Talk to the owner.`, `इस खाते का ${esc(HOTEL.n)} में एक्सेस हटा दिया गया है। मालिक से बात करें।`));
  if (a.status === 'invited') return loginFail(L('Finish setting your password from the WhatsApp invite first.', 'पहले WhatsApp आमंत्रण से पासवर्ड सेट करें।'));
  S.role = 'owner'; S.support = null; S.user = a.role === 'owner' ? null : a; S.mode = HOTEL.mode;
  enterApp();
  toast(L(`Welcome, ${a.n.split(' ')[0]}`, `स्वागत है, ${a.n.split(' ')[0]}`));
}
function submit(fn){ AU.busy = true; AU.err = ''; renderLogin(); setTimeout(fn, 450); }

register('login', {
  render(){},
  act(n, el){
    switch (n) {
      case 'show': AU.show = !AU.show; break;
      case 'step': AU.step = el.dataset.v; AU.err = ''; AU.fe = {}; break;
      case 'forgot': toast(isLocal() ? L('Owner: Cynatech resets it on a call. Staff: your owner resets it from Staff & access.', 'मालिक: Cynatech कॉल पर रीसेट करेगा। स्टाफ़: मालिक रीसेट करेंगे।') : L('Get a code on WhatsApp to set a new password', 'नया पासवर्ड सेट करने के लिए WhatsApp पर कोड पाएँ')); return;
      case 'resend': toast(L('Code sent again', 'कोड दोबारा भेजा')); return;
      case 'fill': AU.id = el.dataset.v; AU.pw = DEMO_PW; AU.fe = {}; AU.err = ''; break;
      case 'fillkey': AU.key = DATA.props.find(p => p.id === 'P2').key; AU.fe = {}; AU.err = ''; break;
      case 'signin': {
        AU.fe = {}; const e = validateId(); if (e) AU.fe.id = e; if (!AU.pw) AU.fe.pw = L('Enter your password.', 'पासवर्ड डालें।');
        if (AU.fe.id || AU.fe.pw) { AU.err = ''; AU.shake = true; break; }
        return submit(() => { const a = findAccount(AU.id); signIn(a && AU.pw === DEMO_PW ? a : null); });
      }
      case 'sendotp': {
        AU.fe = {}; const v = AU.id.trim();
        if (!v || idKind(v) === 'email') { AU.fe.id = L('WhatsApp codes need your 10-digit mobile number.', 'WhatsApp कोड के लिए 10 अंकों का मोबाइल नंबर चाहिए।'); AU.shake = true; break; }
        const e = validateId(); if (e) { AU.fe.id = e; AU.shake = true; break; }
        AU.otp = ''; AU.err = ''; AU.step = 'otp'; break;
      }
      case 'verify':
        AU.fe = {}; if (!/^\d{6}$/.test(AU.otp)) { AU.fe.otp = L('The code has 6 digits.', 'कोड 6 अंकों का है।'); AU.shake = true; break; }
        return submit(() => signIn(findAccount(AU.id)));
      case 'activate': {
        AU.fe = {}; const b = keyBody(AU.key);
        if (b.length < 16) { AU.fe.key = L(`The key has 16 characters after PHN (${b.length} entered).`, `PHN के बाद 16 अक्षर होते हैं (${b.length} डाले)।`); AU.shake = true; break; }
        if (!keyValid(AU.key)) { AU.fe.key = L('This key has a typo. Check each character again.', 'Key में गलती है। हर अक्षर फिर से जाँचें।'); AU.shake = true; break; }
        const p = DATA.props.find(x => x.mode === 'local' && x.key === fmtKey(b));
        if (!p) { AU.err = L('This key was replaced or cancelled. Ask Cynatech for your current key.', 'यह key बदली या रद्द हो चुकी है। Cynatech से नई key लें।'); AU.shake = true; break; }
        AU.step = 'activating'; AU.act = 0; renderLogin();
        const tick = () => { AU.act++; if (AU.act < 4) { renderLogin(); setTimeout(tick, 380); return; }
          HOTEL = p; Object.assign(p, {activated:true, device:`FRONTDESK-PC · ${L('activated', 'चालू')} ${fDay(0)}`}); AU.step = 'cred'; AU.key = ''; AU.id = ''; renderLogin(); toast(L(`Activated for ${p.n}. Sign in with the registered email.`, `${p.n} के लिए चालू। रजिस्टर्ड ईमेल से साइन इन करें।`)); };
        setTimeout(tick, 380); return;
      }
      case 'admin1': {
        AU.fe = {}; const v = AU.email.trim();
        if (!emailOk(v)) AU.fe.email = L('Enter your work email.', 'ऑफ़िस ईमेल डालें।'); else if (!/@cynatech\.in$/i.test(v)) AU.fe.email = L('Only @cynatech.in accounts can sign in here.', 'यहाँ सिर्फ़ @cynatech.in खाते।');
        if (!AU.pw) AU.fe.pw = L('Enter your password.', 'पासवर्ड डालें।');
        if (AU.fe.email || AU.fe.pw) { AU.shake = true; break; }
        return submit(() => { AU.busy = false; AU.code = ''; AU.step = '2fa'; renderLogin(); });
      }
      case 'admin2':
        AU.fe = {}; if (!/^\d{6}$/.test(AU.code)) { AU.fe.code = L('The code has 6 digits.', 'कोड 6 अंकों का है।'); AU.shake = true; break; }
        return submit(() => { S.role = 'cynatech'; S.support = null; S.user = null; Object.assign(AU, {err:'', fe:{}, step:'cred', pw:'', code:'', busy:false}); document.body.classList.remove('auth-on'); location.hash = 'console/overview'; route(); });
      case 'swpick': SW.who = el.dataset.v; SW.pin = ''; SW.err = ''; renderOverlays(); return;
      case 'swkey': swKey(el.dataset.v); return;
    }
    renderLogin();
  },
  input(n, el){
    if (n === 'id') {
      let v = el.value;
      if (!isLocal() && idKind(v) === 'mobile') { // numbers only, max 10 digits; "+91 98370-12345" or "0983…" pasted still works
        let d = v.replace(/\D/g, ''); if (d.length > 10 && d.startsWith('91')) d = d.slice(2); if (d.length > 10 && d.startsWith('0')) d = d.slice(1);
        v = fmtMobile(d.slice(0, 10));
      } else v = v.replace(/\s/g, '').slice(0, 254);
      if (el.value !== v) el.value = v;
      AU.id = v;
      const w = el.closest('.au-inpw'), tel = !isLocal() && idKind(v) === 'mobile' && /\d/.test(v); w.classList.toggle('tel', tel); el.inputMode = tel ? 'numeric' : 'email';
    } else if (n === 'otp' || n === 'code') { el.value = el.value.replace(/\D/g, '').slice(0, 6); AU[n] = el.value; }
    else if (n === 'key') { // upper-case, only key characters, dashes added automatically
      const b = keyBody(el.value).split('').filter(c => KEY_AB.includes(c)).join('').slice(0, 16);
      el.value = fmtKey(b); AU.key = el.value;
    } else AU[n] = el.value;
    if (AU.fe[n] || (n === 'pw' && AU.fe.pw) || AU.err) { delete AU.fe[n]; AU.err = ''; el.classList.remove('bad'); el.closest('.au-inpw')?.classList.remove('bad'); el.closest('.au-f')?.querySelector('.au-ferr')?.remove(); $('.au-err')?.remove(); }
  },
  key(e){
    if (e.key === 'Enter' && e.target.closest?.('.au-card') && e.target.tagName === 'INPUT') {
      e.preventDefault();
      const map = isAdminLogin() ? {cred:'admin1', '2fa':'admin2'} : isLocal() && !HOTEL.activated ? {cred:'activate'} : {cred:'signin', otp:'verify'};
      const n = map[AU.step]; if (n) MODS.login.act(n, e.target);
    }
  }
});
// Check the login field when the user leaves it, without re-rendering (a re-render would swallow a click on "Sign in").
document.addEventListener('focusout', e => {
  const el = e.target; if (el.id !== 'au-id' || !AU.id || S.route !== 'login' || AU.fe.id) return;
  const m = validateId(); if (!m) return;
  AU.fe.id = m; el.closest('.au-inpw').classList.add('bad'); el.setAttribute('aria-invalid', 'true');
  el.closest('.au-inpw').insertAdjacentHTML('afterend', fErr('id'));
});
['keydown', 'keyup'].forEach(t => document.addEventListener(t, e => { if (e.target.id === 'au-pw' && e.getModifierState) { const c = e.getModifierState('CapsLock'); if (c !== AU.caps) { AU.caps = c; const x = $('.au-caps'); if (x) x.hidden = !c; } } }));
setInterval(() => { const c = document.querySelector('[data-clock]'); if (c) c.textContent = new Date().toLocaleTimeString('en-IN', {hour:'numeric', minute:'2-digit'}); }, 20000);

/* ---------- switch user on a shared counter (inside the app; the owner sets who has a PIN) ---------- */
const SW = {who:null, pin:'', err:'', tries:5};
const DEMO_PIN = '1234';
const swPeople = () => [ownerUser(), ...DATA.staff.filter(s => s.status === 'active' && s.pin)];
function openSwitchUser(){ Object.assign(SW, {who:null, pin:'', err:''}); openModal(swModal, 'sw'); S.modal.sw = true; renderOverlays(); }
function swModal(){
  const p = SW.who && swPeople().find(x => x.id === SW.who);
  if (!p) return `<div class="mh"><div class="grow"><h2>${L('Who’s using this counter?', 'इस काउंटर पर कौन है?')}</h2><div class="muted small">${L('People the owner gave a PIN to. Everything after this is recorded in their name.', 'जिन्हें मालिक ने PIN दिया है। इसके बाद सब उनके नाम दर्ज होगा।')}</div></div><button class="btn ghost icon" data-act="close">${ic('x')}</button></div>
    <div class="mb"><div class="sw-people">${swPeople().map(x => `<button data-act="login:swpick" data-v="${x.id}">${avatar(x, '')}<b>${esc(x.n.split(' ')[0])}</b><small>${L(...ROLES[x.role].n)}</small></button>`).join('')}</div></div>`;
  return `<div class="mh"><button class="btn ghost icon" data-act="login:swpick" data-v="" aria-label="${L('Back', 'पीछे')}">${ic('back')}</button><div class="grow row">${avatar(p, '')}<div><b>${esc(p.n)}</b><div class="muted small">${L(...ROLES[p.role].n)}</div></div></div><button class="btn ghost icon" data-act="close">${ic('x')}</button></div>
    <div class="mb"><div class="pin-dots" aria-label="${SW.pin.length}/4">${[0, 1, 2, 3].map(i => `<i class="${i < SW.pin.length ? 'on' : ''}"></i>`).join('')}</div>
    ${SW.err ? `<div class="note warn" style="margin-bottom:10px">${ic('alert')}<span>${SW.err}</span></div>` : ''}
    <div class="pin-pad">${['1', '2', '3', '4', '5', '6', '7', '8', '9', 'clear', '0', 'del'].map(k => `<button data-act="login:swkey" data-v="${k}" aria-label="${k}">${k === 'del' ? ic('left') : k === 'clear' ? `<small>${L('Clear', 'साफ़')}</small>` : k}</button>`).join('')}</div>
    <p class="muted xs" style="text-align:center;margin-top:10px">${L('Prototype: PIN 1234 · you can type on the keyboard', 'प्रोटोटाइप: PIN 1234')}</p></div>`;
}
function swKey(k){
  if (SW.pin.length >= 4 && !['del', 'clear'].includes(k)) return;
  SW.err = ''; SW.pin = k === 'del' ? SW.pin.slice(0, -1) : k === 'clear' ? '' : SW.pin + k;
  renderOverlays();
  if (SW.pin.length < 4) return;
  setTimeout(() => {
    if (SW.pin === DEMO_PIN) { const p = swPeople().find(x => x.id === SW.who); S.user = p.role === 'owner' ? null : p; S.modal = null; SW.tries = 5; location.hash = homeRoute(); route(); toast(L(`Switched to ${p.n}`, `${p.n} पर बदला`)); }
    else { SW.tries--; SW.pin = ''; SW.err = SW.tries > 0 ? L(`Wrong PIN. ${SW.tries} tries left before a 5-minute lock.`, `गलत PIN। 5 मिनट के लॉक से पहले ${SW.tries} कोशिश।`) : L('Locked for 5 minutes. Ask the manager.', '5 मिनट के लिए लॉक। मैनेजर से कहें।'); renderOverlays(); }
  }, 180);
}
document.addEventListener('keydown', e => { if (!S.modal?.sw || !SW.who) return; if (/^\d$/.test(e.key)) { e.preventDefault(); swKey(e.key); } else if (e.key === 'Backspace') { e.preventDefault(); swKey('del'); } });

// Prototype control: which client's address/computer the sign-in page belongs to.
document.addEventListener('change', e => {
  if (e.target.id === 'pc-clock') { S.pcClock = e.target.value; if (location.hash.startsWith('#login')) renderLogin(); return; }
  if (e.target.id !== 'pc-site') return;
  HOTEL = DATA.props.find(p => p.id === e.target.value); S.mode = HOTEL.mode; S.user = null; S.role = 'owner'; S.support = null;
  Object.assign(AU, {step:'cred', id:'', pw:'', err:'', fe:{}, key:'', tries:5});
  location.hash = 'login'; route();
});
