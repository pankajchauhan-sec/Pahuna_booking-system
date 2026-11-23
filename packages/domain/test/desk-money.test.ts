import { describe, expect, it } from 'vitest';
import { billFor, categoryOf, GroupInput, moveRule, routeTo, SplitCheckoutInput, splitLines, type FolioLine } from '../src/index.js';

const sup = { stateCode: '05', regime: 'regular' as const, specifiedPremises: false };
let n = 0;
const line = (kind: FolioLine['kind'], code: FolioLine['chargeCode'], amount: number, extra: Partial<FolioLine> = {}): FolioLine => ({
  id: `l${++n}`, kind, chargeCode: code, description: code ?? 'Payment', businessDate: '2026-11-18', quantity: 1, unitPaise: amount, amountPaise: amount,
  payMode: kind === 'payment' || kind === 'refund' ? 'upi' : null, reversesId: null, ...extra,
});

describe('room move rules', () => {
  it('same type: no approval, same price', () => expect(moveRule('dlx', 'dlx', false, 390_000, 390_000)).toEqual({ choice: 'same_type', needsApproval: false, ratePaise: 390_000 }));
  it('another type keeping the old price is an upgrade, approved by a manager', () =>
    expect(moveRule('dlx', 'prm', true, 390_000, 520_000)).toEqual({ choice: 'keep_rate', needsApproval: true, ratePaise: 390_000 }));
  it('another type at its own price, approved by a manager', () =>
    expect(moveRule('dlx', 'prm', false, 390_000, 520_000)).toEqual({ choice: 'new_rate', needsApproval: true, ratePaise: 520_000 }));
  it('refuses the new price when the type has none for the meal plan', () => expect(moveRule('dlx', 'prm', false, 430_000, null)).toEqual({ error: 'plan_not_offered' }));
});

describe('split bill', () => {
  const room1 = line('charge', 'ROOM', 390_000, { businessDate: '2026-11-17' }), room2 = line('charge', 'ROOM', 390_000);
  const food = line('charge', 'FNB_ROOMSVC', 65_000), laundry = line('charge', 'LAUNDRY', 30_000), advance = line('payment', null, 409_500);
  const all = [room1, room2, food, laundry, advance];

  it('sorts charges by category: room to the company (A), extras to the guest (B); unassigned money stays on A', () => {
    const r = splitLines(all, { bills: 2, categories: { food: 1, laundry: 1 }, lines: {} });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.bills.map(b => b.map(l => l.id))).toEqual([[room1.id, room2.id, advance.id], [food.id, laundry.id]]);
  });
  it('a line given to a bill wins over its category; an advance goes where the cashier puts it', () => {
    const r = splitLines(all, { bills: 2, categories: { food: 1, laundry: 1 }, lines: { [laundry.id]: 0, [advance.id]: 1 } });
    expect(r.ok && r.bills.map(b => b.map(l => l.id))).toEqual([[room1.id, room2.id, laundry.id], [food.id, advance.id]]);
  });
  it('each bill keeps its own GST, and together they come to the one-bill total', () => {
    const r = splitLines(all, { bills: 2, categories: { food: 1, laundry: 1 }, lines: {} });
    if (!r.ok) throw new Error(r.message);
    const [a, b] = r.bills.map(x => billFor(x, sup));
    // Room ₹7,800 at 5% = ₹8,190. Food ₹650 at 5% + laundry ₹300 at 18% = ₹682.50 + ₹354 = ₹1,036.50 → ₹1,037 rounded.
    expect(a!.tax.totals).toMatchObject({ taxablePaise: 780_000, cgstPaise: 19_500, sgstPaise: 19_500, grandTotalPaise: 819_000 });
    expect(b!.tax.totals).toMatchObject({ taxablePaise: 95_000, cgstPaise: 4_325, sgstPaise: 4_325 });
    const one = billFor(all, sup).tax.totals;
    expect(a!.tax.totals.cgstPaise + b!.tax.totals.cgstPaise).toBe(one.cgstPaise);
    expect(a!.balancePaise).toBe(819_000 - 409_500);
  });
  it('a correction goes with the line it undoes', () => {
    const undo = line('reversal', 'LAUNDRY', -30_000, { reversesId: laundry.id });
    const r = splitLines([undo, ...all], { bills: 2, categories: { laundry: 1, food: 1 }, lines: {} });
    expect(r.ok && r.bills[1]!.map(l => l.id)).toEqual([food.id, laundry.id, undo.id]);
  });
  it('refuses a bill with nothing to bill, a bill that does not exist, and a discount away from its charges', () => {
    expect(splitLines(all, { bills: 2, categories: {}, lines: {} })).toMatchObject({ ok: false, code: 'empty_bill', bill: 1 });
    expect(splitLines(all, { bills: 2, categories: { food: 3 }, lines: {} })).toMatchObject({ ok: false, code: 'bad_bill' });
    const disc = line('discount', 'ROOM', -40_000, { unitPaise: -40_000 });
    expect(splitLines([...all, disc], { bills: 2, categories: { food: 1 }, lines: { [disc.id]: 1 } })).toMatchObject({ ok: false, code: 'discount_split', bill: 1 });
    expect(splitLines([...all, disc], { bills: 2, categories: { food: 1 }, lines: {} }).ok).toBe(true);
  });
  it('categories: extra bed with the room, liquor is the bar, service charge with food', () => {
    expect([categoryOf('EXTRA_BED'), categoryOf('ROOM_MAP'), categoryOf('LIQUOR'), categoryOf('SERVICE_CHARGE'), categoryOf('LAUNDRY')]).toEqual(['room', 'room', 'bar', 'food', 'laundry']);
  });
  it('the request needs two to four bills', () => {
    expect(SplitCheckoutInput.safeParse({ bills: [{}] }).success).toBe(false);
    expect(SplitCheckoutInput.safeParse({ bills: [{}, { billTo: { name: 'Infosys Ltd', gstin: '07AAACR5055K1Z9' } }], categories: { room: 1 } }).success).toBe(true);
    expect(SplitCheckoutInput.safeParse({ bills: [{}, {}, {}, {}, {}] }).success).toBe(false);
  });
});

describe('group master folio', () => {
  it('routes a room night, or everything, only while the master is open', () => {
    expect(routeTo('room', 'ROOM_CP', true)).toBe('master');
    expect(routeTo('room', 'LAUNDRY', true)).toBe('room');
    expect(routeTo('all', 'LAUNDRY', true)).toBe('master');
    expect(routeTo('none', 'ROOM', true)).toBe('room');
    expect(routeTo('all', 'ROOM', false)).toBe('room');
  });
  it('needs a name and a payer', () => {
    expect(GroupInput.safeParse({ name: 'Sharma wedding', payer: {} }).success).toBe(false);
    expect(GroupInput.safeParse({ name: 'Sharma wedding', payer: { billTo: { name: 'Mr R Sharma' } } }).success).toBe(true);
  });
});
