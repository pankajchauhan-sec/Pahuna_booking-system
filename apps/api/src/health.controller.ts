import { Controller, Get, Inject, Query } from '@nestjs/common';
import { resolveProperty, type Db } from '@pahuna/db';
import { sql } from 'drizzle-orm';
import { CONFIG, DB, fail, NoTenant } from './common.js';
import type { Config } from './config.js';
import { siteFromHost } from './tenancy.js';

/** Cynatech's own names on the base domain (console, licence and sync API, demo, product website). */
const FIXED = ['admin', 'api', 'demo', 'pahuna'];

@Controller('health') @NoTenant()
export class HealthController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  @Get()
  async health() {
    try { await this.db.execute(sql`select 1`); } catch { return fail(503, 'db_down', 'Database is not reachable'); }
    return { ok: true, time: new Date().toISOString() };
  }

  /**
   * Caddy asks this before getting an HTTPS certificate for a name it hasn't seen (on-demand TLS, infra/Caddyfile):
   * yes only for Cynatech's own names and for hotels that exist, so nobody can make the server request certificates
   * for made-up names (the certificate authority's limits would block real hotels).
   */
  @Get('tls')
  async tls(@Query('domain') domain?: string) {
    const slug = siteFromHost(domain, this.cfg.BASE_DOMAINS);
    if (!slug) return fail(404, 'not_ours', 'Not a Pahuna address.');
    if (FIXED.includes(slug) || await resolveProperty(this.db, slug)) return { ok: true };
    return fail(404, 'no_property', 'No hotel at this address.');
  }
}
