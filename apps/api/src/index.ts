/** Public entry for other apps (the offline edition embeds the same API). */
export { createApp } from './app.js';
export { loadConfig, type Config } from './config.js';
export type { ClockStatus, LicenceGate } from './common.js';
export { checkResetCode, resetCommitments, resetSecret, shownCode, type ResetCheck } from './pc-reset.js';
