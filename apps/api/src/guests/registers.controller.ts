import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req as R, Res } from '@nestjs/common';
import { audit, withTenant, type Db, type Tx } from '@pahuna/db';
import { addDays, countryName, FORM_C_DUE_HOURS, FORM_C_FIELDS, istDate, purposeName, REGISTER_TEMPLATES, registerRow, toCsv, zDay, type FormCKey, type RegisterEntry, type RegisterKind } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { DB, fail, parse, RequiresArea, type Req } from '../common.js';
import { logAccess, type FormCRecord } from './registration.js';
import { Vault } from './vault.js';

const Day = zDay;
const RangeQuery = z.object({ from: Day, to: Day, lang: z.enum(['en', 'hi']).default('en') })
  .refine(r => r.from <= r.to, 'The start date must be before the end date')
  .refine(r => r.to <= addDays(r.from, 366), 'Pick at most a year');

/** The room, with any rooms the guest moved from after check-in (S16): "105 → 205". */
const ROOM_WITH_MOVES = sql`coalesce((select string_agg(fr.number, ' → ' order by m.created_at) || ' → ' from room_move m join room fr on fr.id = m.from_room_id where m.stay_id = s.id), '') || r.number`;

/**
 * Registers & compliance (design D16): the guest register and the police register for any dates, on screen, printed
 * or as CSV; and Form C for every foreign guest (copy each field into the FRRO portal, then mark it submitted).
 * A register shows masked ID numbers only. Exports are logged.
 */

@Controller('registers') @RequiresArea('registers')
export class RegistersController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(Vault) private readonly vault: Vault) {}

  private tx<T>(req: Req, fn: (tx: Tx) => Promise<T>) { return withTenant(this.db, req.tenant!.id, fn); }

  @Get('form-c')
  formCList(@R() req: Req) {
    return this.tx(req, async tx => {
      const rows = (await tx.execute(sql`select f.id, f.status, f.nationality, f.visa_type, f.visa_expires::text as visa_expires, f.frro_ref, f.submitted_at, su.name as submitted_by,
          g.name, s.checked_in_at, s.status as stay_status, s.departure::text as departure, r.number as room, f.details_enc is null as purged
        from form_c f join guest g on g.id = f.guest_id join stay s on s.id = f.stay_id left join room r on r.id = s.room_id left join app_user su on su.id = f.submitted_by
        order by (f.status = 'pending') desc, s.checked_in_at desc limit 200`)).rows as Record<string, unknown>[];
      return {
        dueHours: FORM_C_DUE_HOURS,
        forms: rows.map(r => {
          const arrived = r.checked_in_at ? new Date(r.checked_in_at as string) : null;
          return { id: r.id, status: r.status, name: r.name, nationality: r.nationality, room: r.room, visaType: r.visa_type, visaExpires: r.visa_expires,
            arrivedAt: arrived?.toISOString() ?? null, dueAt: arrived ? new Date(arrived.getTime() + FORM_C_DUE_HOURS * 3_600_000).toISOString() : null,
            stayStatus: r.stay_status, departure: r.departure, frroRef: r.frro_ref, submittedBy: r.submitted_by,
            submittedAt: r.submitted_at ? new Date(r.submitted_at as string).toISOString() : null, purged: r.purged };
        }),
      };
    });
  }

  /** Every Form C field in the FRRO portal's order. Opening it is logged (it shows the passport and visa numbers). */
  @Get('form-c/:id')
  formC(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.tx(req, async tx => {
      const f = (await tx.execute(sql`select f.id, f.status, f.frro_ref, f.details_enc, f.key_id, f.nationality, g.name, s.checked_in_at, s.arrival::text as arrival, s.departure::text as departure,
          s.purpose, r.number as room
        from form_c f join guest g on g.id = f.guest_id join stay s on s.id = f.stay_id left join room r on r.id = s.room_id where f.id = ${id}`)).rows[0] as Record<string, unknown> | undefined;
      if (!f) return fail(404, 'not_found', 'No such Form C.');
      if (!f.details_enc || !f.key_id) return fail(410, 'purged', 'These details were removed under the hotel\'s retention rules.');
      const d = JSON.parse(await this.vault.openText(tx, f.key_id as string, f.details_enc as Buffer)) as FormCRecord;
      await logAccess(tx, req.user!.id, 'form_c', { formCId: id });
      const arrived = new Date(new Date(f.checked_in_at as string).getTime() + 330 * 60_000).toISOString();
      const dmy = (day: string) => (day ? `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}` : '');
      const values: Record<FormCKey, string> = {
        surname: d.surname, givenName: d.givenName, gender: { M: 'Male', F: 'Female', T: 'Transgender' }[d.gender] ?? '', birthDate: dmy(d.birthDate),
        nationality: countryName(f.nationality as string), addressAbroad: d.addressAbroad, passportNumber: d.passportNumber, passportIssuedAt: d.passportIssuedAt,
        passportIssuedOn: dmy(d.passportIssuedOn), passportExpires: dmy(d.passportExpires), visaNumber: d.visaNumber, visaType: d.visaType.replace('_', '-'),
        visaIssuedAt: d.visaIssuedAt, visaIssuedOn: dmy(d.visaIssuedOn), visaExpires: dmy(d.visaExpires), arrivedIndiaOn: dmy(d.arrivedIndiaOn), portOfArrival: d.portOfArrival,
        arrivedFrom: d.arrivedFrom, hotelArrival: `${dmy(arrived.slice(0, 10))} ${arrived.slice(11, 16)}`,
        stayDays: String(Math.max(1, Math.round((Date.parse(f.departure as string) - Date.parse(f.arrival as string)) / 86_400_000))),
        employedInIndia: d.employedInIndia ? 'Yes' : 'No', purpose: f.purpose ? purposeName(f.purpose as string) : '', nextDestination: d.nextDestination,
        contactIndia: d.contactIndia, roomNumber: (f.room as string | null) ?? '',
      };
      return { id: f.id, status: f.status, frroRef: f.frro_ref, name: f.name, fields: FORM_C_FIELDS.map(x => ({ key: x.key, en: x.en, hi: x.hi, value: values[x.key] })) };
    });
  }

  /** A person confirms they filed it on the FRRO portal (the portal's reference number, if shown). */
  @Post('form-c/:id/submitted') @HttpCode(200)
  submitted(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { frroRef } = parse(z.object({ frroRef: z.string().trim().max(40).default('') }), body ?? {});
    return this.tx(req, async tx => {
      const r = (await tx.execute(sql`update form_c set status = 'submitted', frro_ref = ${frroRef || null}, submitted_by = ${req.user!.id}, submitted_at = now()
        where id = ${id} and status = 'pending' returning id`)).rows[0];
      if (!r) return fail(409, 'not_pending', 'This Form C is already marked as submitted.');
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'form_c.submitted', entity: 'form_c', entityId: id, data: { frroRef } });
      return { ok: true };
    });
  }

  /** `kind`: guest or police. Everyone in house on any day of the range. `format=csv` downloads it (logged). */
  @Get(':kind')
  async register(@R() req: Req, @Res({ passthrough: true }) reply: FastifyReply, @Param('kind') kind: string,
    @Query('from') from?: string, @Query('to') to?: string, @Query('lang') lang?: string, @Query('format') format?: string) {
    if (!(kind in REGISTER_TEMPLATES)) return fail(404, 'not_found', 'No such register.');
    const k = kind as RegisterKind, today = istDate();
    const q = parse(RangeQuery, { from: from ?? today, to: to ?? today, lang: lang ?? 'en' });
    const t = REGISTER_TEMPLATES[k];
    const { entries, purged } = await this.tx(req, async tx => {
      // D-60: one line per person. The main guest first, then the others in the room in the order they were added.
      const rows = (await tx.execute(sql`select * from (
          select s.id, s.checked_in_at, s.checked_out_at, s.departure::text as departure, s.adults, s.children, s.coming_from, s.going_to, s.purpose,
            g.name, g.care_of, g.gender, g.birth_year, g.nationality, g.address, g.city, g.phone, g.purged_at, ${ROOM_WITH_MOVES} as room, d.doc_type, d.masked_number,
            0 as part, null::text as relation, null::text as age_group, null::int as age, g.name as main_name, s.checked_in_at as added_at
          from stay s join booking b on b.id = s.booking_id join guest g on g.id = b.guest_id left join room r on r.id = s.room_id
          left join lateral (select doc_type, masked_number from id_document d where d.guest_id = g.id and (d.stay_id = s.id or d.stay_id is null)
            order by (d.stay_id = s.id) desc nulls last, d.created_at desc limit 1) d on true
          where s.checked_in_at is not null and s.status in ('in_house', 'checked_out')
            and (s.checked_in_at at time zone 'Asia/Kolkata')::date <= ${q.to}::date
            and coalesce((s.checked_out_at at time zone 'Asia/Kolkata')::date, greatest(s.departure, ${today}::date)) >= ${q.from}::date
          union all
          select s.id, s.checked_in_at, s.checked_out_at, s.departure::text, s.adults, s.children, s.coming_from, s.going_to, s.purpose,
            g.name, g.care_of, g.gender, g.birth_year, g.nationality,
            -- a companion from the same country lives where the main guest does; a foreigner's address abroad is on their Form C
            case when g.address <> '' then g.address when g.nationality = mg.nationality then mg.address else '' end,
            case when g.city <> '' then g.city when g.nationality = mg.nationality then mg.city else '' end, g.phone, g.purged_at, ${ROOM_WITH_MOVES}, d.doc_type, d.masked_number,
            1, sg.relation, sg.age_group, sg.age, mg.name, sg.created_at
          from stay_guest sg join stay s on s.id = sg.stay_id join guest g on g.id = sg.guest_id join booking b on b.id = s.booking_id join guest mg on mg.id = b.guest_id
          left join room r on r.id = s.room_id left join id_document d on d.id = sg.id_document_id
          where s.checked_in_at is not null and s.status in ('in_house', 'checked_out')
            and (s.checked_in_at at time zone 'Asia/Kolkata')::date <= ${q.to}::date
            and coalesce((s.checked_out_at at time zone 'Asia/Kolkata')::date, greatest(s.departure, ${today}::date)) >= ${q.from}::date
        ) x order by checked_in_at, id, part, added_at`)).rows as Record<string, unknown>[];
      if (format === 'csv') await logAccess(tx, req.user!.id, 'register_export', { detail: `${k} ${q.from}..${q.to}` });
      return {
        purged: rows.filter(r => r.purged_at).length,
        entries: rows.map((r, i): RegisterEntry => ({
          serial: i + 1, name: r.name as string, careOf: r.care_of as string, gender: (r.gender as string | null) ?? '', birthYear: r.birth_year as number | null,
          nationality: r.nationality as string, address: r.address as string, city: r.city as string, phone: (r.phone as string | null) ?? '',
          idType: (r.doc_type as string | null) ?? '', idNumber: (r.masked_number as string | null) ?? '', room: (r.room as string | null) ?? '',
          adults: r.adults as number, children: r.children as number, arrivedAt: new Date(r.checked_in_at as string).toISOString(),
          departedAt: r.checked_out_at ? new Date(r.checked_out_at as string).toISOString() : null, departure: r.departure as string,
          comingFrom: r.coming_from as string, goingTo: r.going_to as string, purpose: (r.purpose as string | null) ?? '',
          party: Number(r.part) === 0 ? { main: true } : { main: false, with: r.main_name as string, relation: r.relation as string, child: r.age_group === 'child' },
          age: r.age as number | null,
        })),
      };
    });
    const header = t.columns.map(c => (q.lang === 'hi' ? c[2] : c[1]));
    const rows = entries.map(e => registerRow(k, e, q.lang, today));
    if (format === 'csv') {
      reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${k}-register-${q.from}-to-${q.to}.csv"`);
      return toCsv(header, rows);
    }
    return { kind: k, title: q.lang === 'hi' ? t.hi : t.en, from: q.from, to: q.to, header, rows, purged };
  }
}
