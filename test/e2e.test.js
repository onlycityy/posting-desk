// End-to-end: upload a video, schedule it to all four platforms, let the scheduler post it
// against fake platform APIs, then check failures, retries and validation.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createFakeApis } = require('./fake-apis');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('schedules and posts to Instagram, Facebook, TikTok and YouTube', async (t) => {
  const fake = createFakeApis();
  const fakeServer = await fake.listen();
  const b = fake.state.base;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs-test-'));
  Object.assign(process.env, {
    PORT: '0', DATA_DIR: dataDir, BASE_URL: 'https://desk.example.com', APP_PASSWORD: 'pw-test',
    META_APP_ID: 'a', META_APP_SECRET: 'b', TIKTOK_CLIENT_KEY: 'c', TIKTOK_CLIENT_SECRET: 'd', GOOGLE_CLIENT_ID: 'e', GOOGLE_CLIENT_SECRET: 'f',
    META_GRAPH_BASE: `${b}/graph`, META_RUPLOAD_BASE: `${b}/rupload`, TIKTOK_API_BASE: `${b}/tt`,
    GOOGLE_API_BASE: `${b}/g`, GOOGLE_TOKEN_URL: `${b}/g/token`,
    TICK_MS: '3600000', POLL_MS: '50',
  });
  const { app } = require('../src/server');
  const scheduler = require('../src/scheduler');
  const { upsertConnection, listConnections } = require('../src/db');
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const url = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.close(); fakeServer.close(); scheduler.stop(); });

  // Log in
  let r = await fetch(`${url}/api/posts`);
  assert.strictEqual(r.status, 401, 'API needs a login');
  r = await fetch(`${url}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'nope' }) });
  assert.strictEqual(r.status, 401);
  r = await fetch(`${url}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pw-test' }) });
  assert.strictEqual(r.status, 200);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const call = async (p, opts = {}) => {
    const res = await fetch(`${url}${p}`, { ...opts, headers: { cookie, ...(opts.json ? { 'Content-Type': 'application/json' } : {}) }, body: opts.json ? JSON.stringify(opts.json) : opts.body });
    return { status: res.status, body: await res.json() };
  };

  // Pretend accounts are connected (OAuth itself needs real platforms). Tokens are expired to test refresh.
  // Two brands on one Facebook login, plus one TikTok and one YouTube.
  upsertConnection('meta', 'fbuser1', 'Cindy', { userToken: 'u', pages: [
    { id: 'page1', name: 'Only Cityy', token: 'page-token', ig: { id: 'ig1', username: 'onlycityy' } },
    { id: 'page2', name: 'KARAT', token: 'page-token-2', ig: { id: 'ig2', username: 'karat' } },
  ] });
  const ttId = upsertConnection('tiktok', 'o1', 'Cityy', { accessToken: 'tt-old', refreshToken: 'tt-r', expiresAt: Date.now() - 1000, refreshExpiresAt: Date.now() + 1e9 });
  const ytId = upsertConnection('youtube', 'ch1', 'Only Cityy', { accessToken: 'yt-old', refreshToken: 'yt-r', expiresAt: Date.now() - 1000 });
  assert.strictEqual(upsertConnection('youtube', 'ch1', 'Only Cityy', { accessToken: 'yt-old', refreshToken: 'yt-r', expiresAt: Date.now() - 1000 }), ytId, 'reconnecting updates instead of duplicating');

  const acc = await call('/api/accounts');
  assert.deepStrictEqual(acc.body.destinations.map((d) => d.key).sort(),
    ['facebook:page1', 'facebook:page2', 'instagram:ig1', 'instagram:ig2', `tiktok:${ttId}`, `youtube:${ytId}`].sort());
  assert.strictEqual(acc.body.redirectUris.tiktok, 'https://desk.example.com/auth/tiktok/callback');
  assert.ok(!JSON.stringify(acc.body).includes('page-token'), 'tokens never reach the browser');

  // Upload a 70 MB "video" so TikTok has to chunk it.
  const size = 70 * 1024 * 1024 + 123;
  const fd = new FormData();
  fd.append('file', new Blob([Buffer.alloc(size, 7)], { type: 'video/mp4' }), 'reel.mp4');
  const up = await call('/api/media', { method: 'POST', body: fd });
  assert.strictEqual(up.status, 200, JSON.stringify(up.body));
  assert.strictEqual(up.body.size, size);

  // A thumbnail image.
  const tfd = new FormData();
  tfd.append('file', new Blob([Buffer.alloc(50000, 1)], { type: 'image/jpeg' }), 'thumb.jpg');
  const th = await call('/api/media', { method: 'POST', body: tfd });
  assert.strictEqual(th.status, 200, JSON.stringify(th.body));
  assert.ok(!('public_token' in th.body), 'cover link stays private');
  const big = new FormData();
  big.append('file', new Blob([Buffer.alloc(3 * 1024 * 1024, 1)], { type: 'image/png' }), 'big.png');
  assert.strictEqual((await call('/api/media', { method: 'POST', body: big })).status, 400, 'thumbnails over 2 MB are refused');

  const targets = [
    { platform: 'instagram', accountKey: 'instagram:ig1', caption: 'Before 2027 #women', options: { shareToFeed: true } },
    { platform: 'instagram', accountKey: 'instagram:ig2', caption: 'Before 2027 #women', options: { shareToFeed: true } },
    { platform: 'facebook', accountKey: 'facebook:page1', caption: 'Before 2027 #women', options: {} },
    { platform: 'tiktok', accountKey: `tiktok:${ttId}`, caption: 'tt caption', options: { mode: 'direct', privacy: 'PUBLIC_TO_EVERYONE' } },
    { platform: 'youtube', accountKey: `youtube:${ytId}`, caption: 'yt description', options: { title: 'Before 2027 #Shorts', privacy: 'public', madeForKids: false } },
  ];

  // Validation
  let bad = await call('/api/posts', { method: 'POST', json: { mediaId: up.body.id, scheduledAt: new Date(Date.now() + 60000).toISOString(), targets: [{ platform: 'tiktok', accountKey: `tiktok:${ttId}`, caption: 'x', options: { mode: 'direct' } }] } });
  assert.strictEqual(bad.status, 400);
  assert.match(bad.body.error, /TikTok/);
  bad = await call('/api/posts', { method: 'POST', json: { scheduledAt: new Date().toISOString(), targets } });
  assert.match(bad.body.error, /Upload a video/);
  const draft = await call('/api/posts', { method: 'POST', json: { targets: [{ platform: 'youtube', caption: 'idea' }] } });
  assert.strictEqual(draft.body.status, 'draft', 'drafts can be saved without a video');

  // Schedule 1 second out, with Facebook set to fail once.
  fake.state.failFacebookOnce = true;
  const created = await call('/api/posts', { method: 'POST', json: { mediaId: up.body.id, thumbId: th.body.id, scheduledAt: new Date(Date.now() + 1000).toISOString(), targets } });
  assert.strictEqual(created.status, 200, JSON.stringify(created.body));
  assert.strictEqual(created.body.status, 'scheduled');

  assert.strictEqual(await scheduler.tick(), 0, 'not due yet');
  await sleep(1100);
  assert.strictEqual(await scheduler.tick(), 1, 'due now');
  assert.strictEqual(await scheduler.tick(), 0, 'never picked up twice');

  let post;
  for (let i = 0; i < 100; i++) {
    post = (await call(`/api/posts/${created.body.id}`)).body;
    if (!['publishing', 'scheduled'].includes(post.status)) break;
    await sleep(100);
  }
  const byP = Object.fromEntries(post.targets.map((x) => [x.platform, x]));
  const igTargets = post.targets.filter((x) => x.platform === 'instagram');
  assert.deepStrictEqual(igTargets.map((x) => [x.status, x.account_label]).sort(), [['published', '@karat'], ['published', '@onlycityy']], 'both Instagram accounts posted');
  assert.deepStrictEqual(fake.state.calls.filter((c) => /media_publish$/.test(c)).sort(), [`POST /graph/v27.0/ig1/media_publish`, `POST /graph/v27.0/ig2/media_publish`]);
  assert.ok(fake.state.igAuths.has('Bearer page-token') && fake.state.igAuths.has('Bearer page-token-2'), 'each brand used its own Page token');
  assert.strictEqual(post.status, 'partial', JSON.stringify(post.targets.map((x) => [x.platform, x.status, x.error])));
  assert.strictEqual(byP.facebook.status, 'failed');
  assert.match(byP.facebook.error, /Fake Facebook hiccup/);
  assert.strictEqual(byP.instagram.remote_url, 'https://www.instagram.com/reel/FAKE1/');
  assert.strictEqual(byP.tiktok.remote_url, 'https://www.tiktok.com/@onlycityy/video/7400000000000000001');
  assert.strictEqual(byP.youtube.remote_url, 'https://youtube.com/shorts/ytvid1');
  assert.match(byP.youtube.note, /private/);

  // Bytes arrived intact; TikTok chunked as its rules require.
  assert.strictEqual(fake.state.received.instagram, size);
  assert.strictEqual(fake.state.received.tiktok, size);
  assert.strictEqual(fake.state.received.youtube, size);
  assert.strictEqual(fake.state.ttChunks.length, 7);
  assert.ok(fake.state.ttChunks.at(-1).endsWith(`-${size - 1}/${size}`));
  assert.deepStrictEqual(
    { c: fake.state.lastBodies.ttInit.source_info.total_chunk_count, s: fake.state.lastBodies.ttInit.post_info.disable_stitch },
    { c: 7, s: true }, 'chunk count and creator stitch setting respected');
  assert.strictEqual(fake.state.lastBodies.igContainer.media_type, 'REELS');
  // Thumbnails: Instagram gets a public link that serves the image without a login; YouTube gets the file.
  const coverUrl = fake.state.lastBodies.igContainer.cover_url;
  assert.match(coverUrl, /^https:\/\/desk\.example\.com\/cover\/[\w-]{20,}$/);
  const coverRes = await fetch(`${url}${new URL(coverUrl).pathname}`);
  assert.strictEqual(coverRes.status, 200);
  assert.strictEqual((await coverRes.arrayBuffer()).byteLength, 50000);
  assert.strictEqual((await fetch(`${url}/cover/guess`)).status, 404);
  assert.strictEqual(fake.state.received.ytThumb, 50000);
  assert.ok(!/thumbnail/.test(byP.youtube.note || ''), byP.youtube.note);
  assert.strictEqual(fake.state.lastBodies.ytMeta.snippet.title, 'Before 2027 #Shorts');
  assert.strictEqual(fake.state.lastBodies.ytMeta.status.selfDeclaredMadeForKids, false);
  assert.ok(fake.state.ttRefreshed && fake.state.ytRefreshed, 'expired tokens were refreshed');
  assert.strictEqual(listConnections('tiktok')[0].data.accessToken, 'tt-new', 'refreshed token saved');
  // An account that's disconnected can't be scheduled.
  const gone = await call('/api/posts', { method: 'POST', json: { mediaId: up.body.id, scheduledAt: new Date(Date.now() + 60000).toISOString(), targets: [{ platform: 'instagram', accountKey: 'instagram:nope' }] } });
  assert.strictEqual(gone.status, 400);

  // Editing is blocked once something has gone out.
  const edit = await call(`/api/posts/${post.id}`, { method: 'PUT', json: { mediaId: up.body.id, targets } });
  assert.strictEqual(edit.status, 400);

  // Retry Facebook.
  await call(`/api/posts/${post.id}/targets/${byP.facebook.id}/retry`, { method: 'POST', json: {} });
  for (let i = 0; i < 100; i++) {
    post = (await call(`/api/posts/${post.id}`)).body;
    if (post.status === 'done') break;
    await sleep(100);
  }
  assert.strictEqual(post.status, 'done');
  assert.strictEqual(post.targets.find((x) => x.platform === 'facebook').remote_url, 'https://www.facebook.com/reel/fbv1');
  assert.strictEqual(fake.state.received.facebook, size);
  assert.strictEqual(fake.state.lastBodies.fbFinish.description, 'Before 2027 #women');
  assert.ok(fake.state.received.fbThumb > 50000, 'Facebook got the thumbnail');
  assert.strictEqual(post.thumb.id, th.body.id);

  // Calendar range query returns it.
  const from = new Date(Date.now() - 86400000).toISOString();
  const to = new Date(Date.now() + 86400000).toISOString();
  const list = await call(`/api/posts?from=${from}&to=${to}`);
  assert.ok(list.body.some((p) => p.id === post.id));

  // Old, fully posted videos get cleaned up to save disk space.
  const { db } = require('../src/db');
  const config = require('../src/config');
  scheduler.cleanupMedia();
  assert.ok(fs.existsSync(path.join(dataDir, 'uploads', up.body.filename)), 'kept while recent');
  db.prepare('UPDATE targets SET published_at = ? WHERE post_id = ?').run(new Date(Date.now() - (config.mediaKeepDays + 1) * 86400000).toISOString(), post.id);
  scheduler.cleanupMedia();
  await sleep(100);
  assert.ok(!fs.existsSync(path.join(dataDir, 'uploads', up.body.filename)), 'removed after the keep window');
  assert.ok(!fs.existsSync(path.join(dataDir, 'uploads', th.body.filename)), 'thumbnail removed too');

  // Delete the draft.
  const del = await call(`/api/posts/${draft.body.id}`, { method: 'DELETE' });
  assert.strictEqual(del.status, 200);
});
