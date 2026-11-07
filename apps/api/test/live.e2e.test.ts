/**
 * Live updates end to end over a real socket: a change committed by one person reaches the other screens of the same
 * hotel in under a second, and never the screens of another hotel.
 */
import { seedDemo, startTestDatabase, type RunningDb } from '@pahuna/db/testing';
import type { FastifyInstance } from 'fastify';
import { request, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

let run: RunningDb, close: () => Promise<void>, http: FastifyInstance, base: string;
async function login(site: string, id: string) {
  const r = await http.inject({ method: 'POST', url: '/auth/login', headers: { host: `${site}.cynatech.in`, 'x-pahuna': '1' }, payload: { id, password: 'Pahuna@2026' } });
  return ([] as string[]).concat(r.headers['set-cookie'] ?? []).map(c => c.split(';')[0]!).find(c => c.startsWith('pahuna_sid='))!;
}
/** Opens a stream and collects what arrives (node:http, because fetch can't set the Host header that picks the hotel). */
async function listen(site: string, cookie?: string) {
  const got: { text: string; at: number }[] = [];
  const { port } = new URL(base);
  const res = await new Promise<IncomingMessage>((ok, bad) => {
    const rq = request({ host: '127.0.0.1', port, path: '/events', headers: { host: `${site}.cynatech.in`, ...(cookie ? { cookie } : {}) } }, ok);
    rq.on('error', bad); rq.end();
  });
  res.setEncoding('utf8');
  res.on('data', (chunk: string) => got.push({ text: chunk, at: Date.now() }));
  res.on('error', () => {});
  const until = async (re: RegExp, ms = 3000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { const hit = got.find(g => re.test(g.text)); if (hit) return hit; await new Promise(r => setTimeout(r, 20)); }
    return null;
  };
  return { status: res.statusCode, type: String(res.headers['content-type']), got, until, close: () => res.destroy() };
}

beforeAll(async () => {
  run = await startTestDatabase();
  await seedDemo(run.ownerUrl);
  const app = await createApp(loadConfig({ DATABASE_URL: run.appUrl, BASE_DOMAINS: 'cynatech.in', COOKIE_SECURE: 'false' }));
  close = app.close; http = app.app.getHttpAdapter().getInstance() as unknown as FastifyInstance;
  await app.app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(http.server.address() as AddressInfo).port}`;
}, 180_000);
afterAll(async () => { await close?.(); await run?.stop(); });

describe('live updates', () => {
  it('a signed-out stream is refused', async () => {
    const s = await listen('pineridge');
    expect(s.status).toBe(401);
    s.close();
  });

  it('housekeeping marks a room clean: the front desk hears it in under a second; another hotel hears nothing', async () => {
    const desk = await login('pineridge', '9837010001'), meena = await login('pineridge', '9837010004'), ritu = await login('gangaview', 'ritu.bhatt@gmail.com');
    const deskScreen = await listen('pineridge', desk), otherHotel = await listen('gangaview', ritu);
    expect(deskScreen.type).toMatch(/text\/event-stream/);
    expect(await deskScreen.until(/event: hello/)).not.toBeNull();
    expect(await otherHotel.until(/event: hello/)).not.toBeNull();

    const board = JSON.parse((await http.inject({ method: 'GET', url: '/hk/board', headers: { host: 'pineridge.cynatech.in', cookie: meena } })).body);
    const r103 = board.rooms.find((r: { number: string }) => r.number === '103').id;
    const t0 = Date.now();
    const done = await http.inject({ method: 'POST', url: `/hk/rooms/${r103}/done`, headers: { host: 'pineridge.cynatech.in', cookie: meena, 'x-pahuna': '1' } });
    expect(done.statusCode).toBe(200);
    const heard = await deskScreen.until(/"t":"room\.hk"/);
    expect(heard).not.toBeNull();
    expect(heard!.at - t0).toBeLessThan(1000);

    await new Promise(r => setTimeout(r, 300));
    expect(otherHotel.got.map(g => g.text).join('')).not.toMatch(/"t":/);
    deskScreen.close(); otherHotel.close();
  });

  it('a refused change announces nothing', async () => {
    const desk = await login('pineridge', '9837010001');
    const s = await listen('pineridge', desk);
    await s.until(/event: hello/);
    const bad = await http.inject({ method: 'POST', url: '/bookings', headers: { host: 'pineridge.cynatech.in', cookie: desk, 'x-pahuna': '1' }, payload: { nights: 0 } });
    expect(bad.statusCode).toBe(422);
    await new Promise(r => setTimeout(r, 400));
    expect(s.got.map(g => g.text).join('')).not.toMatch(/"t":/);
    s.close();
  });
});
