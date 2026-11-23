#!/usr/bin/env node
/**
 * Local preview of pahuna.cynatech.in, laid out the way Caddy serves it in production (infra/Caddyfile):
 *   /          apps/site
 *   /demo/     design/prototypes/v2 (open /demo/?tour for the public demo)
 *   /brand/    design/brand
 *   /api/...   forwarded to the API (API_URL, default http://127.0.0.1:3000) without the /api prefix
 * Usage: node apps/site/serve.mjs [port]
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const site = dirname(fileURLToPath(import.meta.url)), root = join(site, '..', '..');
const mounts = [['/demo/', join(root, 'design', 'prototypes', 'v2')], ['/brand/', join(root, 'design', 'brand')], ['/', site]];
const api = new URL(process.env.API_URL ?? 'http://127.0.0.1:3000');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.avif': 'image/avif', '.md': 'text/plain; charset=utf-8', '.ico': 'image/x-icon', '.wasm': 'application/wasm' };
const port = Number(process.argv[2] ?? 8090);

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  if (url.pathname.startsWith('/api/')) {
    const p = request({ host: api.hostname, port: api.port, method: req.method, path: url.pathname.slice(4) + url.search,
      headers: { ...req.headers, host: 'pahuna.cynatech.in', 'x-forwarded-for': req.socket.remoteAddress ?? '' } }, r => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
    p.on('error', () => { res.writeHead(502, { 'content-type': 'application/json' }); res.end('{"code":"no_api","message":"The API is not running."}'); });
    return void req.pipe(p);
  }
  const [prefix, dir] = mounts.find(([m]) => url.pathname.startsWith(m)) ?? mounts[2];
  let file = normalize(join(dir, decodeURIComponent(url.pathname.slice(prefix.length))));
  if (!file.startsWith(dir)) { res.writeHead(403); return void res.end(); }
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!existsSync(file)) { res.writeHead(404, { 'content-type': 'text/plain' }); return void res.end('Not found'); }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
}).listen(port, () => console.log(`pahuna.cynatech.in preview: http://localhost:${port}  (demo: /demo/?tour, API: ${api.origin})`));
