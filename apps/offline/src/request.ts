/**
 * A Business details change asked for on this PC goes to Cynatech's cloud, signed with this PC's device key (as the
 * licence renewal is), and lands in the console's Requests inbox. When Cynatech applies it, the next sync sees the
 * changed licence and renews it, which brings the new details to this PC.
 */
import { canonicalJson, type PcIdentityRequest } from '@pahuna/domain';
import { createPrivateKey, randomBytes, sign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { OfflineError } from './errors.js';
import { loadSettings, paths } from './home.js';

export interface SendRequestOptions {
  home: string; fingerprint: string; cloudUrl?: string; now?: () => Date;
  by: string; changes: Record<string, string>; note?: string;
}

export async function sendIdentityRequest(o: SendRequestOptions): Promise<{ id: number }> {
  const p = paths(o.home), s = loadSettings(o.home);
  const cloudUrl = o.cloudUrl ?? s.cloudUrl, propertyId = s.propertyId;
  if (!existsSync(p.deviceKey) || !cloudUrl || !propertyId) throw new OfflineError('not_activated', 'This computer is not activated yet.');
  const request: PcIdentityRequest = {
    v: 1, propertyId, fingerprint: o.fingerprint, nonce: randomBytes(18).toString('base64url'), at: (o.now?.() ?? new Date()).toISOString(),
    by: o.by.slice(0, 80), changes: o.changes, ...(o.note ? { note: o.note } : {}),
  };
  const signature = sign(null, Buffer.from(canonicalJson(request)), createPrivateKey(readFileSync(p.deviceKey, 'utf8'))).toString('base64');
  const post = () => fetch(new URL('/licence/request', cloudUrl), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ request, signature }), signal: AbortSignal.timeout(30_000),
  });
  let res: Response;
  // One retry with the same nonce: if the first reply was lost, the cloud returns the request it already has.
  try { res = await post().catch(post); }
  catch { throw new OfflineError('no_internet', 'No internet right now.'); }
  const body = await res.json().catch(() => ({})) as { id?: number; code?: string; message?: string };
  if (!res.ok || typeof body.id !== 'number') throw new OfflineError(body.code ?? 'request_failed', body.message ?? `The cloud answered ${res.status}.`);
  return { id: body.id };
}
