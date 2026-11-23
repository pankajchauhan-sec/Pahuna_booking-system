/**
 * GST engine for hotels and restaurants in India. Pure and table-driven: rules are data with effective dates,
 * so a rate change is a new row, and old invoices keep the snapshot they were issued with.
 *
 * Not legal advice: every rule here carries a legal reference and the case table (test/tax-cases.csv) is
 * meant for review by the client's CA (decision D-04).
 */
import { applyRate, assertPaise, roundToRupee, type BasisPoints, type Paise } from './money.js';

export type Regime = 'regular' | 'composition' | 'unregistered';
export type LocalDate = string; // YYYY-MM-DD, in the property's time zone (IST)

/** What a folio line is. Several charge codes share one tax category. */
export const CHARGE_CODES = {
  ROOM: 'accommodation',
  ROOM_CP: 'accommodation', // room + breakfast package: composite supply, principal supply = accommodation
  ROOM_MAP: 'accommodation', // room + 2 meals package
  EXTRA_BED: 'accommodation',
  FNB: 'restaurant',
  FNB_ROOMSVC: 'restaurant',
  /**
   * Optional service charge on a restaurant bill (D-13). It is consideration for the same restaurant service, so it is
   * taxed with the food: same SAC, same rate (5%, or 18% in specified premises). CCPA guidelines (2022): never
   * compulsory, never hidden in prices; the guest can have it removed.
   */
  SERVICE_CHARGE: 'restaurant',
  /** S15: the delivery charge on a delivery order, taxed as the food is (pending the CA's review, D-04). Never on a folio. */
  FNB_DELIVERY: 'restaurant',
  LAUNDRY: 'laundry',
  LIQUOR: 'liquor',
} as const;
export type ChargeCode = keyof typeof CHARGE_CODES;
export type TaxCategory = (typeof CHARGE_CODES)[ChargeCode];

export interface TaxRule {
  category: TaxCategory;
  /** Slab bounds on the value per unit per day (accommodation), inclusive. */
  minUnitPaise?: Paise;
  maxUnitPaise?: Paise;
  /** Only for restaurants: does this row apply to "specified premises"? */
  specifiedPremises?: boolean;
  rateBp: BasisPoints | null; // null = outside GST (e.g. alcohol for human consumption)
  sac: string;
  effectiveFrom: LocalDate;
  effectiveTo?: LocalDate; // inclusive
  legalRef: string;
}

/** Default rule set. Loaded into the tax_rule table by the seed; the engine itself takes rules as input. */
export const DEFAULT_RULES: TaxRule[] = [
  // Hotel accommodation. Before GST rationalisation (w.e.f. 22 Sep 2025): 12% up to ₹7,500, 18% above.
  { category: 'accommodation', minUnitPaise: 0, maxUnitPaise: 750_000, rateBp: 1200, sac: '996311', effectiveFrom: '2022-07-18', effectiveTo: '2025-09-21', legalRef: 'N/N 11/2017-CT(R) as amended by 03/2022-CT(R)' },
  { category: 'accommodation', minUnitPaise: 750_001, rateBp: 1800, sac: '996311', effectiveFrom: '2022-07-18', effectiveTo: '2025-09-21', legalRef: 'N/N 11/2017-CT(R) as amended by 03/2022-CT(R)' },
  { category: 'accommodation', minUnitPaise: 0, maxUnitPaise: 750_000, rateBp: 500, sac: '996311', effectiveFrom: '2025-09-22', legalRef: 'N/N 11/2017-CT(R) as amended w.e.f. 22-09-2025 (5%, no ITC)' },
  { category: 'accommodation', minUnitPaise: 750_001, rateBp: 1800, sac: '996311', effectiveFrom: '2025-09-22', legalRef: 'N/N 11/2017-CT(R) as amended w.e.f. 22-09-2025' },
  // Restaurant service: 5% (no ITC); 18% (with ITC) in "specified premises" (hotel with any unit > ₹7,500/day in the previous FY, or opted in).
  { category: 'restaurant', specifiedPremises: false, rateBp: 500, sac: '996331', effectiveFrom: '2017-07-01', legalRef: 'N/N 11/2017-CT(R) item 7(ii)' },
  { category: 'restaurant', specifiedPremises: true, rateBp: 1800, sac: '996332', effectiveFrom: '2017-07-01', legalRef: 'N/N 11/2017-CT(R) item 7(vi)/(vii), specified premises' },
  { category: 'laundry', rateBp: 1800, sac: '999712', effectiveFrom: '2017-07-01', legalRef: 'N/N 11/2017-CT(R) residual entry' },
  // Alcoholic liquor for human consumption is outside GST; state VAT/excise is handled separately.
  { category: 'liquor', rateBp: null, sac: '', effectiveFrom: '2017-07-01', legalRef: 'Art. 366(12A), outside GST' },
];

export interface TaxLineInput {
  chargeCode: ChargeCode;
  /** Value of this line after discount, in paise. Negative for a credit note. */
  taxableValuePaise: Paise;
  /** Value per room per night (after discount) used to pick the accommodation slab. Defaults to the line value. */
  unitDayValuePaise?: Paise;
  date: LocalDate;
}

export interface TaxInput {
  supplier: { stateCode: string; regime: Regime; hasLut?: boolean };
  recipient?: { gstin?: string; stateCode?: string; isSez?: boolean };
  property: { specifiedPremises: boolean };
  lines: TaxLineInput[];
  rules?: TaxRule[];
}

export interface TaxLineResult {
  chargeCode: ChargeCode;
  category: TaxCategory;
  sac: string;
  taxableValuePaise: Paise;
  rateBp: BasisPoints;
  cgstPaise: Paise;
  sgstPaise: Paise;
  igstPaise: Paise;
  outsideGst: boolean;
  zeroRated: boolean;
  legalRef: string;
}

export interface TaxResult {
  document: 'tax_invoice' | 'bill_of_supply';
  placeOfSupply: string;
  interState: boolean;
  lines: TaxLineResult[];
  totals: { taxablePaise: Paise; cgstPaise: Paise; sgstPaise: Paise; igstPaise: Paise; nonGstPaise: Paise; grossPaise: Paise; roundOffPaise: Paise; grandTotalPaise: Paise };
  notes: string[];
}

export class TaxRuleError extends Error {}

const inRange = (d: LocalDate, r: TaxRule) => d >= r.effectiveFrom && (!r.effectiveTo || d <= r.effectiveTo);

export function findRule(rules: TaxRule[], category: TaxCategory, date: LocalDate, unitValue: Paise, specifiedPremises: boolean): TaxRule {
  const v = Math.abs(unitValue);
  const hits = rules.filter(r => r.category === category && inRange(date, r)
    && (r.minUnitPaise === undefined || v >= r.minUnitPaise) && (r.maxUnitPaise === undefined || v <= r.maxUnitPaise)
    && (r.specifiedPremises === undefined || r.specifiedPremises === specifiedPremises));
  if (hits.length !== 1) throw new TaxRuleError(`${hits.length} tax rules match ${category} on ${date} at ${v} paise; the rule table must have exactly one`);
  return hits[0]!;
}

/**
 * Place of supply: hotel accommodation (immovable property, IGST Act s.12(3)) and restaurant/laundry services
 * performed at the property (s.12(2)/(4)) are supplied where the property is, so they are intra-state
 * (CGST + SGST) even for a company from another state. SEZ units are the exception: zero-rated (s.16).
 */
export function computeTax(input: TaxInput): TaxResult {
  const rules = input.rules ?? DEFAULT_RULES;
  const { supplier, recipient, property } = input;
  const notes: string[] = [];
  const billOfSupply = supplier.regime !== 'regular';
  const sez = !!recipient?.isSez;
  const interState = sez; // see doc comment
  if (recipient?.gstin && recipient.stateCode && recipient.stateCode !== supplier.stateCode && !sez)
    notes.push('Place of supply is the property (Uttarakhand), so CGST + SGST apply even though the guest company is registered in another state.');

  const lines = input.lines.map((l): TaxLineResult => {
    assertPaise(l.taxableValuePaise, 'taxableValuePaise');
    const category = CHARGE_CODES[l.chargeCode];
    if (!category) throw new TaxRuleError(`Unknown charge code ${l.chargeCode}`);
    const unit = l.unitDayValuePaise ?? l.taxableValuePaise;
    const rule = findRule(rules, category, l.date, unit, property.specifiedPremises);
    const base = { chargeCode: l.chargeCode, category, sac: rule.sac, taxableValuePaise: l.taxableValuePaise, legalRef: rule.legalRef };
    if (rule.rateBp === null) return { ...base, rateBp: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, outsideGst: true, zeroRated: false };
    if (billOfSupply) return { ...base, rateBp: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, outsideGst: false, zeroRated: false };
    if (sez && supplier.hasLut) return { ...base, rateBp: rule.rateBp, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, outsideGst: false, zeroRated: true };
    if (interState) return { ...base, rateBp: rule.rateBp, cgstPaise: 0, sgstPaise: 0, igstPaise: applyRate(l.taxableValuePaise, rule.rateBp), outsideGst: false, zeroRated: false };
    // Each half computed on its own, so CGST always equals SGST to the paisa.
    const half = applyRate(l.taxableValuePaise, rule.rateBp / 2);
    return { ...base, rateBp: rule.rateBp, cgstPaise: half, sgstPaise: half, igstPaise: 0, outsideGst: false, zeroRated: false };
  });

  if (billOfSupply) notes.push(supplier.regime === 'composition'
    ? 'Composition taxable person, not eligible to collect tax on supplies.'
    : 'Supplier not registered under GST. No GST charged.');
  if (sez) notes.push(supplier.hasLut ? 'Supply to SEZ unit under LUT, without payment of integrated tax.' : 'Supply to SEZ unit with payment of integrated tax.');
  if (lines.some(l => l.outsideGst)) notes.push('Alcoholic liquor is outside GST; state VAT is shown separately.');

  const sum = (f: (l: TaxLineResult) => number) => lines.reduce((a, l) => a + f(l), 0);
  const gstLines = lines.filter(l => !l.outsideGst);
  const taxable = gstLines.reduce((a, l) => a + l.taxableValuePaise, 0);
  const nonGst = sum(l => (l.outsideGst ? l.taxableValuePaise : 0));
  const cgst = sum(l => l.cgstPaise), sgst = sum(l => l.sgstPaise), igst = sum(l => l.igstPaise);
  const gross = taxable + nonGst + cgst + sgst + igst;
  const [grand, roundOff] = roundToRupee(gross);
  return {
    document: billOfSupply ? 'bill_of_supply' : 'tax_invoice',
    placeOfSupply: sez ? (recipient?.stateCode ?? supplier.stateCode) : supplier.stateCode,
    interState,
    lines,
    totals: { taxablePaise: taxable, cgstPaise: cgst, sgstPaise: sgst, igstPaise: igst, nonGstPaise: nonGst, grossPaise: gross, roundOffPaise: roundOff, grandTotalPaise: grand },
    notes,
  };
}

/**
 * "Specified premises" for the restaurant rate: a hotel where any unit was offered above ₹7,500 a day
 * in the preceding financial year (or that opted in). Decided per FY from the room price history.
 */
export function isSpecifiedPremises(maxUnitPricePrevFyPaise: Paise, optedIn = false): boolean {
  return optedIn || maxUnitPricePrevFyPaise > 750_000;
}
