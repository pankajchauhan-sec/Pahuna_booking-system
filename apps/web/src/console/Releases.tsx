/**
 * Releases (S10, D-38): the offline builds Cynatech published, by the fingerprint the packaging script prints. Every
 * sync and renewal says which build a PC runs; one not on this list raises an "Unknown build" alert in System health.
 * Admins add a build (audited); everyone in the console can read the list.
 */
import { useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { checkPastDate, checkText } from '@pahuna/domain';
import { FormField, NoteInput, useForm } from '../ui/form';
import { Button, errText, Field, Input, Note, useToast } from '../ui/kit';
import { useAct } from './ClientPage';
import { fmtDate, istDay, type ConsoleMe } from './data';
import { CopyButton, Empty, PageHead, Panel } from './parts';

interface Release { id: number; version: string; hash: string; releasedOn: string; notes: string; addedBy: string; addedAt: string; pcs: number }

export function Releases({ me }: { me: ConsoleMe }) {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['console', 'releases'], queryFn: () => api<{ releases: Release[] }>('/platform/releases') });
  const list = q.data?.releases ?? [];
  return (
    <>
      <PageHead title={t('cn.nav.releases')} sub={t('cn.rel.sub')} />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Panel title={t('cn.rel.list')} icon="shield">
          {q.isError && <Note tone="danger">{errText(q.error)}</Note>}
          {q.isSuccess && list.length === 0 ? <Empty>{t('cn.rel.none')}</Empty> : (
            <ul className="-my-1 divide-y divide-line">
              {list.map(r => (
                <li key={r.id} className="py-3 text-sm">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <b className="text-base">Pahuna {r.version}</b>
                    <span className="text-muted">{fmtDate(r.releasedOn, i18n.language)}</span>
                    <span className="flex-1" />
                    <span className="text-muted">{t('cn.rel.pcs', { count: r.pcs })}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <code className="min-w-0 flex-1 truncate font-mono text-xs text-muted" title={r.hash}>{r.hash}</code>
                    <CopyButton text={r.hash} />
                  </div>
                  {r.notes && <p className="mt-1">{r.notes}</p>}
                  <p className="mt-0.5 text-xs text-muted">{t('cn.rel.addedBy', { who: r.addedBy, date: fmtDate(r.addedAt, i18n.language) })}</p>
                </li>))}
            </ul>)}
        </Panel>
        {me.can.includes('add_release') ? <AddRelease /> : <Note>{t('cn.rel.adminOnly')}</Note>}
      </div>
    </>
  );
}

function AddRelease() {
  const { t } = useTranslation();
  const [version, setVersion] = useState(''), [hash, setHash] = useState(''), [on, setOn] = useState(istDay()), [notes, setNotes] = useState(''), [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ version?: string; hash?: string; form?: string }>({});
  const act = useAct(), toast = useToast(), form = useForm();
  const h = hash.trim().toLowerCase(), onOk = checkPastDate(on, istDay()), notesOk = checkText(notes, 500);
  const save = async () => {
    setBusy(true); setErr({});
    try { await act('/platform/releases', { version: version.trim(), hash: h, releasedOn: on, notes: notes.trim() }, t('cn.rel.added')); setVersion(''); setHash(''); setNotes(''); form.reset(); }
    catch (e2) { if (!form.fromServer(e2)) setErr({ form: errText(e2) }); toast(errText(e2), 'error'); } finally { setBusy(false); }
  };
  /** Version and fingerprint have their own messages (no shared rule); the date and notes use the shared ones. */
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const bad = { version: /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version.trim()) ? undefined : t('cn.rel.badVersion'), hash: /^[0-9a-f]{64}$/.test(h) ? undefined : t('cn.rel.badHash') };
    setErr(bad);
    if (bad.version || bad.hash) { document.getElementById(bad.version ? 'rel-version' : 'rel-hash')?.focus(); return; }
    form.submit(save);
  };
  return (
    <Panel title={t('cn.rel.add')}>
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        {err.form && <Note tone="danger">{err.form}</Note>}
        <Field label={t('cn.rel.version')} error={err.version}>{(_id, d) => <Input id="rel-version" aria-describedby={d} value={version} onChange={e => setVersion(e.target.value.replace(/\s/g, ''))} maxLength={40} autoComplete="off" placeholder="1.0.3" className="num w-40" invalid={!!err.version} />}</Field>
        <Field label={t('cn.rel.hash')} hint={t('cn.rel.hashHint')} error={err.hash}>{(_id, d) => <Input id="rel-hash" aria-describedby={d} value={hash} onChange={e => setHash(e.target.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 64))} maxLength={64} autoComplete="off" className="font-mono text-xs" invalid={!!err.hash} spellCheck={false} />}</Field>
        <FormField form={form} name="releasedOn" label={t('cn.rel.on')} check={onOk}>{p => <Input {...p} type="date" value={on} max={istDay()} onChange={e => e.target.value && setOn(e.target.value)} className="w-48" />}</FormField>
        <FormField form={form} name="notes" label={t('cn.rel.notes')} check={notesOk}>{p => <NoteInput {...p} value={notes} onValue={setNotes} max={500} placeholder={t('cn.rel.notesHint')} />}</FormField>
        <Button kind="primary" type="submit" busy={busy}>{t('cn.rel.addButton')}</Button>
      </form>
    </Panel>
  );
}
