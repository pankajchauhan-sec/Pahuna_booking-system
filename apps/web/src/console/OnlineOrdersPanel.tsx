/**
 * Online orders (paid add-on, D-124): the client's own order page (<slug>.cynatech.in/order) and the orders inbox on
 * their restaurant screen. Only an admin turns it on (it is billed); an offline PC picks it up at its next sync and
 * then fetches orders every 15 seconds while it has internet.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, errText, useToast } from '../ui/kit';
import type { ClientDetail } from './data';
import { Facts, Panel } from './parts';
import { useAct } from './ClientPage';

export function OnlineOrdersPanel({ d, canSet }: { d: ClientDetail; canSet: boolean }) {
  const { t, i18n } = useTranslation();
  const act = useAct(), toast = useToast();
  const [busy, setBusy] = useState(false);
  const o = d.onlineOrders ?? { on: false, lastFetch: null }, offline = d.client.mode === 'local';
  const set = (on: boolean) => {
    setBusy(true);
    act(`/platform/clients/${d.client.id}/online-orders`, { on }, t(on ? 'cn.oo.turnedOn' : 'cn.oo.turnedOff')).catch(e => toast(errText(e), 'error')).finally(() => setBusy(false));
  };
  const when = (iso: string) => new Date(iso).toLocaleString(i18n.language === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <Panel title={t('cn.oo.title')} icon="arrow" actions={canSet &&
      <Button className="!min-h-9" kind={o.on ? 'ghost' : 'primary'} busy={busy} onClick={() => set(!o.on)}>{t(o.on ? 'cn.oo.turnOff' : 'cn.oo.turnOn')}</Button>}>
      <Facts rows={[
        [t('cn.oo.status'), o.on ? t('cn.oo.on') : t('cn.oo.off')],
        ...(o.on && d.client.url ? [[t('cn.oo.page'), <a key="u" className="text-brand underline" href={`${d.client.url}/order`} target="_blank" rel="noreferrer">{`${d.client.url}/order`}</a>]] as [string, React.ReactNode][] : []),
        ...(o.on && offline ? [[t('cn.oo.lastFetch'), o.lastFetch ? when(o.lastFetch) : t('cn.oo.never')]] as [string, React.ReactNode][] : []),
      ]} />
      <p className="mt-3 text-xs text-muted">{t(offline ? 'cn.oo.hintOffline' : 'cn.oo.hint')}</p>
    </Panel>
  );
}
