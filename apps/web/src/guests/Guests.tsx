/**
 * Guests (design D13): search by name or mobile, then the profile: past stays, IDs (masked; a passport's full number
 * on request), ID photos, and consent. Every look at a full number or a photo is logged, and the screen says so.
 */
import { countryName, purposeName } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImportPanel } from '../admin/ImportPanel';
import { api, type Me } from '../api';
import { fmtDay } from '../format';
import { Icon } from '../ui/Icon';
import { Button, errText, Input, Modal, Note, useToast } from '../ui/kit';

interface GuestRow { id: string; name: string; phone: string | null; city: string; nationality: string; stays: number; lastStay: string | null; inHouse: boolean }
interface Profile {
  id: string; name: string; phone: string | null; city: string; nationality: string; gender: string | null; birthYear: number | null; careOf: string; address: string; purgedAt: string | null;
  stays: { id: string; status: string; ref: number; room: string | null; arrival: string; departure: string; comingFrom: string; goingTo: string; purpose: string | null; withGuest: string | null }[];
  email: string | null;
  ids: { id: string; type: string; masked: string; verified: boolean; verifier: string; country: string | null; expires: string | null; hasFullNumber: boolean; at: string;
    images: { id: string; side: string; purgedAt: string | null; purgeReason: string | null }[] }[];
  marketing: boolean;
  consents: { purpose: string; granted: boolean; method: string; at: string; by: string }[];
}

export function Guests({ me }: { me: Me }) {
  const { t } = useTranslation();
  const [q, setQ] = useState(''), [term, setTerm] = useState(''), [open, setOpen] = useState<string | null>(null);
  useEffect(() => { const h = setTimeout(() => setTerm(q.trim()), 250); return () => clearTimeout(h); }, [q]);
  const list = useQuery({ queryKey: ['guests', term], queryFn: () => api<{ guests: GuestRow[] }>(`/guests?q=${encodeURIComponent(term)}`) });
  const boss = me.user.role === 'owner' || me.user.role === 'manager';
  const [importing, setImporting] = useState(false);
  return (
    <div className="mx-auto max-w-4xl">
      {boss && <div className="mb-3 flex justify-end"><Button kind={importing ? 'primary' : 'secondary'} icon="download" className="!min-h-9" onClick={() => setImporting(!importing)}>{t('imp.open')}</Button></div>}
      {importing && <div className="mb-4"><ImportPanel kind="guests" exportable={me.user.role === 'owner'} onImported={() => setImporting(false)} /></div>}
      <label className="mb-4 flex min-h-12 items-center gap-2.5 rounded-xl border border-line bg-surface px-3.5 shadow-card focus-within:border-brand">
        <Icon name="search" size={19} className="text-muted" />
        <input value={q} onChange={e => setQ(e.target.value)} autoFocus placeholder={t('guests.search')} maxLength={80} type="search" autoComplete="off" aria-label={t('guests.search')} className="flex-1 bg-transparent text-[15px] outline-none" />
      </label>
      {list.isError && <Note tone="danger">{errText(list.error)}</Note>}
      {list.data && (list.data.guests.length === 0
        ? <div className="rounded-2xl border border-line bg-surface p-8 text-center text-muted shadow-card">{t('guests.none')}</div>
        : <ul className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
          {list.data.guests.map(g => (
            <li key={g.id} className="border-b border-line last:border-0">
              <button type="button" onClick={() => setOpen(g.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-surface-2">
                <span className="grid size-10 place-items-center rounded-full bg-brand-soft text-sm font-bold text-brand">{g.name.split(/\s+/).map(w => w[0]).slice(0, 2).join('')}</span>
                <span className="min-w-0 flex-1"><b className="block truncate">{g.name}{g.nationality !== 'IND' && <span className="ml-2 text-xs font-semibold text-muted">{g.nationality}</span>}</b>
                  <small className="num block truncate text-muted">{[g.phone, g.city].filter(Boolean).join(' · ')}</small></span>
                {g.inHouse && <span className="rounded-full bg-occ-soft px-2.5 py-1 text-xs font-bold text-occ">{t('guests.inHouse')}</span>}
                <span className="text-right text-sm text-muted">{t('guests.staysCount', { count: g.stays })}{g.lastStay && <small className="block">{fmtDay(g.lastStay, 'en')}</small>}</span>
              </button>
            </li>
          ))}
        </ul>)}
      {open && <GuestProfile id={open} me={me} onClose={() => setOpen(null)} />}
    </div>
  );
}

function GuestProfile({ id, me, onClose }: { id: string; me: Me; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as 'en' | 'hi';
  const q = useQuery({ queryKey: ['guest', id], queryFn: () => api<Profile>(`/guests/${id}`) });
  const [numbers, setNumbers] = useState<Record<string, string>>({}), [photo, setPhoto] = useState<{ id: string; url: string } | null>(null), [busy, setBusy] = useState('');
  const qc = useQueryClient(), toast = useToast();
  const canErase = me.user.role === 'owner' || me.user.role === 'manager', readOnly = me.access.mode === 'read_only';

  const reveal = async (docId: string) => {
    try { const r = await api<{ number: string }>(`/guests/${id}/ids/${docId}/number`); setNumbers(n => ({ ...n, [docId]: r.number })); } catch (e) { toast(errText(e), 'error'); }
  };
  const view = async (imageId: string) => {
    const r = await fetch(`/api/guests/images/${imageId}`, { credentials: 'same-origin' });
    if (!r.ok) { toast(((await r.json().catch(() => null)) as { message?: string } | null)?.message ?? t('guests.photoGone'), 'error'); return; }
    setPhoto({ id: imageId, url: URL.createObjectURL(await r.blob()) });
  };
  const closePhoto = () => { if (photo) URL.revokeObjectURL(photo.url); setPhoto(null); };
  const post = async (key: string, url: string, body: unknown, msg: string) => {
    setBusy(key);
    try { await api(url, { method: 'POST', body }); toast(msg); void qc.invalidateQueries({ queryKey: ['guest', id] }); } catch (e) { toast(errText(e), 'error'); } finally { setBusy(''); }
  };

  const g = q.data;
  return (
    <Modal wide title={g?.name ?? t('common.loading')} sub={g ? [g.phone, g.email, g.city, countryName(g.nationality, lang)].filter(Boolean).join(' · ') : undefined} onClose={onClose}
      footer={<Button onClick={onClose}>{t('common.close')}</Button>}>
      {q.isError && <Note tone="danger">{errText(q.error)}</Note>}
      {g && <div className="flex flex-col gap-5">
        {g.purgedAt && <Note tone="warn">{t('guests.purged')}</Note>}
        {(g.address || g.careOf || g.gender || g.birthYear) && <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          {g.careOf && <Row k={t('reg.careOf')} v={g.careOf} />}{g.gender && <Row k={t('reg.gender')} v={t(`reg.g.${g.gender}`)} />}
          {g.birthYear && <Row k={t('reg.birthYear')} v={String(g.birthYear)} />}{g.address && <Row k={t('reg.address')} v={g.address} />}
        </dl>}

        <section>
          <h3 className="mb-2 font-bold">{t('guests.ids')}</h3>
          {g.ids.length === 0 ? <p className="text-sm text-muted">—</p> : <ul className="flex flex-col gap-2">
            {g.ids.map(d => (
              <li key={d.id} className="rounded-xl border border-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <b>{t(`id.${d.type}`)}</b><span className="num tracking-wider">{numbers[d.id] ?? d.masked}</span>
                  {d.verified && <span className="flex items-center gap-1 rounded-full bg-vac-soft px-2 py-0.5 text-xs font-bold text-vac"><Icon name="shield" size={13} />{t(`guests.verifier.${d.verifier}`)}</span>}
                  {d.country && <span className="text-sm text-muted">{countryName(d.country, lang)}{d.expires ? ` · ${t('guests.expires', { date: fmtDay(d.expires, lang) })}` : ''}</span>}
                  <span className="flex-1" />
                  {d.hasFullNumber && !numbers[d.id] && <Button className="!min-h-9" icon="eye" onClick={() => void reveal(d.id)}>{t('guests.showNumber')}</Button>}
                </div>
                {d.images.length > 0 && <div className="mt-2 flex flex-wrap gap-2">
                  {d.images.map(i => i.purgedAt
                    ? <span key={i.id} className="rounded-lg bg-surface-2 px-2.5 py-1.5 text-xs text-muted">{t(`checkin.photo.${i.side}`)} · {t(`guests.erased.${i.purgeReason ?? 'retention'}`)}</span>
                    : <span key={i.id} className="flex items-center gap-1">
                      <Button className="!min-h-9" icon="idcard" onClick={() => void view(i.id)}>{t(`checkin.photo.${i.side}`)}</Button>
                      {canErase && !readOnly && <Button className="!min-h-9" icon="trash" busy={busy === i.id} aria-label={t('guests.erase')}
                        onClick={() => { if (window.confirm(t('guests.eraseConfirm'))) void post(i.id, `/guests/images/${i.id}/erase`, undefined, t('guests.erasedToast')); }} />}
                    </span>)}
                </div>}
              </li>
            ))}
          </ul>}
          <p className="mt-2 flex items-center gap-1.5 text-xs text-muted"><Icon name="eye" size={14} />{t('guests.logged')}</p>
        </section>

        <section>
          <h3 className="mb-2 font-bold">{t('guests.stays')}</h3>
          <ul className="flex flex-col divide-y divide-line rounded-xl border border-line">
            {g.stays.map(s => (
              <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                <b className="num">#{s.ref}</b><span>{fmtDay(s.arrival, lang)} – {fmtDay(s.departure, lang)}</span>{s.room && <span className="text-muted">{t('desk.room', { room: s.room })}</span>}
                {s.withGuest && <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand">{t('guests.withGuest', { name: s.withGuest })}</span>}
                <span className="text-muted">{[s.comingFrom && `${s.comingFrom} →`, s.goingTo, s.purpose && purposeName(s.purpose, lang)].filter(Boolean).join(' ')}</span>
                <span className="flex-1" /><span className="text-xs font-semibold text-muted">{t(`guests.status.${s.status}`)}</span>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <h3 className="mb-2 font-bold">{t('checkin.consent')}</h3>
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line p-3 text-sm">
            <Icon name="chat" size={18} className="text-muted" />
            <span className="flex-1">{t(g.marketing ? 'guests.marketingYes' : 'guests.marketingNo')}</span>
            {!readOnly && <Button className="!min-h-9" busy={busy === 'consent'} onClick={() => void post('consent', `/guests/${id}/consent`, { marketing: !g.marketing }, t('guests.consentSaved'))}>
              {t(g.marketing ? 'guests.stopOffers' : 'guests.allowOffers')}</Button>}
          </div>
          <details className="mt-2 text-xs text-muted"><summary className="cursor-pointer">{t('guests.consentHistory')}</summary>
            <ul className="mt-1">{g.consents.map((c, i) => <li key={i}>{new Date(c.at).toLocaleString(lang === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: 'Asia/Kolkata' })} · {t(`guests.purpose.${c.purpose}`)}: <b>{c.granted ? '✓' : '✗'}</b> · {c.by}</li>)}</ul></details>
        </section>
      </div>}
      {photo && <Modal title={t('guests.photo')} sub={t('guests.photoLogged')} onClose={closePhoto} footer={<Button onClick={closePhoto}>{t('common.close')}</Button>}>
        <img src={photo.url} alt={t('guests.photo')} className="mx-auto max-h-[60vh] rounded-lg" /></Modal>}
    </Modal>
  );
}
const Row = ({ k, v }: { k: string; v: string }) => <div className="flex gap-2 py-0.5"><dt className="w-36 shrink-0 text-muted">{k}</dt><dd>{v}</dd></div>;
