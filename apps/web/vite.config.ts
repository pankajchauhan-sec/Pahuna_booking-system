import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * The service worker (S17, pwa/sw.js) is written to dist/sw.js with a version taken from the built file names, so
 * every deploy that changes the app gets a fresh cache and the old one is deleted. Builds only (never in dev).
 */
function serviceWorker(): Plugin {
  return {
    name: 'pahuna-service-worker',
    apply: 'build',
    generateBundle(_options, bundle) {
      const version = createHash('sha256').update(Object.keys(bundle).sort().join('\n')).digest('hex').slice(0, 12);
      const source = readFileSync(fileURLToPath(new URL('./pwa/sw.js', import.meta.url)), 'utf8').replace('__PAHUNA_SW_VERSION__', version);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

/**
 * Dev: open http://pineridge.localhost:5173 (any demo site). /api goes to the API on :3000 with the same Host header,
 * so the API knows which property it is. Production: the API server itself serves dist/ (apps/api/src/web.ts).
 */
export default defineConfig({
  plugins: [react(), tailwindcss(), serviceWorker()],
  server: {
    host: true,
    allowedHosts: ['.localhost'],
    proxy: { '/api': { target: 'http://127.0.0.1:3000', rewrite: p => p.replace(/^\/api/, '') } },
  },
  build: { target: 'es2022', sourcemap: false },
  test: { environment: 'jsdom' },
});
