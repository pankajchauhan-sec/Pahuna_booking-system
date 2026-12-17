/**
 * The invoice by email and WhatsApp (S11, D-48). Drawn only from the frozen snapshot, like the printed paper, so the
 * email says exactly what the printed bill says: the property's identity, each line with SAC and its CGST / SGST, the
 * totals and the amount in words. When the screen is in Hindi the labels are in Hindi and English together (the legal
 * text of the invoice stays in English, as the printed one).
 *
 * HTML only, no PDF (D-85): a correct PDF with Hindi needs a font and a Devanagari shaping engine (or a headless
 * browser), too heavy for the offline PC. The HTML prints cleanly from any mail app.
 */
import { isRoomCharge, type InvoiceSnapshot } from './stay.js';

type Lang = 'en' | 'hi';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const num2 = (p: number) => (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rs = (p: number) => `₹${num2(p)}`;
const dmy = (d: string) => d.split('-').reverse().join('/');
const pct = (bp: number) => `${bp / 100}%`;

/** Labels: English, or "हिंदी / English" when the screen is in Hindi. */
const L: Record<string, [string, string]> = {
  tax_invoice: ['Tax invoice', 'कर बीजक'], bill_of_supply: ['Bill of supply', 'आपूर्ति बिल'], credit_note: ['Credit note', 'क्रेडिट नोट'],
  date: ['Date', 'तारीख'], billedTo: ['Billed to', 'प्राप्तकर्ता'], pos: ['Place of supply', 'आपूर्ति का स्थान'], stay: ['Stay', 'ठहराव'], order: ['Order', 'ऑर्डर'],
  against: ['Against invoice', 'मूल बिल'], description: ['Description', 'विवरण'], taxable: ['Taxable', 'कर योग्य'], amount: ['Amount', 'राशि'],
  taxableValue: ['Taxable value', 'कर योग्य मूल्य'], total: ['Total', 'कुल'], roundOff: ['Round off', 'राउंड ऑफ'], payments: ['Payments', 'भुगतान'],
  outsideGst: ['Outside GST', 'GST से बाहर'], room: ['Room', 'कमरा'], guest: ['Guest', 'अतिथि'], nights: ['nights', 'रातें'],
  thanksStay: ['Thank you for staying with us.', 'हमारे साथ ठहरने के लिए धन्यवाद।'], thanksDine: ['Thank you for dining with us.', 'हमारे यहाँ भोजन के लिए धन्यवाद।'],
  computer: ['This is a computer-generated document. Issued by', 'यह कंप्यूटर से बना दस्तावेज़ है। जारी किया'], forSupplier: ['For', 'की ओर से'],
  received: ['Received', 'प्राप्त'], refund: ['Refund', 'वापसी'],
};
const lab = (k: keyof typeof L, lang: Lang) => (lang === 'hi' ? `${L[k]![1]} / ${L[k]![0]}` : L[k]![0]);
const MODE: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', company: 'On account', earlier: 'Paid before Pahuna', points: 'Loyalty points' };

export function invoiceSubject(s: InvoiceSnapshot, lang: Lang = 'en'): string {
  const kind = lang === 'hi' ? `${L[s.docType]![1]} / ${L[s.docType]![0]}` : L[s.docType]![0];
  return `${s.supplier.name}: ${kind} ${s.number} · ${rs(s.totals.grandTotalPaise)}`;
}

/** The email body as HTML (inline styles only: mail apps drop style sheets). */
export function invoiceHtml(s: InvoiceSnapshot, lang: Lang = 'en'): string {
  const t = s.totals, sup = s.supplier, rec = s.recipient;
  const gst = s.docType === 'tax_invoice' || (s.docType === 'credit_note' && t.cgstPaise + t.igstPaise !== 0), igst = t.igstPaise !== 0;
  const td = 'padding:6px 8px;border-bottom:1px solid #e3e5ef;vertical-align:top', r = `${td};text-align:right;white-space:nowrap`;
  const th = 'padding:6px 8px;border-bottom:2px solid #1b1f3b;text-align:left;font-size:12px;color:#555a74', thr = `${th};text-align:right`;
  const detail = (l: InvoiceSnapshot['lines'][number]) => isRoomCharge(l.chargeCode)
    ? `${l.quantity} ${lab('nights', lang)} × ₹${num2(l.unitPaise)} · ${dmy(l.from)} – ${dmy(l.to)}` : l.quantity > 1 ? `${l.quantity} × ₹${num2(l.unitPaise)}` : '';
  const lines = s.lines.map(l => `<tr><td style="${td}">${esc(l.description)}${detail(l) ? `<div style="color:#6b7090;font-size:12px">${esc(detail(l))}</div>` : ''}${l.outsideGst ? `<div style="color:#6b7090;font-size:12px">${lab('outsideGst', lang)}</div>` : ''}</td>`
    + (gst ? `<td style="${td}">${esc(l.sac)}</td>` : '') + `<td style="${r}">${num2(l.taxablePaise)}</td>`
    + (gst ? (igst ? `<td style="${r}">${pct(l.rateBp)}<br>${num2(l.igstPaise)}</td>` : `<td style="${r}">${pct(l.rateBp / 2)}<br>${num2(l.cgstPaise)}</td><td style="${r}">${pct(l.rateBp / 2)}<br>${num2(l.sgstPaise)}</td>`)
      + `<td style="${r}">${num2(l.taxablePaise + l.cgstPaise + l.sgstPaise + l.igstPaise)}</td>` : '') + '</tr>').join('');
  const head = `<tr><th style="${th}">${lab('description', lang)}</th>${gst ? `<th style="${th}">SAC</th>` : ''}<th style="${thr}">${gst ? lab('taxable', lang) : lab('amount', lang)}</th>`
    + (gst ? (igst ? `<th style="${thr}">IGST</th>` : `<th style="${thr}">CGST</th><th style="${thr}">SGST</th>`) + `<th style="${thr}">${lab('amount', lang)}</th>` : '') + '</tr>';
  const sum = (k: string, v: number, bold = false) => `<tr><td style="padding:3px 8px;${bold ? 'font-weight:700;font-size:16px;border-top:2px solid #1b1f3b' : ''}">${k}</td><td style="padding:3px 8px;text-align:right;white-space:nowrap;${bold ? 'font-weight:700;font-size:16px;border-top:2px solid #1b1f3b' : ''}">${rs(v)}</td></tr>`;
  const totals = sum(gst ? lab('taxableValue', lang) : lab('total', lang), t.taxablePaise)
    + (gst ? (igst ? sum('IGST', t.igstPaise) : sum('CGST', t.cgstPaise) + sum('SGST', t.sgstPaise)) : '')
    + (t.nonGstPaise ? sum(lab('outsideGst', lang), t.nonGstPaise) : '') + (t.roundOffPaise ? sum(lab('roundOff', lang), t.roundOffPaise) : '') + sum(lab('total', lang), t.grandTotalPaise, true);
  const side = s.against ? `<div style="color:#6b7090;font-size:12px">${lab('against', lang)}</div><div>${esc(s.against.number)} · ${dmy(s.against.date)}</div><div style="color:#6b7090">${esc(s.against.reason)}</div>`
    : s.pos ? `<div style="color:#6b7090;font-size:12px">${lab('order', lang)}</div><div>${esc(s.pos.outlet)} · ${esc(s.pos.where)}</div><div style="color:#6b7090">#${s.pos.orderRef}</div>`
      : s.stay ? `<div style="color:#6b7090;font-size:12px">${lab('stay', lang)}</div><div>${lab('room', lang)} ${esc(s.stay.room)}, ${esc(s.stay.roomType)}</div><div>${dmy(s.stay.arrival)} – ${dmy(s.stay.departure)} · ${s.stay.nights} ${lab('nights', lang)}</div><div style="color:#6b7090">${lab('guest', lang)}: ${esc(s.stay.guest)}</div>` : '';
  const pays = s.payments.length ? `<p style="margin:14px 0 4px;color:#6b7090;font-size:12px">${lab('payments', lang)}</p>`
    + s.payments.map(p => `<div>${dmy(p.date)} · ${p.kind === 'refund' ? lab('refund', lang) : lab('received', lang)} (${MODE[p.mode] ?? p.mode}) ${p.kind === 'refund' ? '−' : ''}${rs(p.amountPaise)}</div>`).join('') : '';
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(invoiceSubject(s, lang))}</title></head>`
    + `<body style="margin:0;background:#f3f4f9;font-family:'Segoe UI','Noto Sans','Noto Sans Devanagari',Mangal,Arial,sans-serif;color:#141834;font-size:14px;line-height:1.45">`
    + `<div style="max-width:720px;margin:0 auto;padding:16px"><div style="background:#ffffff;border-radius:12px;padding:22px;border:1px solid #e3e5ef">`
    + `<table role="presentation" style="width:100%;border-collapse:collapse"><tr><td style="vertical-align:top">`
    + (sup.logoUrl && /^https:\/\//.test(sup.logoUrl) ? `<img src="${esc(sup.logoUrl)}" alt="" style="max-height:52px;max-width:120px;margin-bottom:6px"><br>` : '')
    + `<div style="font-size:20px;font-weight:800">${esc(sup.name)}</div><div style="color:#555a74;font-size:12px">${sup.legalName !== sup.name ? `${esc(sup.legalName)}<br>` : ''}${esc(sup.address)}<br>`
    + `${sup.gstin ? `GSTIN ${esc(sup.gstin)} · ` : ''}${esc(sup.stateName)} (${esc(sup.stateCode)})${sup.phone ? ` · ${esc(sup.phone)}` : ''}</div></td>`
    + `<td style="vertical-align:top;text-align:right;white-space:nowrap"><div style="font-size:16px;font-weight:800;color:#3b3fb6">${lab(s.docType, lang)}</div><div style="font-weight:700">${esc(s.number)}</div><div style="color:#555a74">${lab('date', lang)} ${dmy(s.date)}</div></td></tr></table>`
    + `<table role="presentation" style="width:100%;border-collapse:collapse;margin:16px 0;border-top:1px solid #e3e5ef;border-bottom:1px solid #e3e5ef"><tr><td style="padding:10px 0;vertical-align:top;width:50%">`
    + `<div style="color:#6b7090;font-size:12px">${lab('billedTo', lang)}</div><b>${esc(rec.name)}</b>${rec.gstin ? `<div>GSTIN ${esc(rec.gstin)}${rec.stateName ? ` · ${esc(rec.stateName)} (${esc(rec.stateCode ?? '')})` : ''}</div>` : ''}`
    + `${rec.address ? `<div style="color:#6b7090">${esc(rec.address)}</div>` : ''}${gst ? `<div style="color:#6b7090">${lab('pos', lang)}: ${esc(s.placeOfSupply.name)} (${esc(s.placeOfSupply.code)})</div>` : ''}</td>`
    + `<td style="padding:10px 0;vertical-align:top">${side}</td></tr></table>`
    + `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:13px"><thead>${head}</thead><tbody>${lines}</tbody></table></div>`
    + `<table role="presentation" style="margin:12px 0 0 auto;border-collapse:collapse;min-width:260px">${totals}</table>`
    + `<p style="margin:10px 0 0;font-weight:700">${esc(s.amountInWords)}</p>${pays}`
    + `<div style="margin-top:18px;color:#6b7090;font-size:12px">${s.notes.map(n => `<p style="margin:2px 0">${esc(n)}</p>`).join('')}`
    + `<p style="margin:6px 0 0">${lab('computer', lang)} ${esc(s.issuedBy)}. ${lab(s.pos ? 'thanksDine' : 'thanksStay', lang)}</p><p style="margin:6px 0 0">${lab('forSupplier', lang)} ${esc(sup.legalName)}</p></div>`
    + `</div>${sup.whiteLabel ? '' : '<p style="text-align:center;color:#8a8fab;font-size:11px">Pahuna · Cynatech</p>'}</div></body></html>`;
}

/** The same invoice as plain text: the email's text part, and the WhatsApp share (click-to-chat). */
export function invoiceText(s: InvoiceSnapshot, lang: Lang = 'en'): string {
  const t = s.totals, hi = lang === 'hi';
  const kind = hi ? `${L[s.docType]![1]} / ${L[s.docType]![0]}` : L[s.docType]![0];
  const tax = t.cgstPaise + t.sgstPaise + t.igstPaise;
  return [
    `*${s.supplier.name}*${s.supplier.gstin ? ` · GSTIN ${s.supplier.gstin}` : ''}`,
    `${kind} ${s.number} · ${dmy(s.date)}`,
    `${hi ? 'प्राप्तकर्ता' : 'To'}: ${s.recipient.name}${s.recipient.gstin ? ` (${s.recipient.gstin})` : ''}`,
    ...s.lines.map(l => `• ${l.description}${l.quantity > 1 && !isRoomCharge(l.chargeCode) ? ` × ${l.quantity}` : ''}: ${rs(l.taxablePaise)}`),
    tax ? `GST: ${rs(tax)}${t.igstPaise ? ' (IGST)' : ` (CGST ${rs(t.cgstPaise)} + SGST ${rs(t.sgstPaise)})`}` : '',
    `*${hi ? 'कुल' : 'Total'}: ${rs(t.grandTotalPaise)}*`,
    s.amountInWords,
    hi ? 'धन्यवाद!' : 'Thank you!',
  ].filter(Boolean).join('\n');
}
