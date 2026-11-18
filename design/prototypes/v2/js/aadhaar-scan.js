// Live Aadhaar QR scan for the demo: opens the camera (or reads a photo or screenshot of the QR), reads the Aadhaar QR
// on a card, PVC copy, letter, e-Aadhaar, DigiLocker copy or the mAadhaar app, and decodes it right here in the browser.
// Nothing is sent anywhere and nothing is kept: closing the demo forgets it. Same reading and decoding as the product
// (apps/web/src/ui/qr-reader.ts, packages/domain/src/guest-id.ts): the Secure QR (one long number), the old XML QR of
// cards before about 2019 and other Aadhaar XML, or a print shop's QR with the number in plain text. The product also
// checks UIDAI's signature on the server, which this static demo can't do.
// QR reading: the browser's BarcodeDetector where it exists (Android, Mac) taking turns with ZXing in WebAssembly
// (vendor/), which is also the only reader on Windows. A small dense QR (PVC card, a photo of the card on a phone) is
// read from the middle of the picture at full sharpness, with zoom where the phone has it.

const ZX = { js: 'vendor/zxing-reader-3.1.6.js', wasm: 'vendor/zxing_reader-3.1.6.wasm' };
let zxingLoad = null;
const loadZxing = () => zxingLoad ??= new Promise((ok, fail) => {
  const s = document.createElement('script'); s.src = ZX.js; s.async = true;
  s.onload = () => {
    const base = new URL(ZX.wasm, document.baseURI).href;
    window.ZXingWASM.prepareZXingModule({ overrides: { locateFile: (p, prefix) => p.endsWith('.wasm') ? base : prefix + p } });
    ok(window.ZXingWASM);
  };
  s.onerror = () => { zxingLoad = null; fail(new Error('zxing')); };
  document.head.append(s);
});

let qrDet = null;
const qrDetector = () => qrDet ??= (async () => {
  if (!('BarcodeDetector' in window)) return null;
  try { const f = await (window.BarcodeDetector.getSupportedFormats?.() ?? ['qr_code']); return f.includes('qr_code') ? new window.BarcodeDetector({formats:['qr_code']}) : null; }
  catch { return null; }
})();
const qrDetect = async (d, src) => (await d.detect(src).catch(() => []))[0]?.rawValue || null;
async function zxRead(c){
  const Z = await loadZxing(), x = c.getContext('2d', {willReadFrequently:true});
  const r = await Z.readBarcodes(x.getImageData(0, 0, c.width, c.height), {formats:['QRCode'], tryHarder:true, maxNumberOfSymbols:1}).catch(() => []);
  return r.find(b => b.isValid)?.text || null;
}
function qrDraw(c, src, sx, sy, sw, sh, k = 1){
  c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
  const x = c.getContext('2d', {willReadFrequently:true}); x.imageSmoothingQuality = 'high'; x.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c;
}
async function qrReader(){
  const d = await qrDetector();
  if (!d) await loadZxing();
  const crop = document.createElement('canvas'), whole = document.createElement('canvas'), big = document.createElement('canvas');
  let turn = 0;
  const enlarged = c => qrDraw(big, c, 0, 0, c.width, c.height, Math.min(2, 2000 / c.width)); // tiny squares read better enlarged
  return async v => {
    const W = v.videoWidth, H = v.videoHeight; if (!W) return null;
    const t = turn++, side = Math.round(Math.min(W, H) * 0.8);
    const middle = () => qrDraw(crop, v, (W - side) / 2, (H - side) / 2, side, side); // the guide frame, at full sharpness
    if (d) return t % 3 === 0 ? qrDetect(d, v) : t % 3 === 1 ? qrDetect(d, middle()) : zxRead(t % 2 ? enlarged(middle()) : middle());
    if (t % 4 === 3) return zxRead(qrDraw(whole, v, 0, 0, W, H, Math.min(1, 1280 / Math.max(W, H))));
    return zxRead(t % 2 ? enlarged(middle()) : middle());
  };
}
/** A QR in a photo or screenshot: quick looks, then the full picture, then overlapping pieces at full size. */
async function readQrFromFile(file, slow){
  const bmp = await createImageBitmap(file);
  try {
    const d = await qrDetector(), W = bmp.width, H = bmp.height, c = document.createElement('canvas');
    const cap = n => Math.min(1, n / Math.max(W, H));
    const look = async (sx, sy, sw, sh, k) => { qrDraw(c, bmp, sx, sy, sw, sh, k); return (d && await qrDetect(d, c)) || zxRead(c); };
    if (d) { const r = await qrDetect(d, bmp); if (r) return r; }
    let r = await look(0, 0, W, H, cap(1600)); if (r) return r;
    slow?.();
    if (cap(1600) < 1) { r = await look(0, 0, W, H, cap(4000)); if (r) return r; }
    for (const [n, k] of [[2, 1], [3, 1], [3, 2]]) { // pieces at full size, then enlarged 2x for tiny squares
      const tw = Math.min(W, W / n * 1.5), th = Math.min(H, H / n * 1.5);
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const sx = Math.min(W - tw, Math.max(0, W / n * (i + 0.5) - tw / 2)), sy = Math.min(H - th, Math.max(0, H / n * (j + 0.5) - th / 2));
        r = await look(sx, sy, tw, th, Math.min(k, 2400 / Math.max(tw, th))); if (r) return r;
      }
    }
    return null;
  } finally { bmp.close(); }
}

const genderOf = g => { g = String(g || '').trim().toUpperCase(); return g === 'M' || g === 'MALE' ? 'M' : g === 'F' || g === 'FEMALE' ? 'F' : g === 'T' || g === 'TRANSGENDER' ? 'T' : g; };

// ---- the Secure QR: one long decimal number = gzip( [V2…] fields separated by byte 255 + photo + 256-byte signature )
const QR_FIELDS = ['indicator', 'ref', 'name', 'dob', 'gender', 'careOf', 'district', 'landmark', 'house', 'location', 'pincode', 'postOffice', 'state', 'street', 'subDistrict', 'vtc'];
const inflate = async (bytes, kind) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream(kind))).arrayBuffer());
async function decodeSecureQr(d){
  if (!/^\d{100,12000}$/.test(d)) throw new Error('not_secure_qr');
  let hex = BigInt(d).toString(16); if (hex.length % 2) hex = '0' + hex;
  const gz = new Uint8Array(hex.length / 2); for (let i = 0; i < gz.length; i++) gz[i] = parseInt(hex.substr(i * 2, 2), 16);
  let data = null;
  for (const kind of ['gzip', 'deflate']) { try { data = await inflate(gz, kind); break; } catch { /* next */ } } // UIDAI uses gzip; zlib accepted too
  if (!data || data.length < 296) throw new Error('not_secure_qr');
  const parts = []; let at = 0;
  if (data[0] === 0x56 && data[1] >= 0x30 && data[1] <= 0x39) { const end = data.indexOf(255); if (end > 1 && end <= 4) at = end + 1; } // "V2", "V3"…: newer QRs
  for (let i = at; i < data.length - 256 && parts.length < QR_FIELDS.length; i++) if (data[i] === 255) { parts.push(new TextDecoder().decode(data.subarray(at, i))); at = i + 1; }
  if (parts.length < QR_FIELDS.length) throw new Error('not_secure_qr');
  const f = Object.fromEntries(QR_FIELDS.map((k, i) => [k, parts[i].trim()]));
  if (!/^\d{4}/.test(f.ref) || !/^\d$/.test(f.indicator)) throw new Error('not_secure_qr');
  const y = (f.dob.match(/(\d{4})/) || [])[1];
  const place = [f.vtc || f.location, f.district].filter((s, i, a) => s && a.indexOf(s) === i).join(', ');
  return {last4:f.ref.slice(0, 4), name:f.name, gender:genderOf(f.gender), birthYear: y ? +y : null, careOf:f.careOf, place, state:f.state, pincode:f.pincode};
}

// ---- the old QR (before about 2019) and other Aadhaar XML: no signature. aadhaarValid is in desk.js.
function parseOldQr(text){
  const box = document.createElement('textarea'), a = {}; let tags = 0;
  for (const tag of text.matchAll(/<\s*(PrintLetterBarcodeData|QPDB|QDB|QDA|UidData|Poi|Poa|OfflinePaperlessKyc|KycRes)(?![\w-])([^>]*)>?/gi)) {
    tags++;
    for (const m of tag[2].matchAll(/([A-Za-z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) { const k = m[1].toLowerCase(); if (!a[k]) { box.innerHTML = m[2] ?? m[3] ?? ''; a[k] = box.value.trim(); } }
  }
  if (!tags) throw new Error('not_aadhaar_qr');
  const pick = (...k) => k.map(x => a[x]).find(Boolean) || '';
  const uid = pick('uid', 'u').replace(/[\s-]/g, ''), ref = pick('referenceid');
  const last4 = /^\d{12}$/.test(uid) ? (aadhaarValid(uid) ? uid.slice(8) : null) : /^[x*X]{8}\d{4}$/.test(uid) ? uid.slice(8) : !uid && /^\d{4}/.test(ref) ? ref.slice(0, 4) : null;
  if (!last4) throw new Error('not_aadhaar_qr');
  const name = pick('name', 'n'); if (!name) throw new Error('not_aadhaar_qr');
  const yob = pick('yob', 'y'), y = /^\d{4}$/.test(yob) ? yob : (pick('dob', 'd').match(/(?:^|\D)(\d{4})(?:\D|$)/) || [])[1];
  const place = [pick('vtc', 'loc'), pick('dist')].filter((s, i, l) => s && l.indexOf(s) === i).join(', ');
  return {last4, name, gender:genderOf(pick('gender', 'g')), birthYear: y ? +y : null, careOf:pick('co', 'careof'), place, state:pick('state'), pincode:pick('pc'), old:true};
}
/** A print shop's own QR with the 12 digits in plain text: the number only (last 4 kept). */
function numberInText(text){
  const found = [...new Set([...text.matchAll(/(?<!\d)([2-9]\d{3})[ -]?(\d{4})[ -]?(\d{4})(?!\d)/g)].map(m => m[1] + m[2] + m[3]).filter(aadhaarValid))];
  return found.length === 1 ? {last4:found[0].slice(8), name:'', gender:'', birthYear:null, careOf:'', place:'', state:'', pincode:'', old:true} : null;
}
async function decodeAadhaarQr(text){
  const s = String(text);
  if (s.includes('<')) { try { return parseOldQr(s); } catch { /* plain text below */ } }
  else if (/^\d{100,}$/.test(s.replace(/\s/g, ''))) return decodeSecureQr(s.replace(/\s/g, ''));
  const n = numberInText(s); if (n) return n;
  throw new Error('not_secure_qr');
}
/** What a QR that isn't Aadhaar was, in words for the desk. */
function otherQrText(text){
  const t = String(text).trim();
  if (/^upi:/i.test(t)) return L('This is a payment (UPI) QR, not Aadhaar. Scan the big QR on the Aadhaar card, or type the 12 digits.', 'यह भुगतान (UPI) का QR है, आधार का नहीं। आधार कार्ड का बड़ा QR स्कैन करें, या 12 अंक लिखें।');
  if (/^(https?:\/\/|www\.)/i.test(t)) return L('This QR is a web link, not Aadhaar details. Some print shops put their own QR on PVC copies. Scan the QR printed by UIDAI, or type the 12 digits.', 'यह QR एक वेब लिंक है, आधार की जानकारी नहीं। कुछ दुकानें PVC कॉपी पर अपना QR छाप देती हैं। UIDAI का छपा QR स्कैन करें, या 12 अंक लिखें।');
  return L('This QR has no Aadhaar details. Scan the big QR on the Aadhaar card, e-Aadhaar or mAadhaar, or type the 12 digits.', 'इस QR में आधार की जानकारी नहीं है। आधार कार्ड, e-Aadhaar या mAadhaar का बड़ा QR स्कैन करें, या 12 अंक लिखें।');
}

// ---- the camera window: its own overlay, outside the demo's render loop
function openAadhaarScanner({onRead, onSample}){
  const box = document.createElement('div');
  box.className = 'qrscan';
  box.innerHTML = `<div class="qrscan-card" role="dialog" aria-modal="true" aria-label="${L('Scan Aadhaar QR', 'आधार QR स्कैन करें')}">
    <div class="qrscan-head"><b>${L('Scan Aadhaar QR', 'आधार QR स्कैन करें')}</b><button class="btn ghost icon" data-x>${ic('x')}</button></div>
    <div class="qrscan-view"><video playsinline muted></video><i class="qrscan-frame"></i><div class="qrscan-zoom" role="group" aria-label="${L('Zoom', 'ज़ूम')}" hidden></div><p class="qrscan-msg">${L('Starting the camera…', 'कैमरा शुरू हो रहा है…')}</p></div>
    <p class="small muted qrscan-hint">${L('Hold the QR on the Aadhaar card, PVC copy, e-Aadhaar, DigiLocker or mAadhaar inside the frame and keep steady. A small QR: use 2× zoom and hold the phone a little further away, so it can focus.', 'आधार कार्ड, PVC कॉपी, e-Aadhaar, DigiLocker या mAadhaar का QR फ़्रेम के अंदर रखें और हाथ स्थिर रखें। छोटा QR हो तो 2× ज़ूम करें और फ़ोन थोड़ा दूर रखें, ताकि फ़ोकस हो सके।')}</p>
    <p class="small qrscan-hint qrscan-photo-msg">${L('Still not reading? Take a photo of the QR, or pick a photo or screenshot the guest sent you.', 'फिर भी नहीं पढ़ रहा? QR की फ़ोटो लें, या मेहमान की भेजी फ़ोटो/स्क्रीनशॉट चुनें।')}</p>
    <p class="xs muted qrscan-hint">${ic('lock', 'sm')} ${L('Read inside your browser only. Nothing is sent or saved; closing the demo forgets it.', 'सिर्फ़ आपके ब्राउज़र में पढ़ा जाता है। कुछ भेजा या सेव नहीं होता।')}</p>
    <div class="qrscan-foot"><input type="file" accept="image/*" hidden data-file><button class="btn" data-photo>${L('Photo or screenshot of the QR', 'QR की फ़ोटो या स्क्रीनशॉट')}</button><button class="btn" data-sample>${L('No card handy? Use a sample', 'कार्ड नहीं है? सैंपल लें')}</button><button class="btn" data-x>${L('Cancel', 'रद्द करें')}</button></div></div>`;
  document.body.append(box);
  const video = box.querySelector('video'), msg = box.querySelector('.qrscan-msg'), zoomBox = box.querySelector('.qrscan-zoom');
  let stream = null, stopped = false, timer, track = null, zoomTouched = false;
  const close = () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()); box.remove(); removeEventListener('keydown', esc, true); };
  const esc = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  addEventListener('keydown', esc, true);
  box.querySelectorAll('[data-x]').forEach(b => b.onclick = close);
  box.querySelector('[data-sample]').onclick = () => { close(); onSample(); };
  const done = async text => { try { const r = await decodeAadhaarQr(text); close(); onRead(r); return true; } catch { return false; } };
  const file = box.querySelector('[data-file]'), photoMsg = box.querySelector('.qrscan-photo-msg');
  box.querySelector('[data-photo]').onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files?.[0]; file.value = ''; if (!f) return;
    photoMsg.textContent = L('Reading the photo…', 'फ़ोटो पढ़ी जा रही है…'); photoMsg.classList.remove('bad');
    const text = await readQrFromFile(f, () => { photoMsg.textContent = L('Looking closer at the photo…', 'फ़ोटो को और ध्यान से पढ़ रहे हैं…'); }).catch(() => null);
    if (text && await done(text)) return;
    const side = text ? 0 : await createImageBitmap(f).then(b => { const m = Math.max(b.width, b.height); b.close(); return m; }).catch(() => 0);
    // A photo forwarded on WhatsApp is shrunk to about 1,000 px: too small for an Aadhaar QR's squares.
    if (side && side < 1700) { photoMsg.textContent = L('This photo is too small to read the QR: WhatsApp shrinks photos. Ask the guest to send it as a Document (or HD), or scan the QR on their phone screen with 2× zoom.', 'यह फ़ोटो QR पढ़ने के लिए बहुत छोटी है: WhatsApp फ़ोटो छोटी कर देता है। मेहमान से इसे Document (या HD) के रूप में भेजने को कहें, या उनके फ़ोन की स्क्रीन पर QR को 2× ज़ूम से स्कैन करें।'); photoMsg.classList.add('bad'); return; }
    photoMsg.textContent = text ? otherQrText(text) : L('No QR found in that photo. Take it again with the QR big and sharp, in good light, or zoom into the photo and take a screenshot.', 'फ़ोटो में QR नहीं मिला। QR बड़ा और साफ़, अच्छी रोशनी में फिर से लें, या फ़ोटो ज़ूम करके स्क्रीनशॉट लें।');
    photoMsg.classList.add('bad');
  };
  const say = (t, bad) => { msg.textContent = t; msg.classList.toggle('bad', !!bad); msg.hidden = false; };
  const setZoom = (z, byHand = true) => {
    if (byHand) zoomTouched = true;
    track?.applyConstraints({advanced:[{zoom:z}]}).catch(() => {});
    zoomBox.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.z === z)));
  };
  (async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) { say(L('This browser can’t use a camera here. Use a photo of the QR, or the sample.', 'यह ब्राउज़र यहाँ कैमरा नहीं चला सकता। QR की फ़ोटो या सैंपल लें।'), true); return; }
    const big = !!(await qrDetector()); // the phone's own detector keeps up with 4K video
    try { stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment', width:{ideal: big ? 3840 : 1920}, height:{ideal: big ? 2160 : 1080}}, audio:false}); }
    catch { say(L('The camera is blocked or missing. Allow it in the browser (the camera icon in the address bar), or use a photo of the QR.', 'कैमरा बंद है या नहीं मिला। ब्राउज़र में अनुमति दें, या QR की फ़ोटो लें।'), true); return; }
    if (stopped) { stream.getTracks().forEach(t => t.stop()); return; }
    track = stream.getVideoTracks()[0] || null;
    await track?.applyConstraints({advanced:[{focusMode:'continuous'}]}).catch(() => {});
    const zc = track?.getCapabilities?.().zoom;
    if (zc && zc.max >= 1.5) {
      zoomBox.innerHTML = [1, 2, 3, 4].filter(z => z <= Math.min(zc.max, 4)).map(z => `<button type="button" data-z="${z}" aria-pressed="${z === 1}">${z}×</button>`).join('');
      zoomBox.querySelectorAll('button').forEach(b => b.onclick = () => setZoom(+b.dataset.z));
      zoomBox.hidden = false;
      if (zc.max >= 2) timer = setTimeout(() => { if (!stopped && !zoomTouched) setZoom(2, false); }, 4000); // nothing read yet: 2x
    }
    video.srcObject = stream; await video.play().catch(() => {});
    msg.hidden = true;
    let read;
    try { read = await qrReader(); } catch { say(L('The QR reader could not load. Check the internet and try again.', 'QR रीडर लोड नहीं हुआ।'), true); return; }
    let lastBad = 0;
    const look = async () => {
      if (stopped) return;
      const text = await read(video).catch(() => null);
      if (stopped) return;
      if (text && await done(text)) return;
      if (text && Date.now() - lastBad > 3500) { lastBad = Date.now(); say(otherQrText(text), true); setTimeout(() => { if (!stopped) msg.hidden = true; }, 3300); }
      setTimeout(look, 60);
    };
    look();
  })();
}
