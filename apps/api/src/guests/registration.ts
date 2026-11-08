/**
 * What check-in records about the guest, for both walk-ins and booked arrivals: the ID (masked; a passport's full
 * number encrypted), the register details, Form C for a foreign guest, and the two consents.
 */
import type { Tx } from '@pahuna/db';
import { parsePassportMrz, type FormCInput, type IdProof, type RegistrationInput } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { fail } from '../common.js';
import type { Vault } from './vault.js';

export const CONSENT_TEXT_VERSION = '2026-11-v1';

export interface RegistrationArgs {
  propertyId: string; userId: string; today: string; guestId: string; guestName: string; stayId: string;
  id: IdProof; reg: RegistrationInput; marketing: boolean;
}

/** The Form C record as kept (encrypted): what was typed, plus the passport and the guest's names. */
export type FormCRecord = FormCInput & { passportNumber: string; passportExpires: string; surname: string; givenName: string; gender: string };

export async function recordRegistration(tx: Tx, vault: Vault, a: RegistrationArgs): Promise<{ idDocumentId: string }> {
  const { id, reg } = a;
  let verified = false, verifier: 'typed' | 'qr' | 'mrz' = 'typed';
  let enc: { keyId: string; blob: Buffer } | null = null, bidx: string | null = null;
  let mrz: ReturnType<typeof parsePassportMrz> = null;

  if (id.type === 'aadhaar') {
    if (id.qrToken) {
      const r = vault.readQrReceipt(a.propertyId, id.qrToken);
      if (!r || !id.masked.endsWith(r.last4)) return fail(422, 'qr_expired', 'The Aadhaar scan has expired. Scan the QR code again.');
      verified = r.verified; verifier = 'qr';
    } else verified = true; // the 12 digits passed the Verhoeff check on the screen
  }
  if (id.type === 'passport' && id.passport) {
    const p = id.passport;
    if (p.expires < a.today) return fail(422, 'passport_expired', `This passport expired on ${p.expires}. It can't be used to check in.`);
    if (p.mrz) {
      mrz = parsePassportMrz(p.mrz, a.today);
      if (mrz?.valid && mrz.number === p.number) { verified = true; verifier = 'mrz'; }
    }
    enc = await vault.sealText(tx, p.number);
    bidx = vault.blindIndex(a.propertyId, 'passport', p.number);
  }

  const doc = (await tx.execute(sql`insert into id_document (property_id, guest_id, stay_id, doc_type, masked_number, verified, verifier, number_enc, number_bidx, key_id, country, expires_on, created_by)
    values (current_property_id(), ${a.guestId}, ${a.stayId}, ${id.type}, ${id.masked}, ${verified}, ${verifier}, ${enc?.blob ?? null}, ${bidx}, ${enc?.keyId ?? null},
      ${id.passport?.country ?? null}, ${id.passport?.expires ?? null}, ${a.userId}) returning id`)).rows[0] as { id: string };

  // Register details: what is typed now wins; blanks never wipe what a returning guest gave before.
  await tx.execute(sql`update guest set nationality = ${reg.nationality}, gender = coalesce(${reg.gender}, gender), birth_year = coalesce(${reg.birthYear}::int, birth_year),
    care_of = case when ${reg.careOf} <> '' then ${reg.careOf} else care_of end, address = case when ${reg.address} <> '' then ${reg.address} else address end, purged_at = null
    where id = ${a.guestId}`);
  await tx.execute(sql`update stay set coming_from = ${reg.comingFrom}, going_to = ${reg.goingTo}, purpose = ${reg.purpose} where id = ${a.stayId}`);

  if (reg.formC && id.passport) {
    const words = a.guestName.trim().split(/\s+/);
    const record: FormCRecord = {
      ...reg.formC, passportNumber: id.passport.number, passportExpires: id.passport.expires,
      surname: mrz?.valid ? mrz.surname : words.length > 1 ? words.at(-1)! : '',
      givenName: mrz?.valid ? mrz.givenNames : words.length > 1 ? words.slice(0, -1).join(' ') : a.guestName,
      gender: reg.gender ?? (mrz?.sex === 'X' ? '' : mrz?.sex ?? ''),
    };
    const sealed = await vault.sealText(tx, JSON.stringify(record));
    await tx.execute(sql`insert into form_c (property_id, stay_id, guest_id, nationality, visa_type, visa_expires, details_enc, key_id)
      values (current_property_id(), ${a.stayId}, ${a.guestId}, ${reg.nationality}, ${reg.formC.visaType}, ${reg.formC.visaExpires || null}, ${sealed.blob}, ${sealed.keyId})`);
  }

  await tx.execute(sql`insert into consent (property_id, guest_id, purpose, granted, text_version, method, recorded_by) values
    (current_property_id(), ${a.guestId}, 'registration', true, ${CONSENT_TEXT_VERSION}, 'staff_attested', ${a.userId}),
    (current_property_id(), ${a.guestId}, 'marketing', ${a.marketing}, ${CONSENT_TEXT_VERSION}, 'staff_attested', ${a.userId})`);
  return { idDocumentId: doc.id };
}

/** Logs a look at a full number, a photo, a Form C or a register export. The table can't be changed afterwards. */
export async function logAccess(tx: Tx, userId: string, what: 'passport_number' | 'image' | 'form_c' | 'register_export',
  ref: { docId?: string; imageId?: string; formCId?: string; detail?: string } = {}) {
  await tx.execute(sql`insert into id_access (property_id, user_id, what, id_document_id, id_image_id, form_c_id, detail)
    values (current_property_id(), ${userId}, ${what}, ${ref.docId ?? null}, ${ref.imageId ?? null}, ${ref.formCId ?? null}, ${(ref.detail ?? '').slice(0, 120)})`);
}

/**
 * Retention (D-06), run daily per property:
 *  - ID photos: erased N days after checkout (key and bytes, so backups can't bring them back);
 *  - register details: removed M years after the guest's last stay (address, father's name, phone, encrypted
 *    passport number, Form C). The name stays: it is on GST invoices, which must be kept for 8 years anyway.
 */
export async function runRetention(tx: Tx, today: string): Promise<{ images: number; guests: number }> {
  const s = (await tx.execute(sql`select id_image_days, register_years from property_setting where property_id = current_property_id()`)).rows[0] as
    { id_image_days: number; register_years: number } | undefined ?? { id_image_days: 30, register_years: 3 };
  const images = (await tx.execute(sql`update id_image i set wrapped_key = null, data = null, purged_at = now(), purge_reason = 'retention'
    from id_document d where d.id = i.id_document_id and i.purged_at is null and not exists (
      select 1 from stay st where st.id = d.stay_id and (st.status <> 'checked_out' or st.checked_out_at > now() - make_interval(days => ${s.id_image_days}))
    ) and d.created_at < now() - make_interval(days => ${s.id_image_days}) returning i.id`)).rows.length;
  const old = (await tx.execute(sql`select g.id from guest g where g.purged_at is null and g.created_at < now() - make_interval(years => ${s.register_years})
    and not exists (select 1 from booking b join stay st on st.booking_id = b.id where b.guest_id = g.id
      and (st.status in ('in_house', 'confirmed', 'hold') or coalesce(st.checked_out_at, st.departure::timestamptz) > now() - make_interval(years => ${s.register_years})))`)).rows as { id: string }[];
  for (const g of old) {
    await tx.execute(sql`update guest set address = '', care_of = '', gender = null, birth_year = null, phone = null, purged_at = now() where id = ${g.id}`);
    await tx.execute(sql`update id_document set number_enc = null, number_bidx = null, key_id = null where guest_id = ${g.id} and number_enc is not null`);
    await tx.execute(sql`update form_c set details_enc = null, key_id = null where guest_id = ${g.id} and details_enc is not null`);
  }
  await tx.execute(sql`update property_setting set retention_ran_on = ${today} where property_id = current_property_id()`);
  return { images, guests: old.length };
}
