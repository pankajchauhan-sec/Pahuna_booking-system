/**
 * Loyalty points and offers on WhatsApp at the counter and the desk (D-121): a member's points (what they are worth),
 * and asking them once whether they want offers. Shown wherever a customer's mobile is known.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { inr } from '../format';
import { Icon } from '../ui/Icon';
import { errText, useToast } from '../ui/kit';

export interface Member {
  phone: string; balance: number; valuePaise: number; canRedeem: boolean; offers: boolean; asked: boolean;
  settings: { on: boolean; per100: number; pointPaise: number; minRedeem: number };
  moves: { kind: string; points: number; note: string; at: string; number: string | null }[];
}
export function useMember(phone: string | null | undefined) {
  const ok = !!phone && /^[6-9]\d{9}$/.test(phone);
  return useQuery({ queryKey: ['member', phone], enabled: ok, staleTime: 30_000, queryFn: () => api<Member>(`/loyalty/member?phone=${phone}`) });
}

/** "120 points (₹120)" and the offers question. `source`: where the answer was given. */
export function MemberPoints({ phone, name, source, canAsk }: { phone: string | null | undefined; name?: string; source: 'pos' | 'desk'; canAsk: boolean }) {
  const { t } = useTranslation();
  const m = useMember(phone), qc = useQueryClient(), toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!m.data) return null;
  const d = m.data;
  const answer = async (granted: boolean) => {
    setBusy(true);
    try { await api('/offers/consent', { method: 'POST', body: { phone: d.phone, name: name ?? '', granted, source } }); toast(t(granted ? 'loyalty.offersYesDone' : 'loyalty.offersNoDone'));
      void qc.invalidateQueries({ queryKey: ['member', d.phone] }); }
    catch (e) { toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      {d.settings.on && <span className="inline-flex items-center gap-1 font-semibold text-brand"><Icon name="sparkle" size={14} />
        {t('loyalty.points', { count: d.balance })}{d.balance > 0 && ` (${inr(d.valuePaise)})`}</span>}
      {d.offers ? <span className="text-muted">{t('loyalty.offersYes')}{canAsk && <button type="button" disabled={busy} className="ml-1 font-semibold text-brand hover:underline" onClick={() => void answer(false)}>{t('loyalty.stop')}</button>}</span>
        : canAsk && <span className="inline-flex items-center gap-1.5 text-muted">{t(d.asked ? 'loyalty.offersNo' : 'loyalty.askOffers')}
          <button type="button" disabled={busy} className="rounded-md border border-line px-2 py-0.5 font-semibold text-brand hover:border-brand" onClick={() => void answer(true)}>{t('loyalty.saysYes')}</button>
          {!d.asked && <button type="button" disabled={busy} className="rounded-md border border-line px-2 py-0.5 font-semibold text-muted hover:border-brand" onClick={() => void answer(false)}>{t('loyalty.saysNo')}</button>}</span>}
    </div>
  );
}
