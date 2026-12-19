// Renders the Pahuna ads with headless Microsoft Edge (no other tools needed for banners).
//   node docs/marketing/ads/render.mjs banners <outDir>                     → PNG per ad and language
//   node docs/marketing/ads/render.mjs video <outDir> <ffmpeg.exe> [only]   → MP4 per format and language (H.264, WhatsApp-ready)
//   (set PAHUNA_AD_PAGE=solution for the longer "solution" film in solution.html; the default is video.html)
//   node docs/marketing/ads/render.mjs frames <outDir> <lang> <story|square> <t1,t2,…>  → still frames to check the video
//   (chunk <framesDir> <lang> <fmt> <from> <to>: used by video; one fresh Edge per 90 frames, because a long-running
//   headless Edge slows to a stop after a few hundred full-size screenshots)
// Video frames are taken one by one at exact times (the animation is paused and moved by seek(t)), so it is smooth
// whatever the speed of this PC.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const PAGE = process.env.PAHUNA_AD_PAGE === 'solution' ? 'solution' : 'video', NAME = PAGE === 'solution' ? 'pahuna-solution' : 'pahuna-ad';
const [mode, outDir, ffmpeg, only] = process.argv.slice(2);
if (!['banners', 'video', 'frames', 'chunk'].includes(mode) || !outDir) { console.error('usage: render.mjs banners|video <outDir> [ffmpeg] [only]'); process.exit(2); }
mkdirSync(outDir, { recursive: true });
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const port = 9400 + Math.floor(Math.random() * 400), prof = mkdtempSync(join(tmpdir(), 'ads-'));
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--hide-scrollbars', '--allow-file-access-from-files', '--force-color-profile=srgb', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let target;
for (let i = 0; i < 80 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); } catch { /* starting */ } }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const waiting = new Map();
ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
const send = (method, params = {}) => new Promise(r => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const evaluate = async expr => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
// Seek, then wait for any font file the new frame needs (Hindi glyphs load on first use) and a moment to paint.
const settle = t => `(async () => { window.seek(${t}); void document.body.offsetHeight; await document.fonts.ready; await new Promise(r => setTimeout(r, 80)); })()`;
const open = async (file, w, h) => {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: pathToFileURL(join(here, file)).href.replace(/%3F/g, '?') });
  for (let i = 0; i < 100; i++) { await sleep(150); if (await evaluate('document.readyState') === 'complete') break; }
};

try {
  if (mode === 'chunk') {
    const [, , lang, fmt, from, to] = process.argv.slice(2);
    const [w, h] = fmt === 'square' ? [1080, 1080] : [1080, 1920];
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `${pathToFileURL(join(here, `${PAGE}.html`)).href}?lang=${lang}&f=${fmt}` });
    await sleep(800); await evaluate('window.VIDEO_READY'); await sleep(3500); // Edge paints web-font text only after its ~3 s block period
    for (let i = Number(from); i < Number(to); i++) {
      await evaluate(settle((i / 30).toFixed(4)));
      if (i === Number(from)) await send('Page.captureScreenshot', { format: 'jpeg', quality: 10 }); // the first capture after loading lags one frame: take it twice
      const s = await send('Page.captureScreenshot', { fromSurface: true, format: 'jpeg', quality: 94, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } });
      writeFileSync(join(outDir, `f${String(i).padStart(5, '0')}.jpg`), Buffer.from(s.result.data, 'base64'));
    }
  } else if (mode === 'frames') {
    const [, , lang, fmt, times] = process.argv.slice(2);
    const [w, h] = fmt === 'square' ? [1080, 1080] : [1080, 1920];
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `${pathToFileURL(join(here, `${PAGE}.html`)).href}?lang=${lang}&f=${fmt}` });
    await sleep(800); await evaluate('window.VIDEO_READY'); await sleep(3500); // Edge paints web-font text only after its ~3 s block period
    for (const t of times.split(',')) {
      await evaluate(settle(t));
      await send('Page.captureScreenshot', { format: 'jpeg', quality: 10 }); // see chunk: a capture can lag one frame
      const s = await send('Page.captureScreenshot', { fromSurface: true, format: 'jpeg', quality: 80, clip: { x: 0, y: 0, width: w, height: h, scale: 0.5 } });
      const f = join(outDir, `frame-${fmt}-${lang}-${t}.jpg`); writeFileSync(f, Buffer.from(s.result.data, 'base64')); console.log(f);
    }
  } else if (mode === 'banners') {
    for (const lang of ['en', 'hi']) {
      await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 2000, deviceScaleFactor: 1, mobile: false });
      await send('Page.navigate', { url: `${pathToFileURL(join(here, 'banners.html')).href}?lang=${lang}` });
      await sleep(800);
      await evaluate('window.ADS_READY'); await sleep(600);
      const ads = await evaluate(`[...document.querySelectorAll('.ad')].map(a => { const r = a.getBoundingClientRect(); return { name: a.dataset.name, x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; })`);
      for (const a of ads) {
        if (only && !a.name.includes(only)) continue;
        const s = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: a.x, y: a.y, width: a.w, height: a.h, scale: 1 } });
        const f = join(outDir, `pahuna-${a.name}-${lang}.png`);
        writeFileSync(f, Buffer.from(s.result.data, 'base64'));
        console.log(f, `${a.w}×${a.h}`);
      }
    }
  } else {
    const FPS = 30;
    for (const [fmt, w, h] of [['story', 1080, 1920], ['square', 1080, 1080]]) {
      for (const lang of ['en', 'hi']) {
        const name = `${NAME}-${fmt}-${lang}`;
        if (only && !name.includes(only)) continue;
        await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
        await send('Page.navigate', { url: `${pathToFileURL(join(here, `${PAGE}.html`)).href}?lang=${lang}&f=${fmt}` });
        await sleep(800);
        const total = await evaluate('window.VIDEO_READY');
        const frames = Math.round(total * FPS), dir = mkdtempSync(join(tmpdir(), 'frames-'));
        for (let from = 0; from < frames; from += 90) {
          const to = Math.min(frames, from + 90);
          let ok = false;
          for (let tries = 0; tries < 3 && !ok; tries++) {
            const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'chunk', dir, lang, fmt, String(from), String(to)], { stdio: 'inherit', timeout: 10 * 60_000 });
            ok = r.status === 0 && existsSync(join(dir, `f${String(to - 1).padStart(5, '0')}.jpg`));
          }
          if (!ok) throw new Error(`frames ${from}–${to} of ${name} would not render`);
          console.log(`${name}: ${to}/${frames} frames`);
        }
        const out = join(outDir, `${name}.mp4`);
        const r = spawnSync(ffmpeg, ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(dir, 'f%05d.jpg'),
          '-f', 'lavfi', '-t', String(total), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
          '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.1', '-pix_fmt', 'yuv420p', '-crf', '20', '-preset', 'slow',
          '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', out], { stdio: 'inherit' });
        rmSync(dir, { recursive: true, force: true });
        if (r.status !== 0) throw new Error(`ffmpeg failed for ${name}`);
        console.log(out, `${w}×${h}, ${total}s`);
      }
    }
  }
} finally {
  ws.close(); edge.kill();
  await sleep(500); try { rmSync(prof, { recursive: true, force: true }); } catch { /* Edge still closing */ }
}
