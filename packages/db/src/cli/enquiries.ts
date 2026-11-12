/**
 * Purchase enquiries from pahuna.cynatech.in, until the Pahuna Admin dashboard shows them:
 *   enquiries list [--all]                       new enquiries (or all)
 *   enquiries mark <id> called|demo|won|lost <name> [note]
 *   enquiries purge                              delete ones older than 12 months that didn't become clients (DPDP)
 */
import { listEnquiries, markEnquiry, purgeEnquiries, type EnquiryStatus } from '../enquiries.js';

const url = process.env.DATABASE_OWNER_URL;
if (!url) { console.error('Set DATABASE_OWNER_URL.'); process.exit(1); }
const [cmd, a, b, c, ...note] = process.argv.slice(2);

switch (cmd) {
  case 'list': {
    const rows = await listEnquiries(url, { all: a === '--all' });
    if (!rows.length) console.log('No new enquiries.');
    console.table(rows.map(r => ({ id: r.id, at: r.at.toISOString().slice(0, 16), hotel: r.hotel, city: r.city, rooms: r.rooms ?? '', wants: r.wants, edition: r.edition, name: r.name, phone: r.phone, lang: r.lang, status: r.status, message: (r.message ?? '').slice(0, 60) })));
    break;
  }
  case 'mark': {
    if (!a || !['called', 'demo', 'won', 'lost'].includes(b ?? '') || !c) { console.error('Usage: enquiries mark <id> called|demo|won|lost <your name> [note]'); process.exit(1); }
    console.log(await markEnquiry(url, Number(a), b as EnquiryStatus, c, note.join(' ') || undefined) ? 'Updated.' : 'No enquiry with that id.');
    break;
  }
  case 'purge': console.log(`${await purgeEnquiries(url)} old enquiries deleted.`); break;
  default: console.log('Commands: list [--all] | mark <id> called|demo|won|lost <name> [note] | purge');
}
