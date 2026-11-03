export { activate, type ActivateOptions } from './activate.js';
export { backup, newestBackup, restore, KEEP_BACKUPS } from './backup.js';
export { OfflineError } from './errors.js';
export { defaultHome, loadSettings, paths, type Settings } from './home.js';
export { checkLicence, deviceFingerprint, publicKey, verifyLicence, type LicenceFile } from './licence.js';
export { LocalLicenceGate, plausibleUntil } from './gate.js';
export { startLocalServer, type LocalServer } from './server.js';
