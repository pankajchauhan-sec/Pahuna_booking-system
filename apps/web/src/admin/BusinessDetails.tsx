/**
 * Admin → Business details (S9): the name, legal name, address, GSTIN, invoice prefix and logo on every bill. Only
 * Cynatech sets them; the owner sees them here and can ask for a change, which lands in Cynatech's Requests inbox.
 * On the offline PC the request goes by WhatsApp or email instead (it can't reach Cynatech from here).
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { isValidGstin } from '@pahuna/domain';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, download, type Me } from '../api';
import { Icon } from '../ui/Icon';
import { Button, errText, Field, Input, Modal, Note, useToast } from '../ui/kit';
import { AdminTabs } from './AdminTabs';

interface Identity { name: string; legalName: string; address: string; city: string; gstin: string | null; regime: string; stateCode: string; invoicePrefix: string; logoUrl: string | null }
interface Req { id: number; at: string; by: string; changes: Record<string, string>; note: string | null; status: 'open' | 'done' | 'declined'; handled_at: string | null; reply: string | null }
const FIELDS = ['name', 'legalName', 'address', 'city', 'gstin', 'invoicePrefix', 'logoUrl'] as const;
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
            {FIELDS.map(f => <div key={f} className="contents"><dt className="text-muted">{t(`business.f.${f}`)}</dt><dd className="font-medium">{(f === 'gstin' && !id.gstin) ? t('business.unregistered') : (id[f] || '—')}</dd></div>)}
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
                <ul className="mt-1">{Object.entries(r.changes).map(([k, v]) => <li key={k}><span className="text-muted">{t(`business.f.${k}`)}:</span> {v || '—'}</li>)}</ul>
                {r.reply && <p className="mt-1 text-muted">Cynatech: {r.reply}</p>}
              </li>))}</ul>
          )}
        </section>
        <MyData me={me} />
        </div>
      </div>}
      {asking && id && <AskDialog id={id} offlinePc={offlinePc} name={me.property.name} onClose={() => setAsking(false)} />}
    </div>
  );
}

function AskDialog({ id, offlinePc, name, onClose }: { id: Identity; offlinePc: boolean; name: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [f, setF] = useState<Record<string, string>>(Object.fromEntries(FIELDS.map(k => [k, (id[k] ?? '') as string]))), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const qc = useQueryClient(), toast = useToast();
  const changes = Object.fromEntries(FIELDS.filter(k => (f[k] ?? '').trim() !== ((id[k] ?? '') as string)).map(k => [k, k === 'gstin' || k === 'invoicePrefix' ? f[k]!.trim().toUpperCase() : f[k]!.trim()]));
  const gstBad = !!changes.gstin && !isValidGstin(changes.gstin);
  const text = `${t('business.waText', { hotel: name })}\n${Object.entries(changes).map(([k, v]) => `${t(`business.f.${k}`)}: ${v}`).join('\n')}${note ? `\n${note}` : ''}`;
  const send = async () => {
    setBusy(true); setErr('');
    try { await api('/admin/identity/requests', { method: 'POST', body: { changes, ...(note ? { note } : {}) } }); toast(t('business.sent')); void qc.invalidateQueries({ queryKey: ['business'] }); onClose(); }
    catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={t('business.ask')} sub={t('business.askSub')} onClose={onClose} wide footer={<>
      <Button onClick={onClose}>{t('common.cancel')}</Button>
      {offlinePc ? <a className={`btn-primary inline-flex min-h-10 items-center gap-2 rounded-[10px] px-4 font-semibold ${!Object.keys(changes).length ? 'pointer-events-none opacity-60' : ''}`}
        href={`https://wa.me/91${CYNATECH.phone}?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer"><Icon name="chat" size={18} />{t('business.sendWa')}</a>
        : <Button kind="primary" busy={busy} disabled={!Object.keys(changes).length || gstBad} onClick={() => void send()}>{t('business.send')}</Button>}</>}>
      <div className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map(k => <div key={k} className={k === 'address' || k === 'logoUrl' ? 'sm:col-span-2' : ''}>
          <Field label={t(`business.f.${k}`)} error={k === 'gstin' && gstBad ? t('cn.new.gstinBad') : undefined} hint={k === 'invoicePrefix' ? t('cn.new.prefixHint') : undefined}>{fid =>
            <Input id={fid} value={f[k] ?? ''} onChange={e => setF(x => ({ ...x, [k]: e.target.value }))} maxLength={k === 'invoicePrefix' ? 5 : k === 'gstin' ? 15 : 300} />}</Field></div>)}
        <div className="sm:col-span-2"><Field label={t('business.note')}>{fid => <Input id={fid} value={note} onChange={e => setNote(e.target.value)} maxLength={500} />}</Field></div>
      </div>
      {offlinePc && <div className="mt-4"><Note>{t('business.offlineNote', { phone: CYNATECH.phoneText, email: CYNATECH.email })}</Note></div>}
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
