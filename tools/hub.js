#!/usr/bin/env node
// The Hub's listing: checks item folders, copies them beside index.json, draws their previews and signs them. See FORMAT.md.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto'; import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'; import { homedir } from 'node:os'; import { dirname, join, resolve, sep } from 'node:path'; import { parseArgs } from 'node:util';
import * as F from '../../paddock/docs/js/format.js'; import { ROOT, browser } from './chrome.js';
const KEYS = process.env.PADDOCK_HUB_KEYS || join(homedir(), '.config/paddock-hub'), PRIVATE = join(KEYS, 'private-key.pem'); const HUB = process.env.PADDOCK_HUB_ROOT || ROOT, INDEX = join(HUB, 'index.json'), PUBLIC = join(HUB, 'public-key.txt');
const say = (...a) => console.log(...a); class Stop extends Error {} const stop = (t) => { throw new Stop(t); }; const sha = (b) => createHash('sha256').update(b).digest('hex');

// ---------- the key. The private one is never printed and never leaves its folder
const rawOf = (k) => k.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64');
export function makeKey() {
  mkdirSync(KEYS, { recursive: true, mode: 0o700 }); chmodSync(KEYS, 0o700);
  if (!existsSync(PRIVATE)) { if (existsSync(PUBLIC)) stop(`There is a public-key.txt, but no private key in ${KEYS}. Bring the key back: a new one would make every signature wrong.`); writeFileSync(PRIVATE, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' }); }
  chmodSync(PRIVATE, 0o600); const pub = rawOf(createPublicKey(createPrivateKey(readFileSync(PRIVATE)))); if (existsSync(PUBLIC) && readFileSync(PUBLIC, 'utf8').trim() !== pub) stop('public-key.txt belongs to another private key.'); writeFileSync(PUBLIC, `${pub}\n`); return pub;
}
const signed = (text) => { if (statSync(PRIVATE, { throwIfNoEntry: false }) === undefined) stop('There is no key yet: run “node tools/hub.js key”.'); if (statSync(PRIVATE).mode & 0o077) stop('The private key can be read by others: chmod 600 it.'); return sign(null, Buffer.from(text), createPrivateKey(readFileSync(PRIVATE))).toString('base64'); };
const right = (text, sig) => { const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(readFileSync(PUBLIC, 'utf8').trim(), 'base64')]), format: 'der', type: 'spki' }); return verify(null, Buffer.from(text), key, Buffer.from(sig, 'base64')); };

// ---------- the listing
export const readIndex = () => (existsSync(INDEX) ? JSON.parse(readFileSync(INDEX, 'utf8')) : { hub: 1, updated: '', items: [], removed: [], sponsors: [] });
export function writeIndex(x) { x.updated = new Date().toISOString().replace(/\.\d+Z$/, 'Z'); x.items.sort((a, b) => (a.key < b.key ? -1 : 1)); writeFileSync(`${INDEX}.tmp`, `${JSON.stringify(x, null, 1)}\n`); renameSync(`${INDEX}.tmp`, INDEX); }
const themesOf = (x, but) => x.items.filter((i) => i.type === 'theme' && i.key !== but).map((i) => ({ name: i.name, theme: JSON.parse(readFileSync(join(HUB, 'items', i.key, i.version, i.file), 'utf8')) }));

// ---------- an item's folder
/** Reads a file of the folder. Links are refused, whatever they point to. */
function take(dir, path, most) {
  if (!F.goodPath(path)) stop(`“${path}” isn’t a path inside the folder.`); const full = join(dir, path); let at = dir; for (const part of path.split('/')) { at = join(at, part); const s = lstatSync(at, { throwIfNoEntry: false }); if (!s) stop(`${path} is missing.`); if (s.isSymbolicLink()) stop(`${path} is a link. Put the file itself in the folder.`); }
  const s = lstatSync(full); if (!s.isFile()) stop(`${path} isn’t a file.`); if (s.size > most) stop(`${path} is ${Math.ceil(s.size / 1024)} KB. It can be ${Math.round(most / 1024)} KB at most.`); if (!realpathSync(full).startsWith(realpathSync(dir) + sep)) stop(`${path} leads out of the folder.`); return readFileSync(full);
}
const isPicture = (b, path) => (/\.png$/i.test(path) ? b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) : b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP');
const text = (b, what) => { try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b); } catch { return stop(`${what} isn’t UTF-8 text.`); } };
const json = (b, what) => { const t = text(b, what).replace(/^\ufeff/, ''); try { return JSON.parse(t); } catch { return stop(`${what} isn’t valid JSON.`); } };
/** Everything about a folder: { m, list, files, body, plugin }. `others`: themes it must not repeat. */
export function look(dir, others = []) {
  dir = resolve(dir); const first = take(dir, 'paddock.json', 65536), m = json(first, 'paddock.json'); const list = F.checkManifest(m); if (F.isBad(list)) return { m, list, files: [] };
  const files = new Map([['paddock.json', first]]); const body = take(dir, m.file, 1048576); if (files.has(m.file)) stop('“file” can’t be paddock.json itself.'); files.set(m.file, body); let item, plugin;
  const pictures = [...(m.icon ? [[m.icon, 262144]] : []), ...(m.screenshots || []).map((s) => [s, 1048576])]; for (const [p, most] of pictures) { const b = take(dir, p, most); if (!isPicture(b, p)) list.push({ bad: true, field: p, say: `${p} isn’t really a ${/png$/i.test(p) ? 'PNG' : 'WebP'} picture.` }); files.set(p, b); }
  for (const p of ['LICENSE', 'LICENSE.txt', 'LICENSE.md']) if (lstatSync(join(dir, p), { throwIfNoEntry: false })) { files.set(p, take(dir, p, 262144)); break; }
  if ([...files.keys()].some((p) => p.toLowerCase() === 'preview.webp')) stop('The name preview.webp is the Hub’s own: give that picture another name.');
  if (m.type === 'plugin') { plugin = F.checkPlugin(text(body, m.file), m); list.push(...plugin.list); } else { item = json(body, m.file); list.push(...{ theme: () => F.checkTheme(item, others), effect: () => F.checkEffect(item), bubble: () => F.checkBubble(item) }[m.type]()); if (m.type === 'bubble' && body.length > 65536) list.push({ bad: true, field: 'file', say: 'A bubble can be 64 KB at most.' }); if (m.why) list.push({ bad: true, field: 'why', say: 'Only a plugin asks for permissions: leave “why” out.' }); }
  return { m, list, files: [...files].map(([path, body]) => ({ path, body })), item, plugin };
}
export const report = (list) => list.map((x) => `  ${x.bad ? '✗' : '·'} ${x.say}${x.try ? ` ${x.try} would do.` : ''}`).join('\n');

/** Adds or updates one item in x and on disk. `chrome`: from browser(), for the preview. */
export async function add(x, dir, { login, author = '', repo = '', commit = '', featured }, chrome) {
  if (!/^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/.test(login || '')) stop('--author must be the GitHub login, in small letters.'); if (repo && !/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo)) stop('--repo must be https://github.com/name/repo.'); if (commit && !/^[0-9a-f]{40}$/.test(commit)) stop('--commit must be the 40 digits of the commit.');
  const m0 = json(take(resolve(dir), 'paddock.json', 65536), 'paddock.json'); const key = `${login}/${m0?.id}`; const { m, list, files, item, plugin } = look(dir, themesOf(x, key)); if (F.isBad(list)) stop(`${m.name || dir} has problems:\n${report(list)}`);
  if (x.removed.some((r) => r.key === key && (r.versions === 'all' || r.versions.split(',').includes(m.version)))) stop(`${key} ${m.version} was removed from the Hub.`);
  const old = x.items.find((i) => i.key === key); const listed = files.map(({ path, body }) => ({ path, sha256: sha(body), size: body.length })).sort((a, b) => (a.path < b.path ? -1 : 1));
  if (old && old.type !== m.type) stop(`${key} is a ${old.type} already: it can’t become a ${m.type}.`); if (old) { const [a, b] = [old.version, m.version].map((v) => v.split('.').map(Number)); const d = b.map((n, i) => n - a[i]).find((n) => n) || 0; if (d < 0) stop(`${key} is at ${old.version} already, which is newer.`); if (!d && JSON.stringify(old.files) !== JSON.stringify(listed)) stop(`${key} ${m.version} is published already, with other files. Give it a new version.`); }
  const to = join(HUB, 'items', key, m.version); rmSync(to, { recursive: true, force: true }); for (const { path, body } of files) { mkdirSync(dirname(join(to, path)), { recursive: true }); writeFileSync(join(to, path), body); }
  if (m.type !== 'plugin') { await chrome.run(`show(${JSON.stringify(m.type)}, ${JSON.stringify(item)})`); writeFileSync(join(to, 'preview.webp'), await chrome.shot()); }
  const day = new Date().toISOString().slice(0, 10); const scripts = Object.fromEntries(Object.entries(plugin?.scripts || {}).map(([k, { text: _, ...s }]) => [k, s]));
  const entry = { key, type: m.type, id: m.id, name: m.name, version: m.version, about: m.about, file: m.file, licence: m.licence, tags: m.tags || [], icon: m.icon || '', screenshots: m.screenshots || [], needs: m.needs || '', may: plugin?.head.may || [], internet: plugin?.head.internet || [], scripts, why: m.why || {}, author: { login, name: author }, repo, commit, published: old?.published || day, reviewed: day, featured: featured ?? old?.featured ?? false, files: listed, sig: '' };
  entry.sig = signed(F.signText(entry)); x.items = [...x.items.filter((i) => i !== old), entry]; return { entry, list };
}
export const pictures = async () => { const c = await browser(); await c.size(640, 400, { scale: 1 }); await c.go('/data/tools/preview.html'); for (let i = 0; i < 100 && !(await c.run('!!window.ready')); i++) await new Promise((r) => setTimeout(r, 30)); return c; };

/** Reads the whole listing as Paddock would: every signature, every file. */
export function verifyAll(x = readIndex()) {
  const wrong = []; if (x.hub !== 1) wrong.push('“hub” isn’t 1.'); const keys = new Set();
  for (const i of x.items) { if (keys.has(i.key)) wrong.push(`${i.key} is listed twice.`); keys.add(i.key); if (i.key !== `${i.author.login}/${i.id}`) wrong.push(`${i.key}: key, author and id don’t fit.`); if (!right(F.signText(i), i.sig)) wrong.push(`${i.key}: the signature is wrong.`);
    for (const f of i.files) { const p = join(HUB, 'items', i.key, i.version, f.path); const b = F.goodPath(f.path) && existsSync(p) ? readFileSync(p) : null; if (!b || b.length !== f.size || sha(b) !== f.sha256) wrong.push(`${i.key}: ${f.path} is missing or changed.`); } if (!i.files.some((f) => f.path === i.file)) wrong.push(`${i.key}: its file isn’t signed.`); if (x.removed.some((r) => r.key === i.key && r.versions === 'all')) wrong.push(`${i.key} is listed and removed.`);
    if (i.type !== 'plugin' && !existsSync(join(HUB, 'items', i.key, i.version, 'preview.webp'))) wrong.push(`${i.key}: no preview.`); }
  for (const r of x.removed) if (!right(F.signRemoved(r), r.sig)) wrong.push(`${r.key}: the signature of its removal is wrong.`); return wrong;
}
export function remove(x, key, why, versions = 'all') { if (!/^[a-z0-9-]+\/[a-z0-9-]{2,40}$/.test(key || '')) stop('Name the item as author/id.'); if (!why || /[\n\r]/.test(why)) stop('Say in one line why: everybody who has it sees that.'); if (versions !== 'all' && !/^\d+\.\d+\.\d+(,\d+\.\d+\.\d+)*$/.test(versions)) stop('--versions must be “all” or versions with a comma between them.'); const r = { key, versions, why, on: new Date().toISOString().slice(0, 10), sig: '' }; r.sig = signed(F.signRemoved(r)); x.removed = [...x.removed.filter((o) => !(o.key === key && o.versions === versions)), r]; x.items = x.items.filter((i) => i.key !== key || (versions !== 'all' && !versions.split(',').includes(i.version))); }

const HELP = `node tools/hub.js <command>
  key                       make the key pair, once: the private key goes to ${KEYS}, the public one to public-key.txt
  check <folder>            check an item, changing nothing
  add <folder> --author <login> [--name <name>] [--repo <address>] [--commit <40 digits>] [--featured]
  remove <author/id> --why <one line> [--versions 1.0.0,1.0.1]
  verify                    check every signature and file of the listing`;
async function main() {
  const { positionals: [what, arg], values: v } = parseArgs({ allowPositionals: true, options: { author: { type: 'string' }, name: { type: 'string' }, repo: { type: 'string' }, commit: { type: 'string' }, featured: { type: 'boolean' }, why: { type: 'string' }, versions: { type: 'string' } } });
  if (what === 'key') { makeKey(); say(`The private key is in ${KEYS}, the public one in public-key.txt.`); }
  else if (what === 'check' && arg) { const x = readIndex(), r = look(arg, themesOf(x)); say(r.list.length ? report(r.list) : '  Nothing to say.'); say(F.isBad(r.list) ? 'It can’t be published like this.' : `${r.m.name} ${r.m.version} passes.`); process.exitCode = F.isBad(r.list) ? 1 : 0; }
  else if (what === 'add' && arg) { const x = readIndex(), c = await pictures(); try { const { entry, list } = await add(x, arg, { login: v.author, author: v.name, repo: v.repo, commit: v.commit, featured: v.featured }, c); writeIndex(x); if (list.length) say(report(list)); say(`${entry.key} ${entry.version} is in the listing, signed.`); } finally { await c.close(); } }
  else if (what === 'remove' && arg) { const x = readIndex(); remove(x, arg, v.why, v.versions); writeIndex(x); say(`${arg} is removed. Every Paddock that has it will warn and switch it off.`); }
  else if (what === 'verify') { const w = verifyAll(); say(w.length ? w.join('\n') : `All right: ${readIndex().items.length} items.`); process.exitCode = w.length ? 1 : 0; }
  else say(HELP);
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(new URL(import.meta.url).pathname)) main().catch((e) => { if (!(e instanceof Stop)) throw e; console.error(e.message); process.exitCode = 1; });
