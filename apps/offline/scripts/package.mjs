#!/usr/bin/env node
/**
 * Builds the Windows release of the offline edition:
 *
 *   apps/offline/release/Pahuna/
 *     pahuna.exe        Node + the whole app in one file (a Node single executable application), keys baked in
 *     pgsql/            PostgreSQL 16 programs
 *     native/argon2.node  password hashing
 *     migrations/       database schema
 *     web/              the app's screens (apps/web build), served at http://localhost:8080
 *     pahuna.ico        Pahuna's icon (shortcuts, Apps & features); pahuna.exe carries it too
 *     manifest.json     SHA-256 of every file above, signed with Cynatech's release key; pahuna.exe checks it at start
 *   apps/offline/release/Pahuna-Setup-<version>.exe   when Inno Setup (ISCC.exe) is installed. It carries Microsoft's
 *     Visual C++ runtime (PostgreSQL needs it) and installs it only on a PC that doesn't have it yet.
 *
 * Run on the Windows build PC after `pnpm build`:
 *   PAHUNA_LICENCE_PUBLIC_KEY_FILE=licence.pem.pub   public half of the cloud's licence key (the private half stays on the cloud)
 *   PAHUNA_RELEASE_KEY_FILE=release.pem              release signing key (only on the build PC)
 *   PAHUNA_BUILD_CLOUD_URL=http://…              optional: the cloud this build talks to (default https://api.cynatech.in), for preview builds
 *   PAHUNA_SIGN_PFX=cynatech.pfx PAHUNA_SIGN_PASSWORD=…   optional until D-32: code-signs pahuna.exe and the installer
 *   node scripts/package.mjs
 */
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifestHash, signManifest } from '../dist/integrity.js';
import { signUpdate } from '../dist/update.js';

const here = dirname(fileURLToPath(import.meta.url)), app = join(here, '..');
const out = join(app, 'release'), dir = join(out, 'Pahuna'), work = join(app, 'build', 'package');
const version = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8')).version;
const need = name => process.env[name] || fail(`Set ${name}. See the top of scripts/package.mjs.`);
function fail(m) { console.error(m); process.exit(1); }

if (process.platform !== 'win32') fail('The offline release is built on Windows (it bundles the Windows PostgreSQL and node.exe).');
if (!existsSync(join(app, 'dist', 'cli.js'))) fail('Run `pnpm build` first.');
const webDist = join(app, '..', 'web', 'dist');
if (!existsSync(join(webDist, 'index.html'))) fail('Build the web app first (`pnpm build` builds it too).');
const licencePub = createPublicKey(readFileSync(need('PAHUNA_LICENCE_PUBLIC_KEY_FILE'))).export({ type: 'spki', format: 'pem' }).toString();
const releaseKey = readFileSync(need('PAHUNA_RELEASE_KEY_FILE'), 'utf8');
const releasePub = createPublicKey(createPrivateKey(releaseKey)).export({ type: 'spki', format: 'pem' }).toString();

// Release folders are build output; only ever cleared inside apps/offline.
for (const d of [dir, work]) { if (!d.startsWith(app)) fail(`refusing to clear ${d}`); rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true }); }

// 1. One JavaScript file. Native parts (PostgreSQL, argon2) are loaded from beside pahuna.exe, never from anywhere else.
const banner = [
  "var __pahunaDir = require('node:path').dirname(process.execPath);",
  "var require = require('node:module').createRequire(process.execPath);",
  "var __pahunaMetaUrl = require('node:url').pathToFileURL(process.execPath).href;",
  "globalThis.PAHUNA_MIGRATIONS_DIR = require('node:path').join(__pahunaDir, 'migrations') + require('node:path').sep;",
  "process.env.NAPI_RS_NATIVE_LIBRARY_PATH = require('node:path').join(__pahunaDir, 'native', 'argon2.node');",
].join('\n');
const postgresBinaries = {
  name: 'postgres-binaries',
  setup(b) {
    b.onResolve({ filter: /^@embedded-postgres\// }, () => ({ path: 'pgsql', namespace: 'pahuna' }));
    // The Windows binaries have no symlinks (pg-symlinks.json is empty), so the check that loads a script from disk is skipped.
    b.onResolve({ filter: /^\.\/symlinks\.js$/ }, a => (a.importer.includes('embedded-postgres') ? { path: 'symlinks', namespace: 'pahuna' } : undefined));
    b.onLoad({ filter: /.*/, namespace: 'pahuna' }, a => ({
      loader: 'js',
      contents: a.path === 'symlinks' ? 'module.exports = { ensureSymlinks: async () => {} };'
        : "const { join } = require('node:path'); const bin = join(__pahunaDir, 'pgsql', 'bin');\n"
        + "module.exports = { pg_ctl: join(bin, 'pg_ctl.exe'), initdb: join(bin, 'initdb.exe'), postgres: join(bin, 'postgres.exe') };",
    }));
  },
};
const bundle = join(work, 'pahuna.cjs');
const r = await build({
  entryPoints: [join(app, 'dist', 'cli.js')], outfile: bundle, bundle: true, platform: 'node', format: 'cjs', target: 'node22',
  banner: { js: banner }, plugins: [postgresBinaries], logLevel: 'warning', legalComments: 'none',
  define: {
    'import.meta.url': '__pahunaMetaUrl',
    __PAHUNA_LICENCE_PUBLIC_KEY__: JSON.stringify(licencePub),
    __PAHUNA_RELEASE_PUBLIC_KEY__: JSON.stringify(releasePub),
    __PAHUNA_CLOUD_URL__: JSON.stringify(process.env.PAHUNA_BUILD_CLOUD_URL ?? ''),
  },
  // Optional parts of NestJS, pg and argon2 that Pahuna doesn't use; they stay unresolved and are skipped at run time.
  external: ['@nestjs/microservices', '@nestjs/microservices/*', '@nestjs/websockets', '@nestjs/websockets/*', 'class-transformer',
    'class-transformer/*', 'class-validator', '@fastify/static', '@fastify/view', 'pg-native', '@node-rs/argon2-*', '@nestjs/platform-express'],
});
if (r.errors.length) fail('Bundling failed.');

// 2. pahuna.exe = node.exe + the bundle (https://nodejs.org/api/single-executable-applications.html).
writeFileSync(join(work, 'sea.json'), JSON.stringify({ main: bundle, output: join(work, 'sea.blob'), disableExperimentalSEAWarning: true }));
execFileSync(process.execPath, ['--experimental-sea-config', join(work, 'sea.json')], { stdio: 'inherit' });
const exe = join(dir, 'pahuna.exe');
copyFileSync(process.execPath, exe);
const signtool = findSigntool();
if (signtool) execFileSync(signtool, ['remove', '/s', exe], { stdio: 'ignore' }); // node.exe's own signature would be invalid after injection
// Pahuna's icon and name on the program (Explorer, Task Manager, shortcuts), set before the app is injected.
const icon = join(app, 'installer', 'pahuna.ico');
const rcedit = join(dirname(createRequire(import.meta.url).resolve('rcedit/package.json')), 'bin', 'rcedit-x64.exe');
execFileSync(rcedit, [exe, '--set-icon', icon, '--set-file-version', version, '--set-product-version', version,
  '--set-version-string', 'ProductName', 'Pahuna', '--set-version-string', 'FileDescription', 'Pahuna',
  '--set-version-string', 'CompanyName', 'Cynatech', '--set-version-string', 'LegalCopyright', `© ${new Date().getFullYear()} Cynatech`,
  '--set-version-string', 'OriginalFilename', 'pahuna.exe', '--set-version-string', 'InternalName', 'pahuna'], { stdio: 'inherit' });
const postject = join(dirname(createRequire(import.meta.url).resolve('postject/package.json')), 'dist', 'cli.js');
execFileSync(process.execPath, [postject, exe, 'NODE_SEA_BLOB', join(work, 'sea.blob'), '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2', '--overwrite'], { stdio: 'inherit' });
codeSign(exe);

// 3. The native parts and the schema.
const pnpmStore = join(app, '..', '..', 'node_modules', '.pnpm');
const pkgDir = prefix => { const d = readdirSync(pnpmStore).find(n => n.startsWith(prefix)) ?? fail(`missing ${prefix} in node_modules`); return join(pnpmStore, d, 'node_modules'); };
cpSync(join(pkgDir('@embedded-postgres+windows-x64@'), '@embedded-postgres', 'windows-x64', 'native'), join(dir, 'pgsql'), { recursive: true });
mkdirSync(join(dir, 'native'));
copyFileSync(join(pkgDir('@node-rs+argon2-win32-x64-msvc@'), '@node-rs', 'argon2-win32-x64-msvc', 'argon2.win32-x64-msvc.node'), join(dir, 'native', 'argon2.node'));
cpSync(join(app, '..', '..', 'packages', 'db', 'migrations'), join(dir, 'migrations'), { recursive: true, filter: f => !f.endsWith('.md') });
cpSync(webDist, join(dir, 'web'), { recursive: true });
copyFileSync(icon, join(dir, 'pahuna.ico'));
// What the shortcut opens first: it waits for Pahuna to start, then opens it (installer/pahuna.iss).
copyFileSync(join(app, 'installer', 'starting.html'), join(dir, 'starting.html'));

// 4. The signed list of every file, made last so it covers the code-signed exe.
const manifest = await signManifest(dir, version, releaseKey);
writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 1));
console.log(`Packaged Pahuna ${version}: ${Object.keys(manifest.payload.files).length} files in ${dir}`);
console.log(`Build fingerprint for Pahuna Admin → Releases (version ${version}): ${manifestHash(manifest.payload)}`);

// 5. The installer, when Inno Setup is installed.
// winget installs it per user, under %LOCALAPPDATA%\Programs.
const iscc = [process.env.ISCC, 'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe', 'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
  join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Inno Setup 6', 'ISCC.exe')].find(p => p && existsSync(p));
if (iscc) {
  execFileSync(iscc, [`/DVersion=${version}`, `/DSource=${dir}`, `/DRedist=${vcRedist()}`, `/O${out}`, join(app, 'installer', 'pahuna.iss')], { stdio: 'inherit' });
  codeSign(join(out, `Pahuna-Setup-${version}.exe`));
  // 6. The USB update: the same installer plus a signed description (pahuna-local update E:\ checks it before running).
  const update = await signUpdate(join(out, `Pahuna-Setup-${version}.exe`), version, releaseKey);
  writeFileSync(join(out, 'pahuna-update.json'), JSON.stringify(update, null, 1));
  console.log(`USB update: copy Pahuna-Setup-${version}.exe and pahuna-update.json to the root of a USB drive.`);
} else console.log('Inno Setup not found, so no Setup.exe this time (https://jrsoftware.org/isinfo.php, or set ISCC).');
if (!process.env.PAHUNA_SIGN_PFX) console.log('Not code-signed (D-32): Windows will say "unknown publisher".');

/**
 * Microsoft's Visual C++ 2015-2022 runtime (x64): PostgreSQL's programs need it, and a fresh Windows often lacks it.
 * Downloaded once into build/cache from Microsoft's permanent link, and used only if Windows confirms Microsoft signed it.
 */
function vcRedist() {
  const cache = join(app, 'build', 'cache'), file = join(cache, 'vc_redist.x64.exe');
  mkdirSync(cache, { recursive: true });
  if (!existsSync(file)) {
    console.log('Downloading the Microsoft Visual C++ runtime (once)…');
    execFileSync('powershell.exe', ['-NoProfile', '-Command', `$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -UseBasicParsing -Uri 'https://aka.ms/vs/17/release/vc_redist.x64.exe' -OutFile '${file}'`], { stdio: 'inherit' });
  }
  const sig = execFileSync('powershell.exe', ['-NoProfile', '-Command', `$s = Get-AuthenticodeSignature '${file}'; "$($s.Status)|$($s.SignerCertificate.Subject)"`]).toString().trim();
  if (!/^Valid\|.*O=Microsoft Corporation/.test(sig)) { rmSync(file, { force: true }); fail(`The Visual C++ runtime download is not signed by Microsoft (${sig}). Try again.`); }
  return file;
}

function findSigntool() {
  if (process.env.SIGNTOOL && existsSync(process.env.SIGNTOOL)) return process.env.SIGNTOOL;
  const kits = 'C:\\Program Files (x86)\\Windows Kits\\10\\bin';
  if (!existsSync(kits)) return null;
  const v = readdirSync(kits).filter(n => /^10\./.test(n)).sort().reverse().find(n => existsSync(join(kits, n, 'x64', 'signtool.exe')));
  return v ? join(kits, v, 'x64', 'signtool.exe') : null;
}
function codeSign(file) {
  if (!process.env.PAHUNA_SIGN_PFX) return;
  const st = signtool ?? fail('PAHUNA_SIGN_PFX is set but signtool.exe was not found (install the Windows SDK or set SIGNTOOL).');
  execFileSync(st, ['sign', '/f', process.env.PAHUNA_SIGN_PFX, '/p', need('PAHUNA_SIGN_PASSWORD'), '/fd', 'sha256',
    '/tr', 'http://timestamp.digicert.com', '/td', 'sha256', '/d', 'Pahuna by Cynatech', file], { stdio: 'inherit' });
}
