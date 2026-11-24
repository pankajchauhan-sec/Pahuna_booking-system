import { Body, Controller, HttpCode, Inject, Post, Req as R } from '@nestjs/common';
import type { Db } from '@pahuna/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { zMobile, zOptionalEmail, zPersonName } from '@pahuna/domain';
import { CONFIG, DB, fail, NoTenant, parse, type Req } from './common.js';
import type { Config } from './config.js';

const text = (min: number, max: number) => z.string().trim().min(min).max(max);
const EnquiryInput = z.object({
  name: zPersonName(), phone: zMobile,
  email: zOptionalEmail.optional(), hotel: text(2, 120), city: text(2, 80),
  rooms: z.number().int().min(1).max(500).nullable().optional(), wants: z.enum(['rooms', 'rest', 'both']),
  edition: z.enum(['offline', 'online', 'unsure']).default('unsure'), message: z.string().trim().max(1000).optional(), lang: z.enum(['en', 'hi']),
  consent: z.literal(true),
  /** 'demo': the short form before the live demo (S-website); 'site': the "Ask for a call" form. */
  source: z.enum(['site', 'demo']).default('site'),
  /** Hidden from people; bots fill it in. */
  website: z.string().max(200).optional(),
}).strict();

const tries = new Map<string, { n: number; t: number }>();
const WINDOW_MS = 10 * 60_000, PER_WINDOW = 5;

/**
 * Purchase enquiries from the product site (pahuna.cynatech.in → /api/enquiry). Cloud only. The hotel-facing role can
 * add an enquiry but never read one back; Cynatech reads them with the owner connection.
 */
@Controller('enquiry') @NoTenant()
export class EnquiryController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  @Post() @HttpCode(201)
  async create(@R() req: Req, @Body() body: unknown) {
    if (this.cfg.FIXED_SITE) return fail(404, 'not_found', 'Not available here.'); // a hotel PC (offline edition) takes no enquiries
    // Same CSRF rule as the app: a custom header means another site's page can't post here.
    if (req.headers['x-pahuna'] !== '1') return fail(403, 'csrf', 'Request blocked. Reload the page and try again.');
    const now = Date.now(), e = tries.get(req.ip);
    if (!e || now - e.t > WINDOW_MS) tries.set(req.ip, { n: 1, t: now });
    else if (++e.n > PER_WINDOW) return fail(429, 'too_many', 'We already have your enquiry. Cynatech will call you soon, or call us directly.');
    const i = parse(EnquiryInput, body);
    if (i.website) return { ok: true }; // a bot: pretend it worked
    await this.db.execute(sql`insert into enquiry (name, phone, email, hotel, city, rooms, wants, edition, message, lang, ip, consent_at, source)
      values (${i.name}, ${i.phone}, ${i.email || null}, ${i.hotel}, ${i.city}, ${i.rooms ?? null}, ${i.wants}, ${i.edition}, ${i.message || null}, ${i.lang}, ${req.ip}, now(), ${i.source})`);
    return { ok: true };
  }
}
