/* paddock-plugin
{
 "id": "ration",
 "name": "Ration",
 "version": "2.8.1",
 "api": 2,
 "about": "What is left of your AI limits on all devices, and how to use each one up by its reset.",
 "may": [
  "devices",
  "run",
  "answer"
 ],
 "scripts": {
  "read": {
   "about": "Reads what your AI agents have used and what is left of their limits, and writes a short summary for agents that ask",
   "every": 300,
   "timeout": 120,
   "with": "python3"
  }
 }
} */
/* paddock-script read
#!/usr/bin/env python3
"""Ration's reader. Paddock runs it every few minutes on the devices you tick. It reads token counts from each agent's own files and limits from each
agent's own usage command, never writes to them, and prints the result as JSON for the plugin. It asks Claude and Codex which account is signed in,
to keep accounts apart, and passes on only a short code made from it, never the name or address. It sends nothing anywhere. What it read is kept in
~/.local/share/ration, so that the next time only what is new is read."""
import glob, hashlib, json, os, re, select, shutil, sqlite3, subprocess, sys, time
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

HOME = Path.home()
WEEK, FIVE = 7 * 86400, 5 * 3600
DATA = Path(os.environ.get('RATION_DATA', HOME / '.local/share/ration'))

SCHEMA = """
create table if not exists events(id text primary key, tool text, model text, ts real, inp int, out int, cw int, cr int);
create index if not exists events_ts on events(ts);
create table if not exists limits(pool text, win text, ts int, used real, resets int, primary key(pool, win, ts));
create table if not exists files(path text primary key, pos int, state text);
create table if not exists accounts(tool text, ts int, id text, primary key(tool, ts));
create table if not exists meta(k text primary key, v text);
"""

def connect(path):
    db = sqlite3.connect(path, timeout=60)
    db.executescript('pragma journal_mode=wal;' + SCHEMA)
    return db

def add(db, id, tool, model, ts, inp, out, cw, cr):
    # The same answer can be logged several times while it grows: keep the largest
    db.execute("""insert into events values(?,?,?,?,?,?,?,?) on conflict(id) do update set
        inp=max(inp,excluded.inp), out=max(out,excluded.out), cw=max(cw,excluded.cw), cr=max(cr,excluded.cr)""",
        (id, tool, model or 'unknown', ts, inp or 0, out or 0, cw or 0, cr or 0))

def add_limit(db, pool, win, ts, used, resets):
    db.execute('insert or replace into limits values(?,?,?,?,?)', (pool, win, int(ts) // 60 * 60, round(float(used), 2), int(resets) if resets else None))

def iso(s): return datetime.fromisoformat(s.replace('Z', '+00:00')).timestamp()

# ---------- tokens ----------

def new_lines(db, path):
    """The complete lines added since last time, and what was remembered about the file."""
    row = db.execute('select pos,state from files where path=?', (path,)).fetchone()
    pos, state = (row[0], json.loads(row[1])) if row else (0, {})
    size = os.path.getsize(path)
    if size < pos: pos, state = 0, {}
    def lines():
        nonlocal pos
        if size == pos: return
        with open(path, 'rb') as f:
            f.seek(pos)
            for line in f:
                if not line.endswith(b'\n'): break
                pos += len(line)
                yield line
        db.execute('insert or replace into files values(?,?,?)', (path, pos, json.dumps(state)))
    return lines(), state

def claude_tokens(db, root=HOME / '.claude/projects'):
    for path in glob.glob(f'{root}/**\/*.jsonl', recursive=True):
        lines, _ = new_lines(db, path)
        for line in lines:
            if b'"usage"' not in line or b'"assistant"' not in line: continue
            try:
                o = json.loads(line)
                if o.get('type') != 'assistant': continue
                m = o['message']; u = m['usage']
                if m.get('model') == '<synthetic>': continue
                add(db, 'cl:' + m['id'], 'claude', m.get('model'), iso(o['timestamp']), u.get('input_tokens'), u.get('output_tokens'),
                    u.get('cache_creation_input_tokens'), u.get('cache_read_input_tokens'))
            except (ValueError, KeyError, TypeError, AttributeError): continue
        db.commit()

def codex_tokens(db, root=HOME / '.codex'):
    for path in glob.glob(f'{root}/sessions/**\/*.jsonl', recursive=True) + glob.glob(f'{root}/archived_sessions/*.jsonl'):
        lines, st = new_lines(db, path)
        for line in lines:
            if b'"token_count"' not in line and b'"turn_context"' not in line: continue
            try:
                o = json.loads(line); p = o['payload']
                if o['type'] == 'turn_context': st['model'] = p.get('model'); continue
                if p.get('type') != 'token_count': continue
                ts = iso(o['timestamp']); info = p.get('info') or {}
                total = (info.get('total_token_usage') or {}).get('total_tokens')
                u = info.get('last_token_usage')
                if u and total != st.get('total'): # it repeats the last count when only the limits changed
                    st['total'] = total; cached = u.get('cached_input_tokens') or 0; cw = u.get('cache_write_input_tokens') or 0
                    add(db, f"cx:{o['timestamp']}:{total}", 'codex', st.get('model'), ts, max(0, u['input_tokens'] - cached - cw), u['output_tokens'], cw, cached)
                r = p.get('rate_limits') or {}
                if r.get('limit_id') == 'codex': codex_windows(db, ts, r, 'used_percent', 'window_minutes', 'resets_at')
            except (ValueError, KeyError, TypeError, AttributeError): continue
        db.commit()

def codex_windows(db, ts, r, used, mins, resets):
    for w in (r.get('primary'), r.get('secondary')):
        if w and w.get(used) is not None: add_limit(db, 'codex', 'week' if (w.get(mins) or 0) > 1440 else 'five', ts, w[used], w.get(resets))

def opencode_tokens(db, path=HOME / '.local/share/opencode/opencode.db'):
    if not os.path.exists(path): return
    last = db.execute("select max(ts) from events where tool='opencode'").fetchone()[0] or 0
    src = sqlite3.connect(f'file:{path}?mode=ro', uri=True, timeout=20)
    try:
        rows = src.execute("""select id, time_created, json_extract(data,'$.providerID'), json_extract(data,'$.modelID'), json_extract(data,'$.tokens.input'),
            json_extract(data,'$.tokens.output'), json_extract(data,'$.tokens.reasoning'), json_extract(data,'$.tokens.cache.write'), json_extract(data,'$.tokens.cache.read')
            from message where time_created>? and json_extract(data,'$.role')='assistant'""", ((last - 86400) * 1000,)).fetchall()
    finally: src.close()
    for id, t, prov, model, i, o, r, cw, cr in rows:
        if i or o or cr: add(db, 'oc:' + id, 'opencode', f'{prov}/{model}', t / 1000, i, (o or 0) + (r or 0), cw, cr)
    db.commit()

def varint(b, i):
    r = s = 0
    while True:
        x = b[i]; i += 1; r |= (x & 127) << s; s += 7
        if x < 128: return r, i

def fields(b):
    """The fields of a protobuf message: (number, int or bytes)."""
    i = 0
    while i < len(b):
        k, i = varint(b, i); f, w = k >> 3, k & 7
        if w == 0: v, i = varint(b, i)
        elif w == 1: v = None; i += 8
        elif w == 5: v = None; i += 4
        elif w == 2: n, i = varint(b, i); v = b[i:i + n]; i += n
        else: raise ValueError('not protobuf')
        yield f, v

def first(b, *path):
    for f in path:
        b = next((v for k, v in fields(b or b'') if k == f), None)
        if b is None: return None
    return b

def agy_tokens(db, root=HOME / '.gemini/antigravity-cli/conversations'):
    for path in glob.glob(f'{root}/*.db'):
        mark = max(os.path.getmtime(p) for p in (path, path + '-wal') if os.path.exists(p))
        row = db.execute('select state from files where path=?', (path,)).fetchone()
        if row and json.loads(row[0]).get('mark') == mark: continue
        src = sqlite3.connect(f'file:{path}?mode=ro', uri=True, timeout=20)
        try:
            models = []
            for (d,) in src.execute('select data from gen_metadata order by idx'):
                try: models.append(first(d, 1, 19).decode())
                except (ValueError, IndexError, AttributeError): models.append(None)
            n = 0
            for idx, d in src.execute('select idx,metadata from steps where metadata is not null order by idx'):
                try:
                    u = first(d, 9); ts = first(d, 1, 1)
                    if not isinstance(u, bytes) or not ts: continue
                    u = dict(fields(u)); model = models[n] if n < len(models) else None; n += 1
                    add(db, f'ag:{Path(path).stem}:{idx}', 'agy', model, ts, u.get(2), u.get(3), 0, u.get(5))
                except (ValueError, IndexError, TypeError): continue
        except sqlite3.Error: continue
        finally: src.close()
        db.execute('insert or replace into files values(?,0,?)', (path, json.dumps({'mark': mark}))); db.commit()

# ---------- limits ----------

def env():
    nvm = sorted(glob.glob(str(HOME / '.nvm/versions/node/v*\/bin')), key=lambda p: [int(x) for x in re.findall(r'\d+', p.split('/v')[-1])], reverse=True)
    e = {k: v for k, v in os.environ.items() if not k.startswith(('CLAUDE', 'CODEX', 'ANTHROPIC'))}
    e['PATH'] = ':'.join([str(HOME / '.local/bin'), *nvm, '/usr/local/bin', '/usr/bin', '/bin'])
    tmp = DATA / 'tmp'; tmp.mkdir(parents=True, exist_ok=True, mode=0o700)
    e['CLAUDE_CODE_TMPDIR'] = str(tmp) # its usual folder in /tmp can belong to someone else
    return e

def run(cmd, cwd, most=35):
    p = subprocess.run(cmd, cwd=cwd, env=env(), stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=most) # Paddock gives all of it 2 minutes
    try: return json.loads(p.stdout)
    except ValueError: raise RuntimeError((p.stderr or p.stdout or 'no answer').strip()[-200:])

def signed_in(db, tool, *who):
    """Which account it is from now on, as a code. What was read earlier stays with the account of that time."""
    if not any(who): return
    id = hashlib.sha256('|'.join([tool, *(str(w or '').lower() for w in who)]).encode()).hexdigest()[:12]
    last = db.execute('select id from accounts where tool=? order by ts desc limit 1', (tool,)).fetchone()
    if not last or last[0] != id: db.execute('insert or replace into accounts values(?,?,?)', (tool, int(time.time()) // 60 * 60, id))

def account(tool, ts):
    """SQL for the account that was signed in at a time; before the first one known, that one."""
    return f"coalesce((select id from accounts a where a.tool={tool} and a.ts<={ts} order by a.ts desc limit 1),(select id from accounts a where a.tool={tool} order by a.ts limit 1),'')"

def claude_reset(text, now):
    """'Dec 30, 6:30pm (Asia/Kolkata)', 'Jan 1, 2027, 2:30pm (…)' or only '6:30pm (…)'"""
    m = re.match(r'(?:([A-Z][a-z]{2}) (\d+),? (?:(\d{4}),? )?)?(?:at )?(\d+)(?::(\d+))?(am|pm)(?: \(([^)]+)\))?', text)
    if not m: return None
    mon, day, year, h, mi, ap, tz = m.groups()
    here = datetime.fromtimestamp(now, ZoneInfo(tz) if tz else None)
    t = here.replace(hour=int(h) % 12 + (12 if ap == 'pm' else 0), minute=int(mi or 0), second=0, microsecond=0)
    if not mon: return (t if t > here else t + timedelta(days=1)).timestamp()
    month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].index(mon) + 1
    t = t.replace(year=int(year) if year else here.year, month=month, day=int(day))
    if not year and t < here - timedelta(days=30): t = t.replace(year=t.year + 1)
    return t.timestamp()

def parse_claude(text, now):
    out = []
    for name, used, rest in re.findall(r'^Current (session|week[^:]*): (\d+(?:\.\d+)?)% used(.*)$', text, re.M):
        r = re.search(r'resets (.+)$', rest)
        scope = re.search(r'\((.+)\)', name)
        pool = 'claude' if name == 'session' or not scope or scope[1] == 'all models' else 'claude:' + scope[1]
        out.append((pool, 'five' if name == 'session' else 'week', float(used), claude_reset(r[1], now) if r else None))
    if not out: raise RuntimeError('Claude’s /usage answer had no limits in it.')
    return out

def claude_limits(db, cwd):
    try: a = run(['claude', 'auth', 'status', '--json'], cwd, 12); signed_in(db, 'claude', a.get('email'), a.get('orgId'))
    except Exception: pass # an older Claude: then its reset tells accounts apart
    o = run(['claude', '-p', '/usage', '--output-format', 'json', '--no-session-persistence', '--strict-mcp-config', '--setting-sources', ''], cwd)
    now = time.time()
    for pool, win, used, resets in parse_claude(o.get('result') or '', now): add_limit(db, pool, win, now, used, resets)

def codex_limits(db, cwd):
    p = subprocess.Popen(['codex', 'app-server'], cwd=cwd, env=env(), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    def send(o): p.stdin.write(json.dumps(o).encode() + b'\n'); p.stdin.flush()
    try:
        send({'id': 1, 'method': 'initialize', 'params': {'clientInfo': {'name': 'ration', 'version': '1.0'}}})
        buf, end = b'', time.time() + 25
        while time.time() < end:
            if not select.select([p.stdout], [], [], 1)[0]: continue
            chunk = os.read(p.stdout.fileno(), 65536)
            if not chunk: break
            buf += chunk; *lines, buf = buf.split(b'\n')
            for line in lines:
                o = json.loads(line) if line.strip() else {}
                if o.get('id') == 1: send({'method': 'initialized'}); send({'id': 3, 'method': 'account/read', 'params': {'refreshToken': False}})
                if o.get('id') == 3:
                    a = o.get('result') or {}; signed_in(db, 'codex', (a.get('account') or {}).get('email'), (a.get('workspaceRouting') or {}).get('chatgptAccountId'))
                    send({'id': 2, 'method': 'account/rateLimits/read'})
                if o.get('id') == 2:
                    if 'result' not in o: raise RuntimeError(str((o.get('error') or {}).get('message')))
                    codex_windows(db, time.time(), o['result']['rateLimits'], 'usedPercent', 'windowDurationMins', 'resetsAt'); return
        raise RuntimeError('Codex gave no answer.')
    finally:
        p.terminate()
        try: p.wait(5)
        except subprocess.TimeoutExpired: p.kill()

def agy_limits(db, cwd):
    groups = run(['agy', 'usage', '--json'], cwd)['command']['data']['groups']; now = time.time()
    for g in groups:
        for b in g['buckets']:
            pool = 'agy:' + b['id'].rsplit('-', 1)[0]
            db.execute('insert or replace into meta values(?,?)', ('name:' + pool, g['name']))
            if b.get('disabled'): continue
            add_limit(db, pool, 'week' if b['window'] == 'weekly' else 'five', now, 100 * (1 - b.get('remaining_fraction', 0)), iso(b['reset_time']) if b.get('reset_time') else None)

TOKENS = {'opencode': opencode_tokens, 'agy': agy_tokens, 'codex': codex_tokens, 'claude': claude_tokens}
LIMITS = {'claude': claude_limits, 'codex': codex_limits, 'agy': agy_limits}

# ---------- plain arithmetic: how fast a limit goes, whether it lasts, and how much to use today to finish it exactly at its reset

def midnight(t, days=0): # by the calendar, so also right when the clock changes
    d = datetime.fromtimestamp(t).replace(hour=0, minute=0, second=0, microsecond=0)
    return (d + timedelta(days=days)).timestamp()

def pattern(counts):
    """How much of the user's work falls in each hour of the day. A little for every hour, so no hour counts as impossible."""
    total = sum(counts)
    return [1.0] * 24 if total < 50 else [0.1 + 0.9 * 24 * c / total for c in counts]

def work(hours, a, b):
    """The working time between two moments, in average hours."""
    s, t = 0.0, a
    while t < b:
        d = datetime.fromtimestamp(t); step = min(b - t, 3600 - d.minute * 60 - d.second - d.microsecond / 1e6)
        step = max(step, 0.001); s += hours[d.hour] * step / 3600; t += step
    return s

def when(hours, a, b, amount):
    """The moment at which this much working time has passed."""
    t = a
    while t < b and amount > 0:
        step = min(600, b - t); amount -= work(hours, t, t + step); t += step
    return t

def same(a, b): return a and b and abs(a - b) < 1800 # reset times differ by seconds between readings

def thin(line, step):
    """Only the readings where it had risen by a step: each holds until the next. And the last one."""
    out = []
    for t, u in line:
        if not out or abs(u - out[-1][1]) >= step: out.append((t, u))
    return out + [line[-1]] if line and out[-1] != line[-1] else out

def session_cost(five, week):
    """How much of the week one full 5-hour limit takes, from how both rose together. None until enough has been seen."""
    at = {ts: (u, r) for ts, u, r in five}; f = w = 0; prev = None
    for ts, u, r in week:
        if ts not in at: continue
        fu, fr = at[ts]
        if prev and same(prev[1], fr) and same(prev[3], r): # both in the same windows as before
            f += max(0, fu - prev[0]); w += max(0, u - prev[2])
            fu, u = max(fu, prev[0]), max(u, prev[2]) # an older reading can arrive late
        prev = (fu, fr, u, r)
    return 100 * w / f if f >= 30 and w >= 2 else None

def plan(week, five, hours, now):
    """week, five: readings (time, % used, reset) from old to new."""
    if not week: return None
    ts, used, reset = week[-1]
    out = {'used': used, 'resets': reset, 'read': ts}
    fresh = bool(reset and reset <= now) or not reset
    if fresh: out.update(used=0, resets=None, status='new'); used = 0
    if five:
        _, fu, fr = five[-1]
        out['five'] = {'used': fu, 'resets': fr, 'line': thin([(t, u) for t, u, r in five if same(r, fr)], .5)} if fr and fr > now else {'used': 0, 'resets': None}
    if fresh: return out
    start, left = reset - WEEK, max(0, 100 - used)
    line = [(t, u) for t, u, r in week if same(r, reset) and t >= start]
    out.update(start=start, line=thin(line, 1), recent=thin(([x for x in line if x[0] < now - 90000][-1:] + [x for x in line if x[0] >= now - 90000]), .2), left=left)
    total, done, ahead = work(hours, start, reset), work(hours, start, now), work(hours, now, reset)
    out['ideal'] = [round(100 * work(hours, start, start + i * WEEK / 84) / total, 1) for i in range(85)]

    # Pace: the average of this whole week and of the last day
    rate = used / done if done > 0 else 0
    day = next(((t, u) for t, u in line if t >= now - 86400), None)
    if day and now - day[0] > 6 * 3600:
        w = work(hours, day[0], now)
        if w > 1: rate = (rate + max(0, used - day[1]) / w) / 2
    end = used + rate * ahead
    out['projected'] = round(end, 1)

    # Today: what was left when the day began (or at the first reading in it), shared over the working time until the reset
    mid, nxt = midnight(now), min(midnight(now, 1), reset)
    before = [x for x in line if x[0] <= mid]; first = (max(mid, start), before[-1][1]) if before else (start, 0) if start >= mid else next((x for x in line if x[0] > mid), (now, used))
    share = work(hours, first[0], nxt) / max(work(hours, first[0], reset), 1e-9)
    out['today'] = {'budget': round((100 - first[1]) * share, 1), 'used': round(max(0, used - first[1]), 1), 'since': first[0] if first[0] > max(mid, start) + 1800 else None}
    if used >= 100: out['status'] = 'out'; return out
    if done / total < 0.1: out['status'] = 'early'
    elif end > 105: out['status'] = 'fast'; out['empty'] = when(hours, now, reset, left / rate)
    elif end < 92: out['status'] = 'slow'
    else: out['status'] = 'ok'

    cost = session_cost(five, week)
    if cost and five:
        f = out['five']; now_left = (100 - f['used']) / 100
        can = now_left + max(0, reset - (f['resets'] or now)) / FIVE if f['resets'] else (reset - now) / FIVE
        out['sessions'] = {'cost': round(cost, 1), 'need': round(left / cost, 1), 'fit': round(can, 1), 'lost': round(max(0, left - can * cost), 1)}
    return out

# ---------- showing it

NAMES = {'claude': 'Claude', 'codex': 'Codex', 'agy': 'Antigravity', 'opencode': 'OpenCode'}
FILES = {'claude': '.claude/projects', 'codex': '.codex/sessions', 'agy': '.gemini/antigravity-cli/conversations', 'opencode': '.local/share/opencode/opencode.db'}

def pools(db, now):
    counts = [0] * 24
    for h, n in db.execute("select cast(strftime('%H',ts,'unixepoch','localtime') as int),count(*) from events where ts>? group by 1", (now - 28 * 86400,)): counts[h] = n
    hours = pattern(counts)
    read = {}
    tool_ = "case when instr(l.pool,':') then substr(l.pool,1,instr(l.pool,':')-1) else l.pool end"
    for pool, win, ts, used, resets, who in db.execute(f'select pool,win,ts,used,resets,{account(tool_, "l.ts")} from limits l where ts>? order by ts', (now - 28 * 86400,)):
        read.setdefault((pool, who), {}).setdefault(win, []).append((ts, used, resets))
    out = []
    for (id, who), r in read.items():
        if r.get('week', [(0,)])[-1][0] < now - 8 * 86400: continue # a limit that no longer exists
        tool, _, part = id.partition(':')
        name = db.execute('select v from meta where k=?', ('name:' + id,)).fetchone()
        part = (name[0].replace(' models', '').replace(' Models', '') if name else part)
        out.append({'id': id, 'account': who, 'tool': tool, 'name': NAMES[tool] + (f' · {part}' if part else ''), 'plan': plan(r.get('week'), r.get('five', []), hours, now)})
    out.sort(key=lambda p: (['claude', 'codex', 'agy'].index(p['tool']), ':' in p['id'] and p['id'] != 'agy:gemini', p['id'], p['account']))
    return out

# ---------- for other agents: Paddock hands this text to one that asks whether there is room for a big task

def at(t): return datetime.fromtimestamp(t).astimezone().strftime('%a %d %b %H:%M %Z') # a moment, not "in 3 hours": the text is read later

def num(v): return f'{v:.1f}'.rstrip('0').rstrip('.')

def room(p, now):
    """One limit: yes, carefully or no, and why. No is only for one that is used up; more than today's share is at most carefully, as the days to come can lend it.
    It goes by what was used, never by the forecast in plan()."""
    x, five = p['plan'], p['plan'].get('five') or {}; left = 100 - x['used']; five_left = 100 - five.get('used', 0); say = []; answer = 'yes'
    today = x.get('today'); share = max(0, min(left, today['budget'] - today['used'])) if today else None
    if left <= 0: answer = 'no'; say.append(f"the week is used up until {at(x['resets'])}")
    elif not x.get('resets'): say.append('the week starts new, with nothing used')
    else:
        say.append(f"{num(left)}% of the week is left until {at(x['resets'])}")
        if share >= .5:
            say.append(f"{num(share)}% of it is today's share")
            if share < 2: answer = 'carefully' # a big task goes past it
        else: answer = 'carefully'; say.append("today's share is used, so more comes from the days until then")
        if left < 10: answer = 'carefully'
    if left > 0 and five:
        if five_left <= 0: answer = 'no'; say.append(f"the 5-hour limit is used up until {at(five['resets'])}")
        elif not five.get('resets'): say.append('the 5-hour limit is unused')
        else:
            say.append(f"{num(five_left)}% of the 5-hour limit is left until {at(five['resets'])}")
            if five_left < 20: answer = 'carefully'
    if now - x['read'] > 1500: say.append(f"last read {at(x['read'])}, so it may be less by now")
    return f"- {p['name']}: {answer}. {'; '.join(say)}."

def answer(db, found, errors, now):
    """Only the accounts signed in now, and nothing that says which they are. Empty: there is no limit to speak of."""
    signed = dict(db.execute('select tool,id from accounts order by ts')) # the last one of each stays
    lines = [room(p, now) for p in found if p['plan'] and p['account'] == signed.get(p['tool'], p['account'])]
    if not lines: return ''
    head = ['Is there room for a big task today? For each limit of the AI agents on this device (a limit named after a model is for that model only):']
    foot = ['How much a task will use is not known here: this only says how much room there is. Percents of different limits are not the same amount of work.']
    failed = [k for k in errors if k.endswith(' limits')]
    if failed: foot.insert(0, f"Not read this time: {', '.join(failed)}.")
    while len('\n'.join(head + lines + foot)) > 3900: lines.pop() # Paddock takes 4,000 letters
    return '\n'.join(head + lines + foot)

def state(db, tools, errors):
    now = time.time()
    daily = db.execute(f"select date(ts,'unixepoch','localtime'),tool,sum(inp+out+cw),sum(cr),{account('e.tool', 'e.ts')} from events e where ts>=? group by 1,2,5 order by 1", (midnight(now, -89),)).fetchall()
    models = {str(d): db.execute('select tool,model,sum(inp+out+cw),sum(out),sum(cr),count(*) from events where ts>=? group by 1,2 order by 3 desc limit 25', (midnight(now, 1 - d),)).fetchall() for d in (7, 30, 90)}
    out = {'now': now, 'tools': tools, 'errors': errors, 'pools': pools(db, now), 'daily': daily, 'models': models}
    try: out['answer'] = answer(db, out['pools'], errors, now)
    except Exception as e: errors['Answer for agents'] = (str(e) or type(e).__name__)[:200] # the panel must get the rest all the same
    return out

def read(db):
    errors, tools = {}, [t for t, f in FILES.items() if (HOME / f).exists()]
    path = env()['PATH']
    for kind, jobs in (('limits', LIMITS), ('tokens', TOKENS)):
        for tool, job in jobs.items():
            if tool not in tools or (kind == 'limits' and not shutil.which(tool, path=path)): continue
            try: job(db, DATA) if kind == 'limits' else job(db); db.commit()
            except Exception as e: # one agent failing must not stop the others
                db.rollback(); errors[f'{NAMES[tool]} {kind}'] = (str(e) or type(e).__name__)[:200]
    return state(db, tools, errors)

def main():
    DATA.mkdir(parents=True, exist_ok=True, mode=0o700); db = connect(DATA / 'ration.db')
    print(json.dumps(read(db), separators=(',', ':')))

if __name__ == '__main__': main()
*/
// The panel. build.py puts reader.py before it and writes ration.js, the file to add to Paddock.
const TOOLS = { agy: 'Antigravity', claude: 'Claude', codex: 'Codex', opencode: 'OpenCode' }, STATES = ['ok', 'slow', 'fast', 'out', 'early', 'new'];
const DAY = 86400, STALE = 25 * 60;
let names = {}, data = {}, failed = {}, seen = [], goal = null, whatIf = false, look_ = 'game', settings = false, days = 30, kind = 'new', where = '', all = false, starting = new Set(), note = '';

const css = document.createElement('style');
css.textContent = `:root{--agy:#338ced;--claude:#e76624;--codex:#00a888;--opencode:#d28e05;--good:#0aac23;--warn:#fbb315;--crit:#dc3c3d}:root.light{--agy:#257de0;--claude:#f47230;--codex:#00b894;--opencode:#f2a600}:root.simple{--claude:#d97757}
h2{font-size:17px;line-height:1.35;margin:0;font-weight:700;text-wrap:balance}h3{font-size:15px;margin:0;font-weight:700}p{margin:0}small,.soft{color:var(--soft);font-size:13px}
svg.px,svg.art{display:block;flex:none;overflow:visible;shape-rendering:crispEdges}svg text{fill:var(--soft);font-size:11px}
.box{border:2px solid var(--line);border-radius:16px;padding:14px}
.lead{display:flex;gap:14px;align-items:center;border-color:var(--text)}.lead p{margin-top:4px;color:var(--soft);font-size:13.5px}
button{border-radius:12px;border-width:2px 2px 4px}button:active:not(:disabled){translate:0 2px}button:focus-visible,input:focus-visible{outline:3px solid var(--accent);outline-offset:-3px}button:disabled{opacity:.6}
.team{display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr));gap:6px;margin:0 0 16px}.title{display:flex;justify-content:space-between;align-items:center;gap:12px}.title small{display:block;margin-top:2px}.gear,.simple .gear{display:block;margin:0 -10px 0 auto;padding:12px;line-height:0;background:none;border:0;color:var(--soft)}.gear:hover,.gear[aria-expanded=true]{color:var(--text)}.head{position:relative}.menu{position:absolute;z-index:5;top:100%;right:0;min-width:150px;padding:4px;background:var(--bg);border:1px solid var(--line);border-radius:12px}.menu button{display:flex;align-items:center;justify-content:space-between;gap:16px;width:100%;min-height:40px;padding:8px 12px;border:0;border-radius:8px;background:none;text-align:left}.menu button:hover,.menu button:focus-visible{background:var(--raise)}.level{margin-top:10px}.eat{cursor:pointer}.days{position:relative;margin-top:14px;touch-action:pan-y}.days>svg{display:block;width:100%}.team button{display:flex;flex-direction:column;align-items:center;gap:6px;padding:9px 2px 7px;min-width:0;font-size:12px;line-height:1.2;background:none}.team button[aria-pressed=true]{background:var(--raise);border-color:var(--text)}
.team .who{margin:auto 0;max-width:100%;overflow-wrap:anywhere;font-weight:600}.team .who small{display:block;font-weight:400;font-size:11px}.team .bar{width:calc(100% - 12px)}.team .has{gap:3px}@media (max-width:339px){.team{grid-template-columns:repeat(3,minmax(0,1fr))}}
.top{display:flex;gap:4px 12px;justify-content:space-between;align-items:center;flex-wrap:wrap}
.level{border-radius:16px;position:relative;touch-action:pan-y;cursor:pointer;overflow:hidden}.level>svg{display:block;width:100%}.level text{font-weight:600}
.rows{margin-top:14px}.row{display:grid;grid-template-columns:14px 52px 1fr 104px;gap:9px;align-items:center;font-size:13.5px;margin-top:9px}.row>:last-child{white-space:nowrap;display:flex;gap:6px;justify-content:flex-end;align-items:center;font-variant-numeric:tabular-nums}
.bar{height:12px;border-radius:6px;display:block;background:var(--line);position:relative;overflow:hidden}.bar i{display:block;height:100%}.bar svg{position:absolute;inset:0;width:100%;height:100%}
.what{margin-top:14px}.what .top button{padding:5px 10px;font-size:13px}.ask{margin-top:14px;font-size:13.5px}.goal{margin-top:14px;display:flex;align-items:center;gap:6px;flex-wrap:wrap}.goal input{width:56px;padding:7px 4px;text-align:center;border-radius:12px;font-weight:700;appearance:textfield;-moz-appearance:textfield}.goal input::-webkit-inner-spin-button{display:none}.goal button{width:38px;padding:7px 0;font-weight:700}


section{padding:24px 0 0}.plot{position:relative;margin-top:12px;touch-action:pan-y}.plot svg{display:block;width:100%;overflow:visible}
.tip{border-radius:9px;position:fixed;pointer-events:none;background:var(--text);color:var(--bg);padding:6px 9px;font-size:12.5px;white-space:pre;z-index:2}
.pick{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}.pick button{padding:6px 10px;font-size:13.5px}.pick button[aria-pressed=true]{background:var(--accent);color:var(--ink);border-color:var(--accent)}
.total{margin-top:16px}.total small{display:block;margin-top:7px}.simple .total .num{font-size:30px}.legend{display:flex;gap:6px 16px;flex-wrap:wrap;margin-top:14px;font-size:13.5px}.legend span{display:flex;gap:6px;align-items:center}.legend b{font-weight:600;font-variant-numeric:tabular-nums}
.wide{overflow-x:auto;margin-top:12px}table{border-collapse:collapse;width:100%;font-size:13px;font-variant-numeric:tabular-nums}th{font-weight:500;color:var(--soft)}th,td{padding:6px 8px;text-align:right;border-bottom:2px solid var(--line);white-space:nowrap}th:first-child,td:first-child{text-align:left;padding-left:0}td:first-child{white-space:normal;overflow-wrap:anywhere;min-width:130px}.name{display:flex;gap:9px;align-items:center}.name>:first-child{width:22px;flex:none}
.pace{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:12px}.pace>div{background:var(--raise);border-radius:14px;padding:12px 14px}.pace .gauge{grid-column:1/3;background:none;padding:0 12px;position:relative}.zones{display:flex;gap:4px;padding-top:27px}.zones span{text-align:center;font-size:13px;color:var(--soft)}.zones i{display:block;height:10px;border-radius:5px;margin-bottom:6px;opacity:.3}.zones .on{color:var(--text);font-weight:700}.zones .on i{opacity:1}.gauge .run{position:absolute;top:1px;margin-left:-12px}.purse{grid-template-columns:repeat(3,minmax(0,1fr))!important}.purse span{display:flex;gap:8px;align-items:center;min-height:25px}.purse>div:last-child{grid-column:auto}.purse .px{flex:0 1 auto;min-width:0;height:auto}.has{display:flex;gap:6px;align-items:center}.jar{position:relative;margin-bottom:14px}.jar svg{display:block;width:100%}.jar small{display:block;text-align:right;margin-top:4px}@media (max-width:460px){.purse{gap:6px!important}.purse>div{padding:10px!important}.purse span>.px:only-child{width:100%;height:auto}}.pace small{display:block;margin-top:6px;font-size:12px}
.dev{display:flex;align-items:center;gap:10px;margin-top:12px}.dev span{flex:1;min-width:0}.dev small{display:block;overflow-wrap:anywhere}.dev button{flex:none;padding:7px 12px}.bad{color:var(--text);border-left:3px solid var(--crit);padding-left:10px;margin-top:10px;font-size:13.5px;overflow-wrap:anywhere}
.bob{animation:bob 1s steps(2,jump-none) infinite alternate}.drift{animation:drift 60s linear infinite alternate}@keyframes bob{to{translate:0 -3px}}@keyframes drift{to{translate:50px 0}}@media (prefers-reduced-motion:reduce){.bob,.drift{animation:none}}
.simple button{border-radius:9px;border-width:1px}.simple .box{clip-path:none;border:1px solid var(--line);border-radius:12px}.simple button:active:not(:disabled){translate:none}.simple .goal input{border-radius:9px}
.logo{display:block;flex:none}.simple .dot{display:inline-block;width:10px;height:10px;border-radius:50%;flex:none}.simple .num{font-size:15px;font-weight:650;font-variant-numeric:tabular-nums}.simple .bar{height:6px;border-radius:3px}.simple .bar i{border-radius:3px}.simple .bar svg{display:none}
.simple .team{gap:4px}.simple .team button{border-color:transparent;padding:10px 2px}.simple .team button[aria-pressed=true]{border-color:var(--line)}.simple .team .num{font-size:17px}.simple .team .who{font-weight:500}
.simple .row{grid-template-columns:52px 1fr 104px}.simple .level{cursor:default;overflow:visible}.simple .level text{font-weight:400}.simple th,.simple td{border-bottom-width:1px}
.simple .track{padding-top:0}.simple .road{height:4px;border-radius:2px}.simple .pace .num{font-size:20px;white-space:nowrap}@media (max-width:339px){.simple .pace .num{font-size:16px}}.simple .zones{padding-top:8px}.simple .zones i{height:6px;border-radius:3px}.simple .gauge .run{top:3px;margin-left:-8px;line-height:0;z-index:1}.simple .gauge .dot{width:16px;height:16px;background:var(--text)!important;border:3px solid var(--bg)}.simple .name>:first-child{color:var(--soft);font-size:13px}`;
document.head.append(css);
const box = document.createElement('div'); document.body.append(box);

// ---------- what a reader answered, checked: names in it come from the agents' files
const n = (v) => (Number.isFinite(v) ? v : 0), t = (v, most = 80) => String(v ?? '').slice(0, most), list = (v, most) => (Array.isArray(v) ? v.slice(0, most) : []);
const points = (a, most) => list(a, most).map((q) => [n(q?.[0]), n(q?.[1])]);
const five = (f) => (f ? { used: n(f.used), resets: f.resets ? n(f.resets) : null, line: points(f.line, 220) } : null);
function plan(x) {
  if (!x || !STATES.includes(x.status)) return null;
  const p = { status: x.status, used: n(x.used), resets: x.resets ? n(x.resets) : null, read: n(x.read), five: five(x.five) }; if (x.status === 'new' || !p.resets) return { ...p, status: 'new' };
  const ideal = list(x.ideal, 85).map(n); if (ideal.length !== 85) return null;
  return { ...p, start: n(x.start), left: n(x.left), projected: n(x.projected), empty: n(x.empty), ideal, line: points(x.line, 220), recent: points(x.recent, 600), today: { budget: n(x.today?.budget), used: n(x.today?.used), since: n(x.today?.since) },
    sessions: x.sessions ? { cost: n(x.sessions.cost), need: n(x.sessions.need), fit: n(x.sessions.fit), lost: n(x.sessions.lost) } : null };
}
const clean = (s) => ({ now: n(s.now), tools: list(s.tools, 9).filter((k) => Object.hasOwn(TOOLS, k)), errors: Object.entries(s.errors || {}).slice(0, 9).map(([k, v]) => [t(k), t(v, 200)]),
  pools: list(s.pools, 60).filter((p) => Object.hasOwn(TOOLS, p?.tool)).map((p) => ({ id: t(p.id), account: t(p.account, 16), tool: p.tool, name: t(p.name), plan: plan(p.plan) })).filter((p) => p.plan),
  daily: list(s.daily, 1500).filter((d) => Object.hasOwn(TOOLS, d?.[1])).map((d) => [t(d[0], 10), d[1], n(d[2]), n(d[3]), t(d[4], 16)]),
  models: Object.fromEntries([7, 30, 90].map((k) => [k, list(s.models?.[k], 25).filter((m) => Object.hasOwn(TOOLS, m?.[0])).map((m) => [m[0], t(m[1]), n(m[2]), n(m[3]), n(m[4]), n(m[5])])])) });

// ---------- devices: Paddock runs the reader every 5 minutes on those the user ticked, also with no page open, and keeps its last answer
/** An answer of the reader, if it is newer than what is shown. When there is none, why. */
async function take(r) {
  if (!r) return; const d = r.device;
  if (!r.ok) { failed[d] = t(r.error, 300); return; }
  let s; try { s = clean(JSON.parse(r.out)); } catch { failed[d] = 'The reader’s answer can’t be read.'; return; }
  delete failed[d]; if (s.now > (data[d]?.now || 0)) { data[d] = s; await paddock.store.set(`data:${d}`, s); }
}
const nameOf = (d) => seen.find((x) => x.id === d)?.name || names[d] || '';
const reads = () => seen.filter((x) => x.ticked);
async function look() {
  seen = await paddock.devices();
  await Promise.all(reads().map(async (x) => take(await paddock.last('read', { device: x.id }).catch(() => null))));
}
async function again() {
  const l = reads(); note = ''; l.forEach((x) => starting.add(x.id)); draw(); const no = [];
  await Promise.all(l.map(async (x) => { try { await take(await paddock.run('read', { device: x.id })); } catch (e) { no.push(`${x.name}: ${e.message}`); } starting.delete(x.id); }));
  note = no.join(' '); draw();
}
const now = () => Date.now() / 1000;

// ---------- all devices together
/** Limits belong to an account, not a device. Claude and Codex say which account it is. Where that isn't known, as with Antigravity, two devices share one when all limits of that tool reset at the same moment. */
function together(a, b) {
  if (a.p.id !== b.p.id) return false; if (a.p.account && b.p.account) return a.p.account === b.p.account; if (a.d === b.d) return false;
  const of = (x) => new Map(data[x.d].pools.filter((q) => q.tool === x.p.tool && q.account === x.p.account && q.plan.resets > now()).map((q) => [q.id, q.plan.resets])), other = of(b);
  return [...of(a)].every(([id, reset]) => !other.has(id) || Math.abs(other.get(id) - reset) < 300);
}
/** Every limit of every account once: the newest reading counts. `on` are the devices that have it. */
function pools() {
  const groups = [], read = (x) => x.p.plan.read;
  for (const x of Object.entries(data).flatMap(([d, s]) => s.pools.map((p) => ({ d, p }))).sort((a, b) => read(b) - read(a))) { const g = groups.find((l) => together(l[0], x)); if (g) g.push(x); else groups.push([x]); }
  const out = groups.map((g) => {
    const p = { ...g[0].p, on: g.map((x) => x.d) }, longer = g.find(({ p: q }) => q.plan.line?.length > (p.plan.line?.length || 0) * 2 && p.plan.used - q.plan.used < 2 && Math.abs(q.plan.resets - p.plan.resets) < 900); // it has watched for longer
    return longer ? { ...p, plan: longer.p.plan } : p;
  }).sort((a, b) => (a.account + a.on.slice().sort()[0] < b.account + b.on.slice().sort()[0] ? -1 : 1));
  const plain = new Map(out.map((p) => [p, p.name])), taken = new Map(); // more accounts of the same: each is called after its devices, and numbered when they are the same ones
  for (const p of out) if (out.some((q) => q !== p && q.id === p.id)) { const name = `${plain.get(p)} · ${p.on.map(nameOf).sort().slice(0, 2).join(' + ')}`, k = (taken.get(name) || 0) + 1; taken.set(name, k); p.name = k > 1 ? `${name} ${k}` : name; p.place = true; }
  const order = ['claude', 'codex', 'agy', 'opencode'], ids = [...new Set(Object.values(data).flatMap((d) => d.pools.map((p) => p.id)))]; // as the reader puts them
  return out.sort((a, b) => order.indexOf(a.tool) - order.indexOf(b.tool) || ids.indexOf(a.id) - ids.indexOf(b.id));
}
// ---------- speed
/** % an hour over the last hours, from readings that each hold until the next. A limit began its window at 0%, so that counts as a reading too. null: not watched for long enough. */
function speed(line, start, end, used, hours) {
  const from = Math.max(end - hours * 3600, start); let was = from <= start ? 0 : null, since = from;
  if (was === null) { const before = line.filter((q) => q[0] <= from).at(-1); if (before) was = before[1]; else if (line.length && line[0][0] < from + (end - from) * .5) [since, was] = line[0]; }
  return was === null || end - since < 900 ? null : Math.max(0, used - was) / ((end - since) / 3600);
}
const rate = (v) => (v >= 10 ? Math.round(v) : v.toFixed(1)) + '%/h';
/** The hours to finish in. Without a choice, goal is null: all that is left until the reset. */
const remaining = (x) => Math.max(1, Math.ceil((x.resets - x.read) / 3600)), within = (x) => Math.min(goal ?? Infinity, (x.resets - x.read) / 3600), sooner = (x) => goal !== null && goal < (x.resets - x.read) / 3600;
/** The pace now: the last hour as it was measured, not an average of the week and not a forecast. null: not watched for long enough, or no longer read. */
function current(x) {
  if (!x.recent || now() - x.read > STALE) return null; const v = speed(x.recent, x.start, x.read, x.used, 1), f = x.five; if (v === null) return null;
  const five_ = v ? 0 : (f?.resets && speed(f.line, f.resets - 18000, x.read, f.used, 1)) || 0; // the week comes in whole percents: the 5-hour limit shows sooner that something is used, and how much of the week that is once its cost is known
  return { v: v || five_ * (x.sessions?.cost || 0) / 100, words: v ? rate(v) : !five_ ? '0%/h' : x.sessions?.cost ? `~${rate(Math.max(.1, five_ * x.sessions.cost / 100))}` : '<1%/h' };
}
/** The game: 100 cookies a week. Eat today's before the day is over, keep the others for the days until the reset. */
const symbols = () => `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs><symbol id="cookie" viewBox="0 0 8 8">${paint(ART.cookie)}</symbol><symbol id="carried" viewBox="0 0 8 8">${paint(ART.cookie).replaceAll('#dd9a4e', '#7fd0c0').replaceAll('#5b3019', '#1d5a50')}</symbol>${[['eaten', 'var(--line)'], ['over', 'var(--crit)']].map(([id, ink]) => `<symbol id="${id}" viewBox="0 0 8 8"><g fill="${ink}">${cells(ART.cookie.map((r) => r.replace(/h/g, 'k')), (c, x_, y_, w_) => `<rect x="${x_}" y="${y_}" width="${w_}" height="1"/>`)}</g><path d="M2 5h1v1h-1zM5 3h1v1h-1zM4 6h1v1h-1z" fill="#dd9a4e"/></symbol>`).join('')}</defs></svg>`;
const cookies = (x) => { const today = x.ideal && x.status !== 'out' ? daily(x).find((d) => !d.when) : null, left = 100 - Math.round(x.used), eat = today ? Math.min(left, Math.round(Math.max(0, today.target - today.used))) : 0; return { left, eat, keep: left - eat }; };
const cookie = (size, more = '') => `<svg class="art" width="${size}" height="${size}" viewBox="0 0 8 8" aria-hidden="true"${more}><use href="#cookie"/></svg>`;
function purse(x) {
  const c = cookies(x);
  if (!game()) return `<div class="pace purse">${[[`${c.eat}%`, c.eat ? 'left for today' : 'today is done'], [`${c.keep}%`, 'keep for later'], [left(x.resets - now()).toLowerCase(), 'until the reset']].map(([v, name]) => `<div><b class="num">${v}</b><small>${name}</small></div>`).join('')}</div>`;
  return `<div class="pace purse"><div><span>${cookie(24)}${pixels(`${c.eat}%`, 4)}</span><small>${c.eat ? 'eat today' : 'today is done'}</small></div><div><span>${cookie(24, ' opacity=".45"')}${pixels(`${c.keep}%`, 4)}</span><small>keep for later</small></div><div><span>${pixels(left(x.resets - now()), 4)}</span><small>until new cookies</small></div></div>`;
}
/** The whole week in one jar: empty places are eaten, bright ones are for today, pale ones to keep. */
function jar(x) {
  const c = cookies(x), used = 100 - c.left;
  return `<div class="jar"><svg viewBox="0 0 250 40" role="img" aria-label="${c.left}% left, ${c.eat}% of it for today">${Array.from({ length: 100 }, (_, i) => `<use href="#${i < used ? 'eaten' : 'cookie'}" x="${i % 25 * 10 + .7}" y="${Math.floor(i / 25) * 10 + .7}" width="8.600" height="8.600"${i >= used + c.eat ? ' opacity=".45"' : ''}/>`).join('')}</svg><small>${c.left}% left</small></div>`;
}
/** Where the bar stands, 0 to 100, good from 35 to 65. People work in bursts, so one quick hour is not fast: it counts what was eaten today against the plan by now, which follows the hours the user usually works, and leaves room for a burst.
    Fast is ahead of that and still eating quickly, slow is behind it and eating slowly: who slows down, or gets going, is good again. */
function verdict(x, pace_, need, hurry) {
  if (hurry) { const off = pace_ - need; return Math.abs(off) <= 1 ? 50 + off * 15 : Math.max(0, Math.min(100, 50 * pace_ / need)); } // the what-if has only a pace; one step of 1% in an hour says nothing
  const d = new Date(x.read * 1e3); d.setHours(0, 0, 0, 0); const from = x.today.since || Math.max(d / 1e3, x.start); d.setHours(24); const end = Math.min(d / 1e3, x.resets);
  const byNow = x.today.budget * (ideal(x, x.read) - ideal(x, from)) / Math.max(.01, ideal(x, end) - ideal(x, from)), room = Math.max(1.5, x.today.budget / 4), ahead = (x.today.used - byNow) / room;
  if (ahead > 1 && pace_ > need) return Math.min(100, 70 + (ahead - 1) * 15); if (ahead < -1 && pace_ < need) return Math.max(0, 30 + (ahead + 1) * 15);
  return 50 + Math.max(-1, Math.min(1, ahead)) * 13;
}
const ZONES = [['Slow', '--warn', 35], ['Good', '--good', 30], ['Fast', '--crit', 35]];
function gauge(p, c, g) {
  const x = p.plan, part = c ? verdict(x, c.v, g.v, sooner(x)) : null, zone = part === null ? -1 : part < 35 ? 0 : part <= 65 ? 1 : 2;
  return `<div class="gauge" role="img" aria-label="${zone < 0 ? 'Pace not known yet' : `Pace now: ${ZONES[zone][0]}`}">${c ? `<div class="run" data-part="${part}" style="left:calc(12px + (100% - 24px) * ${part / 100})">${game() ? sprite(p, 2) : '<span class="dot"></span>'}</div>` : ''}<div class="zones">${ZONES.map(([name, ink, w], i) => `<span style="flex:${w}"${i === zone ? ' class="on"' : ''}><i style="background:var(${ink})"></i>${name}</span>`).join('')}</div></div>`;
}
/** The pace that reaches today's goal by midnight, or all of it in the hours of the what-if. */
function guide(x) {
  if (sooner(x)) return { v: (100 - x.used) / within(x) };
  const todo = x.today.budget - x.today.used, d = new Date(x.read * 1e3); d.setHours(24, 0, 0, 0); const h = Math.max(.25, (Math.min(d / 1e3, x.resets) - x.read) / 3600);
  const t_ = x.read, most = ideal(x, t_ + h * 3600) - ideal(x, t_), soon = Math.min(1, h);
  return todo < .5 ? { v: 0 } : { v: most > .05 ? todo * (ideal(x, t_ + soon * 3600) - ideal(x, t_)) / most / soon : todo / h };
}
// ---------- the page
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = (v) => (v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e8 ? 0 : 1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}K` : String(Math.round(v)));
const axis = (v) => (v >= 1e9 ? `${+(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${+(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${+(v / 1e3).toFixed(1)}K` : String(v));
const pc = (v) => `${v > 0 && v < 1 ? '<1' : Math.round(v)}%`;
const at = (s) => { const d = new Date(s * 1e3), h = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); return d.toDateString() === new Date().toDateString() ? h : `${d.toLocaleDateString([], Math.abs(s - now()) > 6 * DAY ? { weekday: 'short', day: 'numeric', month: 'short' } : { weekday: 'short' })} ${h}`; };
const span = (s) => { const m = Math.max(1, Math.round(s / 60)), h = Math.round(m / 60); return m < 60 ? `${m} min` : h < 48 ? `${h} h` : `${Math.round(h / 24)} days`; };
// ---------- pixel art: b the tool's colour, s its shade, d dark, w white, y gold
const GOLD = '#ffc933', PINK = '#ff5fa8', DARK = '#17122b';
/** One creature for each tool. `shut` is [row, what it looks like with its eyes closed]. */
/** The agents' official logos, for the simple look, in one colour each. Claude's is from anthropic.com, where Fable has the same one; the others are from Lobe Icons (MIT). */
const LOGOS = {
  claude: ['0 0 125 125', 'M54.38 118.75L56.12 111L58.12 101L59.75 93L61.25 83.12L62.12 79.88L62 79.62L61.38 79.75L53.88 90L42.5 105.38L33.5 114.88L31.38 115.75L27.62 113.88L28 110.38L30.12 107.38L42.5 91.5L50 81.62L54.88 76L54.75 75.25H54.5L21.5 96.75L15.62 97.5L13 95.12L13.38 91.25L14.62 90L24.5 83.12L49.12 69.38L49.5 68.12L49.12 67.5H47.88L43.75 67.25L29.75 66.88L17.62 66.38L5.75 65.75L2.75 65.12L0 61.38L0.25 59.5L2.75 57.88L6.38 58.12L14.25 58.75L26.12 59.5L34.75 60L47.5 61.38H49.5L49.75 60.5L49.12 60L48.62 59.5L36.25 51.25L23 42.5L16 37.38L12.25 34.75L10.38 32.38L9.62 27.12L13 23.38L17.62 23.75L18.75 24L23.38 27.62L33.25 35.25L46.25 44.88L48.12 46.38L49 45.88V45.5L48.12 44.12L41.12 31.38L33.62 18.38L30.25 13L29.38 9.75C29.04 8.62 28.88 7.38 28.88 6L32.75 0.75L34.88 0L40.12 0.75L42.25 2.62L45.5 10L50.62 21.62L58.75 37.38L61.12 42.12L62.38 46.38L62.88 47.75H63.75V47L64.38 38L65.62 27.12L66.88 13.12L67.25 9.12L69.25 4.38L73.12 1.88L76.12 3.25L78.62 6.88L78.25 9.12L76.88 18.75L73.88 33.88L72 44.12H73.12L74.38 42.75L79.5 36L88.12 25.25L91.88 21L96.38 16.25L99.25 14H104.62L108.5 19.88L106.75 26L101.25 33L96.62 38.88L90 47.75L86 54.88L86.38 55.38H87.25L102.12 52.12L110.25 50.75L119.75 49.12L124.12 51.12L124.62 53.12L122.88 57.38L112.62 59.88L100.62 62.25L82.75 66.5L82.5 66.62L82.75 67L90.75 67.75L94.25 68H102.75L118.5 69.12L122.62 71.88L125 75.12L124.62 77.75L118.25 80.88L109.75 78.88L89.75 74.12L83 72.5H82V73L87.75 78.62L98.12 88L111.25 100.12L111.88 103.12L110.25 105.62L108.5 105.38L97 96.62L92.5 92.75L82.5 84.38H81.88V85.25L84.12 88.62L96.38 107L97 112.62L96.12 114.38L92.88 115.5L89.5 114.88L82.25 104.88L74.88 93.5L68.88 83.38L68.25 83.88L64.62 121.62L63 123.5L59.25 125L56.12 122.62L54.38 118.75Z'],
  codex: ['0 0 24 24', 'M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z'],
  agy: ['0 0 24 24', 'M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z'],
  opencode: ['1 1 22 22', 'M16 6H8v12h8V6zm4 16H4V2h16v20z'] };
/** The two that have more colours, as small pictures: Paddock wants no gradients or blur drawn in a panel. */
const PICTURES = { agy: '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',
  codex: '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' };
const HEROES = {
  claude: { shut: [4, '.bbbbbbbbbb.'], art: ['..b......b..', '.bbb....bbb.', '.bsbbbbbbsb.', '.bbbbbbbbbb.', '.bbdbbbbdbb.', '.bbdbbbbdbb.', '.bbbbddbbbb.', '.bwwwwwwwwb.', '..bbbbbbbb..', '..bbbbbbbb..', '..bb....bb..', '..ss....ss..'] },
  codex: { shut: [4, '.bddddddddb.'], art: ['.....ss.....', '.....bb.....', '.bbbbbbbbbb.', '.bddddddddb.', '.bdwddddwdb.', '.bdwddddwdb.', '.bddddddddb.', '.bbbbbbbbbb.', 's.bbbbbbbb.s', 's.bswwwwsb.s', '..bbbbbbbb..', '..ss....ss..'] },
  agy: { shut: [4, '.bbbbbbbbbb.'], art: ['....bbbb....', '..bbbbbbbb..', '.bbwbbbbbbb.', '.bwbbbbbbbb.', '.bbbdbbdbbb.', '.bbbdbbdbbb.', '.bbbbbbbbbb.', '.bbbbddbbbb.', '.bbbbbbbbbb.', '.bsbbssbbsb.', '.b..b..b..b.', '....s..s....'] },
  opencode: { shut: [4, 'bbbbbbbbbbbb'], art: ['............', '..bb....bb..', '..bbbbbbbb..', '.bbbbbbbbbb.', 'bbbwwbbwwbbb', 'bbbwdbbwdbbb', 'bbbbbbbbbbbb', 'bbsbbbbbbsbb', 'bbbddddddbbb', '.bbbwbbwbbb.', '.bbbbbbbbbb.', '.ss......ss.'] } };
const ART = {
  cookie: ['..kkkk..', '.kkkhkk.', 'kkhkkkkk', 'kkkkkkhk', 'khkkkkkk', 'kkkkhkkk', '.kkkkkk.', '..kkkk..'],
  star: ['...y...', '..yyy..', 'yyyyyyy', '.yyyyy.', '.yy.yy.', '.y...y.'], flag: ['wbbbb..', 'wbbbbbb', 'wbbbb..', 'w......', 'w......', 'w......', 'w......'],
  bolt: ['...yy.', '..yy..', '.yyyyy', '...yy.', '..yy..', '..y...'], sun: ['y..y..y', '.yyyyy.', '.yyyyy.', 'yyyyyyy', '.yyyyy.', '.yyyyy.', 'y..y..y'], moon: ['..www.', '.www..', 'www...', 'www...', '.www.w', '..www.'],
  cloud: ['...wwww.....', '.wwwwwwww...', 'wwwwwwwwwwww', 'wwwwwwwwwwww'], coin: ['.yy.', 'yywy', 'yywy', 'yyyy', '.yy.'], tent: ['.......r.......', '......rrr......', '.....rrwrr.....', '....rrwwwrr....', '...rrrwdwrrr...', '..rrrwdddwrrr..', '.rrrrwdddwrrrr.', 'rrrrwdddddwrrrr'] };
const cells = (rows, each) => rows.map((r, y) => [...r.matchAll(/([a-z])\1*/g)].map((m) => each(m[1], m.index, y, m[0].length)).join('')).join('');
const paint = (rows, ink = '--accent') => cells(rows, (c, x, y, w) => { const r = `x="${x}" y="${y}" width="${w}" height="1"`, fill = { b: `var(${ink})`, s: `var(${ink})`, d: DARK, w: '#fff', y: GOLD, r: '#e8484d', k: '#dd9a4e', h: '#5b3019' }[c]; return `<rect ${r} fill="${fill}"/>${c === 's' ? `<rect ${r} fill="${DARK}" opacity=".35"/>` : ''}`; });
const game = () => look_ === 'game';
const icon = (k, size, ink) => { if (!game()) return ''; const a = ART[k], w = a[0].length; return `<svg class="art" width="${w * size}" height="${a.length * size}" viewBox="0 0 ${w} ${a.length}" aria-hidden="true">${paint(a, ink)}</svg>`; };
/** The creature as cells of a 12 × 12 grid. A limit of one model only wears a crown. */
function body(p, asleep, outline) {
  const h = HEROES[p.tool], rows = asleep ? h.art.map((r, i) => (i === h.shut[0] ? h.shut[1] : r)) : h.art;
  return `${outline ? `<g fill="${DARK}">${cells(rows.map((r) => r.replace(/[a-z]/g, 'x')), (c, x, y, w) => `<rect x="${x - .6}" y="${y - .6}" width="${w + 1.2}" height="2.2"/>`)}</g>` : ''}${paint(rows, `--${p.tool}`)}${p.id.startsWith('claude:') ? `<g>${paint(['....y..y....', '....yyyy....'])}</g>` : ''}`;
}
const logo = (tool, size) => `<svg class="logo" width="${size}" height="${size}" viewBox="${LOGOS[tool][0]}" aria-hidden="true"><path fill="var(--${tool})" fill-rule="evenodd" d="${LOGOS[tool][1]}"/></svg>`;
const hero = (p, size, asleep) => (game() ? sprite(p, size, asleep) : PICTURES[p.tool] ? `<img class="logo" width="${7 * size}" height="${7 * size}" alt="" src="data:image/webp;base64,${PICTURES[p.tool]}">` : logo(p.tool, 7 * size));
const sprite = (p, size, asleep) => `<svg class="art" width="${12 * size}" height="${12 * size}" viewBox="0 0 12 12" aria-hidden="true">${body(p, asleep)}</svg>`;
const FONT = Object.fromEntries(Object.entries({ 0: '7,5,5,5,7', 1: '2,6,2,2,7', 2: '7,1,7,4,7', 3: '7,1,7,1,7', 4: '5,5,7,1,1', 5: '7,4,7,1,7', 6: '7,4,7,5,7', 7: '7,1,1,2,2', 8: '7,5,7,5,7', 9: '7,5,7,1,7', A: '2,5,7,5,5', B: '6,5,6,5,6', C: '7,4,4,4,7', D: '6,5,5,5,6', E: '7,4,6,4,7', F: '7,4,6,4,4', G: '7,4,5,5,7', H: '5,5,7,5,5', I: '7,2,2,2,7', K: '5,5,6,5,5', L: '4,4,4,4,7', O: '7,5,5,5,7', P: '7,5,7,4,4', R: '6,5,6,5,5', S: '7,4,7,1,7', T: '7,2,2,2,2', U: '5,5,5,5,7', V: '5,5,5,5,2', X: '5,5,2,5,5', Y: '5,5,2,2,2', Z: '7,1,2,4,7', ' ': '0,0,0,0,0' }).map(([k, v]) => [k, v.split(',').map(Number)]));
Object.assign(FONT, { M: [17, 27, 21, 17, 17], N: [9, 13, 11, 9, 9], W: [17, 17, 21, 27, 17], '%': [25, 26, 4, 11, 19], '.': [0, 0, 0, 0, 1], '+': [0, 2, 7, 2, 0], '<': [1, 2, 4, 2, 1], '?': [7, 1, 2, 0, 2], '~': [0, 5, 10, 0, 0], '/': [1, 1, 2, 4, 4] });
/** Words in pixel letters, as cells. Only for our own words: it knows few letters. */
function letters(words) {
  let x = 0, out = ''; for (const c of words) { const g = FONT[c]; if (!g) continue; const w = 'MW%'.includes(c) ? 5 : c === 'N' || c === '~' ? 4 : c === '.' ? 1 : 3; g.forEach((row, y) => { for (let i = 0; i < w; i++) if (row >> (w - 1 - i) & 1) out += `M${x + i} ${y}h1v1h-1z`; }); x += w + 1; }
  return { d: out, w: Math.max(1, x - 1) };
}
const pixels = (words, size, ink = 'var(--text)') => { if (!game()) return `<b class="num">${words.replace('/H', '/h')}</b>`; const g = letters(words); return `<svg class="px" width="${g.w * size}" height="${5 * size}" viewBox="0 0 ${g.w} 5" role="img" aria-label="${words}"><path d="${g.d}" fill="${ink}"/></svg>`; };
const left = (s) => { const m = Math.max(0, Math.floor(s / 60)), h = Math.floor(m / 60); return h >= 24 ? `${Math.floor(h / 24)}D ${h % 24}H` : h ? `${h}H ${m % 60}M` : `${m}M`; };

// ---------- one limit: its creature, its level and its numbers
const meter = (part, tool, parts = 20) => `<span class="bar"><i style="width:${Math.max(0, Math.min(100, part))}%;background:var(--${tool})"></i><svg viewBox="0 0 100 1" preserveAspectRatio="none" aria-hidden="true">${Array.from({ length: parts - 1 }, (_, i) => `<path d="M${(i + 1) * 100 / parts} 0v1" stroke="var(--bg)" stroke-width="2" vector-effect="non-scaling-stroke"/>`).join('')}</svg></span>`;
const row = (art, name, part, tool, right, star) => `<div class="row">${icon(art, 2, `--${tool}`).replaceAll('#fff', 'var(--text)')}<span>${name}</span>${meter(part, tool)}<span>${star ? icon('star', 2) : ''}${right}</span></div>`;
const label = (x) => (x.status === 'out' ? (game() ? 'Asleep' : 'Used up') : x.status === 'new' ? 'New week' : current(x) ? `${esc(current(x).words)} now` : '');
/** How many side by side: all in one row up to five, then rows that are as even as can be. */
const across = (n_) => (n_ <= 5 ? Math.max(3, n_) : [3, 4, 5].reduce((a, b) => (Math.ceil(n_ / b) * b - n_ <= Math.ceil(n_ / a) * a - n_ ? b : a)));
/** The short name says only what the creature or logo doesn't: the model, and the device where there are more accounts. */
const short_ = (p) => { const [name, ...rest] = p.name.split(' · '), place = p.place ? rest.pop() : ''; return `<span class="who">${esc((rest.join(' ') || name).replace(' and ', ' + '))}${place ? `<small>${esc(place)}</small>` : ''}</span>`; };
const team = (ps, on) => `<div class="team" style="--n:${across(ps.length)}" role="group" aria-label="Choose a limit">${ps.map((p) => { const out = p.plan.status === 'out'; return `<button data-hero="${esc(key(p))}" aria-pressed="${p === on}" aria-label="${esc(p.name)}, ${100 - Math.round(p.plan.used)}% left" title="${esc(p.name)}">${hero(p, game() ? 3 : 4, out)}${short_(p)}${game() ? `<span class="has">${cookie(16, out ? ' opacity=".3"' : '')}${pixels(`${100 - Math.round(p.plan.used)}%`, 2)}</span>` : meter(100 - p.plan.used, p.tool, 10) + pixels(`${100 - Math.round(p.plan.used)}%`, 3)}</button>`; }).join('')}</div>`;
const key = (p) => `${p.id}|${p.account || p.on.slice().sort()[0]}`;
function card(p, i) {
  const x = p.plan, f = x.five, d = x.today, on = x.status !== 'out', live = x.ideal && on; let calc = '';
  let h = `<div class="title"><div><h3>${esc(p.name)}</h3><small>${[label(x), x.resets ? `resets ${at(x.resets)}` : ''].filter(Boolean).join(' · ')}</small></div>${top_()}</div><div class="level" data-i="${i}"></div>`, rows = `<div class="rows">${game() ? jar(x) : row('flag', 'Week', 100 - x.used, p.tool, `${pc(100 - x.used)} left`)}`;
  if (f && on) rows += row('bolt', '5 hours', 100 - f.used, p.tool, f.used >= 100 && f.resets ? at(f.resets) : `${pc(100 - f.used)} left`);
  if (d && on && !game()) rows += row('sun', 'Today', d.budget ? 100 * Math.max(0, d.budget - d.used) / d.budget : 0, p.tool, `${pc(Math.max(0, d.budget - d.used))} left`);
  rows += '</div>';
  if (live) {
    const c = current(x), g = guide(x);
    calc = whatIf ? `<div class="what box"><div class="top"><h3>What if I finish sooner?</h3><button data-what>Close</button></div><div class="goal"><label for="goal">Finish in</label><button data-step="-1" aria-label="Fewer hours">−</button><input id="goal" type="number" min="1" max="${remaining(x)}" value="${goal ?? remaining(x)}"><button data-step="1" aria-label="More hours"${goal === null ? ' disabled' : ''}>+</button><span>hours</span></div></div>` : '<button class="ask" data-what>What if I finish sooner?</button>';
    const strip = `${purse(x)}<div class="pace">${gauge(p, c, g)}</div>`;
    h += `${whatIf ? calc : ''}${strip}<div class="days" data-days="${i}"></div>`;
  }
  return h + rows + (whatIf ? '' : calc);
}
const ideal = (x, s) => { const i = Math.max(0, Math.min(83.999, (s - x.start) / (x.resets - x.start) * 84)), k = Math.floor(i); return x.ideal[k] + (x.ideal[k + 1] - x.ideal[k]) * (i - k); };
function hover(el, says_) {
  el.querySelector('.tip')?.remove(); const tip = document.createElement('div'); tip.className = 'tip'; tip.hidden = true; el.append(tip);
  el.onpointermove = el.onpointerdown = (e) => { const mx = e.clientX - el.getBoundingClientRect().left, s = says_(mx, e.clientY - el.getBoundingClientRect().top); tip.hidden = !s; if (!s) return; tip.textContent = s; const w = tip.offsetWidth, h = tip.offsetHeight, x = e.clientX, y = e.clientY, far = e.pointerType === 'touch' ? 28 : 14; // beside the cursor, on its other side where there is no room; above a finger
    const up = e.pointerType === 'touch' ? y - far - h >= 4 : y + far + h > innerHeight - 4;
    tip.style.left = `${Math.max(4, x + far + w > document.documentElement.clientWidth - 4 ? x - far - w : x + far)}px`; tip.style.top = `${Math.max(4, up ? y - far - h : y + far)}px`; };
  el.onpointerleave = () => { tip.hidden = true; };
}
/** The sky over the day, by the user's own clock: from which hour, its colour, two bands above the hills, the far hills, how many stars and clouds, and whether the ground is lit. */
const SKIES = [
  [0, '#1b1f4a', '#1b1f4a', '#1b1f4a', '#272c61', 1, .16, 'night'], [5, '#4a4a8c', '#7d5a9a', '#b0648f', '#5a4a86', .3, .4, 'half'], [6.5, '#a4dcf2', '#c9ecf3', '#ffe8c4', '#8ccbe0', 0, .95, 'day'], [10, '#8fd3f4', '#8fd3f4', '#8fd3f4', '#74c0e6', 0, .95, 'day'],
  [16, '#f5b469', '#f9c98a', '#fde0a8', '#e09a5c', 0, .8, 'day'], [17.75, '#6a3d7c', '#a84a72', '#c4585c', '#7c3a66', .15, .45, 'half'], [18.75, '#2a2a63', '#3a3272', '#51397c', '#35316e', .6, .25, 'half'], [20, '#1b1f4a', '#1b1f4a', '#1b1f4a', '#272c61', 1, .16, 'night']];
const GROUND = { day: { grass: '#4fae48', dirt: '#85563a', deep: '#5c3826', text: '#ffffff' }, half: { grass: '#3d8f5c', dirt: '#5f4150', deep: '#3a2636', text: '#ffffff' }, night: { grass: '#2f9070', dirt: '#40305a', deep: '#241a38', text: '#e6def2' } };
function scene(W, H) {
  const d = new Date(), h = d.getHours() + d.getMinutes() / 60, [, sky, high, near, far, many, white, light] = SKIES.findLast((k) => h >= k[0]), c = { ...GROUND[light], hud: light === 'day' ? DARK : '#ffffff' };
  const put = (a, x, y, size, more = '') => `<g transform="translate(${x} ${y}) scale(${size})"${more}>${paint(ART[a])}</g>`;
  let hills = `M0 ${H}`; for (let x = 0; x <= W; x += 8) hills += `V${Math.round((H * .62 - Math.sin(x / 47) * 16 - Math.sin(x / 19) * 6) / 4) * 4}h8`;
  const stars = Array.from({ length: Math.round(W / 16 * many) }, (_, i) => `<rect x="${(i * 97 + 31) % W}" y="${(i * 53 + 12) % Math.round(H * .55)}" width="2" height="2" fill="#fff" opacity="${i % 3 ? .45 : .9}"/>`).join('');
  const up = h >= 5.5 && h < 18.5, f = up ? (h - 5.5) / 13 : ((h + 5.5) % 24) / 11, lift = 1 - Math.sin(Math.PI * f); // the sun and the moon each cross the sky
  const orb = up ? put('sun', W * (.08 + .76 * f), 16 + lift * H * .38, 4) : put('moon', W * (.16 + .66 * f), 18 + lift * H * .26, 4);
  return { ...c, put, back: `<rect width="${W}" height="${H}" fill="${sky}"/><rect y="${Math.round(H * .34)}" width="${W}" height="${H}" fill="${high}"/><rect y="${Math.round(H * .47)}" width="${W}" height="${H}" fill="${near}"/>${stars}${orb}<path d="${hills}V${H}z" fill="${far}"/><g class="drift" opacity="${white}">${put('cloud', W * .2, 44, 4)}${put('cloud', W * .72, 66, 3)}</g>` };
}
const hud = (words, x, y, size, ink) => `<path transform="translate(${x} ${y}) scale(${size})" d="${letters(words).d}" fill="${ink}"/>`;
const figure = (p, x, y, size, asleep) => `<g transform="translate(${x - 6 * size} ${y - 12 * size})"><g class="hop"><g${asleep ? '' : ' class="bob"'}><g transform="scale(${size})${asleep ? ' translate(-1 1) rotate(-90 6 6)' : ''}">${body(p, asleep, true)}</g></g></g></g>`;
/** Nothing to run now: it sleeps beside its tent until the reset, or waits at the start of a new week. */
function camp(el, p) {
  const x = p.plan, W = el.clientWidth, H = 168, g = H - 32, c = scene(W, H), out = x.status === 'out'; if (W < 80) return;
  el.innerHTML = `<svg height="${H}" viewBox="0 0 ${W} ${H}" shape-rendering="crispEdges" role="img" aria-label="${esc(p.name)}: ${out ? 'used up' : 'a new week'}">${c.back}<rect y="${g}" width="${W}" height="32" fill="${c.dirt}"/><rect y="${g}" width="${W}" height="6" fill="${c.grass}"/>${out ? c.put('tent', W / 2 + 6, g - 40, 5) : c.put('flag', W - 50, g - 35, 5)}${figure(p, W / 2 - 40, g, 4, out)}${out ? `<g class="bob">${hud('Z', W / 2 - 12, g - 58, 3, c.hud)}${hud('Z', W / 2, g - 76, 2, c.hud)}</g>${x.resets ? hud(`BACK IN ${left(x.resets - now())}`, 14, 14, 3, c.hud) : ''}` : hud('READY', 14, 14, 3, c.hud)}</svg>`;
}
/** The week as a level. The hill is the ideal use, which reaches 100% exactly at the flag, the reset. The creature stands where it is now: over the hill is too fast, in a tunnel under it too slow. */
function pace(el, p) {
  if (!game()) { curve(el, p); return; }
  const x = p.plan; if (!x.ideal || x.status === 'out') { camp(el, p); return; }
  const W = el.clientWidth, H = 264, l = 8, r = 30, top = 76, low = 32, size = 3; if (W < 80) return;
  const X = (s) => l + (s - x.start) / (x.resets - x.start) * (W - l - r), Y = (v) => top + (1 - Math.min(v, 100) / 100) * (H - top - low), line = (a) => a.map((q, i) => `${i ? 'L' : 'M'}${X(q[0]).toFixed(1)} ${Y(q[1]).toFixed(1)}`).join(''), c = scene(W, H);
  const when = (mx) => x.start + (mx - l) / (W - l - r) * (x.resets - x.start), hill = (mx) => Math.round(Y(ideal(x, when(mx))) / 2) * 2;
  let land = `M0 ${H}`, grass = '', marks = ''; for (let i = 0; i < W; i += 4) { const y = hill(i + 2); land += `V${y}h4`; grass += `M${i} ${y}h4v${i % 12 ? 5 : 8}h-4z`; if (i % 28 === 8) marks += `M${i} ${y + 16 + i % 5 * 5}h5v3h-5z`; } land += `V${H}z`;
  let g = ''; for (const v of [50, 100]) g += `<path d="M0 ${Y(v)}H${W - r}" stroke="${c.hud}" stroke-dasharray="4 6" opacity=".45"/><text x="6" y="${Y(v) - 5}" style="fill:${c.hud}">${v}%</text>`;
  let days_ = ''; for (let i = 0; i < 7; i += W < 340 ? 2 : 1) { const d = new Date(x.start * 1e3); d.setHours(24 * (i + 1), 0, 0, 0); const s = d / 1e3; if (s < x.resets && X(s) < W - 30) days_ += `<rect x="${Math.round(X(s))}" y="${H - 20}" width="2" height="14" fill="${c.text}" opacity=".5"/><text x="${X(s) + 6}" y="${H - 9}" style="fill:${c.text}">${d.toLocaleDateString([], { weekday: 'short' })}</text>`; }
  const hx = Math.max(20, Math.min(W - 20, X(x.read))), hy = Y(x.used), gap = hill(X(x.read)) - hy, path = line([...x.line, [x.read, x.used]]); let coins = '';
  { const w = way(x).map((q) => [X(q[0]), Y(q[1])]); let skip = 30; for (let i = 1; i < w.length; i++) { const [ax, ay] = w[i - 1], [bx, by] = w[i], far = Math.hypot(bx - ax, by - ay); let k = skip; for (; k < far; k += 17) coins += c.put('coin', ax + (bx - ax) * k / far - 4, ay + (by - ay) * k / far - 12, 2); skip = k - far; } }
  const hours = within(x), gx = X(x.read + hours * 3600), gy = Y(100), words = `${sooner(x) ? `${goal}H` : 'RESET'} ${rate((100 - x.used) / hours).toUpperCase()}`, pw = letters(words).w * 3 + 12, px_ = Math.max(4, Math.min(W - pw - 4, gx - pw / 2));
  const target = !whatIf ? '' : `<g class="slide" data-x="${gx}"><path d="M${gx} ${gy}V${H - 26}" stroke="${PINK}" stroke-width="2" stroke-dasharray="4 4"/><rect x="${gx - 12}" y="${gy - 11}" width="24" height="22" fill="${DARK}"/>${c.put('star', gx - 10.5, gy - 9, 3)}</g><rect x="${px_}" y="${gy - 40}" width="${pw}" height="25" fill="${DARK}"/>${hud(words, px_ + 6, gy - 35, 3, '#ffffff')}`;
  el.innerHTML = `<svg height="${H}" viewBox="0 0 ${W} ${H}" shape-rendering="crispEdges" role="img" aria-label="${esc(p.name)}: ${pc(x.used)} used, the target for now is ${pc(ideal(x, x.read))}"><clipPath id="land"><path d="${land}"/></clipPath>${c.back}${g}<path d="${land}" fill="${c.dirt}"/><path d="${marks}" fill="${c.deep}"/><path d="${grass}" fill="${c.grass}"/><g clip-path="url(#land)"><path d="${path}" transform="translate(0 -12)" fill="none" stroke="${c.deep}" stroke-width="26" stroke-linejoin="bevel"/>${gap < -8 ? `<rect x="${hx - 26}" y="${hy - 42}" width="52" height="44" fill="${c.deep}"/>` : ''}</g>${days_}<path d="${path}" fill="none" stroke="${DARK}" stroke-width="7"/><path d="${path}" fill="none" stroke="var(--${p.tool})" stroke-width="3"/><rect x="${W - r - 1}" y="${Y(100) - 36}" width="4" height="36" fill="${DARK}"/>${c.put('flag', W - r, Y(100) - 35, 3)}${coins}${figure(p, hx, hy, size)}${target}${hud(`${left(x.resets - now())} LEFT`, 12, 12, 3, c.hud)}</svg>`;
  hover(el, (mx) => { const s = when(mx); if (s < x.start || s > x.resets) return ''; const q = x.line.filter((e) => e[0] <= s).at(-1); return `${at(s)}${s <= x.read && q ? `\nUsed ${pc(q[1])}` : ''}\nTarget ${pc(ideal(x, s))}`; });
}
/** The simple look: used so far, and the dashed line that ends at 100% exactly at the reset. */
function curve(el, p) {
  const x = p.plan, W = el.clientWidth, H = 150, l = 34, r = 6, top = 8, low = 20; if (W < 80 || !x.ideal || x.status === 'out') return;
  const X = (s) => l + (s - x.start) / (x.resets - x.start) * (W - l - r), Y = (v) => top + (1 - Math.min(v, 100) / 100) * (H - top - low), line = (a) => a.map((q, i) => `${i ? 'L' : 'M'}${X(q[0]).toFixed(1)} ${Y(q[1]).toFixed(1)}`).join('');
  let g = ''; for (const v of [0, 50, 100]) g += `<path d="M${l} ${Y(v)}H${W - r}" stroke="var(--line)"/><text x="${l - 6}" y="${Y(v) + 4}" text-anchor="end">${v}%</text>`;
  for (let i = 0; i < 7; i += W < 380 ? 2 : 1) { const d = new Date(x.start * 1e3); d.setHours(24 * (i + 1), 0, 0, 0); const s = d / 1e3; if (s < x.resets && X(s) < W - 26) g += `<text x="${X(s)}" y="${H - 4}">${d.toLocaleDateString([], { weekday: 'short' })}</text>`; }

  el.innerHTML = `<svg height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(p.name)}: ${pc(x.used)} used, the target for now is ${pc(ideal(x, x.read))}">${g}<path d="${line(x.ideal.map((v, i) => [x.start + i * 7200, v]))}" fill="none" stroke="var(--soft)" stroke-width="1.500" stroke-dasharray="6 4"/>${whatIf ? `<circle class="slide" data-x="${X(x.read + within(x) * 3600)}" cx="${X(x.read + within(x) * 3600)}" cy="${Y(100)}" r="5" fill="var(--accent)"/>` : ''}<path d="${line(way(x))}" fill="none" stroke="var(--accent)" stroke-width="2.500" stroke-dasharray="1 6" stroke-linecap="round"/>}<path d="${line([...x.line, [x.read, x.used]])}" fill="none" stroke="var(--${p.tool})" stroke-width="2" stroke-linejoin="round"/><circle cx="${X(x.read)}" cy="${Y(x.used)}" r="4.500" fill="var(--${p.tool})" stroke="var(--bg)" stroke-width="2"/></svg>`;
  hover(el, (mx) => { const s = x.start + (mx - l) / (W - l - r) * (x.resets - x.start); if (s < x.start || s > x.resets) return ''; const q = x.line.filter((e) => e[0] <= s).at(-1); return `${at(s)}${s <= x.read && q ? `\nUsed ${pc(q[1])}` : ''}\nTarget ${pc(ideal(x, s))}`; });
}
/** What to use on each day so that it is all used at the reset, or in the hours chosen in the what-if. Days gone by show what was used; null where nobody was watching. */
function daily(x) {
  const usedAt = (s) => (s <= x.start ? 0 : s >= x.read ? x.used : x.line.filter((q) => q[0] <= s).at(-1)?.[1] ?? null), out = [];
  for (let a = x.start; a < x.resets && out.length < 9;) { const d = new Date(a * 1e3); d.setHours(24, 0, 0, 0); const b = Math.min(d / 1e3, x.resets); out.push({ a, b, when: b <= x.read ? -1 : a <= x.read ? 0 : 1 }); a = b; }
  const left = 100 - x.used, today = out.find((d) => !d.when), end = x.read + within(x) * 3600, fast = sooner(x);
  const share = (d) => (fast ? Math.max(0, Math.min(d.b, end) - Math.max(d.a, x.read)) : d.when > 0 ? ideal(x, d.b) - ideal(x, d.a) : 0), sum = out.reduce((n_, d) => n_ + (d.when < 0 ? 0 : share(d)), 0) || 1, rest = fast ? left : Math.max(0, left - Math.max(0, x.today.budget - x.today.used));
  for (const d of out) {
    const from = d === today ? Math.max(d.a, x.today.since || 0) : d.a; d.first = fast ? null : ideal(x, d.b) - ideal(x, from);
    if (d.when < 0) { const from = usedAt(d.a), to = usedAt(d.b); d.used = from === null || to === null ? null : Math.max(0, to - from); d.target = ideal(x, d.b) - ideal(x, d.a); } else if (d === today) { d.used = x.today.used; d.target = fast ? d.used + rest * share(d) / sum : x.today.budget; } else { d.used = 0; d.target = rest * share(d) / sum; }
  }
  return out;
}
/** The way to the goal: from here through what each day is to use, to 100%. */
function way(x) {
  const end = x.read + within(x) * 3600, out = [[x.read, x.used]]; let sum = x.used;
  for (const d of daily(x)) if (d.when >= 0 && d.a < end) out.push([Math.min(d.b, end), sum = Math.min(100, sum + Math.max(0, d.target - d.used))]);
  return out;
}
const short = (v) => (v >= 1e7 ? `${Math.round(v / 1e6)}M` : num(v));
/** New tokens of an account on a day, of all devices it is on. */
const tokensOn = (p, day_) => { const d = new Date((day_.a + day_.b) / 2 * 1e3), k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; return Object.entries(data).flatMap(([d, s]) => s.daily.filter((e) => e[0] === k && e[1] === p.tool && (p.account && e[4] ? e[4] === p.account : p.on.includes(d)))).reduce((n_, e) => n_ + e[2], 0); };
/** The days before the first reading: what was used by then, split by the tokens of each day. So about, not measured. Antigravity's tokens don't say which of its limits they count in. */
function history(p, ds) {
  const x = p.plan, first = x.line[0] || [x.read, x.used]; if (!['claude', 'codex'].includes(p.tool) || first[0] <= x.start + 1800) return ds;
  const tokens = (d) => { if (d.a >= first[0]) return 0; const all_ = tokensOn(p, d); return all_ * (d.a === x.start ? (d.b - d.a) / DAY : 1) * (first[0] < d.b ? (first[0] - d.a) / Math.max(1, Math.min(d.b, x.read) - d.a) : 1); };
  const w = ds.map(tokens), sum = w.reduce((a, b) => a + b, 0); if (!sum) return ds;
  return ds.map((d, i) => { const about = first[1] * w[i] / sum; return !d.when ? { ...d, before: about } : d.when < 0 && d.used === null ? { ...d, about: true, used: about + (first[0] < d.b ? Math.max(0, (x.line.filter((q) => q[0] <= d.b).at(-1)?.[1] ?? first[1]) - first[1]) : 0) } : d; });
}
/** A column for each day. In the game a cookie is 1% of the week: bright ones are to eat today, pale ones are for later, an empty place was eaten, a red one was too much. The bars of the simple look are like a battery: colour is what is left, at the bottom, and grey was used. */
function week(el, p) {
  const x = p.plan, W = el.clientWidth, counted = !p.id.includes(':'), extra = counted ? 17 : 0, H = (game() ? 214 : 196) + extra, low = 24 + extra, top = game() ? 62 : 30; if (W < 80) return;
  const ds = history(p, daily(x)), slot = W / ds.length, most = Math.max(4, ...ds.map((d) => (d.before || 0) + Math.max(d.used || 0, d.when < 0 ? 0 : d.target))), unit = Math.min(12, (H - low - top) / most), base = H - low, tint = `var(--${p.tool})`; const spots = []; let g = '', cs = 16, cols = 1;
  for (; cs > 5; cs--) { cols = Math.max(1, Math.min(4, Math.floor((slot - 6) / cs))); if (Math.ceil((most + 1) / cols) * cs <= H - low - top) break; }
  ds.forEach((d, i) => {
    const mid = slot * (i + .5), used = d.used || 0, now_ = !d.when, tall = Math.max(used, d.when < 0 ? 0 : d.target), y = base - tall * unit, todo = d.target - used, name = new Date((d.a + d.b) / 2 * 1e3).toLocaleDateString([], { weekday: 'short' });
    if (now_) g += `<rect x="${slot * i + 1}" y="0" width="${slot - 2}" height="${H}" fill="var(--raise)" rx="14"/>`;
    if (game()) {
      const eaten = Math.round((d.before || 0) + Math.min(used, d.when < 0 ? used : d.target)), over = now_ ? Math.round(Math.max(0, used - d.target)) : 0, more = d.when < 0 ? 0 : Math.round(Math.max(0, todo)), n_ = eaten + over + more, x0 = mid - cols * cs / 2, y = base - Math.ceil(n_ / cols) * cs;
      const carried = d.first === null ? 0 : Math.min(more, Math.max(0, Math.round(d.target - d.first))), kinds = [['eaten', eaten], ['over', over], ['cookie', more - carried], ['carried', carried]].flatMap(([k, c]) => Array(c).fill(k)); spots.push({ x0, kinds });
      for (let k = 0; k < n_; k++) { const kind = kinds[k]; g += `<use href="#${kind}" x="${x0 + k % cols * cs + 1}" y="${base - (Math.floor(k / cols) + 1) * cs + 1}" width="${cs - 2}" height="${cs - 2}"${kind === 'cookie' || kind === 'carried' ? now_ ? ' class="eat"' : ' opacity=".45"' : ''}/>`; }
      const size = slot >= 56 && now_ ? 3 : 2, words = d.when < 0 ? (d.used === null ? '?' : `${d.about ? '~' : ''}${Math.round(used)}%`) : now_ ? (todo >= .5 ? `+${Math.round(todo)}%` : '') : d.target >= .5 ? `${Math.round(d.target)}%` : '', tw = letters(words).w * size, up = now_ ? y - 32 : y;
      if (now_) g += `<g transform="translate(${mid - 12} ${y - 26})"><g class="hop"><g class="bob"><g transform="scale(2)">${body(p)}</g></g></g></g>${todo < .5 ? `<g transform="translate(${mid - 10.5} ${y - 50}) scale(3)">${paint(ART.star)}</g>` : ''}`;
      if (words) g += hud(words, mid - tw / 2, up - 5 * size - 5, size, now_ ? 'var(--text)' : 'var(--soft)');
    } else {
      const w = Math.min(26, slot * .5), r = Math.min(6, tall * unit / 2), x0 = mid - w / 2, id = `day${i}`, words = d.when < 0 ? (d.used === null ? '?' : `${d.about ? '~' : ''}${pc(used)}`) : now_ ? (todo >= .5 ? `+${pc(todo)}` : '✓') : d.target >= .5 ? pc(d.target) : '';
      g += `<clipPath id="${id}"><rect x="${x0}" y="${y}" width="${w}" height="${tall * unit}" rx="${r}"/></clipPath><g clip-path="url(#${id})"><rect x="${x0}" y="${base - (tall - used) * unit}" width="${w}" height="${(tall - used) * unit}" fill="${tint}"${now_ ? '' : ' opacity=".45"'}/><rect x="${x0}" y="${y}" width="${w}" height="${used * unit}" fill="var(--soft)" opacity=".4"/>${now_ && used > d.target ? `<rect x="${x0}" y="${y}" width="${w}" height="${(used - d.target) * unit}" fill="var(--crit)"/>` : ''}</g><text x="${mid}" y="${y - 8}" text-anchor="middle" style="${now_ ? 'fill:var(--text);font-size:15px;font-weight:650' : 'font-size:12px'}">${words}</text>`;
    }
    g += `<text x="${mid}" y="${H - 8 - extra}" text-anchor="middle" style="font-size:12px${now_ ? ';fill:var(--text);font-weight:700' : ''}">${name}</text>`;
    const spent = counted && d.when <= 0 ? tokensOn(p, d) : 0; if (spent) g += `<text x="${mid}" y="${H - 8}" text-anchor="middle"${now_ ? ' style="fill:var(--text)"' : ''}>${short(spent)}</text>`;
  });
  el.innerHTML = `<svg height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Use each day: ${ds.filter((d) => d.when >= 0).map((d) => `${new Date((d.a + d.b) / 2 * 1e3).toLocaleDateString([], { weekday: 'long' })} ${pc(d.target)}`).join(', ')}">${g}</svg>`;
  hover(el, (mx, my) => {
    const i = Math.floor(mx / slot), d = ds[i]; if (!d) return ''; const name = new Date((d.a + d.b) / 2 * 1e3).toLocaleDateString([], { weekday: 'long' }), of = spots[i], over = Math.round(d.when ? 0 : Math.max(0, d.used - d.target));
    if (of) { // on a cookie: what it is
      const col = Math.floor((mx - of.x0) / cs), kind = col >= 0 && col < cols && my <= base ? of.kinds[Math.floor((base - my) / cs) * cols + col] : null, many = kind && of.kinds.filter((k) => k === kind).length;
      if (kind) return { eaten: `Eaten\n${d.about ? 'about ' : ''}${many}% on ${name}`, over: `Over-eaten\n${many}% borrowed from the coming days`, carried: `Carried over\n${many}% left from days that ate less`, cookie: d.when ? `Saved for ${name}\n${many}%` : `To eat today\n${many}%` }[kind];
    }
    return `${name}${counted && d.when <= 0 ? `\n${num(tokensOn(p, d))} new tokens` : ''}${d.when <= 0 ? `\n${d.about ? 'About ' : 'Used '}${d.used === null ? 'unknown' : pc(d.used)}${d.about ? ', by your tokens' : ''}${d.before >= .5 ? `\nBefore the first reading about ${pc(d.before)}` : ''}` : ''}\nTarget ${pc(d.target)}${over ? `\nOver-eaten ${over}%, borrowed from the coming days` : ''}`;
  });
}
const chosen = () => Object.entries(data).filter(([d]) => !where || d === where).map(([, s]) => s), val = (d) => (kind === 'new' ? d[2] : d[2] + d[3]);
function chart(el) {
  const W = el.clientWidth, H = 190, l = 44, r = 2, top = 10, low = 22, by = new Map(); if (W < 80) return;
  for (let i = days - 1; i >= 0; i--) { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - i); by.set(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, { d, v: {} }); }
  for (const s of chosen()) for (const d of s.daily) { const x = by.get(d[0]); if (x) x.v[d[1]] = (x.v[d[1]] || 0) + val(d); }
  const bars = [...by.values()], ids = Object.keys(TOOLS), most = Math.max(1, ...bars.map((x) => Object.values(x.v).reduce((a, b) => a + b, 0))), e = 10 ** Math.floor(Math.log10(most / 4)), unit = [1, 2, 2.5, 5, 10].map((m) => m * e).find((u) => u * 4 >= most), max = Math.ceil(most / unit) * unit;
  const Y = (v) => top + (1 - v / max) * (H - top - low), slot = (W - l - r) / bars.length, bw = Math.max(1.5, Math.min(24, slot * .7)), every = Math.ceil(54 / slot); let g = '';
  for (let v = 0; v <= max * 1.001; v += unit) g += `<path d="M${l} ${Y(v)}H${W - r}" stroke="var(--line)"/><text x="${l - 6}" y="${Y(v) + 4}" text-anchor="end">${axis(v)}</text>`;
  bars.forEach((x, i) => {
    const x0 = l + slot * i + (slot - bw) / 2, on = ids.filter((k) => x.v[k]); let sum = 0;
    on.forEach((k, j) => { const a = Y(sum), z = Y(sum += x.v[k]), last = j === on.length - 1, h = Math.max(.5, a - z - (last ? 0 : 2)), R = last ? Math.min(4, h, bw / 2) : 0; g += `<path fill="var(--${k})" d="M${x0} ${a}v${-h + R}q0 ${-R} ${R} ${-R}h${bw - 2 * R}q${R} 0 ${R} ${R}v${h - R}z"/>`; });
    if (i % every === 0 && l + slot * i + 44 < W) g += `<text x="${x0}" y="${H - 4}">${x.d.toLocaleDateString([], { day: 'numeric', month: 'short' })}</text>`;
  });
  el.innerHTML = `<svg height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Tokens per day. The table below has the totals">${g}</svg>`;
  hover(el, (mx) => { const x = bars[Math.floor((mx - l) / slot)]; if (!x) return ''; const on = ids.filter((k) => x.v[k]); return x.d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) + (on.length ? on.map((k) => `\n${TOOLS[k]} ${num(x.v[k])}`).join('') : '\nNothing used'); });
  const total = bars.reduce((a, x) => a + Object.values(x.v).reduce((c, v) => c + v, 0), 0); box.querySelector('.total').innerHTML = `${pixels(num(total), 6)}<small>${kind === 'new' ? 'new tokens used' : 'tokens used, with cache reads'}, ${days} days</small>`;
  box.querySelector('.legend').innerHTML = ids.map((k) => `<span>${game() ? sprite({ tool: k, id: k }, 1.5) : logo(k, 14)}${TOOLS[k]}<b>${num(bars.reduce((a, x) => a + (x.v[k] || 0), 0))}</b></span>`).join('');
}
function table() {
  const by = new Map(); for (const s of chosen()) for (const m of s.models[days] || []) { const k = m[0] + m[1], o = by.get(k); if (o) for (let i = 2; i < 6; i++) o[i] += m[i]; else by.set(k, [...m]); }
  const rows = [...by.values()].sort((a, b) => b[2] - a[2]);
  return `<div class="wide"><table><thead><tr><th>Model</th><th>New</th><th>Output</th><th>From cache</th><th>Requests</th></tr></thead><tbody>${(all ? rows : rows.slice(0, 6)).map((m, i) => `<tr><td><div class="name">${pixels(String(i + 1), 3, i ? 'var(--soft)' : 'var(--text)')}<span>${esc(m[1])}<br><small>${TOOLS[m[0]]}</small></span></div></td><td>${num(m[2])}</td><td>${num(m[3])}</td><td>${num(m[4])}</td><td>${m[5].toLocaleString()}</td></tr>`).join('')}</tbody></table></div>${rows.length > 6 ? `<div class="pick"><button data-all>${all ? 'Show fewer' : `Show all ${rows.length} models`}</button></div>` : ''}`;
}
function devices() {
  const l = seen.filter((x) => x.ticked || data[x.id]).map((x) => {
    const d = x.id, s = data[d], busy = starting.has(d) || (x.ticked && !s && !failed[d]);
    return `<div class="dev"><span>${esc(x.name)}<small>${busy ? 'Reading… the first time can take a minute' : !x.ticked ? `Not read any more. Last read ${at(s.now)}` : s ? `${s.tools.map((k) => TOOLS[k]).join(', ') || 'No agents it can read'} · ${at(s.now)}` : 'Not read yet'}</small></span></div>${x.ticked && failed[d] ? `<p class="bad">${esc(failed[d])}</p>` : ''}${x.ticked && s ? s.errors.map(([k, v]) => `<p class="bad">Couldn’t read ${esc(k)}: ${esc(v)}</p>`).join('') : ''}`;
  }).join('');
  return `${l}<p class="soft" style="margin-top:12px">${reads().length ? 'Read every 5 minutes, also while Paddock is closed. ' : ''}Choose the devices in Paddock: Settings, General, Plugins, then Devices at Ration.</p>`;
}
const pick = (key, items, on) => `<div class="pick">${items.map(([v, name]) => `<button data-${key}="${esc(v)}" aria-pressed="${String(v) === String(on)}">${esc(name)}</button>`).join('')}</div>`;
/** Two ways to look at the same numbers. */
const LOOKS = { game: 'Game', simple: 'Simple' };
const top_ = () => `<div class="head"><button class="gear" data-settings aria-label="Style" title="Style" aria-haspopup="menu" aria-expanded="${settings}"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M1 4h8M13 4h2M1 12h2M7 12h8M9 2h4v4H9zM3 10h4v4H3z" fill="none" stroke="currentColor" stroke-width="1.700"/></svg></button>${settings ? `<div class="menu" role="menu" aria-label="Style">${Object.entries(LOOKS).map(([k, name]) => `<button role="menuitemradio" data-look="${k}" aria-checked="${k === look_}"><span>${name}</span>${k === look_ ? '<svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 7.500 5.500 11 12 3.500" fill="none" stroke="var(--accent)" stroke-width="2"/></svg>' : ''}</button>`).join('')}</div>` : ''}</div>`;
let active = null, shown = [], picked = '';
paddock.status({ id: 'open', text: 'Ration', title: 'What is left of your AI limits', run: () => paddock.panel.open('Ration') });
function draw() {
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(), m = /^#(..)(..)(..)/.exec(bg); document.documentElement.classList.toggle('light', !!m && parseInt(m[1], 16) * .3 + parseInt(m[2], 16) * .59 + parseInt(m[3], 16) * .11 > 128);
  shown = pools(); const ids = Object.keys(data); let lead = '';
  if (!shown.length) lead = `<div class="lead box">${hero({ tool: 'codex', id: '' }, 4)}<div><h2>${ids.length ? 'No limits found on these devices' : 'Read what your agents have used'}</h2>${ids.length ? '' : `<p>${reads().length ? 'Ration is reading your agents. The first time can take a minute.' : 'Tick the devices whose agents it may read.'}</p>`}</div></div>`;
  const on = shown.find((p) => key(p) === picked) || shown[0] || null, held = document.activeElement?.closest?.('button'), focus = held && JSON.stringify(held.dataset);
  active = on; const y = scrollY, dev = `<section><div class="top"><h3>Devices</h3>${reads().length ? `<button data-again${starting.size ? ' disabled' : ''}>Read now</button>` : ''}</div>${devices()}${note ? `<p class="bad">${esc(note)}</p>` : ''}</section>`;
  document.documentElement.classList.toggle('simple', !game()); box.innerHTML = `${game() ? symbols() : ''}${shown.length ? '' : top_()}${lead}${ids.length ? '' : dev}${shown.length ? team(shown, on) + card(on, shown.indexOf(on)) : ''}${ids.length ? `<section><div class="top"><h3>${game() ? 'High scores' : 'Tokens'}</h3></div>${pick('days', [[7, '7 days'], [30, '30 days'], [90, '90 days']], days)}${pick('kind', [['new', 'New'], ['all', 'With cache reads']], kind)}${ids.length > 1 ? pick('where', [['', 'All devices'], ...ids.map((d) => [d, nameOf(d) || d])], where) : ''}<div class="total"></div><div class="legend"></div><div class="plot" id="chart"></div>${table()}</section>${dev}` : ''}`;
  plots(); scrollTo(0, y); if (focus) [...box.querySelectorAll('button')].find((b) => JSON.stringify(b.dataset) === focus)?.focus({ preventScroll: true });
}
function plots() { for (const el of box.querySelectorAll('[data-i]')) pace(el, shown[el.dataset.i]); for (const el of box.querySelectorAll('.days')) week(el, shown[el.dataset.days]); const c = box.querySelector('#chart'); if (c) chart(c);
  const j = box.querySelector('.jar'); if (j && active) hover(j, (mx, my) => { const w = j.clientWidth / 25, i = Math.floor(my / w) * 25 + Math.floor(mx / w), k = cookies(active.plan), used = 100 - k.left; return i < 0 || i > 99 ? '' : i < used ? `Eaten\n${used}% this week` : i < used + k.eat ? `To eat today\n${k.eat}%` : `Saved for later\n${k.keep}%`; });
}
/** For fun: the cookie jumps to the creature, which jumps too, and is back a moment later. Only real use takes one away. */
function munch(c) {
  const h = box.querySelector('.days .hop'); if (!h || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  h.animate([{ translate: '0 0' }, { translate: '0 -8px' }, { translate: '0 0' }], { duration: 180, iterations: 3 }); if (!c) return;
  const a = c.getBoundingClientRect(), b = h.getBoundingClientRect(), to = `${b.x + b.width / 2 - a.x - a.width / 2}px ${b.y + b.height / 2 - a.y - a.height / 2}px`;
  c.animate([{ translate: '0 0' }, { translate: to, offset: .3 }, { translate: to, offset: .8 }, { translate: '0 0' }], { duration: 900, easing: 'steps(6)' });
}
const hop = () => { if (!matchMedia('(prefers-reduced-motion: reduce)').matches) box.querySelector('.hop')?.animate([{ translate: '0 0' }, { translate: '0 -26px', easing: 'ease-in' }, { translate: '0 0' }], { duration: 420, easing: 'ease-out' }); };
/** After a change of the hours everything that depends on them glides from where it was. */
const places = () => ({ star: +box.querySelector('.slide')?.dataset.x, run: +box.querySelector('.run')?.dataset.part });
function glide(was) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return; const is = places(), how = { duration: 350, easing: 'steps(9)' };
  if (was.star !== is.star) box.querySelector('.slide')?.animate([{ translate: `${was.star - is.star}px 0` }, { translate: '0 0' }], how);
  const r = box.querySelector('.run'); if (r && was.run !== is.run) r.animate([{ translate: `${(was.run - is.run) / 100 * (r.parentNode.clientWidth - 24)}px 0` }, { translate: '0 0' }], how);
}
const aim = (v) => { const was = places(); const most = remaining(active.plan); v = Math.max(1, Math.round(v) || most); goal = v >= most ? null : v; draw(); glide(was); };
box.onclick = (e) => {
  if (e.target.closest('.level')) { hop(); return; }
  if (e.target.closest('.days')) { munch(e.target.closest('.eat')); return; }
  const b = e.target.closest('button'); if (!b) return; const s = b.dataset;
  if (s.hero !== undefined) { if (s.hero !== picked) goal = null; picked = s.hero; draw(); hop(); return; }

  if (s.settings !== undefined) { settings = !settings; draw(); return; }
  if (s.look) { look_ = s.look; settings = false; paddock.store.set('look', look_); draw(); box.querySelector('.gear').focus({ preventScroll: true }); return; }
  if (s.what !== undefined) { whatIf = !whatIf; goal = null; draw(); return; }
  if (s.step) { const v = goal ?? remaining(active.plan), up = +s.step > 0, by = v > 48 || (up && v === 48) ? 24 : v > 12 || (up && v === 12) ? 6 : 1; aim(up ? (Math.floor(v / by) + 1) * by : (Math.ceil(v / by) - 1) * by); return; }
  if (s.again !== undefined) { again(); return; }
  if (s.days) days = +s.days; else if (s.kind) kind = s.kind; else if (s.where !== undefined) where = s.where; else if (s.all !== undefined) all = !all; draw();
};
const shut = () => { settings = false; box.querySelector('.menu')?.remove(); box.querySelector('.gear')?.setAttribute('aria-expanded', 'false'); };
document.addEventListener('click', (e) => { if (settings && !e.target.closest('.head')) shut(); }, true);
document.addEventListener('keydown', (e) => {
  if (!settings) return; if (e.key === 'Escape') { shut(); box.querySelector('.gear')?.focus(); }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const l = [...box.querySelectorAll('.menu button')], i = l.indexOf(document.activeElement); l.at(e.key === 'ArrowDown' ? (i + 1) % l.length : Math.max(i, 0) - 1).focus(); }
});
box.addEventListener('change', (e) => { if (e.target.id !== 'goal') return; aim(+e.target.value); });
box.addEventListener('keydown', (e) => { // left and right go through the team
  const go = { ArrowLeft: -1, ArrowRight: 1 }[e.key], b = go && e.target.closest('[data-hero]'); if (!b) return; e.preventDefault();
  const all_ = [...b.parentNode.children], to = all_[(all_.indexOf(b) + go + all_.length) % all_.length]; to.focus(); to.click(); });
// Drawing everything is heavy: not while the panel is closed, and once when its edge comes to rest, not for every step of the drag
let wide = 0, late = false, rest = 0;
/** Paddock closes a plugin's panel when its page loads again. Whether it was left open is kept for each kind of screen, so that a phone doesn't open what was left open on a computer. */
const HERE = `open:${matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse'} ${[screen.width, screen.height].sort((a, b) => a - b).join('x')}`; let kept = null;
const keep = (v) => { if (v !== kept) { kept = v; paddock.store.set(HERE, v).catch(() => {}); } };
paddock.on('panelclose', () => keep(0));
const fresh = () => { if (document.activeElement?.id === 'goal') return; if (box.clientWidth) draw(); else late = true; };
new ResizeObserver(() => {
  const w = box.clientWidth, opened = !wide; if (w === wide) return; wide = w; clearTimeout(rest); if (!w) return; if (opened) keep(1);
  const go = () => { if (late) { late = false; draw(); } else plots(); }; rest = setTimeout(go, opened ? 0 : 120); // not in here: drawing changes the size again, and the browser reports that as an error
}).observe(box);
paddock.command({ id: 'open', title: 'Ration: AI limits', hint: 'What is left, and how fast it goes', run: () => paddock.panel.open('Ration') });
(async () => {
  for (const [d, r] of Object.entries((await paddock.store.get('readers')) || {})) names[d] = t(r?.name); // from before version 2: devices whose days are kept
  if ((await paddock.store.get('look')) === 'simple') look_ = 'simple';
  if ((await paddock.store.get(HERE)) === 1 && !box.clientWidth) paddock.panel.open('Ration').catch(() => {});
  for (const k of await paddock.store.keys()) if (k.startsWith('data:')) { const s = await paddock.store.get(k); if (s) data[k.slice(5)] = s; }
  paddock.on('ran', async (r) => { await take(r); fresh(); });
  const turn = async () => { try { await look(); } catch (e) { note = e.message; } if (!starting.size) fresh(); setTimeout(turn, 60000); }; fresh(); turn();
})();
