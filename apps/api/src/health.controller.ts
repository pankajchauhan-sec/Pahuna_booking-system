import { Controller, Get, Inject } from '@nestjs/common';
import type { Db } from '@pahuna/db';
import { sql } from 'drizzle-orm';
import { DB, fail, NoTenant } from './common.js';

@Controller('health') @NoTenant()
export class HealthController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  async health() {
    try { await this.db.execute(sql`select 1`); } catch { return fail(503, 'db_down', 'Database is not reachable'); }
    return { ok: true, time: new Date().toISOString() };
  }
}
