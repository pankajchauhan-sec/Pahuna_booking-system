/** The installed program checks itself against Cynatech's signed list of files (manifest.json). */
import { generateKeyPairSync } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { checkInstall, signManifest } from '../src/index.js';

const pair = () => { const k = generateKeyPairSync('ed25519'); return { priv: k.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), pub: k.publicKey.export({ type: 'spki', format: 'pem' }).toString() }; };
const cynatech = pair();
let dir: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'pahuna-install-'));
  mkdirSync(join(dir, 'migrations')); mkdirSync(join(dir, 'pgsql', 'bin'), { recursive: true });
  writeFileSync(join(dir, 'pahuna.exe'), 'program');
  writeFileSync(join(dir, 'pgsql', 'bin', 'postgres.exe'), 'database');
  writeFileSync(join(dir, 'migrations', '0001_foundation.sql'), 'CREATE TABLE property ();');
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(await signManifest(dir, '1.2.3', cynatech.priv)));
});

describe('install self-check', () => {
  it('a genuine install passes', async () => {
    expect(await checkInstall(dir, cynatech.pub)).toEqual({ ok: true, version: '1.2.3', files: 3, manifestHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });
  it('a patched program file is caught', async () => {
    appendFileSync(join(dir, 'pahuna.exe'), '!');
    expect(await checkInstall(dir, cynatech.pub)).toEqual({ ok: false, reason: 'file_changed', file: 'pahuna.exe' });
  });
  it('an extra migration dropped in (e.g. to unlock a plan) is caught', async () => {
    writeFileSync(join(dir, 'migrations', '0099_free.sql'), "UPDATE property SET plan = 'both';");
    expect(await checkInstall(dir, cynatech.pub)).toEqual({ ok: false, reason: 'file_added', file: 'migrations/0099_free.sql' });
  });
  it('a deleted file is caught', async () => {
    rmSync(join(dir, 'pgsql', 'bin', 'postgres.exe'));
    expect(await checkInstall(dir, cynatech.pub)).toMatchObject({ ok: false, reason: 'file_missing', file: 'pgsql/bin/postgres.exe' });
  });
  it('editing the list to match is caught (signature)', async () => {
    appendFileSync(join(dir, 'pahuna.exe'), '!');
    const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
    m.payload.files['pahuna.exe'] = 'f'.repeat(64);
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(m));
    expect(await checkInstall(dir, cynatech.pub)).toEqual({ ok: false, reason: 'manifest_tampered' });
  });
  it('a list re-signed with someone else’s key is refused', async () => {
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(await signManifest(dir, '9.9.9', pair().priv)));
    expect((await checkInstall(dir, cynatech.pub)).ok).toBe(false);
  });
  it('the uninstaller that setup adds afterwards is allowed; a missing list is not', async () => {
    writeFileSync(join(dir, 'unins000.exe'), 'x'); writeFileSync(join(dir, 'unins000.dat'), 'x');
    expect((await checkInstall(dir, cynatech.pub)).ok).toBe(true);
    rmSync(join(dir, 'manifest.json'));
    expect(await checkInstall(dir, cynatech.pub)).toEqual({ ok: false, reason: 'no_manifest' });
  });
});

describe('licence key in a packaged build', () => {
  it('unpackaged, the key comes from the environment (development and tests only)', async () => {
    const { publicKey } = await import('../src/licence.js');
    expect(publicKey('KEY-FROM-TEST')).toBe('KEY-FROM-TEST');
  });
});
