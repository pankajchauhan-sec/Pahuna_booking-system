import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { Db } from '@pahuna/db';
import { sql } from 'drizzle-orm';
import type { FastifyReply } from 'fastify';
import { CONFIG, DB, fail, NoTenant } from './common.js';
import type { Config } from './config.js';

/**
 * What the product website (pahuna.cynatech.in) and its demo read from the cloud: the plans' prices as set in the
 * console (Plans & pricing), and the clients Cynatech chose to show there. Public and read-only; nothing personal.
 * Cached for 5 minutes by browsers, so a price change in the console shows on the site within minutes.
 */
@Controller('site') @NoTenant()
export class SiteController {
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  private async read(fn: 'site_prices' | 'site_clients', reply: FastifyReply) {
    if (this.cfg.FIXED_SITE) return fail(404, 'not_found', 'Not available here.'); // a hotel PC (offline edition)
    const r = (await this.db.execute(fn === 'site_prices' ? sql`select site_prices() as r` : sql`select site_clients() as r`)).rows[0] as { r: unknown };
    reply.header('cache-control', 'public, max-age=300');
    return r.r;
  }

  /** [{ plan: rooms|rest|both, basis: flat|per_room, monthlyPaise, yearlyMonths }]; a year costs yearlyMonths months. */
  @Get('prices')
  async prices(@Res({ passthrough: true }) reply: FastifyReply) { return { prices: await this.read('site_prices', reply), gst: 'extra' }; }

  /** [{ name, city, logo: https URL | null }], oldest client first. */
  @Get('clients')
  async clients(@Res({ passthrough: true }) reply: FastifyReply) { return { clients: await this.read('site_clients', reply) }; }
}
