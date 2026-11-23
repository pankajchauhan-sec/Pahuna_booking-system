#!/usr/bin/env node
/**
 * Developers only: the current 6-digit code for the demo console account (ops@cynatech.in) that `pnpm dev` seeds,
 * so http://admin.localhost:5173 can be tried without an authenticator app. Real accounts: `pnpm --filter @pahuna/db platform add`.
 * Uses nothing but Node itself, so it also runs from WSL on a Windows checkout (no native modules, no database).
 */
import { createHmac } from 'node:crypto';
import { DEMO_PLATFORM } from '../../../packages/db/dist/demo.js';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
let bits = '';
for (const ch of DEMO_PLATFORM.totpSecret) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)));
const msg = Buffer.alloc(8);
msg.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
const h = createHmac('sha1', key).update(msg).digest(), o = h[h.length - 1] & 0xf;
const code = String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
console.log(`${code}   (valid for ${30 - Math.floor((Date.now() / 1000) % 30)} more seconds; each code works once)`);
