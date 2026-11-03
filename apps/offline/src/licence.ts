/**
 * The licence file is signed by Cynatech's private key (cloud) and checked here with the public key that ships inside
 * the installer. Editing licence.json (e.g. extending the trial) breaks the signature; copying it to another PC fails
 * the device check.
 */
import { canonicalJson, licenceState, type LicencePayload, type LicenceState } from '@pahuna/domain';
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { arch, cpus, hostname, platform, totalmem } from 'node:os';

export interface LicenceFile { payload: LicencePayload; signature: string }

declare const __PAHUNA_LICENCE_PUBLIC_KEY__: string | undefined;
/**
 * Cynatech's licence-signing public key, baked into pahuna.exe by the packaging script. Generate the pair once with
 * `pahuna-local make-keys` and keep the private key only on the cloud server.
 */
export const EMBEDDED_PUBLIC_KEY = typeof __PAHUNA_LICENCE_PUBLIC_KEY__ === 'string' ? __PAHUNA_LICENCE_PUBLIC_KEY__ : '';

/**
 * A packaged build trusts only the key baked into it, so nobody can point it at their own key and sign their own
 * licence. Unpackaged (development, tests) the key comes from PAHUNA_LICENCE_PUBLIC_KEY.
 */
export function publicKey(override?: string): string {
  const k = EMBEDDED_PUBLIC_KEY || (override ?? process.env.PAHUNA_LICENCE_PUBLIC_KEY ?? '');
  if (!k) throw new Error('This build has no licence public key. Set PAHUNA_LICENCE_PUBLIC_KEY, or build with scripts/package.mjs.');
  return k.replace(/\\n/g, '\n');
}

export function verifyLicence(file: LicenceFile, publicKeyPem: string): boolean {
  try { return verify(null, Buffer.from(canonicalJson(file.payload)), createPublicKey(publicKeyPem), Buffer.from(file.signature, 'base64')); }
  catch { return false; }
}

export type LicenceCheck = { ok: true; payload: LicencePayload; state: LicenceState } | { ok: false; reason: 'missing' | 'tampered' | 'other_device' };

export function checkLicence(path: string, publicKeyPem: string, fingerprint: string, now = new Date()): LicenceCheck {
  if (!existsSync(path)) return { ok: false, reason: 'missing' };
  const file = JSON.parse(readFileSync(path, 'utf8')) as LicenceFile;
  if (!verifyLicence(file, publicKeyPem)) return { ok: false, reason: 'tampered' };
  if (file.payload.device !== fingerprint) return { ok: false, reason: 'other_device' };
  return { ok: true, payload: file.payload, state: licenceState(file.payload, now) };
}

/** Stable per-computer id: Windows MachineGuid (or /etc/machine-id) plus hardware facts, hashed. Nothing personal leaves the PC. */
export function deviceFingerprint(): string {
  let machineId = '';
  try {
    if (platform() === 'win32') machineId = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { encoding: 'utf8' }).match(/MachineGuid\s+REG_SZ\s+(\S+)/)?.[1] ?? '';
    else if (existsSync('/etc/machine-id')) machineId = readFileSync('/etc/machine-id', 'utf8').trim();
  } catch { /* fall back to hardware facts only */ }
  return createHash('sha256').update([machineId, hostname(), platform(), arch(), cpus()[0]?.model ?? '', String(totalmem())].join('|')).digest('hex');
}
