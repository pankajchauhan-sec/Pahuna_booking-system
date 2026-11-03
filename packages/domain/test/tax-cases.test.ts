/** Runs every row of tax-cases.csv (the table for the CA to review) through the engine. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { computeTax, type ChargeCode, type Regime } from '../src/index.js';

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  for (const line of text.trim().split(/\r?\n/)) {
    const cells: string[] = []; let cur = '', q = false;
    for (const ch of line) {
      if (ch === '"') q = !q;
      else if (ch === ',' && !q) { cells.push(cur); cur = ''; }
      else cur += ch;
    }
    cells.push(cur); rows.push(cells);
  }
  const [head, ...body] = rows;
  return body.map(r => Object.fromEntries(head!.map((h, i) => [h, r[i] ?? ''])));
}
/** "−3,900.50" style rupees → paise without floats. */
const paise = (rs: string) => {
  const neg = rs.startsWith('-'), [w, f = ''] = rs.replace('-', '').split('.');
  const v = Number(w) * 100 + Number((f + '00').slice(0, 2));
  return neg ? -v : v;
};

const cases = parseCsv(readFileSync(new URL('./tax-cases.csv', import.meta.url), 'utf8'));

describe('GST case table (test/tax-cases.csv)', () => {
  it('has at least 60 cases', () => expect(cases.length).toBeGreaterThanOrEqual(60));
  it.each(cases.map(c => [`${c.id} ${c.description}`, c] as const))('%s', (_, c) => {
    const r = computeTax({
      supplier: { stateCode: '05', regime: c.regime as Regime, hasLut: c.lut === '1' },
      recipient: c.recipient_state ? { stateCode: c.recipient_state, gstin: 'X', isSez: c.sez === '1' } : undefined,
      property: { specifiedPremises: c.specified_premises === '1' },
      lines: [{ chargeCode: c.charge as ChargeCode, taxableValuePaise: paise(c.taxable_rs!), unitDayValuePaise: c.unit_rs ? paise(c.unit_rs) : undefined, date: c.date! }],
    });
    const l = r.lines[0]!;
    expect(r.document).toBe(c.expect_document);
    expect(l.rateBp / 100).toBe(Number(c.expect_rate_pct));
    expect(l.cgstPaise).toBe(paise(c.expect_cgst_rs!));
    expect(l.sgstPaise).toBe(paise(c.expect_sgst_rs!));
    expect(l.igstPaise).toBe(paise(c.expect_igst_rs!));
  });
});
