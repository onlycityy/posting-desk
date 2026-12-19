// A stand-in for the Meta, TikTok and Google APIs so the whole posting flow can be tested offline.
const express = require('express');

function createFakeApis() {
  const app = express();
  const s = {
    received: {},         // platform -> bytes received
    calls: [],
    failFacebookOnce: false,
    igPolls: 0,
    ttChunks: [],
    lastBodies: {},
  };
  const V = 'v27.0';
  const rawBody = (req) => new Promise((resolve) => {
    let n = 0; req.on('data', (c) => { n += c.length; }); req.on('end', () => resolve(n));
  });
  app.use((req, res, next) => { s.calls.push(`${req.method} ${req.path}`); next(); });

  // ---- Meta ----
  app.post(`/graph/${V}/:ig/media`, express.json(), (req, res) => {
    s.lastBodies.igContainer = { ...req.body, auth: req.headers.authorization };
    (s.igAuths ||= new Set()).add(req.headers.authorization);
    res.json({ id: 'cont1', uri: 'https://rupload.facebook.com/ig-api-upload/x/cont1' });
  });
  app.post(`/rupload/ig-api-upload/${V}/:id`, async (req, res) => {
    const n = await rawBody(req);
    if (String(n) !== req.headers.file_size || req.headers.offset !== '0' || !req.headers.authorization?.startsWith('OAuth ')) {
      return res.status(400).json({ error: { message: 'bad upload headers' } });
    }
    s.received.instagram = n; res.json({ success: true, message: 'Upload successful.' });
  });
  app.post(`/graph/${V}/:ig/media_publish`, express.urlencoded({ extended: false }), (req, res) => {
    if (req.body.creation_id !== 'cont1') return res.status(400).json({ error: { message: 'bad creation id' } });
    res.json({ id: 'igmedia1' });
  });
  app.post(`/graph/${V}/:page/video_reels`, express.json(), express.urlencoded({ extended: false }), (req, res) => {
    if (req.body.upload_phase === 'start') return res.json({ video_id: 'fbv1', upload_url: 'x' });
    if (req.body.upload_phase === 'finish') {
      if (s.failFacebookOnce) { s.failFacebookOnce = false; return res.status(400).json({ error: { message: 'Fake Facebook hiccup' } }); }
      s.lastBodies.fbFinish = req.body;
      return res.json({ success: true });
    }
    res.status(400).json({ error: { message: 'bad phase' } });
  });
  app.post(`/rupload/video-upload/${V}/:id`, async (req, res) => {
    const n = await rawBody(req);
    if (String(n) !== req.headers.file_size) return res.status(400).json({ error: { message: 'size mismatch' } });
    s.received.facebook = n; res.json({ success: true });
  });
  app.post(`/graph/${V}/:id/thumbnails`, (req, res) => {
    let n = 0; req.on('data', (c) => { n += c.length; });
    req.on('end', () => {
      if (!/multipart\/form-data/.test(req.headers['content-type'] || '')) return res.status(400).json({ error: { message: 'not multipart' } });
      s.received.fbThumb = n; res.json({ success: true });
    });
  });
  app.get(`/graph/${V}/:id`, (req, res) => {
    if (req.params.id === 'cont1') { s.igPolls += 1; return res.json({ status_code: s.igPolls < 3 ? 'IN_PROGRESS' : 'FINISHED' }); }
    if (req.params.id === 'igmedia1') return res.json({ permalink: 'https://www.instagram.com/reel/FAKE1/' });
    if (req.params.id === 'fbv1') return res.json({ status: { video_status: 'ready' } });
    res.status(404).json({ error: { message: 'unknown id' } });
  });

  // ---- TikTok ----
  app.post('/tt/v2/oauth/token/', express.urlencoded({ extended: false }), (req, res) => {
    if (req.body.grant_type !== 'refresh_token') return res.status(400).json({ error: 'invalid_grant' });
    s.ttRefreshed = true;
    res.json({ access_token: 'tt-new', refresh_token: 'tt-r2', expires_in: 86400, refresh_expires_in: 31536000, open_id: 'o1' });
  });
  const ttAuth = (req, res, next) => (req.headers.authorization === 'Bearer tt-new' ? next() : res.status(401).json({ error: { code: 'access_token_invalid', message: 'bad token' } }));
  app.post('/tt/v2/post/publish/creator_info/query/', ttAuth, (req, res) => res.json({
    data: { creator_username: 'onlycityy', creator_nickname: 'Cityy', privacy_level_options: ['PUBLIC_TO_EVERYONE', 'SELF_ONLY'], comment_disabled: false, duet_disabled: false, stitch_disabled: true, max_video_post_duration_sec: 600 },
    error: { code: 'ok', message: '' },
  }));
  app.post('/tt/v2/post/publish/video/init/', ttAuth, express.json(), (req, res) => {
    s.lastBodies.ttInit = req.body;
    res.json({ data: { publish_id: 'pub1', upload_url: `${s.base}/ttupload/pub1?upload_token=x` }, error: { code: 'ok' } });
  });
  app.put('/ttupload/:id', async (req, res) => {
    const n = await rawBody(req);
    const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(req.headers['content-range'] || '');
    if (!m || Number(m[2]) - Number(m[1]) + 1 !== n) return res.status(400).send('bad range');
    s.ttChunks.push(req.headers['content-range']);
    s.received.tiktok = (s.received.tiktok || 0) + n;
    res.status(Number(m[2]) + 1 === Number(m[3]) ? 201 : 206).end();
  });
  // Raw text on purpose: the real API sends 64-bit IDs as bare numbers.
  app.post('/tt/v2/post/publish/status/fetch/', ttAuth, express.json(), (req, res) => res.type('json').send(
    '{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7400000000000000001]},"error":{"code":"ok"}}',
  ));

  // ---- Google ----
  app.post('/g/token', express.urlencoded({ extended: false }), (req, res) => {
    if (req.body.grant_type !== 'refresh_token' || req.body.refresh_token !== 'yt-r') return res.status(400).json({ error: 'invalid_grant' });
    s.ytRefreshed = true;
    res.json({ access_token: 'yt-new', expires_in: 3600 });
  });
  app.post('/g/upload/youtube/v3/videos', express.json(), (req, res) => {
    if (req.headers.authorization !== 'Bearer yt-new' || req.query.uploadType !== 'resumable') return res.status(401).json({ error: { message: 'bad auth' } });
    s.lastBodies.ytMeta = req.body;
    res.set('Location', `${s.base}/g/ytupload/1`).status(200).end();
  });
  app.get('/g/youtube/v3/videos', (req, res) => {
    s.ytPolls = (s.ytPolls || 0) + 1;
    res.json({ items: [{ id: req.query.id, processingDetails: { processingStatus: s.ytPolls < 2 ? 'processing' : 'succeeded' } }] });
  });
  app.post('/g/upload/youtube/v3/thumbnails/set', async (req, res) => {
    const n = await rawBody(req);
    if (req.query.videoId !== 'ytvid1' || req.headers['content-type'] !== 'image/jpeg') return res.status(400).json({ error: { message: 'bad thumb' } });
    s.received.ytThumb = n; res.json({ items: [] });
  });
  app.put('/g/ytupload/1', async (req, res) => {
    const n = await rawBody(req);
    s.received.youtube = n;
    res.json({ id: 'ytvid1', status: { privacyStatus: 'private' } });
  });

  return {
    state: s,
    listen: () => new Promise((resolve) => {
      const server = app.listen(0, '127.0.0.1', () => {
        s.base = `http://127.0.0.1:${server.address().port}`;
        resolve(server);
      });
    }),
  };
}

module.exports = { createFakeApis };
