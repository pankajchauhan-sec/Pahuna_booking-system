/**
 * Real PostgreSQL 16 started from Node: used for development, tests and (later) the offline Windows edition,
 * which ships exactly this way, so no Docker is needed on a hotel's PC.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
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

/** Runs pg_ctl and waits for it. stdio is ignored: the server it starts must not hold on to our pipes. */
const pgCtl = (exe: string, args: string[]) => new Promise<number>((resolve, reject) => {
  const p = spawn(exe, args, { stdio: 'ignore', windowsHide: true });
  p.on('error', reject).on('exit', code => resolve(code ?? 1));
});

/**
 * Windows: PostgreSQL refuses to run with administrator rights ("Execution of PostgreSQL by a user with administrative
 * permissions is not permitted"), and both the installer (activation) and the startup task (the SYSTEM account) have
 * them. pg_ctl drops those rights before it starts the server, so it is started through pg_ctl, not postgres.exe.
 * A copy left running (the app was killed, or a power cut) is stopped first, so every start is clean.
 * The server writes to postgres.log in the data folder; when it won't start, the last lines are the reason.
 */
async function startOnWindows(dir: string, port: number): Promise<() => Promise<void>> {
  // Installed on Windows only (an optional dependency); the offline package maps it to its own pgsql folder.
  // @ts-ignore: no types on other systems, where this line never runs
  const { pg_ctl } = (await import('@embedded-postgres/windows-x64')) as { pg_ctl: string };
  const log = join(dir, 'postgres.log');
  if ((await pgCtl(pg_ctl, ['status', '-D', dir])) === 0) await pgCtl(pg_ctl, ['stop', '-D', dir, '-m', 'fast', '-w', '-t', '60']);
  const code = await pgCtl(pg_ctl, ['start', '-w', '-t', '90', '-D', dir, '-l', log, '-o', `-p ${port}`]);
  if (code !== 0) {
    const tail = existsSync(log) ? readFileSync(log, 'utf8').trim().split(/\r?\n/).slice(-4).join('\n') : '';
    throw new Error(`The local database did not start (pg_ctl ${code}).${tail ? `\n${tail}` : ''}`);
  }
  return async () => { await pgCtl(pg_ctl, ['stop', '-D', dir, '-m', 'fast', '-w', '-t', '60']).catch(() => 1); };
}

export async function startEmbedded(opts: { dir: string; port: number; ownerPassword: string; appPassword: string; database: string; persistent: boolean; quiet?: boolean }): Promise<RunningDb> {
  const server = new EmbeddedPostgres({
    databaseDir: opts.dir, port: opts.port, user: 'postgres', password: opts.ownerPassword, authMethod: 'scram-sha-256',
    persistent: opts.persistent, initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: opts.quiet ? () => {} : (m: string) => process.stdout.write(m), onError: opts.quiet ? () => {} : (e: unknown) => console.error(e),
  });
  if (!existsSync(join(opts.dir, 'PG_VERSION'))) await server.initialise();
  let stopServer: () => Promise<void>;
  if (process.platform === 'win32') {
    const stopPg = await startOnWindows(opts.dir, opts.port);
    stopServer = async () => { await stopPg(); if (!opts.persistent) rmSync(opts.dir, { recursive: true, force: true }); };
  } else {
    await server.start();
    stopServer = () => server.stop();
  }
  const base = `postgres://postgres:${encodeURIComponent(opts.ownerPassword)}@127.0.0.1:${opts.port}`;
  try {
    const admin = new pg.Client({ connectionString: `${base}/postgres` });
    await admin.connect();
    const exists = (await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [opts.database])).rowCount;
    if (!exists) await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(opts.database)}`);
    await admin.end();
    const ownerUrl = `${base}/${opts.database}`;
    await migrate(ownerUrl);
    await setAppPassword(ownerUrl, opts.appPassword);
    return { ownerUrl, appUrl: `postgres://pahuna_app:${encodeURIComponent(opts.appPassword)}@127.0.0.1:${opts.port}/${opts.database}`, stop: stopServer };
  } catch (e) { await stopServer().catch(() => {}); throw e; }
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
