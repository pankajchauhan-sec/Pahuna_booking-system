import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Req as R, UseGuards } from '@nestjs/common';
import { audit, emit, withTenant, type Db } from '@pahuna/db';
import { AddRoomsInput, DeskSettingsInput, RoomTypeInput } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, fail, parse, RequiresArea, type Req } from '../common.js';
import { pgConstraint } from '../desk/data.js';
import { SetupGuard } from '../setup/setup.controller.js';

const RoomEdit = z.object({
  roomTypeId: z.string().uuid().optional(),
  floor: z.string().trim().max(12).optional(),
  active: z.boolean().optional(),
});

/**
 * Admin → Rooms & rates (the setup wizard's rooms and rates steps). Owner; a manager only while the wizard is open (S10). Rooms are never deleted: a room taken
 * out of use keeps its history and frees its number. GST is never chosen here; the slab follows the price.
 */
@Controller('setup') @RequiresArea('setup') @UseGuards(SetupGuard)
export class RoomsSetupController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('rooms')
  list(@R() req: Req) {
    return withTenant(this.db, req.tenant!.id, async tx => {
      const types = (await tx.execute(sql`select t.id, t.name_en, t.name_hi, t.max_guests, t.rate_ep::text as ep, t.rate_cp::text as cp, t.rate_map::text as map, t.sort,
          (select count(*)::int from room r where r.room_type_id = t.id and r.active) as rooms
        from room_type t where t.active order by t.sort, t.name_en`)).rows as Record<string, string | number | null>[];
      const rooms = (await tx.execute(sql`select r.id, r.number, r.floor, r.room_type_id, r.ooo_reason,
          exists (select 1 from stay s where s.room_id = r.id and s.status = 'in_house') as occupied
        from room r where r.active order by r.floor, length(r.number), r.number`)).rows as Record<string, string | boolean | null>[];
      const s = (await tx.execute(sql`select upi_vpa, to_char(checkout_time, 'HH24:MI') as checkout_time, hk_inspect from property_setting`)).rows[0] as { upi_vpa: string | null; checkout_time: string; hk_inspect: boolean } | undefined;
      return {
        types: types.map(t => ({ id: t.id, nameEn: t.name_en, nameHi: t.name_hi, maxGuests: t.max_guests, rooms: t.rooms,
          rates: { EP: Number(t.ep), CP: t.cp == null ? null : Number(t.cp), MAP: t.map == null ? null : Number(t.map) } })),
        rooms: rooms.map(r => ({ id: r.id, number: r.number, floor: r.floor, typeId: r.room_type_id, oooReason: r.ooo_reason, occupied: r.occupied })),
        settings: { upiVpa: s?.upi_vpa ?? null, checkoutTime: s?.checkout_time ?? '11:00', hkInspect: s?.hk_inspect ?? false },
      };
    });
  }

  @Post('room-types') @HttpCode(201)
  async addType(@R() req: Req, @Body() body: unknown) {
    const t = parse(RoomTypeInput, body);
    try {
      return await withTenant(this.db, req.tenant!.id, async tx => {
        const r = (await tx.execute(sql`insert into room_type (property_id, name_en, name_hi, max_guests, rate_ep, rate_cp, rate_map, sort)
          values (current_property_id(), ${t.nameEn}, ${t.nameHi}, ${t.maxGuests}, ${t.rates.EP}, ${t.rates.CP}, ${t.rates.MAP},
            (select coalesce(max(sort), -1) + 1 from room_type)) returning id`)).rows[0] as { id: string };
        await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'setup.room_type_add', entity: 'room_type', entityId: r.id, data: t });
        await emit(tx, 'setup.changed', {});
        return r;
      });
    } catch (e) {
      if (pgConstraint(e) === 'room_type_name_uq') fail(409, 'type_exists', `You already have a room type called ${t.nameEn}.`);
      throw e;
    }
  }

  /** Changing a price affects new check-ins only; guests already in house keep the rate they were given. */
  @Post('room-types/:id') @HttpCode(200)
  async editType(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const t = parse(RoomTypeInput, body);
    try {
      return await withTenant(this.db, req.tenant!.id, async tx => {
        const before = (await tx.execute(sql`select name_en, rate_ep::text as ep, rate_cp::text as cp, rate_map::text as map from room_type where id = ${id} and active for update`)).rows[0];
        if (!before) return fail(404, 'not_found', 'No such room type.');
        await tx.execute(sql`update room_type set name_en = ${t.nameEn}, name_hi = ${t.nameHi}, max_guests = ${t.maxGuests},
          rate_ep = ${t.rates.EP}, rate_cp = ${t.rates.CP}, rate_map = ${t.rates.MAP} where id = ${id}`);
        await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'setup.room_type_edit', entity: 'room_type', entityId: id, data: { before, after: t } });
        await emit(tx, 'setup.changed', {});
        return { id };
      });
    } catch (e) {
      if (pgConstraint(e) === 'room_type_name_uq') fail(409, 'type_exists', `You already have a room type called ${t.nameEn}.`);
      throw e;
    }
  }

  @Post('room-types/:id/remove') @HttpCode(200)
  removeType(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    return withTenant(this.db, req.tenant!.id, async tx => {
      if ((await tx.execute(sql`select 1 from room where room_type_id = ${id} and active limit 1`)).rows.length)
        return fail(409, 'type_in_use', 'Rooms still use this type. Move or remove those rooms first.');
      const r = (await tx.execute(sql`update room_type set active = false where id = ${id} and active returning name_en`)).rows[0] as { name_en: string } | undefined;
      if (!r) return fail(404, 'not_found', 'No such room type.');
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'setup.room_type_remove', entity: 'room_type', entityId: id, data: { name: r.name_en } });
        await emit(tx, 'setup.changed', {});
      return { ok: true };
    });
  }

  /** Many rooms at once: "101-108" on floor 1 as Deluxe. All or nothing: one number already in use stops the batch. */
  @Post('rooms') @HttpCode(201)
  addRooms(@R() req: Req, @Body() body: unknown) {
    const input = parse(AddRoomsInput, body);
    return withTenant(this.db, req.tenant!.id, async tx => {
      if (!(await tx.execute(sql`select 1 from room_type where id = ${input.roomTypeId} and active`)).rows.length) return fail(422, 'invalid_input', 'Pick a room type', { fields: { roomTypeId: 'Pick a room type' } });
      const taken = (await tx.execute(sql`select number from room where active and number in (${sql.join(input.numbers.map(n => sql`${n}`), sql`, `)}) order by number`)).rows as { number: string }[];
      if (taken.length) return fail(409, 'rooms_exist', `Already added: ${taken.map(t => t.number).join(', ')}`, { numbers: taken.map(t => t.number) });
      for (const n of input.numbers)
        await tx.execute(sql`insert into room (property_id, room_type_id, number, floor) values (current_property_id(), ${input.roomTypeId}, ${n}, ${input.floor})`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'setup.rooms_add', entity: 'room_type', entityId: input.roomTypeId, data: { numbers: input.numbers, floor: input.floor } });
        await emit(tx, 'setup.changed', {});
      return { added: input.numbers };
    });
  }

  @Post('rooms/:id') @HttpCode(200)
  editRoom(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const e = parse(RoomEdit, body);
    return withTenant(this.db, req.tenant!.id, async tx => {
      const r = (await tx.execute(sql`select number, room_type_id, floor, exists (select 1 from stay s where s.room_id = room.id and s.status = 'in_house') as occupied
        from room where id = ${id} and active for update`)).rows[0] as { number: string; room_type_id: string; floor: string; occupied: boolean } | undefined;
      if (!r) return fail(404, 'not_found', 'No such room.');
      if (r.occupied && (e.active === false || (e.roomTypeId && e.roomTypeId !== r.room_type_id)))
        return fail(409, 'room_occupied', `A guest is in room ${r.number}. Change it after they check out.`);
      if (e.roomTypeId && !(await tx.execute(sql`select 1 from room_type where id = ${e.roomTypeId} and active`)).rows.length) return fail(422, 'invalid_input', 'Pick a room type');
      await tx.execute(sql`update room set room_type_id = ${e.roomTypeId ?? r.room_type_id}, floor = ${e.floor ?? r.floor}, active = ${e.active ?? true} where id = ${id}`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: e.active === false ? 'setup.room_remove' : 'setup.room_edit', entity: 'room', entityId: id, data: { room: r.number, ...e } });
      return { ok: true };
    });
  }

  /** UPI ID for the checkout QR, and the checkout time printed on the registration card. */
  @Post('desk') @HttpCode(200)
  settings(@R() req: Req, @Body() body: unknown) {
    const s = parse(DeskSettingsInput, body);
    return withTenant(this.db, req.tenant!.id, async tx => {
      await tx.execute(sql`insert into property_setting (property_id, upi_vpa, checkout_time, hk_inspect) values (current_property_id(), ${s.upiVpa}, ${s.checkoutTime}::time, ${s.hkInspect})
        on conflict (property_id) do update set upi_vpa = excluded.upi_vpa, checkout_time = excluded.checkout_time, hk_inspect = excluded.hk_inspect, updated_at = now()`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'setup.desk', data: s });
        await emit(tx, 'setup.changed', {});
      return s;
    });
  }
}
