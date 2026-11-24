/** Enquiries from the product site: call back, book a demo, then win (convert to a client) or lose. Notes on each. */
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api';
import { Icon } from '../ui/Icon';
import { Button, errText, Input, Seg, useToast } from '../ui/kit';
import { useAct } from './ClientPage';
import { fmtWhen, waLink, type ConsoleMe, type Enquiry } from './data';
import { Empty, PageHead, Tag } from './parts';

const STATUSES = ['new', 'called', 'demo', 'won', 'lost'] as const;

export function Enquiries({ me }: { me: ConsoleMe }) {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const status = sp.get('status') ?? 'open';
  const q = useQuery({ queryKey: ['console', 'enquiries', 'all'], queryFn: () => api<{ enquiries: Enquiry[] }>('/platform/enquiries') });
  const list = (q.data?.enquiries ?? []).filter(e => status === 'all' || (status === 'open' ? !['won', 'lost'].includes(e.status) : e.status === status));
  return (
    <>
      <PageHead title={t('cn.nav.enquiries')} sub={t('cn.enq.sub')}>
        <Seg label={t('cn.f.show')} value={status} onChange={v => setSp(v === 'open' ? {} : { status: v }, { replace: true })}
          options={[{ v: 'open', label: t('cn.enq.open') }, { v: 'new', label: t('cn.enq.s.new') }, { v: 'won', label: t('cn.enq.s.won') }, { v: 'lost', label: t('cn.enq.s.lost') }, { v: 'all', label: t('cn.f.everyone') }]} />
      </PageHead>
      {q.data && list.length === 0 ? <Empty>{t('cn.enq.none')}</Empty> : (
        <ul className="flex flex-col gap-3">{list.map(e => <Row key={e.id} e={e} canCreate={me.can.includes('create_client')} />)}</ul>
      )}
    </>
  );
}

function Row({ e, canCreate }: { e: Enquiry; canCreate: boolean }) {
  const { t, i18n } = useTranslation();
  const [note, setNote] = useState(e.note ?? ''), act = useAct(), toast = useToast();
  const save = (body: { status?: string; note?: string }) => void act(`/platform/enquiries/${e.id}`, body, t('cn.saved')).catch(x => toast(errText(x), 'error'));
  return (
    <li className="rounded-2xl border border-line bg-surface p-4 shadow-card">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p><b className="text-[16px]">{e.hotel}</b> <span className="text-muted">· {e.city}{e.rooms ? ` · ${t('cn.enq.rooms', { count: e.rooms })}` : ''}</span></p>
          <p className="text-sm">{e.name} · <a className="num text-brand" href={`tel:+91${e.phone}`}>{e.phone}</a>{e.email ? ` · ${e.email}` : ''}</p>
          <p className="mt-1 flex flex-wrap gap-1.5 text-xs">{e.source === 'demo' && <Tag tone="warn">{t('cn.enq.fromDemo')}</Tag>}<Tag tone="info">{t(`cn.plan.${e.wants}`)}</Tag><Tag>{t(`cn.enq.ed.${e.edition}`)}</Tag><Tag>{e.lang === 'hi' ? 'हिंदी' : 'English'}</Tag>
            <span className="text-muted">{fmtWhen(e.at, i18n.language)}</span></p>
          {e.message && <p className="mt-2 text-sm text-muted">“{e.message}”</p>}
        </div>
        <Tag tone={e.status === 'new' ? 'warn' : e.status === 'won' ? 'ok' : e.status === 'lost' ? 'muted' : 'info'}>{t(`cn.enq.s.${e.status}`)}</Tag>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Seg label={t('cn.f.status')} value={e.status} onChange={v => save({ status: v })} options={STATUSES.filter(s => s !== 'won').map(s => ({ v: s, label: t(`cn.enq.s.${s}`) }))} />
        <a className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line px-3 text-sm font-semibold hover:bg-surface-2" target="_blank" rel="noopener noreferrer"
          href={waLink(e.phone, t('cn.wa.enquiry', { name: e.name }))}><Icon name="chat" size={16} />WhatsApp</a>
        {e.propertyId ? <Link to={`/clients/${e.propertyId}`} className="text-sm font-semibold text-brand">{t('cn.enq.client')}</Link>
          : canCreate && <Link to={`/clients/new?enquiry=${e.id}`} className="btn-primary inline-flex min-h-9 items-center gap-1.5 rounded-[10px] px-3 text-sm font-semibold"><Icon name="plus" size={16} />{t('cn.enq.convert')}</Link>}
      </div>
      <form className="mt-3 flex gap-2" onSubmit={x => { x.preventDefault(); save({ note }); }}>
        <Input value={note} onChange={x => setNote(x.target.value)} placeholder={t('cn.enq.note')} aria-label={t('cn.enq.note')} maxLength={1000} className="!min-h-9" />
        <Button type="submit" className="!min-h-9" disabled={note === (e.note ?? '')}>{t('cn.save')}</Button>
      </form>
      {e.handledBy && <p className="mt-1.5 text-xs text-muted">{t('cn.enq.last', { who: e.handledBy, when: e.handledAt ? fmtWhen(e.handledAt, i18n.language) : '' })}</p>}
    </li>
  );
}
