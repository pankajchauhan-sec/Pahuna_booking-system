/**
 * The same server hands out the web app (apps/web build) and the API, on one address:
 *   /api/...   → the API routes (the prefix is removed before routing)
 *   /licence/..., /sync/... → the API too: the offline PCs call these without /api
 *   anything else → a file from the web build, or index.html so the app's own pages (/desk, /admin/staff) load on refresh
 * Used by the offline edition (localhost:8080 and phones on the Wi-Fi) and by the cloud container (WEB_ROOT).
 */
import type { FastifyInstance } from 'fastify';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';

const WEB = '/__web';
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
};
/** Only our own files, fonts included (the offline edition has no internet). */
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

/**
 * The offline PCs (apps/offline: activate.ts, renew.ts, sync.ts) call the cloud at the root, without /api, so these go to
 * the API as they are. Without this, a PC's activation got "Cannot POST /licence/activate" from the cloud. No app page uses them.
 */
const DEVICE = ['/licence/', '/sync/'];
export const rewriteForWeb = (url: string) =>
  url === '/api' || url.startsWith('/api/') || url.startsWith('/api?') ? url.slice(4) || '/'
    : DEVICE.some(p => url.startsWith(p)) ? url : WEB + url;

export function serveWeb(fastify: FastifyInstance, webRoot: string): void {
  const root = normalize(webRoot + sep), index = join(root, 'index.html');
  fastify.get(`${WEB}/*`, (req, reply) => {
    const path = decodeURIComponent((req.params as { '*': string })['*'].split('?')[0] ?? '');
    const file = normalize(join(root, path));
    const found = file.startsWith(root) && existsSync(file) && statSync(file).isFile();
    const send = found ? file : index; // unknown paths are app pages: index.html, the app's router takes over
    // Built assets carry a content hash in their name, so they can be cached for good; index.html never is.
    reply.header('cache-control', found && path.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (send === index) reply.header('content-security-policy', CSP);
    reply.type(TYPES[extname(send)] ?? 'application/octet-stream');
    return reply.send(createReadStream(send));
  });
}
