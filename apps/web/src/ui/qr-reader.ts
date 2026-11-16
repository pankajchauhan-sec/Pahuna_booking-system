/**
 * Reads a QR code off a live camera frame. The browser's own BarcodeDetector where it has one (Android, Mac);
 * everywhere else (Windows desk PCs, the offline edition) ZXing compiled to WebAssembly, bundled with the app so it
 * works with no internet. The Aadhaar Secure QR is a dense code, so ZXing runs with tryHarder.
 */
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

export type QrRead = (video: HTMLVideoElement) => Promise<string | null>;
type Detector = { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
type DetectorClass = { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> };

/** A camera the browser will let us use (needs https or localhost). */
export const canUseCamera = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && (typeof window === 'undefined' || window.isSecureContext !== false);

let zxing: Promise<typeof import('zxing-wasm/reader')> | null = null;
const loadZxing = () => (zxing ??= import('zxing-wasm/reader').then(m => {
  m.prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) } });
  return m;
}));

export async function qrReader(): Promise<QrRead> {
  const BD = (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  if (BD) {
    try {
      const formats = (await BD.getSupportedFormats?.()) ?? ['qr_code'];
      if (formats.includes('qr_code')) {
        const det = new BD({ formats: ['qr_code'] });
        return async v => (await det.detect(v).catch(() => []))[0]?.rawValue ?? null;
      }
    } catch { /* fall through to ZXing */ }
  }
  const m = await loadZxing();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  return async v => {
    if (!v.videoWidth) return null;
    canvas.width = v.videoWidth; canvas.height = v.videoHeight;
    ctx.drawImage(v, 0, 0);
    const found = await m.readBarcodes(ctx.getImageData(0, 0, canvas.width, canvas.height), { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 1 });
    return found.find(r => r.isValid)?.text || null;
  };
}
