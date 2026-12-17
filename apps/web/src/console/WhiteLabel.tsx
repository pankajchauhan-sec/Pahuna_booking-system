/**
 * White label (paid add-on): the client's own product name and colour instead of Pahuna's, on their sign-in page, the
 * app's frame and the browser tab. The logo is the one in Business details. Only an admin turns it on (it is billed);
 * everyone else sees whether it is on. An offline PC picks it up with its next licence renewal.
 */
import { brandColorProblem, brandPalette } from '@pahuna/domain';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, errText, Field, Input, useToast } from '../ui/kit';
import type { ClientDetail } from './data';
import { Facts, Panel } from './parts';
import { useAct } from './ClientPage';

export function WhiteLabelPanel({ d, canSet }: { d: ClientDetail; canSet: boolean }) {
  const { t } = useTranslation();
  const act = useAct(), toast = useToast();
  const w = d.whiteLabel ?? { on: false, name: null, color: null };
  const [editing, setEditing] = useState(false), [busy, setBusy] = useState(false);
  const [name, setName] = useState(w.name ?? d.client.name), [color, setColor] = useState(w.color ?? '#1F6FEB');
  const hex = color.trim().toUpperCase(), problem = brandColorProblem(hex), nameBad = name.trim().length < 2 || name.trim().length > 40;

  const save = (on: boolean) => {
    setBusy(true);
    act(`/platform/clients/${d.client.id}/brand`, { on, name: name.trim(), color: hex }, t(on ? 'cn.wl.saved' : 'cn.wl.turnedOff'))
      .then(() => setEditing(false)).catch(e => toast(errText(e), 'error')).finally(() => setBusy(false));
  };

  return (
    <Panel title={t('cn.wl.title')} icon="sparkle" actions={canSet && !editing &&
      <Button className="!min-h-9" icon="edit" onClick={() => setEditing(true)}>{t(w.on ? 'cn.wl.change' : 'cn.wl.setUp')}</Button>}>
      {!editing && <>
        <Facts rows={[
          [t('cn.wl.status'), w.on ? t('cn.wl.on') : t('cn.wl.off')],
          ...(w.on && w.name && w.color ? [[t('cn.wl.name'), w.name], [t('cn.wl.color'),
            <span key="c" className="inline-flex items-center gap-2"><i className="size-4 rounded" style={{ background: w.color }} /><code>{w.color}</code></span>]] as [string, React.ReactNode][] : []),
          [t('cn.id.logo'), d.identity.logoUrl ?? t('cn.wl.noLogo')],
        ]} />
        <p className="mt-3 text-xs text-muted">{t('cn.wl.hint')}</p>
      </>}
      {editing && <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('cn.wl.name')} hint={t('cn.wl.nameHint')} error={nameBad ? t('cn.wl.nameBad') : null}>
            {(id, by) => <Input id={id} aria-describedby={by} value={name} maxLength={40} invalid={nameBad} onChange={e => setName(e.target.value)} />}</Field>
          <Field label={t('cn.wl.color')} hint={t('cn.wl.colorHint')} error={problem}>
            {(id, by) => <div className="flex gap-2">
              <input type="color" aria-label={t('cn.wl.pick')} value={/^#[0-9A-F]{6}$/.test(hex) ? hex.toLowerCase() : '#000000'} onChange={e => setColor(e.target.value.toUpperCase())}
                className="h-11 w-14 shrink-0 cursor-pointer rounded-lg border border-line bg-surface p-1" />
              <Input id={id} aria-describedby={by} value={color} maxLength={7} invalid={!!problem} onChange={e => setColor(e.target.value)} className="font-mono" />
            </div>}</Field>
        </div>
        {!problem && !nameBad && <Preview name={name.trim()} color={hex} logo={d.identity.logoUrl} />}
        <div className="flex flex-wrap gap-2">
          <Button kind="primary" busy={busy} disabled={!!problem || nameBad} onClick={() => save(true)}>{t(w.on ? 'cn.wl.save' : 'cn.wl.turnOn')}</Button>
          {w.on && <Button kind="ghost" disabled={busy || !!problem || nameBad} onClick={() => save(false)}>{t('cn.wl.turnOff')}</Button>}
          <Button kind="ghost" disabled={busy} onClick={() => setEditing(false)}>{t('common.cancel')}</Button>
        </div>
      </div>}
    </Panel>
  );
}

/** How the client's menu and a button will look, light and dark, before it is saved. */
function Preview({ name, color, logo }: { name: string; color: string; logo: string | null }) {
  const { t } = useTranslation();
  const p = brandPalette(color);
  const one = (mode: 'light' | 'dark') => {
    const c = p[mode], dark = mode === 'dark';
    return <div className="flex min-w-0 flex-1 overflow-hidden rounded-xl border border-line">
      <div className="w-24 shrink-0 p-2.5" style={{ background: `radial-gradient(160px 120px at 0% 0%, color-mix(in srgb, ${c.strong} 30%, transparent), transparent 70%), #0B0D1F` }}>
        {logo ? <img src={logo} alt="" className="mb-2 size-7 rounded-md bg-white object-contain" /> : <div className="mb-2 size-7 rounded-md bg-white/20" />}
        <div className="mb-1 h-2 rounded bg-white/25" /><div className="h-2 w-3/4 rounded bg-white/15" />
      </div>
      <div className="min-w-0 flex-1 p-3" style={{ background: dark ? '#11142A' : '#FFFFFF', color: dark ? '#E8EAF7' : '#11142B' }}>
        <p className="truncate text-sm font-bold">{name}</p>
        <p className="mb-2 text-xs" style={{ color: c.brand }}>{t('cn.wl.previewLink')}</p>
        <span className="inline-block rounded-lg px-3 py-1.5 text-xs font-semibold text-white" style={{ background: c.strong }}>{t('cn.wl.previewButton')}</span>
        <span className="ml-1.5 inline-block rounded-lg px-2 py-1.5 text-xs font-semibold" style={{ background: c.soft, color: c.brand }}>{t('cn.wl.previewTag')}</span>
      </div>
    </div>;
  };
  return <div><p className="mb-1.5 text-xs font-semibold text-muted">{t('cn.wl.preview')}</p><div className="flex flex-wrap gap-3">{one('light')}{one('dark')}</div></div>;
}
