/**
 * Kitchen display (design R5): open KOTs for one station or all, oldest first, as big cards a cook can read from a
 * step away. The timer turns amber at 15 minutes and red at 25. Start → Ready (the captain's floor shows it) → Served.
 * "Out of stock" greys an item out on every captain's phone at once. Hindi names when the screen is in Hindi.
 */
import { kotAge } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type Me } from '../api';
import { Icon } from '../ui/Icon';
import { Button, Chip, errText, Modal, Note, useToast } from '../ui/kit';
import { itemName, type Bi, type PosSetup } from './types';

interface Kot { id: string; number: number; status: 'new' | 'preparing' | 'ready'; stationId: string; station: string; stationHi: string; at: string; captain: string; where: string;
  lines: { qty: number; name: Bi; notes: Bi[]; cancelled: boolean }[] }

export function Kds({ me }: { me: Me }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const setup = useQuery({ queryKey: ['pos-setup'], queryFn: () => api<PosSetup>('/pos/setup') });
  const [station, setStation] = useState<string | null>(() => { try { return localStorage.getItem('pahuna-kds-station'); } catch { return null; } });
  const board = useQuery({ queryKey: ['kds', station], queryFn: () => api<{ kots: Kot[] }>(`/kds${station ? `?stationId=${station}` : ''}`), refetchInterval: 30_000 });
  const [, tick] = useState(0), [stock, setStock] = useState(false);
  const qc = useQueryClient(), toast = useToast(), readOnly = me.access.mode === 'read_only';
  useEffect(() => { const i = setInterval(() => tick(n => n + 1), 20_000); return () => clearInterval(i); }, []);
  const pick = (id: string | null) => { setStation(id); try { if (id) localStorage.setItem('pahuna-kds-station', id); else localStorage.removeItem('pahuna-kds-station'); } catch { /* private mode */ } };
  const move = async (k: Kot, status: 'preparing' | 'ready' | 'served') => {
    try { await api(`/kds/kots/${k.id}/status`, { method: 'POST', body: { status } }); void qc.invalidateQueries({ queryKey: ['kds'] }); }
    catch (e) { toast(errText(e), 'error'); }
  };

  const kots = board.data?.kots ?? [];
  return (
    <div className="mx-auto max-w-[1600px]">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Chip on={!station} onClick={() => pick(null)}>{t('kds.allStations')}</Chip>
        {setup.data?.stations.map(s => <Chip key={s.id} on={station === s.id} onClick={() => pick(s.id)}>{lang === 'hi' && s.nameHi ? s.nameHi : s.nameEn}</Chip>)}
        <span className="flex-1" />
        <p className="text-sm text-muted">{t('kds.open', { count: kots.filter(k => k.status !== 'ready').length })}</p>
        {!readOnly && <Button icon="alert" onClick={() => setStock(true)}>{t('kds.stock')}</Button>}
      </div>
      {board.isError && <Note tone="danger">{errText(board.error)}</Note>}
      {board.isSuccess && kots.length === 0 && <div className="rounded-2xl border border-line bg-surface p-12 text-center text-lg text-muted shadow-card"><Icon name="chef" size={36} className="mx-auto mb-2" />{t('kds.clear')}</div>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
        {kots.map(k => {
          const age = kotAge(k.at);
          const tone = k.status === 'ready' ? 'border-vac' : age.level === 'very_late' ? 'border-red' : age.level === 'late' ? 'border-due' : 'border-line';
          return (
            <article key={k.id} className={`flex flex-col rounded-2xl border-[3px] bg-surface shadow-card ${tone} ${k.status === 'ready' ? 'opacity-70' : ''}`}>
              <header className="flex items-center gap-2 border-b border-line px-4 py-2.5">
                <b className="text-2xl">{k.where}</b>
                <span className="flex-1 text-sm text-muted">KOT {k.number} · {lang === 'hi' && k.stationHi ? k.stationHi : k.station}</span>
                <span className={`num rounded-full px-2.5 py-1 text-sm font-extrabold ${age.level === 'very_late' ? 'bg-red text-white' : age.level === 'late' ? 'bg-due-soft text-due' : 'bg-surface-2'}`}>{age.mins}′</span>
              </header>
              <ul className="flex-1 px-4 py-2.5">
                {k.lines.map((l, i) => (
                  <li key={i} className={`py-1 text-xl leading-snug ${l.cancelled ? 'text-muted line-through' : ''}`}>
                    <b className="num">{l.qty}</b> × {itemName(l.name, lang)}
                    {l.notes.length > 0 && <span className="block text-base font-bold text-red">» {l.notes.map(n => (lang === 'hi' && n.hi ? n.hi : n.en)).join(' · ')}</span>}
                  </li>
                ))}
              </ul>
              {!readOnly && <footer className="flex gap-2 border-t border-line p-2.5">
                {k.status === 'new' && <Button className="flex-1 !min-h-12" onClick={() => void move(k, 'preparing')}>{t('kds.start')}</Button>}
                {k.status !== 'ready' && <Button kind="primary" icon="check" className="flex-1 !min-h-12 text-base" onClick={() => void move(k, 'ready')}>{t('kds.ready')}</Button>}
                {k.status === 'ready' && <Button className="flex-1 !min-h-12" onClick={() => void move(k, 'served')}>{t('kds.served')}</Button>}
              </footer>}
              <p className="px-4 pb-2 text-xs text-muted">{k.captain}</p>
            </article>
          );
        })}
      </div>
      {stock && setup.data && <StockSheet setup={setup.data} onClose={() => setStock(false)} />}
    </div>
  );
}

export function StockSheet({ setup, onClose }: { setup: PosSetup; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [q, setQ] = useState(''), [busy, setBusy] = useState('');
  const live = useQuery({ queryKey: ['pos-setup'], queryFn: () => api<PosSetup>('/pos/setup'), initialData: setup });
  const qc = useQueryClient(), toast = useToast();
  const items = live.data.items.filter(i => !q || i.nameEn.toLowerCase().includes(q.toLowerCase()) || i.nameHi.includes(q));
  const toggle = async (id: string, available: boolean) => {
    setBusy(id);
    try { await api(`/kds/items/${id}/availability`, { method: 'POST', body: { available } }); void qc.invalidateQueries({ queryKey: ['pos-setup'] }); }
    catch (e) { toast(errText(e), 'error'); } finally { setBusy(''); }
  };
  return (
    <Modal wide title={t('kds.stock')} sub={t('kds.stockSub')} onClose={onClose} footer={<Button onClick={onClose}>{t('common.close')}</Button>}>
      <input value={q} onChange={e => setQ(e.target.value)} placeholder={t('pos.search')} maxLength={40} type="search" autoComplete="off" aria-label={t('pos.search')} autoFocus className="mb-3 min-h-11 w-full rounded-lg border border-line bg-surface px-3 outline-none focus:border-brand" />
      <ul className="grid gap-1.5 sm:grid-cols-2">{items.map(i => (
        <li key={i.id} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2">
          <span className={`flex-1 ${i.available ? '' : 'text-muted line-through'}`}>{itemName(i, i18n.language)}</span>
          <Button className="!min-h-9" kind={i.available ? 'secondary' : 'primary'} busy={busy === i.id} onClick={() => void toggle(i.id, !i.available)}>{t(i.available ? 'kds.markOut' : 'kds.markBack')}</Button>
        </li>))}</ul>
    </Modal>
  );
}
