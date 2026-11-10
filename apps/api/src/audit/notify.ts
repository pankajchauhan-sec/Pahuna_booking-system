/**
 * Sends queued notifications (the owner's day-end summary). Two channels, each switched on by configuration:
 *   WhatsApp  Meta's WhatsApp Cloud API (WHATSAPP_TOKEN, WHATSAPP_PHONE_ID; WHATSAPP_TEMPLATE for messages the owner
 *             didn't start, which Meta requires: an approved template with one body parameter). D-05.
 *   Email     SMTP (SMTP_URL smtps://user:pass@host:465, or smtp:// for a relay on the same network; SMTP_FROM).
 * Offline: a message that can't go out stays queued and is tried again when the internet is back. A channel that isn't
 * set up marks its messages "not set up", so the owner sees why nothing arrived.
 */
import { withTenant, type Db } from '@pahuna/db';
import { sql } from 'drizzle-orm';
import { connect as tcp } from 'node:net';
import { connect as tls } from 'node:tls';
import type { Config } from '../config.js';

export const channelsReady = (cfg: Config) => ({ whatsapp: !!(cfg.WHATSAPP_TOKEN && cfg.WHATSAPP_PHONE_ID), email: !!(cfg.SMTP_URL && cfg.SMTP_FROM) });

class Permanent extends Error {}

async function whatsapp(cfg: Config, to: string, body: string, lang: string): Promise<void> {
  const number = to.replace(/\D/g, '').replace(/^(\d{10})$/, '91$1');
  const msg = cfg.WHATSAPP_TEMPLATE
    ? { type: 'template', template: { name: cfg.WHATSAPP_TEMPLATE, language: { code: lang === 'hi' ? 'hi' : 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: body.replace(/\n/g, ' · ') }] }] } }
    : { type: 'text', text: { body } };
  const r = await fetch(`https://graph.facebook.com/v21.0/${cfg.WHATSAPP_PHONE_ID}/messages`, {
    method: 'POST', headers: { authorization: `Bearer ${cfg.WHATSAPP_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to: number, ...msg }), signal: AbortSignal.timeout(20_000),
  });
  if (r.status >= 400 && r.status < 500) throw new Permanent(`WhatsApp refused it (${r.status}): ${(await r.text()).slice(0, 150)}`);
  if (!r.ok) throw new Error(`WhatsApp answered ${r.status}`);
}

/** A small SMTP client: implicit TLS (smtps) or plain (a relay on the same network). Enough for one plain-text email. */
export function smtpSend(url: string, from: string, to: string, subject: string, text: string, timeoutMs = 20_000): Promise<void> {
  const u = new URL(url), secure = u.protocol === 'smtps:';
  const port = Number(u.port || (secure ? 465 : 25));
  return new Promise((ok, fail) => {
    const sock = secure ? tls({ host: u.hostname, port, servername: u.hostname }) : tcp({ host: u.hostname, port });
    const timer = setTimeout(() => { sock.destroy(); fail(new Error('The mail server did not answer.')); }, timeoutMs);
    const user = decodeURIComponent(u.username), pass = decodeURIComponent(u.password);
    const date = new Date().toUTCString();
    const message = [`From: ${from}`, `To: ${to}`, `Subject: =?UTF-8?B?${Buffer.from(subject).toString('base64')}?=`, `Date: ${date}`, 'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', Buffer.from(text).toString('base64').replace(/.{76}/g, '$&\r\n')].join('\r\n');
    const steps: [string | null, number][] = [[null, 220], ['EHLO pahuna', 250], ...(user ? [['AUTH LOGIN', 334], [Buffer.from(user).toString('base64'), 334], [Buffer.from(pass).toString('base64'), 235]] as [string, number][] : []),
      [`MAIL FROM:<${from.replace(/.*</, '').replace(/>.*/, '')}>`, 250], [`RCPT TO:<${to}>`, 250], ['DATA', 354], [`${message}\r\n.`, 250], ['QUIT', 221]];
    let buf = '', i = 0;
    sock.on('data', d => {
      buf += d.toString();
      const lines = buf.split('\r\n'); const last = lines.filter(Boolean).at(-1) ?? '';
      if (!/^\d{3} /.test(last)) return; // multi-line reply not finished
      buf = '';
      const code = Number(last.slice(0, 3)), want = steps[i]![1];
      if (code !== want) { clearTimeout(timer); sock.destroy(); (code >= 500 ? fail(new Permanent(`Mail server: ${last}`)) : fail(new Error(`Mail server: ${last}`))); return; }
      i++;
      if (i >= steps.length) { clearTimeout(timer); sock.end(); ok(); return; }
      sock.write(`${steps[i]![0]}\r\n`);
    });
    sock.on('error', e => { clearTimeout(timer); fail(e); });
  });
}

/** Sends what is queued for one property. Returns how many went out. */
export async function sendQueued(db: Db, propertyId: string, cfg: Config): Promise<number> {
  const ready = channelsReady(cfg);
  const queued = await withTenant(db, propertyId, async tx => (await tx.execute(sql`select n.id, n.channel, n.recipient, n.subject, n.body, coalesce(s.summary_lang, 'en') as lang
    from notification n left join property_setting s on s.property_id = n.property_id where n.status = 'queued' order by n.created_at limit 20`)).rows as
    { id: string; channel: 'whatsapp' | 'email'; recipient: string; subject: string; body: string; lang: string }[]);
  let sent = 0;
  for (const n of queued) {
    let status: 'sent' | 'failed' | 'not_set_up' | 'queued' = 'sent', error: string | null = null;
    if (!ready[n.channel]) { status = 'not_set_up'; error = n.channel === 'whatsapp' ? 'WhatsApp is not set up for this server (D-05).' : 'Email is not set up for this server.'; }
    else {
      try { n.channel === 'whatsapp' ? await whatsapp(cfg, n.recipient, n.body, n.lang) : await smtpSend(cfg.SMTP_URL!, cfg.SMTP_FROM!, n.recipient, n.subject, n.body); sent++; }
      catch (e) { status = e instanceof Permanent ? 'failed' : 'queued'; error = (e as Error).message.slice(0, 300); }
    }
    await withTenant(db, propertyId, tx => tx.execute(sql`update notification set status = ${status}, attempts = attempts + 1, error = ${error},
      sent_at = ${status === 'sent' ? sql`now()` : sql`null`} where id = ${n.id}`));
    if (status === 'queued') break; // no internet: try the rest later
  }
  return sent;
}
