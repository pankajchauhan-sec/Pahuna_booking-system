import { createApp } from './app.js';
import { loadConfig } from './config.js';

const cfg = loadConfig();
const { app, close } = await createApp(cfg);
await app.listen({ port: cfg.PORT, host: '0.0.0.0' });
console.log(`Pahuna API on :${cfg.PORT}. Try http://pineridge.localhost:${cfg.PORT}/auth/site`);
const stop = async () => { await close(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
