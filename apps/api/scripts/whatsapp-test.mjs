#!/usr/bin/env node
/**
 * Sends one test message through the WhatsApp Cloud API with the server's own settings, the same way Pahuna sends an
 * owner's "forgot password" request to Cynatech. Run it on the cloud server after setting the .env (never prints the token):
 *
 *   node apps/api/scripts/whatsapp-test.mjs            → to CYNATECH_WHATSAPP
 *   node apps/api/scripts/whatsapp-test.mjs 98XXXXXXXX → to another number
 *
 * Needs WHATSAPP_TOKEN, WHATSAPP_PHONE_ID, WHATSAPP_TEMPLATE (an approved template with one body parameter, D-68) and
 * CYNATECH_WHATSAPP (a different number from the sending one). Build the API first (`pnpm build`).
 */
import { tellCynatech } from '../dist/audit/notify.js';

const env = process.env;
const needed = ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_ID', 'WHATSAPP_TEMPLATE', ...(process.argv[2] ? [] : ['CYNATECH_WHATSAPP'])];
const missing = needed.filter(k => !env[k]);
if (missing.length) { console.error(`Not set: ${missing.join(', ')}. Put them in the server's .env (see docs/runbook.md).`); process.exit(1); }

const to = process.argv[2] ?? env.CYNATECH_WHATSAPP;
const cfg = { ...env, CYNATECH_WHATSAPP: to };
try {
  await tellCynatech(cfg, `Pahuna test message from ${env.PAHUNA_SITE_NAME ?? 'the cloud server'} at ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}.`);
  console.log(`Sent to ${to.replace(/\d(?=\d{4})/g, '•')} with template "${env.WHATSAPP_TEMPLATE}". Check that phone's WhatsApp.`);
} catch (e) {
  console.error(`WhatsApp did not take it: ${e instanceof Error ? e.message : String(e)}`);
  console.error('Common causes: the template is not approved yet, its language is not en, it has no {{1}} body parameter, or the token has expired.');
  process.exit(1);
}
