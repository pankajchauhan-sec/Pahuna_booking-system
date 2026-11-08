#!/usr/bin/env node
/**
 * Developers only: prints a sample Aadhaar Secure QR number (a made-up person), signed with the stand-in UIDAI key
 * that `pnpm dev` makes in ./secrets, so the desk shows "verified". Paste it into the check-in scan box, or show it
 * as a QR code and scan it with a USB scanner.
 *   node apps/api/scripts/sample-aadhaar-qr.mjs [name] [last4]
 */
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const [name = 'Sunita Rawat', last4 = '4821'] = process.argv.slice(2);
const fields = ['3', `${last4}20261108093000123`, name, '12-04-1988', 'F', 'W/O Mohan Rawat', 'Chamoli', 'Near Gopinath Temple', 'House 12', 'Gopeshwar',
  '246401', 'Gopeshwar', 'Uttarakhand', 'Main Bazaar', 'Chamoli', 'Gopeshwar'];
const parts = [0x56, 0x32, 255];
for (const f of fields) parts.push(...Buffer.from(f, 'utf8'), 255);
parts.push(...Buffer.from('9876', 'utf8'), 255, 0xff, 0x4f, 0xff, 0x51, 0, 1, 2, 3); // V2: mobile last 4, then a stand-in photo
const body = Buffer.from(parts);
const signature = createSign('sha256').update(body).sign(readFileSync(join(root, 'secrets', 'dev-uidai.key.pem')));
process.stdout.write(`${BigInt(`0x${gzipSync(Buffer.concat([body, signature])).toString('hex')}`).toString(10)}\n`);
