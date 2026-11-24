import { describe, expect, it } from 'vitest';
import {
  canResetPin, checkGuestSheet, checkMenuSheet, checkStockSheet, checkRoomSheet, formatResetCode, isResetCodeShape, isTrivialPin, looksReused, networkOf, NewPin, PinInput, resetCodeBody, rupeesToPaise,
} from '../src/index.js';

describe('counter PINs (D-41)', () => {
  it('refuses PINs anyone could guess', () => {
    for (const p of ['1111', '0000', '1234', '4321', '0123', '9876', '123456', '654321', '1212', '121212', '123123', '1221', '2580', '999999'])
      expect(isTrivialPin(p), p).toBe(true);
    for (const p of ['4071', '8352', '29174', '503816', '7391']) expect(isTrivialPin(p), p).toBe(false);
    expect(NewPin.safeParse('1234').success).toBe(false);
    expect(NewPin.safeParse('123').success).toBe(false);
    expect(NewPin.safeParse('1234567').success).toBe(false);
    expect(NewPin.safeParse('4071').success).toBe(true);
    expect(NewPin.safeParse('40719').success).toBe(false); // exactly 4 digits
  });
  it('a switch accepts exactly 4 digits', () => {
    expect(PinInput.safeParse('1234').success).toBe(true);
    expect(PinInput.safeParse('503816').success).toBe(false);
    expect(PinInput.safeParse('12a4').success).toBe(false);
  });
  it('who may reset whose PIN', () => {
    const fd = { id: 'f', role: 'frontdesk' }, mgr = { id: 'm2', role: 'manager' }, own = { id: 'o', role: 'owner' }, cook = { id: 'k', role: 'captain' };
    expect(canResetPin('owner', fd, 'o')).toBe(true);
    expect(canResetPin('owner', mgr, 'o')).toBe(true);
    expect(canResetPin('owner', own, 'o')).toBe(false); // own PIN: in My profile
    expect(canResetPin('manager', fd, 'm')).toBe(true);
    expect(canResetPin('manager', cook, 'm')).toBe(true);
    expect(canResetPin('manager', own, 'm')).toBe(false);
    expect(canResetPin('manager', mgr, 'm')).toBe(false);
    expect(canResetPin('frontdesk', cook, 'f')).toBe(false);
  });
});

describe('reset codes (D-77)', () => {
  it('reads like an activation key: no 0/O/1/I, two groups of five, typos in case and dashes forgiven', () => {
    expect(formatResetCode('KX7Q2M9TRD')).toBe('KX7Q2-M9TRD');
    expect(resetCodeBody(' kx7q2 m9trd ')).toBe('KX7Q2M9TRD');
    expect(isResetCodeShape('KX7Q2-M9TR')).toBe(false);
  });
});

describe('networks (D-36)', () => {
  it('IPv4 /24, IPv6 /48, mapped addresses', () => {
    expect(networkOf('103.21.58.17')).toBe('103.21.58.0/24');
    expect(networkOf('::ffff:103.21.58.200')).toBe('103.21.58.0/24');
    expect(networkOf('2401:4900:1c5a:9f00::12')).toBe('2401:4900:1c5a::/48');
    expect(networkOf('2401:4900:01c5::1')).toBe('2401:4900:1c5::/48');
    expect(networkOf('::1')).toBe('0:0:0::/48');
    expect(networkOf('not an ip')).toBeNull();
    expect(networkOf('300.1.1.1')).toBeNull();
  });
  it('alerts only when two networks are used in turns at least twice each', () => {
    expect(looksReused(['A', 'A', 'A'])).toBe(false);
    expect(looksReused(['A', 'B', 'B'])).toBe(false); // broadband down, hotspot took over
    expect(looksReused(['A', 'B', 'A'])).toBe(false); // and back again
    expect(looksReused(['A', 'B', 'A', 'B'])).toBe(true);
    expect(looksReused(['A', 'A', 'B', 'B', 'A', 'A', 'B'])).toBe(true);
  });
});

describe('import sheets', () => {
  const rooms = (rows: string[][]) => checkRoomSheet([['Room number', 'Floor', 'Room type', 'Room type in Hindi', 'Max guests', 'Room only rate (EP)', 'With breakfast rate (CP)', 'Breakfast and dinner rate (MAP)'], ...rows],
    { types: [{ nameEn: 'Standard' }], rooms: ['101'] });
  it('a good sheet: prices on the first line of each type', () => {
    const r = rooms([['201', '2', 'Deluxe', 'डीलक्स', '2', '₹2,500', '2900', ''], ['202', '2', 'Deluxe', '', '', '', '', ''], ['G1', 'G', 'Standard', '', '', '', '', '']]);
    expect(r.errors).toEqual([]);
    expect(r.rows.map(x => x.number)).toEqual(['201', '202', 'G1']);
    expect(r.rows[0]!.rates).toEqual({ EP: 250_000, CP: 290_000, MAP: null });
  });
  it('every problem by line, in plain words', () => {
    const r = rooms([['101', '1', 'Standard', '', '', '', '', ''], ['203', '', 'Suite', '', '', '', '', ''], ['204', '', 'Deluxe', '', '15', 'abc', '', ''],
      ['205', '', 'Deluxe', '', '', '3000', '', ''], ['205', '', 'Deluxe', '', '', '3000', '', ''], ['1-A', '', 'Deluxe', '', '', '', '', '']]);
    const by = (line: number) => r.errors.filter(e => e.line === line).map(e => e.message).join(' | ');
    expect(by(2)).toMatch(/Room 101 is already set up/);
    expect(by(3)).toMatch(/Suite is a new room type: give its room-only \(EP\) price/);
    expect(by(4)).toMatch(/"15" guests/);
    expect(by(4)).toMatch(/"abc" is not a price/);
    expect(by(6)).toMatch(/Room 205 is also on line 5/);
    expect(by(7)).toMatch(/not a room number/);
  });
  it('a missing column or an empty file says what to do', () => {
    expect(checkRoomSheet([['Something', 'Else']], { types: [], rooms: [] }).errors[0]!.message).toMatch(/column "Room number" is missing/);
    // eZee's own headings (Room, Type) are understood: then it is the missing rows that are reported.
    expect(checkRoomSheet([['Room', 'Type']], { types: [], rooms: [] }).errors[0]!.message).toMatch(/no rows under the headings/);
    expect(checkRoomSheet([], { types: [], rooms: [] }).errors[0]!.message).toMatch(/empty/);
  });
  it('Hindi headings work too', () => {
    const r = checkRoomSheet([['कमरा नंबर', 'कमरे का प्रकार', 'सिर्फ़ कमरा (EP)'], ['301', 'Deluxe', '2500']], { types: [], rooms: [] });
    expect(r.errors).toEqual([]);
  });
  it('menu: veg yes/no, rupees, duplicates', () => {
    const r = checkMenuSheet([['Category', 'Item name', 'Item name in Hindi', 'Price', 'Veg (yes/no)', 'Kitchen station', 'Short code'],
      ['Starters', 'Paneer Tikka', 'पनीर टिक्का', '280', 'yes', 'Tandoor', 'PT'], ['Starters', 'Paneer Tikka', '', '280', 'yes', '', ''],
      ['Mains', 'Dal', '', 'Rs. 240', 'maybe', '', 'TOOLONGCODE'], ['Mains', 'Rajma', '', '', 'हाँ', '', '']], { items: [] });
    expect(r.rows[0]).toMatchObject({ pricePaise: 28_000, veg: true, station: 'Tandoor', shortCode: 'PT' });
    expect(r.errors.map(e => [e.line, e.column])).toEqual([[3, 'Item name'], [4, 'Veg (yes/no)'], [5, 'Price']]);
    expect(r.skipped).toEqual([{ line: 4, column: 'Short code', message: '"TOOLONGCODE" left out: a short code is up to 6 letters or digits.' }]); // left out, not a stop
  });
  it('rupees to paise', () => {
    expect(rupeesToPaise('₹ 1,250.50')).toBe(125_050);
    expect(rupeesToPaise('')).toBeNull();
    expect(rupeesToPaise('12.345')).toBeNaN();
  });
});

describe('files from other software (D-100)', () => {
  it('a Petpooja-style menu export: a title row first, its own headings, Egg counts as non-veg, long item codes left out', () => {
    const r = checkMenuSheet([
      ['Doon Dhaba - Menu export', '', '', '', '', ''],
      ['Category Name', 'Item Name', 'Item Type', 'Price', 'Item Short Code', 'Online Display Name'],
      ['Starters', 'Paneer Tikka', 'Veg', '280.00', 'PT', 'Paneer Tikka'],
      ['Main Course', 'Egg Curry', 'Egg', '₹ 220', 'EGG-CURRY-01', ''],
      ['Main Course', 'Butter Chicken', 'Non Veg', '360', '', ''],
    ], { items: [] });
    expect(r.errors).toEqual([]);
    expect(r.rows.map(x => [x.line, x.category, x.name, x.veg, x.pricePaise, x.shortCode])).toEqual([
      [3, 'Starters', 'Paneer Tikka', true, 28000, 'PT'], [4, 'Main Course', 'Egg Curry', false, 22000, ''], [5, 'Main Course', 'Butter Chicken', false, 36000, '']]);
    expect(r.skipped?.[0]).toMatchObject({ line: 4, column: 'Short code' });
  });
  it('an eZee-style room list: Room No, Room Type, Rack Rate, Max Adult', () => {
    const r = checkRoomSheet([['Room No', 'Room Type', 'Floor', 'Rack Rate', 'Max Adult'], ['101', 'Deluxe', '1', '2500', '2'], ['102', 'Deluxe', '1', '2500', '2']], { types: [], rooms: [] });
    expect(r.errors).toEqual([]);
    expect(r.rows.map(x => [x.number, x.type, x.rates.EP, x.maxGuests])).toEqual([['101', 'Deluxe', 250000, 2], ['102', 'Deluxe', 250000, 2]]);
  });
  it('a missing column names what to rename it to', () => {
    expect(checkMenuSheet([['Dish', 'Cost'], ['Dal', '200']], { items: [] }).errors[0]!.message).toContain('rename that column in your file to "Category"');
  });
  it('opening stock: units in any common spelling, quantities with decimals, names not already in Pahuna', () => {
    const r = checkStockSheet([['Raw Material', 'UOM', 'Closing Stock', 'Reorder Level', 'Unit Price'],
      ['Paneer', 'Kgs', '4.5', '2', '320'], ['Gas cylinder', 'Nos', '2', '1', '₹900'], ['Milk', 'Ltr.', '12', '', ''], ['Butter', 'tub', '1', '', ''], ['Ghee', 'kg', '1', '', '']], { names: ['ghee'] });
    expect(r.rows.slice(0, 3).map(x => [x.name, x.unit, x.qtyMilli, x.lowAtMilli, x.costPaise])).toEqual([
      ['Paneer', 'kg', 4500, 2000, 32000], ['Gas cylinder', 'pcs', 2000, 1000, 90000], ['Milk', 'l', 12000, 0, null]]);
    expect(r.errors.map(e => [e.line, e.column])).toEqual([[5, 'Unit'], [6, 'Item name']]);
  });
  it('a guest list: mobiles cleaned, guests already in Pahuna or twice in the file left out, a bad email dropped', () => {
    const r = checkGuestSheet([['Guest Name', 'Mobile No', 'Email ID', 'City'],
      ['Anil Sharma', '+91 98370 12345', 'anil@example.com', 'Delhi'], ['Priya Negi', '09412098765', 'not an email', 'Dehradun'],
      ['Anil S.', '9837012345', '', ''], ['Old Guest', '9000000001', '', ''], ['Walk-in', '12345', '', '']], { mobiles: ['9000000001'] });
    expect(r.errors).toEqual([]);
    expect(r.rows.map(x => [x.name, x.mobile, x.email, x.city])).toEqual([
      ['Anil Sharma', '9837012345', 'anil@example.com', 'Delhi'], ['Priya Negi', '9412098765', null, 'Dehradun'], ['Walk-in', null, null, '']]);
    expect(r.skipped!.map(s => s.line)).toEqual([3, 4, 5, 6]);
  });
});
