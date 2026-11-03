// pahuna.cynatech.in: Hindi/English switch and the enquiry form. No libraries.
(() => {
  const $$ = s => [...document.querySelectorAll(s)];
  const store = { get: () => { try { return localStorage.getItem('pahuna-lang'); } catch { return null; } }, set: v => { try { localStorage.setItem('pahuna-lang', v); } catch { /* private window */ } } };

  // Language: ?lang=hi, then the last choice, then the browser's language.
  const qs = new URLSearchParams(location.search).get('lang');
  let lang = qs === 'hi' || qs === 'en' ? qs : store.get() ?? (navigator.language?.startsWith('hi') ? 'hi' : 'en');
  for (const el of $$('[data-hi]')) el.dataset.en = el.innerHTML;
  for (const el of $$('[data-hi-placeholder]')) el.dataset.enPlaceholder = el.placeholder;
  for (const el of $$('[data-hi-src]')) el.dataset.enSrc = el.getAttribute('src');
  function apply() {
    document.documentElement.lang = lang;
    for (const el of $$('[data-hi]')) el.innerHTML = lang === 'hi' ? el.dataset.hi : el.dataset.en;
    for (const el of $$('[data-hi-placeholder]')) el.placeholder = lang === 'hi' ? el.dataset.hiPlaceholder : el.dataset.enPlaceholder;
    for (const el of $$('[data-hi-src]')) el.src = lang === 'hi' ? el.dataset.hiSrc : el.dataset.enSrc;
    for (const a of $$('a[href^="/demo/"]')) a.href = `/demo/?tour${lang === 'hi' ? '&lang=hi' : ''}`;
    const b = document.querySelector('[data-lang-toggle]');
    b.textContent = lang === 'hi' ? 'English' : 'हिंदी';
    b.setAttribute('aria-label', lang === 'hi' ? 'View in English' : 'हिंदी में देखें');
  }
  document.querySelector('[data-lang-toggle]').addEventListener('click', () => { lang = lang === 'hi' ? 'en' : 'hi'; store.set(lang); apply(); });
  apply();

  // Enquiry form → POST /api/enquiry (same origin; Caddy forwards it to the API).
  const form = document.getElementById('enquiry-form'), errBox = document.getElementById('form-error'), done = document.getElementById('form-done');
  const T = (en, hi) => (lang === 'hi' ? hi : en);
  const WHY = {
    name: () => T('Please enter your name.', 'अपना नाम लिखें।'),
    phone: () => T('Enter a 10-digit mobile number.', '10 अंकों का मोबाइल नंबर लिखें।'),
    hotel: () => T('Please enter the property name.', 'होटल का नाम लिखें।'),
    city: () => T('Please enter the town or place.', 'शहर या जगह लिखें।'),
    rooms: () => T('Rooms: a number from 1 to 500.', 'कमरे: 1 से 500 के बीच।'),
    email: () => T('This email address looks wrong.', 'ईमेल सही नहीं लगता।'),
  };
  const mobile = v => v.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  const check = name => {
    const el = form.elements[name], v = el.value.trim();
    const ok = name === 'phone' ? /^[6-9]\d{9}$/.test(mobile(v))
      : name === 'rooms' ? v === '' || (Number.isInteger(+v) && +v >= 1 && +v <= 500)
      : name === 'email' ? v === '' || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)
      : v.length >= 2;
    const f = el.closest('.f');
    f.classList.toggle('bad', !ok);
    f.querySelector('.why')?.remove();
    if (!ok) f.insertAdjacentHTML('beforeend', `<span class="why">${WHY[name]()}</span>`);
    el.setAttribute('aria-invalid', String(!ok));
    return ok;
  };
  const FIELDS = Object.keys(WHY);
  // Check a field when leaving it; once flagged, re-check as the person types.
  for (const n of FIELDS) {
    form.elements[n].addEventListener('blur', () => { if (form.elements[n].value.trim() || n === 'phone') check(n); });
    form.elements[n].addEventListener('input', () => { if (form.elements[n].closest('.f').classList.contains('bad')) check(n); });
  }
  const showErr = m => { errBox.textContent = m; errBox.hidden = !m; };

  form.addEventListener('submit', async e => {
    e.preventDefault(); showErr('');
    const bad = FIELDS.filter(n => !check(n));
    if (bad.length) { form.elements[bad[0]].focus(); return; }
    if (!form.elements.consent.checked) { showErr(T('Please tick the box so Cynatech may call you.', 'कृपया बॉक्स पर टिक करें ताकि Cynatech आपको कॉल कर सके।')); form.elements.consent.focus(); return; }
    const d = new FormData(form), btn = form.querySelector('button[type=submit]');
    const body = {
      name: d.get('name').trim(), phone: d.get('phone'), email: d.get('email').trim(), hotel: d.get('hotel').trim(), city: d.get('city').trim(),
      rooms: d.get('rooms') ? Number(d.get('rooms')) : null, wants: d.get('wants'), edition: d.get('edition'),
      message: d.get('message').trim(), lang, consent: true, website: d.get('website'),
    };
    btn.disabled = true;
    try {
      const r = await fetch('/api/enquiry', { method: 'POST', headers: { 'content-type': 'application/json', 'x-pahuna': '1' }, body: JSON.stringify(body) });
      if (r.ok) { done.hidden = false; done.focus(); form.reset(); return; }
      const j = await r.json().catch(() => ({}));
      showErr(r.status === 429 ? T('We already have your enquiry. Cynatech will call you soon.', 'आपकी जानकारी हमें मिल चुकी है। Cynatech जल्द कॉल करेगा।')
        : r.status === 422 ? T('Some details look wrong. Please check the form.', 'कुछ जानकारी सही नहीं लगती। फ़ॉर्म जाँच लें।')
        : j.message ?? T('Something went wrong. Please try again.', 'कुछ गड़बड़ हुई। फिर से कोशिश करें।'));
    } catch {
      showErr(T('No internet connection. Please try again.', 'इंटरनेट नहीं है। फिर से कोशिश करें।'));
    } finally { btn.disabled = false; }
  });
})();
