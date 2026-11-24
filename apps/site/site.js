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
  for (const el of $$('[data-hi-srcset]')) el.dataset.enSrcset = el.getAttribute('srcset');
  for (const el of $$('[data-hi-alt]')) el.dataset.enAlt = el.alt;
  const listeners = [];
  function apply() {
    document.documentElement.lang = lang;
    for (const el of $$('[data-hi]')) el.innerHTML = lang === 'hi' ? el.dataset.hi : el.dataset.en;
    for (const el of $$('[data-hi-placeholder]')) el.placeholder = lang === 'hi' ? el.dataset.hiPlaceholder : el.dataset.enPlaceholder;
    for (const el of $$('[data-hi-src]')) el.src = lang === 'hi' ? el.dataset.hiSrc : el.dataset.enSrc;
    for (const el of $$('[data-hi-srcset]')) el.srcset = lang === 'hi' ? el.dataset.hiSrcset : el.dataset.enSrcset;
    for (const el of $$('[data-hi-alt]')) el.alt = lang === 'hi' ? el.dataset.hiAlt : el.dataset.enAlt;
    for (const a of $$('a[href^="/demo/"]')) a.href = `/demo/?tour${lang === 'hi' ? '&lang=hi' : ''}${a.dataset.demoHash ?? ''}`;
    const b = $('[data-lang-toggle]');
    b.textContent = T('हिंदी', 'English');
    b.setAttribute('aria-label', T('हिंदी में देखें', 'View in English'));
    listeners.forEach(f => f());
  }
  $('[data-lang-toggle]').addEventListener('click', () => { lang = lang === 'hi' ? 'en' : 'hi'; store.set(lang); apply(); });

  /* ---------- header turns solid after the hero starts scrolling ---------- */
  const top = $('.top');
  const solid = () => top.classList.toggle('solid', scrollY > 40 || 'solid' in top.dataset); // data-solid: pages without a dark hero
  addEventListener('scroll', solid, { passive: true }); solid();

  /* ---------- rotating word in the headline ---------- */
  const WORDS = { en: ['homestay', 'hotel', 'restaurant', 'dhaba', 'café'], hi: ['होमस्टे', 'होटल', 'रेस्टोरेंट', 'ढाबा', 'कैफ़े'] };
  const word = $('.rot-word'); // home page only: terms.html and privacy.html have no headline, sliders, day line or form
  let wi = 0;
  // The word ends line 1 (which never wraps), so changing its length moves nothing else.
  const setWord = () => { if (word) word.textContent = WORDS[lang][wi % WORDS[lang].length]; };
  listeners.push(setWord);
  if (word && !calm) setInterval(() => {
    word.classList.add('out');
    setTimeout(() => {
      wi++; word.classList.remove('out'); word.classList.add('in'); setWord();
      void word.offsetWidth; // apply the start position now, so the slide-in animates (no rAF: it pauses in background tabs)
      word.classList.remove('in');
    }, 420);
  }, 2600);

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
  const hero = $('#hero-slider');
  if (hero) {
  const heroSlides = $$('.slide', hero), dotsBox = $('.dots'), nameBox = $('.slide-name', hero);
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
  }

  // Tour: tabs on the left, the matching screen on the right.
  const tour = $('#tour-slider');
  if (tour) {
  const tabs = $$('[role=tab]', tour);
  const addBars = () => tabs.forEach(t => { if (!t.querySelector('.bar')) t.insertAdjacentHTML('beforeend', '<i class="bar" data-bar aria-hidden="true"></i>'); });
  const tourTexts = $$('.tt', tour), tourShots = $$('.ts', tour);
  addBars(); listeners.push(addBars); // switching language rewrites the tab text
  slider({ root: tour, items: tourShots, controls: tabs, every: 6000, onChange: k => tourTexts.forEach((t, n) => t.classList.toggle('on', n === k)) });
  }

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

  /* ---------- scroll effects: progress line, parallax layers, the day line drawing itself ---------- */
  const barFill = $('.scrollbar i'), layers = $$('[data-speed]'), dayLine = $('#day-line');
  let ticking = false;
  const onScroll = () => {
    ticking = false;
    const y = scrollY, max = document.documentElement.scrollHeight - innerHeight;
    if (barFill) barFill.style.transform = `scaleX(${max > 0 ? y / max : 0})`;
    if (calm || !dayLine) return;
    // `translate` (not `transform`) so parallax adds to the reveal animation instead of replacing it
    for (const el of layers) if (y < innerHeight * 1.5) el.style.translate = `0 ${(y * Number(el.dataset.speed)).toFixed(1)}px`;
    const r = dayLine.getBoundingClientRect();
    dayLine.style.setProperty('--p', Math.min(1, Math.max(0, (innerHeight * .85 - r.top) / (innerHeight * .6))).toFixed(3));
  };
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(onScroll); } }, { passive: true });
  onScroll();

  /* ---------- small, safe storage for one-time things (private windows can block it) ---------- */
  const once = {
    seen: k => { try { return localStorage.getItem(k) === '1'; } catch { return false; } },
    mark: k => { try { localStorage.setItem(k, '1'); } catch { /* blocked: shown again next visit */ } },
  };

  /* ---------- welcome at the door: first visit only (?welcome shows it again, ?welcome=0 skips it) ---------- */
  // The hosts greet and the doors swing open onto the peaks, then it waits: scrolling down, a swipe up, Enter or
  // "Come in" steps through the door; Esc skips. It never moves on by itself.
  const intro = $('#intro');
  const wq = new URLSearchParams(location.search).get('welcome');
  const showIntro = intro && !calm && wq !== '0' && (!once.seen('pahuna-welcomed') || wq !== null);
  let afterIntro = [];
  const introDone = () => { const f = afterIntro; afterIntro = null; f.forEach(fn => fn()); };
  if (showIntro) {
    intro.hidden = false;
    document.body.classList.add('welcoming');
    const back = document.activeElement;
    // The photo loads only for people who see the welcome.
    const src = $('source', intro), img = $('img', intro);
    src.srcset = src.dataset.srcset; img.src = img.dataset.src;
    const timers = [];
    let ended = false;
    const end = (skip = false) => {
      if (ended) return; ended = true;
      timers.forEach(clearTimeout);
      once.mark('pahuna-welcomed');
      intro.classList.add(skip ? 'skip' : 'through');
      setTimeout(() => {
        intro.remove();
        document.body.classList.remove('welcoming'); document.body.classList.add('welcomed');
        removeEventListener('keydown', onKey, true);
        if (back && back !== document.body) back.focus?.({ preventScroll: true });
        introDone();
      }, skip ? 260 : 680);
    };
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); end(true); }
      else if (['Enter', ' ', 'ArrowDown', 'PageDown', 'End'].includes(e.key)) { e.preventDefault(); end(false); }
      else if (e.key === 'Tab') { e.preventDefault(); $('#intro-enter').focus(); }
    };
    addEventListener('keydown', onKey, true);
    $('#intro-enter').addEventListener('click', () => end(false));
    // Scroll down (mouse wheel or touchpad) or swipe up on a phone.
    intro.addEventListener('wheel', e => { if (e.deltaY > 8) end(false); }, { passive: true });
    let touchY = null;
    intro.addEventListener('touchstart', e => { touchY = e.touches[0].clientY; }, { passive: true });
    intro.addEventListener('touchmove', e => { if (touchY !== null && touchY - e.touches[0].clientY > 40) end(false); }, { passive: true });
    $('#intro-enter').focus({ preventScroll: true });
    // Start once the photo is ready (or after 400 ms anyway, the doorway has a dusk gradient behind it).
    const start = () => {
      if (ended || intro.classList.contains('play')) return;
      void intro.offsetWidth; intro.classList.add('play');
    };
    Promise.race([img.decode().catch(() => {}), new Promise(r => setTimeout(r, 400))]).then(start);
  } else { intro?.remove(); introDone(); }

  apply();

  /* ---------- back to top: appears after a screen of scrolling; keeps clear of the form's button ---------- */
  const btt = document.createElement('button');
  btt.type = 'button'; btt.className = 'btt';
  btt.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
  document.body.append(btt);
  const labelBtt = () => { const t = T('Back to top', 'ऊपर जाएँ'); btt.setAttribute('aria-label', t); btt.title = t; };
  labelBtt(); listeners.push(labelBtt);
  let submitInView = false; // the enquiry form is on screen
  const bttState = () => btt.classList.toggle('show', scrollY > innerHeight * .9 && !(submitInView && innerWidth <= 620));
  addEventListener('scroll', bttState, { passive: true }); bttState();
  btt.addEventListener('click', () => {
    scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
    $('.logo')?.focus({ preventScroll: true }); // keyboard users continue from the top
  });

  /* ---------- privacy note for new visitors (index only) ---------- */
  const pv = $('#pv');
  if (pv) {
    let pvOpen = false;
    const pvH = () => document.documentElement.style.setProperty('--pv-h', pvOpen ? `${pv.offsetHeight + 12}px` : '0px');
    const closePv = () => {
      if (!pvOpen) return;
      const hadFocus = pv.contains(document.activeElement);
      pvOpen = false; pv.hidden = true; pvH(); once.mark('pahuna-privacy-ok');
      if (hadFocus) $('#main').focus({ preventScroll: true }); // don't drop focus on <body>
    };
    if (!once.seen('pahuna-privacy-ok')) {
      const open = () => { pvOpen = true; pv.hidden = false; pvH(); };
      afterIntro ? afterIntro.push(() => setTimeout(open, 400)) : open();
    }
    $('#pv-ok').addEventListener('click', closePv);
    addEventListener('keydown', e => { if (e.key === 'Escape' && pvOpen && !document.body.classList.contains('welcoming')) closePv(); });
    addEventListener('resize', pvH, { passive: true }); listeners.push(() => requestAnimationFrame(pvH));
    $('#main').tabIndex = -1;
  }

  /* ---------- enquiry form → POST /api/enquiry (same origin; Caddy forwards it to the API) ---------- */
  const form = $('#enquiry-form'), errBox = $('#form-error'), done = $('#form-done');
  if (!form) return;
  const btn = form.querySelector('button[type=submit]');
  new IntersectionObserver(([e]) => { submitInView = e.isIntersecting; bttState(); }).observe(form); // on phones the button would sit on the fields

  // Prices: "Ask about …" scrolls here and picks that plan.
  for (const a of $$('[data-plan]')) a.addEventListener('click', e => {
    const r = form.querySelector(`input[name=wants][value="${a.dataset.plan}"]`);
    if (!r) return;
    e.preventDefault();
    r.checked = true;
    $('#enquire').scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
    history.replaceState(null, '', '#enquire');
    const lab = r.closest('label'); lab.classList.remove('flash'); void lab.offsetWidth; lab.classList.add('flash');
    setTimeout(() => form.elements.name.focus({ preventScroll: true }), calm ? 0 : 700);
  });

  // Same rules as apps/api/src/enquiry.controller.ts (the server still has the last word).
  const mobile = v => v.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  const LETTERS = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u;
  const RULES = {
    name: v => !v ? T('Please enter your name.', 'अपना नाम लिखें।')
      : /\d/.test(v) ? T('Use letters only, no numbers.', 'नाम में सिर्फ़ अक्षर लिखें, अंक नहीं।')
      : !LETTERS.test(v) ? T('Use letters only.', 'नाम में सिर्फ़ अक्षर लिखें।')
      : v.length < 2 ? T('At least 2 letters, please.', 'कम से कम 2 अक्षर लिखें।')
      : v.length > 80 ? T('At most 80 letters.', 'ज़्यादा से ज़्यादा 80 अक्षर।') : '',
    phone: v => { const d = mobile(v);
      return !d ? T('Enter your 10-digit mobile number.', 'अपना 10 अंकों का मोबाइल नंबर लिखें।')
        : d.length !== 10 ? T(`A mobile number has 10 digits; this has ${d.length}.`, `मोबाइल नंबर 10 अंकों का होता है; इसमें ${d.length} हैं।`)
        : !/^[6-9]/.test(d) ? T('Indian mobile numbers start with 6, 7, 8 or 9.', 'भारत के मोबाइल नंबर 6, 7, 8 या 9 से शुरू होते हैं।') : ''; },
    hotel: v => !v ? T('Please enter the property name.', 'होटल, होमस्टे या रेस्टोरेंट का नाम लिखें।')
      : v.length < 2 ? T('At least 2 characters, please.', 'कम से कम 2 अक्षर लिखें।') : v.length > 120 ? T('At most 120 characters.', 'ज़्यादा से ज़्यादा 120 अक्षर।') : '',
    city: v => !v ? T('Please enter the town or place.', 'शहर या जगह लिखें।')
      : v.length < 2 ? T('At least 2 characters, please.', 'कम से कम 2 अक्षर लिखें।') : v.length > 80 ? T('At most 80 characters.', 'ज़्यादा से ज़्यादा 80 अक्षर।') : '',
    rooms: v => v === '' ? '' : !/^\d+$/.test(v) || +v < 1 || +v > 500 ? T('Rooms: a whole number from 1 to 500, or leave it empty.', 'कमरे: 1 से 500 के बीच पूरी संख्या, या ख़ाली छोड़ दें।') : '',
    email: v => v === '' ? '' : v.length > 120 || !/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(v) ? T('This email address doesn’t look right, e.g. name@gmail.com.', 'यह ईमेल सही नहीं लगता, जैसे name@gmail.com।') : '',
    message: v => v.length > 1000 ? T('At most 1000 characters.', 'ज़्यादा से ज़्यादा 1000 अक्षर।') : '',
    consent: (_, el) => el.checked ? '' : T('Please tick this so Cynatech may call you.', 'इस पर टिक करें ताकि Cynatech आपको कॉल कर सके।'),
  };
  const FIELDS = Object.keys(RULES);
  const shown = new Set(); // fields whose error is on screen (re-checked as the person types, and on language change)
  const check = n => {
    const el = form.elements[n], msg = RULES[n](el.type === 'checkbox' ? '' : el.value.trim(), el);
    const box = $(`#err-${n}`), f = el.closest('.f');
    box.textContent = msg; f.classList.toggle('bad', !!msg);
    el.setAttribute('aria-invalid', String(!!msg));
    msg ? shown.add(n) : shown.delete(n);
    return !msg;
  };
  listeners.push(() => [...shown].forEach(check));

  // Typing: digits only in the mobile and rooms boxes; a pasted "+91 98765 43210" or "098765 43210" is cleaned up.
  for (const n of ['phone', 'rooms']) {
    const el = form.elements[n];
    el.addEventListener('beforeinput', e => { if (e.data && /\D/.test(e.data) && e.inputType.startsWith('insert') && e.inputType !== 'insertFromPaste') e.preventDefault(); });
    el.addEventListener('paste', e => {
      e.preventDefault();
      const t = (e.clipboardData ?? window.clipboardData).getData('text');
      const v = n === 'phone' ? mobile(t).slice(0, 10) : t.replace(/\D/g, '').slice(0, 3);
      el.value = v; el.dispatchEvent(new Event('input'));
    });
    el.addEventListener('input', () => { const d = el.value.replace(/\D/g, ''); if (d !== el.value) el.value = n === 'phone' ? mobile(d).slice(0, 10) : d.slice(0, 3); });
  }
  const msg = form.elements.message, counter = $('#msg-count');
  const count = () => { counter.textContent = `${msg.value.length} / 1000`; counter.classList.toggle('near', msg.value.length >= 900); };
  msg.addEventListener('input', count); count();

  // Check a field when leaving it (if something was typed); once flagged, re-check on every change.
  for (const n of FIELDS) {
    const el = form.elements[n];
    el.addEventListener('blur', () => { if (n !== 'consent' && (el.value.trim() || shown.has(n))) check(n); });
    el.addEventListener(n === 'consent' ? 'change' : 'input', () => { if (shown.has(n)) check(n); });
  }
  const showErr = m => { errBox.textContent = m; errBox.hidden = !m; };
  // When the enquiry can't be saved (the Pahuna server is down or not set up yet: the website runs on its own,
  // infra/site), offer WhatsApp with the details already typed, so no enquiry is lost.
  const WA = '919411134142';
  const offerWhatsApp = (m, b) => {
    showErr(m);
    const text = [T('Pahuna enquiry', 'Pahuna पूछताछ'), `${T('Name', 'नाम')}: ${b.name}`, `${T('Mobile', 'मोबाइल')}: ${b.phone}`, b.email && `Email: ${b.email}`,
      `${T('Property', 'प्रॉपर्टी')}: ${b.hotel}, ${b.city}`, b.rooms && `${T('Rooms', 'कमरे')}: ${b.rooms}`, `${T('Wants', 'चाहिए')}: ${b.wants} · ${b.edition}`, b.message].filter(Boolean).join('\n');
    const a = document.createElement('a');
    a.href = `https://wa.me/${WA}?text=${encodeURIComponent(text)}`; a.target = '_blank'; a.rel = 'noopener'; a.className = 'wa-send';
    a.textContent = T('Send it on WhatsApp instead', 'इसके बजाय WhatsApp पर भेजें');
    errBox.append(' ', a);
  };
  const busy = on => { btn.disabled = on; btn.setAttribute('aria-busy', String(on)); btn.firstElementChild.textContent = on ? T('Sending…', 'भेज रहे हैं…') : T('Send, and get a call', 'कॉल के लिए भेजें'); };
  let sending = false;

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (sending) return; // no double submit
    showErr('');
    const bad = FIELDS.filter(n => !check(n));
    if (bad.length) { form.elements[bad[0]].focus(); return; }
    const d = new FormData(form);
    const body = {
      name: d.get('name').trim(), phone: mobile(d.get('phone')), email: d.get('email').trim(), hotel: d.get('hotel').trim(), city: d.get('city').trim(),
      rooms: d.get('rooms') ? Number(d.get('rooms')) : null, wants: d.get('wants'), edition: d.get('edition'),
      message: d.get('message').trim(), lang, consent: true, website: d.get('website'),
    };
    sending = true; busy(true);
    try {
      const r = await fetch('/api/enquiry', { method: 'POST', headers: { 'content-type': 'application/json', 'x-pahuna': '1' }, body: JSON.stringify(body) });
      if (r.ok) { done.hidden = false; done.focus(); form.reset(); count(); return; }
      // The website runs apart from the Pahuna server (infra/site). If that server is down or not set up yet
      // (503/502/404), offer WhatsApp with the details filled in, so the enquiry isn't lost.
      if (r.status >= 500 || r.status === 404) {
        offerWhatsApp(T('We couldn’t send it just now. Call +91 94111 34142, or:', 'अभी भेज नहीं पाए। कॉल करें +91 94111 34142, या:'), body);
        return;
      }
      const j = await r.json().catch(() => ({}));
      showErr(r.status === 429 ? T('We already have your enquiry. Cynatech will call you soon.', 'आपकी जानकारी हमें मिल चुकी है। Cynatech जल्द कॉल करेगा।')
        : r.status === 422 ? T('Some details look wrong. Please check the form.', 'कुछ जानकारी सही नहीं लगती। फ़ॉर्म जाँच लें।')
        : j.message ?? T('Something went wrong. Please try again.', 'कुछ गड़बड़ हुई। फिर से कोशिश करें।'));
    } catch {
      showErr(T('No internet connection. Please try again.', 'इंटरनेट नहीं है। फिर से कोशिश करें।'));
    } finally { sending = false; busy(false); }
  });

  /* ---------- prices: from the console (GET /api/site/prices), Monthly or Annual ---------- */
  // The page's own numbers (D-10) stay if the API can't be reached (a local preview, or the cloud is down).
  const PRICES = { rooms: { m: 699, months: 10, basis: 'flat' }, rest: { m: 799, months: 10, basis: 'flat' }, both: { m: 1099, months: 10, basis: 'flat' } };
  const rs = n => '₹' + Math.round(n).toLocaleString('en-IN');
  let period = 'monthly';
  try { if (sessionStorage.getItem('pahuna-period') === 'yearly') period = 'yearly'; } catch { /* private window */ }
  function renderPrices() {
    const toggle = $('.bill-toggle');
    if (!toggle) return;   // terms.html, privacy.html
    toggle.setAttribute('aria-label', T('Billing', 'बिलिंग'));
    const free = Math.max(...Object.values(PRICES).map(p => 12 - p.months));
    for (const b of $$('[data-period]', toggle)) b.setAttribute('aria-pressed', String(b.dataset.period === period));
    const pill = $('[data-save-pill]');
    pill.hidden = free < 1;
    pill.textContent = free === 2 ? T('Save about 2 months', 'लगभग 2 महीने की बचत') : T(`Save ${free} months`, `${free} महीने की बचत`);
    for (const [k, p] of Object.entries(PRICES)) {
      const room = p.basis === 'per_room' ? T(' per room', ' प्रति कमरा') : '';
      const amt = $(`[data-price="${k}"]`), note = $(`[data-price-note="${k}"]`);
      if (!amt) continue;
      const year = p.m * p.months, saved = p.m * 12 - year;
      if (period === 'yearly') {
        amt.innerHTML = `<b>${rs(year)}</b><span>${T(`/ year${room} + GST`, `/ साल${room} + GST`)}</span>`;
        note.innerHTML = saved > 0 ? T(`That’s ${rs(year / 12)} a month. <b>You save ${rs(saved)}</b>`, `यानी ${rs(year / 12)} महीना। <b>${rs(saved)} की बचत</b>`) : '';
      } else {
        amt.innerHTML = `<b>${rs(p.m)}</b><span>${T(`/ month${room} + GST`, `/ महीना${room} + GST`)}</span>`;
        note.innerHTML = saved > 0 ? T(`or ${rs(year)} a year: ${12 - p.months} months free`, `या ${rs(year)} साल का: ${12 - p.months} महीने मुफ़्त`) : '';
      }
    }
    for (const el of $$('[data-pm]')) {
      const k = el.dataset.pm;
      el.textContent = k === 'free' ? String(free) : k === 'min' ? rs(Math.min(...Object.values(PRICES).map(p => p.m))) : PRICES[k] ? rs(PRICES[k].m) : el.textContent;
    }
  }
  listeners.push(renderPrices);
  for (const b of $$('.bill-toggle [data-period]')) b.addEventListener('click', () => {
    period = b.dataset.period;
    try { sessionStorage.setItem('pahuna-period', period); } catch { /* private window */ }
    renderPrices();
  });
  const getJson = url => fetch(url, { headers: { accept: 'application/json' } }).then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));
  if ($('.bill-toggle')) getJson('/api/site/prices').then(d => {
    for (const p of d.prices ?? []) if (PRICES[p.plan] && p.monthlyPaise > 0) PRICES[p.plan] = { m: p.monthlyPaise / 100, months: p.yearlyMonths, basis: p.basis };
    renderPrices();
  }).catch(() => { /* keep the page's prices */ });
  renderPrices();

  /* ---------- clients (GET /api/site/clients): shown only when Cynatech has turned some on ---------- */
  const clientsSec = $('#clients');
  if (clientsSec) getJson('/api/site/clients').then(d => {
    const list = (d.clients ?? []).filter(c => c && c.name);
    if (!list.length) return;
    const box = $('[data-clients]'), track = $('.marquee-track', box);
    const esc = v => String(v ?? '').replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);
    const initials = n => n.split(/\s+/).filter(w => /^[\p{L}\p{N}]/u.test(w)).slice(0, 2).map(w => [...w][0]).join('').toUpperCase();
    const item = (c, copy) => `<li class="client"${copy ? ' aria-hidden="true"' : ''}>${c.logo && /^https:\/\//.test(c.logo)
      ? `<span class="logo"><img src="${esc(c.logo)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></span>`
      : `<span class="logo mono" aria-hidden="true">${esc(initials(c.name))}</span>`}<div><b>${esc(c.name)}</b>${c.city ? `<small>${esc(c.city)}</small>` : ''}</div></li>`;
    // Enough clients to fill a wide screen: a slow loop (the list twice, the copy hidden from screen readers).
    // Fewer: a still, centred row.
    const moving = list.length >= 5 && !calm;
    track.innerHTML = list.map(c => item(c)).join('') + (moving ? list.map(c => item(c, true)).join('') : '');
    box.classList.add(moving ? 'moving' : 'static');
    if (moving) box.style.setProperty('--marquee-s', `${Math.max(30, list.length * 6)}s`);
    // A logo that doesn't load becomes the initials.
    for (const img of $$('img', track)) img.addEventListener('error', () => {
      const span = img.parentElement, name = span.nextElementSibling?.querySelector('b')?.textContent ?? '';
      span.classList.add('mono'); span.setAttribute('aria-hidden', 'true'); span.textContent = initials(name);
    });
    clientsSec.hidden = false;
  }).catch(() => { /* no list: the section stays hidden */ });
})();
