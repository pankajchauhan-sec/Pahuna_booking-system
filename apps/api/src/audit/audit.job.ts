/**
 * Runs the night audit for every property once its business day is over (checked every hour), closing any days a
 * switched-off PC missed, in order; then sends the queued day-end summaries. Each day is its own transaction.
 */
import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { withTenant, type Db } from '@pahuna/db';
import { auditDatesDue } from '@pahuna/domain';
import { sql } from 'drizzle-orm';
import { CONFIG, DB } from '../common.js';
import type { Config } from '../config.js';
import { closeDay, type AuditResult } from './night-audit.js';
import { sendQueued } from './notify.js';

const EVERY_MS = 3_600_000, FIRST_AFTER_MS = 5 * 60_000;

@Injectable()
export class AuditJob implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer: ReturnType<typeof setInterval> | undefined;
  private first: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private stopped = false;
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.tick(), EVERY_MS); this.timer.unref();
    this.first = setTimeout(() => void this.tick(), FIRST_AFTER_MS); this.first.unref();
  }
  onApplicationShutdown() { this.stopped = true; clearInterval(this.timer); clearTimeout(this.first); }

  /** Closes what is due for one property (also used by "Run now"). */
  async runFor(propertyId: string, now = new Date(), by = 'night audit'): Promise<AuditResult[]> {
    const s = await withTenant(this.db, propertyId, async tx => (await tx.execute(sql`select coalesce(audit_hour, 4) as h, audited_through::text as t from property_setting where property_id = current_property_id()`)).rows[0] as { h: number; t: string | null } | undefined);
    const out: AuditResult[] = [];
    for (const date of auditDatesDue(s?.t ?? null, now, s?.h ?? 4)) {
      if (this.stopped) break;
      out.push(await withTenant(this.db, propertyId, tx => closeDay(tx, date, by)));
    }
    if (!this.stopped) await sendQueued(this.db, propertyId, this.cfg).catch(e => console.error('Notifications:', (e as Error).message));
    return out;
  }

  async tick(): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = true;
    try {
      const ids = (await this.db.execute(sql`select property_ids() as id`)).rows as { id: string }[];
      for (const { id } of ids) {
        if (this.stopped) break;
        await this.runFor(id).catch(e => { if (!this.stopped) console.error(`Night audit failed for ${id}:`, (e as Error).message); });
      }
    } catch (e) { if (!this.stopped) console.error('Night audit:', (e as Error).message); } finally { this.running = false; }
  }
}
