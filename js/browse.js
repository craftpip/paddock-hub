// One kind of item: search, dark or light, tags, order.
import { $, el, failed, hub } from './page.js'; import { card, fits, wordsOf } from './cards.js';
const type = document.body.dataset.type, q = $('q'), sort = $('sort'); const p = new URLSearchParams(location.search); let tag = p.get('tag') || '';
try {
  const items = (await hub()).items.filter((i) => i.type === type); const count = new Map(); for (const i of items) for (const t of i.tags) count.set(t, (count.get(t) || 0) + 1);
  const tags = [...count].filter(([, n]) => n > 1 || items.length < 12).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([t]) => t); if (tag && !tags.includes(tag)) tags.push(tag);
  const draw = () => {
    const words = wordsOf(q.value); const got = items.map((i) => [words.length ? fits(i, words) : 1, i]).filter(([n, i]) => n && (!tag || i.tags.includes(tag))); got.sort((a, b) => (words.length && b[0] - a[0]) || (sort.value === 'name' ? 0 : b[1].published.localeCompare(a[1].published) || b[1].featured - a[1].featured) || a[1].name.localeCompare(b[1].name));
    $('grid').replaceChildren(...got.map(([, i]) => card(i))); $('found').textContent = got.length ? `${got.length} ${got.length === 1 ? type : `${type}s`}` : `No ${type} fits that. Try another word.`;
    $('tags').replaceChildren(...tags.map((t) => el('button', { type: 'button', textContent: t, ariaPressed: String(t === tag), onclick: () => { tag = t === tag ? '' : t; draw(); } }))); $('tags').hidden = !tags.length;
    const s = new URLSearchParams(); if (q.value.trim()) s.set('q', q.value.trim()); if (tag) s.set('tag', tag); history.replaceState(null, '', `${location.pathname}${s.size ? `?${s}` : ''}`);
  };
  q.value = p.get('q') || ''; q.oninput = sort.onchange = draw; q.form.onsubmit = (e) => e.preventDefault(); draw();
} catch (e) { failed($('grid'), e); }
