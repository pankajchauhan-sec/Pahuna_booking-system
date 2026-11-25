/**
 * Loyalty & offers (D-121).
 *   /loyalty   the rules (the owner), a member's points and history (the counter and the desk), points paid at the
 *              desk, the owner's adjustments, and the members list.
 *   /offers    yes or no to offers by mobile, and campaigns: a message for everyone who said yes (filtered by where
 *              and when they came, and their points), sent one tap at a time from the hotel's own WhatsApp.
 */
import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req as R } from '@nestjs/common';
import { audit, emit, withTenant, type Db, type Tx } from '@pahuna/db';
import {
  Audience, billFor, CAMPAIGN_MAX, CampaignInput, istDate, LoyaltyAdjustInput, LoyaltySettingsInput, normaliseMobile, OfferConsentInput, renderOffer, RoomRedeemInput, whatsappLink, addDays,
} from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, fail, parse, type Req } from '../common.js';
import { addLine, linesOf, propertyOf, routedNightsOf, stayById, supplierOf } from '../desk/data.js';
import { plannedNights, withNights } from '../desk/desk.controller.js';
import { balanceOf, loyaltySettings, redeemPoints } from './loyalty.js';

const BOSS = ['owner', 'manager'], COUNTER = ['owner', 'manager', 'frontdesk', 'captain'], DESK = ['owner', 'manager', 'frontdesk'];
const allow = (req: Req, roles: string[], what: string) => { if (!roles.includes(req.user!.role)) fail(403, 'role_not_allowed', what); };
const phoneOf = (v: unknown) => { const p = typeof v === 'string' ? normaliseMobile(v) : null; return p ?? fail(422, 'invalid_input', 'Enter a 10-digit mobile number.', { fields: { phone: 'Enter a 10-digit mobile number' } }); };

/** Everyone whose latest answer to offers is yes, with where and when they last came, and their points. */
async function audience(tx: Tx, a: Audience) {
  const rows = (await tx.execute(sql`with ev as (
      select g.phone, c.granted, c.at from consent c join guest g on g.id = c.guest_id where c.purpose = 'marketing' and g.phone is not null
      union all select phone, granted, created_at from offer_consent),
    yes as (select phone from (select distinct on (phone) phone, granted from ev order by phone, at desc) x where granted),
    visits as (
      select g.phone, max(s.departure) as last, 'rooms' as area from stay s join booking b on b.id = s.booking_id join guest g on g.id = b.guest_id
        where g.phone is not null and s.status in ('in_house', 'checked_out') group by g.phone
      union all select o.phone, max(o.business_date), 'restaurant' from pos_order o where o.phone is not null and o.status in ('settled', 'posted_to_room') group by o.phone)
    select y.phone,
      coalesce((select name from guest where phone = y.phone order by created_at desc limit 1),
        (select guest_name from pos_order where phone = y.phone and guest_name <> '' order by opened_at desc limit 1),
        (select name from offer_consent where phone = y.phone and name <> '' order by created_at desc limit 1), '') as name,
      (select coalesce(sum(points), 0)::int from loyalty_move m where m.phone = y.phone) as points,
      max(v.last)::text as last, coalesce(bool_or(v.area = 'rooms'), false) as rooms, coalesce(bool_or(v.area = 'restaurant'), false) as rest
    from yes y left join visits v on v.phone = y.phone group by y.phone order by 4 desc nulls last`)).rows as { phone: string; name: string; points: number; last: string | null; rooms: boolean; rest: boolean }[];
  const today = istDate();
  return rows.filter(r => (a.who === 'all' || (a.who === 'rooms' ? r.rooms : r.rest)) && r.points >= a.minPoints
    && (!a.visited || (a.visited.kind === 'within' ? !!r.last && r.last >= addDays(today, -a.visited.days) : !r.last || r.last < addDays(today, -a.visited.days))));
}
const stillYes = async (tx: Tx, phones: string[]) => {
  if (!phones.length) return new Set<string>();
  const r = (await tx.execute(sql`select phone from (select distinct on (phone) phone, granted from (
      select g.phone, c.granted, c.at from consent c join guest g on g.id = c.guest_id where c.purpose = 'marketing' and g.phone in (${sql.join(phones.map(p => sql`${p}`), sql`, `)})
      union all select phone, granted, created_at from offer_consent where phone in (${sql.join(phones.map(p => sql`${p}`), sql`, `)})) ev order by phone, at desc) x where granted`)).rows as { phone: string }[];
  return new Set(r.map(x => x.phone));
};

@Controller()
export class LoyaltyController {
  constructor(@Inject(DB) private readonly db: Db) {}
  private tx<T>(req: Req, fn: (tx: Tx) => Promise<T>) { return withTenant(this.db, req.tenant!.id, fn); }
  private who(req: Req) { return { actorId: req.user!.id, actorLabel: req.user!.name }; }

  @Get('loyalty/settings')
  settings(@R() req: Req) { return this.tx(req, loyaltySettings); }

  @Post('loyalty/settings') @HttpCode(200)
  save(@R() req: Req, @Body() body: unknown) {
    allow(req, ['owner'], 'Only the owner sets the loyalty points.');
    const s = parse(LoyaltySettingsInput, body);
    return this.tx(req, async tx => {
      await tx.execute(sql`insert into property_setting (property_id, loyalty_on, loyalty_per_100, loyalty_point_paise, loyalty_min_redeem)
        values (current_property_id(), ${s.on}, ${s.per100}, ${s.pointPaise}, ${s.minRedeem})
        on conflict (property_id) do update set loyalty_on = excluded.loyalty_on, loyalty_per_100 = excluded.loyalty_per_100,
          loyalty_point_paise = excluded.loyalty_point_paise, loyalty_min_redeem = excluded.loyalty_min_redeem, updated_at = now()`);
      await audit(tx, { ...this.who(req), action: 'loyalty.settings', data: s });
      return s;
    });
  }

  /** One member: points, what they are worth, the last moves, and whether they said yes to offers. */
  @Get('loyalty/member')
  member(@R() req: Req, @Query('phone') q: string) {
    allow(req, COUNTER, 'Points are seen at the counter and the desk.');
    const phone = phoneOf(q);
    return this.tx(req, async tx => {
      const s = await loyaltySettings(tx), balance = await balanceOf(tx, phone);
      const moves = (await tx.execute(sql`select m.kind, m.points, m.note, m.created_at as at, d.number from loyalty_move m left join document d on d.id = m.document_id
        where m.phone = ${phone} order by m.created_at desc limit 20`)).rows;
      const offers = (await stillYes(tx, [phone])).has(phone);
      const asked = ((await tx.execute(sql`select (exists (select 1 from offer_consent where phone = ${phone}) or exists (select 1 from consent c join guest g on g.id = c.guest_id
        where c.purpose = 'marketing' and g.phone = ${phone})) as a`)).rows[0] as { a: boolean }).a;
      return { phone, settings: s, balance, valuePaise: balance * s.pointPaise, canRedeem: s.on && balance >= Math.max(1, s.minRedeem), moves, offers, asked };
    });
  }

  /** Points paid at the desk, on an in-house guest's bill: a payment line that is not money. */
  @Post('loyalty/stays/:id/redeem') @HttpCode(201)
  redeemRoom(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    allow(req, DESK, 'Points are taken at the desk.');
    const { points } = parse(RoomRedeemInput, body);
    return this.tx(req, async tx => {
      const st = await stayById(tx, id, true);
      if (!st) return fail(404, 'not_found', 'No such stay.');
      if (st.status !== 'in_house') return fail(409, 'not_in_house', 'This guest has already checked out.');
      const s = await loyaltySettings(tx), amount = points * s.pointPaise, today = istDate();
      // Never more than is still to pay for the whole stay: points are never given back as money.
      const posted = (await linesOf(tx, [st.folioId])).get(st.folioId)!, routed = (await routedNightsOf(tx, [st])).get(st.id)!;
      const due = billFor([...posted, ...withNights(st, posted, routed, plannedNights(st, today)).pending], supplierOf(await propertyOf(tx))).balancePaise;
      await redeemPoints(tx, { phone: st.phone, amountPaise: amount, billPaise: Math.max(0, due), userId: req.user!.id, note: `Room ${st.roomNumber} · ${st.guestName}` });
      const lineId = await addLine(tx, { folioId: st.folioId, stayId: st.id, kind: 'payment', chargeCode: null, description: `${points} loyalty points`, businessDate: istDate(),
        quantity: 1, unitPaise: amount, amountPaise: amount, payMode: 'points', reversesId: null, source: 'desk', userId: req.user!.id });
      await audit(tx, { ...this.who(req), action: 'loyalty.redeem', entity: 'folio_line', entityId: lineId!, data: { room: st.roomNumber, points, amountPaise: amount } });
      await emit(tx, 'folio.changed', { stayId: st.id });
      return { lineId, points, amountPaise: amount };
    });
  }

  @Post('loyalty/adjust') @HttpCode(201)
  adjust(@R() req: Req, @Body() body: unknown) {
    allow(req, ['owner'], 'Only the owner adds or takes off points by hand.');
    const a = parse(LoyaltyAdjustInput, body);
    return this.tx(req, async tx => {
      const balance = await balanceOf(tx, a.phone);
      if (balance + a.points < 0) return fail(422, 'points_refused', `Only ${balance} points are there to take off.`);
      await tx.execute(sql`insert into loyalty_move (property_id, phone, kind, points, note, created_by) values (current_property_id(), ${a.phone}, 'adjust', ${a.points}, ${a.note}, ${req.user!.id})`);
      await audit(tx, { ...this.who(req), action: 'loyalty.adjust', data: { phone: `XXXXXX${a.phone.slice(-4)}`, points: a.points, note: a.note } });
      return { balance: balance + a.points };
    });
  }

  /** Members with the most points (or one, by mobile or name), for the owner. */
  @Get('loyalty/members')
  members(@R() req: Req, @Query('q') q = '') {
    allow(req, BOSS, 'The members list is for the owner or a manager.');
    const like = `%${q.trim().slice(0, 40).replace(/[\\%_]/g, m => `\\${m}`)}%`;
    return this.tx(req, async tx => {
      const rows = (await tx.execute(sql`select * from (select m.phone, sum(m.points)::int as points, max(m.created_at) as last,
          coalesce((select name from guest where phone = m.phone order by created_at desc limit 1),
            (select guest_name from pos_order where phone = m.phone and guest_name <> '' order by opened_at desc limit 1), '') as name
        from loyalty_move m group by m.phone) x where x.phone like ${like} or x.name ilike ${like} order by points desc, last desc limit 100`)).rows;
      const t = (await tx.execute(sql`select count(distinct phone)::int as members, coalesce(sum(points), 0)::int as points from loyalty_move`)).rows[0];
      return { rows, totals: t, settings: await loyaltySettings(tx) };
    });
  }

  // ---- offers ----------------------------------------------------------------------------------------------
  @Post('offers/consent') @HttpCode(201)
  consent(@R() req: Req, @Body() body: unknown) {
    allow(req, COUNTER, 'Offers are asked at the counter and the desk.');
    const c = parse(OfferConsentInput, body);
    return this.tx(req, async tx => {
      await tx.execute(sql`insert into offer_consent (property_id, phone, name, granted, source, created_by) values (current_property_id(), ${c.phone}, ${c.name}, ${c.granted}, ${c.source}, ${req.user!.id})`);
      await audit(tx, { ...this.who(req), action: c.granted ? 'offers.yes' : 'offers.no', data: { phone: `XXXXXX${c.phone.slice(-4)}`, source: c.source } });
      return { offers: c.granted };
    });
  }

  @Get('offers/audience')
  count(@R() req: Req, @Query('who') who?: string, @Query('kind') kind?: string, @Query('days') days?: string, @Query('minPoints') minPoints?: string) {
    allow(req, BOSS, 'Offers are sent by the owner or a manager.');
    const a = parse(Audience, { who: who || 'all', visited: kind && days ? { kind, days: Number(days) } : null, minPoints: Number(minPoints || 0) });
    return this.tx(req, async tx => {
      const r = await audience(tx, a), all = (await audience(tx, { who: 'all', visited: null, minPoints: 0 })).length;
      return { count: r.length, everyone: all, max: CAMPAIGN_MAX };
    });
  }

  @Get('offers/campaigns')
  campaigns(@R() req: Req) {
    allow(req, BOSS, 'Offers are sent by the owner or a manager.');
    return this.tx(req, async tx => (await tx.execute(sql`select c.id, c.title, c.created_at as at, c.recipients, u.name as by,
        (select count(*)::int from campaign_send s where s.campaign_id = c.id and s.sent_at is not null) as sent
      from campaign c join app_user u on u.id = c.created_by order by c.created_at desc limit 50`)).rows);
  }

  @Post('offers/campaigns') @HttpCode(201)
  create(@R() req: Req, @Body() body: unknown) {
    allow(req, BOSS, 'Offers are sent by the owner or a manager.');
    const c = parse(CampaignInput, body);
    return this.tx(req, async tx => {
      const people = await audience(tx, c.audience);
      if (!people.length) return fail(422, 'nobody', 'Nobody who said yes to offers matches. Ask guests and customers at the desk and the counter first.');
      if (people.length > CAMPAIGN_MAX) return fail(422, 'too_many', `${people.length} people match: send to at most ${CAMPAIGN_MAX} at a time. Narrow it down by where or when they came.`);
      const id = ((await tx.execute(sql`insert into campaign (property_id, title, message, audience, recipients, created_by)
        values (current_property_id(), ${c.title}, ${c.message}, ${JSON.stringify(c.audience)}::jsonb, ${people.length}, ${req.user!.id}) returning id`)).rows[0] as { id: string }).id;
      for (let i = 0; i < people.length; i += 400)
        await tx.execute(sql`insert into campaign_send (property_id, campaign_id, phone, name, points) values ${sql.join(people.slice(i, i + 400)
          .map(p => sql`(current_property_id(), ${id}, ${p.phone}, ${p.name.slice(0, 80)}, ${p.points})`), sql`, `)}`);
      await audit(tx, { ...this.who(req), action: 'offers.campaign', entity: 'campaign', entityId: id, data: { title: c.title, recipients: people.length, audience: c.audience } });
      return { id, recipients: people.length };
    });
  }

  /** The send list: each person's own message and WhatsApp link; anyone who said stop since is held back. */
  @Get('offers/campaigns/:id')
  one(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    allow(req, BOSS, 'Offers are sent by the owner or a manager.');
    return this.tx(req, async tx => {
      const c = (await tx.execute(sql`select id, title, message, audience, recipients, created_at as at from campaign where id = ${id}`)).rows[0] as { message: string } & Record<string, unknown> | undefined;
      if (!c) return fail(404, 'not_found', 'No such offer.');
      const rows = (await tx.execute(sql`select phone, name, points, sent_at as "sentAt" from campaign_send where campaign_id = ${id} order by sent_at nulls first, name, phone`)).rows as
        { phone: string; name: string; points: number; sentAt: string | null }[];
      const yes = await stillYes(tx, rows.map(r => r.phone)), hotel = req.tenant!.name;
      return { ...c, rows: rows.map(r => { const text = renderOffer(c.message, { name: r.name, points: r.points, hotel });
        return { ...r, stopped: !yes.has(r.phone), text, link: whatsappLink(r.phone, text) }; }) };
    });
  }

  @Post('offers/campaigns/:id/sent') @HttpCode(200)
  sent(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    allow(req, BOSS, 'Offers are sent by the owner or a manager.');
    const { phone } = parse(z.object({ phone: z.string() }), body);
    return this.tx(req, async tx => {
      const p = phoneOf(phone);
      if (!(await stillYes(tx, [p])).has(p)) return fail(409, 'stopped', 'This person said stop: don’t send them offers.');
      const r = await tx.execute(sql`update campaign_send set sent_at = now(), sent_by = ${req.user!.id} where campaign_id = ${id} and phone = ${p} and sent_at is null returning id`);
      return { ok: r.rows.length > 0 };
    });
  }
}
