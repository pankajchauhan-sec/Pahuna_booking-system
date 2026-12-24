/**
 * One client: identity, plan and subscription, licence and PC, sync and backups, people, support sessions, alerts,
 * notes and the activity timeline, with every control Cynatech has over the account. Buttons a role may not use are
 * not shown (the API and the database refuse them anyway).
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { checkDate, checkGstin, checkInvoicePrefix, checkLogo, checkRupees, checkText, checkUrl, gstinState, isValidGstin, optional, syncProblem, type Check, type ConsoleAction } from '@pahuna/domain';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { api } from '../api';
import { inr } from '../format';
import { Icon } from '../ui/Icon';
import { CodeInput, FormField, MoneyInput, NoteInput, TextInput, useForm, type Form } from '../ui/form';
import { Button, errText, Field, Input, Modal, Note, Seg, useToast } from '../ui/kit';
import { addDaysIso, ago, daysTo, fmtDate, fmtWhen, istDay, waLink, type ClientDetail, type ConsoleMe, type Identity, type IdRequest } from './data';
import { WhiteLabelPanel } from './WhiteLabel';
import { OnlineOrdersPanel } from './OnlineOrdersPanel';
import { LogoField, shownValue } from '../ui/LogoField';
import { CopyButton, Empty, Facts, PageHead, Panel, Select, ShownOnce, StatusTag, Tag, Warnings } from './parts';

type Dialog = null | 'payment' | 'plan' | 'trial' | 'suspend' | 'resume' | 'identity' | 'revoke' | 'move' | 'support' | 'reset'
  | { kind: 'identity'; request: IdRequest } | { kind: 'key'; key: string } | { kind: 'link'; url: string; resetKind: 'reset' | 'invite'; mobile: string | null; name: string }
  | { kind: 'supportOpen'; url: string; expiresAt: string; mode: string }
  | { kind: 'pcCode'; code: string; validUntil: string; mobile: string | null; name: string | null };

/** POST, then refresh every console list; errors become a toast unless the caller handles them. */
export function useAct() {
  const qc = useQueryClient(), toast = useToast();
  return async <T = unknown>(path: string, body: unknown = {}, ok?: string): Promise<T> => {
    const r = await api<T>(path, { method: 'POST', body });
    await qc.invalidateQueries({ queryKey: ['console'] });
    if (ok) toast(ok);
    return r;
  };
}

export function ClientPage({ me }: { me: ConsoleMe }) {
  const { t, i18n } = useTranslation();
  const { id = '' } = useParams();
  const q = useQuery({ queryKey: ['console', 'client', id], queryFn: () => api<ClientDetail>(`/platform/clients/${id}`) });
  const [dialog, setDialog] = useState<Dialog>(null);
  const act = useAct(), toast = useToast();
  const can = (a: ConsoleAction) => me.can.includes(a);
  if (q.isPending) return <p className="text-muted">{t('common.loading')}</p>;
  if (q.isError) return <Note tone="danger">{errText(q.error)}</Note>;
  const d = q.data, c = d.client, lang = i18n.language, offline = c.mode === 'local';
  const due = c.status === 'trial' ? c.trialEndsAt : c.validUntil;
  const liveKey = d.keys.find(k => !k.revokedAt);
  const run = (fn: () => Promise<unknown>) => () => void fn().catch(e => toast(errText(e), 'error'));
  const close = () => setDialog(null);

  return (
    <>
      <nav className="mb-2 text-sm"><Link to="/clients" className="text-muted hover:text-brand">← {t('cn.nav.clients')}</Link></nav>
      <PageHead title={c.name} sub={<>{c.legalName} · <a href={c.url} target="_blank" rel="noreferrer" className="text-brand hover:underline">{c.slug}</a> · {t(offline ? 'console.offlineEd' : 'console.cloudEd')} · {t(`cn.plan.${c.plan}`)}</>}>
        <StatusTag c={c} />
        {can('open_support') && <Button icon="eye" onClick={() => setDialog('support')}>{t('cn.support.open')}</Button>}
        {can('record_payment') && <Button kind="primary" icon="rupee" onClick={() => setDialog('payment')}>{t('cn.pay.record')}</Button>}
      </PageHead>
      {c.warnings.length > 0 && <div className="mb-4"><Warnings list={c.warnings} /></div>}

      <div className="grid gap-5 xl:grid-cols-[1fr_380px]">
        <div className="flex min-w-0 flex-col gap-5">
          <Panel title={t('cn.sub.title')} icon="receipt" actions={<div className="flex flex-wrap gap-1.5">
            {can('set_plan') && <Button className="!min-h-9" onClick={() => setDialog('plan')}>{t('cn.sub.changePlan')}</Button>}
            {can('extend_trial') && c.status === 'trial' && <Button className="!min-h-9" onClick={() => setDialog('trial')}>{t('cn.sub.extendTrial')}</Button>}
            {can('suspend') && c.status !== 'suspended' && <Button className="!min-h-9" kind="ghost" onClick={() => setDialog('suspend')}>{t('cn.sub.suspend')}</Button>}
            {can('resume') && c.status === 'suspended' && <Button className="!min-h-9" onClick={() => setDialog('resume')}>{t('cn.sub.resume')}</Button>}
          </div>}>
            <Facts rows={[
              [t('cn.col.plan'), t(`cn.plan.${c.plan}`)],
              [t('cn.col.status'), <span key="s" className="inline-flex flex-wrap items-center gap-2"><StatusTag c={c} />{c.suspendedReason && <span className="text-muted">{c.suspendedReason}</span>}</span>],
              [c.status === 'trial' ? t('cn.sub.trialEnds') : t('cn.sub.paidUntil'), due ? `${fmtDate(due, lang)}${daysTo(due) != null ? ` (${daysTo(due)! >= 0 ? t('cn.daysLeft', { count: daysTo(due)! }) : t('cn.daysAgo', { count: -daysTo(due)! })})` : ''}` : t('cn.sub.noEnd')],
              [t('cn.sub.since'), fmtDate(c.createdAt, lang)],
            ]} />
            <h3 className="mb-2 mt-5 text-sm font-bold">{t('cn.pay.title')}</h3>
            {d.payments.length === 0 ? <p className="text-sm text-muted">{t('cn.pay.none')}</p> : (
              <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm"><tbody>
                {d.payments.map(p => <tr key={p.id} className="border-t border-line">
                  <td className="py-2 pr-3 num font-bold">{inr(p.amountPaise)}</td><td className="py-2 pr-3">{t(`cn.pay.mode.${p.mode}`)}{p.reference && <small className="block text-muted">{p.reference}</small>}</td>
                  <td className="py-2 pr-3">{fmtDate(p.from, lang)} – {fmtDate(p.to, lang)}</td><td className="py-2 text-muted">{fmtDate(p.at, lang)} · {p.by}</td>
                </tr>)}
              </tbody></table></div>
            )}
            <p className="mt-3 text-xs text-muted">{t('cn.pay.tally')}</p>
          </Panel>

          <Panel title={t('cn.id.title')} icon="building" actions={can('edit_identity') && <Button className="!min-h-9" icon="edit" onClick={() => setDialog('identity')}>{t('cn.id.edit')}</Button>}>
            <Facts rows={[
              [t('cn.id.name'), d.identity.name], [t('cn.id.legalName'), d.identity.legalName], [t('cn.id.address'), d.identity.address || '—'], [t('cn.id.city'), d.identity.city || '—'],
              [t('cn.id.gstin'), d.identity.gstin ? `${d.identity.gstin} · ${gstinState(d.identity.gstin)?.name ?? ''}` : t('cn.id.unregistered')],
              [t('cn.id.regime'), t(`cn.regime.${d.identity.regime}`)], [t('cn.id.prefix'), <code key="p">{d.identity.invoicePrefix}</code>], [t('cn.id.logo'), shownValue(d.identity.logoUrl)],
            ]} />
            <div className="mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-line p-3">
              <Icon name="cloud" size={18} />
              <div className="min-w-0 flex-1 text-sm"><p className="font-semibold">{d.onSite ? t('cn.site.on') : t('cn.site.off')}</p><p className="text-xs text-muted">{t('cn.site.hint')}</p></div>
              {can('set_on_site') && <Button className="!min-h-9" kind={d.onSite ? 'ghost' : 'secondary'}
                onClick={run(() => act(`/platform/clients/${c.id}/on-site`, { show: !d.onSite }, t(d.onSite ? 'cn.site.hidden' : 'cn.site.shown')))}>{t(d.onSite ? 'cn.site.hide' : 'cn.site.show')}</Button>}
            </div>
            {d.requests.filter(r => r.status === 'open').map(r => (
              <div key={r.id} className="mt-4 rounded-xl border border-brand/40 bg-brand-soft p-3 text-sm">
                <p className="font-semibold">{t('cn.req.asked', { who: r.by, when: fmtWhen(r.at, lang) })}</p>
                <ChangeList changes={r.changes} current={d.identity as unknown as Record<string, string | null>} />
                {r.note && <p className="mt-1 text-muted">“{r.note}”</p>}
                {can('handle_request') && <div className="mt-2 flex gap-2">
                  <Button className="!min-h-9" kind="primary" onClick={() => setDialog({ kind: 'identity', request: r })}>{t('cn.req.apply')}</Button>
                  <Button className="!min-h-9" kind="ghost" onClick={run(() => act(`/platform/requests/${r.id}`, { status: 'declined', reply: t('cn.req.declinedReply') }, t('cn.req.declined')))}>{t('cn.req.decline')}</Button>
                </div>}
              </div>
            ))}
          </Panel>

          <WhiteLabelPanel d={d} canSet={can('set_brand')} />
          {c.plan !== 'rooms' && <OnlineOrdersPanel d={d} canSet={can('set_online_orders')} />}

          <Panel title={t('cn.people.title')} icon="users" actions={can('sign_out_all') && <Button className="!min-h-9" kind="ghost" icon="logout" onClick={run(async () => {
            const r = await act<{ ended: number }>(`/platform/clients/${c.id}/sign-out`, {}); toast(t('cn.people.signedOut', { count: r.ended }));
          })}>{t('cn.people.signOutAll')}</Button>}>
            {offline && <p className="mb-3 text-xs text-muted">{t('cn.people.offlineNote')}</p>}
            <ul className="-my-1 divide-y divide-line">
              {d.users.map(u => (
                <li key={u.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
                  <span className="min-w-0 flex-1"><b>{u.name}</b> <span className="text-muted">· {t(`cn.urole.${u.role}`, { defaultValue: u.role })}</span>
                    <small className="block text-muted">{u.mobile ?? u.email}{u.status === 'invited' ? ` · ${t('cn.invited')}` : ''} · {t('cn.people.active')} {ago(u.lastActiveAt, t)}{u.sessions ? ` · ${t('cn.people.sessions', { count: u.sessions })}` : ''}</small></span>
                  {u.locked && <Tag tone="bad">{t('cn.people.locked')}</Tag>}
                  {can('unlock_user') && (u.locked || u.failed > 0) && <Button className="!min-h-9" onClick={run(() => act(`/platform/clients/${c.id}/unlock`, { userId: u.id }, t('cn.people.unlocked', { name: u.name })))}>{t('cn.people.unlock')}</Button>}
                  {can('owner_reset') && u.role === 'owner' && <Button className="!min-h-9" icon="key" onClick={run(async () => {
                    const r = await act<{ kind: 'reset' | 'invite'; url: string; owner: { name: string; mobile: string | null } }>(`/platform/clients/${c.id}/owner-reset`, {});
                    setDialog({ kind: 'link', url: r.url, resetKind: r.kind, mobile: r.owner.mobile, name: r.owner.name });
                  })}>{t(u.status === 'invited' ? 'cn.people.newInvite' : 'cn.people.resetLink')}</Button>}
                  {can('sign_out_all') && u.sessions > 0 && <Button className="!min-h-9" kind="ghost" onClick={run(() => act(`/platform/clients/${c.id}/sign-out`, { userId: u.id }, t('cn.people.signedOut', { count: u.sessions })))}>{t('cn.people.signOut')}</Button>}
                </li>
              ))}
            </ul>
          </Panel>

          <Panel title={t('cn.timeline.title')} icon="clock">
            {d.timeline.length === 0 ? <Empty>{t('cn.timeline.none')}</Empty> : (
              <ol className="relative ml-2 border-l border-line">
                {d.timeline.map((e, i) => (
                  <li key={i} className="mb-3 ml-4 text-sm">
                    <span className="absolute -left-[5px] mt-1.5 size-2.5 rounded-full bg-brand" />
                    <p><b>{t(`cn.action.${e.action}`, { defaultValue: e.action })}</b> <span className="text-muted">· {e.who} · {fmtWhen(e.at, lang)}</span></p>
                    <AuditData data={e.data} />
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          {offline && <Panel title={t('cn.pc.title')} icon="monitor" actions={<div className="flex gap-1.5">
            {can('pc_reset_code') && liveKey?.activatedAt && <Button className="!min-h-9" icon="key" onClick={run(async () => {
              const r = await act<{ code: string; validUntil: string; owner: { name: string | null; mobile: string | null } }>(`/platform/clients/${c.id}/pc-reset-code`, {});
              setDialog({ kind: 'pcCode', code: r.code, validUntil: r.validUntil, mobile: r.owner.mobile, name: r.owner.name });
            })}>{t('cn.pc.resetCode')}</Button>}
            {can('move_pc') && <Button className="!min-h-9" onClick={() => setDialog('move')}>{t('cn.pc.move')}</Button>}
            {can('revoke_key') && liveKey && <Button className="!min-h-9" kind="ghost" onClick={() => setDialog('revoke')}>{t('cn.pc.revoke')}</Button>}
          </div>}>
            <Facts rows={[
              [t('cn.pc.device'), c.device ?? t('cn.notActivated')], [t('cn.pc.activated'), fmtDate(c.activatedAt, lang)], [t('cn.pc.renewed'), ago(c.renewedAt, t)],
              [t('cn.pc.synced'), ago(c.syncedAt, t)], [t('cn.pc.version'), c.appVersion ? `v${c.appVersion}` : '—'],
              [t('cn.pc.backup'), `${ago(c.backupAt, t)} · ${c.backupCopyAt ? t('console.copyOk') : t('console.noCopy')}`],
              [t('cn.pc.key'), liveKey ? t(liveKey.activatedAt ? 'cn.pc.keyInUse' : 'cn.pc.keyWaiting') : t('cn.pc.keyNone')],
            ]} />
            <SyncHealthBox id={c.id} h={d.syncHealth} canResend={can('resend_all')} />
            {d.keys.length > 1 && <details className="mt-3 text-sm"><summary className="cursor-pointer text-muted">{t('cn.pc.history', { count: d.keys.length })}</summary>
              <ul className="mt-2 space-y-1">{d.keys.map(k => <li key={k.id} className="text-muted">{fmtDate(k.createdAt, lang)} · {k.device ?? '—'} {k.revokedAt ? `· ${t('cn.pc.revokedOn', { date: fmtDate(k.revokedAt, lang) })}` : `· ${t('cn.pc.live')}`}</li>)}</ul></details>}
            <p className="mt-3 text-xs text-muted">{t('cn.pc.reaches')}</p>
          </Panel>}

          <Panel title={t('cn.support.title')} icon="eye">
            <p className="mb-3 text-xs text-muted">{t(offline ? 'cn.support.offlineHint' : 'cn.support.cloudHint')}</p>
            {d.support.length === 0 ? <p className="text-sm text-muted">{t('cn.support.none')}</p> : (
              <ul className="space-y-2 text-sm">{d.support.map(s => (
                <li key={s.id} className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 basis-full"><b>{s.agent}</b> <span className="text-muted">· {fmtWhen(s.createdAt, lang)}</span><small className="block text-muted">{s.reason}</small></span>
                  {s.active ? <><Tag tone="warn">{t('cn.support.until', { time: fmtWhen(s.expiresAt, lang) })}</Tag>
                    {can('end_support') && <Button className="!min-h-9" kind="ghost" onClick={run(() => act(`/platform/support/${s.id}/end`, {}, t('cn.support.ended')))}>{t('cn.support.end')}</Button>}</>
                    : <Tag>{t('cn.support.over')}</Tag>}
                </li>))}</ul>
            )}
          </Panel>

          <Panel title={t('console.alerts')} icon="shield">
            {d.alerts.length === 0 ? <p className="text-sm text-muted">{t('console.noAlerts')}</p> : (
              <ul className="space-y-1.5 text-sm">{d.alerts.slice(0, 8).map(a => (
                <li key={a.id} className="flex flex-wrap items-center gap-2"><Tag tone={a.seenAt ? 'muted' : 'bad'}>{t(`console.alert.${a.kind}`)}</Tag><span className="text-muted">{fmtWhen(a.at, lang)}</span>
                  {typeof (a.detail as { rule?: unknown } | undefined)?.rule === 'string' && <span className="w-full text-xs text-muted">{t(`console.reuseRule.${(a.detail as { rule: string }).rule}`)}</span>}</li>))}</ul>
            )}
          </Panel>

          <Notes id={c.id} notes={d.notes} canAdd={can('add_note')} />
        </div>
      </div>

      {dialog === 'payment' && <PaymentDialog id={c.id} plan={c.plan} validUntil={c.validUntil} onClose={close} />}
      {dialog === 'plan' && <PlanDialog id={c.id} plan={c.plan} offline={offline} onClose={close} />}
      {dialog === 'trial' && <TrialDialog id={c.id} trialEndsAt={c.trialEndsAt} onClose={close} />}
      {(dialog === 'suspend' || dialog === 'resume') && <ReasonDialog title={t(dialog === 'suspend' ? 'cn.sub.suspendTitle' : 'cn.sub.resumeTitle')} note={t(dialog === 'suspend' ? 'cn.sub.suspendNote' : 'cn.sub.resumeNote')}
        optional={dialog === 'resume'} danger={dialog === 'suspend'} cta={t(dialog === 'suspend' ? 'cn.sub.suspend' : 'cn.sub.resume')} onClose={close}
        onGo={reason => act(`/platform/clients/${c.id}/${dialog}`, reason ? { reason } : {}, t(dialog === 'suspend' ? 'cn.sub.suspended' : 'cn.sub.resumed')).then(close)} />}
      {dialog === 'revoke' && <ReasonDialog title={t('cn.pc.revokeTitle')} note={t('cn.pc.revokeNote')} danger cta={t('cn.pc.revoke')} onClose={close}
        onGo={reason => act(`/platform/clients/${c.id}/revoke-key`, { reason }, t('cn.pc.revoked')).then(close)} />}
      {dialog === 'move' && <ReasonDialog title={t('cn.pc.moveTitle')} note={t('cn.pc.moveNote')} cta={t('cn.pc.move')} onClose={close}
        onGo={async reason => { const r = await act<{ activationKey: string }>(`/platform/clients/${c.id}/move-pc`, { reason }); setDialog({ kind: 'key', key: r.activationKey }); }} />}
      {dialog === 'identity' && <IdentityDialog id={c.id} identity={d.identity} onClose={close} />}
      {typeof dialog === 'object' && dialog?.kind === 'identity' && <IdentityDialog id={c.id} identity={d.identity} request={dialog.request} onClose={close} />}
      {typeof dialog === 'object' && dialog?.kind === 'key' && <Modal title={t('cn.pc.newKey')} onClose={close} footer={<Button kind="primary" onClick={close}>{t('cn.done')}</Button>}>
        <ShownOnce label={t('cn.new.key')} value={dialog.key} />
        <p className="mt-3 text-sm text-muted">{t('cn.pc.newKeyNote')}</p>
        {c.owner?.mobile && <a className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-[10px] border border-line px-4 font-semibold hover:bg-surface-2" target="_blank" rel="noopener noreferrer"
          href={waLink(c.owner.mobile, t('cn.wa.key', { name: c.owner.name, hotel: c.name, key: dialog.key }))}><Icon name="chat" size={18} />{t('cn.wa.send')}</a>}
      </Modal>}
      {typeof dialog === 'object' && dialog?.kind === 'pcCode' && <Modal title={t('cn.pc.resetCodeTitle')} onClose={close} footer={<Button kind="primary" onClick={close}>{t('cn.done')}</Button>}>
        <ShownOnce label={t('cn.pc.resetCodeLabel')} value={dialog.code} />
        <p className="mt-3 text-sm">{t('cn.pc.resetCodeHow', { until: fmtWhen(dialog.validUntil, lang) })}</p>
        <p className="mt-2 text-sm text-muted">{t('cn.pc.resetCodeVoice')}</p>
      </Modal>}
      {typeof dialog === 'object' && dialog?.kind === 'link' && <LinkDialog {...dialog} hotel={c.name} offline={offline} onClose={close} />}
      {dialog === 'support' && <SupportDialog id={c.id} admin={me.user.role === 'admin'} onClose={close} onOpened={r => setDialog({ kind: 'supportOpen', ...r })} />}
      {typeof dialog === 'object' && dialog?.kind === 'supportOpen' && <Modal title={t('cn.support.ready')} onClose={close} footer={<>
        <Button onClick={close}>{t('cn.done')}</Button>
        <a href={dialog.url} target="_blank" rel="noopener noreferrer" onClick={close} className="btn-primary inline-flex min-h-10 items-center gap-2 rounded-[10px] px-4 font-semibold"><Icon name="eye" size={18} />{t('cn.support.go')}</a></>}>
        <Note>{t(dialog.mode === 'local' ? 'cn.support.readyOffline' : 'cn.support.readyCloud', { time: fmtWhen(dialog.expiresAt, lang) })}</Note>
        <p className="mt-3 text-sm text-muted">{t('cn.support.oneUse')}</p>
      </Modal>}
    </>
  );
}

const FIELD_LABEL: Record<string, string> = { ownerReset: 'cn.req.ownerReset', name: 'cn.id.name', legalName: 'cn.id.legalName', address: 'cn.id.address', city: 'cn.id.city', gstin: 'cn.id.gstin', invoicePrefix: 'cn.id.prefix', logoUrl: 'cn.id.logo', regime: 'cn.id.regime',
  legal_name: 'cn.id.legalName', invoice_prefix: 'cn.id.prefix', logo_url: 'cn.id.logo', state_code: 'cn.id.state' };

function ChangeList({ changes, current }: { changes: Record<string, string>; current?: Partial<Record<string, string | null>> }) {
  const { t } = useTranslation();
  return (
    <ul className="mt-1.5 space-y-0.5">{Object.entries(changes).map(([k, v]) => (
      <li key={k}><span className="text-muted">{t(FIELD_LABEL[k] ?? k)}:</span> {current && <><s className="text-muted">{shownValue(current[k])}</s> → </>}<b>{shownValue(v)}</b></li>
    ))}</ul>
  );
}

/** The data of an audit entry in words: before → after for changes, otherwise the few useful fields. */
export function AuditData({ data }: { data: Record<string, unknown> }) {
  const { t } = useTranslation();
  const before = data.before as Record<string, unknown> | undefined, after = data.after as Record<string, unknown> | undefined;
  const show = (v: unknown, k = '') => (v == null || v === '' ? '—' : /paise$/i.test(k) && typeof v === 'number' ? inr(v)
    : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? v.slice(0, 10) : typeof v === 'object' ? JSON.stringify(v) : String(v));
  // Internal ids say nothing to a person; the rest is shown as "label: value".
  const rest = Object.entries(data).filter(([k, v]) => !['before', 'after'].includes(k) && !/Id$|^(payment|note|announcement|user|newKey|alert)$/.test(k) && v != null && v !== '' && typeof v !== 'object');
  return (
    <div className="text-muted">
      {before && after && Object.keys({ ...before, ...after }).filter(k => show(before[k], k) !== show(after[k], k)).map(k =>
        <p key={k}>{t(FIELD_LABEL[k] ?? `cn.field.${k}`, { defaultValue: k })}: {show(before[k], k)} → <span className="text-ink">{show(after[k], k)}</span></p>)}
      {rest.length > 0 && <p>{rest.map(([k, v]) => `${t(FIELD_LABEL[k] ?? `cn.field.${k}`, { defaultValue: k })}: ${show(v, k)}`).join(' · ')}</p>}
    </div>
  );
}

function Notes({ id, notes, canAdd }: { id: string; notes: ClientDetail['notes']; canAdd: boolean }) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState(''), act = useAct(), toast = useToast();
  const add = useMutation({ mutationFn: () => act(`/platform/clients/${id}/notes`, { body: text }), onSuccess: () => setText(''), onError: e => toast(errText(e), 'error') });
  return (
    <Panel title={t('cn.notes.title')} icon="edit">
      {canAdd && <form className="mb-3 flex flex-col gap-2" onSubmit={e => { e.preventDefault(); if (text.trim()) add.mutate(); }}>
        <NoteInput value={text} onValue={setText} rows={2} placeholder={t('cn.notes.placeholder')} aria-label={t('cn.notes.placeholder')} max={2000} />
        <Button type="submit" className="self-end !min-h-9" busy={add.isPending} disabled={!text.trim()}>{t('cn.notes.add')}</Button>
      </form>}
      {notes.length === 0 ? <p className="text-sm text-muted">{t('cn.notes.none')}</p> : (
        <ul className="space-y-2.5 text-sm">{notes.map(n => <li key={n.id}><p className="whitespace-pre-wrap">{n.body}</p><small className="text-muted">{n.author} · {fmtWhen(n.at, i18n.language)}</small></li>)}</ul>
      )}
    </Panel>
  );
}

function Dialog({ title, onClose, onGo, cta, busy, disabled, danger, children, wide }: { title: string; onClose: () => void; onGo: () => void; cta: string; busy: boolean; disabled?: boolean; danger?: boolean; children: ReactNode; wide?: boolean }) {
  const { t } = useTranslation();
  return (
    <Modal title={title} onClose={onClose} wide={wide} footer={<><Button onClick={onClose}>{t('common.cancel')}</Button><Button kind={danger ? 'danger' : 'primary'} busy={busy} disabled={disabled} onClick={onGo}>{cta}</Button></>}>
      <div className="flex flex-col gap-4">{children}</div>
    </Modal>
  );
}
/** Sends once the form's checks pass (focus goes to the first bad field otherwise); the API's field errors show on the fields. */
function useSubmit<T>(form: Form, fn: () => Promise<T>, onDone?: (r: T) => void) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const send = async () => {
    setBusy(true); setErr(null);
    try { const r = await fn(); onDone?.(r); } catch (e) { setErr(errText(e)); form.fromServer(e); } finally { setBusy(false); }
  };
  return { busy, err, go: () => form.submit(send) };
}
/** Optional logo address: blank, or an http(s) URL of at most 300 characters (the same rule as the API). */
const checkLogoUrl = optional(checkLogo);

function ReasonDialog({ title, note, cta, danger, optional, onClose, onGo }: { title: string; note: string; cta: string; danger?: boolean; optional?: boolean; onClose: () => void; onGo: (reason: string) => Promise<unknown> }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState(''), form = useForm();
  const s = useSubmit(form, () => onGo(reason.trim()));
  return (
    <Dialog title={title} onClose={onClose} onGo={s.go} cta={cta} busy={s.busy} danger={danger}>
      <p className="text-sm text-muted">{note}</p>
      <FormField form={form} name="reason" label={optional ? t('cn.reasonOptional') : t('cn.reason')} hint={!optional ? t('cn.reasonHint') : undefined} check={checkText(reason, 300, optional ? 0 : 5)}>
        {p => <NoteInput {...p} value={reason} onValue={setReason} rows={2} max={300} />}</FormField>
      {s.err && <Note tone="danger">{s.err}</Note>}
    </Dialog>
  );
}

/** The last day of a period of `months` months starting on `from` (YYYY-MM-DD). */
const monthsOn = (from: string, months: number) => addDaysIso(new Date(Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1 + months, +from.slice(8, 10))).toISOString().slice(0, 10), -1);

/** Whole months from `from` to `to` (both included), when the period is exactly that; otherwise null. */
const wholeMonths = (from: string, to: string) => { for (let m = 1; m <= 36; m++) if (monthsOn(from, m) === to) return m; return null; };

interface PlanPrice { plan: string; basis: 'flat' | 'per_room'; monthlyPaise: number; yearlyMonths: number }
/**
 * What the price list (Plans & pricing) says this period costs: whole years at the yearly price (yearlyMonths months),
 * the rest by the month. Only for a flat price; per room needs the room count, which the console doesn't hold.
 */
export function priceFor(p: PlanPrice | undefined, months: number | null) {
  if (!p || p.basis !== 'flat' || !months) return null;
  const years = Math.floor(months / 12), rest = months % 12;
  return { paise: years * p.yearlyMonths * p.monthlyPaise + rest * p.monthlyPaise, years, rest };
}

function PaymentDialog({ id, plan, validUntil, onClose }: { id: string; plan: string; validUntil: string | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const act = useAct();
  const start = validUntil && Date.parse(validUntil) > Date.now() ? istDay(new Date(validUntil)) : istDay();
  const [amount, setAmount] = useState(''), [mode, setMode] = useState('upi'), [ref, setRef] = useState(''), [from, setFrom] = useState(start), [to, setTo] = useState(monthsOn(start, 12)), [note, setNote] = useState('');
  const prices = useQuery({ queryKey: ['console', 'prices'], queryFn: () => api<{ prices: PlanPrice[] }>('/platform/prices') });
  const listed = priceFor(prices.data?.prices.find(p => p.plan === plan), wholeMonths(from, to));
  const what = listed && [listed.years ? t('cn.pay.perYear', { count: listed.years }) : '', listed.rest ? t('cn.pay.perMonth', { count: listed.rest }) : ''].filter(Boolean).join(' + ');
  const form = useForm(), amountOk = checkRupees(amount, { min: 100, max: 100_000_000 });
  const s = useSubmit(form, () => act(`/platform/clients/${id}/payments`, { amountPaise: amountOk.ok ? amountOk.value : 0, mode, reference: ref.trim() || undefined, from, to, note: note.trim() || undefined }, t('cn.pay.recorded')), onClose);
  return (
    <Dialog title={t('cn.pay.record')} onClose={onClose} onGo={s.go} cta={t('cn.pay.save')} busy={s.busy}>
      <FormField form={form} name="amountPaise" label={t('cn.pay.amount')} check={amountOk}>{p => <MoneyInput {...p} value={amount} onValue={setAmount} placeholder={listed ? String(listed.paise / 100) : '10990'} />}</FormField>
      {listed && <p className="-mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">{t('cn.pay.suggest', { amount: inr(listed.paise), what })}
        {amount !== String(listed.paise / 100) && <button type="button" className="font-semibold text-brand underline" onClick={() => setAmount(String(listed.paise / 100))}>{t('cn.pay.useIt')}</button>}</p>}
      <Field label={t('cn.pay.how')}>{() => <Seg label={t('cn.pay.how')} value={mode} onChange={setMode} options={['upi', 'bank', 'cash', 'cheque', 'card'].map(m => ({ v: m, label: t(`cn.pay.mode.${m}`) }))} />}</Field>
      <FormField form={form} name="reference" label={t('cn.pay.reference')} hint={t('cn.pay.referenceHint')} check={checkText(ref, 80)}>{p => <TextInput {...p} value={ref} onValue={setRef} max={80} autoComplete="off" />}</FormField>
      <div className="grid grid-cols-2 gap-3">
        <FormField form={form} name="from" label={t('cn.pay.from')} check={checkDate(from)}>{p => <Input {...p} type="date" value={from} onChange={e => { if (e.target.value) { setFrom(e.target.value); if (to < e.target.value) setTo(monthsOn(e.target.value, 12)); } }} />}</FormField>
        <FormField form={form} name="to" label={t('cn.pay.to')} check={checkDate(to)}>{p => <Input {...p} type="date" value={to} min={from} onChange={e => e.target.value && setTo(e.target.value)} />}</FormField>
      </div>
      <div className="flex flex-wrap gap-1.5">{[[1, 'month'], [3, 'months3'], [12, 'year']].map(([m, k]) => <button key={k} type="button" className="rounded-full border border-line px-3 py-1 text-sm hover:bg-surface-2"
        onClick={() => setTo(monthsOn(from, m as number))}>{t(`cn.pay.${k}`)}</button>)}</div>
      <FormField form={form} name="note" label={t('cn.pay.note')} check={checkText(note, 300)}>{p => <TextInput {...p} value={note} onValue={setNote} max={300} autoComplete="off" />}</FormField>
      <Note>{t('cn.pay.effect', { date: fmtDate(`${to}T12:00:00Z`, i18n.language) })}</Note>
      {s.err && <Note tone="danger">{s.err}</Note>}
    </Dialog>
  );
}

function PlanDialog({ id, plan, offline, onClose }: { id: string; plan: string; offline: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const act = useAct();
  const [p, setP] = useState(plan), [reason, setReason] = useState(''), form = useForm();
  const s = useSubmit(form, () => act(`/platform/clients/${id}/plan`, { plan: p, reason: reason.trim() || undefined }, t('cn.sub.planChanged')), onClose);
  return (
    <Dialog title={t('cn.sub.changePlan')} onClose={onClose} onGo={s.go} cta={t('cn.save')} busy={s.busy} disabled={p === plan}>
      <Seg label={t('cn.col.plan')} value={p} onChange={setP} options={['rooms', 'rest', 'both'].map(x => ({ v: x, label: t(`cn.plan.${x}`) }))} />
      <p className="text-sm text-muted">{t('cn.sub.planNote')}{offline ? ` ${t('cn.sub.offlineNote')}` : ''}</p>
      <FormField form={form} name="reason" label={t('cn.reasonOptional')} check={checkText(reason, 300)}>{p2 => <TextInput {...p2} value={reason} onValue={setReason} max={300} autoComplete="off" />}</FormField>
      {s.err && <Note tone="danger">{s.err}</Note>}
    </Dialog>
  );
}

function TrialDialog({ id, trialEndsAt, onClose }: { id: string; trialEndsAt: string | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const act = useAct();
  const [days, setDays] = useState('7');
  const base = Math.max(Date.now(), trialEndsAt ? Date.parse(trialEndsAt) : 0);
  const s = useSubmit(useForm(), () => act(`/platform/clients/${id}/trial`, { days: Number(days) }, t('cn.sub.trialExtended')), onClose);
  return (
    <Dialog title={t('cn.sub.extendTrial')} onClose={onClose} onGo={s.go} cta={t('cn.save')} busy={s.busy}>
      <Seg label={t('cn.sub.byDays')} value={days} onChange={setDays} options={['3', '7', '14', '30'].map(d => ({ v: d, label: t('cn.days', { count: Number(d) }) }))} />
      <Note>{t('cn.sub.trialNew', { date: fmtDate(new Date(base + Number(days) * 86_400_000).toISOString(), i18n.language) })}</Note>
      {s.err && <Note tone="danger">{s.err}</Note>}
    </Dialog>
  );
}

function IdentityDialog({ id, identity, request, onClose }: { id: string; identity: Identity; request?: IdRequest; onClose: () => void }) {
  const { t } = useTranslation();
  const act = useAct();
  const init = { ...identity, gstin: identity.gstin ?? '', logoUrl: identity.logoUrl ?? '', ...(request?.changes ?? {}) } as Record<string, string>;
  const [f, setF] = useState(init), [reply, setReply] = useState(''), [logoProblem, setLogoProblem] = useState<string | null>(null);
  const set = (k: string) => (v: string) => setF(x => ({ ...x, [k]: v }));
  const form = useForm();
  const gst = f.gstin!.trim().toUpperCase(), state = gst && isValidGstin(gst) ? gstinState(gst) : null;
  const checks: Record<string, Check> = {
    name: checkText(f.name ?? '', 80, 2), legalName: checkText(f.legalName ?? '', 120, 2), address: checkText(f.address ?? '', 300), city: checkText(f.city ?? '', 80),
    invoicePrefix: checkInvoicePrefix(f.invoicePrefix ?? ''), logoUrl: checkLogoUrl(f.logoUrl ?? ''),
  };
  const gstCheck = f.regime === 'unregistered' ? optional(checkGstin)(gst) : checkGstin(gst);
  const changed = Object.fromEntries(Object.entries(f).filter(([k, v]) => ['name', 'legalName', 'address', 'city', 'gstin', 'regime', 'invoicePrefix', 'logoUrl'].includes(k)
    && (v ?? '') !== ((identity as unknown as Record<string, string | null>)[k] ?? '')).map(([k, v]) => [k, k === 'gstin' || k === 'invoicePrefix' ? v.trim().toUpperCase() : v.trim()]));
  const s = useSubmit(form, () => act(`/platform/clients/${id}/identity`, { fields: changed, ...(request ? { requestId: request.id, reply: reply.trim() || undefined } : {}) }, t('cn.id.saved')), onClose);
  const txt = (k: string, label: string, hint?: string, max = 120) => (
    <FormField form={form} name={`fields.${k}`} label={label} hint={hint} check={checks[k]}>{p => <TextInput {...p} value={f[k] ?? ''} autoComplete="off"
      onValue={v => set(k)(k === 'invoicePrefix' ? v.toUpperCase().replace(/[^A-Z]/g, '') : v)} max={max} className={k === 'invoicePrefix' ? 'font-mono uppercase' : ''} />}</FormField>);
  return (
    <Dialog wide title={request ? t('cn.req.applyTitle', { who: request.by }) : t('cn.id.edit')} onClose={onClose} onGo={s.go} cta={t('cn.save')} busy={s.busy} disabled={!Object.keys(changed).length}>
      {request && <Note>{t('cn.req.prefilled')}</Note>}
      <div className="grid gap-4 sm:grid-cols-2">
        {txt('name', t('cn.id.name'), undefined, 80)}{txt('legalName', t('cn.id.legalName'))}
        <div className="sm:col-span-2">{txt('address', t('cn.id.address'), undefined, 300)}</div>
        {txt('city', t('cn.id.city'), undefined, 80)}
        <FormField form={form} name="fields.gstin" label={t('cn.id.gstin')} hint={state ? t('cn.new.state', { state: state.name }) : t('cn.new.gstinHint')} check={gstCheck}>
          {p => <CodeInput {...p} length={15} value={f.gstin ?? ''} onValue={set('gstin')} className="font-mono" />}</FormField>
        <Field label={t('cn.id.regime')}>{id2 => <Select id={id2} value={f.regime!} onChange={set('regime')} options={['regular', 'composition', 'unregistered'].map(r => ({ v: r, label: t(`cn.regime.${r}`) }))} />}</Field>
        {txt('invoicePrefix', t('cn.id.prefix'), t('cn.new.prefixHint'), 5)}
        <div className="sm:col-span-2"><FormField form={form} name="fields.logoUrl" label={t('cn.id.logo')} check={logoProblem ? { ok: false, code: 'logo' } : checks.logoUrl!}>
          {p => <LogoField id={p.id} value={f.logoUrl ?? ''} onValue={set('logoUrl')} onProblem={setLogoProblem} />}</FormField></div>
      </div>
      {Object.keys(changed).length > 0 && <div className="rounded-xl bg-surface-2 p-3 text-sm"><p className="font-semibold">{t('cn.id.review')}</p><ChangeList changes={changed} current={identity as unknown as Record<string, string | null>} /></div>}
      {request && <FormField form={form} name="reply" label={t('cn.req.reply')} check={checkText(reply, 300)}>{p => <TextInput {...p} value={reply} onValue={setReply} max={300} placeholder={t('cn.req.replyHint')} autoComplete="off" />}</FormField>}
      {s.err && <Note tone="danger">{s.err}</Note>}
    </Dialog>
  );
}

function LinkDialog({ url, resetKind, mobile, name, hotel, offline, onClose }: { url: string; resetKind: 'reset' | 'invite'; mobile: string | null; name: string; hotel: string; offline: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const text = t(resetKind === 'reset' ? 'cn.wa.reset' : 'cn.wa.invite', { name, hotel, url });
  return (
    <Modal title={t(resetKind === 'reset' ? 'cn.people.resetReady' : 'cn.people.inviteReady')} onClose={onClose} footer={<Button kind="primary" onClick={onClose}>{t('cn.done')}</Button>}>
      <div className="flex flex-col gap-3">
        <ShownOnce label={t('cn.people.link')} value={url} mono={false} />
        <p className="text-sm text-muted">{t(resetKind === 'reset' ? 'cn.people.resetNote' : 'cn.people.inviteNote')}{offline ? ` ${t('cn.people.offlineReset')}` : ''}</p>
        <a className="btn-primary inline-flex min-h-10 items-center justify-center gap-2 rounded-[10px] px-4 font-semibold" target="_blank" rel="noopener noreferrer" href={waLink(mobile, text)}>
          <Icon name="chat" size={18} />{mobile ? t('cn.wa.sendTo', { mobile }) : t('cn.wa.send')}</a>
        <CopyButton text={text} label={t('cn.wa.copyMessage')} />
      </div>
    </Modal>
  );
}

function SupportDialog({ id, admin, onClose, onOpened }: { id: string; admin: boolean; onClose: () => void; onOpened: (r: { url: string; expiresAt: string; mode: string }) => void }) {
  const { t } = useTranslation();
  const act = useAct();
  const [reason, setReason] = useState(''), [minutes, setMinutes] = useState('30'), [writes, setWrites] = useState(false);
  const form = useForm();
  const s = useSubmit(form, () => act<{ url: string; expiresAt: string; mode: string }>(`/platform/clients/${id}/support`, { reason: reason.trim(), minutes: Number(minutes), readOnly: !writes }), onOpened);
  return (
    <Dialog title={t('cn.support.open')} onClose={onClose} onGo={s.go} cta={t('cn.support.create')} busy={s.busy}>
      <p className="text-sm text-muted">{t('cn.support.explain')}</p>
      <FormField form={form} name="reason" label={t('cn.reason')} hint={t('cn.support.reasonHint')} check={checkText(reason, 300, 5)}>{p => <NoteInput {...p} value={reason} onValue={setReason} rows={2} max={300} />}</FormField>
      <Field label={t('cn.support.length')}>{() => <Seg label={t('cn.support.length')} value={minutes} onChange={setMinutes} options={['15', '30', '60'].map(m => ({ v: m, label: t('cn.minutes', { count: Number(m) }) }))} />}</Field>
      {admin && <label className="flex items-start gap-2.5 text-sm"><input type="checkbox" className="mt-1 size-4 accent-[var(--brand)]" checked={writes} onChange={e => setWrites(e.target.checked)} />
        <span><b>{t('cn.support.allowChanges')}</b><span className="block text-muted">{t('cn.support.allowChangesHint')}</span></span></label>}
      {s.err && <Note tone="danger">{s.err}</Note>}
    </Dialog>
  );
}

/**
 * 1.4.2: what the PC itself says about its sync, after each attempt (every 2 minutes while Pahuna runs). Shows the
 * reason a PC isn't syncing ("Last sync 5 days ago" alone doesn't). "Send everything again" makes the PC queue all its
 * data for the next sync, for a cloud copy that looks incomplete.
 */
function SyncHealthBox({ id, h, canResend }: { id: string; h: ClientDetail['syncHealth']; canResend: boolean }) {
  const { t, i18n } = useTranslation();
  const act = useAct(), toast = useToast(), [busy, setBusy] = useState(false);
  if (h === undefined) return null;
  const problem = syncProblem(h?.lastError), hi = i18n.language === 'hi';
  const asked = !!h?.resendAskedAt && (!h.resentAt || h.resentAt < h.resendAskedAt);
  const resend = async () => {
    setBusy(true);
    try { await act(`/platform/clients/${id}/resend`, {}, t('cn.sync.asked')); } catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="mt-3 rounded-xl border border-line bg-surface-2 p-3 text-sm">
      <p className="mb-1.5 flex flex-wrap items-center gap-2 font-semibold">{t('cn.sync.title')}
        {h && (h.lastError ? <Tag tone={problem?.kind === 'network' ? 'warn' : 'bad'}>{t('cn.sync.failing')}</Tag> : <Tag tone="ok">{t('cn.sync.ok')}</Tag>)}</p>
      {!h ? <p className="text-muted">{t('cn.sync.none')}</p> : <>
        {problem && <p className="mb-1.5">{hi ? problem.hi : problem.en} <span className="num text-xs text-muted">({h.lastError})</span></p>}
        <p className="text-muted">{t('cn.sync.tried', { when: ago(h.triedAt, t) })} · {t('cn.sync.waiting', { count: h.waiting ?? 0 })} · {t('cn.sync.reported', { when: ago(h.reportedAt, t) })}</p>
        {asked && <p className="mt-1.5 text-due">{t('cn.sync.askedBy', { who: h.resendAskedBy ?? '—', when: ago(h.resendAskedAt, t) })}</p>}
        {h.resentAt && !asked && <p className="mt-1.5 text-muted">{t('cn.sync.resent', { when: ago(h.resentAt, t) })}</p>}
      </>}
      {canResend && <Button className="mt-2 !min-h-9" icon="upload" busy={busy} onClick={() => void resend()}>{t('cn.sync.resend')}</Button>}
      <p className="mt-1.5 text-xs text-muted">{t('cn.sync.resendHint')}</p>
    </div>
  );
}
