/**
 * Self-check of the installed program. The packaging script lists every file it ships (pahuna.exe, PostgreSQL,
 * migrations, the password-hashing library) with its SHA-256 in manifest.json and signs that list with Cynatech's
 * release key. At every start the installed copy is compared with the list: a patched pahuna.exe, a swapped DLL or an
 * extra migration dropped into the folder stops the app and is reported to Cynatech with the next renewal.
 *
 * What it can't do alone: someone who rewrites pahuna.exe can also rewrite this check. That is why the exe is
 * code-signed in Cynatech's name (D-32) and why the cloud still decides every renewal.
 */
import { canonicalJson } from '@pahuna/domain';
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

declare const __PAHUNA_RELEASE_PUBLIC_KEY__: string | undefined;
/** Cynatech's release-signing public key, baked into pahuna.exe by scripts/package.mjs (a different pair from the licence key). */
export const RELEASE_PUBLIC_KEY = typeof __PAHUNA_RELEASE_PUBLIC_KEY__ === 'string' ? __PAHUNA_RELEASE_PUBLIC_KEY__ : '';

export interface ManifestFile { product: 'pahuna-offline'; version: string; builtAt: string; files: Record<string, string> }
export interface Manifest { payload: ManifestFile; signature: string }

export type InstallCheck =
  | { ok: true; version: string; files: number; manifestHash: string }
  | { ok: false; reason: 'no_manifest' | 'manifest_tampered' | 'file_changed' | 'file_missing' | 'file_added'; file?: string };

/** The Windows uninstaller that Inno Setup writes next to the app after the manifest was made. */
const INSTALLER_OWN = /^unins\d{3}\.(exe|dat|msg)$/i;

export const sha256File = (path: string) => new Promise<string>((ok, fail) => {
  const h = createHash('sha256');
  createReadStream(path).on('data', d => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', fail);
});

/** Every file under dir, as forward-slash paths relative to it, except manifest.json itself. */
export function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, e.name);
      if (e.isDirectory()) walk(full);
      else out.push(relative(dir, full).split(sep).join('/'));
    }
  };
  walk(dir);
  return out.filter(f => f !== 'manifest.json').sort();
}

/**
 * S10 (D-38): the build's fingerprint, sent with every sync and renewal. Cynatech adds it to Pahuna Admin → Releases when
 * publishing the build (the packaging script prints it); any other hash raises an "unknown build" alert.
 */
export const manifestHash = (payload: ManifestFile) => createHash('sha256').update(canonicalJson(payload)).digest('hex');

/** Packaging only: hash everything in dir and sign the list with the release private key. */
export async function signManifest(dir: string, version: string, privateKeyPem: string, builtAt = new Date()): Promise<Manifest> {
  const files: Record<string, string> = {};
  for (const f of listFiles(dir)) files[f] = await sha256File(join(dir, f));
  const payload: ManifestFile = { product: 'pahuna-offline', version, builtAt: builtAt.toISOString(), files };
  return { payload, signature: sign(null, Buffer.from(canonicalJson(payload)), createPrivateKey(privateKeyPem)).toString('base64') };
}

export async function checkInstall(dir: string, publicKeyPem: string): Promise<InstallCheck> {
  const path = join(dir, 'manifest.json');
  if (!existsSync(path)) return { ok: false, reason: 'no_manifest' };
  let m: Manifest;
  try {
    m = JSON.parse(readFileSync(path, 'utf8')) as Manifest;
    if (!verify(null, Buffer.from(canonicalJson(m.payload)), createPublicKey(publicKeyPem), Buffer.from(m.signature, 'base64'))) throw new Error();
  } catch { return { ok: false, reason: 'manifest_tampered' }; }
  const listed = m.payload.files, present = new Set(listFiles(dir));
  for (const [f, hash] of Object.entries(listed)) {
    if (!present.has(f)) return { ok: false, reason: 'file_missing', file: f };
    if (await sha256File(join(dir, f)) !== hash) return { ok: false, reason: 'file_changed', file: f };
  }
  const extra = [...present].find(f => !(f in listed) && !INSTALLER_OWN.test(f));
  if (extra) return { ok: false, reason: 'file_added', file: extra };
  return { ok: true, version: m.payload.version, files: Object.keys(listed).length, manifestHash: manifestHash(m.payload) };
}

/** True inside pahuna.exe (a Node single executable application); false under plain `node` in development and tests. */
export async function isPackaged(): Promise<boolean> {
  try { return (await import('node:sea')).isSea(); } catch { return false; }
}
