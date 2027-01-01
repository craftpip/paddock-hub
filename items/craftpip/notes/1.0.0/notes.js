/* paddock-plugin
{ "id": "notes", "name": "Notes", "version": "1.0.0", "by": "Paddock", "about": "A notepad beside the terminal, the same on all your devices." } */
document.body.style.cssText = 'padding:0;height:100vh;display:flex';
const page = Object.assign(document.createElement('textarea'), { placeholder: 'Write anything', ariaLabel: 'Notes', style: 'flex:1;border:0;border-radius:0;padding:16px;resize:none;background:var(--bg);outline:none' });
document.body.append(page);
let timer = 0;
page.oninput = () => { clearTimeout(timer); timer = setTimeout(() => paddock.store.set('text', page.value), 500); };
const open = async () => { if (document.activeElement !== page) page.value = (await paddock.store.get('text')) || ''; await paddock.panel.open(); page.focus(); };
paddock.command({ id: 'open', title: 'Notes', hint: 'Open the notepad', run: open });
paddock.status({ id: 'open', text: 'Notes', run: open });
