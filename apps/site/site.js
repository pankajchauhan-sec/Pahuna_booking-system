// pahuna.cynatech.in: Hindi/English, the rotating headline, the two screen sliders, scroll reveals and the enquiry form.
// No libraries. Autoplay and animation stay off for people who ask for reduced motion.
(() => {
  document.documentElement.classList.add('js');
  const $ = s => document.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const store = { get: () => { try { return localStorage.getItem('pahuna-lang'); } catch { return null; } }, set: v => { try { localStorage.setItem('pahuna-lang', v); } catch { /* private window */ } } };

  /* ---------- language ---------- */
  const qs = new URLSearchParams(location.search).get('lang');
  let lang = qs === 'hi' || qs === 'en' ? qs : store.get() ?? (navigator.language?.startsWith('hi') ? 'hi' : 'en');
  const T = (en, hi) => (lang === 'hi' ? hi : en);
  for (const el of $$('[data-hi]')) el.dataset.en = el.innerHTML;
  for (const el of $$('[data-hi-placeholder]')) el.dataset.enPlaceholder = el.placeholder;
  for (const el of $$('[data-hi-src]')) el.dataset.enSrc = el.getAttribute('src');
  const listeners = [];
  function apply() {
    document.documentElement.lang = lang;
    for (const el of $$('[data-hi]')) el.innerHTML = lang === 'hi' ? el.dataset.hi : el.dataset.en;
    for (const el of $$('[data-hi-placeholder]')) el.placeholder = lang === 'hi' ? el.dataset.hiPlaceholder : el.dataset.enPlaceholder;
    for (const el of $$('[data-hi-src]')) el.src = lang === 'hi' ? el.dataset.hiSrc : el.dataset.enSrc;
    for (const a of $$('a[href^="/demo/"]')) a.href = `/demo/?tour${lang === 'hi' ? '&lang=hi' : ''}`;
    const b = $('[data-lang-toggle]');
    b.textContent = T('हिंदी', 'English');
    b.setAttribute('aria-label', T('हिंदी में देखें', 'View in English'));
    listeners.forEach(f => f());
  }
  $('[data-lang-toggle]').addEventListener('click', () => { lang = lang === 'hi' ? 'en' : 'hi'; store.set(lang); apply(); });

  /* ---------- header turns solid after the hero starts scrolling ---------- */
  const top = $('.top');
  const solid = () => top.classList.toggle('solid', scrollY > 40);
  addEventListener('scroll', solid, { passive: true }); solid();

  /* ---------- rotating word in the headline ---------- */
  const WORDS = { en: ['homestay', 'hotel', 'restaurant', 'dhaba', 'café'], hi: ['होमस्टे', 'होटल', 'रेस्टोरेंट', 'ढाबा', 'कैफ़े'] };
  const word = $('.rot-word'), rot = $('.rot');
  let wi = 0;
  const fitRot = () => { // the box takes the width of the current word, so the line doesn't jump
    rot.style.width = `${word.getBoundingClientRect().width}px`;
  };
  const setWord = () => { word.textContent = WORDS[lang][wi % WORDS[lang].length]; fitRot(); };
  listeners.push(setWord);
  if (!calm) setInterval(() => {
    word.classList.add('out');
    setTimeout(() => {
      wi++; word.classList.remove('out'); word.classList.add('in'); setWord();
      void word.offsetWidth; // apply the start position now, so the slide-in animates (no rAF: it pauses in background tabs)
      word.classList.remove('in');
    }, 420);
  }, 2600);
  addEventListener('resize', fitRot);

  /* ---------- a small slider used twice ---------- */
  function slider({ root, items, controls, onChange, every }) {
    let i = 0, timer = null, stopped = calm, visible = true, hovering = false;
    const go = (n, user = false) => {
      i = (n + items.length) % items.length;
      items.forEach((el, k) => el.classList.toggle('on', k === i));
      controls.forEach((c, k) => { c.setAttribute('aria-selected', String(k === i)); c.tabIndex = k === i ? 0 : -1; });
      onChange?.(i);
      if (user) stopped = true; // someone chose a screen: stop moving under them
      schedule();
    };
    // Progress bars ([data-bar]) fill up over the time until the next slide; they reset whenever the timer does.
    const schedule = () => {
      clearTimeout(timer);
      const bars = $$('[data-bar]', root);
      bars.forEach(b => b.classList.remove('run'));
      if (stopped || !visible || hovering) return;
      for (const b of bars) {
        if (b.dataset.bar !== 'all' && !b.closest('[aria-selected=true]')) continue;
        void b.offsetWidth; // restart the transition from empty
        b.style.setProperty('--dur', `${every}ms`); b.classList.add('run');
      }
      timer = setTimeout(() => go(i + 1), every);
    };
    controls.forEach((c, k) => {
      c.addEventListener('click', () => go(k, true));
      c.addEventListener('keydown', e => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); go(i + (e.key === 'ArrowRight' ? 1 : -1), true); controls[i].focus(); }
      });
    });
    root.addEventListener('mouseenter', () => { hovering = true; schedule(); });
    root.addEventListener('mouseleave', () => { hovering = false; schedule(); });
    let x0 = null;
    root.addEventListener('touchstart', e => { x0 = e.touches[0].clientX; }, { passive: true });
    root.addEventListener('touchend', e => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 40) go(i + (dx < 0 ? 1 : -1), true); x0 = null; });
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; schedule(); }, { threshold: .3 }).observe(root);
    document.addEventListener('visibilitychange', () => { visible = !document.hidden; schedule(); });
    go(0);
    return { go, current: () => i };
  }

  // Hero: screenshots in the device frame, with dots and a progress line.
  const hero = $('#hero-slider'), heroSlides = $$('.slide', hero), dotsBox = $('.dots'), nameBox = $('.slide-name', hero);
  const dots = heroSlides.map(() => {
    const b = document.createElement('button');
    b.type = 'button'; b.setAttribute('role', 'tab');
    dotsBox.append(b); return b;
  });
  const bar = $('.progress i', hero); bar.dataset.bar = 'all';
  const labelDots = () => dots.forEach((b, k) => b.setAttribute('aria-label', lang === 'hi' ? heroSlides[k].dataset.nameHi : heroSlides[k].dataset.name));
  const heroS = slider({ root: hero.parentElement, items: heroSlides, controls: dots, every: 5000,
    onChange: k => { nameBox.textContent = lang === 'hi' ? heroSlides[k].dataset.nameHi : heroSlides[k].dataset.name; } });
  listeners.push(labelDots, () => { const s = heroSlides[heroS.current()]; nameBox.textContent = lang === 'hi' ? s.dataset.nameHi : s.dataset.name; });

  // Tour: tabs on the left, the matching screen on the right.
  const tour = $('#tour-slider'), tabs = $$('[role=tab]', tour);
  const addBars = () => tabs.forEach(t => { if (!t.querySelector('.bar')) t.insertAdjacentHTML('beforeend', '<i class="bar" data-bar aria-hidden="true"></i>'); });
  const tourTexts = $$('.tt', tour), tourShots = $$('.ts', tour);
  addBars(); listeners.push(addBars); // switching language rewrites the tab text
  slider({ root: tour, items: tourShots, controls: tabs, every: 6000, onChange: k => tourTexts.forEach((t, n) => t.classList.toggle('on', n === k)) });

  /* ---------- reveal on scroll, count-up numbers ---------- */
  const countUp = el => {
    const to = Number(el.dataset.to), t0 = performance.now(), dur = 1200;
    const step = t => { const p = Math.min(1, (t - t0) / dur); el.textContent = String(Math.round(to * (1 - Math.pow(1 - p, 3)))); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  };
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    e.target.classList.add('in'); io.unobserve(e.target);
    if (!calm) $$('.count', e.target).forEach(countUp);
  }), { threshold: .15, rootMargin: '0px 0px -40px 0px' });
  $$('.reveal').forEach(el => io.observe(el));

  apply();

  /* ---------- enquiry form → POST /api/enquiry (same origin; Caddy forwards it to the API) ---------- */
  const form = $('#enquiry-form'), errBox = $('#form-error'), done = $('#form-done');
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
