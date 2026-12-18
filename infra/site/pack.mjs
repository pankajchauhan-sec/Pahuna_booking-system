#!/usr/bin/env node
/**
 * Makes the website package: only the product website, the clickable demo and the brand files, plus the installer.
 * No software code, no data, no secrets. Upload it to the Ubuntu server and run install.sh there (no Docker).
 *
 *   node infra/site/pack.mjs
 *   → dist/pahuna-website/            the folder (site/, demo/, brand/, install.sh, README.txt, VERSION)
 *   → dist/pahuna-website.tar.gz      the same, as one file to upload
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dist = join(root, 'dist'), out = join(dist, 'pahuna-website');
// dist/ is this script's own output folder (git-ignored); only its previous package is replaced.
if (existsSync(out)) rmSync(out, { recursive: true });
mkdirSync(out, { recursive: true });

// The site: pages, styles, script, images. Not the local preview server or the folder's notes.
const SITE_SKIP = new Set(['README.md', 'serve.mjs', 'build-pages.mjs', 'package.json', 'node_modules', 'footer.partial.html']);
cpSync(join(root, 'apps', 'site'), join(out, 'site'), { recursive: true, filter: src => !SITE_SKIP.has(basename(src)) });
cpSync(join(root, 'design', 'prototypes', 'v2'), join(out, 'demo'), { recursive: true });
cpSync(join(root, 'design', 'brand'), join(out, 'brand'), { recursive: true });
cpSync(join(root, 'infra', 'site', 'install.sh'), join(out, 'install.sh'));

let commit = 'unknown';
try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root }).toString().trim(); } catch { /* not a git checkout */ }
const version = `${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC, commit ${commit}`;
writeFileSync(join(out, 'VERSION'), version + '\n');
writeFileSync(join(out, 'README.txt'), readFileSync(join(root, 'infra', 'site', 'README.md'), 'utf8'));

const size = d => readdirSync(d).reduce((a, f) => { const p = join(d, f), s = statSync(p); return a + (s.isDirectory() ? size(p) : s.size); }, 0);

/**
 * The .tar.gz, written here rather than by a tar program: Windows' tar can't mark install.sh as runnable, and Git
 * Bash's tar reads "D:" as a network host. Plain ustar: folders 755, install.sh 755, every other file 644.
 */
function tarGz(dir, name) {
  const blocks = [];
  const header = (path, mode, size, type) => {
    const h = Buffer.alloc(512);
    let p = path, prefix = '';
    if (Buffer.byteLength(p) > 100) { const i = p.lastIndexOf('/', p.length - 1 - 0); prefix = p.slice(0, i); p = p.slice(i + 1); }
    if (Buffer.byteLength(p) > 100 || Buffer.byteLength(prefix) > 155) throw new Error(`path too long for tar: ${path}`);
    const put = (s, at, len) => h.write(s, at, len, 'utf8');
    const oct = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';
    put(p, 0, 100); put(oct(mode, 8), 100, 8); put(oct(0, 8), 108, 8); put(oct(0, 8), 116, 8);
    put(oct(size, 12), 124, 12); put(oct(Math.floor(Date.now() / 1000), 12), 136, 12);
    h.fill(' ', 148, 156); put(type, 156, 1); put('ustar\0', 257, 6); put('00', 263, 2); put(prefix, 345, 155);
    let sum = 0; for (const b of h) sum += b;
    put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
    return h;
  };
  const walk = (abs, rel) => {
    blocks.push(header(rel + '/', 0o755, 0, '5'));
    for (const f of readdirSync(abs).sort()) {
      const a = join(abs, f), r = `${rel}/${f}`;
      if (statSync(a).isDirectory()) { walk(a, r); continue; }
      const data = readFileSync(a);
      blocks.push(header(r, f.endsWith('.sh') ? 0o755 : 0o644, data.length, '0'), data, Buffer.alloc((512 - (data.length % 512)) % 512));
    }
  };
  walk(dir, name);
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks), { level: 9 });
}
const tgz = join(dist, 'pahuna-website.tar.gz');
writeFileSync(tgz, tarGz(out, 'pahuna-website'));
console.log(`Website package: ${out}  (${(size(out) / 1e6).toFixed(1)} MB)\nOne file to upload: ${tgz}  (${(statSync(tgz).size / 1e6).toFixed(1)} MB)\nVersion: ${version}`);
