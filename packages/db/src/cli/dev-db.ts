/**
 * Local development database: PostgreSQL 16 in ./.pgdata (git-ignored) on port 54329, migrated, ready for the API.
 * Usage:  pnpm db:up      (leave it running; Ctrl+C stops it)
 * Passwords come from the environment; the defaults are for a developer laptop only.
 */
import { resolve } from 'node:path';
import { startEmbedded } from '../embedded.js';

const dir = resolve(process.env.PAHUNA_PGDATA ?? '../../.pgdata');
const db = await startEmbedded({
  dir, port: Number(process.env.PAHUNA_PGPORT ?? 54329), database: 'pahuna', persistent: true, quiet: true,
  ownerPassword: process.env.PAHUNA_DEV_OWNER_PASSWORD ?? 'dev-owner-only', appPassword: process.env.PAHUNA_DEV_APP_PASSWORD ?? 'dev-app-only',
});
console.log(`PostgreSQL 16 running (data: ${dir})\n  DATABASE_OWNER_URL=${db.ownerUrl}\n  DATABASE_URL=${db.appUrl}\nCtrl+C to stop.`);
const stop = async () => { await db.stop(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
