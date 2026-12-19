// Facebook Pages + Instagram (professional account linked to a Page), via one Meta app.
const fs = require('node:fs');
const config = require('../config');
const { http, PlatformError, fileStream, sleep } = require('./http');

const m = config.meta;
const graph = (p) => `${m.graphBase}/${m.version}/${p}`;
const SCOPES = [
  'pages_show_list', 'pages_read_engagement', 'pages_manage_posts',
  'instagram_basic', 'instagram_content_publish', 'business_management',
];

function authUrl(state, redirectUri) {
  const u = new URL(`${m.dialogBase}/${m.version}/dialog/oauth`);
  u.searchParams.set('client_id', m.appId);
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('state', state);
  u.searchParams.set('scope', SCOPES.join(','));
  u.searchParams.set('response_type', 'code');
  return u.toString();
}

async function handleCallback(code, redirectUri) {
  const short = await http(graph('oauth/access_token'), {
    query: { client_id: m.appId, client_secret: m.appSecret, redirect_uri: redirectUri, code },
  });
  const long = await http(graph('oauth/access_token'), {
    query: { grant_type: 'fb_exchange_token', client_id: m.appId, client_secret: m.appSecret, fb_exchange_token: short.access_token },
  });
  const userToken = long.access_token;
  const me = await http(graph('me'), { query: { fields: 'id,name', access_token: userToken } });
  const pagesRes = await http(graph('me/accounts'), {
    query: { fields: 'id,name,access_token,instagram_business_account{id,username}', limit: 100, access_token: userToken },
  });
  const pages = (pagesRes.data || []).map((p) => ({
    id: p.id,
    name: p.name,
    token: p.access_token, // Page tokens made from a long-lived user token don't expire.
    ig: p.instagram_business_account ? { id: p.instagram_business_account.id, username: p.instagram_business_account.username } : null,
  }));
  if (!pages.length) {
    throw new PlatformError('Facebook connected, but no Pages came back. Make sure you ticked your Page (and its Instagram) on the permissions screen.');
  }
  const selected = pages.find((p) => p.ig) || pages[0];
  return { userId: me.id, userName: me.name, userToken, pages, selectedPageId: selected.id };
}

function selectedPage(account) {
  const page = account?.pages?.find((p) => p.id === account.selectedPageId);
  if (!page) throw new PlatformError('Facebook is not connected. Connect it on the Accounts tab.');
  return page;
}

// ---------- Instagram Reels ----------
async function publishInstagram({ account, media, thumb, caption, options = {}, log }) {
  const page = selectedPage(account);
  if (!page.ig) throw new PlatformError(`The Page "${page.name}" has no Instagram professional account linked.`);
  const token = page.token;
  const auth = { Authorization: `Bearer ${token}` };

  log('Creating Instagram upload');
  const container = await http(graph(`${page.ig.id}/media`), {
    method: 'POST', headers: auth,
    json: {
      media_type: 'REELS',
      upload_type: 'resumable',
      caption: caption || '',
      share_to_feed: options.shareToFeed !== false,
      // A custom cover image wins over a cover frame.
      ...(thumb?.isPublic ? { cover_url: thumb.publicUrl } : options.coverMs ? { thumb_offset: Number(options.coverMs) } : {}),
    },
  });

  log('Uploading video to Instagram');
  const size = fs.statSync(media.path).size;
  await http(`${m.ruploadBase}/ig-api-upload/${m.version}/${container.id}`, {
    method: 'POST',
    headers: { Authorization: `OAuth ${token}`, offset: '0', file_size: String(size), 'Content-Length': String(size), 'Content-Type': 'application/octet-stream' },
    body: fileStream(media.path),
  });

  log('Waiting for Instagram to process the video');
  const deadline = Date.now() + config.pollTimeoutMs;
  for (;;) {
    const st = await http(graph(container.id), { headers: auth, query: { fields: 'status_code,status' } });
    if (st.status_code === 'FINISHED') break;
    if (st.status_code === 'ERROR' || st.status_code === 'EXPIRED') {
      throw new PlatformError(`Instagram couldn't process the video: ${st.status || st.status_code}`);
    }
    if (Date.now() > deadline) throw new PlatformError('Instagram took too long to process the video. Try again.', { retryable: true });
    await sleep(config.pollMs);
  }

  log('Publishing on Instagram');
  const pub = await http(graph(`${page.ig.id}/media_publish`), { method: 'POST', headers: auth, form: { creation_id: container.id } });
  let url = null;
  try {
    const info = await http(graph(pub.id), { headers: auth, query: { fields: 'permalink' } });
    url = info.permalink || null;
  } catch { /* the post is live; the link is a nice-to-have */ }
  const note = thumb && !thumb.isPublic ? 'Custom cover skipped: Instagram can only fetch covers when the app is online (not on localhost).' : null;
  return { remoteId: pub.id, url, note };
}

// ---------- Facebook Page Reels ----------
async function publishFacebook({ account, media, thumb, caption, options = {}, log }) {
  const page = selectedPage(account);
  const token = page.token;

  log('Starting Facebook upload');
  const start = await http(graph(`${page.id}/video_reels`), { method: 'POST', json: { upload_phase: 'start', access_token: token } });
  const videoId = start.video_id;

  log('Uploading video to Facebook');
  const size = fs.statSync(media.path).size;
  await http(`${m.ruploadBase}/video-upload/${m.version}/${videoId}`, {
    method: 'POST',
    headers: { Authorization: `OAuth ${token}`, offset: '0', file_size: String(size), 'Content-Length': String(size), 'Content-Type': 'application/octet-stream' },
    body: fileStream(media.path),
  });

  let note = null;
  if (thumb) {
    log('Adding your thumbnail on Facebook');
    try {
      const fd = new FormData();
      fd.set('access_token', token);
      fd.set('is_preferred', 'true');
      fd.set('source', new Blob([fs.readFileSync(thumb.path)], { type: thumb.mime }), thumb.filename);
      await http(graph(`${videoId}/thumbnails`), { method: 'POST', body: fd });
    } catch (e) {
      note = `Posted, but Facebook didn't take the custom thumbnail (${e.message}). You can set it on the Reel in Facebook.`;
    }
  }

  log('Publishing on Facebook');
  await http(graph(`${page.id}/video_reels`), {
    method: 'POST',
    form: {
      access_token: token, video_id: videoId, upload_phase: 'finish', video_state: 'PUBLISHED',
      description: caption || '', ...(options.title ? { title: options.title } : {}),
    },
  });

  // Watch for processing errors (copyright, bad format) for a little while.
  const deadline = Date.now() + config.pollTimeoutMs;
  for (;;) {
    const st = await http(graph(videoId), { query: { fields: 'status', access_token: token } });
    const s = st.status || {};
    if (['error', 'upload_failed', 'expired'].includes(s.video_status)) {
      const why = s.processing_phase?.error?.message || s.publishing_phase?.error?.message || s.video_status;
      throw new PlatformError(`Facebook rejected the video: ${why}`);
    }
    if (s.video_status === 'ready' || s.publishing_phase?.status === 'complete') break;
    if (Date.now() > deadline) break; // it was accepted; Facebook just hasn't finished processing yet
    await sleep(config.pollMs);
  }
  return { remoteId: videoId, url: `https://www.facebook.com/reel/${videoId}`, note };
}

module.exports = { authUrl, handleCallback, publishInstagram, publishFacebook, SCOPES };
