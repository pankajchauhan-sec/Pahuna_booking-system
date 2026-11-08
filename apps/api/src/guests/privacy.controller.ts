import { Body, Controller, Get, HttpCode, Inject, Post, Req as R } from '@nestjs/common';
import { audit, withTenant, type Db, type Tx } from '@pahuna/db';
import { istDate, PrivacySettingsInput } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { DB, parse, RequiresArea, type Req } from '../common.js';
import { runRetention } from './registration.js';
import { Vault } from './vault.js';

/** Admin → Data & privacy (design AP8): how long ID photos and register details are kept, and who looked at IDs. */
@Controller('admin/privacy') @RequiresArea('admin')
export class PrivacyController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(Vault) private readonly vault: Vault) {}

  private tx<T>(req: Req, fn: (tx: Tx) => Promise<T>) { return withTenant(this.db, req.tenant!.id, fn); }

  @Get()
  get(@R() req: Req) {
    return this.tx(req, async tx => {
      const s = (await tx.execute(sql`select id_image_days, register_years, retention_ran_on::text as ran_on from property_setting where property_id = current_property_id()`)).rows[0] as
        { id_image_days: number; register_years: number; ran_on: string | null } | undefined;
      const c = (await tx.execute(sql`select (select count(*) from id_image where purged_at is null)::int as images, (select count(*) from id_image where purged_at is not null)::int as erased,
        (select count(*) from id_document where number_enc is not null)::int as passports, (select count(*) from form_c where status = 'pending')::int as form_c_pending`)).rows[0] as Record<string, number>;
      const log = (await tx.execute(sql`select a.id::text, a.what, a.detail, a.at, u.name as who, g.name as guest
        from id_access a join app_user u on u.id = a.user_id
        left join id_document d on d.id = a.id_document_id left join form_c f on f.id = a.form_c_id left join guest g on g.id = coalesce(d.guest_id, f.guest_id)
        order by a.at desc limit 200`)).rows as Record<string, unknown>[];
      return {
        idImageDays: s?.id_image_days ?? 30, registerYears: s?.register_years ?? 3, retentionRanOn: s?.ran_on ?? null, encryption: this.vault.ready,
        aadhaarSignatureCheck: this.vault.uidaiKeys.length > 0, counts: c,
        accessLog: log.map(a => ({ id: a.id, what: a.what, detail: a.detail, guest: a.guest, who: a.who, at: new Date(a.at as string).toISOString() })),
      };
    });
  }

  @Post() @HttpCode(200)
  save(@R() req: Req, @Body() body: unknown) {
    const input = parse(PrivacySettingsInput, body);
    return this.tx(req, async tx => {
      await tx.execute(sql`insert into property_setting (property_id, id_image_days, register_years) values (current_property_id(), ${input.idImageDays}, ${input.registerYears})
        on conflict (property_id) do update set id_image_days = excluded.id_image_days, register_years = excluded.register_years, updated_at = now()`);
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'privacy.settings', entity: 'property', entityId: req.tenant!.id, data: input });
      return { ok: true };
    });
  }

  /** Apply the retention rules now instead of waiting for tonight. */
  @Post('run') @HttpCode(200)
  run(@R() req: Req) {
    return this.tx(req, async tx => {
      const r = await runRetention(tx, istDate());
      await audit(tx, { actorId: req.user!.id, actorLabel: req.user!.name, action: 'privacy.retention', entity: 'property', entityId: req.tenant!.id, data: r });
      return r;
    });
  }
}
