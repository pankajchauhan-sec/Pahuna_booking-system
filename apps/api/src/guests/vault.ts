/**
 * Envelope encryption for guest IDs (architecture §ID):
 *   master key (a file outside the database, never in git) → seals one data key per property → seals passport numbers
 *   and Form C details. Each ID photo gets a key of its own, sealed by the master key: purging a photo erases that key,
 *   so the photo can't be read again, even from an old backup. AES-256-GCM everywhere; blobs are iv | tag | ciphertext.
 * Also: the blind index (find the same passport without decrypting) and the receipt for a verified Aadhaar QR scan.
 */
import { Inject, Injectable } from '@nestjs/common';
import type { Tx } from '@pahuna/db';
import { createCipheriv, createDecipheriv, createHash, createHmac, createPublicKey, hkdfSync, randomBytes, timingSafeEqual, verify, X509Certificate, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { CONFIG, fail } from '../common.js';
import type { Config } from '../config.js';

const seal = (key: Buffer, plain: Buffer) => {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
};
const unseal = (key: Buffer, blob: Buffer) => {
  const d = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
  d.setAuthTag(blob.subarray(12, 28));
  return Buffer.concat([d.update(blob.subarray(28)), d.final()]);
};

export interface QrReceipt { last4: string; verified: boolean }
const QR_RECEIPT_MINUTES = 30;

@Injectable()
export class Vault {
  private readonly kek: Buffer | null;
  readonly kekId: string;
  private readonly bidxKey: Buffer | null;
  private readonly dataKeys = new Map<string, Buffer>();
  /** Receipts for QR scans only need to outlive one check-in, so a key per process is enough. */
  private readonly receiptKey = randomBytes(32);
  readonly uidaiKeys: KeyObject[];

  constructor(@Inject(CONFIG) cfg: Config) {
    const raw = cfg.ID_KEY ?? (cfg.ID_KEY_FILE ? readFileSync(cfg.ID_KEY_FILE, 'utf8') : null);
    const kek = raw ? Buffer.from(raw.trim(), 'base64') : null;
    if (kek && kek.length !== 32) throw new Error('Bad configuration: ID_KEY must be 32 bytes, base64');
    this.kek = kek;
    this.kekId = kek ? createHash('sha256').update(kek).digest('hex').slice(0, 12) : '';
    this.bidxKey = kek ? Buffer.from(hkdfSync('sha256', kek, Buffer.alloc(0), 'pahuna blind index v1', 32)) : null;
    this.uidaiKeys = (cfg.AADHAAR_QR_CERT_FILE ?? '').split(';').filter(Boolean).flatMap(loadCerts);
  }

  get ready() { return !!this.kek; }
  private master(): Buffer {
    if (!this.kek) return fail(503, 'id_key_missing', 'Encryption for guest IDs is not set up on this server, so passports and ID photos can\'t be saved. Call Cynatech.');
    return this.kek;
  }

  /** This property's data key: made the first time it is needed, then cached unsealed in memory. */
  private async dataKey(tx: Tx): Promise<{ id: string; key: Buffer }> {
    const kek = this.master();
    let row = (await tx.execute(sql`select id, wrapped from data_key where property_id = current_property_id()`)).rows[0] as { id: string; wrapped: Buffer } | undefined;
    if (!row) {
      await tx.execute(sql`insert into data_key (property_id, wrapped, kek_id) values (current_property_id(), ${seal(kek, randomBytes(32))}, ${this.kekId}) on conflict do nothing`);
      row = (await tx.execute(sql`select id, wrapped from data_key where property_id = current_property_id()`)).rows[0] as { id: string; wrapped: Buffer };
    }
    let key = this.dataKeys.get(row.id);
    if (!key) { key = unseal(kek, row.wrapped); this.dataKeys.set(row.id, key); }
    return { id: row.id, key };
  }

  async sealText(tx: Tx, plain: string): Promise<{ keyId: string; blob: Buffer }> {
    const k = await this.dataKey(tx);
    return { keyId: k.id, blob: seal(k.key, Buffer.from(plain, 'utf8')) };
  }

  async openText(tx: Tx, keyId: string, blob: Buffer): Promise<string> {
    const kek = this.master();
    let key = this.dataKeys.get(keyId);
    if (!key) {
      const row = (await tx.execute(sql`select wrapped from data_key where id = ${keyId}`)).rows[0] as { wrapped: Buffer } | undefined;
      if (!row) return fail(410, 'key_gone', 'This record can no longer be read.');
      key = unseal(kek, row.wrapped); this.dataKeys.set(keyId, key);
    }
    return unseal(key, blob).toString('utf8');
  }

  /** A photo with a key of its own. Erasing `wrapped` makes `data` unreadable forever. */
  sealImage(jpeg: Buffer): { wrapped: Buffer; data: Buffer; kekId: string } {
    const kek = this.master(), key = randomBytes(32);
    return { wrapped: seal(kek, key), data: seal(key, jpeg), kekId: this.kekId };
  }
  openImage(wrapped: Buffer, data: Buffer): Buffer { return unseal(unseal(this.master(), wrapped), data); }

  /** Same passport → same index, per property; the number can't be worked back out of it. */
  blindIndex(propertyId: string, docType: string, number: string): string {
    if (!this.bidxKey) return this.master() as never;
    return createHmac('sha256', this.bidxKey).update(`${propertyId}|${docType}|${number.toUpperCase()}`).digest('base64url');
  }

  // ---- Aadhaar Secure QR -------------------------------------------------------------------------------
  /** null: no certificate configured, so the signature can't be checked (D-57). */
  checkUidaiSignature(signed: Uint8Array, signature: Uint8Array): boolean | null {
    if (!this.uidaiKeys.length) return null;
    return this.uidaiKeys.some(k => { try { return verify('sha256', signed, k, signature); } catch { return false; } });
  }

  qrReceipt(propertyId: string, r: QrReceipt): string {
    const body = Buffer.from(JSON.stringify({ p: propertyId, l: r.last4, v: r.verified, e: Date.now() + QR_RECEIPT_MINUTES * 60_000 })).toString('base64url');
    return `${body}.${createHmac('sha256', this.receiptKey).update(body).digest('base64url')}`;
  }
  readQrReceipt(propertyId: string, token: string): QrReceipt | null {
    const [body = '', mac = ''] = token.split('.');
    const want = createHmac('sha256', this.receiptKey).update(body).digest();
    const got = Buffer.from(mac, 'base64url');
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    const r = JSON.parse(Buffer.from(body, 'base64url').toString()) as { p: string; l: string; v: boolean; e: number };
    return r.p === propertyId && r.e > Date.now() ? { last4: r.l, verified: r.v } : null;
  }
}

/** PEM (one or more certificates or public keys) or a single DER .cer, as UIDAI publishes it. */
function loadCerts(path: string): KeyObject[] {
  const buf = readFileSync(path.trim());
  const text = buf.toString('latin1');
  if (!text.includes('-----BEGIN')) return [new X509Certificate(buf).publicKey];
  return [...text.matchAll(/-----BEGIN ([A-Z ]+)-----[\s\S]+?-----END \1-----/g)].map(m =>
    m[1] === 'CERTIFICATE' ? new X509Certificate(m[0]).publicKey : createPublicKey(m[0]));
}
