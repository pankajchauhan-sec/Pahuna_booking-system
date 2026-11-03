export { activate, type ActivateOptions } from './activate.js';
export { backup, newestBackup, restore, KEEP_BACKUPS } from './backup.js';
export { OfflineError } from './errors.js';
export { defaultHome, loadSettings, paths, saveSettings, type Settings } from './home.js';
export { checkLicence, deviceFingerprint, publicKey, verifyLicence, type LicenceFile } from './licence.js';
export { LocalLicenceGate, plausibleUntil, type GateOptions } from './gate.js';
export { renew, type RenewOptions } from './renew.js';
export { addReport, readReports } from './reports.js';
export { startLocalServer, type LocalServer, type StartOptions } from './server.js';
