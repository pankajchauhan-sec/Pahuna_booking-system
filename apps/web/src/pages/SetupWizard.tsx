/**
 * First-run setup (S10): a new hotel goes from nothing to taking guests and orders. Room types and rates → rooms and
 * floors → restaurant, tables and kitchen stations → menu → printers → staff. Each step can be skipped and picked up
 * later (the server remembers), and rooms and the menu can come from an Excel sheet. The owner or a manager runs it;
 * each step uses the same Admin screens and endpoints as later changes.
 */
import { hasModule } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { api, type Me, type SetupStepName, type Wizard } from '../api';
import { useWizard } from './wizard-query';
import { homePath } from '../areas';
import { ImportPanel } from '../admin/ImportPanel';
import { MenuEditor, OutletForm, PrintingEditor, StationsCard, TablesEditor, useRestaurantAdmin } from '../admin/Restaurant';
import { AddRooms, RoomChip, TypeRow, type Setup } from '../admin/Rooms';
import { Icon, type IconName } from '../ui/Icon';
import { Button, errText, Note, useToast } from '../ui/kit';

const ICON: Record<SetupStepName, IconName> = { types: 'rupee', rooms: 'door', restaurant: 'utensils', menu: 'receipt', printers: 'print', staff: 'users' };


export function SetupWizard({ me }: { me: Me }) {
  const { t } = useTranslation();
  const w = useWizard(me), qc = useQueryClient(), toast = useToast(), nav = useNavigate();
  const [at, setAt] = useState<SetupStepName | null>(null), [busy, setBusy] = useState(false);
  const steps = w.data?.steps ?? [];
  useEffect(() => { if (!at && steps.length) setAt((steps.find(s => s.state === 'open') ?? steps[0]!).step); }, [at, steps]);
  const readOnly = me.access.mode === 'read_only';

  if (w.isPending) return <p className="text-muted">{t('common.loading')}</p>;
  if (w.isError) return <Note tone="danger">{errText(w.error)}</Note>;
  const i = Math.max(0, steps.findIndex(s => s.step === at)), cur = steps[i]!;
  const mark = async (state: 'done' | 'skipped') => {
    setBusy(true);
    try {
      await api('/setup/wizard', { method: 'POST', body: { step: cur.step, state } });
      await qc.invalidateQueries({ queryKey: ['wizard'] });
      if (i < steps.length - 1) setAt(steps[i + 1]!.step);
    } catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  const finish = async () => {
    setBusy(true);
    try {
      await api('/setup/wizard', { method: 'POST', body: { close: true } });
      await qc.invalidateQueries({ queryKey: ['wizard'] });
      toast(t('setup.finished')); void nav(homePath(me));
    } catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  const left = steps.filter(s => s.state === 'open').length;

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-2xl font-bold">{t('setup.heading', { name: me.property.name })}</h2>
          <p className="text-muted">{left ? t('setup.sub', { count: left }) : t('setup.allDone')}</p>
        </div>
        <Button kind="ghost" onClick={() => { try { sessionStorage.setItem('pahuna-setup-later', '1'); } catch { /* private window */ } void nav(homePath(me)); }}>{t('setup.later')}</Button>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-[230px_minmax(0,1fr)]">
        <ol className="flex gap-2 overflow-x-auto pb-1 lg:sticky lg:top-0 lg:flex-col lg:overflow-visible" aria-label={t('setup.steps')}>
          {steps.map((s, n) => (
            <li key={s.step} className="shrink-0">
              <button type="button" onClick={() => setAt(s.step)} aria-current={s.step === cur.step ? 'step' : undefined}
                className={`flex min-h-12 w-full items-center gap-3 rounded-xl border px-3 text-left transition ${s.step === cur.step ? 'border-brand bg-brand-soft' : 'border-line bg-surface hover:bg-surface-2'}`}>
                <span className={`grid size-7 shrink-0 place-items-center rounded-full text-xs font-extrabold ${s.state === 'done' ? 'bg-brand text-white' : s.state === 'skipped' ? 'bg-surface-3 text-muted' : 'bg-surface-2 text-ink'}`}>
                  {s.state === 'done' ? <Icon name="check" size={14} /> : n + 1}</span>
                <span className="min-w-0"><b className="block truncate text-sm">{t(`setup.step.${s.step}`)}</b>
                  <small className="block text-xs text-muted">{t(`setup.state.${s.state}`)}</small></span>
              </button>
            </li>))}
        </ol>

        <section className="min-w-0 rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5">
          <div className="mb-4 flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-soft text-brand"><Icon name={ICON[cur.step]} /></span>
            <div className="min-w-0"><p className="text-xs font-bold uppercase tracking-wider text-muted">{t('setup.stepOf', { n: i + 1, total: steps.length })}</p>
              <h3 className="text-xl font-bold">{t(`setup.step.${cur.step}`)}</h3><p className="text-sm text-muted">{t(`setup.help.${cur.step}`)}</p></div>
          </div>
          {readOnly && <div className="mb-4"><Note tone="warn" icon="lock">{t('setup.readOnly')}</Note></div>}
          <StepBody step={cur.step} me={me} w={w.data!} readOnly={readOnly} />
          <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-line pt-4">
            <Button kind="ghost" disabled={i === 0} onClick={() => setAt(steps[i - 1]!.step)}>← {t('common.back')}</Button>
            <span className="flex-1" />
            {cur.state !== 'done' && <Button busy={busy} onClick={() => void mark('skipped')}>{t('setup.skip')}</Button>}
            {i < steps.length - 1
              ? <Button kind="primary" busy={busy} onClick={() => (cur.state === 'done' ? setAt(steps[i + 1]!.step) : void mark('done'))}>{t('setup.next')}</Button>
              : <Button kind="primary" busy={busy} onClick={() => void finish()}>{t('setup.finish')}</Button>}
          </div>
        </section>
      </div>
    </div>
  );
}

function StepBody({ step, me, w, readOnly }: { step: SetupStepName; me: Me; w: Wizard; readOnly: boolean }) {
  if (step === 'types' || step === 'rooms') return <RoomsStep step={step} readOnly={readOnly} />;
  if (step === 'staff') return <StaffStep me={me} w={w} />;
  return <RestaurantStep step={step} readOnly={readOnly} />;
}

function RoomsStep({ step, readOnly }: { step: 'types' | 'rooms'; readOnly: boolean }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['setup-rooms'], queryFn: () => api<Setup>('/setup/rooms') }), qc = useQueryClient();
  const reload = () => { for (const k of ['setup-rooms', 'wizard', 'rack']) void qc.invalidateQueries({ queryKey: [k] }); };
  const d = q.data;
  if (q.isError) return <Note tone="danger">{errText(q.error)}</Note>;
  if (!d) return <p className="text-muted">{t('common.loading')}</p>;
  if (step === 'types') return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        {d.types.map(ty => <TypeRow key={ty.id} type={ty} readOnly={readOnly} onSaved={reload} />)}
        <TypeRow readOnly={readOnly} onSaved={reload} />
      </div>
      <p className="text-sm text-muted">{t('setup.typesTip')}</p>
      <ImportPanel kind="rooms" readOnly={readOnly} onImported={reload} />
    </div>
  );
  return (
    <div className="flex flex-col gap-5">
      {d.types.length ? <AddRooms types={d.types} readOnly={readOnly} onAdded={reload} /> : <Note>{t('rooms.typeFirst')}</Note>}
      {d.types.map(ty => {
        const list = d.rooms.filter(r => r.typeId === ty.id);
        return <div key={ty.id}>
          <p className="mb-2 font-semibold">{ty.nameEn} <span className="text-sm font-normal text-muted">· {t('rooms.count', { count: list.length })}</span></p>
          <div className="flex flex-wrap gap-2">{list.length ? list.map(r => <RoomChip key={r.id} room={r} readOnly={readOnly} onRemoved={reload} />) : <span className="text-sm text-muted">—</span>}</div>
        </div>;
      })}
      <ImportPanel kind="rooms" readOnly={readOnly} onImported={reload} />
    </div>
  );
}

function RestaurantStep({ step, readOnly }: { step: 'restaurant' | 'menu' | 'printers'; readOnly: boolean }) {
  const { t } = useTranslation();
  const { admin, setup, save, a, s, outlet } = useRestaurantAdmin();
  if (admin.isError || setup.isError) return <Note tone="danger">{errText(admin.error ?? setup.error)}</Note>;
  if (!a || !s) return <p className="text-muted">{t('common.loading')}</p>;
  if (step === 'restaurant') return (
    <div className="flex flex-col gap-1">
      <OutletForm key={outlet?.id ?? 'new'} a={a} outlet={outlet} onSave={b => void save(outlet ? `/pos/admin/outlets/${outlet.id}` : '/pos/admin/outlets', b)} />
      {outlet ? <TablesEditor s={s} outletId={outlet.id} save={save} /> : <Note>{t('setup.outletFirst')}</Note>}
      <StationsCard a={a} save={save} />
    </div>
  );
  if (step === 'menu') return (
    <div className="flex flex-col gap-4">
      {!outlet && <Note tone="warn">{t('setup.outletFirst')}</Note>}
      <ImportPanel kind="menu" readOnly={readOnly || !outlet} />
      {outlet && a.stations.length > 0 && <MenuEditor s={s} a={a} outletId={outlet.id} save={save} />}
      {outlet && a.stations.length === 0 && <Note>{t('setup.stationFirst')}</Note>}
    </div>
  );
  return <PrintingEditor a={a} save={save} />;
}

function StaffStep({ me, w }: { me: Me; w: Wizard }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-4">
      <p>{t('setup.staffCount', { count: w.counts.staff })}</p>
      {w.canInvite
        ? <div><Link to="/admin/staff" className="btn-primary inline-flex min-h-11 items-center gap-2 rounded-[10px] px-4 font-semibold"><Icon name="users" size={18} />{t('setup.openStaff')}</Link></div>
        : <Note>{t('setup.ownerInvites')}</Note>}
      {hasModule(me.property.plan, 'rooms') && <p className="text-sm text-muted">{t('setup.staffTip')}</p>}
    </div>
  );
}
