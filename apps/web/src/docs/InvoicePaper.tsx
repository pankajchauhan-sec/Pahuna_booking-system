/**
 * The printed invoice, drawn only from the frozen snapshot stored at checkout (never from live data), so a reprint
 * years later is identical. Printed in English, as Indian tax invoices usually are. A4 for the desk, 80 mm thermal.
 */
import { brandName } from '../brand';
import { isRoomCharge, type InvoiceSnapshot } from '@pahuna/domain';
import { fmtDoc, inr2, num2 } from '../format';

const MODE: Record<string, string> = { cash: 'Cash', upi: 'UPI', card: 'Card', company: 'On account', due: 'Due' };
const pct = (bp: number) => `${(bp / 100).toFixed(bp % 100 ? 1 : 0)}%`;
const detail = (l: InvoiceSnapshot['lines'][number]) => isRoomCharge(l.chargeCode)
  ? `${l.quantity} night${l.quantity > 1 ? 's' : ''} × ₹${num2(l.unitPaise)} · ${fmtDoc(l.from)} to ${fmtDoc(l.to)}`
  : l.quantity > 1 ? `${l.quantity} × ₹${num2(l.unitPaise)}` : '';
const title = (s: InvoiceSnapshot) => (s.docType === 'credit_note' ? 'Credit note' : s.docType === 'tax_invoice' ? 'Tax invoice' : 'Bill of supply');

export function InvoicePaper({ doc, format }: { doc: InvoiceSnapshot; format: 'a4' | 'r80' }) {
  return format === 'r80' ? <R80 s={doc} /> : <A4 s={doc} />;
}

function A4({ s }: { s: InvoiceSnapshot }) {
  const gst = s.docType === 'tax_invoice' || (s.docType === 'credit_note' && s.totals.cgstPaise + s.totals.igstPaise !== 0), igst = s.totals.igstPaise !== 0, t = s.totals;
  const sup = s.supplier, rec = s.recipient;
  return (
    <div className="paper a4">
      <div className="flex items-start justify-between gap-5">
        <div className="flex items-start gap-3.5">
          {sup.logoUrl && <img src={sup.logoUrl} alt="" className="h-14 max-w-[120px] object-contain" />}
          <div><h2 className="text-xl font-extrabold">{sup.name}</h2>
            <div className="muted">{sup.legalName !== sup.name && <>{sup.legalName}<br /></>}{sup.address}<br />
              {sup.gstin && <>GSTIN {sup.gstin} · </>}{sup.stateName} ({sup.stateCode}){sup.phone && <> · {sup.phone}</>}</div></div>
        </div>
        <div className="text-right"><div className="text-base font-extrabold">{title(s)}</div><div className="font-bold">{s.number}</div><div className="muted">Date {fmtDoc(s.date)}</div></div>
      </div>

      <div className="my-5 grid grid-cols-2 gap-4 border-y border-[#e1e5e2] py-3">
        <div><div className="muted">Billed to</div><b className="text-sm">{rec.name}</b>
          {rec.gstin && <div>GSTIN {rec.gstin}{rec.stateName && <> · {rec.stateName} ({rec.stateCode})</>}</div>}
          {rec.address && <div className="muted">{rec.address}</div>}
          {gst && <div className="muted">Place of supply: {s.placeOfSupply.name} ({s.placeOfSupply.code})</div>}</div>
        {s.against && <div><div className="muted">Against invoice</div><div>{s.against.number} dated {fmtDoc(s.against.date)}</div><div className="muted">Reason: {s.against.reason}</div></div>}
        {s.pos && <div><div className="muted">Order</div><div>{s.pos.outlet} · {s.pos.where}</div>{s.pos.delivery
          ? <div className="muted">Deliver to {s.pos.delivery.name} · {s.pos.delivery.phone} · {s.pos.delivery.pay === 'prepaid' ? 'Prepaid' : `${MODE[s.pos.delivery.pay]} on delivery`}</div>
          : <div className="muted">Order #{s.pos.orderRef} · {s.pos.covers} cover{s.pos.covers === 1 ? '' : 's'}</div>}</div>}
        {s.stay && <div><div className="muted">Stay</div>
          <div>Room {s.stay.room}, {s.stay.roomType}</div>
          <div>{fmtDoc(s.stay.arrival)} to {fmtDoc(s.stay.departure)} · {s.stay.nights} night{s.stay.nights === 1 ? '' : 's'}</div>
          <div className="muted">Guest: {s.stay.guest} · {s.stay.adults} adult{s.stay.adults === 1 ? '' : 's'}{s.stay.children ? `, ${s.stay.children} child${s.stay.children === 1 ? '' : 'ren'}` : ''}</div></div>}
      </div>

      <table>
        <thead><tr><th>Description</th>{gst && <th>SAC</th>}<th className="r">{gst ? 'Taxable' : 'Amount'}</th>
          {gst && (igst ? <th className="r">IGST</th> : <><th className="r">CGST</th><th className="r">SGST</th></>)}{gst && <th className="r">Amount</th>}</tr></thead>
        <tbody>
          {s.lines.map((l, i) => (
            <tr key={i}>
              <td>{l.description}{detail(l) && <div className="muted">{detail(l)}</div>}{l.outsideGst && <div className="muted">Outside GST</div>}</td>
              {gst && <td>{l.sac}</td>}
              <td className="r">{num2(l.taxablePaise)}</td>
              {gst && (igst ? <td className="r">{pct(l.rateBp)}<br />{num2(l.igstPaise)}</td>
                : <><td className="r">{pct(l.rateBp / 2)}<br />{num2(l.cgstPaise)}</td><td className="r">{pct(l.rateBp / 2)}<br />{num2(l.sgstPaise)}</td></>)}
              {gst && <td className="r">{num2(l.taxablePaise + l.cgstPaise + l.sgstPaise + l.igstPaise)}</td>}
            </tr>
          ))}
        </tbody>
      </table>

      <div className="mt-3 flex items-start justify-between gap-6">
        <div className="max-w-[380px]">
          {s.payments.length > 0 && <>
            <div className="muted mb-1">Payments</div>
            <table><tbody>{s.payments.map((p, i) => <tr key={i}><td>{fmtDoc(p.date)} · {p.kind === 'refund' ? 'Refund' : 'Received'} ({MODE[p.mode]})</td><td className="r">{p.kind === 'refund' ? '−' : ''}{num2(p.amountPaise)}</td></tr>)}</tbody></table>
            <div className="mt-1 font-bold">Balance due: nil</div></>}
        </div>
        <table className="!w-[300px]"><tbody>
          <tr><td>{gst ? 'Taxable value' : 'Total of items'}</td><td className="r">{inr2(t.taxablePaise)}</td></tr>
          {gst && (igst ? <tr><td>IGST</td><td className="r">{inr2(t.igstPaise)}</td></tr>
            : <><tr><td>CGST</td><td className="r">{inr2(t.cgstPaise)}</td></tr><tr><td>SGST</td><td className="r">{inr2(t.sgstPaise)}</td></tr></>)}
          {t.nonGstPaise !== 0 && <tr><td>Outside GST</td><td className="r">{inr2(t.nonGstPaise)}</td></tr>}
          {t.roundOffPaise !== 0 && <tr><td>Round off</td><td className="r">{inr2(t.roundOffPaise)}</td></tr>}
          <tr className="tot"><td>Total</td><td className="r">{inr2(t.grandTotalPaise)}</td></tr>
        </tbody></table>
      </div>
      <p className="mt-2.5"><b>{s.amountInWords}</b></p>

      <div className="mt-12 flex items-end justify-between gap-5">
        <div className="muted max-w-[440px] space-y-1">
          {s.notes.map((n, i) => <p key={i}>{n}</p>)}
          <p>This is a computer-generated {gst ? 'invoice' : 'bill'}. Issued by {s.issuedBy}. {s.pos ? 'Thank you for dining with us.' : 'Thank you for staying with us.'}</p>
        </div>
        <div className="text-center"><div className="h-10" /><div className="min-w-[180px] border-t border-[#141A17] pt-1">For {sup.legalName}</div></div>
      </div>
    </div>
  );
}

function R80({ s }: { s: InvoiceSnapshot }) {
  const gst = s.docType === 'tax_invoice', t = s.totals;
  return (
    <div className="paper r80">
      <div className="c"><b className="text-sm">{s.supplier.name}</b><br />{s.supplier.address}<br />{s.supplier.phone}{s.supplier.gstin && <><br />GSTIN {s.supplier.gstin}</>}</div>
      <hr className="hr" /><div className="c"><b>{title(s).toUpperCase()}</b></div>
      <table><tbody>
        <tr><td>No {s.number}</td><td className="r">{fmtDoc(s.date)}</td></tr>
        <tr><td colSpan={2}>{s.recipient.name}{s.recipient.gstin && <><br />GSTIN {s.recipient.gstin}</>}</td></tr>
        {s.stay && <tr><td colSpan={2}>Room {s.stay.room} · {fmtDoc(s.stay.arrival)}–{fmtDoc(s.stay.departure)}</td></tr>}
        {s.pos?.delivery && <tr><td colSpan={2}><b>Deliver to {s.pos.delivery.name}</b> · {s.pos.delivery.phone}<br />{s.pos.delivery.address}{s.pos.delivery.landmark && <><br />Near {s.pos.delivery.landmark}</>}
          <br />{s.pos.delivery.pay === 'prepaid' ? 'PREPAID' : `${MODE[s.pos.delivery.pay]?.toUpperCase()} ON DELIVERY`}</td></tr>}
      </tbody></table>
      <hr className="hr" />
      <table><tbody>{s.lines.map((l, i) => <tr key={i}><td>{l.description}{l.quantity > 1 && <><br />{l.quantity} × {num2(l.unitPaise)}</>}</td><td className="r">{num2(l.taxablePaise)}</td></tr>)}</tbody></table>
      <hr className="hr" />
      <table><tbody>
        {gst && <tr><td>Taxable</td><td className="r">{num2(t.taxablePaise)}</td></tr>}
        {gst && t.igstPaise === 0 && <><tr><td>CGST</td><td className="r">{num2(t.cgstPaise)}</td></tr><tr><td>SGST</td><td className="r">{num2(t.sgstPaise)}</td></tr></>}
        {gst && t.igstPaise !== 0 && <tr><td>IGST</td><td className="r">{num2(t.igstPaise)}</td></tr>}
        {t.roundOffPaise !== 0 && <tr><td>Round off</td><td className="r">{num2(t.roundOffPaise)}</td></tr>}
        <tr><td><b className="text-sm">TOTAL</b></td><td className="r"><b className="text-sm">₹{num2(t.grandTotalPaise)}</b></td></tr>
        {s.payments.map((p, i) => <tr key={i}><td>{p.kind === 'refund' ? 'Refund' : 'Paid'} {MODE[p.mode]}</td><td className="r">{num2(p.amountPaise)}</td></tr>)}
      </tbody></table>
      <hr className="hr" />
      <div className="c">{gst && <>SAC {[...new Set(s.lines.map(l => l.sac).filter(Boolean))].join(', ')}<br /></>}{!gst && <>{s.notes[0]}<br /></>}Thank you! Visit again.{!brandName() && <><br /><span className="text-[10px]">Powered by Pahuna</span></>}</div>
    </div>
  );
}
