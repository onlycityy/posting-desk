// YouTube Data API v3: resumable upload. Vertical videos up to 3 minutes show up as Shorts.
const fs = require('node:fs');
const config = require('../config');
const { http, PlatformError, fileStream, sleep } = require('./http');

const g = config.google;
const SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];

function authUrl(state, redirectUri) {
  const u = new URL(g.authUrl);
  u.searchParams.set('client_id', g.clientId);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', SCOPES.join(' '));
  u.searchParams.set('access_type', 'offline');
  u.searchParams.set('prompt', 'consent select_account');
  u.searchParams.set('state', state);
  return u.toString();
}

async function handleCallback(code, redirectUri) {
  const tok = await http(g.tokenUrl, {
    method: 'POST',
    form: { code, client_id: g.clientId, client_secret: g.clientSecret, redirect_uri: redirectUri, grant_type: 'authorization_code' },
  });
  if (!tok.refresh_token) {
    throw new PlatformError('Google did not give a lasting sign-in. Remove this app at myaccount.google.com/permissions and connect again.');
  }
  const acct = { accessToken: tok.access_token, refreshToken: tok.refresh_token, expiresAt: Date.now() + (tok.expires_in || 3600) * 1000 };
  const ch = await http(`${g.apiBase}/youtube/v3/channels`, {
    headers: { Authorization: `Bearer ${acct.accessToken}` }, query: { part: 'snippet', mine: 'true' },
  });
  const c = ch.items?.[0];
  if (!c) throw new PlatformError('That Google account has no YouTube channel.');
  acct.channelId = c.id;
  acct.channelTitle = c.snippet?.title;
  return { externalId: c.id, name: acct.channelTitle || 'YouTube channel', data: acct };
}

async function ensureToken(account, save) {
  if (!account?.refreshToken) throw new PlatformError('YouTube is not connected. Connect it on the Accounts tab.');
  if (account.expiresAt > Date.now() + 5 * 60 * 1000) return account.accessToken;
  let tok;
  try {
    tok = await http(g.tokenUrl, {
      method: 'POST',
      form: { client_id: g.clientId, client_secret: g.clientSecret, refresh_token: account.refreshToken, grant_type: 'refresh_token' },
    });
  } catch (e) {
    if (e.status === 400) throw new PlatformError('Your YouTube sign-in expired. Reconnect YouTube on the Accounts tab. (If this happens every week, set your Google app to "In production"; see the setup guide.)');
    throw e;
  }
  account.accessToken = tok.access_token;
  account.expiresAt = Date.now() + (tok.expires_in || 3600) * 1000;
  save(account);
  return account.accessToken;
}

async function setThumbnail({ token, videoId, thumb, log }) {
  // YouTube only accepts a thumbnail once the video has finished processing.
  log('Waiting for YouTube to process the video before adding your thumbnail');
  const deadline = Date.now() + config.pollTimeoutMs;
  for (;;) {
    const v = await http(`${g.apiBase}/youtube/v3/videos`, {
      headers: { Authorization: `Bearer ${token}` }, query: { part: 'processingDetails', id: videoId },
    });
    const st = v.items?.[0]?.processingDetails?.processingStatus;
    if (st === 'succeeded') break;
    if (st === 'failed' || st === 'terminated') throw new PlatformError('YouTube could not process the video');
    if (Date.now() > deadline) throw new PlatformError('YouTube was still processing the video');
    await sleep(config.pollMs);
  }
  log('Adding your thumbnail on YouTube');
  await http(`${g.apiBase}/upload/youtube/v3/thumbnails/set`, {
    method: 'POST', query: { videoId },
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': thumb.mime, 'Content-Length': String(thumb.size) },
    body: fileStream(thumb.path),
  });
}

async function publish({ account, saveAccount, media, thumb, caption, options = {}, log }) {
  const token = await ensureToken(account, saveAccount);
  const size = fs.statSync(media.path).size;
  const title = (options.title || caption || 'New video').split('\n')[0].slice(0, 100);
  const privacy = ['public', 'unlisted', 'private'].includes(options.privacy) ? options.privacy : 'public';

  log('Starting YouTube upload');
  const init = await http(`${g.apiBase}/upload/youtube/v3/videos`, {
    method: 'POST', raw: true,
    query: { uploadType: 'resumable', part: 'snippet,status' },
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(size),
      'X-Upload-Content-Type': media.mime || 'video/mp4',
    },
    body: JSON.stringify({
      snippet: {
        title,
        description: caption || '',
        categoryId: String(options.categoryId || '22'),
        ...(options.tags ? { tags: String(options.tags).split(',').map((s) => s.trim()).filter(Boolean) } : {}),
      },
      status: {
        privacyStatus: privacy,
        selfDeclaredMadeForKids: !!options.madeForKids,
        containsSyntheticMedia: !!options.aiGenerated,
      },
    }),
  });
  if (!init.ok) {
    const txt = await init.text();
    let msg = txt;
    try { msg = JSON.parse(txt).error.message; } catch { /* keep text */ }
    throw new PlatformError(`YouTube ${init.status}: ${msg}`, { status: init.status, retryable: init.status >= 500 });
  }
  const uploadUrl = init.headers.get('location');
  if (!uploadUrl) throw new PlatformError('YouTube did not return an upload address.');

  log('Uploading video to YouTube');
  const video = await http(uploadUrl, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': media.mime || 'video/mp4', 'Content-Length': String(size) },
    body: fileStream(media.path),
  });
  const notes = [];
  if (video.status?.privacyStatus && video.status.privacyStatus !== privacy) {
    notes.push(`YouTube set this video to ${video.status.privacyStatus} (unverified apps upload as private until Google approves them).`);
  }
  if (thumb) {
    try {
      await setThumbnail({ token, videoId: video.id, thumb, log });
    } catch (e) {
      const why = /forbidden|403/i.test(e.message)
        ? 'your channel needs to be verified for custom thumbnails (youtube.com/verify)'
        : e.message;
      notes.push(`Posted, but the custom thumbnail wasn't added: ${why}. You can add it in YouTube Studio.`);
    }
  }
  return { remoteId: video.id, url: `https://youtube.com/shorts/${video.id}`, note: notes.join(' ') || null };
}

module.exports = { authUrl, handleCallback, publish, SCOPES };
