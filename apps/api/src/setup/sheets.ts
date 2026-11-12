/**
 * Spreadsheets for the setup wizard's import (S10): read the first sheet of an .xlsx, or a .csv, into rows of text;
 * write the templates as .xlsx and .csv. An .xlsx is a ZIP of XML files: fflate (small, no dependencies, works
 * offline) unzips and zips, and the few XML parts a sheet needs are read here, so there is no large spreadsheet library.
 */
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';

export class SheetError extends Error {}
const MAX_UNZIPPED = 20 * 1024 * 1024;

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_m, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()]!);
const escapeXml = (s: string) => s.replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!)
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
/** Drop namespace prefixes from tag names (<x:row> → <row>), which some programs write. */
const plainTags = (xml: string) => xml.replace(/<(\/?)[A-Za-z_][\w.-]*:/g, '<$1');
const attr = (attrs: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs)?.[1];
/** All the text of an element: rich-text runs are several <t> pieces. */
const textOf = (xml: string) => [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(m => unescapeXml(m[1]!)).join('');
const colIndex = (ref: string) => { let n = 0; for (const ch of /^[A-Z]+/.exec(ref)?.[0] ?? '') n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };

export function readXlsx(bytes: Uint8Array): string[][] {
  let files: Record<string, Uint8Array>;
  try {
    let total = 0;
    files = unzipSync(bytes, { filter: f => { total += f.originalSize; if (total > MAX_UNZIPPED) throw new SheetError('too big'); return /^(xl\/|\[Content_Types\])/.test(f.name); } });
  } catch (e) {
    throw new SheetError(e instanceof SheetError ? 'This file is too large to read.' : 'This is not an Excel file Pahuna can read. Save it as .xlsx or .csv and try again.');
  }
  const get = (path: string) => (files[path] ? plainTags(strFromU8(files[path]!)) : null);
  const wb = get('xl/workbook.xml');
  if (!wb) throw new SheetError('This is not an Excel workbook. Save it as .xlsx or .csv and try again.');
  const first = /<sheet\b([^>]*)\/?>/.exec(wb)?.[1] ?? '';
  const rid = attr(first, 'r:id') ?? attr(first, 'id');
  const rels = get('xl/_rels/workbook.xml.rels') ?? '';
  let target = [...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].map(m => m[1]!).find(a => attr(a, 'Id') === rid);
  let path = target ? attr(target, 'Target')! : 'worksheets/sheet1.xml';
  path = path.startsWith('/') ? path.slice(1) : `xl/${path.replace(/^\.\//, '')}`;
  const sheet = get(path) ?? get('xl/worksheets/sheet1.xml');
  if (!sheet) throw new SheetError('The workbook has no sheet to read.');
  const shared = [...(get('xl/sharedStrings.xml') ?? '').matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map(m => textOf(m[1]!));

  const out: string[][] = [];
  let next = 0;
  for (const row of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(row[1]!, 'r') ?? next + 1) - 1;
    next = r + 1;
    if (r > 5000) break;
    const cells: string[] = [];
    let col = 0;
    for (const c of (row[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = c[1]!, inner = c[2] ?? '', ref = attr(a, 'r');
      const i = ref ? colIndex(ref) : col;
      col = i + 1;
      if (i > 50) continue;
      const t = attr(a, 't'), v = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let value = '';
      if (t === 's') value = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') value = textOf(inner);
      else if (t === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
      else if (v !== undefined) value = t === 'str' || t === 'e' ? unescapeXml(v) : String(Number(v)) === 'NaN' ? unescapeXml(v) : String(Number(v));
      cells[i] = value;
    }
    out[r] = Array.from(cells, x => x ?? '');
  }
  return Array.from(out, x => x ?? []);
}

/** CSV as Excel saves it: UTF-8 (with or without BOM), comma, semicolon or tab, quotes doubled inside quotes. */
export function readCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, '');
  const firstLine = s.slice(0, s.search(/\r?\n|$/));
  const sep = [',', ';', '\t'].map(d => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
    if (rows.length > 5000) break;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function readSheet(fileName: string, bytes: Uint8Array): string[][] {
  const name = fileName.toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.txt')) return readCsv(new TextDecoder('utf-8').decode(bytes));
  if (name.endsWith('.xls')) throw new SheetError('This is the old Excel format (.xls). In Excel, choose File → Save As → Excel Workbook (.xlsx), then import that file.');
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return readXlsx(bytes);
  throw new SheetError('Pahuna reads .xlsx and .csv files. Save the sheet in one of these and try again.');
}

// ---- writing ---------------------------------------------------------------------------------------------
const colName = (i: number) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };

function sheetXml(rows: string[][], widths: number[]): string {
  const body = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => `<c r="${colName(ci)}${ri + 1}" t="inlineStr"${ri === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${escapeXml(v)}</t></is></c>`).join('')}</row>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${body}</sheetData></worksheet>`;
}

/** A small .xlsx: the sheet to fill (bold, frozen first row) and a second sheet with the instructions. */
export function writeXlsx(sheets: { name: string; rows: string[][] }[]): Uint8Array {
  const widths = (rows: string[][]) => (rows[0] ?? []).map((_, i) => Math.min(60, Math.max(10, ...rows.map(r => (r[i] ?? '').length + 2))));
  const files: Zippable = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
      + `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
      + `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`
      + `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
      + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') + `</Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
      + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>`
      + sheets.map((s, i) => `<sheet name="${escapeXml(s.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') + `</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
      + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
      + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
      + `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>`
      + `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>`
      + `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`
      + `<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`),
  };
  sheets.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheetXml(s.rows, widths(s.rows))); });
  return zipSync(files, { level: 6 });
}

const FORMULA = /^(?:[=+@\t\r]|-(?![\d.]))/;
const csvCell = (v: string) => { const x = FORMULA.test(v) ? `'${v}` : v; return /[",\r\n;]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
/** UTF-8 with a BOM so Excel shows Hindi correctly; a leading = + - @ is defused so a cell can't become a formula. */
export const writeCsv = (rows: (string | number | boolean | null | undefined)[][]) =>
  '﻿' + rows.map(r => r.map(v => csvCell(v == null ? '' : String(v))).join(',')).join('\r\n') + '\r\n';
