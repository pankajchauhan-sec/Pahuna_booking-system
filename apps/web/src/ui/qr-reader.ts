/**
 * Reads a QR code off a live camera frame or a photo. The browser's own BarcodeDetector where it has one (Android,
 * Mac); ZXing compiled to WebAssembly everywhere (Windows desk PCs, the offline edition), bundled with the app so it
 * works with no internet. The Aadhaar QR is a dense code, so ZXing runs with tryHarder, and where both exist they take
 * turns: one misses codes the other reads.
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

async function detector(): Promise<Detector | null> {
  const BD = (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  if (!BD) return null;
  try {
    const formats = (await BD.getSupportedFormats?.()) ?? ['qr_code'];
    return formats.includes('qr_code') ? new BD({ formats: ['qr_code'] }) : null;
  } catch { return null; }
}

/** ZXing over a canvas's pixels. */
async function zxRead(ctx: CanvasRenderingContext2D, w: number, h: number): Promise<string | null> {
  const m = await loadZxing();
  const found = await m.readBarcodes(ctx.getImageData(0, 0, w, h), { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 1 });
  return found.find(r => r.isValid)?.text || null;
}

export async function qrReader(): Promise<QrRead> {
  const det = await detector();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  if (!det) await loadZxing();
  let turn = 0;
  return async v => {
    if (!v.videoWidth) return null;
    // The phone's detector on most frames (fast), ZXing on every third one.
    if (det && turn++ % 3 !== 2) return (await det.detect(v).catch(() => []))[0]?.rawValue || null;
    canvas.width = v.videoWidth; canvas.height = v.videoHeight;
    ctx.drawImage(v, 0, 0);
    return zxRead(ctx, canvas.width, canvas.height).catch(() => null);
  };
}

/**
 * A QR in a photo (the phone's own camera app focuses better than a live web camera on a small dense code). Tried at a
 * few sizes: a 12-megapixel photo is too big for ZXing to find the code, a small one loses the fine squares.
 */
export async function readQrFromFile(file: File): Promise<string | null> {
  const bmp = await createImageBitmap(file);
  try {
    const det = await detector();
    if (det) { const r = (await det.detect(bmp).catch(() => []))[0]?.rawValue; if (r) return r; }
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    for (const side of [2400, 1600, 3200, 1000]) {
      const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
      canvas.width = Math.round(bmp.width * k); canvas.height = Math.round(bmp.height * k);
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const r = await zxRead(ctx, canvas.width, canvas.height).catch(() => null);
      if (r) return r;
      if (k === 1) break; // already at full size: larger tries are the same picture
    }
    return null;
  } finally { bmp.close(); }
}
