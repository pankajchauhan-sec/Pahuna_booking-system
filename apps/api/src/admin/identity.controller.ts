import { Body, Controller, Get, HttpCode, Inject, Post, Req as R } from '@nestjs/common';
import { audit, withTenant, type Db } from '@pahuna/db';
import { IdentityFields } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { DB, fail, parse, RequiresArea, type Req } from '../common.js';

const RequestInput = z.object({
  changes: IdentityFields.omit({ regime: true }).partial().refine(c => Object.keys(c).length > 0, 'Say what should change'),
  note: z.string().trim().max(500).optional(),
}).strict();

/**
 * Admin → Business details (S9). The name, legal name, address, GSTIN, invoice prefix and logo are set only by Cynatech
 * (the app role can't write the property row at all). The owner sees them and can ask for a change; the request
 * lands in the console's Requests inbox, and the answer shows here.
 */
@Controller('admin/identity') @RequiresArea('admin')
export class IdentityController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  get(@R() req: Req) {
    return withTenant(this.db, req.tenant!.id, async tx => {
      const p = (await tx.execute(sql`select name, legal_name, address, city, gstin, regime, state_code, invoice_prefix, logo_url from property`)).rows[0] as Record<string, string | null>;
      const requests = (await tx.execute(sql`select id::int, at, requested_by_name as by, changes, note, status, handled_at, reply from identity_request where not changes ? 'ownerReset' order by at desc limit 20`)).rows;
      return {
        identity: { name: p.name, legalName: p.legal_name, address: p.address, city: p.city, gstin: p.gstin, regime: p.regime, stateCode: p.state_code, invoicePrefix: p.invoice_prefix, logoUrl: p.logo_url },
        requests,
      };
    });
  }

  @Post('requests') @HttpCode(201)
  request(@R() req: Req, @Body() body: unknown) {
    if (req.licence) // the offline PC: the request can't reach Cynatech from here
      return fail(409, 'ask_by_phone', 'This computer works offline. Send the change to Cynatech on WhatsApp or by email.');
    const i = parse(RequestInput, body);
    return withTenant(this.db, req.tenant!.id, async tx => {
      if ((await tx.execute(sql`select 1 from identity_request where status = 'open' and not changes ? 'ownerReset'`)).rows.length >= 3)
        return fail(429, 'too_many_requests', 'You already have requests waiting. Cynatech will answer them first.');
      const r = (await tx.execute(sql`insert into identity_request (property_id, requested_by, requested_by_name, changes, note)
        values (current_property_id(), ${req.user!.id}, ${req.user!.name}, ${JSON.stringify(i.changes)}::jsonb, ${i.note || null}) returning id::int`)).rows[0] as { id: number };
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'identity.change_requested', entity: 'identity_request', entityId: String(r.id), data: { fields: Object.keys(i.changes) } });
      return { id: r.id };
    });
  }
}
