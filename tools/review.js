#!/usr/bin/env node
// Saying yes, on the owner's computer: gets what waits at the hub program, checks it, signs it, commits it, and after a second question pushes it.
// Files of strangers are only read: nothing of theirs is run or installed, and what they wrote is printed without control characters.
import { spawnSync } from 'node:child_process'; import { createHash, randomBytes } from 'node:crypto'; import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { dirname, join } from 'node:path'; import { createInterface } from 'node:readline/promises'; import { parseArgs } from 'node:util';
import * as F from '../../paddock/docs/js/format.js'; import * as H from './hub.js'; import { ROOT } from './chrome.js'; import config from '../../paddock/docs/js/config.js';
const HUB = process.env.PADDOCK_HUB_ROOT || ROOT, KEYS = process.env.PADDOCK_HUB_KEYS || join(process.env.HOME, '.config/paddock-hub'), TOKEN = join(KEYS, 'review-token');
class Stop extends Error {} const stop = (t) => { throw new Stop(t); };
/** Text of a stranger for a terminal: what can't be seen, or could steer the terminal, is spelled out. */
export const plain = (t) => String(t).replace(/[^\P{C}\n\t]|[\u2028\u2029]/gu, (c) => `‹U+${c.codePointAt().toString(16).toUpperCase().padStart(4, '0')}›`); const line = (t) => plain(t).replace(/\s+/g, ' ');

// ---------- the hub program
function program() { const p = (process.env.PADDOCK_HUB_PROGRAM || config.program).replace(/\/$/, ''); if (!/^https:\/\/[a-z0-9.-]+$/.test(p) && !/^http:\/\/127\.0\.0\.1:\d+$/.test(p)) stop('There is no hub program yet: put its address in config.js.'); return p; }
const connect = () => { const at = program(); const key = existsSync(TOKEN) ? readFileSync(TOKEN, 'utf8').trim() : stop('There is no token yet: node tools/review.js token'); return async (path, body) => { const r = await fetch(at + path, { redirect: 'error', headers: { authorization: `Bearer ${key}`, ...(body && { 'content-type': 'application/json' }) }, ...(body && { method: 'POST', body: JSON.stringify(body) }) }); const o = await r.json().catch(() => ({})); if (!r.ok) stop(`The hub program said no (${r.status}): ${line(o.error || '')}`); return o; }; };
/** What the program says is checked as well: it could be broken into. */
function sound(w) { const m = /^https:\/\/github\.com\/([A-Za-z0-9-]{1,39})\/[A-Za-z0-9._-]{1,100}$/.exec(w?.repo); if (!m || !Number.isSafeInteger(w.id) || !/^[0-9a-f]{40}$/.test(w.commit) || !/^[a-z0-9-]{1,39}\/[a-z0-9-]{2,40}$/.test(w.key) || !/^\d+\.\d+\.\d+$/.test(w.version) || (w.path !== '' && !F.goodPath(w.path))) stop('The hub program sent something that isn’t a request.'); return { ...w, owner: m[1].toLowerCase(), login: String(w.login).toLowerCase(), author: w.key.split('/')[0] }; }

// ---------- its files
/** Gets the files that paddock.json names, at the commit that was sent, into a new empty folder. */
export async function download(w, raw = 'https://raw.githubusercontent.com') {
  const dir = mkdtempSync(join(tmpdir(), 'hub-review-')); const from = `${raw}/${w.repo.slice(19)}/${w.commit}/${w.path && `${w.path}/`}`;
  const get = async (path, most, maybe) => { const r = await fetch(from + path, { redirect: 'error' }); if (maybe && r.status === 404) return null; if (!r.ok) stop(`${path} can’t be read from GitHub (${r.status}).`); const parts = []; let n = 0; for await (const b of r.body) { n += b.length; if (n > most) stop(`${path} is bigger than it can be.`); parts.push(b); } const b = Buffer.concat(parts); mkdirSync(dirname(join(dir, path)), { recursive: true }); writeFileSync(join(dir, path), b, { flag: 'wx', mode: 0o600 }); return b; };
  let m; try { m = JSON.parse(await get('paddock.json', 65536)); } catch (e) { if (e instanceof Stop) throw e; stop('paddock.json isn’t valid JSON.'); } const list = F.checkManifest(m); if (F.isBad(list)) stop(`paddock.json isn’t in order:\n${plain(H.report(list))}`); if (`${w.author}/${m.id}` !== w.key || m.version !== w.version) stop(`The files say ${m.id} ${m.version}, but the request is for ${w.key} ${w.version}.`);
  const need = new Map([[m.file, 1048576], ...(m.screenshots || []).map((p) => [p, 1048576]), ...(m.icon ? [[m.icon, 262144]] : [])]); need.delete('paddock.json'); await Promise.all([...need].map(([p, most]) => get(p, most))); for (const p of ['LICENSE', 'LICENSE.txt', 'LICENSE.md']) if (need.has(p) || await get(p, 262144, true)) break; return dir;
}
const git = (args, o = {}) => spawnSync('git', args, { cwd: HUB, encoding: 'utf8', maxBuffer: 64e6, ...o }); const must = (args) => { const r = git(args); if (r.status) stop(`git ${args[0]} didn’t work:\n${plain(r.stderr)}`); return r.stdout.trim(); };
const asked = (i) => [...i.may.map((m) => [m, `${F.PERMS[m][2] ? '!! ' : ''}${F.PERMS[m][0]}`, i.why[m]]), ...i.internet.map((h) => [h, `Use ${h}`, i.why[h] || i.why.internet])];
/** What a person has to know before they say yes. Returns whether it passes. */
function tell(w, dir, x, say) {
  const old = x.items.find((i) => i.key === w.key), others = x.items.filter((i) => i.type === 'theme' && i.key !== w.key).map((i) => ({ name: i.name, theme: JSON.parse(readFileSync(join(HUB, 'items', i.key, i.version, i.file), 'utf8')) })); const { m, list, plugin } = H.look(dir, others);
  say(`\n${line(m.name)} ${m.version}: a ${m.type}, ${w.key}${old ? `, ${old.version} is on the Hub` : ', new on the Hub'}\n  ${line(m.about)}\n  Licence ${m.licence}, from ${w.repo}${w.path && `, folder ${w.path}`}\n  at ${w.commit}\n  Files: ${dir}`);
  if (w.login !== w.author) say(`  !! The author’s login at GitHub is ${line(w.login)} now, not ${w.author}.`); if (w.owner !== w.login) say(`  !! The repo belongs to ${w.owner}, not to ${line(w.login)}: an organisation where they may write, the hub program says.`); if (old?.repo && old.repo.toLowerCase() !== w.repo.toLowerCase()) say(`  !! Another repo than the last time: ${old.repo}`);
  const was = new Set(old ? asked(old).map(([k]) => k) : []), is = plugin?.head ? asked({ may: plugin.head.may, internet: plugin.head.internet, why: m.why || {} }) : []; if (m.type === 'plugin') say(is.length ? `  It asks for:\n${is.map(([k, name, why]) => `    ${name}${old && !was.has(k) ? ' (new)' : ''}: “${line(why)}”`).join('\n')}` : '  It asks for nothing.'); for (const [n, s] of Object.entries(plugin?.scripts || {})) say(`    Script ${n}, with ${s.with}: ${line(s.about)}`);
  if (old) { const d = git(['diff', '--no-index', '--no-ext-diff', '--no-textconv', '--no-color', '--', join(HUB, 'items', old.key, old.version), dir], { cwd: dir }).stdout.split('\n'); const show = d.filter((l) => !/^(index|new file|deleted file|old mode|new mode)/.test(l)); say(`  What changed since ${old.version} (the Hub’s own preview is no file of theirs):\n${show.slice(0, 300).map((l) => `    ${plain(l)}`).join('\n')}${show.length > 300 ? `\n    … ${show.length - 300} lines more: compare the folders` : ''}`); }
  if (list.length) say(plain(H.report(list))); return !F.isBad(list);
}

// ---------- the listing
const clean = () => { if (must(['status', '--porcelain', '--', 'index.json', 'items'])) stop('index.json or items/ has changes that aren’t committed. Look at them first.'); };
/** Only these paths go into the commit, whatever else is changed. */
function commit(text, paths) { const wrong = H.verifyAll(); if (wrong.length) stop(`Nothing is committed, the listing isn’t right:\n${wrong.join('\n')}`); must(['add', '-A', '--', ...paths]); must(['commit', '-q', '-m', text, '--', ...paths]); }
/** Tells the program what is on the Hub by now. Can be done again at any time. */
async function settle(ask, say) { const x = JSON.parse(must(['show', 'HEAD:index.json'])); const { waiting } = await ask('/review/waiting'); for (const w of waiting) { const i = x.items.find((e) => e.key === w.key); if (i && i.version === w.version && i.commit === w.commit) { await ask('/review/published', { id: w.id, key: w.key, version: w.version, commit: w.commit }); say(`${w.key} ${w.version}: its author sees “Published”.`); } } for (const r of x.removed) await ask('/review/removed', { key: r.key, versions: r.versions, why: r.why }); }
async function push(ask, answer, say) {
  if (!must(['remote'])) return say('\nThis repo has no remote yet, so nothing was pushed. Later: node tools/review.js push'); const branch = must(['rev-parse', '--abbrev-ref', 'HEAD']), known = git(['rev-parse', '-q', '--verify', `origin/${branch}`]).status === 0; const l = must(['log', '--format=%h %s', ...(known ? [`origin/${branch}..HEAD`] : ['-20'])]);
  if (l) { say(`\nTo be pushed to ${plain(must(['remote', 'get-url', 'origin']))}, ${branch}:\n${plain(l).replace(/^/gm, '  ')}`); if ((await answer('Put this online? Type yes to push: ')).trim() !== 'yes') return say('Not pushed. Later: node tools/review.js push'); must(['push', '-q', 'origin', `HEAD:refs/heads/${branch}`]); say('Pushed. GitHub shows it in a minute or two.'); } else say('\nEverything is pushed already.'); await settle(ask, say);
}

/** All of it. `answer` asks the person, `say` prints: the tests put their own in. */
export async function run(argv, { answer, say = console.log, raw } = {}) {
  const { positionals: [what = 'review', key], values: v } = parseArgs({ args: argv, allowPositionals: true, options: { why: { type: 'string' }, versions: { type: 'string', default: 'all' } } });
  if (what === 'token') { if (existsSync(TOKEN)) stop(`There is a token already, in ${TOKEN}. To change it, delete that file, run this again, and give the program the new sum.`); mkdirSync(KEYS, { recursive: true, mode: 0o700 }); const t = randomBytes(32).toString('base64url'); writeFileSync(TOKEN, `${t}\n`, { mode: 0o600, flag: 'wx' }); return say(`The token is in ${TOKEN} and stays there. The hub program gets only its sum, as REVIEW_HASH:\n${createHash('sha256').update(t).digest('hex')}`); }
  if (what === 'review') {
    clean(); const ask = connect(), { waiting } = await ask('/review/waiting'); const all = waiting.map(sound).filter((w) => !key || w.key === key); if (!all.length) say(key ? `${line(key)} doesn’t wait.` : 'Nothing waits.'); let chrome, n = 0;
    try { for (const w of all) { const x = H.readIndex(); const have = x.items.find((i) => i.key === w.key); if (have?.version === w.version && have.commit === w.commit) { say(`\n${w.key} ${w.version} is in the listing already, and not pushed yet.`); n++; continue; }
      try { const dir = await download(w, raw); if (!tell(w, dir, x, say)) { say('  It doesn’t pass. Copy the lines with ✗ into “Needs a change” on the admin page.'); continue; } say('  Read the files before you say yes, above all a plugin’s.'); if ((await answer(`Sign ${w.key} ${w.version} and add it to the Hub? Type yes: `)).trim() !== 'yes') { say('  Left as it is.'); continue; } chrome ||= await H.pictures(); await H.add(x, dir, { login: w.author, repo: w.repo, commit: w.commit }, chrome); H.writeIndex(x); commit(`${have ? 'Update' : 'Add'} ${w.key} ${w.version}`, ['index.json', `items/${w.key}`]); say('  Signed and committed, on this computer only.'); n++; } catch (e) { if (e instanceof TypeError || /^(E[A-Z]+:|\[)/.test(e.message)) throw e; say(`  ${w.key} ${w.version} can’t be added: ${plain(e.message)}`); clean(); } } } finally { await chrome?.close(); }
    if (n) await push(ask, answer, say); const { reports } = await ask('/review/reports'); if (reports.length) say(`\n${reports.length} reports wait: node tools/review.js reports`); return;
  }
  if (what === 'reports') { const { reports } = await connect()('/review/reports'); if (!reports.length) say('No reports.'); for (const r of reports) say(`\n${line(r.item)} ${line(r.version)}, ${line(r.sent)}: ${line(r.reason)}\n${plain(r.text).replace(/^/gm, '  ')}`); return; }
  if (what === 'remove' && key) {
    clean(); const ask = connect(), x = H.readIndex(), i = x.items.find((e) => e.key === key); say(i ? `${i.name} ${i.version}, a ${i.type}, is on the Hub.` : `${line(key)} isn’t in the listing now. Paddocks that still have it will be told.`); const why = (v.why || await answer('Why, in one line? Everybody who has it sees this: ')).trim(); H.remove(x, key, why, v.versions); if ((await answer(`Take off ${key}, ${v.versions === 'all' ? 'all versions, for good' : `versions ${v.versions}`}? Every Paddock that has it switches it off. Type yes: `)).trim() !== 'yes') return say('Nothing was changed.');
    H.writeIndex(x); commit(`Take off ${key}`, ['index.json']); say('Signed and committed, on this computer only.'); return push(ask, answer, say);
  }
  if (what === 'push') { clean(); return push(connect(), answer, say); }
  say(`node tools/review.js                 go through what waits: check, read, sign, commit, and then push
  <nothing> | review <author/id>      all that waits, or one item
  reports                             what people reported
  remove <author/id> [--versions 1.0.0,1.0.1] [--why <one line>]   take an item off
  push                                push what was signed before, and tell the hub program
  token                               make the token for the hub program, once`);
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(new URL(import.meta.url).pathname)) {
  const io = createInterface({ input: process.stdin, output: process.stdout }); let over = false; io.on('close', () => { over = true; }); const answer = (q) => (over ? '' : Promise.race([io.question(q), new Promise((ok) => { io.once('close', () => ok('')); })]));
  run(process.argv.slice(2), { answer }).catch((e) => { console.error(plain(e.message)); process.exitCode = 1; }).finally(() => io.close());
}
