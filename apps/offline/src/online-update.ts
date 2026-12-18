/**
 * 1.3.0: updates over the internet. Cynatech offers a build in Console → Releases; the next sync reply (every 2 minutes)
 * carries the offer and sync.ts saves it as update-offer.json. Then, on this PC:
 *
 *   1. The offer is checked: signed with Cynatech's release key (the same pahuna-update.json as the USB update) and newer
 *      than the installed version. Anything else is ignored.
 *   2. The installer is downloaded in the background into C:\ProgramData\Pahuna\updates (a broken connection resumes
 *      where it stopped), then its size and SHA-256 must match the signed file. A mismatch is deleted.
 *   3. The owner sees "Pahuna 1.3.1 is ready — Update now" on the dashboard. NOTHING INSTALLS BY ITSELF: the installer
 *      isn't code-signed yet, so Windows may ask a question that nobody is there to answer at night.
 *   4. Update now: the hash is checked again, a backup of the hotel's data is taken, and the installer is started as a
 *      one-time Windows task (outside Pahuna, because the installer stops Pahuna's own task and would otherwise be stopped
 *      with it). It replaces the program and starts Pahuna again; the data is not touched. Inno Setup undoes a half-done
 *      install by itself.
 *   5. At the next start, installing.json says which version was expected: the same as now → done; otherwise the owner
 *      sees that the update didn't finish (Pahuna is still on the old version) and can try again.
 */
import type { SignedUpdateFile, UpdateOffer, UpdateStatus } from '@pahuna/domain';
import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { backup } from './backup.js';
import { paths } from './home.js';
import { OfflineError } from './errors.js';
import { sha256File } from './integrity.js';
import { newerVersion, verifyUpdateFile, type UpdatePayload } from './update.js';

/** Installers are about 150 MB; anything far bigger is not ours. */
const MAX_BYTES = 800 * 1024 * 1024;
/** An install that hasn't brought the new version back by then has failed (the old Pahuna is still running). */
const INSTALL_TIMEOUT_MS = 15 * 60_000;
export const UPDATE_TASK = 'Pahuna Update';

export interface UpdaterOptions {
  home: string; ownerUrl: string; backupsDir: string;
  /** Cynatech's release public key (baked into pahuna.exe). Empty in an unpackaged build: no online updates. */
  publicKeyPem: string;
  /** The version running now. */
  installed: string;
  /** Starts the installer outside Pahuna (default: a one-time Windows task). Tests pass their own. */
  launch?: (installer: string, logFile: string) => void;
  fetch?: typeof fetch;
  now?: () => Date;
  /** Tests: stands in for the backup taken before installing. */
  takeBackup?: () => Promise<unknown>;
}

interface Installing { version: string; from: string; at: string; by: string }

export class Updater {
  private st: UpdateStatus;
  private running: Promise<void> | null = null;
  private readonly dir: string;

  constructor(private readonly o: UpdaterOptions) {
    this.dir = join(o.home, 'updates');
    this.st = { state: 'none', installed: o.installed };
  }

  private get offerFile() { return paths(this.o.home).updateOffer; }
  private get installingFile() { return join(this.dir, 'installing.json'); }
  private now() { return this.o.now?.() ?? new Date(); }

  /** At start: clean up after an install (finished or not) and old installers. */
  startup(): void {
    if (process.platform === 'win32' && !this.o.launch) spawnSync('schtasks.exe', ['/Delete', '/F', '/TN', UPDATE_TASK], { stdio: 'ignore', windowsHide: true });
    const was = readJson<Installing>(this.installingFile);
    if (was) {
      rmSync(this.installingFile, { force: true });
      if (was.version !== this.o.installed && !newerVersion(this.o.installed, was.version))
        this.st = { state: 'failed', installed: this.o.installed, version: was.version,
          error: `The update to Pahuna ${was.version} did not finish. Pahuna is still on ${this.o.installed} and the hotel's data is safe. Try Update now again, or call Cynatech.` };
    }
    // Installers for this version or older are no longer needed.
    if (existsSync(this.dir)) for (const f of readdirSync(this.dir)) {
      const v = /^Pahuna-Setup-(\d+\.\d+\.\d+(?:-[\w.]+)?)\.exe(\.part)?$/.exec(f)?.[1];
      if (v && !newerVersion(v, this.o.installed)) rmSync(join(this.dir, f), { force: true });
    }
  }

  status(): UpdateStatus {
    if (this.st.state === 'installing') {
      const was = readJson<Installing>(this.installingFile);
      if (!was || this.now().getTime() - Date.parse(was.at) > INSTALL_TIMEOUT_MS) {
        rmSync(this.installingFile, { force: true });
        this.st = { ...this.st, state: 'failed', error: `The update to Pahuna ${this.st.version} did not finish. Pahuna is still on ${this.o.installed}; the hotel's data is safe. Try again, or call Cynatech.` };
      }
    }
    return { ...this.st };
  }

  /** After each sync: look at the offer and download it if it is new. Never throws; never installs. */
  check(): Promise<void> {
    if (!this.running) this.running = this.checkOnce().catch(e => {
      // No internet for a while is normal: keep showing the download, it carries on at the next sync.
      if (e instanceof OfflineError && e.code === 'no_internet') return;
      this.st = { ...this.st, state: 'failed', error: (e as Error).message || 'The update could not be downloaded. Pahuna will try again.' };
    }).finally(() => { this.running = null; });
    return this.running;
  }

  private async checkOnce(): Promise<void> {
    if (!this.o.publicKeyPem || this.st.state === 'installing') return;
    const offer = readJson<UpdateOffer>(this.offerFile);
    if (!offer?.file) { if (this.st.state !== 'failed' || !this.st.error?.includes('did not finish')) this.st = { state: 'none', installed: this.o.installed }; return; }
    let p: UpdatePayload;
    try { p = verifyUpdateFile(offer.file as SignedUpdateFile, this.o.publicKeyPem); } catch { this.st = { state: 'none', installed: this.o.installed }; return; }
    if (!newerVersion(p.version, this.o.installed)) { this.st = { state: 'none', installed: this.o.installed }; return; }
    const info = { installed: this.o.installed, version: p.version, whatsNew: offer.whatsNew ?? '', whatsNewHi: offer.whatsNewHi ?? '', size: p.size };
    // An install of this version that did not finish stays on the banner (with Try again) until the owner tries again.
    const unfinished = this.st.state === 'failed' && this.st.version === p.version && this.st.error?.includes('did not finish') ? this.st.error : undefined;
    const done = (): void => { this.st = unfinished ? { ...info, state: 'failed', error: unfinished } : { ...info, state: 'ready' }; };
    const file = join(this.dir, p.file);
    if (existsSync(file) && statSync(file).size === p.size && await sha256File(file) === p.sha256) { done(); return; }
    if (p.size > MAX_BYTES) throw new OfflineError('update_damaged', 'The offered update is too large. Call Cynatech.');
    if (!/^https?:\/\//.test(offer.url)) throw new OfflineError('update_damaged', 'The update has no valid download address. Call Cynatech.');
    mkdirSync(this.dir, { recursive: true });
    this.st = unfinished ? { ...info, state: 'failed', error: unfinished } : { ...info, state: 'downloading', progress: 0 };
    await this.download(offer.url, file, p);
    done();
  }

  /** Into <file>.part, resuming a broken download; renamed only when the size and the hash match the signed file. */
  private async download(url: string, file: string, p: UpdatePayload): Promise<void> {
    const part = `${file}.part`, have = existsSync(part) ? statSync(part).size : 0;
    const f = this.o.fetch ?? fetch;
    let res: Response;
    try { res = await f(url, { headers: have > 0 && have < p.size ? { range: `bytes=${have}-` } : {}, signal: AbortSignal.timeout(60 * 60_000) }); }
    catch { throw new OfflineError('no_internet', 'The update could not be downloaded right now. Pahuna will try again.'); }
    if (!res.ok || !res.body) throw new OfflineError('update_download', `The update could not be downloaded (${res.status}). Pahuna will try again.`);
    const resume = res.status === 206 && have > 0;
    let got = resume ? have : 0;
    const counter = new TransformStream<Uint8Array, Uint8Array>({
      transform: (chunk, ctl) => {
        got += chunk.byteLength;
        if (got > p.size) { ctl.error(new OfflineError('update_damaged', 'The download is bigger than the signed update. It was deleted.')); return; }
        this.st = { ...this.st, progress: Math.floor((got / p.size) * 100) };
        ctl.enqueue(chunk);
      },
    });
    try {
      await pipeline(Readable.fromWeb(res.body.pipeThrough(counter) as never), createWriteStream(part, { flags: resume ? 'a' : 'w' }));
    } catch (e) {
      if (e instanceof OfflineError) { rmSync(part, { force: true }); throw e; }
      throw new OfflineError('no_internet', 'The download stopped. Pahuna will carry on from there next time.');
    }
    if (statSync(part).size !== p.size || await sha256File(part) !== p.sha256) {
      rmSync(part, { force: true });
      throw new OfflineError('update_damaged', 'The downloaded update did not match Cynatech\'s signed file, so it was deleted. Pahuna will download it again.');
    }
    renameSync(part, file);
  }

  /** The owner clicked Update now. Checks again, backs up, then starts the installer outside Pahuna. */
  async install(by: string): Promise<{ version: string }> {
    const s = this.status();
    if (s.state !== 'ready' && !(s.state === 'failed' && s.version)) throw new OfflineError('no_update', 'There is no update ready to install.');
    const offer = readJson<UpdateOffer>(this.offerFile);
    if (!offer?.file) throw new OfflineError('no_update', 'There is no update ready to install.');
    const p = verifyUpdateFile(offer.file as SignedUpdateFile, this.o.publicKeyPem);
    const file = join(this.dir, p.file);
    if (!existsSync(file) || statSync(file).size !== p.size || await sha256File(file) !== p.sha256) {
      rmSync(file, { force: true });
      this.st = { state: 'none', installed: this.o.installed };
      void this.check();
      throw new OfflineError('update_damaged', 'The downloaded update was damaged, so Pahuna is downloading it again. Try in a few minutes.');
    }
    // A backup first, so the hotel's data is safe whatever happens.
    await (this.o.takeBackup ? this.o.takeBackup() : backup(this.o.ownerUrl, this.o.backupsDir, this.now()));
    const was: Installing = { version: p.version, from: this.o.installed, at: this.now().toISOString(), by };
    writeFileSync(this.installingFile, JSON.stringify(was));
    try { (this.o.launch ?? launchWindowsTask)(file, join(this.o.home, 'logs', `update-${p.version}.log`)); }
    catch (e) { rmSync(this.installingFile, { force: true }); throw e; }
    this.st = { installed: this.o.installed, version: p.version, whatsNew: offer.whatsNew, whatsNewHi: offer.whatsNewHi, size: p.size, state: 'installing' };
    return { version: p.version };
  }
}

/**
 * Pahuna runs as a SYSTEM task, and the installer ends that task first; a child of Pahuna would be ended with it. So the
 * installer runs as its own one-time SYSTEM task (no window, nothing to click); the next start deletes the task.
 */
function launchWindowsTask(installer: string, logFile: string): void {
  if (process.platform !== 'win32') throw new OfflineError('windows_only', 'Updates install on Windows only.');
  const tr = `"${installer}" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /LOG="${logFile}"`;
  if (tr.length > 261) throw new OfflineError('update_path', 'Pahuna\'s folder path is too long for the Windows task. Use the USB update, or call Cynatech.');
  const run = (args: string[]) => spawnSync('schtasks.exe', args, { stdio: 'ignore', windowsHide: true }).status === 0;
  if (!run(['/Create', '/F', '/TN', UPDATE_TASK, '/SC', 'ONCE', '/ST', '00:00', '/RU', 'SYSTEM', '/RL', 'HIGHEST', '/TR', tr]) || !run(['/Run', '/TN', UPDATE_TASK]))
    throw new OfflineError('update_start', 'Windows did not start the update. Restart the computer and try again, or use the USB update.');
}

function readJson<T>(f: string): T | null {
  try { return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) as T : null; } catch { return null; }
}
