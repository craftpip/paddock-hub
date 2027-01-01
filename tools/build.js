// Writes the pages from src/pages and src/docs: node tools/build.js. The pages are kept in the repo, so GitHub Pages only serves files.
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'; import { dirname, join } from 'node:path'; import { ROOT } from './chrome.js'; import config from '../config.js';
const read = (p) => readFileSync(join(ROOT, p), 'utf8'), write = (p, t) => { mkdirSync(dirname(join(ROOT, p)), { recursive: true }); writeFileSync(join(ROOT, p), t); }; const esc = (t) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt()};`);
const program = config.program ? new URL(config.program).origin : ''; const LINKS = [['themes', 'Themes'], ['bubbles', 'Bubbles'], ['effects', 'Effects'], ['plugins', 'Plugins'], ['make', 'Make'], ['docs', 'Docs'], ['publish', 'Publish']];
export function page({ path, title, about, body, scripts = [], type = '', head = '', text = '' }) {
  const up = '../'.repeat(path.split('/').length - 1) || './', here = path.split('/')[0]; const root = path === '404.html' ? `${new URL(config.site).pathname.replace(/\/$/, '')}/` : up;
  write(path, `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'${program && ` ${program}`}; form-action 'self'${program && ` ${program}`}; base-uri 'none'">
<title>${esc(title)}</title>
<meta name="description" content="${esc(about)}">
<meta name="theme-color" content="#e98b62">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(about)}">${path === '404.html' ? '' : `<meta property="og:url" content="${config.site}/${path.replace(/index\.html$/, '')}">`}
<link rel="icon" href="${root}img/icon.png">${text ? `\n<link rel="alternate" type="text/plain" href="${text}">` : ''}
<link rel="preload" href="${root}font/geist.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${root}css/window.css"><link rel="stylesheet" href="${root}css/hub.css">${head.replaceAll('{root}', root)}
<script src="${root}js/shade.js"></script>
</head>
<body${type ? ` data-type="${type}"` : ''}>
<header class="top"><div class="in"><nav aria-label="Main"><a class="name" href="${root}"><img src="${root}img/icon.png" width="26" height="26" alt="">Paddock Hub</a><div class="links">${LINKS.map(([p, n]) => `<a href="${root}${p}/"${p === here ? ' aria-current="page"' : ''}>${n}</a>`).join('')}</div><button type="button" id="shade">Light</button></nav>
{top}</div></header>
<main>
<noscript><p class="in" style="padding-top:30px">The lists and previews here need JavaScript. Without it, the <a href="${root}docs/">docs</a> and the listing itself, <a href="${root}index.json">index.json</a>, can be read.</p></noscript>
{main}
</main>
<footer><div class="in"><span>Everything on the Hub is free.</span><a data-support hidden>Support Paddock</a><a href="${config.paddock}">Paddock on GitHub</a><a href="${config.repo}">The Hub on GitHub</a><a href="${root}docs/safe/">Running it safely</a></div></footer>
<script type="module" src="${root}js/page.js"></script>${scripts.map((s) => `<script type="module" src="${root}js/${s}.js"></script>`).join('')}
</body>
</html>
`.replace('{top}', () => (body.top || '').replaceAll('{root}', root)).replace('{main}', () => body.main.replaceAll('{root}', root)));
}
/** src/pages/*.html: a first comment with { path, title, about, scripts, type } in JSON, then the top, a line with <!-- main -->, and the rest. */
const split = (t) => { const m = /^<!--\s*(\{[\s\S]*?\})\s*-->\n/.exec(t); const rest = t.slice(m[0].length), at = rest.indexOf('<!-- main -->'); return { ...JSON.parse(m[1]), body: { top: at < 0 ? '' : rest.slice(0, at), main: at < 0 ? rest : rest.slice(at + 13) } }; };
const HOW = read('src/how.html');
for (const f of readdirSync(join(ROOT, 'src/pages'))) { const p = split(read(`src/pages/${f}`).replaceAll('{how}', HOW)); for (const one of p.each || [{}]) { let s = JSON.stringify({ ...p, each: undefined }); for (const [k, v] of Object.entries(one)) s = s.replaceAll(`{${k}}`, JSON.stringify(v).slice(1, -1)); page(JSON.parse(s)); } }
if (existsSync(join(ROOT, 'src/docs'))) await (await import('./docs.js')).default({ page, write, read, esc });
