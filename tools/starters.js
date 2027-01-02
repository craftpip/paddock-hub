// Pictures of Paddock's starter plugins: each runs for real, with Paddock's own plugin-kit.js, beside a sample terminal.
import { readFileSync } from 'node:fs'; import { join } from 'node:path'; import { browser } from './chrome.js';
const KEPT = { notes: { text: 'Release on Friday\n\n- check the cart on a phone\n- ask about the new icons\n- write what’s new' }, 'quick-prompts': {}, 'focus-timer': {} };
export async function starterPictures(from) {
  const kit = readFileSync(join(from, 'ui/plugin-kit.js'), 'utf8'), c = await browser(), all = {};
  try { await c.size(720, 420, { scale: 1.5 }); for (const id of Object.keys(KEPT)) { await c.go('/data/tools/starter.html'); for (let i = 0; i < 100 && !(await c.run('!!window.show')); i++) await new Promise((r) => setTimeout(r, 30)); await c.run(`show(${JSON.stringify({ id, kit, code: readFileSync(join(from, `ui/starters/${id}.js`), 'utf8'), kept: KEPT[id] })})`); all[id] = await c.shot(); } } finally { await c.close(); }
  return all;
}
