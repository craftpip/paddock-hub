/* paddock-plugin
{ "id": "focus-timer", "name": "Focus timer", "version": "1.0.0", "by": "Paddock", "about": "Counts down in the status bar, and says when it is time for a break." } */
let end = 0, timer = 0;
const item = paddock.status({ id: 'time', text: 'Focus', title: 'Start or stop 25 minutes of focus', run: turn });
function tick() {
  const left = Math.ceil((end - Date.now()) / 1000);
  if (left <= 0) { stop(); paddock.toast('25 minutes are over. Take a break.'); return; }
  item.set({ text: `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` });
}
function stop() { clearInterval(timer); timer = 0; item.set({ text: 'Focus' }); }
function turn() { if (timer) return stop(); end = Date.now() + 25 * 60000; timer = setInterval(tick, 1000); tick(); }
paddock.command({ id: 'turn', title: 'Focus timer', hint: 'Start or stop 25 minutes', run: turn });
