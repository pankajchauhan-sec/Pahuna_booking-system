import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

/**
 * Dev: open http://pineridge.localhost:5173 (any demo site). /api goes to the API on :3000 with the same Host header,
 * so the API knows which property it is. Production: the API server itself serves dist/ (apps/api/src/web.ts).
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    allowedHosts: ['.localhost'],
    proxy: { '/api': { target: 'http://127.0.0.1:3000', rewrite: p => p.replace(/^\/api/, '') } },
  },
  build: { target: 'es2022', sourcemap: false },
  test: { environment: 'jsdom' },
});
