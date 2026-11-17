// Live Aadhaar QR scan for the demo: opens the camera (or reads a photo of the QR), reads the Aadhaar QR on a card,
// letter, e-Aadhaar or the mAadhaar app, and decodes it right here in the browser. Nothing is sent anywhere and nothing
// is kept: closing the demo forgets it. Same decoding as the product (packages/domain/src/guest-id.ts): the Secure QR
// (one long number) and the old XML QR of cards printed before about 2019. The product also checks UIDAI's signature
// on the server, which this static demo can't do.
// QR reading: the browser's BarcodeDetector where it exists (Android, Mac) taking turns with ZXing in WebAssembly
// (vendor/), which is also the only reader on Windows.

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

async function qrDetector(){
  if (!('BarcodeDetector' in window)) return null;
  try { const f = await (window.BarcodeDetector.getSupportedFormats?.() ?? ['qr_code']); return f.includes('qr_code') ? new window.BarcodeDetector({formats:['qr_code']}) : null; }
  catch { return null; }
}
async function zxRead(x, w, h){
  const Z = await loadZxing();
  const r = await Z.readBarcodes(x.getImageData(0, 0, w, h), {formats:['QRCode'], tryHarder:true, maxNumberOfSymbols:1});
  return r.find(b => b.isValid)?.text || null;
}
async function qrReader(){
  const det = await qrDetector(), c = document.createElement('canvas'), x = c.getContext('2d', {willReadFrequently:true});
  if (!det) await loadZxing();
  let turn = 0;
  return async v => {
    if (!v.videoWidth) return null;
    if (det && turn++ % 3 !== 2) return (await det.detect(v).catch(() => []))[0]?.rawValue || null; // ZXing every third frame
    c.width = v.videoWidth; c.height = v.videoHeight; x.drawImage(v, 0, 0);
    return zxRead(x, c.width, c.height).catch(() => null);
  };
}
/** A QR in a photo: the phone's own camera focuses better on a small dense code. Tried at a few sizes. */
async function readQrFromFile(file){
  const bmp = await createImageBitmap(file);
  try {
    const det = await qrDetector();
    if (det) { const r = (await det.detect(bmp).catch(() => []))[0]?.rawValue; if (r) return r; }
    const c = document.createElement('canvas'), x = c.getContext('2d', {willReadFrequently:true});
    for (const side of [2400, 1600, 3200, 1000]) {
      const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k); x.drawImage(bmp, 0, 0, c.width, c.height);
      const r = await zxRead(x, c.width, c.height).catch(() => null);
      if (r) return r;
      if (k === 1) break;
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

// ---- the old QR (cards and letters before about 2019): plain XML, no signature. aadhaarValid is in desk.js.
function parseOldQr(text){
  const root = /<\s*(PrintLetterBarcodeData|QPDB|QDB|QDA)(?![\w-])([^>]*)>?/i.exec(text);
  if (!root) throw new Error('not_aadhaar_qr');
  const box = document.createElement('textarea'), a = {};
  for (const m of root[2].matchAll(/([A-Za-z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) { box.innerHTML = m[2] ?? m[3] ?? ''; a[m[1].toLowerCase()] = box.value.trim(); }
  const pick = (...k) => k.map(x => a[x]).find(Boolean) || '';
  const uid = pick('uid', 'u').replace(/[\s-]/g, ''), last4 = (uid.match(/(\d{4})$/) || [])[1];
  if (!last4 || (/^\d{12}$/.test(uid) ? !aadhaarValid(uid) : !/^[x*X]{8}\d{4}$/.test(uid))) throw new Error('not_aadhaar_qr');
  const name = pick('name', 'n'); if (!name) throw new Error('not_aadhaar_qr');
  const yob = pick('yob', 'y'), y = /^\d{4}$/.test(yob) ? yob : (pick('dob', 'd').match(/(?:^|\D)(\d{4})(?:\D|$)/) || [])[1];
  const place = [pick('vtc', 'loc'), pick('dist')].filter((s, i, l) => s && l.indexOf(s) === i).join(', ');
  return {last4, name, gender:genderOf(pick('gender', 'g')), birthYear: y ? +y : null, careOf:pick('co'), place, state:pick('state'), pincode:pick('pc'), old:true};
}

async function decodeAadhaarQr(text){
  const s = String(text);
  if (s.includes('<')) return parseOldQr(s);
  return decodeSecureQr(s.replace(/\s/g, ''));
}

// ---- the camera window: its own overlay, outside the demo's render loop
function openAadhaarScanner({onRead, onSample}){
  const box = document.createElement('div');
  box.className = 'qrscan';
  box.innerHTML = `<div class="qrscan-card" role="dialog" aria-modal="true" aria-label="${L('Scan Aadhaar QR', 'आधार QR स्कैन करें')}">
    <div class="qrscan-head"><b>${L('Scan Aadhaar QR', 'आधार QR स्कैन करें')}</b><button class="btn ghost icon" data-x>${ic('x')}</button></div>
    <div class="qrscan-view"><video playsinline muted></video><i class="qrscan-frame"></i><p class="qrscan-msg">${L('Starting the camera…', 'कैमरा शुरू हो रहा है…')}</p></div>
    <p class="small muted qrscan-hint">${L('Hold the big QR code on the Aadhaar card, e-Aadhaar PDF or the mAadhaar app inside the frame. Hold steady, about a hand’s length away.', 'आधार कार्ड, e-Aadhaar या mAadhaar ऐप का बड़ा QR फ़्रेम के अंदर रखें। हाथ स्थिर रखें, लगभग एक हथेली की दूरी पर।')}</p>
    <p class="small qrscan-hint qrscan-photo-msg">${L('Not reading? Take a photo of the QR instead: the phone’s own camera focuses better.', 'नहीं पढ़ रहा? QR की फ़ोटो लें: फ़ोन का अपना कैमरा बेहतर फ़ोकस करता है।')}</p>
    <p class="xs muted qrscan-hint">${ic('lock', 'sm')} ${L('Read inside your browser only. Nothing is sent or saved; closing the demo forgets it.', 'सिर्फ़ आपके ब्राउज़र में पढ़ा जाता है। कुछ भेजा या सेव नहीं होता।')}</p>
    <div class="qrscan-foot"><input type="file" accept="image/*" capture="environment" hidden data-file><button class="btn" data-photo>${L('Photo of the QR', 'QR की फ़ोटो')}</button><button class="btn" data-sample>${L('No card handy? Use a sample', 'कार्ड नहीं है? सैंपल लें')}</button><button class="btn" data-x>${L('Cancel', 'रद्द करें')}</button></div></div>`;
  document.body.append(box);
  const video = box.querySelector('video'), msg = box.querySelector('.qrscan-msg');
  let stream = null, stopped = false, timer;
  const close = () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()); box.remove(); removeEventListener('keydown', esc, true); };
  const esc = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  addEventListener('keydown', esc, true);
  box.querySelectorAll('[data-x]').forEach(b => b.onclick = close);
  box.querySelector('[data-sample]').onclick = () => { close(); onSample(); };
  const file = box.querySelector('[data-file]'), photoMsg = box.querySelector('.qrscan-photo-msg');
  box.querySelector('[data-photo]').onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files?.[0]; file.value = ''; if (!f) return;
    photoMsg.textContent = L('Reading the photo…', 'फ़ोटो पढ़ी जा रही है…'); photoMsg.classList.remove('bad');
    const text = await readQrFromFile(f).catch(() => null);
    if (text) { try { const r = await decodeAadhaarQr(text); close(); onRead(r); return; } catch { /* below */ } }
    photoMsg.textContent = text ? L('That QR is not an Aadhaar QR. Use the big QR on the card, letter, e-Aadhaar or mAadhaar.', 'यह आधार का QR नहीं है। कार्ड का बड़ा QR इस्तेमाल करें।')
      : L('No QR found in that photo. Fill the frame with the QR, in good light, and try again.', 'फ़ोटो में QR नहीं मिला। QR को बड़ा रखें, अच्छी रोशनी में, फिर कोशिश करें।');
    photoMsg.classList.add('bad');
  };
  const say = (t, bad) => { msg.textContent = t; msg.classList.toggle('bad', !!bad); msg.hidden = false; };
  (async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) { say(L('This browser can’t use a camera here. Try the sample instead.', 'यह ब्राउज़र यहाँ कैमरा नहीं चला सकता। सैंपल आज़माएँ।'), true); return; }
    try { stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment', width:{ideal:1920}, height:{ideal:1080}}, audio:false}); await stream.getVideoTracks()[0]?.applyConstraints({advanced:[{focusMode:'continuous'}]}).catch(() => {}); }
    catch { say(L('The camera is blocked or missing. Allow it in the browser (the camera icon in the address bar), or use the sample.', 'कैमरा बंद है या नहीं मिला। ब्राउज़र में अनुमति दें, या सैंपल लें।'), true); return; }
    if (stopped) { stream.getTracks().forEach(t => t.stop()); return; }
    video.srcObject = stream; await video.play().catch(() => {});
    msg.hidden = true;
    let read;
    try { read = await qrReader(); } catch { say(L('The QR reader could not load. Check the internet and try again.', 'QR रीडर लोड नहीं हुआ।'), true); return; }
    let lastBad = 0;
    const look = async () => {
      if (stopped) return;
      const text = await read(video).catch(() => null);
      if (stopped) return;
      if (text) {
        try { const r = await decodeAadhaarQr(text); close(); onRead(r); return; }
        catch { if (Date.now() - lastBad > 2500) { lastBad = Date.now(); say(L('That QR is not an Aadhaar QR. Use the big QR on the card, letter, e-Aadhaar or mAadhaar.', 'यह आधार का QR नहीं है। कार्ड का बड़ा QR इस्तेमाल करें।'), true); setTimeout(() => { if (!stopped) msg.hidden = true; }, 2400); } }
      }
      timer = setTimeout(look, 180);
    };
    look();
  })();
}
