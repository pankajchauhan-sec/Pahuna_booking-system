/**
 * Demo restaurant (S5): Doon Dhaba (restaurant only) and Pine Ridge's restaurant, with a bilingual menu that has a
 * Garhwali corner, stations, tables, a counter printer (the browser's) and one running table. Run as the owner; skips
 * a property that already has an outlet.
 */
import type pg from 'pg';

type Item = [category: string, station: string, en: string, hi: string, rupees: number, veg: boolean, notes?: [string, string, number][]];
const STATIONS: [string, string][] = [['Kitchen', 'किचन'], ['Tandoor', 'तंदूर'], ['Beverages', 'पेय']];
const CATEGORIES: [string, string][] = [['Starters', 'स्टार्टर'], ['Main course', 'मेन कोर्स'], ['Garhwali specials', 'गढ़वाली व्यंजन'], ['Breads', 'रोटी'], ['Rice', 'चावल'], ['Beverages', 'पेय'], ['Desserts', 'मीठा']];
const SPICE: [string, string, number][] = [['No onion', 'प्याज़ नहीं', 0], ['Less spicy', 'कम मिर्च', 0], ['Jain', 'जैन', 0]];
const MENU: Item[] = [
  ['Starters', 'Tandoor', 'Paneer tikka', 'पनीर टिक्का', 280, true, SPICE],
  ['Starters', 'Tandoor', 'Chicken tikka', 'चिकन टिक्का', 340, false, [['Less spicy', 'कम मिर्च', 0]]],
  ['Starters', 'Kitchen', 'Veg pakora', 'वेज पकोड़ा', 160, true],
  ['Main course', 'Kitchen', 'Dal makhani', 'दाल मखनी', 240, true, [...SPICE, ['Extra butter', 'एक्स्ट्रा मक्खन', 30]]],
  ['Main course', 'Kitchen', 'Kadhai paneer', 'कड़ाही पनीर', 290, true, SPICE],
  ['Main course', 'Kitchen', 'Butter chicken', 'बटर चिकन', 360, false, [['Less spicy', 'कम मिर्च', 0]]],
  ['Main course', 'Kitchen', 'Aloo gobi', 'आलू गोभी', 190, true, SPICE],
  ['Garhwali specials', 'Kitchen', 'Kafuli', 'काफुली', 220, true],
  ['Garhwali specials', 'Kitchen', 'Chainsoo', 'चैंसू', 210, true],
  ['Garhwali specials', 'Tandoor', 'Mandua roti', 'मंडुवा रोटी', 40, true],
  ['Breads', 'Tandoor', 'Tandoori roti', 'तंदूरी रोटी', 25, true, [['Butter', 'मक्खन', 10]]],
  ['Breads', 'Tandoor', 'Butter naan', 'बटर नान', 55, true],
  ['Breads', 'Tandoor', 'Garlic naan', 'गार्लिक नान', 70, true],
  ['Rice', 'Kitchen', 'Jeera rice', 'जीरा राइस', 150, true],
  ['Rice', 'Kitchen', 'Veg biryani', 'वेज बिरयानी', 260, true, SPICE],
  ['Beverages', 'Beverages', 'Masala chai', 'मसाला चाय', 40, true, [['Less sugar', 'कम चीनी', 0]]],
  ['Beverages', 'Beverages', 'Sweet lassi', 'मीठी लस्सी', 80, true],
  ['Beverages', 'Beverages', 'Fresh lime soda', 'फ्रेश लाइम सोडा', 90, true, [['Salted', 'नमकीन', 0]]],
  ['Beverages', 'Beverages', 'Mineral water', 'पानी की बोतल', 30, true],
  ['Desserts', 'Kitchen', 'Gulab jamun', 'गुलाब जामुन', 90, true],
  ['Desserts', 'Kitchen', 'Jhangora kheer', 'झंगोरा खीर', 110, true],
];
const OUTLETS: Record<string, { en: string; hi: string; prefix: string; tables: [string, string][] }> = {
  doondhaba: { en: 'Doon Dhaba', hi: 'दून ढाबा', prefix: 'DDR', tables: [...['1', '2', '3', '4'].map(n => [n, 'Garden'] as [string, string]), ...['5', '6', '7', '8', '9', '10', '11', '12'].map(n => [n, 'Hall'] as [string, string])] },
  pineridge: { en: 'Pine Ridge Restaurant', hi: 'पाइन रिज रेस्टोरेंट', prefix: 'PRR', tables: ['1', '2', '3', '4', '5', '6', '7', '8'].map(n => [n, 'Restaurant'] as [string, string]) },
};

export async function seedRestaurant(c: pg.Client): Promise<void> {
  for (const [slug, o] of Object.entries(OUTLETS)) {
    const p = (await c.query<{ id: string; opener: string }>(`SELECT p.id, (SELECT id FROM app_user u WHERE u.property_id = p.id AND u.status = 'active' AND u.role IN ('captain', 'owner')
        ORDER BY (u.role = 'captain') DESC LIMIT 1) AS opener FROM property p WHERE slug = $1`, [slug])).rows[0];
    if (!p || (await c.query('SELECT 1 FROM outlet WHERE property_id = $1', [p.id])).rowCount) continue;
    await c.query('BEGIN');
    try {
      const printer = (await c.query<{ id: string }>(`INSERT INTO printer (property_id, name, kind, width) VALUES ($1, 'Counter printer', 'browser', 80) RETURNING id`, [p.id])).rows[0]!.id;
      const outlet = (await c.query<{ id: string }>(`INSERT INTO outlet (property_id, name_en, name_hi, prefix, bill_printer_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [p.id, o.en, o.hi, o.prefix, printer])).rows[0]!.id;
      const station: Record<string, string> = {}, category: Record<string, string> = {}, item: Record<string, string> = {};
      for (const [en, hi] of STATIONS) station[en] = (await c.query<{ id: string }>(`INSERT INTO station (property_id, name_en, name_hi) VALUES ($1, $2, $3) RETURNING id`, [p.id, en, hi])).rows[0]!.id;
      for (const [i, [en, hi]] of CATEGORIES.entries()) category[en] = (await c.query<{ id: string }>(`INSERT INTO menu_category (property_id, outlet_id, name_en, name_hi, sort) VALUES ($1, $2, $3, $4, $5) RETURNING id`, [p.id, outlet, en, hi, i])).rows[0]!.id;
      for (const [i, [cat, st, en, hi, rupees, veg, notes]] of MENU.entries())
        item[en] = (await c.query<{ id: string }>(`INSERT INTO menu_item (property_id, category_id, station_id, name_en, name_hi, price_paise, veg, notes, sort) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
          [p.id, category[cat], station[st], en, hi, rupees * 100, veg, JSON.stringify((notes ?? []).map(([nEn, nHi, rs]) => ({ en: nEn, hi: nHi, pricePaise: rs * 100 }))), i])).rows[0]!.id;
      const table: Record<string, string> = {};
      for (const [i, [name, area]] of o.tables.entries()) table[name] = (await c.query<{ id: string }>(`INSERT INTO dining_table (property_id, outlet_id, name, area, seats, sort) VALUES ($1, $2, $3, $4, 4, $5) RETURNING id`, [p.id, outlet, name, area, i])).rows[0]!.id;

      // Table 4 is eating: dal makhani (no onion) and two butter naans went to the kitchen 12 minutes ago.
      const day = new Date(Date.now() + 330 * 60_000 - 4 * 3_600_000).toISOString().slice(0, 10);
      await c.query(`INSERT INTO property_counter (property_id, name, next_value) VALUES ($1, $2, 2), ($1, $3, 3)`, [p.id, `order:${outlet}`, `kot:${outlet}:${day}`]);
      const order = (await c.query<{ id: string }>(`INSERT INTO pos_order (property_id, outlet_id, ref, business_date, kind, table_id, covers, opened_by, opened_at) VALUES ($1, $2, 1, $3, 'dine_in', $4, 3, $5, now() - interval '14 minutes') RETURNING id`,
        [p.id, outlet, day, table['4'], p.opener])).rows[0]!.id;
      const kot = async (n: number, st: string, status: string) => (await c.query<{ id: string }>(`INSERT INTO kot (property_id, order_id, station_id, number, business_date, status, created_by, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, now() - interval '12 minutes') RETURNING id`,
        [p.id, order, station[st], n, day, status, p.opener])).rows[0]!.id;
      const k1 = await kot(1, 'Kitchen', 'preparing'), k2 = await kot(2, 'Tandoor', 'ready');
      const line = (it: string, st: string, qty: number, rupees: number, k: string, notes: unknown[] = []) => c.query(`INSERT INTO pos_line (property_id, order_id, item_id, station_id, name_en, name_hi, qty, unit_paise, notes, kot_id, created_by)
        SELECT $1, $2, id, station_id, name_en, name_hi, $3, $4, $5, $6, $7 FROM menu_item WHERE id = $8`, [p.id, order, qty, rupees * 100, JSON.stringify(notes), k, p.opener, item[it]]);
      await line('Dal makhani', 'Kitchen', 1, 240, k1, [{ en: 'No onion', hi: 'प्याज़ नहीं', pricePaise: 0 }]);
      await line('Butter naan', 'Tandoor', 2, 55, k2);

      // Doon Dhaba keeps stock (point 7): a week of purchases, dishes with recipes, one item running low.
      if (slug === 'doondhaba') {
        const st: Record<string, string> = {};
        for (const [en, hi, unit, low] of STOCK) st[en] = (await c.query<{ id: string }>(`INSERT INTO stock_item (property_id, name_en, name_hi, unit, low_at_milli) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [p.id, en, hi, unit, low])).rows[0]!.id;
        for (const [dish, lines] of Object.entries(RECIPES)) for (const [it, qty] of lines)
          await c.query(`INSERT INTO recipe_line (property_id, menu_item_id, stock_item_id, qty_milli) VALUES ($1, $2, $3, $4)`, [p.id, item[dish], st[it], qty]);
        const ago = (n: number) => new Date(Date.parse(day) - n * 86_400_000).toISOString().slice(0, 10);
        for (const [it, qty, rupees, daysAgo, note] of PURCHASES)
          await c.query(`INSERT INTO stock_move (property_id, stock_item_id, kind, qty_milli, cost_paise, note, business_date, created_by, created_at) VALUES ($1, $2, 'purchase', $3, $4, $5, $6, $7, now() - make_interval(days => $8))`,
            [p.id, st[it], qty, rupees * 100, note, ago(daysAgo), p.opener, daysAgo]);
        for (const [it, qty, daysAgo, note] of USED)
          await c.query(`INSERT INTO stock_move (property_id, stock_item_id, kind, qty_milli, note, business_date, created_by, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, now() - make_interval(days => $8))`,
            [p.id, st[it], note ? 'waste' : 'count', -qty, note || 'Counted at day end', ago(daysAgo), p.opener, daysAgo]);
      }
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK'); throw e; }
  }
}

/** Doon Dhaba's stock: name, Hindi, unit, "running low" at (thousandths of the unit). */
const STOCK: [string, string, string, number][] = [
  ['Paneer', 'पनीर', 'kg', 2000], ['Chicken', 'चिकन', 'kg', 3000], ['Urad dal', 'उड़द दाल', 'kg', 2000], ['Butter', 'मक्खन', 'kg', 1000],
  ['Maida', 'मैदा', 'kg', 5000], ['Milk', 'दूध', 'l', 5000], ['Cooking oil', 'खाने का तेल', 'l', 5000], ['Gas cylinder', 'गैस सिलेंडर', 'pcs', 1000],
];
/** One portion of a dish uses (thousandths of the unit). */
const RECIPES: Record<string, [string, number][]> = {
  'Paneer tikka': [['Paneer', 200], ['Cooking oil', 20]], 'Kadhai paneer': [['Paneer', 200], ['Cooking oil', 30]],
  'Butter chicken': [['Chicken', 250], ['Butter', 30]], 'Chicken tikka': [['Chicken', 250], ['Cooking oil', 20]],
  'Dal makhani': [['Urad dal', 120], ['Butter', 20]], 'Butter naan': [['Maida', 100], ['Butter', 10]], 'Garlic naan': [['Maida', 100], ['Butter', 10]],
  'Masala chai': [['Milk', 100]],
};
/** Purchases: item, quantity, rupees (before GST), days ago, supplier. Butter is bought short, so it shows as running low. */
const PURCHASES: [string, number, number, number, string][] = [
  ['Paneer', 4000, 1280, 5, 'Doon Dairy'], ['Chicken', 5000, 1100, 5, 'Rana Poultry'], ['Urad dal', 5000, 625, 6, 'Paltan Bazaar'],
  ['Butter', 900, 470, 3, 'Doon Dairy'], ['Maida', 15000, 570, 6, 'Paltan Bazaar'], ['Milk', 12000, 660, 2, 'Doon Dairy'],
  ['Cooking oil', 10000, 1400, 6, 'Paltan Bazaar'], ['Gas cylinder', 2000, 1800, 4, 'Indane'], ['Paneer', 2000, 640, 1, 'Doon Dairy'],
];
/** Taken off since: item, quantity, days ago, why ("" = what the day-end count found missing). */
const USED: [string, number, number, string][] = [
  ['Paneer', 200, 1, ''], ['Cooking oil', 300, 2, ''], ['Milk', 1500, 0, 'Turned sour'],
];
