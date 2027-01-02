// Puts Paddock's own items on the Hub: node tools/seed.js <paddock's folder>. It reads there and changes nothing. What doesn't pass stays out, and is reported.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import * as F from '../../paddock/docs/js/format.js'; import { add, look, makeKey, pictures, readIndex, report, writeIndex } from './hub.js'; import { starterPictures } from './starters.js';
const from = process.argv[2]; if (!from) throw new Error('Give Paddock’s folder.');
const code = readFileSync(join(from, 'ui/themes.js'), 'utf8'); const built = new Function(`${code.slice(code.indexOf('const THEMES'), code.indexOf('// Themes downloaded'))};return THEMES`)();
const said = new Function(`${readFileSync(join(from, 'docs/gallery/data.js'), 'utf8')};return GALLERY`)().themes; const extra = JSON.parse(readFileSync(join(from, 'docs/extras/extras.json'), 'utf8')).themes.map((t) => ({ ...t, id: t.id.replace(/^x-/, ''), page: t.page.split(' ').map((c) => `#${c}`), term: t.term.split(' ').map((c) => `#${c}`) }));
const FEATURED = ['midnight', 'harbour', 'pine', 'paper-boat', 'quick-prompts', 'starrybear', 'strawmilk', 'sage']; const named = (names, l) => Object.fromEntries(names.map((k, i) => [k, l[i]]));
const items = []; const put = (m, body, more = {}) => items.push({ m: { paddock: 1, version: '1.0.0', licence: 'MIT', ...m }, body, ...more }); const out = [];
for (const t of [...built, ...extra]) {
  const f = said.find((x) => x.id === t.id)?.from; if (f && !f.license) { out.push(`${t.name}: left out, as no open licence is published for ${f.name}.`); continue; }
  const about = f ? `Based on ${f.name} by ${f.by} (${f.license}), with softer tones for Paddock.` : `A ${t.kind} theme that comes with Paddock.`;
  put({ type: 'theme', id: t.id, name: t.name, about, file: `${t.id}.json`, tags: [t.kind, ...(f ? [] : ['original'])] }, `${JSON.stringify({ theme: 1, kind: t.kind, page: named(F.PAGE, t.page), term: named(F.TERM, t.term) }, null, 1)}\n`);
}
// Of Paddock's effects these are made of a pattern alone. Letter boxes and Ruled paper follow the size of the letters, and Falling letters moves: the format has neither.
const fx = (id, name, about, layer) => put({ type: 'effect', id, name, about, file: `${id}.json`, tags: ['calm'] }, `${JSON.stringify({ effect: 1, layers: [layer] }, null, 1)}\n`);
fx('warm', 'Warm', 'A thin amber veil over the terminal.', { colour: '#ffb45c', alpha: 0.035, pattern: 'fill' });
fx('soft-lines', 'Soft lines', 'Fine dark lines, as on an old screen.', { colour: '#000000', alpha: 0.14, pattern: 'lines', size: 3, width: 1, angle: 0 });
fx('dot-matrix', 'Dot matrix', 'A fine dark grid that makes dots of the letters.', { colour: '#000000', alpha: 0.4, pattern: 'grid', size: 3, width: 1, angle: 0 });
for (const [id, name, about, tags] of [['water', 'Water', 'A glass ball that fills with water, higher the louder the voice is.', ['water', 'calm']], ['paper-boat', 'Paper boat', 'A folded paper boat that rides the waves of the voice. Look into it from above.', ['water', 'paper']], ['sunrise', 'Sunrise', 'The sun comes up behind the hills when somebody speaks.', ['sun', 'hills']]]) put({ type: 'bubble', id, name, about, file: `${id}.json`, tags }, readFileSync(new URL(`../own/bubbles/${id}.json`, import.meta.url)));
const WHY = { type: 'It sends the prompt you tap to the tab in front.' }; const before = readIndex(); const have = (m) => before.items.find((i) => i.key === `craftpip/${m.id}` && i.version === m.version); const kept = (i, f) => readFileSync(new URL(`../items/${i.key}/${i.version}/${f}`, import.meta.url)); const shots = have({ id: 'notes', version: '1.0.0' }) ? {} : await starterPictures(from);
for (const s of ['focus-timer', 'notes', 'quick-prompts']) { const body = readFileSync(join(from, `ui/starters/${s}.js`), 'utf8'), { head } = F.readPlugin(body); put({ type: 'plugin', id: head.id, name: head.name, version: head.version, about: head.about, file: `${s}.js`, screenshots: ['screenshot.webp'], tags: ['starter'], ...(head.may.length ? { why: Object.fromEntries(head.may.map((k) => [k, WHY[k]])) } : {}) }, body, { shot: shots[s] }); }

makeKey(); const x = readIndex(), chrome = await pictures(), tmp = mkdtempSync(join(tmpdir(), 'hub-seed-')); let n = 0;
try {
  for (const { m, body, shot } of items) {
    const old = have(m); if (old && kept(old, m.file).equals(Buffer.from(body)) && JSON.stringify(JSON.parse(kept(old, 'paddock.json'))) === JSON.stringify(m)) { const i = x.items.find((e) => e.key === old.key); i.featured = FEATURED.includes(m.id); n++; continue; } // nothing new: the same signature
    const dir = join(tmp, `${m.type}-${m.id}`); mkdirSync(dir); writeFileSync(join(dir, 'paddock.json'), `${JSON.stringify(m, null, 1)}\n`); writeFileSync(join(dir, m.file), body); if (shot) writeFileSync(join(dir, 'screenshot.webp'), shot); writeFileSync(join(dir, 'LICENSE'), readFileSync(join(from, 'LICENSE'), 'utf8').replace(/^Copyright .*$/m, 'Copyright (c) 2026 craftpip'));
    const { list } = look(dir, x.items.filter((i) => i.type === 'theme' && i.id !== m.id).map((i) => ({ name: i.name, theme: JSON.parse(readFileSync(new URL(`../items/${i.key}/${i.version}/${i.file}`, import.meta.url), 'utf8')) })));
    if (F.isBad(list)) { out.push(`${m.name}: doesn’t pass.\n${report(list)}`); continue; }
    await add(x, dir, { login: 'craftpip', author: 'Paddock', repo: 'https://github.com/craftpip/paddock', featured: FEATURED.includes(m.id) }, chrome); n++;
  }
  writeIndex(x);
} finally { await chrome.close(); rmSync(tmp, { recursive: true, force: true }); }
console.log(`${n} items listed.\n${out.join('\n')}`);
