/**
 * Console users (admins only): add a person with a role, and see their authenticator setup once (QR or secret, and a
 * one-time password); deactivate someone who left. Roles: admin (everything), support (no money or plan changes),
 * sales (enquiries and new clients).
 */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { Qr } from '../ui/Qr';
import { Button, errText, Field, Input, Modal, Note, Seg, useToast } from '../ui/kit';
import { useAct } from './ClientPage';
import { ago, fmtDate, type ConsoleMe } from './data';
import { PageHead, Panel, ShownOnce, Tag } from './parts';

interface CUser { id: string; email: string; name: string; role: 'admin' | 'support' | 'sales'; active: boolean; createdAt: string; deactivatedAt: string | null; locked: boolean; lastSignIn: string | null }
interface Added { id: string; email: string; password: string; totpSecret: string; otpauth: string }

export function Users({ me }: { me: ConsoleMe }) {
  const { t, i18n } = useTranslation();
  const q = useQuery({ queryKey: ['console', 'users'], queryFn: () => api<{ users: CUser[] }>('/platform/users') });
  const [email, setEmail] = useState(''), [name, setName] = useState(''), [role, setRole] = useState<'admin' | 'support' | 'sales'>('support'), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const [added, setAdded] = useState<Added | null>(null), [leaving, setLeaving] = useState<CUser | null>(null);
  const act = useAct(), toast = useToast();
  const add = async () => {
    setBusy(true); setErr('');
    try { setAdded(await act<Added>('/platform/users', { email, name, role })); setEmail(''); setName(''); } catch (e) { setErr(errText(e)); } finally { setBusy(false); }
  };
  return (
    <>
      <PageHead title={t('cn.nav.users')} sub={t('cn.users.sub')} />
      <div className="grid gap-5 lg:grid-cols-[1fr_minmax(300px,380px)]">
        <Panel title={t('cn.users.list')} icon="users">
          <ul className="-my-1 divide-y divide-line">{(q.data?.users ?? []).map(u => (
            <li key={u.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
              <span className="min-w-0 flex-1"><b>{u.name}</b>{u.id === me.user.id && <span className="text-muted"> · {t('cn.users.you')}</span>}
                <small className="block text-muted">{u.email} · {t('cn.users.lastIn')} {ago(u.lastSignIn, t)}{!u.active && u.deactivatedAt ? ` · ${t('cn.users.offSince', { date: fmtDate(u.deactivatedAt, i18n.language) })}` : ''}</small></span>
              <Tag tone={u.role === 'admin' ? 'info' : 'muted'}>{t(`cn.role.${u.role}`)}</Tag>
              {!u.active && <Tag tone="bad">{t('cn.users.inactive')}</Tag>}
              {u.locked && <Tag tone="warn">{t('cn.people.locked')}</Tag>}
              {u.active && u.id !== me.user.id && <Button className="!min-h-9" kind="ghost" onClick={() => setLeaving(u)}>{t('cn.users.deactivate')}</Button>}
            </li>))}</ul>
        </Panel>
        <Panel title={t('cn.users.add')} icon="plus">
          <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); void add(); }}>
            <Field label={t('cn.users.name')}>{id => <Input id={id} value={name} onChange={e => setName(e.target.value)} maxLength={60} />}</Field>
            <Field label={t('console.email')}>{id => <Input id={id} type="email" value={email} onChange={e => setEmail(e.target.value)} maxLength={120} />}</Field>
            <Field label={t('cn.users.role')} hint={t(`cn.roleHint.${role}`)}>{() => <Seg label={t('cn.users.role')} value={role} onChange={setRole} options={(['admin', 'support', 'sales'] as const).map(r => ({ v: r, label: t(`cn.role.${r}`) }))} />}</Field>
            {err && <Note tone="danger">{err}</Note>}
            <Button kind="primary" type="submit" busy={busy} disabled={name.trim().length < 2 || !email.includes('@')}>{t('cn.users.create')}</Button>
          </form>
        </Panel>
      </div>
      {added && <Modal title={t('cn.users.setup', { email: added.email })} onClose={() => setAdded(null)} footer={<Button kind="primary" onClick={() => setAdded(null)}>{t('cn.users.setupDone')}</Button>}>
        <div className="flex flex-col gap-4">
          <Note tone="warn">{t('cn.users.once')}</Note>
          <div className="flex flex-wrap items-center gap-4"><Qr text={added.otpauth} size={168} label={t('cn.users.qr')} /><p className="flex-1 text-sm text-muted">{t('cn.users.scan')}</p></div>
          <ShownOnce label={t('cn.users.secret')} value={added.totpSecret} />
          <ShownOnce label={t('cn.users.password')} value={added.password} />
        </div>
      </Modal>}
      {leaving && <Modal title={t('cn.users.deactivateTitle', { name: leaving.name })} onClose={() => setLeaving(null)} footer={<>
        <Button onClick={() => setLeaving(null)}>{t('common.cancel')}</Button>
        <Button kind="danger" onClick={() => void act(`/platform/users/${leaving.id}/deactivate`, {}, t('cn.users.deactivated')).then(() => setLeaving(null), e => toast(errText(e), 'error'))}>{t('cn.users.deactivate')}</Button></>}>
        <p className="text-sm">{t('cn.users.deactivateNote')}</p>
      </Modal>}
    </>
  );
}
