/**
 * ESC/POS for the thermal printers kitchens and counters already have (58 mm = 384 dots, 80 mm = 576 dots).
 * Two ways to print: plain text (fast, Latin script only: what most printers' fonts have), and a picture of the whole
 * slip (raster, GS v 0) for Hindi. Devanagari needs real text shaping (conjuncts, matras), which the browser does when
 * it draws the slip on a canvas; the picture then prints on any printer. Pure: bytes in, bytes out.
 */

export type PaperWidth = 58 | 80;
export const DOTS: Record<PaperWidth, number> = { 58: 384, 80: 576 };
export const CHARS: Record<PaperWidth, number> = { 58: 32, 80: 48 };

const ESC = 0x1b, GS = 0x1d;
export class EscPos {
  private readonly out: number[] = [ESC, 0x40]; // initialise
  constructor(readonly width: PaperWidth = 80) {}
  /** Latin text only: anything else becomes "?" (use raster() for Hindi). */
  text(s: string): this {
    for (const ch of s.normalize('NFKD')) {
      const c = ch.charCodeAt(0);
      if (c === 0x0a || (c >= 0x20 && c < 0x7f)) this.out.push(c);
      else if (c >= 0x300 && c < 0x370) continue; // accents split off by NFKD
      else this.out.push(0x3f);
    }
    return this;
  }
  line(s = ''): this { return this.text(`${s}\n`); }
  bold(on = true): this { this.out.push(ESC, 0x45, on ? 1 : 0); return this; }
  /** 1 = normal; 2 = double width and height. */
  size(n: 1 | 2): this { this.out.push(GS, 0x21, n === 2 ? 0x11 : 0x00); return this; }
  align(a: 'left' | 'center' | 'right'): this { this.out.push(ESC, 0x61, a === 'left' ? 0 : a === 'center' ? 1 : 2); return this; }
  /** Left and right text on one line, padded to the paper width. */
  pair(left: string, right: string, chars = CHARS[this.width]): this {
    const room = Math.max(1, chars - right.length - 1);
    const l = left.length > room ? `${left.slice(0, room - 1)}…`.replace('…', '.') : left;
    return this.line(`${l}${' '.repeat(chars - l.length - right.length)}${right}`);
  }
  rule(ch = '-'): this { return this.line(ch.repeat(CHARS[this.width])); }
  feed(n = 1): this { this.out.push(ESC, 0x64, n); return this; }
  /** A 1-bit picture, rows of `widthDots` bits, MSB first (1 = black). GS v 0, normal density. */
  raster(bits: Uint8Array, widthDots: number, heightDots: number): this {
    const bytesPerRow = Math.ceil(widthDots / 8);
    if (bits.length !== bytesPerRow * heightDots) throw new RangeError('raster size mismatch');
    // Printers buffer a limited number of rows per command: send in bands of 256 rows.
    for (let y = 0; y < heightDots; y += 256) {
      const h = Math.min(256, heightDots - y);
      this.out.push(GS, 0x76, 0x30, 0, bytesPerRow & 0xff, bytesPerRow >> 8, h & 0xff, h >> 8);
      for (let i = y * bytesPerRow; i < (y + h) * bytesPerRow; i++) this.out.push(bits[i]!);
    }
    return this;
  }
  /** Feed past the cutter and cut (partial cut: the slip stays hanging, as kitchens like it). */
  cut(): this { this.out.push(GS, 0x56, 0x42, 0x03); return this; }
  /** Open the cash drawer wired to the printer. */
  drawer(): this { this.out.push(ESC, 0x70, 0x00, 0x19, 0xfa); return this; }
  bytes(): Uint8Array { return Uint8Array.from(this.out); }
}

/** A grey picture (0–255 per pixel, row by row) to 1-bit, black where darker than the threshold. */
export function toBits(gray: Uint8Array | Uint8ClampedArray, width: number, height: number, threshold = 160): Uint8Array {
  const bpr = Math.ceil(width / 8), out = new Uint8Array(bpr * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++)
    if (gray[y * width + x]! < threshold) { const i = y * bpr + (x >> 3); out[i] = out[i]! | (0x80 >> (x & 7)); }
  return out;
}
