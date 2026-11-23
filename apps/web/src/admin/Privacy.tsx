/**
 * Admin → Data & privacy (design AP8): how long ID photos and register details are kept (D-06), whether ID
 * encryption and the Aadhaar signature check are set up, and who looked at which guest's ID.
 */
import { checkInt } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { FormField, IntInput, useForm } from '../ui/form';
import { Icon } from '../ui/Icon';
import { Button, errText, Note, useToast } from '../ui/kit';
import { AdminTabs } from './AdminTabs';

interface Privacy {
  idImageDays: number; registerYears: number; retentionRanOn: string | null; encryption: boolean; aadhaarSignatureCheck: boolean;
  counts: { images: number; erased: number; passports: number; form_c_pending: number };
  accessLog: { id: string; what: string; detail: string; guest: string | null; who: string; at: string }[];
}

export function PrivacyPage({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['privacy'], queryFn: () => api<Privacy>('/admin/privacy') });
  const [days, setDays] = useState(''), [years, setYears] = useState(''), [busy, setBusy] = useState(''), [err, setErr] = useState('');
  const qc = useQueryClient(), toast = useToast(), readOnly = me.access.mode === 'read_only';
  useEffect(() => { if (q.data) { setDays(String(q.data.idImageDays)); setYears(String(q.data.registerYears)); } }, [q.data]);

  const f = useForm(), daysOk = checkInt(days, 1, 365), yearsOk = checkInt(years, 1, 10);
  const save = async () => {
    if (!daysOk.ok || !yearsOk.ok) return;
    setBusy('save'); setErr('');
    try { await api('/admin/privacy', { method: 'POST', body: { idImageDays: daysOk.value, registerYears: yearsOk.value } }); toast(t('privacy.saved')); void qc.invalidateQueries({ queryKey: ['privacy'] }); }
    catch (e) { if (!f.fromServer(e)) setErr(errText(e)); } finally { setBusy(''); }
  };
  const runNow = async () => {
    setBusy('run');
    try { const r = await api<{ images: number; guests: number }>('/admin/privacy/run', { method: 'POST' }); toast(t('privacy.ran', r)); void qc.invalidateQueries({ queryKey: ['privacy'] }); }
    catch (e) { toast(errText(e), 'error'); } finally { setBusy(''); }
  };
  const p = q.data;
  return (
    <div className="mx-auto max-w-5xl">
      <AdminTabs me={me} />
      {q.isError && <Note tone="danger">{errText(q.error)}</Note>}
      {p && <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex flex-col gap-4">
          <section className="rounded-2xl border border-line bg-surface p-5 shadow-card">
            <h2 className="mb-1 text-lg font-bold">{t('privacy.retention')}</h2>
            <p className="mb-4 text-sm text-muted">{t('privacy.retentionWhy')}</p>
            <div className="flex flex-wrap items-end gap-4">
              <FormField form={f} name="idImageDays" label={t('privacy.imageDays')} hint={t('privacy.imageDaysHint')} check={daysOk}>{p => <IntInput {...p} value={days} onValue={setDays} digits={3} className="w-28" disabled={readOnly} />}</FormField>
              <FormField form={f} name="registerYears" label={t('privacy.registerYears')} hint={t('privacy.registerYearsHint')} check={yearsOk}>{p => <IntInput {...p} value={years} onValue={setYears} digits={2} className="w-28" disabled={readOnly} />}</FormField>
              {!readOnly && <Button kind="primary" busy={busy === 'save'} onClick={() => f.submit(save)}>{t('privacy.save')}</Button>}
            </div>
            {err && <div className="mt-3"><Note tone="danger">{err}</Note></div>}
            <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4 text-sm text-muted">
              <Icon name="clock" size={16} />{p.retentionRanOn ? t('privacy.lastRun', { date: p.retentionRanOn }) : t('privacy.neverRun')}
              {!readOnly && <Button className="!min-h-9" icon="trash" busy={busy === 'run'} onClick={() => void runNow()}>{t('privacy.runNow')}</Button>}
            </div>
          </section>

          <section className="rounded-2xl border border-line bg-surface shadow-card">
            <h2 className="px-5 pb-1 pt-5 text-lg font-bold">{t('privacy.accessLog')}</h2>
            <p className="px-5 pb-3 text-sm text-muted">{t('privacy.accessLogWhy')}</p>
            {p.accessLog.length === 0 ? <p className="px-5 pb-5 text-sm text-muted">{t('privacy.noAccess')}</p> : (
              <div className="overflow-x-auto"><table className="w-full text-sm">
                <thead><tr className="border-y border-line bg-surface-2 text-left"><th className="px-5 py-2">{t('privacy.when')}</th><th className="px-3 py-2">{t('privacy.who')}</th><th className="px-3 py-2">{t('privacy.what')}</th><th className="px-3 py-2">{t('privacy.guest')}</th></tr></thead>
                <tbody>{p.accessLog.map(a => (
                  <tr key={a.id} className="border-b border-line last:border-0">
                    <td className="num whitespace-nowrap px-5 py-2 text-muted">{new Date(a.at).toLocaleString(i18n.language === 'hi' ? 'hi-IN' : 'en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                    <td className="px-3 py-2">{a.who}</td><td className="px-3 py-2">{t(`privacy.access.${a.what}`)}{a.detail && <span className="text-muted"> · {a.detail}</span>}</td><td className="px-3 py-2">{a.guest ?? '—'}</td>
                  </tr>))}</tbody>
              </table></div>)}
          </section>
        </div>

        <aside className="flex flex-col gap-3">
          <Status ok={p.encryption} title={t('privacy.encryption')} text={t(p.encryption ? 'privacy.encryptionOn' : 'privacy.encryptionOff')} />
          <Status ok={p.aadhaarSignatureCheck} title={t('privacy.aadhaarCheck')} text={t(p.aadhaarSignatureCheck ? 'privacy.aadhaarCheckOn' : 'privacy.aadhaarCheckOff')} />
          <div className="rounded-2xl border border-line bg-surface p-4 text-sm shadow-card">
            <p className="flex justify-between py-1"><span>{t('privacy.countImages')}</span><b className="num">{p.counts.images}</b></p>
            <p className="flex justify-between py-1"><span>{t('privacy.countErased')}</span><b className="num">{p.counts.erased}</b></p>
            <p className="flex justify-between py-1"><span>{t('privacy.countPassports')}</span><b className="num">{p.counts.passports}</b></p>
            <p className="flex justify-between py-1"><span>{t('privacy.countFormC')}</span><b className={`num ${p.counts.form_c_pending ? 'text-due' : ''}`}>{p.counts.form_c_pending}</b></p>
          </div>
        </aside>
      </div>}
    </div>
  );
}

function Status({ ok, title, text }: { ok: boolean; title: string; text: string }) {
  return (
    <div className="flex gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card">
      <span className={`grid size-9 shrink-0 place-items-center rounded-full ${ok ? 'bg-vac-soft text-vac' : 'bg-due-soft text-due'}`}><Icon name={ok ? 'shield' : 'alert'} size={18} /></span>
      <div><b className="block">{title}</b><p className="text-sm text-muted">{text}</p></div>
    </div>
  );
}
