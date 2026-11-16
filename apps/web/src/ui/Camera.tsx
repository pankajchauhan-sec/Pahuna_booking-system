/**
 * The camera, two ways: take a photo of an ID (resized and compressed here, so it uploads fast on hill-station
 * internet), or read a QR code (any camera: the phone's own detector, or ZXing in WebAssembly on desk PCs; a USB
 * scanner still works too).
 * Without a camera, "Choose a photo" opens the phone's camera app or a file picker.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from './Icon';
import { canUseCamera, qrReader } from './qr-reader';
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

  useEffect(() => {
    let stream: MediaStream | null = null, timer: ReturnType<typeof setTimeout> | undefined, stopped = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setErr(t('camera.none')); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } }, audio: false });
        if (stopped) { stream.getTracks().forEach(tr => tr.stop()); return; }
        video.current!.srcObject = stream; await video.current!.play(); setReady(true);
        if (mode === 'qr') {
          const read = await qrReader();
          // One frame at a time: the next look starts only after the last one finished (ZXing can take ~100 ms).
          const look = async () => {
            if (stopped || !video.current) return;
            const v = await read(video.current).catch(() => null);
            if (stopped) return;
            if (v) onQr?.(v); else timer = setTimeout(() => void look(), 200);
          };
          void look();
        }
      } catch { setErr(t('camera.denied')); }
    })();
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach(tr => tr.stop()); };
  }, [mode, onQr, t]);

  const snap = async () => {
    const v = video.current!;
    onPhoto?.(await toJpeg(v, v.videoWidth, v.videoHeight));
  };

  return (
    <Modal title={title} onClose={onClose} footer={<>
      <Button onClick={onClose}>{t('common.cancel')}</Button>
      {mode === 'photo' && <>
        <input ref={file} type="file" accept="image/*" capture="environment" className="hidden"
          onChange={e => { const f = e.target.files?.[0]; if (f) void fileToJpeg(f).then(p => onPhoto?.(p)); }} />
        <Button icon="plus" onClick={() => file.current?.click()}>{t('camera.choose')}</Button>
        <Button kind="primary" icon="idcard" disabled={!ready} onClick={() => void snap()}>{t('camera.take')}</Button>
      </>}
    </>}>
      {err ? <Note tone="warn">{err}</Note> : (
        <div className="relative overflow-hidden rounded-xl bg-black">
          <video ref={video} playsInline muted className="aspect-[4/3] w-full object-cover" />
          {mode === 'qr' && <div className="pointer-events-none absolute inset-[18%] rounded-2xl border-4 border-white/80" />}
          {!ready && <p className="absolute inset-0 grid place-items-center text-sm text-white/80">{t('camera.starting')}</p>}
        </div>
      )}
      <p className="mt-3 flex items-center gap-2 text-sm text-muted"><Icon name="lock" size={15} />{t(mode === 'qr' ? 'camera.qrHint' : 'camera.photoHint')}</p>
    </Modal>
  );
}
