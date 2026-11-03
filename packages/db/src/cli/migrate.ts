import { migrate } from '../migrate.js';

const url = process.env.DATABASE_OWNER_URL;
if (!url) { console.error('Set DATABASE_OWNER_URL (the owner/migration role, not the app role).'); process.exit(1); }
const applied = await migrate(url, m => console.log(m));
console.log(applied.length ? `${applied.length} migration(s) applied` : 'Already up to date');
