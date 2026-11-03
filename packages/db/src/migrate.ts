/** Applies migrations/NNNN_*.sql in order, once each, each in its own transaction. Run as the database owner. */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/** The packaged offline app (pahuna.exe) ships them beside the program and says where (apps/offline/scripts/package.mjs). */
export const MIGRATIONS_DIR = (globalThis as { PAHUNA_MIGRATIONS_DIR?: string }).PAHUNA_MIGRATIONS_DIR ?? fileURLToPath(new URL('../migrations/', import.meta.url));

export async function migrate(ownerUrl: string, log: (m: string) => void = () => {}): Promise<string[]> {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migration (name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Map((await client.query<{ name: string; sha256: string }>('SELECT name, sha256 FROM schema_migration')).rows.map(r => [r.name, r.sha256]));
    const applied: string[] = [];
    for (const file of readdirSync(MIGRATIONS_DIR).filter(f => /^\d{4}_.+\.sql$/.test(f)).sort()) {
      const body = readFileSync(MIGRATIONS_DIR + file, 'utf8');
      const sha = createHash('sha256').update(body).digest('hex');
      if (done.has(file)) {
        if (done.get(file) !== sha) throw new Error(`Migration ${file} was changed after it was applied. Add a new migration instead.`);
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(body);
        await client.query('INSERT INTO schema_migration (name, sha256) VALUES ($1, $2)', [file, sha]);
        await client.query('COMMIT');
      } catch (e) { await client.query('ROLLBACK'); throw new Error(`Migration ${file} failed: ${(e as Error).message}`); }
      applied.push(file); log(`applied ${file}`);
    }
    return applied;
  } finally { await client.end(); }
}

/** Sets the app role's password (from the environment, never from a migration). */
export async function setAppPassword(ownerUrl: string, password: string): Promise<void> {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try { await client.query(`ALTER ROLE pahuna_app PASSWORD ${pg.escapeLiteral(password)}`); } finally { await client.end(); }
}
