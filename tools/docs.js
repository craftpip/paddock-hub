// The docs: src/docs/*.md to docs/<name>/index.html and index.txt, docs/all.txt, and llms.txt. Called by build.js.
import { readdirSync } from 'node:fs'; import { join } from 'node:path'; import { ROOT } from './chrome.js'; import config from '../config.js';
const esc = (t) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt()};`); const slug = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const inline = (t) => t.split(/(`[^`]+`)/).map((p) => (/^`[^`]+`$/.test(p) ? `<code>${esc(p.slice(1, -1))}</code>` : esc(p).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>'))).join('');
/** Inline marks can have code inside: **`x`** and [`x`](y). So code is set aside first. */
const marks = (t) => { const kept = []; const u = t.replace(/`([^`]+)`/g, (_, c) => `\u0001${kept.push(`<code>${esc(c)}</code>`) - 1}\u0002`); return inline(u).replace(/\u0001(\d+)\u0002/g, (_, n) => kept[n]); };
export function html(md) {
  const out = [], lines = md.split('\n'), heads = []; let i = 0;
  while (i < lines.length) {
    const l = lines[i]; let m;
    if (!l.trim()) { i++; continue; }
    if ((m = /^\s*```(\w*)/.exec(l))) { const code = []; i++; while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]); i++; out.push(`<pre tabindex="0"><code>${esc(code.join('\n'))}</code></pre>`); continue; }
    if ((m = /^(#{1,4}) (.+)/.exec(l))) { const n = m[1].length, id = slug(m[2]); if (n === 2) heads.push([id, m[2]]); out.push(`<h${n} id="${id}">${marks(m[2])}</h${n}>`); i++; continue; }
    if (/^\|/.test(l)) { const rows = []; while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++].replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim())); const [head, , ...body] = rows; out.push(`<div class="table" tabindex="0"><table><thead><tr>${head.map((c) => `<th>${marks(c)}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${marks(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`); continue; }
    if (/^(-|\d+\.) /.test(l)) { const ol = /^\d/.test(l), first = ol ? parseInt(l, 10) : 1, items = []; while (i < lines.length && ((ol ? /^\d+\. / : /^- /).test(lines[i]) || /^ {2,}\S/.test(lines[i]))) { const t = lines[i++]; if (/^ {2,}- /.test(t)) items.at(-1).kids.push(t.trim().slice(2)); else if (/^ /.test(t)) items.at(-1).t += ` ${t.trim()}`; else items.push({ t: t.replace(/^(-|\d+\.) /, ''), kids: [] }); } out.push(`<${ol ? `ol${first > 1 ? ` start="${first}"` : ''}` : 'ul'}>${items.map((x) => `<li>${marks(x.t)}${x.kids.length ? `<ul>${x.kids.map((k) => `<li>${marks(k)}</li>`).join('')}</ul>` : ''}</li>`).join('')}</${ol ? 'ol' : 'ul'}>`); continue; }
    const p = []; while (i < lines.length && lines[i].trim() && !/^(#|\||- |\d+\. |\s*```)/.test(lines[i])) p.push(lines[i++]); out.push(`<p>${marks(p.join(' '))}</p>`);
  }
  return { html: out.join('\n'), heads };
}
export function pages() {
  const read = (p) => readFileSync(join(ROOT, p), 'utf8'); return readdirSync(join(ROOT, 'src/docs')).filter((f) => f.endsWith('.md')).sort().map((f) => { const [, title, about, rest] = /^# (.+)\nabout: (.+)\n([\s\S]*)$/.exec(read(`src/docs/${f}`)); const name = f.replace(/^\d+-|\.md$/g, ''); return { name: name === 'index' ? '' : name, title, about, md: rest.replace('{{plugin-guide}}', () => read('src/plugin-guide.md').replace(/^# .+\n+/, '')).trim() }; });
}
import { readFileSync } from 'node:fs';
export default async function docs({ page, write }) {
  const all = pages(), text = (p) => `# ${p.title}\n\n${p.about}\n\n${p.md}\n`; const nav = (p) => `<nav class="docNav" aria-label="Docs"><ul>${all.map((x) => `<li><a href="{root}docs/${x.name ? `${x.name}/` : ''}"${x === p ? ' aria-current="page"' : ''}>${x.name ? x.title : 'Overview'}</a></li>`).join('')}</ul></nav>`;
  all.forEach((p, n) => { const dir = `docs/${p.name ? `${p.name}/` : ''}`, { html: body, heads } = html(p.md), next = all[n + 1], before = all[n - 1]; write(`${dir}index.txt`, text(p));
    page({ path: `${dir}index.html`, title: p.name ? `${p.title}: Paddock docs` : 'Paddock docs', about: p.about, text: 'index.txt', head: '<link rel="stylesheet" href="{root}css/docs.css">', body: { top: `<div class="say"><h1>${p.title}</h1><p class="lead">${esc(p.about)}</p></div>`, main: `<div class="in docs">${nav(p)}<article>${heads.length > 3 ? `<details class="more onPage"><summary>On this page</summary><ul>${heads.map(([id, t]) => `<li><a href="#${id}">${marks(t)}</a></li>`).join('')}</ul></details>` : ''}
${body}
<p class="pager">${before ? `<a href="{root}docs/${before.name ? `${before.name}/` : ''}">← ${before.name ? before.title : 'Overview'}</a>` : ''}${next ? `<a href="{root}docs/${next.name}/">${next.title} →</a>` : ''}</p><p class="note"><a href="index.txt">This page as plain text</a></p></article></div>` } }); });
  write('docs/all.txt', all.filter((p) => p.name).map(text).join('\n\n'));
  write('llms.txt', `# Paddock\n\n> Terminals on all your devices, as tabs in one web page, made for coding agents. Paddock Hub is where people share themes, effects, bubbles and plugins for it.\n\n## Docs, as plain text\n\n${all.filter((p) => p.name).map((p) => `- [${p.title}](${config.site}/docs/${p.name}/index.txt): ${p.about}`).join('\n')}\n- [All of it in one file](${config.site}/docs/all.txt)\n\n## The listing\n\n- [index.json](${config.site}/index.json): every item on the Hub, signed\n- [The format](${config.site}/FORMAT.md)\n`);
}
