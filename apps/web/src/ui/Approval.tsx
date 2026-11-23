/**
 * The "manager's PIN" sheet (design: reason + manager PIN). Any request that the server answers with
 * `approval_needed` opens it: a manager picks their name and types their PIN on this screen, and the same request is
 * sent again with the approval. Nobody signs out, nothing is typed twice. A wrong PIN keeps the sheet open.
 */
import { PIN_MAX, PIN_MIN } from '@pahuna/domain';
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api';
import { Button, Chip, Field, Input, Modal, Note } from './kit';

interface Approval { approverId: string; pin: string }
type Ask = (action: string, error?: string) => Promise<Approval | null>;
const Ctx = createContext<Ask>(async () => null);

export function ApprovalProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [ask, setAsk] = useState<{ action: string; error?: string } | null>(null);
  const [people, setPeople] = useState<{ id: string; name: string; role: string }[]>([]);
  const [who, setWho] = useState(''), [pin, setPin] = useState('');
  const resolver = useRef<(a: Approval | null) => void>(() => {});
  const open: Ask = useCallback(async (action, error) => {
    const list = (await api<{ approvers: { id: string; name: string; role: string }[] }>('/approvers').catch(() => ({ approvers: [] }))).approvers;
    setPeople(list); setWho(w => (list.some(p => p.id === w) ? w : list[0]?.id ?? '')); setPin('');
    setAsk({ action, ...(error ? { error } : {}) });
    return new Promise<Approval | null>(ok => { resolver.current = ok; });
  }, []);
  const done = (a: Approval | null) => { setAsk(null); resolver.current(a); };
  return (
    <Ctx.Provider value={open}>
      {children}
      {ask && <Modal title={t('approval.title')} sub={t(`approval.action.${ask.action}`, { defaultValue: ask.action })} onClose={() => done(null)}
        footer={<><Button onClick={() => done(null)}>{t('common.cancel')}</Button><Button kind="primary" icon="key" disabled={!who || pin.length < PIN_MIN} onClick={() => done({ approverId: who, pin })}>{t('approval.approve')}</Button></>}>
        {people.length === 0 ? <Note tone="warn">{t('approval.nobody')}</Note> : <>
          <p className="mb-2 text-sm text-muted">{t('approval.who')}</p>
          <div className="mb-4 flex flex-wrap gap-2">{people.map(p => <Chip key={p.id} on={who === p.id} onClick={() => setWho(p.id)}>{p.name}</Chip>)}</div>
          <div className="max-w-[12rem]"><Field label={t('approval.pin')}>{id => <Input id={id} type="password" inputMode="numeric" autoComplete="off" maxLength={PIN_MAX} autoFocus value={pin}
            onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, PIN_MAX))} onKeyDown={e => { if (e.key === 'Enter' && who && pin.length >= PIN_MIN) done({ approverId: who, pin }); }}
            className="num text-center text-2xl tracking-[0.5em]" />}</Field></div>
          {ask.error && <div className="mt-3"><Note tone="danger">{ask.error}</Note></div>}
        </>}
      </Modal>}
    </Ctx.Provider>
  );
}

/** Like api(), but asks for a manager's PIN when the server wants one, and sends the request again with it. */
export function useApproved() {
  const ask = useContext(Ctx);
  return useCallback(async <T,>(path: string, body: Record<string, unknown>): Promise<T> => {
    try { return await api<T>(path, { method: 'POST', body }); }
    catch (e) {
      if (!(e instanceof ApiError) || e.code !== 'approval_needed') throw e;
      let error: string | undefined;
      for (let i = 0; i < 5; i++) {
        const approval = await ask(String(e.extra.action ?? ''), error);
        if (!approval) throw new ApiError(0, 'cancelled', '');
        try { return await api<T>(path, { method: 'POST', body: { ...body, approval } }); }
        catch (x) { if (x instanceof ApiError && (x.code === 'approval_refused' || x.code === 'approver_locked')) { error = x.message; continue; } throw x; }
      }
      throw new ApiError(0, 'cancelled', '');
    }
  }, [ask]);
}
/** Errors worth showing: a cancelled PIN sheet is not one. */
export const shown = (e: unknown) => !(e instanceof ApiError && e.code === 'cancelled');
