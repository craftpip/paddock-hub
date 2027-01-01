/* paddock-plugin
{ "id": "quick-prompts", "name": "Quick prompts", "version": "1.0.0", "by": "Paddock",
  "about": "Your own prompts, one tap away. They go to the tab in front.", "may": ["type"] } */
const box = document.createElement('div'); document.body.append(box);
let list = [];
const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const save = () => paddock.store.set('prompts', list);
const send = async (text) => { await paddock.type(null, text); paddock.toast('Sent'); };
let commands = [];
function draw() {
  commands.forEach((c) => c.remove());
  commands = list.map((text, i) => paddock.command({ id: `p${i}`, title: text.slice(0, 60), hint: 'Send this prompt', run: () => send(text) }));
  const words = el('textarea', { rows: 3, placeholder: 'A prompt you use often', style: 'width:100%;resize:vertical' });
  box.replaceChildren(
    ...list.map((text, i) => el('div', { style: 'display:flex;gap:8px;margin-bottom:8px' },
      el('button', { textContent: text, title: 'Send to the tab in front', style: 'flex:1;min-width:0;text-align:left;overflow-wrap:anywhere', onclick: () => send(text) }),
      el('button', { textContent: '×', ariaLabel: 'Delete this prompt', onclick: () => { list.splice(i, 1); save(); draw(); } }))),
    words, el('button', { textContent: 'Add prompt', style: 'margin-top:8px', onclick: () => { if (!words.value.trim()) return; list.push(words.value.trim()); save(); draw(); } }));
}
paddock.command({ id: 'open', title: 'Quick prompts', hint: 'Show the list', run: () => paddock.panel.open() });
paddock.status({ id: 'open', text: 'Prompts', title: 'Quick prompts', run: () => paddock.panel.open() });
paddock.store.get('prompts').then((v) => { list = Array.isArray(v) ? v : ['Continue', 'Run the tests and fix what fails', 'Explain what you just changed, in a few lines']; draw(); });
