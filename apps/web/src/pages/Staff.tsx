/**
 * Admin → Staff & access. The owner adds people (they get a WhatsApp invite to set a password), removes access the
 * moment someone leaves (signed out everywhere at once), and can restore them. Roles decide what each person opens.
 */
import { assignableRoles, canManageStaff, formatMobile, normaliseMobile, ROLES, type Role } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError, type Me, type StaffMember } from '../api';
import { initials } from '../shell/Shell';
import { Icon } from '../ui/Icon';
import { Button, Field, Input, Modal, Note, useToast } from '../ui/kit';
import { AdminTabs } from '../admin/AdminTabs';
import { PairPhone } from './PairPhone';
import { ResetPinDialog } from './Profile';

type Lang = 'en' | 'hi';
const STATUS_STYLE = { active: 'bg-vac-soft text-vac', invited: 'bg-due-soft text-due', removed: 'bg-surface-2 text-muted' } as const;
const STATUS_ICON = { active: 'check', invited: 'clock', removed: 'x' } as const;

function ago(iso: string | null, lang: Lang, never: string) {
  if (!iso) return never;
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000), rtf = new Intl.RelativeTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { numeric: 'auto' });
  if (mins < 60) return rtf.format(-mins, 'minute');
  if (mins < 60 * 24) return rtf.format(-Math.round(mins / 60), 'hour');
  return rtf.format(-Math.round(mins / 1440), 'day');
}

export function Staff({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Lang;
  const staff = useQuery({ queryKey: ['staff'], queryFn: () => api<StaffMember[]>('/staff'), enabled: canManageStaff(me.user.role) });
  const [adding, setAdding] = useState(false), [removing, setRemoving] = useState<StaffMember | null>(null);
  const [pairing, setPairing] = useState<StaffMember | null>(null), [pinReset, setPinReset] = useState<StaffMember | null>(null), [resetBusy, setResetBusy] = useState(false);
  const [invite, setInvite] = useState<{ name: string; mobile: string; url: string; text: string } | null>(null), [showRemoved, setShowRemoved] = useState(false);
  const qc = useQueryClient(), toast = useToast();
  const refresh = () => qc.invalidateQueries({ queryKey: ['staff'] });

  if (!canManageStaff(me.user.role)) return <Note tone="warn" icon="lock">{t('staff.ownerOnly')}</Note>;
  const all = staff.data ?? [], removed = all.filter(s => s.status === 'removed'), list = showRemoved ? all : all.filter(s => s.status !== 'removed');
  const readOnly = me.access.mode === 'read_only';

  const restore = async (s: StaffMember) => {
    try {
      const r = await api<{ inviteUrl: string | null }>(`/staff/${s.id}/restore`, { method: 'POST' });
      await refresh();
      if (r.inviteUrl) setInvite({ name: s.name, mobile: s.mobile, url: r.inviteUrl, text: t('staff.restoredInvite', { name: s.name }) });
      else toast(t('staff.restored', { name: s.name }));
    } catch (e) { toast(e instanceof ApiError ? e.message : String(e), 'error'); }
  };

  return (
    <div className="mx-auto max-w-5xl">
      <AdminTabs me={me} />
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-xl flex-1 text-muted">{t('staff.sub')}</p>
        <Button kind="primary" icon="plus" onClick={() => setAdding(true)} disabled={readOnly}>{t('staff.add')}</Button>
      </div>

      {staff.isError && <Note tone="danger">{staff.error.message} <button type="button" className="font-semibold underline" onClick={() => void staff.refetch()}>{t('common.retry')}</button></Note>}
      {staff.isPending && <p className="text-muted">{t('common.loading')}</p>}

      {staff.isSuccess && (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
          <table className="w-full text-left text-[15px]">
            <thead className="border-b border-line bg-surface-2 text-xs uppercase tracking-wide text-muted max-md:hidden">
              <tr><th className="px-4 py-3 font-semibold">{t('staff.col.person')}</th><th className="px-4 py-3 font-semibold">{t('staff.col.role')}</th>
                <th className="px-4 py-3 font-semibold">{t('staff.col.status')}</th><th className="px-4 py-3 font-semibold">{t('staff.col.pin')}</th>
                <th className="px-4 py-3 font-semibold">{t('staff.col.lastActive')}</th><th className="px-4 py-3"><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody>
              {list.map(s => (
                <tr key={s.id} className={`border-b border-line last:border-0 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:px-4 max-md:py-3 ${s.status === 'removed' ? 'opacity-60' : ''}`}>
                  <td className="px-4 py-3 max-md:w-full max-md:p-0">
                    <div className="flex items-center gap-3">
                      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-brand-soft text-sm font-bold text-brand">{initials(s.name)}</span>
                      <div className="min-w-0"><b className="block truncate">{s.name}{s.id === me.user.id && <span className="ml-1.5 text-sm font-normal text-muted">({t('staff.you')})</span>}</b>
                        <span className="num text-sm text-muted">{formatMobile(s.mobile)}</span></div>
                    </div>
                  </td>
                  <td className="px-4 py-3 max-md:p-0 max-md:text-sm">{ROLES[s.role][lang]}</td>
                  <td className="px-4 py-3 max-md:p-0">
                    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_STYLE[s.status]}`}>
                      <Icon name={STATUS_ICON[s.status]} size={13} />{t(`staff.status.${s.status}`)}</span>
                  </td>
                  <td className="px-4 py-3 text-sm max-md:hidden">{s.has_pin ? t('staff.pinYes') : t('staff.pinNo')}
                    {s.phones > 0 && <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-vac-soft px-2 py-0.5 text-xs font-semibold text-vac"><Icon name="phone" size={12} />{t('staff.phonePaired')}</span>}</td>
                  <td className="px-4 py-3 text-sm text-muted max-md:p-0">{ago(s.last_active_at, lang, t('staff.never'))}</td>
                  <td className="px-4 py-3 text-right max-md:ml-auto max-md:p-0">
                    {s.status === 'removed'
                      ? <Button kind="ghost" icon="undo" onClick={() => void restore(s)} disabled={readOnly}>{t('staff.restore')}</Button>
                      : s.role !== 'owner' && s.id !== me.user.id && <span className="inline-flex flex-wrap justify-end gap-1">
                        {(s.status === 'active' || s.role === 'housekeeper') && <Button kind="ghost" icon="phone" disabled={readOnly} onClick={() => setPairing(s)}>{t('staff.pair')}</Button>}
                        {s.status === 'active' && s.has_pin && <Button kind="ghost" icon="key" onClick={() => setPinReset(s)}>{t('profile.resetPin')}</Button>}
                        <Button kind="ghost" className="text-red" onClick={() => setRemoving(s)}>{t('staff.remove')}</Button></span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {removed.length > 0 && (
        <button type="button" className="mt-3 min-h-10 text-sm font-semibold text-brand" onClick={() => setShowRemoved(v => !v)}>
          {showRemoved ? t('staff.hideRemoved') : t('staff.showRemoved', { count: removed.length })}</button>
      )}

      {adding && <AddPerson me={me} onClose={() => setAdding(false)}
        onAdded={(name, mobile, url) => { setAdding(false); void refresh(); setInvite({ name, mobile, url, text: t('staff.added', { name }) }); }} />}
      {removing && <RemovePerson person={removing} colleagues={all.filter(s => s.status === 'active' && s.id !== removing.id)} onClose={() => setRemoving(null)}
        onDone={() => { toast(t('staff.removed', { name: removing.name })); setRemoving(null); void refresh(); }} />}
      {pinReset && <ResetPinDialog name={pinReset.name} busy={resetBusy} onClose={() => setPinReset(null)} onGo={() => {
        setResetBusy(true);
        api(`/pins/${pinReset.id}/reset`, { method: 'POST' }).then(() => { toast(t('profile.resetDone', { name: pinReset.name })); setPinReset(null); void refresh(); },
          e => toast(e instanceof ApiError ? e.message : String(e), 'error')).finally(() => setResetBusy(false));
      }} />}
      {pairing && <PairPhone person={pairing} onClose={() => { setPairing(null); void refresh(); }} />}
      {invite && <ShareInvite {...invite} hotel={me.property.name} onClose={() => setInvite(null)} />}
    </div>
  );
}

function AddPerson({ me, onClose, onAdded }: { me: Me; onClose: () => void; onAdded: (name: string, mobile: string, url: string) => void }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language as Lang;
  const [name, setName] = useState(''), [mobile, setMobile] = useState(''), [role, setRole] = useState<Role>('frontdesk');
  const [err, setErr] = useState<{ name?: string; mobile?: string; form?: string }>({}), [busy, setBusy] = useState(false);
  const roles = assignableRoles().filter(r => (me.property.plan === 'rooms' ? !['captain', 'kitchen'].includes(r) : me.property.plan === 'rest' ? !['hksup', 'housekeeper'].includes(r) : true));

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const m = normaliseMobile(mobile);
    const bad = { name: /\p{L}.*\p{L}/u.test(name.trim()) ? undefined : t('staff.badName'), mobile: m ? undefined : t('staff.badMobile') };
    if (bad.name || bad.mobile) { setErr(bad); return; }
    setBusy(true); setErr({});
    try {
      const r = await api<{ inviteUrl: string }>('/staff', { method: 'POST', body: { name: name.trim(), mobile: m, role } });
      onAdded(name.trim(), m!, r.inviteUrl);
    } catch (e2) {
      if (e2 instanceof ApiError && e2.code === 'mobile_in_use') setErr({ mobile: e2.message });
      else setErr({ form: e2 instanceof ApiError ? e2.message : String(e2) });
    } finally { setBusy(false); }
  };

  return (
    <Modal title={t('staff.add')} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="primary" busy={busy} onClick={() => void submit()}>{t('staff.addSubmit')}</Button></>}>
      <form onSubmit={e => void submit(e)} noValidate className="flex flex-col gap-5">
        {err.form && <Note tone="danger">{err.form}</Note>}
        <Field label={t('staff.name')} error={err.name}>{(id, d) => <Input id={id} aria-describedby={d} value={name} onChange={e => setName(e.target.value)} invalid={!!err.name} maxLength={60} />}</Field>
        <Field label={t('staff.mobile')} error={err.mobile} hint={t('staff.mobileHint')}>
          {(id, d) => <Input id={id} aria-describedby={d} value={mobile} onChange={e => setMobile(e.target.value)} invalid={!!err.mobile} inputMode="tel" placeholder="98XXX XXXXX" className="num"
            onBlur={() => { if (mobile && !normaliseMobile(mobile)) setErr(x => ({ ...x, mobile: t('staff.badMobile') })); else setErr(x => ({ ...x, mobile: undefined })); }} />}
        </Field>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">{t('staff.role')}</legend>
          <div className="flex flex-wrap gap-2">
            {roles.map(r => (
              <label key={r} className={`flex min-h-10 cursor-pointer items-center rounded-full border px-4 text-sm font-medium has-focus-visible:ring-4 has-focus-visible:ring-brand/30 ${role === r ? 'border-brand bg-brand text-white' : 'border-line hover:bg-surface-2'}`}>
                <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)} className="sr-only" />{ROLES[r][lang]}
              </label>
            ))}
          </div>
        </fieldset>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

function RemovePerson({ person, colleagues, onClose, onDone }: { person: StaffMember; colleagues: StaffMember[]; onClose: () => void; onDone: () => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState<'left' | 'role_change' | 'other'>('left'), [to, setTo] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const go = async () => {
    setBusy(true); setErr('');
    try { await api(`/staff/${person.id}/remove`, { method: 'POST', body: { reason, reassignTo: to || null } }); onDone(); }
    catch (e) { setErr(e instanceof ApiError ? e.message : String(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={t('staff.removeTitle', { name: person.name })} onClose={onClose}
      footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button kind="danger" busy={busy} onClick={() => void go()}>{t('staff.remove')}</Button></>}>
      <div className="flex flex-col gap-5">
        <p className="text-muted">{t('staff.removeBody')}</p>
        {err && <Note tone="danger">{err}</Note>}
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">{t('staff.reason')}</legend>
          <div className="flex flex-wrap gap-2">
            {(['left', 'role_change', 'other'] as const).map(r => (
              <label key={r} className={`flex min-h-10 cursor-pointer items-center rounded-full border px-4 text-sm font-medium has-focus-visible:ring-4 has-focus-visible:ring-brand/30 ${reason === r ? 'border-brand bg-brand text-white' : 'border-line hover:bg-surface-2'}`}>
                <input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} className="sr-only" />{t(`staff.reasons.${r}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <Field label={t('staff.reassign')}>
          {id => <select id={id} value={to} onChange={e => setTo(e.target.value)} className="min-h-11 rounded-lg border border-line bg-surface px-3">
            <option value="">{t('staff.nobody')}</option>
            {colleagues.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>}
        </Field>
      </div>
    </Modal>
  );
}

/** The invite link, shown once: send it on WhatsApp (click-to-chat, no setup needed) or copy it. */
function ShareInvite({ name, mobile, url, text, hotel, onClose }: { name: string; mobile: string; url: string; text: string; hotel: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const msg = t('staff.inviteText', { name, hotel, url });
  return (
    <Modal title={t('staff.whatsapp')} onClose={onClose} footer={<Button onClick={onClose}>{t('common.close')}</Button>}>
      <div className="flex flex-col gap-4">
        <p>{text}</p>
        <div className="flex items-center gap-2 rounded-xl border border-line bg-surface-2 p-2 pl-3">
          <code className="flex-1 truncate text-sm">{url}</code>
          <Button icon={copied ? 'check' : 'copy'} onClick={() => { void navigator.clipboard?.writeText(url).then(() => setCopied(true)); }}>{t(copied ? 'common.copied' : 'common.copy')}</Button>
        </div>
        <a href={`https://wa.me/91${mobile}?text=${encodeURIComponent(msg)}`} target="_blank" rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] bg-[#128C7E] px-4 font-semibold text-white hover:brightness-110">
          <Icon name="chat" size={18} />{t('staff.whatsapp')}</a>
      </div>
    </Modal>
  );
}
