#!/usr/bin/env node
/**
 * Builds the web app's screens and packs them for a server whose CPU can't run the build tools (no AVX2: the
 * website's server, a 2012 Xeon). GitHub runs it for every push to main or staging (.github/workflows/screens.yml),
 * and deploy.sh downloads the result, so normally nobody runs it by hand. By hand (GitHub unreachable), on the
 * same commit as the server:
 *
 *   node infra/native/pack-web.mjs                 → dist/pahuna-web.tar.gz
 *   scp -P 2222 dist/pahuna-web.tar.gz pankaj@103.182.161.253:/tmp/
 *   (on the server)  infra/native/deploy.sh --web /tmp/pahuna-web.tar.gz
 *
 * The package holds web/ (the built screens), COMMIT, and SOURCE: git's hashes of everything the screens are built
 * from (apps/web, packages/domain, the lockfile). deploy.sh refuses the package if the server's checkout has other
 * sources, so a change elsewhere (the API, scripts) needs no new package.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

const commit = git(['rev-parse', 'HEAD']);
// Keep in step with deploy.sh, which computes the same line on the server.
const source = git(['rev-parse', 'HEAD:apps/web', 'HEAD:packages/domain', 'HEAD:pnpm-lock.yaml']).split(/\s+/).join(' ');
const changed = git(['status', '--porcelain', '--untracked-files=no', '--', 'apps/web', 'packages/domain', 'pnpm-lock.yaml']);
if (changed) {
  console.error(`The screens have changes that aren't committed:\n${changed}\nCommit and push them first: the server builds the API from git, and both must match.`);
  process.exit(1);
}

console.log(`Building the screens for ${commit.slice(0, 7)}…`);
run('npx', ['-y', 'pnpm@10.34.9', 'install', '--frozen-lockfile', '--filter', '@pahuna/web...']);
run('npx', ['-y', 'pnpm@10.34.9', '--filter', '@pahuna/web...', 'run', 'build']);
const built = join(root, 'apps/web/dist');
if (!existsSync(join(built, 'index.html'))) { console.error('The build has no index.html.'); process.exit(1); }

const stage = mkdtempSync(join(tmpdir(), 'pahuna-web-'));
try {
  cpSync(built, join(stage, 'web'), { recursive: true });
  writeFileSync(join(stage, 'COMMIT'), `${commit}\n`);
  writeFileSync(join(stage, 'SOURCE'), `${source}\n`);
  mkdirSync(join(root, 'dist'), { recursive: true });
  const out = join(root, 'dist/pahuna-web.tar.gz');
  // tar ships with Windows 10+ (System32) and every Linux; Git Bash's own tar would read "D:" as a remote host.
  // -C keeps the paths in the package relative (web/..., COMMIT).
  const winTar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  const tar = process.platform === 'win32' && existsSync(winTar) ? winTar : 'tar';
  execFileSync(tar, ['-czf', 'dist/pahuna-web.tar.gz', '-C', stage, 'web', 'COMMIT', 'SOURCE'], { cwd: root, stdio: 'inherit' });
  console.log(`\nReady: ${out}\nCommit: ${commit.slice(0, 7)}\n\nNext:\n  scp -P 2222 dist/pahuna-web.tar.gz pankaj@103.182.161.253:/tmp/\n  (on the server)  cd /opt/pahuna/app && infra/native/deploy.sh --web /tmp/pahuna-web.tar.gz`);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
