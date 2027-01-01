// The front page: some of each kind, or what the search finds.
import { $, el, failed, https, hub } from './page.js'; import { card, fits, wordsOf } from './cards.js';
const KINDS = [['theme', 8], ['bubble', 3], ['effect', 3], ['plugin', 3]]; const q = $('q');
try {
  const { items, sponsors } = await hub();
  for (const [type, n] of KINDS) { const all = items.filter((i) => i.type === type); const first = [...all].sort((a, b) => b.featured - a.featured || b.published.localeCompare(a.published)); $(`${type}s`).replaceChildren(...first.slice(0, n).map(card)); const more = $(`${type}More`); more.textContent = all.length > n ? `All ${all.length} ${type}s` : `All ${type}s`; }
  const logos = (sponsors || []).filter((s) => https(s.url)); if (logos.length) $('sponsors').replaceChildren(...logos.map((s) => el('a', { href: https(s.url), rel: 'sponsored noopener' }, s.logo && /^[\w./-]+$/.test(s.logo) ? el('img', { src: s.logo, alt: s.name }) : s.name)));
  const find = () => { const words = wordsOf(q.value); const on = words.length > 0; $('results').hidden = !on; $('sections').hidden = on; history.replaceState(null, '', on ? `?q=${encodeURIComponent(q.value.trim())}` : location.pathname); if (!on) return; const got = items.map((i) => [fits(i, words), i]).filter(([n]) => n).sort((a, b) => b[0] - a[0] || a[1].name.localeCompare(b[1].name)); $('found').textContent = got.length ? `${got.length} ${got.length === 1 ? 'item' : 'items'} found` : 'Nothing found. Try another word, such as dark, calm or water.'; $('hits').replaceChildren(...got.map(([, i]) => card(i))); };
  q.value = new URLSearchParams(location.search).get('q') || ''; q.oninput = find; if (q.value) find(); q.form.onsubmit = (e) => { e.preventDefault(); find(); };
} catch (e) { failed($('sections'), e); }
