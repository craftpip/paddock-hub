// Writes the pages from src/pages and src/docs: node tools/build.js. The pages are kept in the repo, so GitHub Pages only serves files.
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'; import { dirname, join } from 'node:path'; import { ROOT } from './chrome.js'; import config from '../config.js';
const read = (p) => readFileSync(join(ROOT, p), 'utf8'), write = (p, t) => { mkdirSync(dirname(join(ROOT, p)), { recursive: true }); writeFileSync(join(ROOT, p), t); }; const esc = (t) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt()};`);
const program = config.program ? new URL(config.program).origin : ''; const HOME = new URL('..', `${config.site}/`).href.replace(/hub\/$/, ''); const LINKS = [['', 'Hub'], ['themes', 'Themes'], ['bubbles', 'Bubbles'], ['effects', 'Effects'], ['plugins', 'Plugins'], ['make', 'Make'], ['docs', 'Docs'], ['publish', 'Publish']];
const icon = (...d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d.map((x, i) => `<path d="${x}"${i ? ' class="line"' : ''}/>`).join('')}</svg>`;
export function page({ path, title, about, body, scripts = [], type = '', head = '', text = '' }) {
  const up = '../'.repeat(path.split('/').length - 1) || './', here = path.split('/')[0]; const root = path === '404.html' ? `${new URL(config.site).pathname.replace(/\/$/, '')}/` : up;
  const twice = `${body.top || ''}${body.main}`.match(/ id="[^"]+"/g)?.find((x, n, l) => l.indexOf(x) !== n || / id="(bar|menu|finder|shade|main|hubToast|found0|hubSearch)"/.test(x)); if (twice) throw new Error(`${path}:${twice} is there twice.`);
  write(path, `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'${program && ` ${program}`}; form-action 'self'${program && ` ${program}`}; base-uri 'none'">
<title>${esc(title)}</title>
<meta name="description" content="${esc(about)}">
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme:light)"><meta name="theme-color" content="#202124" media="(prefers-color-scheme:dark)">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(about)}">${path === '404.html' ? '' : `<meta property="og:url" content="${config.site}/${path.replace(/index\.html$/, '')}">`}
<link rel="icon" href="${root}img/icon.png">${text ? `\n<link rel="alternate" type="text/plain" href="${text}">` : ''}
<link rel="preload" href="${root}font/google-sans-flex.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="${root}font/roboto.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${root}css/site.css"><link rel="stylesheet" href="${root}css/window.css"><link rel="stylesheet" href="${root}css/hub.css">${head.replaceAll('{root}', root)}
<script src="${root}js/shade.js"></script>
</head>
<body${type ? ` data-type="${type}"` : ''}>
<a class="skip" href="#main">Skip to the content</a>
<header class="bar" id="bar"><button type="button" class="ic needsJs" id="menu" aria-label="Menu" aria-haspopup="dialog">${icon('M3 6h18M3 12h18M3 18h18')}</button><a class="name" href="${HOME}"><img src="${root}img/icon.png" width="28" height="28" alt="">Paddock</a><nav class="links" aria-label="Main">${LINKS.map(([p, n]) => `<a href="${root}${p && `${p}/`}"${p === (here === 'index.html' ? '' : here) ? ' aria-current="page"' : ''}>${n}</a>`).join('')}</nav><button type="button" class="find0 needsJs" id="finder" aria-haspopup="dialog" aria-label="Search the docs and the items" aria-keyshortcuts="/">${icon('M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13zM15.300 15.300L20.500 20.500')}<span>Search</span><kbd>/</kbd></button><button type="button" class="ic needsJs" id="shade" aria-label="Dark or light">${icon('M12 3.500a8.500 8.500 0 1 0 0 17z', 'M12 3.500a8.500 8.500 0 0 1 0 17')}</button></header>
<main id="main" tabindex="-1">
${body.top ? `<div class="hero"><div class="in">\n${body.top}</div></div>` : ''}<noscript><p class="in" style="padding-top:30px">The lists and previews here need JavaScript. Without it, the <a href="${root}docs/">docs</a> and the listing itself, <a href="${root}index.json">index.json</a>, can be read.</p></noscript>
{main}
</main>
<footer><div class="in foot"><div><p>Paddock</p><a href="${HOME}">What it is</a><a href="${HOME}#install">Install it</a><a href="${config.paddock}">Paddock on GitHub</a></div><div><p>The Hub</p>${LINKS.slice(1, 6).map(([p, n]) => `<a href="${root}${p}/">${n}</a>`).join('')}<a href="${root}publish/">Publish</a></div><div><p>Help</p><a href="${root}docs/">Docs</a><a href="${root}docs/safe/">Running it safely</a><a href="${root}docs/troubleshooting/">Troubleshooting</a><a href="${config.repo}">The Hub on GitHub</a><a data-support hidden>Support Paddock</a></div></div><div class="in footEnd">Everything on the Hub is free.</div></footer>
<script type="module" src="${root}js/page.js"></script>${scripts.map((s) => `<script type="module" src="${root}js/${s}.js"></script>`).join('')}
</body>
</html>
`.replace('{main}', () => body.main).replaceAll('{root}', root));
}
/** src/pages/*.html: a first comment with { path, title, about, scripts, type } in JSON, then the top, a line with <!-- main -->, and the rest. */
const split = (t) => { const m = /^<!--\s*(\{[\s\S]*?\})\s*-->\n/.exec(t); const rest = t.slice(m[0].length), at = rest.indexOf('<!-- main -->'); return { ...JSON.parse(m[1]), body: { top: at < 0 ? '' : rest.slice(0, at), main: at < 0 ? rest : rest.slice(at + 13) } }; };
const HOW = read('src/how.html');
for (const f of readdirSync(join(ROOT, 'src/pages'))) { const p = split(read(`src/pages/${f}`).replaceAll('{how}', HOW)); for (const one of p.each || [{}]) { let s = JSON.stringify({ ...p, each: undefined }); for (const [k, v] of Object.entries(one)) s = s.replaceAll(`{${k}}`, JSON.stringify(v).slice(1, -1)); page(JSON.parse(s)); } }
if (existsSync(join(ROOT, 'src/docs'))) await (await import('./docs.js')).default({ page, write, read, esc });
