/**
 * An issued invoice, centred on screen (design: documents open centred, never in a side panel). Print (button or
 * Ctrl+P) outputs only the paper, in its own page size; every print is written to the audit log.
 */
import type { InvoiceSnapshot } from '@pahuna/domain';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { fmtDay, inr } from '../format';
import { Icon } from '../ui/Icon';
import { shown, useApproved } from '../ui/Approval';
import { Button, errText, Note, Seg, useToast } from '../ui/kit';
import { InvoicePaper } from './InvoicePaper';
import { SendInvoice } from './SendInvoice';

type Format = 'a4' | 'r80';
const PAGE: Record<Format, string> = { a4: '@page { size: A4; margin: 12mm; }', r80: '@page { size: 80mm auto; margin: 3mm; }' };

/**
 * `orderId`: opened from the restaurant (POS): the bill is read and sent through the POS (captains have no Billing area),
 * and a credit note is made from the order's own screen instead.
 */
export function InvoiceView({ id, onClose, initialFormat = 'a4', orderId }: { id: string; onClose: () => void; initialFormat?: Format; orderId?: string }) {
  const { t, i18n } = useTranslation();
  const approved = useApproved(), toast = useToast(), qc = useQueryClient();
  const [cn, setCn] = useState<string | null>(null), [sending, setSending] = useState(false);
  const src = orderId ? `/pos/documents/${id}` : `/documents/${id}`;
  const doc = useQuery({ queryKey: ['document', id], queryFn: () => api<InvoiceSnapshot & { id: string }>(src), staleTime: Infinity });
  const [format, setFormat] = useState<Format>(initialFormat);
  const box = useRef<HTMLDivElement>(null);
  const formatRef = useRef(format);
  formatRef.current = format;

  // The page size follows the paper; Ctrl+P is logged like the button.
  useEffect(() => {
    const style = document.createElement('style');
    style.textContent = PAGE[format];
    document.head.appendChild(style);
    return () => style.remove();
  }, [format]);
  useEffect(() => {
    const log = () => { void api(`${src}/printed`, { method: 'POST', body: { format: formatRef.current } }).catch(() => {}); };
    window.addEventListener('beforeprint', log);
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', key);
    box.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => { window.removeEventListener('beforeprint', log); document.removeEventListener('keydown', key); };
  }, [id, src, onClose]);

  const d = doc.data;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-3 sm:p-6" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} role="dialog" aria-modal="true" aria-label={d ? d.number : t('invoice.title')} className="flex max-h-full w-full max-w-[900px] flex-col overflow-hidden rounded-2xl bg-surface shadow-card">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-bold">{d ? <>{t(d.docType === 'credit_note' ? 'invoice.cn' : d.docType === 'tax_invoice' ? 'invoice.tax' : 'invoice.bos')} <span className="num">{d.number}</span></> : t('invoice.title')}</h2>
            {d && <p className="truncate text-sm text-muted">{d.recipient.name} · {fmtDay(d.date, i18n.language)} · <b className="text-ink">{inr(d.totals.grandTotalPaise)}</b>{!d.pos && d.docType !== 'credit_note' && <> · <span className="text-vac">{t('invoice.paid')}</span></>}</p>}
          </div>
          <Seg label={t('invoice.paper')} value={format} onChange={setFormat} options={[{ v: 'a4', label: 'A4' }, { v: 'r80', label: '80 mm' }]} />
          <button type="button" onClick={onClose} className="grid size-10 place-items-center rounded-lg hover:bg-surface-2" aria-label={t('common.close')}><Icon name="x" /></button>
        </div>
        <div className="flex flex-1 justify-center overflow-auto bg-surface-3 p-4 sm:p-6">
          {doc.isPending && <p className="text-muted">{t('common.loading')}</p>}
          {doc.isError && <Note tone="danger">{doc.error.message}</Note>}
          {d && <div className="shadow-card"><InvoicePaper doc={d} format={format} /></div>}
        </div>
        {d && sending && d.docType !== 'credit_note' && <div className="border-t border-line px-5 py-3"><SendInvoice base={orderId ? `/pos/orders/${orderId}` : `/documents/${id}`} doc={d} phone={d.stay?.phone} /></div>}
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">
          <p className="flex flex-1 items-center gap-1.5 text-xs text-muted max-sm:basis-full"><Icon name="lock" size={14} />{t('invoice.logged')}</p>
          {d && d.docType !== 'credit_note' && <Button icon="mail" aria-expanded={sending} onClick={() => setSending(v => !v)}>{t('send.title')}</Button>}
          {d && d.docType !== 'credit_note' && !orderId && <Button icon="undo" onClick={async () => {
            const reason = window.prompt(t('invoice.cnWhy'));
            if (!reason || reason.trim().length < 3) return;
            try {
              const r = await approved<{ documentId: string; number: string }>(`/documents/${id}/credit-note`, { reason: reason.trim() });
              toast(t('invoice.cnDone', { number: r.number })); void qc.invalidateQueries(); setCn(r.documentId);
            } catch (e) { if (shown(e)) toast(errText(e), 'error'); }
          }}>{t('invoice.creditNote')}</Button>}
          <Button kind="primary" icon="print" data-autofocus disabled={!d} onClick={() => window.print()}>{t('invoice.print')}</Button>
        </div>
      </div>
      {d && !cn && createPortal(<InvoicePaper doc={d} format={format} />, document.getElementById('print-root')!)}
      {cn && <InvoiceView id={cn} initialFormat={format} onClose={() => { setCn(null); onClose(); }} />}
    </div>
  );
}
