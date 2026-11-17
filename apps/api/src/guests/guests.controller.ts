import { Body, Controller, Get, HttpCode, Inject, Param, ParseUUIDPipe, Post, Query, Req as R, Res } from '@nestjs/common';
import { audit, withTenant, type Db, type Tx } from '@pahuna/db';
import { ConsentChangeInput, readAadhaarQr, IdImageInput, type Role } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import { unzipSync } from 'node:zlib';
import { z } from 'zod';
import { DB, fail, parse, RequiresArea, type Req } from '../common.js';
import { CONSENT_TEXT_VERSION, logAccess } from './registration.js';
import { Vault } from './vault.js';

/** Who may erase an ID photo before its time (a guest asks for it). */
const CAN_PURGE: Role[] = ['owner', 'manager'];
const JPEG = Buffer.from([0xff, 0xd8, 0xff]);

/**
 * Guests (design D13) and the ID capture sheet (D5): search, the profile with past stays, masked IDs and consents;
 * the Aadhaar QR scan; photos of IDs. Every look at a passport number or a photo is logged (id_access).
 */
@Controller('guests') @RequiresArea('guests')
export class GuestsController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(Vault) private readonly vault: Vault) {}

  private tx<T>(req: Req, fn: (tx: Tx) => Promise<T>) { return withTenant(this.db, req.tenant!.id, fn); }

  /** By name or mobile; empty = the most recent guests. */
  @Get()
  search(@R() req: Req, @Query('q') q = '') {
    const term = q.trim().slice(0, 60), digits = term.replace(/\D/g, '');
    return this.tx(req, async tx => {
      const rows = (await tx.execute(sql`select g.id, g.name, g.phone, g.city, g.nationality, count(s.id)::int as stays, max(s.arrival)::text as last_stay,
          bool_or(s.status = 'in_house') as in_house
        from guest g left join stay s on (s.booking_id in (select b.id from booking b where b.guest_id = g.id) or s.id in (select sg.stay_id from stay_guest sg where sg.guest_id = g.id))
          and s.status in ('in_house', 'checked_out', 'confirmed')
        where ${term.length < 2 ? sql`true` : digits.length >= 4 ? sql`g.phone like ${`%${digits}%`}` : sql`g.name ilike ${`%${term.replace(/[%_\\]/g, '')}%`}`}
        group by g.id order by max(coalesce(s.checked_in_at, g.created_at)) desc nulls last limit 50`)).rows as Record<string, unknown>[];
      return { guests: rows.map(r => ({ id: r.id, name: r.name, phone: r.phone, city: r.city, nationality: r.nationality, stays: r.stays, lastStay: r.last_stay, inHouse: !!r.in_house })) };
    });
  }

  @Get(':id')
  async profile(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.tx(req, async tx => {
      const g = (await tx.execute(sql`select id, name, phone, email, city, nationality, gender, birth_year, care_of, address, purged_at, created_at from guest where id = ${id}`)).rows[0] as Record<string, unknown> | undefined;
      if (!g) return fail(404, 'not_found', 'No such guest.');
      const stays = (await tx.execute(sql`select s.id, s.status, s.arrival::text as arrival, s.departure::text as departure, s.checked_in_at, s.checked_out_at, r.number as room, b.ref,
          s.coming_from, s.going_to, s.purpose, b.guest_id <> ${id} as with_someone, mg.name as main_guest
        from stay s join booking b on b.id = s.booking_id join guest mg on mg.id = b.guest_id left join room r on r.id = s.room_id
        where b.guest_id = ${id} or s.id in (select sg.stay_id from stay_guest sg where sg.guest_id = ${id}) order by s.arrival desc limit 50`)).rows as Record<string, unknown>[];
      const ids = (await tx.execute(sql`select d.id, d.doc_type, d.masked_number, d.verified, d.verifier, d.country, d.expires_on::text as expires, d.number_enc is not null as has_number,
          d.created_at, d.stay_id
        from id_document d where d.guest_id = ${id} order by d.created_at desc`)).rows as Record<string, unknown>[];
      const images = (await tx.execute(sql`select i.id, i.id_document_id, i.side, i.purged_at, i.purge_reason, i.created_at from id_image i join id_document d on d.id = i.id_document_id
        where d.guest_id = ${id} order by i.created_at`)).rows as Record<string, unknown>[];
      const consents = (await tx.execute(sql`select c.purpose, c.granted, c.method, c.text_version, c.at, u.name as by from consent c join app_user u on u.id = c.recorded_by
        where c.guest_id = ${id} order by c.at desc`)).rows as Record<string, unknown>[];
      const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
      return {
        id: g.id, name: g.name, phone: g.phone, email: g.email, city: g.city, nationality: g.nationality, gender: g.gender, birthYear: g.birth_year, careOf: g.care_of, address: g.address,
        purgedAt: iso(g.purged_at), since: iso(g.created_at),
        stays: stays.map(s => ({ id: s.id, status: s.status, ref: s.ref, room: s.room, arrival: s.arrival, departure: s.departure, checkedInAt: iso(s.checked_in_at), checkedOutAt: iso(s.checked_out_at),
          comingFrom: s.coming_from, goingTo: s.going_to, purpose: s.purpose, withGuest: s.with_someone ? s.main_guest : null })),
        ids: ids.map(d => ({ id: d.id, type: d.doc_type, masked: d.masked_number, verified: d.verified, verifier: d.verifier, country: d.country, expires: d.expires,
          hasFullNumber: d.has_number, at: iso(d.created_at), stayId: d.stay_id,
          images: images.filter(i => i.id_document_id === d.id).map(i => ({ id: i.id, side: i.side, purgedAt: iso(i.purged_at), purgeReason: i.purge_reason, at: iso(i.created_at) })) })),
        // The latest answer for each purpose is the one that counts; the history stays.
        marketing: (consents.find(c => c.purpose === 'marketing')?.granted as boolean | undefined) ?? false,
        consents: consents.map(c => ({ purpose: c.purpose, granted: c.granted, method: c.method, textVersion: c.text_version, at: iso(c.at), by: c.by })),
      };
    });
  }

  /**
   * The Aadhaar QR, as the scanner or camera read it: the Secure QR (decoded and checked against UIDAI's signature) or
   * the old XML QR of cards printed before about 2019 (no signature to check). Nothing of it is stored. The answer fills
   * the check-in form, and its receipt lets check-in mark the ID "verified" (Secure QR with a good signature only).
   */
  @Post('aadhaar-qr') @HttpCode(200)
  scan(@R() req: Req, @Body() body: unknown) {
    const { data } = parse(z.object({ data: z.string().max(12_000) }), body);
    let q: ReturnType<typeof readAadhaarQr>;
    // UIDAI compresses with gzip; unzip also takes zlib, which some QR generators use.
    try { q = readAadhaarQr(data, b => new Uint8Array(unzipSync(b, { maxOutputLength: 256 * 1024 }))); }
    catch { return fail(422, 'not_secure_qr', 'This is not an Aadhaar QR. Scan the large QR code on the Aadhaar card, letter, e-Aadhaar or the mAadhaar app.'); }
    const signature = q.kind === 'secure' ? this.vault.checkUidaiSignature(q.signed, q.signature) : null;
    if (signature === false) return fail(422, 'qr_not_genuine', 'This QR code is not signed by UIDAI. The card may be fake: check the original.');
    return {
      masked: `XXXX XXXX ${q.last4}`, name: q.name, gender: q.gender, birthYear: q.birthYear, careOf: q.careOf, address: q.address, city: q.district, state: q.state, pincode: q.pincode,
      kind: q.kind, signature: signature ? 'valid' : 'not_checked', token: this.vault.qrReceipt(req.tenant!.id, { last4: q.last4, verified: !!signature }),
    };
  }

  /** The full passport number (Form C, police). Logged with who and when. */
  @Get(':id/ids/:docId/number')
  revealNumber(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Param('docId', new ParseUUIDPipe()) docId: string) {
    return this.tx(req, async tx => {
      const d = (await tx.execute(sql`select number_enc, key_id from id_document where id = ${docId} and guest_id = ${id}`)).rows[0] as { number_enc: Buffer | null; key_id: string | null } | undefined;
      if (!d?.number_enc || !d.key_id) return fail(404, 'not_found', 'There is no full number for this ID.');
      await logAccess(tx, req.user!.id, 'passport_number', { docId });
      return { number: await this.vault.openText(tx, d.key_id, d.number_enc) };
    });
  }

  /** A photo of the ID taken at the desk, for the stay's latest ID document. Encrypted with a key of its own. */
  @Post('stays/:stayId/id-image') @HttpCode(201)
  addImage(@R() req: Req, @Param('stayId', new ParseUUIDPipe()) stayId: string, @Body() body: unknown) {
    const input = parse(IdImageInput, body);
    const jpeg = Buffer.from(input.jpegBase64, 'base64');
    if (jpeg.length < 1000 || !jpeg.subarray(0, 3).equals(JPEG)) return fail(422, 'not_a_photo', 'That is not a JPEG photo.');
    return this.tx(req, async tx => {
      const d = (await tx.execute(sql`select id from id_document where stay_id = ${stayId} order by created_at desc limit 1`)).rows[0] as { id: string } | undefined;
      if (!d) return fail(404, 'not_found', 'Check the guest in first, then add the photo.');
      const s = this.vault.sealImage(jpeg);
      const img = (await tx.execute(sql`insert into id_image (property_id, id_document_id, side, bytes, wrapped_key, data, kek_id, created_by)
        values (current_property_id(), ${d.id}, ${input.side}, ${jpeg.length}, ${s.wrapped}, ${s.data}, ${s.kekId}, ${req.user!.id}) returning id`)).rows[0] as { id: string };
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'id.image_added', entity: 'id_image', entityId: img.id, data: { side: input.side, bytes: jpeg.length } });
      return { id: img.id };
    });
  }

  /** Shows the photo (logged). Purged photos are gone for good. */
  @Get('images/:imageId')
  async image(@R() req: Req, @Res() reply: FastifyReply, @Param('imageId', new ParseUUIDPipe()) imageId: string) {
    const jpeg = await this.tx(req, async tx => {
      const i = (await tx.execute(sql`select id_document_id, wrapped_key, data from id_image where id = ${imageId}`)).rows[0] as { id_document_id: string; wrapped_key: Buffer | null; data: Buffer | null } | undefined;
      if (!i) return fail(404, 'not_found', 'No such photo.');
      if (!i.wrapped_key || !i.data) return fail(410, 'purged', 'This photo was erased under the hotel\'s retention rules.');
      await logAccess(tx, req.user!.id, 'image', { docId: i.id_document_id, imageId });
      return this.vault.openImage(i.wrapped_key, i.data);
    });
    return reply.header('content-type', 'image/jpeg').header('cache-control', 'no-store, private').send(jpeg);
  }

  /** Erase a photo now (the guest asked). Owner or manager. */
  @Post('images/:imageId/erase') @HttpCode(200)
  erase(@R() req: Req, @Param('imageId', new ParseUUIDPipe()) imageId: string) {
    if (!CAN_PURGE.includes(req.user!.role)) return fail(403, 'not_allowed', 'Only the owner or a manager can erase an ID photo.');
    return this.tx(req, async tx => {
      const r = (await tx.execute(sql`update id_image set wrapped_key = null, data = null, purged_at = now(), purge_reason = 'guest_request' where id = ${imageId} and purged_at is null returning id`)).rows[0];
      if (!r) return fail(404, 'not_found', 'No such photo, or it was already erased.');
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'id.image_erased', entity: 'id_image', entityId: imageId, data: { reason: 'guest_request' } });
      return { ok: true };
    });
  }

  /** The guest says yes or no to offers on WhatsApp/SMS. A new row each time: the history is kept. */
  @Post(':id/consent') @HttpCode(200)
  consent(@R() req: Req, @Param('id', new ParseUUIDPipe()) id: string, @Body() body: unknown) {
    const { marketing } = parse(ConsentChangeInput, body);
    return this.tx(req, async tx => {
      const g = (await tx.execute(sql`select 1 from guest where id = ${id}`)).rows[0];
      if (!g) return fail(404, 'not_found', 'No such guest.');
      await tx.execute(sql`insert into consent (property_id, guest_id, purpose, granted, text_version, method, recorded_by)
        values (current_property_id(), ${id}, 'marketing', ${marketing}, ${CONSENT_TEXT_VERSION}, 'guest_request', ${req.user!.id})`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'guest.consent', entity: 'guest', entityId: id, data: { marketing } });
      return { ok: true };
    });
  }
}
