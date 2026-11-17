/**
 * Reads a QR code off a live camera frame or a photo. The browser's own BarcodeDetector where it has one (Android,
 * Mac); ZXing compiled to WebAssembly everywhere (Windows desk PCs, the offline edition), bundled with the app so it
 * works with no internet.
 *
 * The hard case is a small, dense QR: the Secure QR on a PVC card, or on a photo of the card or a DigiLocker copy shown
 * on the guest's phone. Its squares are only a few camera pixels wide, and a reader that shrinks the picture first loses
 * them. So the live reader also looks at the middle of the picture (where the guide frame is) at full sharpness, and a
 * photo is read at full size and then in overlapping pieces. (The demo has the same reader: design/prototypes/v2/js/aadhaar-scan.js.)
 */
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

export type QrRead = (video: HTMLVideoElement) => Promise<string | null>;
type Detector = { detect: (v: ImageBitmapSource) => Promise<{ rawValue: string }[]> };
type DetectorClass = { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> };

/** A camera the browser will let us use (needs https or localhost). */
export const canUseCamera = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && (typeof window === 'undefined' || window.isSecureContext !== false);

let zxing: Promise<typeof import('zxing-wasm/reader')> | null = null;
const loadZxing = () => (zxing ??= import('zxing-wasm/reader').then(m => {
  m.prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) } });
  return m;
}));

let det: Promise<Detector | null> | null = null;
const detector = () => (det ??= (async () => {
  const BD = (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  if (!BD) return null;
  try {
    const formats = (await BD.getSupportedFormats?.()) ?? ['qr_code'];
    return formats.includes('qr_code') ? new BD({ formats: ['qr_code'] }) : null;
  } catch { return null; }
})());
/** The phone's own QR detector is there (it is fast enough for 4K video). */
export const hasQrDetector = async () => !!(await detector());

const detect = async (d: Detector, src: ImageBitmapSource) => (await d.detect(src).catch(() => []))[0]?.rawValue || null;

/** ZXing over a canvas's pixels. */
async function zxRead(c: HTMLCanvasElement, harder = true): Promise<string | null> {
  const m = await loadZxing();
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const found = await m.readBarcodes(ctx.getImageData(0, 0, c.width, c.height), { formats: ['QRCode'], tryHarder: harder, maxNumberOfSymbols: 1 }).catch(() => []);
  return found.find(r => r.isValid)?.text || null;
}

/** Copies part of a picture to a canvas, at `scale`. */
function draw(c: HTMLCanvasElement, src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, scale = 1) {
  c.width = Math.max(1, Math.round(sw * scale)); c.height = Math.max(1, Math.round(sh * scale));
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c;
}

export async function qrReader(): Promise<QrRead> {
  const d = await detector();
  if (!d) await loadZxing();
  const crop = document.createElement('canvas'), whole = document.createElement('canvas'), big = document.createElement('canvas');
  let turn = 0;
  // ZXing reads a QR whose squares are only 2-3 pixels wide better when the picture is first enlarged (tested: blurred
  // card prints and photos of a phone screen). Up to 2x, at most 2000 px, so a look stays under ~100 ms.
  const enlarged = (c: HTMLCanvasElement) => draw(big, c, 0, 0, c.width, c.height, Math.min(2, 2000 / c.width));
  return async v => {
    const W = v.videoWidth, H = v.videoHeight;
    if (!W) return null;
    const t = turn++;
    // The middle of the picture (the guide frame), at the camera's full sharpness.
    const side = Math.round(Math.min(W, H) * 0.8);
    const middle = () => draw(crop, v, (W - side) / 2, (H - side) / 2, side, side);
    if (d) {
      // Whole picture (a big QR such as mAadhaar's fills more than the frame), the middle, and ZXing on the middle.
      if (t % 3 === 0) return detect(d, v);
      if (t % 3 === 1) return detect(d, middle());
      return zxRead(t % 2 ? enlarged(middle()) : middle());
    }
    // ZXing only (Windows): mostly the middle; now and then the whole picture, shrunk to keep it quick.
    if (t % 4 === 3) { const k = Math.min(1, 1280 / Math.max(W, H)); return zxRead(draw(whole, v, 0, 0, W, H, k)); }
    return zxRead(t % 2 ? enlarged(middle()) : middle());
  };
}

/**
 * A QR in a photo or a screenshot (the phone's own camera app focuses better than a live web camera, and a guest can
 * send a photo of their card). Quick looks first, then the full picture, then overlapping pieces at full size, so even a
 * whole-card photo where the QR is a small corner is read. `slow` is called once the quick looks have missed.
 */
export async function readQrFromFile(file: Blob, slow?: () => void): Promise<string | null> {
  const bmp = await createImageBitmap(file);
  try {
    const d = await detector();
    const W = bmp.width, H = bmp.height, c = document.createElement('canvas');
    const cap = (n: number) => Math.min(1, n / Math.max(W, H));
    const look = async (sx: number, sy: number, sw: number, sh: number, scale: number) => {
      draw(c, bmp, sx, sy, sw, sh, scale);
      return (d && await detect(d, c)) || zxRead(c);
    };
    if (d) { const r = await detect(d, bmp); if (r) return r; }
    let r = await look(0, 0, W, H, cap(1600));
    if (r) return r;
    slow?.();
    if (cap(1600) < 1) { r = await look(0, 0, W, H, cap(4000)); if (r) return r; }
    // Pieces: 2 x 2 then 3 x 3, each overlapping its neighbours by half, at full size (up to 2400 px a piece); then the
    // 3 x 3 pieces enlarged 2x, for a QR whose squares are only 2-3 pixels wide.
    for (const [n, k] of [[2, 1], [3, 1], [3, 2]] as const) {
      const tw = Math.min(W, W / n * 1.5), th = Math.min(H, H / n * 1.5);
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const sx = Math.min(W - tw, Math.max(0, (W / n) * (i + 0.5) - tw / 2)), sy = Math.min(H - th, Math.max(0, (H / n) * (j + 0.5) - th / 2));
        r = await look(sx, sy, tw, th, Math.min(k, 2400 / Math.max(tw, th)));
        if (r) return r;
      }
    }
    return null;
  } finally { bmp.close(); }
}
