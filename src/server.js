const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const config = require('./config');
const { db, now, id, setting, listConnections, getConnection, upsertConnection, saveConnectionData, removeConnection, listDestinations, findDestination, getPost, listPosts, refreshPostStatus } = require('./db');
const scheduler = require('./scheduler');
const studio = require('./studio');
const meta = require('./platforms/meta');
const tiktok = require('./platforms/tiktok');
const youtube = require('./platforms/youtube');

const isLocal = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(config.baseUrl);
if (!config.appPassword && !isLocal) {
  console.error('APP_PASSWORD must be set when the app runs on a public address (BASE_URL is not localhost).');
  process.exit(1);
}

const secret = config.sessionSecret || setting('session_secret', () => crypto.randomBytes(32).toString('hex'));
const sign = (v) => crypto.createHmac('sha256', secret).update(v).digest('base64url');
const SESSION_DAYS = 30;

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function isAuthed(req) {
  if (!config.appPassword) return true;
  const c = parseCookies(req).cs_session;
  if (!c) return false;
  const [exp, sig] = c.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = sign(exp);
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}
const secureCookie = config.baseUrl.startsWith('https://') ? '; Secure' : '';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(express.json({ limit: '1mb' }));

// ---------- login ----------
const loginAttempts = new Map();
app.post('/api/login', (req, res) => {
  const ip = req.ip;
  const a = loginAttempts.get(ip) || { n: 0, until: 0 };
  if (a.until > Date.now()) return res.status(429).json({ error: 'Too many tries. Wait a few minutes.' });
  const given = Buffer.from(String(req.body?.password || ''));
  const want = Buffer.from(config.appPassword || '');
  const ok = config.appPassword && given.length === want.length && crypto.timingSafeEqual(given, want);
  if (!ok) {
    a.n += 1;
    if (a.n >= 8) { a.until = Date.now() + 10 * 60 * 1000; a.n = 0; }
    loginAttempts.set(ip, a);
    return res.status(401).json({ error: 'Wrong password.' });
  }
  loginAttempts.delete(ip);
  const exp = String(Date.now() + SESSION_DAYS * 86400 * 1000);
  res.setHeader('Set-Cookie', `cs_session=${exp}.${sign(exp)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secureCookie}`);
  res.json({ ok: true });
});
app.post('/api/logout', (req, res) => {
  res.setHeader('Set-Cookie', `cs_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureCookie}`);
  res.json({ ok: true });
});

app.get('/login', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'login.html')));
app.use('/assets', express.static(path.join(__dirname, '..', 'public', 'assets')));
// Public pages the platforms ask for when you register your developer apps.
const legalPage = (title, body) => `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><link rel="stylesheet" href="/assets/style.css"></head><body><main style="max-width:720px"><h2>${title}</h2>${body}</main></body></html>`;
app.get('/privacy', (req, res) => res.send(legalPage('Privacy policy', `
<p>This is a private scheduling tool used by one person to publish their own videos to their own Instagram, Facebook, TikTok and YouTube accounts.</p>
<p>It stores only what it needs to do that: the videos and captions the owner uploads, and the sign-in tokens each platform issues when the owner connects an account. Nothing is sold or shared with anyone else. Videos are deleted from the tool a few days after they are posted.</p>
<p>The owner can disconnect any platform at any time from the Accounts page, which deletes its stored tokens, and can also remove access from each platform's own settings.</p>`)));
app.get('/terms', (req, res) => res.send(legalPage('Terms of service', `
<p>This is a private tool for its owner's personal use. It is not offered to the public. Content published through it remains subject to the terms of each platform it posts to.</p>`)));
// Thumbnail images, reachable without a login only through a long random link (Instagram fetches covers by URL).
app.get('/cover/:token', (req, res) => {
  const m = db.prepare("SELECT * FROM media WHERE public_token = ? AND mime LIKE 'image/%' AND deleted_at IS NULL").get(req.params.token);
  if (!m) return res.status(404).end();
  res.sendFile(path.join(config.dataDir, 'uploads', m.filename));
});
app.get('/healthz', (req, res) => res.json({ ok: true }));

// Everything below needs a login.
app.use((req, res, next) => {
  if (isAuthed(req)) return next();
  if (req.path.startsWith('/api/') || req.path.startsWith('/media/')) return res.status(401).json({ error: 'Please log in.' });
  return res.redirect('/login');
});

// ---------- connecting accounts (OAuth) ----------
const PROVIDERS = { meta, tiktok, youtube };
const oauthStates = new Map(); // state -> { platform, expires }
const redirectUri = (platform) => `${config.baseUrl}/auth/${platform}/callback`;

app.get('/auth/:platform/start', (req, res) => {
  const { platform } = req.params;
  const provider = PROVIDERS[platform];
  if (!provider) return res.status(404).send('Unknown platform');
  if (!config.configured[platform]) return res.redirect(`/#accounts?error=${encodeURIComponent(`Add your ${platform} app keys to the settings first (see the setup guide).`)}`);
  const state = crypto.randomBytes(16).toString('hex');
  oauthStates.set(state, { platform, expires: Date.now() + 15 * 60 * 1000 });
  res.redirect(provider.authUrl(state, redirectUri(platform)));
});

app.get('/auth/:platform/callback', async (req, res) => {
  const { platform } = req.params;
  const provider = PROVIDERS[platform];
  const back = (msg, ok) => res.redirect(`/#accounts?${ok ? 'connected' : 'error'}=${encodeURIComponent(msg)}`);
  if (!provider) return res.status(404).send('Unknown platform');
  const { state, code, error, error_description: desc } = req.query;
  const saved = oauthStates.get(state);
  oauthStates.delete(state);
  if (error) return back(`${platform}: ${desc || error}`);
  if (!saved || saved.platform !== platform || saved.expires < Date.now()) return back('That sign-in link expired. Try connecting again.');
  try {
    const { externalId, name, data } = await provider.handleCallback(String(code), redirectUri(platform));
    upsertConnection(platform, externalId, name, data);
    back(name || platform, true);
  } catch (e) {
    console.error(`[oauth] ${platform}:`, e.message);
    back(e.message);
  }
});

// ---------- API ----------
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  console.error('[api]', e);
  res.status(e.status && e.status < 500 ? 400 : 500).json({ error: e.message });
});

app.use('/api/studio', studio.router);

app.get('/api/accounts', (req, res) => {
  const connections = listConnections().map((c) => ({
    id: c.id,
    provider: c.provider,
    name: c.name,
    connectedAt: c.connected_at,
    pages: c.provider === 'meta' ? (c.data.pages || []).map((p) => ({ id: p.id, name: p.name, instagram: p.ig?.username || null })) : undefined,
  }));
  res.json({
    baseUrl: config.baseUrl,
    configured: config.configured,
    redirectUris: { meta: redirectUri('meta'), tiktok: redirectUri('tiktok'), youtube: redirectUri('youtube') },
    connections,
    destinations: listDestinations().map(({ key, platform, label }) => ({ key, platform, label })),
  });
});

app.delete('/api/connections/:id', (req, res) => {
  if (!getConnection(req.params.id)) return res.status(404).json({ error: 'Not found' });
  removeConnection(req.params.id);
  res.json({ ok: true });
});

app.get('/api/tiktok/creator', wrap(async (req, res) => {
  const dest = findDestination(String(req.query.key || ''));
  if (!dest || dest.platform !== 'tiktok') return res.status(400).json({ error: 'That TikTok account is not connected.' });
  const conn = getConnection(dest.connectionId);
  const info = await tiktok.creatorInfo(conn.data, (a) => saveConnectionData(conn.id, a));
  res.json(info);
}));

// Video upload
const upload = multer({
  storage: multer.diskStorage({
    destination: path.join(config.dataDir, 'uploads'),
    filename: (req, file, cb) => cb(null, `${id()}${path.extname(file.originalname || '').toLowerCase() || '.mp4'}`),
  }),
  limits: { fileSize: 4 * 1024 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^video\//.test(file.mimetype) || /^image\/(jpeg|png)$/.test(file.mimetype)),
});
app.post('/api/media', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Choose a video (MP4 or MOV) or a thumbnail image (JPG or PNG).' });
  const isImage = req.file.mimetype.startsWith('image/');
  if (isImage && req.file.size > 2 * 1024 * 1024) {
    fs.rm(req.file.path, { force: true }, () => {});
    return res.status(400).json({ error: 'Thumbnails must be under 2 MB (YouTube\'s limit). Save it as a JPG to make it smaller.' });
  }
  const mediaId = id();
  db.prepare('INSERT INTO media (id, filename, original_name, mime, size, created_at, public_token) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(mediaId, req.file.filename, req.file.originalname, req.file.mimetype, req.file.size, now(), isImage ? crypto.randomBytes(24).toString('base64url') : null);
  const { public_token: _t, ...out } = db.prepare('SELECT * FROM media WHERE id = ?').get(mediaId);
  res.json(out);
});
app.get('/media/:id', (req, res) => {
  const m = db.prepare('SELECT * FROM media WHERE id = ?').get(req.params.id);
  if (!m) return res.status(404).end();
  res.sendFile(path.join(config.dataDir, 'uploads', m.filename));
});

const PLATFORMS = ['instagram', 'facebook', 'tiktok', 'youtube'];
const LIMITS = { instagram: 2200, facebook: 63206, tiktok: 2200, youtube: 5000 };

function validate(body) {
  const targets = Array.isArray(body.targets) ? body.targets : [];
  if (!targets.length) throw Object.assign(new Error('Pick at least one platform.'), { status: 400 });
  const seen = new Set();
  const dests = listDestinations();
  for (const t of targets) {
    if (!PLATFORMS.includes(t.platform)) throw Object.assign(new Error(`Unknown platform ${t.platform}`), { status: 400 });
    if (t.accountKey) {
      const d = dests.find((x) => x.key === t.accountKey);
      if (!d || d.platform !== t.platform) throw Object.assign(new Error(`One of the ${t.platform} accounts is no longer connected. Untick it or reconnect it.`), { status: 400 });
    }
    const k = t.accountKey || t.platform;
    if (seen.has(k)) throw Object.assign(new Error(`An account is listed twice.`), { status: 400 });
    seen.add(k);
    if ((t.caption || '').length > LIMITS[t.platform]) throw Object.assign(new Error(`The ${t.platform} caption is over ${LIMITS[t.platform]} characters.`), { status: 400 });
  }
  const draft = !body.postNow && !body.scheduledAt;
  if (!draft) {
    if (!body.mediaId || !db.prepare("SELECT 1 FROM media WHERE id = ? AND mime LIKE 'video/%'").get(body.mediaId)) {
      throw Object.assign(new Error('Upload a video before scheduling.'), { status: 400 });
    }
    for (const t of targets) {
      if (t.platform === 'tiktok' && (t.options?.mode || 'direct') === 'direct' && !t.options?.privacy) {
        throw Object.assign(new Error('Choose who can see the TikTok.'), { status: 400 });
      }
      if (t.platform === 'youtube' && !(t.options?.title || '').trim()) {
        throw Object.assign(new Error('Add a YouTube title.'), { status: 400 });
      }
      if (t.platform === 'youtube' && typeof t.options?.madeForKids !== 'boolean') {
        throw Object.assign(new Error('Say whether the YouTube video is made for kids.'), { status: 400 });
      }
    }
  }
  if (body.thumbId && !db.prepare("SELECT 1 FROM media WHERE id = ? AND mime LIKE 'image/%'").get(body.thumbId)) {
    throw Object.assign(new Error('That thumbnail is missing. Upload it again.'), { status: 400 });
  }
  let scheduledAt = null;
  if (body.postNow) scheduledAt = now();
  else if (body.scheduledAt) {
    const d = new Date(body.scheduledAt);
    if (Number.isNaN(d.getTime())) throw Object.assign(new Error('That date and time is not valid.'), { status: 400 });
    scheduledAt = d.toISOString();
  }
  return { targets, scheduledAt };
}

function writeTargets(postId, targets) {
  db.prepare('DELETE FROM targets WHERE post_id = ?').run(postId);
  const ins = db.prepare("INSERT INTO targets (id, post_id, platform, account_key, caption, options, status) VALUES (?, ?, ?, ?, ?, ?, 'pending')");
  for (const t of targets) ins.run(id(), postId, t.platform, t.accountKey || null, t.caption || '', JSON.stringify(t.options || {}));
}

app.get('/api/posts', (req, res) => res.json(listPosts({ from: req.query.from, to: req.query.to })));
app.get('/api/posts/:id', (req, res) => {
  const p = getPost(req.params.id);
  return p ? res.json(p) : res.status(404).json({ error: 'Not found' });
});

app.post('/api/posts', wrap(async (req, res) => {
  const { targets, scheduledAt } = validate(req.body);
  const postId = id();
  db.prepare('INSERT INTO posts (id, media_id, thumb_id, scheduled_at, status, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(postId, req.body.mediaId || null, req.body.thumbId || null, scheduledAt, scheduledAt ? 'scheduled' : 'draft', req.body.note || null, now(), now());
  writeTargets(postId, targets);
  if (req.body.postNow) await scheduler.tick();
  res.json(getPost(postId));
}));

app.put('/api/posts/:id', wrap(async (req, res) => {
  const post = getPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'Not found' });
  if (post.targets.some((t) => t.status === 'published' || t.status === 'publishing')) {
    return res.status(400).json({ error: 'This post has already gone out on at least one platform, so it can no longer be edited.' });
  }
  const { targets, scheduledAt } = validate(req.body);
  db.prepare('UPDATE posts SET media_id = ?, thumb_id = ?, scheduled_at = ?, status = ?, note = ?, updated_at = ? WHERE id = ?')
    .run(req.body.mediaId || null, req.body.thumbId || null, scheduledAt, scheduledAt ? 'scheduled' : 'draft', req.body.note || null, now(), post.id);
  writeTargets(post.id, targets);
  if (req.body.postNow) await scheduler.tick();
  res.json(getPost(post.id));
}));

app.delete('/api/posts/:id', (req, res) => {
  const post = getPost(req.params.id);
  if (!post) return res.status(404).json({ error: 'Not found' });
  if (scheduler.isRunning(post.id)) return res.status(400).json({ error: 'This post is uploading right now. Wait for it to finish.' });
  db.prepare('DELETE FROM posts WHERE id = ?').run(post.id);
  for (const m of [post.media, post.thumb && db.prepare('SELECT * FROM media WHERE id = ?').get(post.thumb.id)]) {
    if (m && !db.prepare('SELECT 1 FROM posts WHERE media_id = ? OR thumb_id = ?').get(m.id, m.id)
      && !db.prepare('SELECT 1 FROM ideas WHERE cover_id = ?').get(m.id)) {
      db.prepare('DELETE FROM media WHERE id = ?').run(m.id);
      fs.rm(path.join(config.dataDir, 'uploads', m.filename), { force: true }, () => {});
    }
  }
  res.json({ ok: true });
});

app.post('/api/posts/:id/targets/:tid/retry', (req, res) => {
  const post = getPost(req.params.id);
  const t = post?.targets.find((x) => x.id === req.params.tid);
  if (!t) return res.status(404).json({ error: 'Not found' });
  if (t.status === 'publishing') return res.status(400).json({ error: 'Already posting.' });
  if (t.status === 'published' && !req.body?.force) return res.status(400).json({ error: 'Already posted.' });
  scheduler.publishPost(post.id, { onlyTargetId: t.id }).catch(() => {});
  setTimeout(() => res.json(getPost(post.id)), 50);
});

app.get('/', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

function listen() {
  return new Promise((resolve) => {
    const server = app.listen(config.port, () => {
      console.log(`Content scheduler running at ${config.baseUrl} (port ${config.port})`);
      if (!config.appPassword) console.log('No APP_PASSWORD set: anyone who can reach this address can use it. Fine on your own computer only.');
      resolve(server);
    });
    server.requestTimeout = 0; // big uploads
  });
}

if (require.main === module) {
  scheduler.start();
  listen();
}

module.exports = { app, listen, refreshPostStatus };
