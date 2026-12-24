/**
 * Admin → Business details (S9): the name, legal name, address, GSTIN, invoice prefix and logo on every bill. Only
 * Cynatech sets them; the owner sees them here and can ask for a change, which lands in Cynatech's Requests inbox.
 * On the offline PC the request goes by WhatsApp or email instead (it can't reach Cynatech from here).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { checkGstin, checkInvoicePrefix, checkLogo, checkText, optional, syncProblem, type Check, type PcSyncStatus } from '@pahuna/domain';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, download, type Me } from '../api';
import { CodeInput, FormField, TextInput, useForm } from '../ui/form';
import { Icon } from '../ui/Icon';
import { Button, errText, Input, Modal, Note, useToast } from '../ui/kit';
import { AdminTabs } from './AdminTabs';
import { LogoField, shownValue } from '../ui/LogoField';
import { Qr } from '../ui/Qr';

interface Identity { name: string; legalName: string; address: string; city: string; gstin: string | null; regime: string; stateCode: string; invoicePrefix: string; logoUrl: string | null }
interface Req { id: number; at: string; by: string; changes: Record<string, string>; note: string | null; status: 'open' | 'done' | 'declined'; handled_at: string | null; reply: string | null }
const FIELDS = ['name', 'legalName', 'address', 'city', 'gstin', 'invoicePrefix', 'logoUrl'] as const;
type Field = (typeof FIELDS)[number];
const IDENTITY_MAX: Record<string, number> = { name: 80, legalName: 120, address: 300, city: 80, logoUrl: 300 };
/** A logo is a picture uploaded here (resized), an https link to one, or blank to remove it. */
const IDENTITY_RULE: Record<Field, (s: string) => Check<unknown>> = {
  name: s => checkText(s, 80, 2), legalName: s => checkText(s, 120, 2), address: s => checkText(s, 300), city: s => checkText(s, 80),
  gstin: optional(checkGstin), invoicePrefix: checkInvoicePrefix, logoUrl: optional(checkLogo),
};
export const CYNATECH = { phone: '9411134142', phoneText: '+91 94111 34142', email: 'support@cynatech.in' };

export function BusinessDetails({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['business'], queryFn: () => api<{ identity: Identity; requests: Req[] }>('/admin/identity') });
  const [asking, setAsking] = useState(false);
  const offlinePc = me.property.mode === 'local' && !me.cloudCopy;
  const id = q.data?.identity;
  return (
    <div className="mx-auto max-w-5xl">
      <AdminTabs me={me} />
      {q.isError && <Note tone="danger">{errText(q.error)}</Note>}
      {id && <div className="grid items-start gap-4 lg:grid-cols-[1fr_340px]">
        <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
          <div className="mb-4 flex flex-wrap items-start gap-3">
            <div className="flex-1"><h2 className="text-lg font-bold">{t('business.title')}</h2><p className="text-sm text-muted">{t('business.sub')}</p></div>
            <Button icon="edit" onClick={() => setAsking(true)}>{t('business.ask')}</Button>
          </div>
          <dl className="grid gap-x-6 gap-y-2.5 text-sm sm:grid-cols-[max-content_1fr]">
            {FIELDS.map(f => <div key={f} className="contents"><dt className="text-muted">{t(`business.f.${f}`)}</dt><dd className="font-medium">{(f === 'gstin' && !id.gstin) ? t('business.unregistered') : f === 'logoUrl' && id.logoUrl ? <img src={id.logoUrl} alt={t('business.f.logoUrl')} className="h-12 max-w-32 rounded-lg border border-line bg-white object-contain p-1" /> : (id[f] || '—')}</dd></div>)}
          </dl>
          <p className="mt-4 flex items-center gap-2 text-xs text-muted"><Icon name="lock" size={14} />{t('business.locked')}</p>
        </section>
        <div className="flex flex-col gap-4">
        <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
          <h2 className="mb-3 font-bold">{t('business.requests')}</h2>
          {!q.data?.requests.length ? <p className="text-sm text-muted">{t('business.noRequests')}</p> : (
            <ul className="space-y-3 text-sm">{q.data.requests.map(r => (
              <li key={r.id}>
                <p className="flex items-center gap-2"><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${r.status === 'open' ? 'bg-due-soft text-due' : r.status === 'done' ? 'bg-brand-soft text-brand' : 'bg-surface-3 text-muted'}`}>{t(`business.status.${r.status}`)}</span>
                  <span className="text-muted">{new Date(r.at).toLocaleDateString(i18n.language === 'hi' ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short' })}</span></p>
                <ul className="mt-1">{Object.entries(r.changes).map(([k, v]) => <li key={k}><span className="text-muted">{t(`business.f.${k}`)}:</span> {shownValue(v)}</li>)}</ul>
                {r.reply && <p className="mt-1 text-muted">Cynatech: {r.reply}</p>}
              </li>))}</ul>
          )}
        </section>
        {offlinePc && <CloudCopy />}
        <MyData me={me} />
        </div>
      </div>}
      {asking && id && <AskDialog id={id} offlinePc={offlinePc} name={me.property.name} onClose={() => setAsking(false)} />}
    </div>
  );
}

function AskDialog({ id, offlinePc, name, onClose }: { id: Identity; offlinePc: boolean; name: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState<Record<string, string>>(Object.fromEntries(FIELDS.map(k => [k, (id[k] ?? '') as string]))), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState(''), [logoProblem, setLogoProblem] = useState<string | null>(null), [noNet, setNoNet] = useState(false);
  const qc = useQueryClient(), toast = useToast();
  const changes = Object.fromEntries(FIELDS.filter(k => (f[k] ?? '').trim() !== ((id[k] ?? '') as string)).map(k => [k, k === 'gstin' || k === 'invoicePrefix' ? f[k]!.trim().toUpperCase() : f[k]!.trim()]));
  const form = useForm();
  // Only what changes is checked, with the same limits as Cynatech's identity form (IdentityFields).
  const checks = Object.fromEntries(Object.entries(changes).map(([k, v]) => [k, IDENTITY_RULE[k as Field]!(v)])) as Record<string, Check<unknown>>;
  const noteOk = checkText(note, 500);
  // An uploaded logo can't travel inside a WhatsApp text: the message says the picture follows in the same chat.
  const pictureToFollow = noNet && (changes.logoUrl ?? '').startsWith('data:');
  const text = `${t('business.waText', { hotel: name })}\n${Object.entries(changes).map(([k, v]) => `${t(`business.f.${k}`)}: ${k === 'logoUrl' && v.startsWith('data:') ? t('business.logoFollows') : v}`).join('\n')}${note ? `\n${note}` : ''}`;
  const waUrl = `https://wa.me/91${CYNATECH.phone}?text=${encodeURIComponent(text)}`;
  const copy = () => void navigator.clipboard?.writeText(`${text}\n\nCynatech: ${CYNATECH.phoneText} · ${CYNATECH.email}`).then(() => toast(t('business.copied')), () => toast(t('business.copyFailed'), 'error'));
  const send = async () => {
    setBusy(true); setErr('');
    try { await api('/admin/identity/requests', { method: 'POST', body: { changes, ...(note.trim() ? { note: note.trim() } : {}) } }); toast(t(offlinePc ? 'business.sentPc' : 'business.sent')); void qc.invalidateQueries({ queryKey: ['business'] }); onClose(); }
    catch (e) {
      // The offline PC sends to Cynatech's cloud; without internet (or if the cloud says no) WhatsApp is the way instead.
      if (offlinePc && e instanceof ApiError && ['no_internet', 'cloud_refused', 'ask_by_phone'].includes(e.code)) { setNoNet(true); setErr(''); }
      else if (!form.fromServer(e)) setErr(errText(e));
    } finally { setBusy(false); }
  };
  const allOk = Object.values(checks).every(c => c.ok) && noteOk.ok && !logoProblem, ready = Object.keys(changes).length > 0 && allOk;
  return (
    <Modal title={t('business.ask')} sub={t('business.askSub')} onClose={onClose} wide footer={<>
      <Button onClick={onClose}>{t('common.cancel')}</Button>
      {noNet ? <>
        <Button icon="copy" disabled={!ready} onClick={copy}>{t('business.copy')}</Button>
        <a className={`btn-primary inline-flex min-h-10 items-center gap-2 rounded-[10px] px-4 font-semibold ${!ready ? 'pointer-events-none opacity-60' : ''}`}
          href={waUrl} target="_blank" rel="noopener noreferrer"><Icon name="chat" size={18} />{t('business.sendWa')}</a></>
        : <Button kind="primary" busy={busy} disabled={!ready} onClick={() => form.submit(send)}>{t('business.send')}</Button>}</>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map(k => <div key={k} className={k === 'address' || k === 'logoUrl' ? 'sm:col-span-2' : ''}>
          <FormField form={form} name={`changes.${k}`} label={t(`business.f.${k}`)} hint={k === 'invoicePrefix' ? t('cn.new.prefixHint') : undefined} check={checks[k] ?? null}>{p =>
            k === 'gstin' ? <CodeInput {...p} length={15} value={f[k] ?? ''} onValue={v => setF(x => ({ ...x, [k]: v }))} />
              : k === 'invoicePrefix' ? <Input {...p} value={f[k] ?? ''} onChange={e => setF(x => ({ ...x, [k]: e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 5) }))} maxLength={5} autoComplete="off" autoCapitalize="characters" className="num uppercase" />
              : k === 'logoUrl' ? <LogoField id={p.id} value={f[k] ?? ''} onValue={v => setF(x => ({ ...x, [k]: v }))} onProblem={setLogoProblem} />
              : <TextInput {...p} value={f[k] ?? ''} onValue={v => setF(x => ({ ...x, [k]: v }))} max={IDENTITY_MAX[k] ?? 300} autoComplete="off" />}</FormField></div>)}
        <div className="sm:col-span-2"><FormField form={form} name="note" label={t('business.note')} check={noteOk}>{p => <TextInput {...p} value={note} onValue={setNote} max={500} autoComplete="off" />}</FormField></div>
      </div>
      {offlinePc && !noNet && <p className="mt-4 text-xs text-muted">{t('business.pcNote')}</p>}
      {noNet && <div className="mt-4 rounded-xl border border-line bg-surface-2 p-4 text-sm">
        <p className="mb-1 font-semibold text-due">{t('business.noNet')}</p>
        <p className="mb-2 font-semibold">{t('business.howTitle')}</p>
        <div className="flex flex-wrap items-start gap-4">
          <ol className="min-w-0 flex-1 list-decimal space-y-1.5 pl-5">
            <li>{t('business.howWa')}</li>
            <li>{t('business.howPhone')}</li>
            <li>{t('business.howOther', { phone: CYNATECH.phoneText, email: CYNATECH.email })}</li>
          </ol>
          {ready && <figure className="flex flex-col items-center gap-1"><Qr text={waUrl} size={150} label={t('business.qr')} /><figcaption className="text-xs text-muted">{t('business.qr')}</figcaption></figure>}
        </div>
        {pictureToFollow && <p className="mt-3 font-semibold text-due">{t('business.logoAttach')}</p>}
        <p className="mt-3 text-xs text-muted">{t('business.offlineNote2')}</p>
      </div>}
      {err && <div className="mt-4"><Note tone="danger">{err}</Note></div>}
    </Modal>
  );
}

/**
 * Download all my data (S10, DPDP Act): one ZIP of CSV files with everything this hotel keeps in Pahuna, for the owner.
 * Masked ID numbers only; no ID photos, passwords or PINs. Once an hour. Works on the offline PC too.
 */
function MyData({ me }: { me: Me }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  if (me.user.role !== 'owner' || me.support) return null;
  const go = async () => {
    setBusy(true);
    try { await download('/exports/all', 'pahuna-data.zip'); toast(t('mydata.done')); }
    catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
      <h2 className="mb-1 flex items-center gap-2 font-bold"><Icon name="download" size={18} className="text-brand" />{t('mydata.title')}</h2>
      <p className="mb-3 text-sm text-muted">{t('mydata.sub')}</p>
      <Button busy={busy} icon="download" onClick={() => void go()}>{t('mydata.button')}</Button>
      <p className="mt-2 text-xs text-muted">{t('mydata.note')}</p>
    </section>
  );
}

/**
 * 1.4.2, offline PC: is the hotel's data reaching Cynatech's cloud? When it last went, what's waiting, the problem in
 * plain words, and Sync now (sends at once and shows the result). Anyone in Admin can press it.
 */
function CloudCopy() {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient(), toast = useToast();
  const q = useQuery({ queryKey: ['pc-sync'], queryFn: () => api<{ sync: PcSyncStatus }>('/admin/sync'), refetchInterval: 30_000 });
  const [busy, setBusy] = useState(false);
  const s = q.data?.sync, problem = syncProblem(s?.problem), hi = i18n.language === 'hi';
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(hi ? 'hi-IN' : 'en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : t('business.sync.never'));
  const now = async () => {
    setBusy(true);
    try {
      const r = await api<{ sync: PcSyncStatus }>('/admin/sync', { method: 'POST' });
      qc.setQueryData(['pc-sync'], r);
      if (r.sync.problem) toast(t('business.sync.stillFailing'), 'error'); else toast(t('business.sync.done'));
    } catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
      <h2 className="mb-1 flex flex-wrap items-center gap-2 font-bold"><Icon name="cloud" size={18} className="text-brand" />{t('business.sync.title')}
        {s && <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${s.problem ? 'bg-due-soft text-due' : 'bg-brand-soft text-brand'}`}>{t(s.problem ? 'business.sync.failing' : 'business.sync.ok')}</span>}</h2>
      <p className="mb-3 text-sm text-muted">{t('business.sync.sub')}</p>
      {q.isError && <Note tone="danger">{errText(q.error)}</Note>}
      {s && <dl className="mb-3 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">{t('business.sync.lastSynced')}</dt><dd className="font-medium">{when(s.lastSynced)}</dd>
        <dt className="text-muted">{t('business.sync.tried')}</dt><dd className="font-medium">{when(s.triedAt)}</dd>
        <dt className="text-muted">{t('business.sync.waiting')}</dt><dd className="num font-medium">{s.waiting}</dd>
      </dl>}
      {problem && <div className="mb-3"><Note tone={problem.kind === 'network' ? 'warn' : 'danger'}>{hi ? problem.hi : problem.en} <span className="num text-xs opacity-70">({s?.problem})</span></Note></div>}
      <Button icon="cloud" busy={busy || !!s?.running} onClick={() => void now()}>{busy || s?.running ? t('business.sync.running') : t('business.sync.now')}</Button>
      <p className="mt-2 text-xs text-muted">{t('business.sync.note')}</p>
    </section>
  );
}
