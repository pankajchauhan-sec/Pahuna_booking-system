/**
 * Thermal printing. Every slip is a print job (so reprints are counted, and a printer that is off gets it when it is
 * back). Four kinds of printer:
 *   network  a printer on the hotel's network (port 9100), printed to straight from this server: the offline PC.
 *   windows  a printer installed in Windows on the offline PC (USB, Bluetooth, or any other), printed to by its name
 *            through the Windows print spooler, with no print window (apps/hub/src/windows-print.mjs).
 *   hub      either of those, through the Pahuna Hub on a hotel PC (cloud hotels, whose server can't reach the hotel).
 *   browser  the counter PC's own printer, through the browser's print window (no job here).
 */
import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { withTenant, type Db, type Tx } from '@pahuna/db';
import { sql } from 'drizzle-orm';
import { connect } from 'node:net';
import { WindowsPrinters } from '@pahuna/hub/windows-print';
import { CONFIG, DB } from '../common.js';
import type { Config } from '../config.js';

export const PRINT_PORT = 9100;

/** This PC's Windows printers (the offline edition on Windows); one PowerShell process for the whole server. */
export const windowsPrinters = new WindowsPrinters();

/** Sends raw bytes to a network printer; resolves when the printer has taken them. */
export function sendToPrinter(address: string, bytes: Uint8Array, timeoutMs = 4000): Promise<void> {
  const [host, port] = address.split(':');
  return new Promise((ok, fail) => {
    const s = connect({ host: host!, port: Number(port ?? PRINT_PORT) });
    const timer = setTimeout(() => { s.destroy(); fail(new Error('The printer did not answer. Is it on, with paper, and on this network?')); }, timeoutMs);
    s.once('error', e => { clearTimeout(timer); fail(e); });
    s.once('connect', () => s.end(Buffer.from(bytes), () => { clearTimeout(timer); ok(); }));
  });
}

@Injectable()
export class Printing implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly busy = new Set<string>();
  /** Hotels that printed lately: their waiting jobs are retried every 20 s (a printer switched back on, paper refilled). */
  private readonly recent = new Set<string>();
  private timer: ReturnType<typeof setInterval> | undefined;
  constructor(@Inject(DB) private readonly db: Db, @Inject(CONFIG) private readonly cfg: Config) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => { for (const id of this.recent) this.kick(id); }, 20_000); this.timer.unref();
    // The offline PC: start Windows printing now, so the first KOT of the day doesn't wait a few seconds for it.
    if (this.cfg.FIXED_SITE) windowsPrinters.warm();
  }
  onApplicationShutdown() { clearInterval(this.timer); windowsPrinters.stop(); }

  /** Inside the caller's transaction. Returns null for a browser printer (the screen prints). */
  async queue(tx: Tx, a: { printerId: string | null; kind: 'kot' | 'bill' | 'test'; refId: string | null; bytes: Uint8Array; userId: string | null }): Promise<string | null> {
    if (!a.printerId) return null;
    const p = (await tx.execute(sql`select kind from printer where id = ${a.printerId} and active`)).rows[0] as { kind: string } | undefined;
    if (!p || p.kind === 'browser') return null;
    const r = (await tx.execute(sql`insert into print_job (property_id, printer_id, kind, ref_id, bytes, created_by)
      values (current_property_id(), ${a.printerId}, ${a.kind}, ${a.refId}, ${Buffer.from(a.bytes)}, ${a.userId}) returning id`)).rows[0] as { id: string };
    return r.id;
  }

  /** After the transaction commits: print what is waiting for this hotel's network printers. */
  kick(propertyId: string): void { this.recent.add(propertyId); setImmediate(() => void this.dispatch(propertyId).catch(e => console.error('Printing:', (e as Error).message))); }

  async dispatch(propertyId: string): Promise<number> {
    if (this.busy.has(propertyId)) return 0;
    this.busy.add(propertyId);
    let printed = 0;
    try {
      for (;;) {
        const job = await withTenant(this.db, propertyId, async tx => (await tx.execute(sql`update print_job j set status = 'printing', attempts = attempts + 1
          from printer p where j.id = (select j2.id from print_job j2 join printer p2 on p2.id = j2.printer_id
            where j2.status = 'queued' and p2.kind in ('network', 'windows') and j2.attempts < 5 order by j2.created_at limit 1 for update of j2 skip locked)
          and p.id = j.printer_id returning j.id, j.bytes, p.kind, p.address, p.device`)).rows[0] as { id: string; bytes: Buffer; kind: string; address: string; device: string } | undefined);
        if (!job) break;
        const err = await (job.kind === 'windows' ? windowsPrinters.print(job.device, job.bytes) : sendToPrinter(job.address, job.bytes)).then(() => null, (e: Error) => e.message);
        await withTenant(this.db, propertyId, tx => tx.execute(err
          ? sql`update print_job set status = case when attempts >= 5 then 'failed' else 'queued' end, error = ${err.slice(0, 200)} where id = ${job.id}`
          : sql`update print_job set status = 'printed', printed_at = now(), error = null where id = ${job.id}`));
        if (err) break; // the printer is off: try again with the next job or the next kick
        printed++;
      }
    } finally { this.busy.delete(propertyId); }
    return printed;
  }
}
