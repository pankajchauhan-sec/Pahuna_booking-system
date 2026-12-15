/** One server for the web app and the API: /api/... is the API, everything else is the app (offline edition and cloud). */
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import type { FastifyInstance } from 'fastify';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance;
const host = 'pineridge.cynatech.in';

beforeAll(async () => {
  run = await startTestDatabase();
  await seedDemo(run.ownerUrl);
  const web = mkdtempSync(join(tmpdir(), 'pahuna-web-'));
  writeFileSync(join(web, 'index.html'), '<!doctype html><title>Pahuna</title>');
  mkdirSync(join(web, 'assets'));
  writeFileSync(join(web, 'assets', 'app-1a2b.js'), 'console.log(1)');
  writeFileSync(join(tmpdir(), 'secret.txt'), 'not for the web');
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }), { webRoot: web });
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
}, 180_000);
afterAll(async () => { await close?.(); await run?.stop(); });

const get = (url: string, headers: Record<string, string> = {}) => http.inject({ method: 'GET', url, headers: { host, ...headers } });

describe('web app and API on one address', () => {
  it('the API answers under /api', async () => {
    const r = await get('/api/auth/site');
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ name: 'Hotel Pine Ridge' });
  });
  it('app pages load index.html (so a refresh on /admin/staff works), with a strict content policy', async () => {
    for (const path of ['/', '/desk', '/admin/staff', '/invite']) {
      const r = await get(path);
      expect(r.statusCode).toBe(200);
      expect(r.body).toContain('<title>Pahuna</title>');
      expect(r.headers['content-security-policy']).toContain("default-src 'self'");
      expect(r.headers['cache-control']).toBe('no-cache');
    }
  });
  it('built assets are served and cached for good', async () => {
    const r = await get('/assets/app-1a2b.js');
    expect(r.body).toBe('console.log(1)');
    expect(r.headers['content-type']).toContain('text/javascript');
    expect(r.headers['cache-control']).toContain('immutable');
  });
  it('paths can’t climb out of the web folder', async () => {
    for (const path of ['/../secret.txt', '/%2e%2e/secret.txt', '/assets/..%2f..%2fsecret.txt']) expect((await get(path)).body).not.toContain('not for the web');
  });
  it('the old root API paths are app pages now (no API answers outside /api)', async () => {
    expect((await get('/auth/site')).body).toContain('<title>Pahuna</title>');
  });
  it('the offline PCs reach activation, renewal and sync without /api (they were refused with "Cannot POST")', async () => {
    for (const url of ['/licence/activate', '/licence/renew', '/sync/push', '/api/licence/activate']) {
      const r = await http.inject({ method: 'POST', url, headers: { host, 'content-type': 'application/json' }, payload: {} });
      expect(r.statusCode, url).not.toBe(404);
      expect(r.body, url).not.toContain('Cannot POST');
      expect(r.body, url).not.toContain('<title>Pahuna</title>');
    }
  });
});

describe('PIN switch list for a shared counter', () => {
  it('lists colleagues who have a PIN, never to people off the counter', async () => {
    const login = async (id: string) => {
      const r = await http.inject({ method: 'POST', url: '/api/auth/login', headers: { host, 'x-pahuna': '1', 'content-type': 'application/json' }, payload: { id, password: 'Pahuna@2026' } });
      return String(r.headers['set-cookie']).split(';')[0]!;
    };
    const owner = await get('/api/auth/counter', { cookie: await login('negi@pineridge.in') });
    const people = owner.json() as { name: string; role: string; current: boolean }[];
    expect(people.length).toBeGreaterThan(1);
    expect(people.find(p => p.current)?.role).toBe('owner');
    expect(people.every(p => ['owner', 'manager', 'frontdesk', 'captain'].includes(p.role))).toBe(true);
    expect(JSON.stringify(people)).not.toMatch(/pin_hash|mobile|password/);
    const hk = await get('/api/auth/counter', { cookie: await login('9837010004') });
    expect(hk.json()).toEqual([]);
    expect((await get('/api/auth/counter')).statusCode).toBe(401);
  });
});
