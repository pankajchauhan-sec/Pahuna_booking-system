/**
 * Cynatech licence controls on the cloud server, until the Pahuna Admin dashboard has them:
 *   licences alerts [--all]      open alerts (key reuse, revoked key, tampering, wrong clock)
 *   licences ack <id> <name>     mark an alert as handled
 *   licences revoke <slug> <name>     stop a key (leaked / sold on); the PC turns view-only at its next renewal
 *   licences new-key <slug> <name>    move a hotel to a new PC: old key revoked, new key printed once
 */
import { acknowledgeAlert, issueKey, listAlerts, revokeKey, SERIOUS_ALERTS } from '../licences.js';

const url = process.env.DATABASE_OWNER_URL;
if (!url) { console.error('Set DATABASE_OWNER_URL.'); process.exit(1); }
const [cmd, a, b] = process.argv.slice(2);
const need = (v: string | undefined, what: string) => { if (!v) { console.error(`Missing ${what}.`); process.exit(1); } return v; };

switch (cmd) {
  case 'alerts': {
    const rows = await listAlerts(url, { all: a === '--all' });
    if (!rows.length) console.log('No open licence alerts.');
    console.table(rows.map(r => ({ id: r.id, at: r.at.toISOString().slice(0, 16), level: SERIOUS_ALERTS.includes(r.kind) ? 'SERIOUS' : 'check', kind: r.kind, property: r.property ?? '(unknown key)', detail: JSON.stringify(r.detail), seen: r.seenBy ?? '' })));
    break;
  }
  case 'ack': console.log(await acknowledgeAlert(url, Number(need(a, 'alert id')), need(b, 'your name')) ? 'Marked as handled.' : 'No open alert with that id.'); break;
  case 'revoke': console.log(`${await revokeKey(url, need(a, 'property address (slug)'), need(b, 'your name'))} key(s) revoked.`); break;
  case 'new-key': console.log(`New key for ${a} (shown once, send it to the owner): ${await issueKey(url, need(a, 'property address (slug)'), need(b, 'your name'))}`); break;
  default: console.log('Commands: alerts [--all] | ack <id> <name> | revoke <slug> <name> | new-key <slug> <name>');
}
