"""Writes tax-cases.csv. Expected values come from this independent calculation (not from the TypeScript engine),
so the engine is checked against a second implementation. Re-run after changing a case:  python make-tax-cases.py"""
import csv, pathlib
from decimal import Decimal, ROUND_HALF_UP

REFORM = '2025-09-22'
def room_rate(date, unit):
    if date >= REFORM:
        return 5 if unit <= Decimal('7500') else 18
    return 12 if unit <= Decimal('7500') else 18
def rate(charge, date, unit, specified):
    if charge in ('ROOM', 'ROOM_CP', 'ROOM_MAP', 'EXTRA_BED'): return room_rate(date, abs(unit))
    if charge in ('FNB', 'FNB_ROOMSVC'): return 18 if specified else 5
    if charge == 'LAUNDRY': return 18
    if charge == 'LIQUOR': return None
def r2(x):  # round half away from zero to the paisa
    q = abs(x).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
    return q if x >= 0 else -q

# id, description, date, regime, charge, taxable, unit (blank = same as taxable), specified, recipient_state, sez, lut
C = [
 ('R01', 'Room ₹1,000 a night', '2026-10-30', 'regular', 'ROOM', '1000', '', 0, '', 0, 0),
 ('R02', 'Room ₹3,900 a night', '2026-10-30', 'regular', 'ROOM', '3900', '', 0, '', 0, 0),
 ('R03', 'Room exactly ₹7,500.00: still 5%', '2026-10-30', 'regular', 'ROOM', '7500.00', '', 0, '', 0, 0),
 ('R04', 'Room ₹7,500.01: 18%', '2026-10-30', 'regular', 'ROOM', '7500.01', '', 0, '', 0, 0),
 ('R05', 'Room ₹7,499.99', '2026-10-30', 'regular', 'ROOM', '7499.99', '', 0, '', 0, 0),
 ('R06', 'Room ₹12,000', '2026-10-30', 'regular', 'ROOM', '12000', '', 0, '', 0, 0),
 ('R07', 'Room ₹1.00 (half-paisa rounds up)', '2026-10-30', 'regular', 'ROOM', '1.00', '', 0, '', 0, 0),
 ('R08', 'Room ₹999', '2026-10-30', 'regular', 'ROOM', '999', '', 0, '', 0, 0),
 ('R09', 'Room ₹1,500', '2026-11-15', 'regular', 'ROOM', '1500', '', 0, '', 0, 0),
 ('R10', 'Room ₹2,500', '2026-12-31', 'regular', 'ROOM', '2500', '', 0, '', 0, 0),
 ('R11', 'Room ₹4,999', '2027-01-01', 'regular', 'ROOM', '4999', '', 0, '', 0, 0),
 ('R12', 'Room ₹5,000.50', '2027-03-31', 'regular', 'ROOM', '5000.50', '', 0, '', 0, 0),
 ('R13', 'Room ₹6,000', '2027-04-01', 'regular', 'ROOM', '6000', '', 0, '', 0, 0),
 ('R14', 'Room ₹7,000', '2026-10-30', 'regular', 'ROOM', '7000', '', 0, '', 0, 0),
 ('R15', 'Room ₹7,500.50', '2026-10-30', 'regular', 'ROOM', '7500.50', '', 0, '', 0, 0),
 ('R16', 'Room ₹8,500', '2026-10-30', 'regular', 'ROOM', '8500', '', 0, '', 0, 0),
 ('R17', 'Room ₹9,999.99', '2026-10-30', 'regular', 'ROOM', '9999.99', '', 0, '', 0, 0),
 ('R18', 'Room ₹15,000', '2026-10-30', 'regular', 'ROOM', '15000', '', 0, '', 0, 0),
 ('R19', 'Room ₹25,000 suite', '2026-10-30', 'regular', 'ROOM', '25000', '', 0, '', 0, 0),
 ('R20', 'Room ₹4,321.17 (odd paise)', '2026-10-30', 'regular', 'ROOM', '4321.17', '', 0, '', 0, 0),
 ('R21', 'Room ₹7,777.77 (odd paise, 18%)', '2026-10-30', 'regular', 'ROOM', '7777.77', '', 0, '', 0, 0),
 ('R22', 'Room ₹50,000', '2026-10-30', 'regular', 'ROOM', '50000', '', 0, '', 0, 0),
 ('S01', '2 nights at ₹3,900 on one line: slab is per night', '2026-10-30', 'regular', 'ROOM', '7800', '3900', 0, '', 0, 0),
 ('S02', '3 nights at ₹8,000 on one line', '2026-10-30', 'regular', 'ROOM', '24000', '8000', 0, '', 0, 0),
 ('S03', '₹8,000 room discounted to ₹7,200: slab on value after discount', '2026-10-30', 'regular', 'ROOM', '7200', '7200', 0, '', 0, 0),
 ('S04', 'Room + breakfast package ₹7,400: slab on package', '2026-10-30', 'regular', 'ROOM_CP', '7400', '', 0, '', 0, 0),
 ('S05', 'Room + breakfast package ₹7,800: 18% on whole package', '2026-10-30', 'regular', 'ROOM_CP', '7800', '', 0, '', 0, 0),
 ('S06', 'Room + 2 meals package ₹9,000', '2026-10-30', 'regular', 'ROOM_MAP', '9000', '', 0, '', 0, 0),
 ('S07', 'Room + 2 meals package ₹6,500', '2026-10-30', 'regular', 'ROOM_MAP', '6500', '', 0, '', 0, 0),
 ('S08', 'Extra bed ₹1,000', '2026-10-30', 'regular', 'EXTRA_BED', '1000', '', 0, '', 0, 0),
 ('O01', 'Before 22 Sep 2025: room ₹3,900 at 12%', '2025-09-21', 'regular', 'ROOM', '3900', '', 0, '', 0, 0),
 ('O02', 'Before 22 Sep 2025: room ₹7,500 at 12%', '2025-09-21', 'regular', 'ROOM', '7500', '', 0, '', 0, 0),
 ('O03', 'Before 22 Sep 2025: room ₹7,500.01 at 18%', '2025-09-21', 'regular', 'ROOM', '7500.01', '', 0, '', 0, 0),
 ('O04', 'July 2022: room ₹1,000 at 12% (exemption withdrawn)', '2022-07-18', 'regular', 'ROOM', '1000', '', 0, '', 0, 0),
 ('O05', 'First day of new rates: room ₹7,500 at 5%', '2025-09-22', 'regular', 'ROOM', '7500', '', 0, '', 0, 0),
 ('O06', 'Before 22 Sep 2025: room ₹1,500', '2024-05-10', 'regular', 'ROOM', '1500', '', 0, '', 0, 0),
 ('O07', 'Before 22 Sep 2025: room ₹6,500', '2024-12-25', 'regular', 'ROOM', '6500', '', 0, '', 0, 0),
 ('O08', 'Before 22 Sep 2025: room ₹8,000', '2023-06-01', 'regular', 'ROOM', '8000', '', 0, '', 0, 0),
 ('F01', 'Restaurant bill ₹1,000', '2026-10-30', 'regular', 'FNB', '1000', '', 0, '', 0, 0),
 ('F02', 'Restaurant ₹1,000 in specified premises: 18%', '2026-10-30', 'regular', 'FNB', '1000', '', 1, '', 0, 0),
 ('F03', 'Room service ₹450', '2026-10-30', 'regular', 'FNB_ROOMSVC', '450', '', 0, '', 0, 0),
 ('F04', 'Restaurant ₹333.33 (rounding)', '2026-10-30', 'regular', 'FNB', '333.33', '', 0, '', 0, 0),
 ('F05', 'Restaurant ₹99.99', '2026-10-30', 'regular', 'FNB', '99.99', '', 0, '', 0, 0),
 ('F06', 'Restaurant ₹0.20 (half paisa rounds up)', '2026-10-30', 'regular', 'FNB', '0.20', '', 0, '', 0, 0),
 ('F07', 'Restaurant ₹0.10 (quarter paisa rounds down)', '2026-10-30', 'regular', 'FNB', '0.10', '', 0, '', 0, 0),
 ('F08', 'Restaurant ₹250 specified premises', '2026-10-30', 'regular', 'FNB', '250', '', 1, '', 0, 0),
 ('F09', 'Restaurant ₹1,999 specified premises', '2026-10-30', 'regular', 'FNB', '1999', '', 1, '', 0, 0),
 ('F10', 'Restaurant before 22 Sep 2025 still 5%', '2024-01-15', 'regular', 'FNB', '1200', '', 0, '', 0, 0),
 ('F11', 'Room service in specified premises', '2026-10-30', 'regular', 'FNB_ROOMSVC', '800', '', 1, '', 0, 0),
 ('L01', 'Laundry ₹300', '2026-10-30', 'regular', 'LAUNDRY', '300', '', 0, '', 0, 0),
 ('L02', 'Laundry ₹150.55', '2023-03-03', 'regular', 'LAUNDRY', '150.55', '', 0, '', 0, 0),
 ('Q01', 'Liquor ₹1,200: outside GST', '2026-10-30', 'regular', 'LIQUOR', '1200', '', 0, '', 0, 0),
 ('Q02', 'Liquor in specified premises: still outside GST', '2026-10-30', 'regular', 'LIQUOR', '640', '', 1, '', 0, 0),
 ('P01', 'Delhi company GSTIN, room ₹3,900: still CGST + SGST', '2026-10-30', 'regular', 'ROOM', '3900', '', 0, '07', 0, 0),
 ('P02', 'Maharashtra company, restaurant: CGST + SGST', '2026-10-30', 'regular', 'FNB', '2200', '', 0, '27', 0, 0),
 ('P03', 'Uttarakhand company, room ₹9,000', '2026-10-30', 'regular', 'ROOM', '9000', '', 0, '05', 0, 0),
 ('Z01', 'SEZ unit under LUT, room ₹5,000: zero-rated', '2026-10-30', 'regular', 'ROOM', '5000', '', 0, '29', 1, 1),
 ('Z02', 'SEZ unit without LUT, room ₹5,000: IGST 5%', '2026-10-30', 'regular', 'ROOM', '5000', '', 0, '29', 1, 0),
 ('Z03', 'SEZ unit without LUT, room ₹9,000: IGST 18%', '2026-10-30', 'regular', 'ROOM', '9000', '', 0, '29', 1, 0),
 ('B01', 'Composition dhaba ₹1,000: bill of supply', '2026-10-30', 'composition', 'FNB', '1000', '', 0, '', 0, 0),
 ('B02', 'Unregistered homestay room ₹3,000: bill of supply', '2026-10-30', 'unregistered', 'ROOM', '3000', '', 0, '', 0, 0),
 ('B03', 'Unregistered homestay room ₹9,000: bill of supply', '2026-10-30', 'unregistered', 'ROOM', '9000', '', 0, '', 0, 0),
 ('N01', 'Credit note: room −₹3,900', '2026-10-30', 'regular', 'ROOM', '-3900', '3900', 0, '', 0, 0),
 ('N02', 'Credit note: room −₹1.00 mirrors R07', '2026-10-30', 'regular', 'ROOM', '-1.00', '1.00', 0, '', 0, 0),
 ('N03', 'Credit note: restaurant −₹333.33 mirrors F04', '2026-10-30', 'regular', 'FNB', '-333.33', '', 0, '', 0, 0),
 ('N04', 'Credit note: room −₹8,000 (18% slab by absolute value)', '2026-10-30', 'regular', 'ROOM', '-8000', '', 0, '', 0, 0),
]
assert len({c[0] for c in C}) == len(C)
out = pathlib.Path(__file__).with_name('tax-cases.csv')
with out.open('w', newline='', encoding='utf-8') as f:
    w = csv.writer(f)
    w.writerow(['id', 'description', 'date', 'regime', 'charge', 'taxable_rs', 'unit_rs', 'specified_premises', 'recipient_state', 'sez', 'lut',
                'expect_document', 'expect_rate_pct', 'expect_cgst_rs', 'expect_sgst_rs', 'expect_igst_rs'])
    for (cid, desc, date, regime, charge, taxable, unit, spec, rstate, sez, lut) in C:
        t = Decimal(taxable); u = Decimal(unit) if unit else t
        rt = rate(charge, date, u, bool(spec))
        doc = 'bill_of_supply' if regime != 'regular' else 'tax_invoice'
        cg = sg = ig = Decimal('0')
        if rt is not None and regime == 'regular':
            if sez and lut: pass
            elif sez: ig = r2(t * rt / 100)
            else: cg = sg = r2(t * Decimal(rt) / 200)
        shown_rate = 0 if (rt is None or regime != 'regular') else rt
        w.writerow([cid, desc, date, regime, charge, taxable, unit, spec, rstate, sez, lut, doc, shown_rate, f'{cg:.2f}', f'{sg:.2f}', f'{ig:.2f}'])
print(f'{len(C)} cases written to {out.name}')
