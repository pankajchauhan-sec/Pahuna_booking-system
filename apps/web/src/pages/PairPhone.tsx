/**
 * Staff & access → Pair phone (D-54): a one-time QR code (10 minutes) that signs one staff member's phone in, with
 * nothing to type. Who paired whose phone, and on what device, is recorded. Offline edition: the owner's browser may
 * be on "localhost", so the code carries the PC's address on the hotel network instead.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, type StaffMember } from '../api';
import { Icon } from '../ui/Icon';
import { Button, errText, Modal, Note, useToast } from '../ui/kit';
import { Qr } from '../ui/Qr';

const LOCAL = ['localhost', '127.0.0.1', '[::1]'];

export function PairPhone({ person, onClose }: { person: StaffMember; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient(), toast = useToast();
  const local = LOCAL.includes(location.hostname);
  const lan = useQuery({ queryKey: ['lan'], queryFn: () => api<string[]>('/staff/lan'), enabled: local });
  const [ip, setIp] = useState<string | null>(null);
  const [code, setCode] = useState<{ token: string; expiresAt: string } | null>(null), [err, setErr] = useState(''), [now, setNow] = useState(Date.now());
  const [paired, setPaired] = useState(false);

  // A code when the window opens, and again on "Show a new code" (each bump of `round`).
  const [round, setRound] = useState(0);
  useEffect(() => {
    setErr('');
    api<{ token: string; expiresAt: string }>(`/staff/${person.id}/pair`, { method: 'POST' }).then(setCode, e => setErr(errText(e)));
  }, [person.id, round]);
  const make = () => setRound(n => n + 1);
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  // Notice when the phone has used the code (the staff list counts paired phones).
  useEffect(() => {
    if (!code || paired) return;
    const i = setInterval(async () => {
      const list = await api<StaffMember[]>('/staff').catch(() => null);
      const me = list?.find(s => s.id === person.id);
      if (me && me.phones > person.phones) { setPaired(true); toast(t('pair.paired', { name: person.name })); void qc.invalidateQueries({ queryKey: ['staff'] }); }
    }, 2500);
    return () => clearInterval(i);
  }, [code, paired, person, qc, t, toast]);

  const host = local ? (ip ?? lan.data?.[0] ?? null) : null;
  const origin = local ? (host ? `${location.protocol}//${host}${location.port ? `:${location.port}` : ''}` : null) : location.origin;
  const left = code ? Math.max(0, Math.ceil((Date.parse(code.expiresAt) - now) / 60_000)) : 0;
  const expired = !!code && Date.parse(code.expiresAt) <= now;

  const signOut = async () => {
    try { const r = await api<{ phones: number }>(`/staff/${person.id}/unpair`, { method: 'POST' }); toast(t('pair.signedOut', { count: r.phones })); onClose(); }
    catch (e) { setErr(errText(e)); }
  };

  return (
    <Modal title={t('pair.title', { name: person.name })} onClose={onClose}
      footer={<>{person.phones > 0 && <Button kind="ghost" className="mr-auto text-red" onClick={() => void signOut()}>{t('pair.signOut', { name: person.name.split(' ')[0] })}</Button>}
        <Button onClick={onClose}>{t('common.close')}</Button></>}>
      <div className="flex flex-col items-center gap-4 text-center">
        {err && <Note tone="danger">{err}</Note>}
        {paired ? <><div className="grid size-16 place-items-center rounded-full bg-vac-soft text-vac"><Icon name="check" size={32} /></div>
          <p className="text-lg font-semibold">{t('pair.paired', { name: person.name })}</p><p className="text-sm text-muted">{t('pair.record')}</p></>
          : <>
            <p className="text-muted">{t('pair.steps', { name: person.name.split(' ')[0] })}</p>
            {code && origin && !expired && <Qr text={`${origin}/pair#${code.token}`} size={220} label={t('pair.title', { name: person.name })} />}
            {code && !expired && <p className="text-sm font-semibold">{t('pair.expires', { mins: left })}</p>}
            {expired && <><p className="font-semibold text-red">{t('pair.expired')}</p><Button kind="primary" onClick={make}>{t('pair.newCode')}</Button></>}
            <p className="flex items-center gap-1.5 text-xs text-muted"><Icon name="lock" size={13} />{t('pair.network')}</p>
            {local && (lan.data?.length ?? 0) > 1 && <label className="flex items-center gap-2 text-sm">{t('pair.address')}
              <select value={host ?? ''} onChange={e => setIp(e.target.value)} className="min-h-9 rounded-lg border border-line bg-surface px-2">{lan.data!.map(a => <option key={a} value={a}>{a}</option>)}</select></label>}
          </>}
      </div>
    </Modal>
  );
}
