/**
 * Updates from a USB drive, for hotels with little or no internet. Cynatech's build PC puts two files on the drive:
 *   PahunaSetup-<version>.exe     the normal installer (code-signed, D-32)
 *   pahuna-update.json            { payload: { product, version, file, sha256, size, builtAt }, signature }
 * signed with the same release key as the program's file list. `pahuna-local update E:\` checks the signature, the
 * file's hash and that the version is newer, then runs the installer silently: it stops Pahuna, replaces the program
 * and starts it again. The hotel's data is not touched. A drive with anything else on it is refused.
 */
import { canonicalJson } from '@pahuna/domain';
import { spawn } from 'node:child_process';
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { OfflineError } from './errors.js';
import { sha256File } from './integrity.js';

export interface UpdatePayload { product: 'pahuna-offline'; version: string; file: string; sha256: string; size: number; builtAt: string }
export interface UpdateFile { payload: UpdatePayload; signature: string }
export const UPDATE_FILE = 'pahuna-update.json';

/** 1.10.0 > 1.9.3; a pre-release tag ("-beta") counts as older than the release. */
export function newerVersion(a: string, b: string): boolean {
  const parse = (v: string) => { const [core = '', pre] = v.split('-'); return { n: core.split('.').map(x => Number(x) || 0), pre: pre ?? null }; };
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) if ((x.n[i] ?? 0) !== (y.n[i] ?? 0)) return (x.n[i] ?? 0) > (y.n[i] ?? 0);
  return x.pre === null && y.pre !== null;
}

/** Build PC only: describe and sign an installer for the USB drive. */
export async function signUpdate(installer: string, version: string, privateKeyPem: string, builtAt = new Date()): Promise<UpdateFile> {
  const payload: UpdatePayload = { product: 'pahuna-offline', version, file: basename(installer), sha256: await sha256File(installer), size: statSync(installer).size, builtAt: builtAt.toISOString() };
  return { payload, signature: sign(null, Buffer.from(canonicalJson(payload)), createPrivateKey(privateKeyPem)).toString('base64') };
}

/** Everything is checked before anything runs. Returns the installer to run. */
export async function checkUpdate(dir: string, publicKeyPem: string, installedVersion: string): Promise<{ installer: string; version: string }> {
  const path = join(dir, UPDATE_FILE);
  if (!existsSync(path)) throw new OfflineError('no_update', `No Pahuna update found in ${dir}. The drive needs ${UPDATE_FILE} and the installer from Cynatech.`);
  let u: UpdateFile;
  try { u = JSON.parse(readFileSync(path, 'utf8')) as UpdateFile; } catch { throw notGenuine(); }
  const p = verifyUpdateFile(u, publicKeyPem);
  const installer = join(dir, p.file);
  if (!existsSync(installer) || statSync(installer).size !== p.size || await sha256File(installer) !== p.sha256)
    throw new OfflineError('update_damaged', 'The installer on the drive is damaged or was changed. Copy it again from Cynatech.');
  if (!newerVersion(p.version, installedVersion)) throw new OfflineError('update_not_newer', `Pahuna ${installedVersion} is installed; this drive has ${p.version}. Nothing to do.`);
  return { installer, version: p.version };
}

const notGenuine = () => new OfflineError('update_not_genuine', 'This update is not signed by Cynatech. Do not install it; call Cynatech.');

/** Cynatech's release signature and the product; shared by the USB update and the online update (online-update.ts). */
export function verifyUpdateFile(u: UpdateFile, publicKeyPem: string): UpdatePayload {
  try {
    if (!u || typeof u.signature !== 'string' || !u.payload) throw new Error();
    if (!verify(null, Buffer.from(canonicalJson(u.payload)), createPublicKey(publicKeyPem), Buffer.from(u.signature, 'base64'))) throw new Error();
  } catch { throw notGenuine(); }
  const p = u.payload;
  if (p.product !== 'pahuna-offline' || basename(p.file) !== p.file || !/^[\w.-]+\.exe$/i.test(p.file) || !/^[0-9a-f]{64}$/.test(p.sha256) || !(p.size > 0))
    throw new OfflineError('update_not_genuine', 'This update is not for the Pahuna offline edition.');
  return p;
}

/** Windows: Inno Setup's silent mode stops the service, replaces the program and starts it again. */
export function runInstaller(installer: string): void {
  if (process.platform !== 'win32') throw new OfflineError('windows_only', 'Updates install on Windows only.');
  spawn(installer, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/CLOSEAPPLICATIONS'], { detached: true, stdio: 'ignore' }).unref();
}
