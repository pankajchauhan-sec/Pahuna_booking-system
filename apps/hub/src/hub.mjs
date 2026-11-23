#!/usr/bin/env node
/**
 * Pahuna Hub: for a cloud hotel, a small program on any PC in the hotel (the counter PC is fine). The cloud can't reach
 * printers on the hotel's network, so the Hub picks up KOTs and bills about once a second and sends them to the
 * kitchen and counter printers (port 9100). The owner pairs it once in Admin → Restaurant → Hub and gets a token.
 *
 *   node hub.mjs --site https://pineridge.cynatech.in --token <token from Admin>
 *   (or PAHUNA_SITE / PAHUNA_HUB_TOKEN; on Windows, install it as a service with the Pahuna installer)
 *
 * Nothing is stored here. If the internet drops, slips wait on the cloud and print when it is back; if a printer is
 * off, the job goes back to the queue and is tried again (up to 5 times, then it shows as failed in Admin).
 */
import { connect } from 'node:net';

const arg = name => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const site = (arg('site') ?? process.env.PAHUNA_SITE ?? '').replace(/\/$/, '');
const token = arg('token') ?? process.env.PAHUNA_HUB_TOKEN;
if (!site || !token) { console.error('Usage: node hub.mjs --site https://<hotel>.cynatech.in --token <token from Admin → Restaurant → Hub>'); process.exit(1); }
const api = site.endsWith('/api') ? site : `${site}/api`;
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };

export function print(address, bytes, timeoutMs = 4000) {
  const [host, port] = address.split(':');
  return new Promise((ok, fail) => {
    const s = connect({ host, port: Number(port ?? 9100) });
    const t = setTimeout(() => { s.destroy(); fail(new Error('printer did not answer')); }, timeoutMs);
    s.once('error', e => { clearTimeout(t); fail(e); });
    s.once('connect', () => s.end(bytes, () => { clearTimeout(t); ok(); }));
  });
}

let quietSince = 0;
async function round() {
  const r = await fetch(`${api}/hub/jobs`, { headers, signal: AbortSignal.timeout(10_000) });
  if (r.status === 401) { console.error('This Hub was removed or the token is wrong. Pair it again in Admin → Restaurant → Hub.'); process.exit(2); }
  if (!r.ok) throw new Error(`cloud answered ${r.status}`);
  const { jobs } = await r.json();
  for (const j of jobs) {
    const err = await print(j.address, Buffer.from(j.bytes, 'base64')).then(() => null, e => e.message);
    await fetch(`${api}/hub/jobs/${j.id}/done`, { method: 'POST', headers, body: JSON.stringify(err ? { ok: false, error: err } : { ok: true }) });
    console.log(`${new Date().toLocaleTimeString('en-IN')} ${j.kind} → ${j.address}: ${err ?? 'printed'}`);
  }
}

console.log(`Pahuna Hub for ${site}. Leave this running; Ctrl+C stops it.`);
for (;;) {
  try { await round(); quietSince = 0; } catch (e) {
    if (!quietSince) { quietSince = Date.now(); console.warn(`Can't reach Pahuna (${e.message}). Trying again every few seconds…`); }
    await new Promise(r => setTimeout(r, 4000));
    continue;
  }
  await new Promise(r => setTimeout(r, 1000));
}
