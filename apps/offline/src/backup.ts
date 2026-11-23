/**
 * Backups without pg_dump (the embedded PostgreSQL ships only the server): every table is exported as JSON into one
 * gzip file. Restore goes into a freshly migrated, empty database with triggers paused, so the audit hash chain comes
 * back byte for byte. Hotel databases are a few MB, so this stays fast.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import pg from 'pg';
import { saveSettings } from './home.js';

const FILE_RE = /^pahuna-\d{8}-\d{6}\.json\.gz$/;
export const KEEP_BACKUPS = 14;

/** Tables in foreign-key order (parents first), worked out from the database itself so new tables are included automatically. */
async function tablesInOrder(c: pg.Client): Promise<string[]> {
  const tables = (await c.query<{ t: string }>(`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migration' ORDER BY 1`)).rows.map(r => r.t);
  const deps = (await c.query<{ child: string; parent: string }>(`SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent
    FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace`)).rows;
  const out: string[] = [], seen = new Set<string>();
  const visit = (t: string, path: string[] = []) => {
    if (seen.has(t) || path.includes(t)) return;
    deps.filter(d => d.child === t && d.parent !== t).forEach(d => visit(d.parent, [...path, t]));
    seen.add(t); out.push(t);
  };
  tables.forEach(t => visit(t));
  return out;
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

export async function backup(ownerUrl: string, dir: string, now = new Date()): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'); // one consistent snapshot of every table
    const migrations = (await c.query<{ name: string }>('SELECT name FROM schema_migration ORDER BY name')).rows.map(r => r.name);
    const order = await tablesInOrder(c), tables: Record<string, unknown[]> = {};
    for (const t of order) tables[t] = (await c.query(`SELECT coalesce(json_agg(x), '[]'::json) AS rows FROM ${pg.escapeIdentifier(t)} x`)).rows[0].rows;
    await c.query('COMMIT');
    const file = join(dir, `pahuna-${stamp(now)}.json.gz`);
    writeFileSync(file, gzipSync(JSON.stringify({ format: 'pahuna-backup', v: 1, createdAt: now.toISOString(), migrations, order, tables })));
    // Keep the newest KEEP_BACKUPS files (these are our own backup files, named by us).
    readdirSync(dir).filter(f => FILE_RE.test(f)).sort().reverse().slice(KEEP_BACKUPS).forEach(f => unlinkSync(join(dir, f)));
    return file;
  } finally { await c.end(); }
}

/**
 * The second copy, on another disk or a USB drive. Keeps the same number of files there, plus the master key for guest
 * IDs (without it the copy's passports and ID photos can't be read, D-58). Remembers when it last worked.
 */
export async function copyBackup(file: string, dir: string, home: string, now = new Date()): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const target = join(dir, basename(file));
  copyFileSync(file, target);
  const key = join(home, 'id.key');
  if (existsSync(key) && !existsSync(join(dir, 'id.key'))) copyFileSync(key, join(dir, 'id.key'));
  readdirSync(dir).filter(f => FILE_RE.test(f)).sort().reverse().slice(KEEP_BACKUPS).forEach(f => unlinkSync(join(dir, f)));
  saveSettings(home, { backupCopiedAt: now.toISOString() });
  return target;
}

export function newestBackup(dir: string): { file: string; at: Date } | null {
  let files: string[] = [];
  try { files = readdirSync(dir).filter(f => FILE_RE.test(f)).sort(); } catch { return null; }
  const f = files.at(-1);
  if (!f) return null;
  const m = f.match(/(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/)!;
  return { file: join(dir, f), at: new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!)) };
}

/** Restore into an empty, migrated database (run migrations first). Refuses to overwrite data. */
export async function restore(file: string, ownerUrl: string): Promise<Record<string, number>> {
  const dump = JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as { format: string; v: number; migrations: string[]; order: string[]; tables: Record<string, unknown[]> };
  if (dump.format !== 'pahuna-backup' || dump.v !== 1) throw new Error('Not a Pahuna backup file.');
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    const have = new Set((await c.query<{ name: string }>('SELECT name FROM schema_migration')).rows.map(r => r.name));
    const missing = dump.migrations.filter(m => !have.has(m));
    if (missing.length) throw new Error(`This database is older than the backup (missing ${missing.join(', ')}). Update Pahuna first.`);
    await c.query('BEGIN');
    await c.query('SET LOCAL session_replication_role = replica'); // pause triggers + FK checks: rows go back exactly as saved
    const counts: Record<string, number> = {};
    for (const t of dump.order) {
      const id = pg.escapeIdentifier(t);
      if ((await c.query(`SELECT 1 FROM ${id} LIMIT 1`)).rowCount) throw new Error(`Table ${t} is not empty; restore only into a fresh database.`);
      const rows = dump.tables[t] ?? [];
      if (rows.length) await c.query(`INSERT INTO ${id} OVERRIDING SYSTEM VALUE SELECT * FROM json_populate_recordset(NULL::${id}, $1::json)`, [JSON.stringify(rows)]);
      counts[t] = rows.length;
      // Identity counters continue after the restored ids.
      const idCols = (await c.query<{ col: string }>(`SELECT attname AS col FROM pg_attribute WHERE attrelid = $1::regclass AND attidentity <> '' AND NOT attisdropped`, [t])).rows;
      for (const { col } of idCols)
        await c.query(`SELECT setval(pg_get_serial_sequence($1, $2), coalesce((SELECT max(${pg.escapeIdentifier(col)}) FROM ${id}), 0) + 1, false)`, [t, col]);
    }
    await c.query('COMMIT');
    return counts;
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { await c.end(); }
}
