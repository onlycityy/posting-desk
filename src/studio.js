// The creator side of the app: ideas, daily plan, hook bank, brand deals, income and the posting streak.
// Dates here are plain local days (YYYY-MM-DD) sent by the browser, so they never shift with the time zone.
const express = require('express');
const { db, now, id, setting } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS brands (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ideas (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, brand_id TEXT REFERENCES brands(id) ON DELETE SET NULL,
  theme TEXT, format TEXT, stage TEXT NOT NULL DEFAULT 'idea', hook TEXT, notes TEXT,
  plan_date TEXT,                    -- the day she means to post it
  cover_id TEXT REFERENCES media(id) ON DELETE SET NULL,
  post_id TEXT REFERENCES posts(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, day TEXT NOT NULL, time TEXT, done_day TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS hooks (
  id TEXT PRIMARY KEY, text TEXT NOT NULL, kind TEXT, source TEXT, notes TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS deals (
  id TEXT PRIMARY KEY, company TEXT NOT NULL, brand_id TEXT REFERENCES brands(id) ON DELETE SET NULL,
  deliverables TEXT, amount_cents INTEGER NOT NULL DEFAULT 0, stage TEXT NOT NULL DEFAULT 'talking',
  due_day TEXT, paid_day TEXT, contact TEXT, notes TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS income (
  id TEXT PRIMARY KEY, day TEXT NOT NULL, source TEXT NOT NULL, label TEXT, amount_cents INTEGER NOT NULL,
  brand_id TEXT REFERENCES brands(id) ON DELETE SET NULL,
  deal_id TEXT UNIQUE REFERENCES deals(id) ON DELETE CASCADE, -- set when a paid brand deal created this row
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS checkins (day TEXT PRIMARY KEY, created_at TEXT NOT NULL);
`);

const THEMES = ['Mindset shifts', 'Self-love', 'Self-discovery', 'Creativity', 'Prioritizing yourself'];
const FORMATS = ['Reel', 'Long video', 'Carousel', 'Story', 'Podcast'];
const STAGES = ['idea', 'scripted', 'filmed', 'edited', 'posted'];
const HOOK_KINDS = ['Confession', 'Challenge', 'Story', 'Lesson', 'Question', 'Opinion'];
const DEAL_STAGES = ['talking', 'agreed', 'delivered', 'paid'];
const SOURCES = ['Brand deals', 'Affiliate', 'YouTube', 'Digital products', 'Merch', 'Services', 'Other'];

const STARTER_HOOKS = [
  ['I gave myself 90 days to [change]. Day [number] is where it got honest.', 'Story'],
  ['The habit I stopped defending this year: [habit].', 'Confession'],
  ['Name one thing you did today that was only for you.', 'Question'],
  ['Before you plan [month], delete this from your list: [thing].', 'Challenge'],
  ['I was [number] before anyone told me [truth], so I am telling you now.', 'Lesson'],
  ['You are allowed to outgrow [thing] while everyone still claps for it.', 'Opinion'],
];

// One-time starting data. The flag stops deleted rows from coming back on restart.
if (!setting('studio_seeded')) {
  const t = now();
  [['OnlyCityy', '#c2470f'], ['KARAT', '#1f5f8b'], ['Carrot Brands', '#8a6d00'], ["Soccer's Bright", '#2f7a4d']]
    .forEach(([name, color], i) => db.prepare('INSERT INTO brands (id, name, color, sort, created_at) VALUES (?, ?, ?, ?, ?)').run(id(), name, color, i, t));
  for (const [text, kind] of STARTER_HOOKS) {
    db.prepare("INSERT INTO hooks (id, text, kind, source, created_at, updated_at) VALUES (?, ?, ?, 'Starter', ?, ?)").run(id(), text, kind, t, t);
  }
  setting('studio_seeded', '1');
}

const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
const validDay = (v) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};

// Field checks. Each returns the value to store or throws a message she can act on.
const text = (max, label) => ({ label, clean: (v) => {
  const s = String(v ?? '').trim();
  if (s.length > max) throw bad(`${label} is over ${max} characters.`);
  return s || null;
} });
const oneOf = (list, label) => ({ label, clean: (v) => {
  if (v === null || v === undefined || v === '') return null;
  if (!list.includes(v)) throw bad(`Pick a ${label.toLowerCase()} from the list.`);
  return v;
} });
const day = (label) => ({ label, clean: (v) => {
  if (!v) return null;
  if (!validDay(String(v))) throw bad(`${label} is not a valid date.`);
  return v;
} });
const ref = (table, label) => ({ label, clean: (v) => {
  if (!v) return null;
  if (!db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(String(v))) throw bad(`That ${label.toLowerCase()} no longer exists.`);
  return v;
} });
const cents = { label: 'Amount', clean: (v) => {
  if (!Number.isSafeInteger(v) || v < 0 || v > 1e11) throw bad('Enter an amount of zero or more.');
  return v;
} };
const time = { label: 'Time', clean: (v) => {
  if (!v) return null;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw bad('That time is not valid.');
  return v;
} };
const color = { label: 'Color', clean: (v) => {
  if (!/^#[0-9a-f]{6}$/i.test(String(v))) throw bad('Pick a color.');
  return v;
} };
const image = { label: 'Cover', clean: (v) => {
  if (!v) return null;
  if (!db.prepare("SELECT 1 FROM media WHERE id = ? AND mime LIKE 'image/%' AND deleted_at IS NULL").get(String(v))) throw bad('That cover is missing. Add it again.');
  return v;
} };

// Tables the browser can read and write. Column names only ever come from here.
const TABLES = {
  brands: { required: ['name', 'color'], order: 'sort, created_at', fields: { name: text(60, 'Name'), color } },
  ideas: { required: ['title', 'stage'], order: 'COALESCE(plan_date, \'9999\'), created_at DESC', fields: {
    title: text(200, 'Title'), brand_id: ref('brands', 'Brand'), theme: oneOf(THEMES, 'Theme'), format: oneOf(FORMATS, 'Format'),
    stage: oneOf(STAGES, 'Stage'), hook: text(500, 'Hook'), notes: text(20000, 'Script and notes'), plan_date: day('Post date'), cover_id: image, post_id: ref('posts', 'Post'),
  } },
  tasks: { required: ['title', 'day'], order: "day, COALESCE(time, '99'), created_at", fields: { title: text(300, 'Task'), day: day('Day'), time, done_day: day('Done day') } },
  hooks: { required: ['text'], order: 'created_at DESC', fields: { text: text(500, 'Hook'), kind: oneOf(HOOK_KINDS, 'Type'), source: text(500, 'Source'), notes: text(2000, 'Notes') } },
  deals: { required: ['company', 'stage', 'amount_cents'], order: "COALESCE(due_day, '9999'), created_at DESC", fields: {
    company: text(120, 'Brand'), brand_id: ref('brands', 'Brand'), deliverables: text(2000, 'Deliverables'), amount_cents: cents,
    stage: oneOf(DEAL_STAGES, 'Stage'), due_day: day('Due date'), paid_day: day('Paid date'), contact: text(300, 'Contact'), notes: text(5000, 'Notes'),
  } },
  income: { required: ['day', 'source', 'amount_cents'], order: 'day DESC, created_at DESC', fields: {
    day: day('Date'), source: oneOf(SOURCES, 'Source'), label: text(200, 'Description'), amount_cents: cents, brand_id: ref('brands', 'Brand'),
  } },
};
const rowsOf = (name) => db.prepare(`SELECT * FROM ${name} ORDER BY ${TABLES[name].order}`).all();
const rowOf = (name, rowId) => db.prepare(`SELECT * FROM ${name} WHERE id = ?`).get(rowId);

function clean(name, body, existing) {
  const { fields, required } = TABLES[name];
  const out = {};
  for (const [k, f] of Object.entries(fields)) if (body && k in body) out[k] = f.clean(body[k]);
  for (const k of required) {
    const v = k in out ? out[k] : existing?.[k];
    if (v === null || v === undefined) throw bad(`${fields[k].label} is required.`);
  }
  if (name === 'deals' && (out.stage ?? existing?.stage) === 'paid' && !(('paid_day' in out ? out.paid_day : existing?.paid_day))) {
    throw bad('Add the date you were paid.');
  }
  return out;
}

// A paid deal shows up once in income, and leaves again if the deal is moved back.
function syncDealIncome(deal) {
  if (deal.stage !== 'paid' || !deal.amount_cents) {
    db.prepare('DELETE FROM income WHERE deal_id = ?').run(deal.id);
    return;
  }
  db.prepare(`INSERT INTO income (id, day, source, label, amount_cents, brand_id, deal_id, created_at, updated_at)
    VALUES (?, ?, 'Brand deals', ?, ?, ?, ?, ?, ?)
    ON CONFLICT (deal_id) DO UPDATE SET day = excluded.day, label = excluded.label, amount_cents = excluded.amount_cents, brand_id = excluded.brand_id, updated_at = excluded.updated_at`)
    .run(id(), deal.paid_day, deal.company, deal.amount_cents, deal.brand_id, deal.id, now(), now());
}
function tx(fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

const PROFILE = { app_name: 'Content HQ', owner_name: 'Cindy', currency: 'USD' };
const profile = () => Object.fromEntries(Object.entries(PROFILE).map(([k, d]) => [k, setting(`profile_${k}`) ?? d]));
const writeSetting = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').run(k, v);

const router = express.Router();
const wrap = (fn) => (req, res) => {
  try { fn(req, res); } catch (e) {
    if (!e.status) console.error('[studio]', e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Something went wrong saving that.' });
  }
};
const snapshot = () => ({
  profile: profile(),
  lists: { themes: THEMES, formats: FORMATS, stages: STAGES, hookKinds: HOOK_KINDS, dealStages: DEAL_STAGES, sources: SOURCES },
  ...Object.fromEntries(Object.keys(TABLES).map((t) => [t, rowsOf(t)])),
  checkins: db.prepare('SELECT day FROM checkins ORDER BY day').all().map((r) => r.day),
});

router.get('/', wrap((req, res) => {
  // An idea is finished once its video has gone out everywhere.
  db.prepare("UPDATE ideas SET stage = 'posted', updated_at = ? WHERE stage != 'posted' AND post_id IN (SELECT id FROM posts WHERE status = 'done')").run(now());
  res.json({
    ...snapshot(),
    published: db.prepare('SELECT published_at FROM targets WHERE published_at IS NOT NULL').all().map((r) => r.published_at),
  });
}));
router.get('/export', wrap((req, res) => {
  res.setHeader('Content-Disposition', `attachment; filename="content-hq-${now().slice(0, 10)}.json"`);
  res.json({ exported_at: now(), ...snapshot() });
}));
router.put('/profile', wrap((req, res) => {
  const next = {};
  for (const [k, label, max] of [['app_name', 'App name', 40], ['owner_name', 'Your name', 40]]) {
    if (!(k in (req.body || {}))) continue;
    next[k] = text(max, label).clean(req.body[k]);
    if (!next[k]) throw bad(`${label} is required.`);
  }
  if ('currency' in (req.body || {})) {
    if (!['USD', 'EUR', 'GBP', 'CAD', 'NGN'].includes(req.body.currency)) throw bad('Pick a currency from the list.');
    next.currency = req.body.currency;
  }
  for (const [k, v] of Object.entries(next)) writeSetting(`profile_${k}`, v);
  res.json(profile());
}));
router.put('/checkins/:day', wrap((req, res) => {
  if (!validDay(req.params.day)) throw bad('That day is not valid.');
  db.prepare('INSERT OR IGNORE INTO checkins (day, created_at) VALUES (?, ?)').run(req.params.day, now());
  res.json({ ok: true });
}));
router.delete('/checkins/:day', wrap((req, res) => {
  db.prepare('DELETE FROM checkins WHERE day = ?').run(req.params.day);
  res.json({ ok: true });
}));
// Swap the post dates of two planned ideas (dragging in the grid preview).
router.post('/ideas/swap', wrap((req, res) => {
  const a = rowOf('ideas', String(req.body?.a)); const b = rowOf('ideas', String(req.body?.b));
  if (!a || !b) throw bad('One of those ideas no longer exists.');
  tx(() => {
    const q = db.prepare('UPDATE ideas SET plan_date = ?, updated_at = ? WHERE id = ?');
    q.run(b.plan_date, now(), a.id); q.run(a.plan_date, now(), b.id);
  });
  res.json({ ok: true });
}));

const table = (req) => {
  if (!Object.hasOwn(TABLES, req.params.table)) throw Object.assign(new Error('Not found'), { status: 404 });
  return req.params.table;
};
const locked = (name, row) => { if (name === 'income' && row.deal_id) throw bad('This came from a paid brand deal. Change it on the deal.'); };
router.post('/:table', wrap((req, res) => {
  const name = table(req);
  const data = clean(name, req.body, null);
  const row = { id: id(), ...data, created_at: now(), ...(name === 'brands' ? {} : { updated_at: now() }) };
  const cols = Object.keys(row);
  res.json(tx(() => {
    db.prepare(`INSERT INTO ${name} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...Object.values(row));
    const saved = rowOf(name, row.id);
    if (name === 'deals') syncDealIncome(saved);
    return saved;
  }));
}));
router.put('/:table/:id', wrap((req, res) => {
  const name = table(req);
  const old = rowOf(name, req.params.id);
  if (!old) throw Object.assign(new Error('That was already deleted.'), { status: 404 });
  locked(name, old);
  const row = { ...clean(name, req.body, old), ...(name === 'brands' ? {} : { updated_at: now() }) };
  res.json(tx(() => {
    const cols = Object.keys(row);
    if (cols.length) db.prepare(`UPDATE ${name} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(row), old.id);
    const saved = rowOf(name, old.id);
    if (name === 'deals') syncDealIncome(saved);
    return saved;
  }));
}));
router.delete('/:table/:id', wrap((req, res) => {
  const name = table(req);
  const old = rowOf(name, req.params.id);
  if (!old) return res.json({ ok: true });
  locked(name, old);
  db.prepare(`DELETE FROM ${name} WHERE id = ?`).run(old.id);
  return res.json({ ok: true });
}));

module.exports = { router };
