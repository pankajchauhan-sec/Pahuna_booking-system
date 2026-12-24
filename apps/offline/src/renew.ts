/**
 * Licence renewal, whenever the PC is online (the licence lasts 60 days). The request is signed with this PC's device
 * key, carries any tampering reports, and gets back a fresh licence whose issue time is the cloud's real time, which
 * also corrects a wrong PC clock. A damaged licence.json is replaced by a genuine one.
 */
import { canonicalJson, type LicenceReport, type RenewalRequest } from '@pahuna/domain';
import { createPrivateKey, randomBytes, sign } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { netProblem, OfflineError } from './errors.js';
import { loadSettings, paths } from './home.js';
import { deviceFingerprint, verifyLicence, type LicenceFile } from './licence.js';
import { clearReports, readReports } from './reports.js';

export interface RenewOptions {
  home: string; publicKeyPem: string; cloudUrl?: string; fingerprint?: string; deviceName?: string;
  /** Newest audit entry id in the local database, when it is running. */
  auditSeq?: number | null;
  now?: () => Date;
  /** S10 (D-38): the installed build (version and the signed manifest's hash), so the cloud can spot unknown builds. */
  build?: { version: string; manifestHash: string | null };
}

export async function renew(o: RenewOptions): Promise<LicenceFile> {
  const p = paths(o.home), s = loadSettings(o.home);
  const cloudUrl = o.cloudUrl ?? s.cloudUrl, propertyId = s.propertyId;
  if (!existsSync(p.deviceKey) || !cloudUrl || !propertyId) throw new OfflineError('not_activated', 'This computer is not activated yet. Run: pahuna-local activate <your key>');
  const fingerprint = o.fingerprint ?? deviceFingerprint();
  const reports: LicenceReport[] = readReports(o.home);
  const request: RenewalRequest = {
    v: 1, propertyId, fingerprint, deviceName: (o.deviceName ?? hostname()).slice(0, 80), pcTime: (o.now?.() ?? new Date()).toISOString(),
    auditSeq: o.auditSeq ?? null, reports, nonce: randomBytes(18).toString('base64url'), ...(o.build ? { build: o.build } : {}),
  };
  const signature = sign(null, Buffer.from(canonicalJson(request)), createPrivateKey(readFileSync(p.deviceKey, 'utf8'))).toString('base64');

  let res: Response;
  try {
    res = await fetch(new URL('/licence/renew', cloudUrl), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ request, signature }), signal: AbortSignal.timeout(30_000),
    });
  } catch (e) { throw Object.assign(new OfflineError('no_internet', `Couldn't reach Cynatech's cloud (${netProblem(e)}); the licence will renew next time this computer is online.`), { why: netProblem(e) }); }
  const body = await res.json().catch(() => ({})) as { code?: string; message?: string; licence?: LicenceFile };
  if (!res.ok || !body.licence) throw new OfflineError(body.code ?? 'renewal_failed', body.message ?? `Renewal failed (${res.status}).`);
  const l = body.licence;
  if (!verifyLicence(l, o.publicKeyPem) || l.payload.device !== fingerprint || l.payload.propertyId !== propertyId || l.payload.nonce !== request.nonce)
    throw new OfflineError('bad_signature', 'The renewal reply could not be verified.');
  writeFileSync(p.licence, JSON.stringify(l, null, 2));
  if (reports.length) clearReports(o.home);
  return l;
}
