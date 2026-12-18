import { describe, expect, it } from 'vitest';
import { checkLogo, logoInfo } from '../src/validation.js';

const png = (w: number, h: number, extra = 0) => {
  const b = Buffer.alloc(33 + extra);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return `data:image/png;base64,${b.toString('base64')}`;
};
const webpX = (w: number, h: number) => {
  const b = Buffer.alloc(40);
  b.write('RIFF', 0, 'latin1'); b.write('WEBP', 8, 'latin1'); b.write('VP8X', 12, 'latin1');
  b.writeUIntLE(w - 1, 24, 3); b.writeUIntLE(h - 1, 27, 3);
  return `data:image/webp;base64,${b.toString('base64')}`;
};

describe('logos', () => {
  it('reads the size of an uploaded PNG or WebP from its header', () => {
    expect(logoInfo(png(320, 200))).toMatchObject({ type: 'png', width: 320, height: 200 });
    expect(logoInfo(webpX(300, 120))).toMatchObject({ type: 'webp', width: 300, height: 120 });
    expect(logoInfo('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
    expect(logoInfo('data:image/png;base64,aGVsbG8gd29ybGQgaGVsbG8gd29ybGQgaGVsbG8=')).toBeNull();
  });
  it('accepts a small picture or an https link; refuses a big one, http and other files', () => {
    expect(checkLogo(png(320, 320)).ok).toBe(true);
    expect(checkLogo('https://example.com/logo.png').ok).toBe(true);
    expect(checkLogo(png(2000, 1000))).toMatchObject({ ok: false, code: 'logo_big' });
    expect(checkLogo(png(300, 300, 120_000))).toMatchObject({ ok: false, code: 'logo_big' });
    expect(checkLogo('http://example.com/logo.png')).toMatchObject({ ok: false, code: 'logo' });
    expect(checkLogo('data:text/html;base64,PGgxPg==')).toMatchObject({ ok: false, code: 'logo' });
  });
});
