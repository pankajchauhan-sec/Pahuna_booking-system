import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { schema } from './schema.js';

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export function createDb(connectionString: string, max = 10): { db: Db; pool: pg.Pool } {
  const pool = new pg.Pool({ connectionString, max });
  // An idle connection that PostgreSQL closes (a restart, a deploy, a restore) is reported here. Without a listener
  // Node treats it as an uncaught exception and the whole API stops; the pool already drops that connection and opens
  // a fresh one for the next query, so a warning is all that is needed.
  pool.on('error', e => console.warn(`pahuna: an idle database connection closed (${(e as { code?: string }).code ?? e.message}); the next query opens a new one`));
  return { db: drizzle(pool, { schema }), pool };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs `fn` in a transaction scoped to one property. Row-level security then hides every other property's rows,
 * so even a buggy query cannot read or write another hotel's data.
 */
export async function withTenant<T>(db: Db, propertyId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!UUID_RE.test(propertyId)) throw new Error('withTenant needs a property id');
  return db.transaction(async tx => {
    await tx.execute(sql`select set_config('app.property_id', ${propertyId}, true)`);
    return fn(tx);
  });
}

export interface ResolvedProperty {
  id: string; slug: string; name: string; city: string; logo_url: string | null; plan: 'rooms' | 'rest' | 'both';
  status: 'trial' | 'active' | 'suspended'; trial_ends_at: Date | null; valid_until: Date | null; mode: 'cloud' | 'local';
}

/** Web address → property, before any tenant context exists (SECURITY DEFINER function, public fields only). */
export async function resolveProperty(db: Db, slug: string): Promise<ResolvedProperty | null> {
  const r = await db.execute(sql`select * from resolve_property(${slug})`);
  const row = r.rows[0] as (Omit<ResolvedProperty, 'trial_ends_at' | 'valid_until'> & { trial_ends_at: string | Date | null; valid_until: string | Date | null }) | undefined;
  if (!row) return null;
  // Drizzle hands timestamps back as text; turn them into real Dates here so no caller compares a string with a Date.
  return { ...row, trial_ends_at: toDate(row.trial_ends_at), valid_until: toDate(row.valid_until) };
}

export function toDate(v: string | Date | null | undefined): Date | null {
  if (v == null) return null;
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) throw new Error(`Not a timestamp: ${String(v)}`);
  return d;
}

export interface AuditInput { actorId?: string | null; actorLabel: string; action: string; entity?: string; entityId?: string; data?: Record<string, unknown> }

/** Appends to the hash-chained audit log, inside the caller's tenant transaction. */
export async function audit(tx: Tx, e: AuditInput): Promise<void> {
  await tx.execute(sql`insert into audit_event (property_id, actor_id, actor_label, action, entity, entity_id, data)
    values (current_property_id(), ${e.actorId ?? null}, ${e.actorLabel}, ${e.action}, ${e.entity ?? null}, ${e.entityId ?? null}, ${JSON.stringify(e.data ?? {})}::jsonb)`);
}

/** Queues an event in the same transaction as the change it describes (transactional outbox). */
export async function emit(tx: Tx, topic: string, payload: Record<string, unknown>, deliverAt?: Date): Promise<void> {
  await tx.execute(sql`insert into outbox_event (property_id, topic, payload, deliver_at)
    values (current_property_id(), ${topic}, ${JSON.stringify(payload)}::jsonb, ${deliverAt ?? new Date()})`);
}
