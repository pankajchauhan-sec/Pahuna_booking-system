/**
 * The business logo: upload a picture (resized here to 320 px and stored as a small WebP, so it reaches offline PCs and
 * prints on bills), or paste an https link to the picture. A link is test-loaded, so a web page instead of a picture, or
 * a picture too big for a logo, is caught before saving. The server checks the same limits again (checkLogo).
 */
import { checkLogo, LOGO, logoInfo, ruleMessage } from '@pahuna/domain';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Input } from './kit';

const MAX_FILE = 8_000_000;

/** Decodes the file as a picture (anything else fails here) and re-draws it small, which also drops anything hidden in it. */
async function toLogo(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('type');
  if (file.size > MAX_FILE) throw new Error('size');
  const bmp = await createImageBitmap(file).catch(() => { throw new Error('type'); });
  const scale = Math.min(1, LOGO.side / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * scale)); c.height = Math.max(1, Math.round(bmp.height * scale));
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  for (const q of [0.92, 0.85, 0.75, 0.6]) {
    const d = c.toDataURL('image/webp', q), i = logoInfo(d);
    if (i && i.bytes <= LOGO.maxBytes) return d;
  }
  const png = c.toDataURL('image/png');
  if (logoInfo(png) && checkLogo(png).ok) return png;
  throw new Error('size');
}

type Status = null | { tone: 'ok' | 'bad'; text: string };

export function LogoField({ value, onValue, onProblem, id }: { value: string; onValue: (v: string) => void; onProblem?: (p: string | null) => void; id?: string }) {
  const { t, i18n } = useTranslation();
  const file = useRef<HTMLInputElement>(null);
  const uploaded = value.startsWith('data:');
  const [link, setLink] = useState(uploaded ? '' : value), [status, setStatus] = useState<Status>(null), [busy, setBusy] = useState(false);
  const lang = i18n.language === 'hi' ? 'hi' : 'en';
  const report = (s: Status) => { setStatus(s); onProblem?.(s?.tone === 'bad' ? s.text : null); };

  // A pasted link: does it open as a picture, and is it a sensible size?
  useEffect(() => {
    if (uploaded || !link.trim()) { if (!uploaded) report(null); return; }
    const c = checkLogo(link);
    if (!c.ok) { report({ tone: 'bad', text: ruleMessage(c.code, lang, c.params) }); return; }
    let live = true;
    const img = new Image();
    img.onload = () => {
      if (!live) return;
      const w = img.naturalWidth, h = img.naturalHeight;
      report(w > 2048 || h > 2048 ? { tone: 'bad', text: t('logo.linkBig', { w, h }) } : { tone: 'ok', text: t('logo.linkOk', { w, h }) });
    };
    img.onerror = () => { if (live) report({ tone: 'bad', text: t('logo.linkBroken') }); };
    const timer = setTimeout(() => { img.src = link.trim(); }, 400);
    return () => { live = false; clearTimeout(timer); };
  }, [link, uploaded]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    try {
      const d = await toLogo(f), i = logoInfo(d)!;
      setLink(''); onValue(d);
      report({ tone: 'ok', text: t('logo.uploaded', { w: i.width, h: i.height, kb: Math.max(1, Math.round(i.bytes / 1024)) }) });
    } catch (e) {
      report({ tone: 'bad', text: (e as Error).message === 'size' ? t('logo.fileBig', { mb: (f.size / 1e6).toFixed(1) }) : t('logo.notImage') });
    } finally { setBusy(false); if (file.current) file.current.value = ''; }
  };

  const shown = uploaded ? value : status?.tone === 'ok' ? link.trim() : '';
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-xl border border-line bg-white">
          {shown ? <img src={shown} alt={t('logo.preview')} className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-muted">{t('logo.none')}</span>}
        </div>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={e => void pick(e.target.files?.[0])} />
        <Button icon="upload" busy={busy} onClick={() => file.current?.click()}>{t(uploaded ? 'logo.replace' : 'logo.upload')}</Button>
        {value && <Button kind="ghost" onClick={() => { setLink(''); onValue(''); report(null); }}>{t('logo.remove')}</Button>}
      </div>
      <Input id={id} value={link} placeholder={t('logo.linkPlaceholder')} inputMode="url" autoComplete="off" maxLength={300} invalid={status?.tone === 'bad' && !uploaded}
        onChange={e => { setLink(e.target.value); onValue(e.target.value.trim()); }} aria-label={t('logo.orLink')} />
      <p className={`text-xs ${status?.tone === 'bad' ? 'text-red' : status?.tone === 'ok' ? 'text-vac' : 'text-muted'}`} role={status?.tone === 'bad' ? 'alert' : undefined}>
        {status?.text ?? t('logo.hint', { side: LOGO.side })}</p>
    </div>
  );
}

/** A field value in a list: an uploaded logo shows as a small picture, not as pages of text. */
export function shownValue(v: string | null | undefined) {
  if (!v) return '—';
  return v.startsWith('data:image/') ? <img src={v} alt="" className="inline-block h-6 max-w-16 rounded bg-white object-contain align-middle" /> : v;
}
