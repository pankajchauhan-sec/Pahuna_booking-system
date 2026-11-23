/**
 * The camera, two ways: take a photo of an ID (resized and compressed here, so it uploads fast on hill-station
 * internet), or read a QR code (any camera: the phone's own detector, or ZXing in WebAssembly on desk PCs; a USB
 * scanner still works too).
 * Without a camera, "Choose a photo" opens the phone's camera app or a file picker.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from './Icon';
import { canUseCamera, hasQrDetector, qrReader, readQrFromFile } from './qr-reader';
import { Button, Modal, Note } from './kit';

const MAX_SIDE = 1400, MAX_BASE64 = 950_000;
export interface Photo { jpegBase64: string; url: string }

/** Draws any image to a JPEG small enough for the API (under ~700 KB). */
export async function toJpeg(src: CanvasImageSource & { width: number; height: number }, w = src.width, h = src.height): Promise<Photo> {
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  let q = 0.82, data = c.toDataURL('image/jpeg', q);
  while (data.length > MAX_BASE64 && q > 0.35) { q -= 0.12; data = c.toDataURL('image/jpeg', q); }
  const jpegBase64 = data.slice(data.indexOf(',') + 1);
  const blob = await (await fetch(data)).blob();
  return { jpegBase64, url: URL.createObjectURL(blob) };
}

async function fileToJpeg(file: File): Promise<Photo> {
  const bmp = await createImageBitmap(file);
  try { return await toJpeg(bmp); } finally { bmp.close(); }
}

/** A QR can be read whenever there is a usable camera. */
export const canScanQr = canUseCamera;

export function Camera({ mode, title, onPhoto, onQr, onClose }: {
  mode: 'photo' | 'qr'; title: string; onPhoto?: (p: Photo) => void; onQr?: (text: string) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const video = useRef<HTMLVideoElement>(null), file = useRef<HTMLInputElement>(null);
  const [err, setErr] = useState(''), [ready, setReady] = useState(false);
  const qrFile = useRef<HTMLInputElement>(null), [photoMsg, setPhotoMsg] = useState('');
  // Zoom (phones that offer it): a small card QR, or one on another phone's screen, needs it; held closer, cameras can't focus.
  const track = useRef<MediaStreamTrack | null>(null), zoomTouched = useRef(false);
  const [zoomMax, setZoomMax] = useState(0), [zoom, setZoomState] = useState(1);
  const setZoom = (z: number, byHand = true) => {
    if (byHand) zoomTouched.current = true;
    setZoomState(z);
    void track.current?.applyConstraints({ advanced: [{ zoom: z } as MediaTrackConstraintSet] }).catch(() => undefined);
  };

  useEffect(() => {
    let stream: MediaStream | null = null, timer: ReturnType<typeof setTimeout> | undefined, stopped = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setErr(t('camera.none')); return; }
      try {
        // For a QR, as many pixels as the camera gives (phones: 4K): the squares of a card's QR are tiny.
        const big = mode === 'qr' && (await hasQrDetector());
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: big ? 3840 : 1920 }, height: { ideal: big ? 2160 : 1080 } }, audio: false });
        if (stopped) { stream.getTracks().forEach(tr => tr.stop()); return; }
        const tr = stream.getVideoTracks()[0] ?? null;
        track.current = tr;
        // Keep refocusing (a card held close); cameras that can't simply ignore it.
        await tr?.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] }).catch(() => undefined);
        const zc = (tr?.getCapabilities?.() as { zoom?: { min: number; max: number } } | undefined)?.zoom;
        if (mode === 'qr' && zc && zc.max >= 1.5) setZoomMax(Math.min(zc.max, 4));
        video.current!.srcObject = stream; await video.current!.play(); setReady(true);
        if (mode === 'qr') {
          const read = await qrReader();
          // Nothing read in 4 s and no one touched the zoom: 2x, so the phone can be held further away and focus.
          if (zc && zc.max >= 2) timer = setTimeout(() => { if (!stopped && !zoomTouched.current) setZoom(2, false); }, 4000);
          // One frame at a time: the next look starts only after the last one finished (ZXing can take ~100 ms).
          const look = async () => {
            if (stopped || !video.current) return;
            const v = await read(video.current).catch(() => null);
            if (stopped) return;
            if (v) onQr?.(v); else setTimeout(() => void look(), 60);
          };
          void look();
        }
      } catch { setErr(t('camera.denied')); }
    })();
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach(tr => tr.stop()); };
  }, [mode, onQr, t]);

  const fromPhoto = async (f: File) => {
    setPhotoMsg(t('camera.qrReading'));
    const text = await readQrFromFile(f, () => setPhotoMsg(t('camera.qrReadingMore'))).catch(() => null);
    if (text) { onQr?.(text); return; }
    // A photo forwarded on WhatsApp is shrunk to about 1,000 px: an Aadhaar QR in it has under 2 pixels per square, which
    // no reader can recover (measured on real forwarded photos). Say how to get a photo that works.
    const side = await createImageBitmap(f).then(b => { const m = Math.max(b.width, b.height); b.close(); return m; }).catch(() => 0);
    setPhotoMsg(t(side && side < 1700 ? 'camera.qrPhotoSmall' : 'camera.qrPhotoNone'));
  };

  const snap = async () => {
    const v = video.current!;
    onPhoto?.(await toJpeg(v, v.videoWidth, v.videoHeight));
  };

  return (
    <Modal title={title} onClose={onClose} footer={<>
      <Button onClick={onClose}>{t('common.cancel')}</Button>
      {mode === 'qr' && <>
        <input ref={qrFile} type="file" accept="image/*" className="hidden"
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void fromPhoto(f); }} />
        <Button icon="idcard" onClick={() => qrFile.current?.click()}>{t('camera.qrPhoto')}</Button>
      </>}
      {mode === 'photo' && <>
        <input ref={file} type="file" accept="image/*" capture="environment" className="hidden"
          onChange={e => { const f = e.target.files?.[0]; if (f) void fileToJpeg(f).then(p => onPhoto?.(p)); }} />
        <Button icon="plus" onClick={() => file.current?.click()}>{t('camera.choose')}</Button>
        <Button kind="primary" icon="idcard" disabled={!ready} onClick={() => void snap()}>{t('camera.take')}</Button>
      </>}
    </>}>
      {err && mode === 'qr' ? <Note tone="warn">{err} {t('camera.qrPhotoHint')}</Note> : err ? <Note tone="warn">{err}</Note> : (
        <div className="relative overflow-hidden rounded-xl bg-black">
          <video ref={video} playsInline muted className="aspect-[4/3] w-full object-cover" />
          {mode === 'qr' && <div className="pointer-events-none absolute inset-[18%] rounded-2xl border-4 border-white/80" />}
          {mode === 'qr' && zoomMax > 0 && (
            <div className="absolute bottom-2 left-1/2 flex -translate-x-1/2 gap-1 rounded-full bg-black/55 p-1" role="group" aria-label={t('camera.zoom')}>
              {[1, 2, 3, 4].filter(z => z <= zoomMax).map(z => (
                <button key={z} type="button" aria-pressed={zoom === z} onClick={() => setZoom(z)}
                  className={`min-h-9 min-w-11 rounded-full px-2 text-sm font-bold ${zoom === z ? 'bg-white text-black' : 'text-white'}`}>{z}×</button>
              ))}
            </div>
          )}
          {!ready && <p className="absolute inset-0 grid place-items-center text-sm text-white/80">{t('camera.starting')}</p>}
        </div>
      )}
      <p className="mt-3 flex items-center gap-2 text-sm text-muted"><Icon name="lock" size={15} />{t(mode === 'qr' ? 'camera.qrHint' : 'camera.photoHint')}</p>
      {mode === 'qr' && <p className={`mt-1 text-sm ${photoMsg && photoMsg !== t('camera.qrReading') ? 'font-semibold text-due' : 'text-muted'}`} role="status">{photoMsg || t('camera.qrPhotoHint')}</p>}
    </Modal>
  );
}
