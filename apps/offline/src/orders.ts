/**
 * Online orders on the offline PC (add-on, D-124). Customers order on the cloud (the PC can't be reached from the
 * internet), so while online orders are on and the internet is there, this PC asks the cloud every 15 seconds:
 * "here are the orders I now have (ack) and what happened to them (updates); anything new?" New orders are stored
 * here and appear on the restaurant's screen at once. Signed with the device key, like the sync.
 *
 * Safe to repeat: an order already here is skipped; the cloud only moves a status forward. Without internet the
 * counter carries on as usual; orders wait on the cloud, and the order page says "closed" after 3 minutes of silence,
 * so nobody orders into a switched-off computer.
 */
import { canonicalJson, type OnlineRelayRequest, type OnlineRelayUpdate, type OnlineStatus } from '@pahuna/domain';
import { createPrivateKey, randomBytes, sign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dbClient } from './db-client.js';
import { netProblem, OfflineError } from './errors.js';
import { loadSettings, paths } from './home.js';

export interface RelayOptions { ownerUrl: string; home: string; fingerprint: string; cloudUrl?: string; now?: () => Date }
export interface RelayResult { on: boolean; fetched: number; sent: number }

interface CloudOrder {
  id: string; ref: number; name: string; phone: string; company: string; building: string; floor: string; wanted: string; note: string; pay: string;
  items: unknown[]; subtotal_paise: string; delivery_paise: string; total_paise: string; token: string; created_at: string;
}

export async function relayOrders(o: RelayOptions): Promise<RelayResult> {
  const s = loadSettings(o.home), p = paths(o.home), cloudUrl = o.cloudUrl ?? s.cloudUrl, propertyId = s.propertyId;
  if (!existsSync(p.deviceKey) || !cloudUrl || !propertyId) throw new OfflineError('not_activated', 'This computer is not activated yet.');
  const c = dbClient(o.ownerUrl);
  await c.connect();
  try {
    const on = (await c.query<{ on: boolean }>('SELECT online_orders AS on FROM property WHERE id = $1', [propertyId])).rows[0]?.on ?? false;
    if (!on) return { on: false, fetched: 0, sent: 0 };
    const ack = (await c.query<{ id: string }>("SELECT id FROM online_order WHERE pulled_at IS NULL AND created_at > now() - interval '3 days' LIMIT 200")).rows.map(r => r.id);
    const due = (await c.query<{ id: string; status: OnlineStatus; eta_min: number | null; reason: string | null; updated_at: Date }>(
      'SELECT id, status, eta_min, reason, updated_at FROM online_order WHERE relay_due ORDER BY updated_at LIMIT 200')).rows;
    const updates: OnlineRelayUpdate[] = due.map(d => ({ id: d.id, status: d.status, etaMin: d.eta_min, reason: d.reason, at: d.updated_at.toISOString() }));
    const request: OnlineRelayRequest = { v: 1, propertyId, fingerprint: o.fingerprint, nonce: randomBytes(18).toString('base64url'), at: (o.now?.() ?? new Date()).toISOString(), ack, updates };
    const signature = sign(null, Buffer.from(canonicalJson(request)), createPrivateKey(readFileSync(p.deviceKey, 'utf8'))).toString('base64');
    let res: Response;
    try {
      res = await fetch(new URL('/sync/orders', cloudUrl), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ request, signature }), signal: AbortSignal.timeout(20_000) });
    } catch (e) { throw Object.assign(new OfflineError('no_internet', `No internet right now (${netProblem(e)}).`), { why: netProblem(e) }); }
    const body = await res.json().catch(() => ({})) as { on?: boolean; orderUrl?: string; orders?: CloudOrder[]; code?: string; message?: string };
    if (!res.ok || !Array.isArray(body.orders)) throw new OfflineError(body.code ?? 'relay_failed', body.message ?? `The cloud answered ${res.status}.`);

    await c.query('BEGIN');
    try {
      await c.query("SELECT set_config('pahuna.relay_in', 'on', true)");
      if (ack.length) await c.query('UPDATE online_order SET pulled_at = now() WHERE id = ANY($1::uuid[])', [ack]);
      // Sent: no longer due, unless it changed again while we were asking.
      for (const d of due) await c.query('UPDATE online_order SET relay_due = false WHERE id = $1 AND updated_at = $2', [d.id, d.updated_at]);
      let fetched = 0;
      for (const x of body.orders) {
        const r = await c.query(`INSERT INTO online_order (id, property_id, ref, name, phone, company, building, floor, wanted, note, pay, items, subtotal_paise, delivery_paise, total_paise, token, created_at)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15, $16, $17) ON CONFLICT (id) DO NOTHING`,
          [x.id, propertyId, x.ref, x.name, x.phone, x.company, x.building, x.floor, x.wanted, x.note, x.pay, JSON.stringify(x.items), x.subtotal_paise, x.delivery_paise, x.total_paise, x.token, x.created_at]);
        fetched += r.rowCount ?? 0;
      }
      if (typeof body.orderUrl === 'string' && /^https?:\/\//.test(body.orderUrl))
        await c.query(`INSERT INTO online_relay (property_id, seen_at, order_url) VALUES ($1, now(), $2)
          ON CONFLICT (property_id) DO UPDATE SET seen_at = now(), order_url = excluded.order_url`, [propertyId, body.orderUrl.slice(0, 200)]);
      // Open screens re-read their orders (the live stream, apps/api/src/live.ts): a new order rings within a second.
      if (fetched) await c.query("INSERT INTO outbox_event (property_id, topic, payload) VALUES ($1, 'online.changed', '{}'::jsonb)", [propertyId]);
      await c.query('COMMIT');
      return { on: body.on !== false, fetched, sent: updates.length };
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  } finally { await c.end(); }
}
