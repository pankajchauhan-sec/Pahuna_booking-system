/**
 * Draws a Hindi KOT as a picture for a thermal printer. Printer fonts can't join Devanagari letters (conjuncts,
 * matras), but the browser can: we draw the slip on a canvas, turn it into black-and-white dots, and the API sends it
 * to the printer as an ESC/POS image. Big table name, then quantity × dish with the kitchen's notes in bold.
 */
import { DOTS, toBits, type PaperWidth } from '@pahuna/domain';

export interface KotDrawing { where: string; title: string; lines: { qty: number; name: string; notes: string[] }[]; footer: string }

export function kotPicture(k: KotDrawing, paper: PaperWidth): { width: number; height: number; bits: string } {
  const width = DOTS[paper], pad = 8, font = '"Noto Sans Devanagari", "Nirmala UI", "Mangal", sans-serif';
  const c = document.createElement('canvas'), g = c.getContext('2d')!;
  // Lay out first (wrapping long dish names), then draw on a canvas of the right height.
  const rows: { text: string; size: number; bold: boolean; center?: boolean; gap?: number }[] = [
    { text: k.where, size: paper === 80 ? 56 : 44, bold: true, center: true },
    { text: k.title, size: 26, bold: false, center: true, gap: 6 },
  ];
  const wrap = (text: string, size: number, bold: boolean, indent = 0) => {
    g.font = `${bold ? 'bold ' : ''}${size}px ${font}`;
    const out: string[] = [];
    let line = '';
    for (const word of text.split(' ')) {
      const next = line ? `${line} ${word}` : word;
      if (g.measureText(next).width > width - pad * 2 - indent && line) { out.push(line); line = word; } else line = next;
    }
    return [...out, line];
  };
  for (const l of k.lines) {
    wrap(`${l.qty} × ${l.name}`, 38, true).forEach((text, i) => rows.push({ text, size: 38, bold: true, gap: i ? 0 : 10 }));
    for (const n of l.notes) wrap(`» ${n}`, 28, true, 24).forEach(text => rows.push({ text: `   ${text}`, size: 28, bold: true }));
  }
  rows.push({ text: k.footer, size: 22, bold: false, center: true, gap: 14 });
  const height = rows.reduce((h, r) => h + Math.round(r.size * 1.35) + (r.gap ?? 0), pad * 2);
  c.width = width; c.height = height;
  g.fillStyle = '#fff'; g.fillRect(0, 0, width, height); g.fillStyle = '#000'; g.textBaseline = 'top';
  let y = pad;
  for (const r of rows) {
    y += r.gap ?? 0;
    g.font = `${r.bold ? 'bold ' : ''}${r.size}px ${font}`;
    g.textAlign = r.center ? 'center' : 'left';
    g.fillText(r.text, r.center ? width / 2 : pad, y);
    y += Math.round(r.size * 1.35);
  }
  const rgba = g.getImageData(0, 0, width, height).data, gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) gray[i] = (rgba[i * 4]! * 299 + rgba[i * 4 + 1]! * 587 + rgba[i * 4 + 2]! * 114) / 1000;
  const bits = toBits(gray, width, height);
  let bin = '';
  for (let i = 0; i < bits.length; i += 0x8000) bin += String.fromCharCode(...bits.subarray(i, i + 0x8000));
  return { width, height, bits: btoa(bin) };
}
