import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req as R } from '@nestjs/common';
import { audit, withTenant, type Db, type Tx } from '@pahuna/db';
import { posDay, RecipeInput, STOCK_EDITORS, StockItemInput, StockMoveInput, zDay } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, fail, parse, RequiresArea, type Req } from '../common.js';
import { pgConstraint } from '../desk/data.js';

/**
 * Stock (Restaurant → Stock): items on the shelf, each dish's recipe, purchases, wastage and counts, and what the
 * kitchen used. The owner and managers set up items and recipes; the kitchen records purchases, wastage and counts.
 * Dishes take their recipe off the shelf by themselves when their KOT is sent (a database trigger, migration 0026).
 */
@Controller('stock') @RequiresArea('stock')
export class StockController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private tx<T>(req: Req, fn: (tx: Tx) => Promise<T>) { return withTenant(this.db, req.tenant!.id, fn); }
  private editor(req: Req) {
    if (!(STOCK_EDITORS as readonly string[]).includes(req.user!.role)) fail(403, 'role_not_allowed', 'Only the owner or a manager changes stock items and recipes.');
  }
  private static async item(tx: Tx, id: string) {
    const r = (await tx.execute(sql`select id, unit, name_en from stock_item where id = ${id} and active`)).rows[0] as { id: string; unit: string; name_en: string } | undefined;
    return r ?? fail(404, 'not_found', 'No such stock item.');
  }

  /** Every item with what is on the shelf, its limit, the last purchase price per unit, and each dish's recipe. */
  @Get()
  all(@R() req: Req) {
    return this.tx(req, async tx => ({
      items: (await tx.execute(sql`select s.id, s.name_en as "nameEn", s.name_hi as "nameHi", s.unit, s.low_at_milli::float8 as "lowAtMilli",
          coalesce((select sum(m.qty_milli) from stock_move m where m.stock_item_id = s.id), 0)::float8 as "onHandMilli",
          (select round(m.cost_paise * 1000.0 / m.qty_milli)::float8 from stock_move m where m.stock_item_id = s.id and m.kind = 'purchase' and m.cost_paise > 0 order by m.created_at desc limit 1) as "unitCostPaise",
          (select count(*)::int from recipe_line r join menu_item mi on mi.id = r.menu_item_id where r.stock_item_id = s.id and r.active and mi.active) as dishes
        from stock_item s where s.active order by lower(s.name_en)`)).rows,
      recipes: (await tx.execute(sql`select r.menu_item_id as "menuItemId", r.stock_item_id as "stockItemId", r.qty_milli::float8 as "qtyMilli"
        from recipe_line r join stock_item s on s.id = r.stock_item_id and s.active where r.active order by r.menu_item_id`)).rows,
    }));
  }

  @Post('items') @HttpCode(200) add(@R() req: Req, @Body() b: unknown) { return this.saveItem(req, undefined, b); }
  @Post('items/:id') @HttpCode(200) update(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() b: unknown) { return this.saveItem(req, id, b); }
  private async saveItem(req: Req, id: string | undefined, body: unknown) {
    this.editor(req);
    const i = parse(StockItemInput, body);
    try {
      return await this.tx(req, async tx => {
        const r = id
          ? (await tx.execute(sql`update stock_item set name_en = ${i.nameEn}, name_hi = ${i.nameHi}, unit = ${i.unit}, low_at_milli = ${i.lowAtMilli} where id = ${id} and active returning id`)).rows[0]
          : (await tx.execute(sql`insert into stock_item (property_id, name_en, name_hi, unit, low_at_milli) values (current_property_id(), ${i.nameEn}, ${i.nameHi}, ${i.unit}, ${i.lowAtMilli}) returning id`)).rows[0];
        if (!r) return fail(404, 'not_found', 'No such stock item.');
        await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: id ? 'stock.item_changed' : 'stock.item_added', entity: 'stock_item', entityId: String(r.id), data: i });
        return { id: String(r.id) };
      });
    } catch (e) {
      if (pgConstraint(e) === 'stock_item_name') return fail(409, 'name_taken', 'There is already a stock item with this name.');
      throw e;
    }
  }

  /** No longer tracked: hidden from lists and recipes; its history stays. */
  @Post('items/:id/remove') @HttpCode(200)
  remove(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    this.editor(req);
    return this.tx(req, async tx => {
      const r = (await tx.execute(sql`update stock_item set active = false where id = ${id} and active returning name_en`)).rows[0];
      if (!r) return fail(404, 'not_found', 'No such stock item.');
      await tx.execute(sql`update recipe_line set active = false, updated_at = now() where stock_item_id = ${id} and active`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'stock.item_removed', entity: 'stock_item', entityId: id, data: { name: r.name_en } });
      return { ok: true };
    });
  }

  /** A dish's whole recipe at once: what one portion uses. */
  @Post('recipes/:menuItemId') @HttpCode(200)
  recipe(@R() req: Req, @Param('menuItemId', new ParseUUIDPipe()) menuItemId: string, @Body() body: unknown) {
    this.editor(req);
    const i = parse(RecipeInput, body);
    return this.tx(req, async tx => {
      const dish = (await tx.execute(sql`select name_en from menu_item where id = ${menuItemId}`)).rows[0];
      if (!dish) return fail(404, 'not_found', 'No such dish.');
      for (const l of i.lines) await StockController.item(tx, l.stockItemId);
      const keep = i.lines.map(l => l.stockItemId);
      await tx.execute(sql`update recipe_line set active = false, updated_at = now() where menu_item_id = ${menuItemId} and active
        and not (stock_item_id = any(${`{${keep.join(',')}}`}::uuid[]))`);
      for (const l of i.lines) await tx.execute(sql`insert into recipe_line (property_id, menu_item_id, stock_item_id, qty_milli) values (current_property_id(), ${menuItemId}, ${l.stockItemId}, ${l.qtyMilli})
        on conflict (menu_item_id, stock_item_id) do update set qty_milli = excluded.qty_milli, active = true, updated_at = now()`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'stock.recipe', entity: 'menu_item', entityId: menuItemId, data: { dish: dish.name_en, lines: i.lines } });
      return { ok: true };
    });
  }

  /** A purchase, wastage, or a count. */
  @Post('moves') @HttpCode(200)
  move(@R() req: Req, @Body() body: unknown) {
    const i = parse(StockMoveInput, body);
    return this.tx(req, async tx => {
      const item = await StockController.item(tx, i.stockItemId);
      let qty: number, cost: number | null = null;
      if (i.kind === 'purchase') { qty = i.qtyMilli; cost = i.costPaise; }
      else if (i.kind === 'waste') qty = -i.qtyMilli;
      else {
        const onHand = Number((await tx.execute(sql`select coalesce(sum(qty_milli), 0)::float8 as n from stock_move where stock_item_id = ${item.id}`)).rows[0]!.n);
        qty = i.countedMilli - onHand;
        if (qty === 0) return { ok: true, differenceMilli: 0 };
      }
      const r = (await tx.execute(sql`insert into stock_move (property_id, stock_item_id, kind, qty_milli, cost_paise, note, business_date, created_by)
        values (current_property_id(), ${item.id}, ${i.kind}, ${qty}, ${cost}, ${i.note}, ${posDay()}, ${req.user!.id}) returning id`)).rows[0] as { id: string };
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: `stock.${i.kind}`, entity: 'stock_item', entityId: item.id,
        data: { item: item.name_en, unit: item.unit, qtyMilli: qty, ...(cost !== null ? { costPaise: cost } : {}), ...(i.note ? { note: i.note } : {}) } });
      return { ok: true, id: r.id, differenceMilli: qty };
    });
  }

  /** Moves between two business dates (default: the last 7 days), newest first, with who and which dish. */
  @Get('moves')
  moves(@R() req: Req, @Query() q: unknown) {
    const today = posDay();
    const i = parse(z.object({ from: zDay.optional(), to: zDay.optional(), item: z.string().uuid().optional() }), q);
    const from = i.from ?? new Date(Date.parse(today) - 6 * 86_400_000).toISOString().slice(0, 10), to = i.to ?? today;
    if (from > to) return fail(422, 'invalid_input', 'The first date is after the last.');
    return this.tx(req, async tx => ({ from, to, moves: (await tx.execute(sql`select m.id, m.created_at as at, m.business_date as day, m.kind, m.qty_milli::float8 as "qtyMilli", m.cost_paise::float8 as "costPaise", m.note,
        s.id as "stockItemId", s.name_en as "nameEn", s.name_hi as "nameHi", s.unit, u.name as by, l.name_en as dish, l.qty as "dishQty"
      from stock_move m join stock_item s on s.id = m.stock_item_id left join app_user u on u.id = m.created_by left join pos_line l on l.id = m.pos_line_id
      where m.business_date between ${from}::date and ${to}::date and (${i.item ?? null}::uuid is null or m.stock_item_id = ${i.item ?? null}::uuid)
      order by m.created_at desc limit 1000`)).rows }));
  }

  /** Per item between two dates: bought (and what it cost), used by dishes, wasted, counted differences. */
  @Get('summary')
  summary(@R() req: Req, @Query() q: unknown) {
    const today = posDay();
    const i = parse(z.object({ from: zDay.optional(), to: zDay.optional() }), q);
    const from = i.from ?? new Date(Date.parse(today) - 6 * 86_400_000).toISOString().slice(0, 10), to = i.to ?? today;
    return this.tx(req, async tx => ({ from, to, rows: (await tx.execute(sql`select s.id, s.name_en as "nameEn", s.name_hi as "nameHi", s.unit,
        coalesce(sum(m.qty_milli) filter (where m.kind = 'purchase'), 0)::float8 as "boughtMilli",
        coalesce(sum(m.cost_paise) filter (where m.kind = 'purchase'), 0)::float8 as "boughtPaise",
        coalesce(-sum(m.qty_milli) filter (where m.kind = 'use'), 0)::float8 as "usedMilli",
        coalesce(-sum(m.qty_milli) filter (where m.kind = 'waste'), 0)::float8 as "wastedMilli",
        coalesce(sum(m.qty_milli) filter (where m.kind = 'count'), 0)::float8 as "countedMilli"
      from stock_item s left join stock_move m on m.stock_item_id = s.id and m.business_date between ${from}::date and ${to}::date
      where s.active group by s.id order by lower(s.name_en)`)).rows }));
  }
}
