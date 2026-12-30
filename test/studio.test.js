// Planning and money API: saving, validation, deal-to-income sync, date swaps, streak check-ins and cover clean-up.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('ideas, deals, income and streak', async (t) => {
  Object.assign(process.env, { DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-')), BASE_URL: 'https://desk.example.com', APP_PASSWORD: 'pw-test' });
  const { app } = require('../src/server');
  const { db } = require('../src/db');
  const scheduler = require('../src/scheduler');
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.strictEqual((await fetch(`${base}/api/studio`)).status, 401, 'needs a login');
  assert.strictEqual((await fetch(`${base}/api/studio/export`)).status, 401, 'export needs a login');
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"password":"pw-test"}' });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, p, body) => {
    const r = await fetch(`${base}${p}`, { method, headers: { cookie, ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) }, body: body instanceof FormData ? body : body && JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const all = async () => (await call('GET', '/api/studio')).body;

  const start = await all();
  assert.ok(start.brands.length && start.hooks.length, 'starts with brands and hooks');
  const brand = start.brands[0].id;

  // Validation
  assert.strictEqual((await call('POST', '/api/studio/ideas', { stage: 'idea' })).status, 400);
  assert.strictEqual((await call('POST', '/api/studio/ideas', { title: 'x', stage: 'idea', plan_date: '2027-02-31' })).status, 400);
  assert.strictEqual((await call('POST', '/api/studio/ideas', { title: 'x', stage: 'idea', brand_id: 'nope' })).status, 400);
  assert.strictEqual((await call('POST', '/api/studio/settings', { key: 'x' })).status, 404, 'other tables are out of reach');
  assert.strictEqual((await call('POST', '/api/studio/constructor', {})).status, 404);

  // Swap days
  const a = (await call('POST', '/api/studio/ideas', { title: 'A', stage: 'idea', plan_date: '2027-01-02', brand_id: brand })).body;
  const b = (await call('POST', '/api/studio/ideas', { title: 'B', stage: 'idea', plan_date: '2027-01-05' })).body;
  await call('POST', '/api/studio/ideas/swap', { a: a.id, b: b.id });
  let s = await all();
  assert.deepStrictEqual([a, b].map((x) => s.ideas.find((i) => i.id === x.id).plan_date), ['2027-01-05', '2027-01-02']);
  assert.strictEqual((await call('PUT', `/api/studio/ideas/${a.id}`, { stage: 'filmed' })).body.title, 'A', 'part edits keep the rest');

  // Paid deal <-> income
  const deal = (await call('POST', '/api/studio/deals', { company: 'Acme', stage: 'agreed', amount_cents: 150050 })).body;
  assert.strictEqual((await all()).income.length, 0);
  assert.strictEqual((await call('PUT', `/api/studio/deals/${deal.id}`, { stage: 'paid' })).status, 400, 'needs a paid date');
  await call('PUT', `/api/studio/deals/${deal.id}`, { stage: 'paid', paid_day: '2027-01-10' });
  await call('PUT', `/api/studio/deals/${deal.id}`, { amount_cents: 160000 });
  s = await all();
  assert.deepStrictEqual(s.income.map((x) => [x.amount_cents, x.day, x.source]), [[160000, '2027-01-10', 'Brand deals']], 'one row, kept in step');
  assert.strictEqual((await call('DELETE', `/api/studio/income/${s.income[0].id}`)).status, 400);
  await call('PUT', `/api/studio/deals/${deal.id}`, { stage: 'delivered' });
  assert.strictEqual((await all()).income.length, 0, 'moving it back removes the income');
  await call('PUT', `/api/studio/deals/${deal.id}`, { stage: 'paid' });
  await call('DELETE', `/api/studio/deals/${deal.id}`);
  assert.strictEqual((await all()).income.length, 0, 'deleting the deal removes it too');
  assert.strictEqual((await call('POST', '/api/studio/income', { day: '2027-01-01', source: 'Affiliate', amount_cents: 12.5 })).status, 400);

  // Streak check-ins
  await call('PUT', '/api/studio/checkins/2027-01-01'); await call('PUT', '/api/studio/checkins/2027-01-01');
  assert.deepStrictEqual((await all()).checkins, ['2027-01-01']);
  await call('DELETE', '/api/studio/checkins/2027-01-01');
  assert.deepStrictEqual((await all()).checkins, []);

  // Removing a brand keeps its ideas
  await call('DELETE', `/api/studio/brands/${brand}`);
  assert.strictEqual((await all()).ideas.find((i) => i.id === a.id).brand_id, null);

  // An idea's cover survives its post being deleted or cleaned up.
  const file = async (type, name) => { const fd = new FormData(); fd.append('file', new Blob([Buffer.alloc(500, 1)], { type }), name); return (await call('POST', '/api/media', fd)).body; };
  const cover = await file('image/jpeg', 'c.jpg');
  await call('PUT', `/api/studio/ideas/${a.id}`, { cover_id: cover.id });
  const mk = async () => (await call('POST', '/api/posts', { mediaId: (await file('video/mp4', 'v.mp4')).id, thumbId: cover.id, targets: [{ platform: 'youtube', caption: 'x' }] })).body;
  const p1 = await mk();
  await call('PUT', `/api/studio/ideas/${a.id}`, { post_id: p1.id });
  await call('DELETE', `/api/posts/${p1.id}`);
  const p2 = await mk();
  db.prepare("UPDATE posts SET status = 'done' WHERE id = ?").run(p2.id);
  db.prepare("UPDATE targets SET published_at = '2020-01-01T00:00:00Z' WHERE post_id = ?").run(p2.id);
  await call('PUT', `/api/studio/ideas/${b.id}`, { post_id: p2.id });
  assert.strictEqual((await all()).ideas.find((i) => i.id === b.id).stage, 'posted', 'a finished post finishes its idea');
  scheduler.cleanupMedia();
  const kept = (await all()).ideas.find((i) => i.id === a.id);
  assert.deepStrictEqual([kept.cover_id, kept.post_id], [cover.id, null]);
  const m = db.prepare('SELECT * FROM media WHERE id = ?').get(cover.id);
  assert.ok(!m.deleted_at && fs.existsSync(path.join(process.env.DATA_DIR, 'uploads', m.filename)));
});
