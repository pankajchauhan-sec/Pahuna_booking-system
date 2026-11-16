// Live Aadhaar QR scan for the demo: opens the camera, reads the Secure QR on an Aadhaar card, e-Aadhaar or the
// mAadhaar app, and decodes it right here in the browser. Nothing is sent anywhere and nothing is kept: closing the
// demo forgets it. Same decoding as the product (packages/domain/src/guest-id.ts); the product also checks UIDAI's
// signature on the server, which this static demo can't do.
// QR reading: the browser's BarcodeDetector where it exists (Android, Mac), else ZXing in WebAssembly (vendor/).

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

async function qrReader(){
  if ('BarcodeDetector' in window) {
    try {
      const f = await (window.BarcodeDetector.getSupportedFormats?.() ?? ['qr_code']);
      if (f.includes('qr_code')) { const det = new window.BarcodeDetector({formats:['qr_code']}); return async v => (await det.detect(v).catch(() => []))[0]?.rawValue || null; }
    } catch { /* ZXing below */ }
  }
  const Z = await loadZxing(), c = document.createElement('canvas'), x = c.getContext('2d', {willReadFrequently:true});
  return async v => {
    if (!v.videoWidth) return null;
    c.width = v.videoWidth; c.height = v.videoHeight; x.drawImage(v, 0, 0);
    const r = await Z.readBarcodes(x.getImageData(0, 0, c.width, c.height), {formats:['QRCode'], tryHarder:true, maxNumberOfSymbols:1});
    return r.find(b => b.isValid)?.text || null;
  };
}

// ---- the Secure QR: one long decimal number = gzip( fields separated by byte 255 + photo + 256-byte signature )
const QR_FIELDS = ['indicator', 'ref', 'name', 'dob', 'gender', 'careOf', 'district', 'landmark', 'house', 'location', 'pincode', 'postOffice', 'state', 'street', 'subDistrict', 'vtc'];
async function decodeAadhaarQr(text){
  const d = String(text).replace(/\s/g, '');
  if (!/^\d{100,12000}$/.test(d)) throw new Error('not_secure_qr');
  let hex = BigInt(d).toString(16); if (hex.length % 2) hex = '0' + hex;
  const gz = new Uint8Array(hex.length / 2); for (let i = 0; i < gz.length; i++) gz[i] = parseInt(hex.substr(i * 2, 2), 16);
  let data;
  try { data = new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); }
  catch { throw new Error('not_secure_qr'); }
  const parts = []; let at = 0;
  const v2 = data[0] === 0x56 && data[2] === 255; // "V2" first: a newer QR with the mobile's last 4 digits
  if (v2) at = 3;
  for (let i = at; i < data.length && parts.length < QR_FIELDS.length; i++) if (data[i] === 255) { parts.push(new TextDecoder().decode(data.subarray(at, i))); at = i + 1; }
  if (parts.length < QR_FIELDS.length) throw new Error('not_secure_qr');
  const f = Object.fromEntries(QR_FIELDS.map((k, i) => [k, parts[i].trim()]));
  if (!/^\d{4}/.test(f.ref) || !/^[0-3]$/.test(f.indicator)) throw new Error('not_secure_qr');
  const y = (f.dob.match(/(\d{4})/) || [])[1];
  const place = [f.vtc || f.location, f.district].filter((s, i, a) => s && a.indexOf(s) === i).join(', ');
  return {last4:f.ref.slice(0, 4), name:f.name, gender:f.gender, birthYear: y ? +y : null, careOf:f.careOf, place, state:f.state, pincode:f.pincode};
}

// ---- the camera window: its own overlay, outside the demo's render loop
function openAadhaarScanner({onRead, onSample}){
  const box = document.createElement('div');
  box.className = 'qrscan';
  box.innerHTML = `<div class="qrscan-card" role="dialog" aria-modal="true" aria-label="${L('Scan Aadhaar QR', 'आधार QR स्कैन करें')}">
    <div class="qrscan-head"><b>${L('Scan Aadhaar QR', 'आधार QR स्कैन करें')}</b><button class="btn ghost icon" data-x>${ic('x')}</button></div>
    <div class="qrscan-view"><video playsinline muted></video><i class="qrscan-frame"></i><p class="qrscan-msg">${L('Starting the camera…', 'कैमरा शुरू हो रहा है…')}</p></div>
    <p class="small muted qrscan-hint">${L('Hold the big QR code on the Aadhaar card, e-Aadhaar PDF or the mAadhaar app inside the frame. Hold steady, about a hand’s length away.', 'आधार कार्ड, e-Aadhaar या mAadhaar ऐप का बड़ा QR फ़्रेम के अंदर रखें। हाथ स्थिर रखें, लगभग एक हथेली की दूरी पर।')}</p>
    <p class="xs muted qrscan-hint">${ic('lock', 'sm')} ${L('Read inside your browser only. Nothing is sent or saved; closing the demo forgets it.', 'सिर्फ़ आपके ब्राउज़र में पढ़ा जाता है। कुछ भेजा या सेव नहीं होता।')}</p>
    <div class="qrscan-foot"><button class="btn" data-sample>${L('No card handy? Use a sample', 'कार्ड नहीं है? सैंपल लें')}</button><button class="btn" data-x>${L('Cancel', 'रद्द करें')}</button></div></div>`;
  document.body.append(box);
  const video = box.querySelector('video'), msg = box.querySelector('.qrscan-msg');
  let stream = null, stopped = false, timer;
  const close = () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach(t => t.stop()); box.remove(); removeEventListener('keydown', esc, true); };
  const esc = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  addEventListener('keydown', esc, true);
  box.querySelectorAll('[data-x]').forEach(b => b.onclick = close);
  box.querySelector('[data-sample]').onclick = () => { close(); onSample(); };
  const say = (t, bad) => { msg.textContent = t; msg.classList.toggle('bad', !!bad); msg.hidden = false; };
  (async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext) { say(L('This browser can’t use a camera here. Try the sample instead.', 'यह ब्राउज़र यहाँ कैमरा नहीं चला सकता। सैंपल आज़माएँ।'), true); return; }
    try { stream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'environment', width:{ideal:1920}, height:{ideal:1080}}, audio:false}); }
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
        catch { if (Date.now() - lastBad > 2500) { lastBad = Date.now(); say(L('That QR is not an Aadhaar Secure QR. Use the big QR on the card, e-Aadhaar or mAadhaar.', 'यह आधार का सिक्योर QR नहीं है। कार्ड का बड़ा QR इस्तेमाल करें।'), true); setTimeout(() => { if (!stopped) msg.hidden = true; }, 2400); } }
      }
      timer = setTimeout(look, 180);
    };
    look();
  })();
}
