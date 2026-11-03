import { DEMO_PASSWORD, seedDemo } from '../seed.js';

const url = process.env.DATABASE_OWNER_URL;
if (!url) { console.error('Set DATABASE_OWNER_URL.'); process.exit(1); }
if (process.env.NODE_ENV === 'production') { console.error('Refusing to load demo data into production.'); process.exit(1); }
const r = await seedDemo(url);
console.log(`Demo data loaded. Every demo account's password: ${DEMO_PASSWORD}`);
console.table(Object.entries(r.properties).map(([slug, id]) => ({ address: `${slug}.cynatech.in`, id, activationKey: r.activationKeys[slug] ?? '' })));
