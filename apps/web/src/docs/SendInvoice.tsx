/**
 * Send the invoice (D-48): by email (queued in the outbox, so it also works on an offline PC and goes when the internet
 * is back), or as a WhatsApp message the person sends from their own phone (click-to-chat, like the day summary).
 * The status of every email shows here: waiting, sent or failed.
 */
import { checkEmail, invoiceText, type InvoiceSnapshot } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { fmtTime } from '../format';
import { Icon } from '../ui/Icon';
import { EmailInput, FormField, useForm } from '../ui/form';
import { Button, errText, useToast } from '../ui/kit';

interface Emails { guestEmail: string | null; emails: { id: string; to: string; status: 'queued' | 'sent' | 'failed' | 'not_set_up'; error: string | null; at: string; sentAt: string | null; by: string | null }[] }
const TONE: Record<string, string> = { queued: 'bg-due-soft text-due', sent: 'bg-brand-soft text-brand', failed: 'bg-red-soft text-red', not_set_up: 'bg-red-soft text-red' };

/** `base`: where this screen may send from: /documents/:id (Billing) or /pos/orders/:id (the restaurant). */
export function SendInvoice({ base, doc, phone }: { base: string; doc: InvoiceSnapshot; phone?: string | null }) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'hi' ? 'hi' : 'en';
  const qc = useQueryClient(), toast = useToast();
  const q = useQuery({ queryKey: ['emails', base], queryFn: () => api<Emails>(`${base}/emails`),
    refetchInterval: d => (d.state.data?.emails.some(e => e.status === 'queued') ? 4000 : false) });
  const [to, setTo] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const value = to ?? q.data?.guestEmail ?? '';
  const form = useForm(), emailOk = checkEmail(value);
  const send = async () => {
    setBusy(true);
    try {
      const r = await api<{ to: string }>(`${base}/email`, { method: 'POST', body: { to: emailOk.ok ? emailOk.value : value.trim(), lang } });
      toast(t('send.queued', { to: r.to })); setTo(null); void qc.invalidateQueries({ queryKey: ['emails', base] });
    } catch (e) { if (!form.fromServer(e)) toast(errText(e), 'error'); } finally { setBusy(false); }
  };
  const wa = `https://wa.me/${phone ? `91${phone}` : ''}?text=${encodeURIComponent(invoiceText(doc, lang))}`;
  return (
    <div className="flex flex-col gap-3">
      <form className="flex flex-wrap items-end gap-2" noValidate onSubmit={e => { e.preventDefault(); if (!busy) form.submit(send); }}>
        <div className="min-w-0 flex-1 basis-56"><FormField form={form} name="to" label={t('send.email')} hint={t('send.emailHint')} check={emailOk}>{p =>
          <EmailInput {...p} autoComplete="off" value={value} onValue={setTo} placeholder="guest@example.com" />}</FormField></div>
        <Button type="submit" kind="primary" icon="mail" busy={busy} className="mb-[26px]">{t('send.emailBtn')}</Button>
        <a href={wa} target="_blank" rel="noopener noreferrer" className="mb-[26px] inline-flex min-h-10 items-center gap-2 rounded-[10px] border border-line bg-surface px-4 font-semibold hover:bg-surface-2">
          <Icon name="chat" size={18} />{t('send.whatsapp')}</a>
      </form>
      {!!q.data?.emails.length && <ul className="flex flex-col gap-1.5 text-sm">
        {q.data.emails.map(e => (
          <li key={e.id} className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${TONE[e.status]}`}>{t(`send.status.${e.status}`)}</span>
            <span className="truncate">{e.to}</span><span className="text-muted">· {fmtTime(e.sentAt ?? e.at, i18n.language)}{e.by ? ` · ${e.by}` : ''}</span>
            {e.error && e.status !== 'sent' && <span className="w-full text-xs text-muted">{e.error}</span>}
          </li>))}
      </ul>}
    </div>
  );
}
