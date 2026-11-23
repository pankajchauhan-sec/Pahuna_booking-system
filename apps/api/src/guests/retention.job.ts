/**
 * Runs the retention rules once a day for every property (checked hourly, so an offline PC that was off at night
 * catches up when it starts). Each run is in the audit log as "system".
 */
import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { audit, withTenant, type Db } from '@pahuna/db';
import { istDate } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { DB } from '../common.js';
import { runRetention } from './registration.js';

const EVERY_MS = 3_600_000;

@Injectable()
export class RetentionJob implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: ReturnType<typeof setInterval> | undefined;
  private first: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private stopped = false;
  constructor(@Inject(DB) private readonly db: Db) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), EVERY_MS);
    this.timer.unref();
    this.first = setTimeout(() => void this.tick(), 30_000);
    this.first.unref();
  }
  onApplicationShutdown() { this.stopped = true; clearInterval(this.timer); clearTimeout(this.first); }

  async tick(): Promise<number> {
    if (this.running || this.stopped) return 0;
    this.running = true;
    let done = 0;
    try {
      const today = istDate();
      const ids = (await this.db.execute(sql`select property_ids() as id`)).rows as { id: string }[];
      for (const { id } of ids) {
        if (this.stopped) break;
        await withTenant(this.db, id, async tx => {
          const s = (await tx.execute(sql`select retention_ran_on::text as ran from property_setting where property_id = current_property_id()`)).rows[0] as { ran: string | null } | undefined;
          if (s?.ran === today) return;
          const r = await runRetention(tx, today);
          if (r.images || r.guests) await audit(tx, { actorLabel: 'system', action: 'privacy.retention', entity: 'property', entityId: id, data: r });
          done++;
        }).catch(e => { if (!this.stopped) console.error(`Retention failed for ${id}:`, e); });
      }
    } catch (e) { if (!this.stopped) console.error('Retention job failed:', e); } finally { this.running = false; }
    return done;
  }
}
