/**
 * Real PostgreSQL 16 started from Node: used for development, tests and (later) the offline Windows edition,
 * which ships exactly this way, so no Docker is needed on a hotel's PC.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { migrate, setAppPassword } from './migrate.js';

export const freePort = () => new Promise<number>((resolve, reject) => {
  const s = createServer(); s.unref(); s.on('error', reject);
  s.listen(0, () => { const a = s.address(); s.close(() => resolve(typeof a === 'object' && a ? a.port : 0)); });
});

export interface RunningDb { ownerUrl: string; appUrl: string; stop: () => Promise<void> }

export async function startEmbedded(opts: { dir: string; port: number; ownerPassword: string; appPassword: string; database: string; persistent: boolean; quiet?: boolean }): Promise<RunningDb> {
  const server = new EmbeddedPostgres({
    databaseDir: opts.dir, port: opts.port, user: 'postgres', password: opts.ownerPassword, authMethod: 'scram-sha-256',
    persistent: opts.persistent, initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: opts.quiet ? () => {} : (m: string) => process.stdout.write(m), onError: opts.quiet ? () => {} : (e: unknown) => console.error(e),
  });
  if (!existsSync(join(opts.dir, 'PG_VERSION'))) await server.initialise();
  await server.start();
  const base = `postgres://postgres:${encodeURIComponent(opts.ownerPassword)}@127.0.0.1:${opts.port}`;
  const admin = new pg.Client({ connectionString: `${base}/postgres` });
  await admin.connect();
  const exists = (await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [opts.database])).rowCount;
  if (!exists) await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(opts.database)}`);
  await admin.end();
  const ownerUrl = `${base}/${opts.database}`;
  await migrate(ownerUrl);
  await setAppPassword(ownerUrl, opts.appPassword);
  return { ownerUrl, appUrl: `postgres://pahuna_app:${encodeURIComponent(opts.appPassword)}@127.0.0.1:${opts.port}/${opts.database}`, stop: () => server.stop() };
}

/**
 * A throwaway, migrated database on a free port in a temp folder. Several test runs at once can pick the same "free"
 * port (it is free when asked, taken a moment later), so a failed start is retried on a new port and a new folder.
 */
export async function startTestDatabase(): Promise<RunningDb> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await startEmbedded({
        dir: mkdtempSync(join(tmpdir(), 'pahuna-test-')), port: await freePort(), database: 'pahuna_test',
        ownerPassword: randomBytes(12).toString('hex'), appPassword: randomBytes(12).toString('hex'), persistent: false, quiet: true,
      });
    } catch (e) { if (attempt >= 3) throw e; }
  }
}
