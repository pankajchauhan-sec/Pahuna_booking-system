#!/usr/bin/env node
/**
 * Staff help pages: docs/manual/{en,hi}/*.md → apps/web/public/help/{en,hi}/*.html, plus the screenshots (docs/manual/img)
 * and the printable quick cards (docs/manual/cards). They are plain static pages inside the web build, so the Help link
 * opens them on the offline PC without internet: no scripts, no outside fonts.
 * Runs before every web build; run it by hand after editing the manual:  node apps/web/scripts/build-help.mjs
 * Only a small Markdown subset is understood: # headings, paragraphs, - and 1. lists (one nested level), > notes, | tables |,
 * **bold**, `code`, [links](page.md) and ![images](../img/x.png).
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const manual = join(web, '..', '..', 'docs', 'manual');
const out = join(web, 'public', 'help');

const UI = {
  en: { home: 'Pahuna help', other: 'हिंदी', print: 'Print this page', contact: 'Help from Cynatech: +91 94111 34142 (call or WhatsApp) · support@cynatech.in' },
  hi: { home: 'Pahuna मदद', other: 'English', print: 'यह पेज छापें', contact: 'Cynatech से मदद: +91 94111 34142 (कॉल या WhatsApp) · support@cynatech.in' },
};

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const href = h => (/^[a-z]+:/i.test(h) ? h : h.replace(/\.md(#|$)/, '.html$1'));

/** Inline Markdown: code first (its content is left alone), then images, links and bold. */
export function inline(text) {
  return text.split(/(`[^`]+`)/).map(part => {
    if (/^`[^`]+`$/.test(part)) return `<code>${esc(part.slice(1, -1))}</code>`;
    return esc(part)
      .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => `<img src="${src}" alt="${alt}" loading="lazy">`)
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, h) => `<a href="${href(h)}">${t}</a>`)
      .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  }).join('');
}

/** Block Markdown → HTML. */
export function markdown(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n'), html = [];
  let i = 0;
  const isList = l => /^\s*(-|\d+\.)\s+/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m;
    if ((m = /^(#{1,3})\s+(.*)$/.exec(line))) {
      const id = m[2].toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
      html.push(`<h${m[1].length} id="${esc(id)}">${inline(m[2])}</h${m[1].length}>`); i++; continue;
    }
    if (/^\|/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      const cells = r => r.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const [head, , ...body] = rows;
      html.push(`<div class="table"><table><thead><tr>${cells(head).map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${
        body.map(r => `<tr>${cells(r).map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    if (/^>\s?/.test(line)) {
      const q = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ''));
      html.push(`<p class="note">${inline(q.join(' '))}</p>`); continue;
    }
    if (isList(line)) {
      // One level of nesting: an indented list inside an item.
      const items = [], ordered = /^\d+\./.test(line.trim());
      while (i < lines.length && (isList(lines[i]) || (lines[i].trim() && /^\s{2,}/.test(lines[i])))) {
        const l = lines[i++];
        if (/^\s{2,}/.test(l) && items.length) { const last = items[items.length - 1]; last.sub.push(l.trim().replace(/^(-|\d+\.)\s+/, '')); last.subOrdered = /^\d+\./.test(l.trim()); }
        else items.push({ text: l.trim().replace(/^(-|\d+\.)\s+/, ''), sub: [], subOrdered: false });
      }
      const tag = ordered ? 'ol' : 'ul';
      html.push(`<${tag}>${items.map(it => `<li>${inline(it.text)}${it.sub.length ? `<${it.subOrdered ? 'ol' : 'ul'}>${it.sub.map(s => `<li>${inline(s)}</li>`).join('')}</${it.subOrdered ? 'ol' : 'ul'}>` : ''}</li>`).join('')}</${tag}>`);
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|\||>|\s*(-|\d+\.)\s)/.test(lines[i])) para.push(lines[i++].trim());
    const p = para.join(' ');
    html.push(/^!\[[^\]]*\]\([^)]+\)$/.test(p) ? `<figure>${inline(p)}</figure>` : `<p>${inline(p)}</p>`);
  }
  return html.join('\n');
}

export function page(lang, name, md) {
  const title = /^#\s+(.*)$/m.exec(md)?.[1] ?? 'Pahuna', ui = UI[lang], other = lang === 'en' ? 'hi' : 'en';
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title.replace(/\*\*/g, ''))} · ${ui.home}</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="../help.css">
</head>
<body>
<header class="bar"><a class="home" href="index.html"><img src="/mark.svg" alt="" width="24" height="24">${ui.home}</a><a class="lang" href="../${other}/${name}.html" lang="${other}">${ui.other}</a></header>
<main>
${markdown(md)}
</main>
<footer>${esc(ui.contact)}</footer>
</body>
</html>
`;
}

function build() {
  for (const lang of ['en', 'hi']) {
    const dir = join(manual, lang);
    mkdirSync(join(out, lang), { recursive: true });
    for (const f of readdirSync(dir).filter(f => f.endsWith('.md'))) {
      const name = f.slice(0, -3);
      writeFileSync(join(out, lang, `${name}.html`), page(lang, name, readFileSync(join(dir, f), 'utf8')));
    }
  }
  for (const sub of ['img', 'cards']) {
    const from = join(manual, sub);
    if (!existsSync(from)) continue;
    mkdirSync(join(out, sub), { recursive: true });
    for (const f of readdirSync(from)) copyFileSync(join(from, f), join(out, sub, f));
  }
  copyFileSync(join(manual, 'help.css'), join(out, 'help.css'));
  console.log(`Help pages written to ${out}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) build();
