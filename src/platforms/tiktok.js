// TikTok Content Posting API: Direct Post, or send to the TikTok inbox to finish in the app.
const fs = require('node:fs');
const config = require('../config');
const { http, PlatformError, fileStream, sleep } = require('./http');

const t = config.tiktok;
const api = (p) => `${t.apiBase}${p}`;
const SCOPES = ['user.info.basic', 'video.publish', 'video.upload'];

function authUrl(state, redirectUri) {
  const u = new URL(`${t.authBase}/v2/auth/authorize/`);
  u.searchParams.set('client_key', t.clientKey);
  u.searchParams.set('scope', SCOPES.join(','));
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('redirect_uri', redirectUri);
  u.searchParams.set('state', state);
  u.searchParams.set('disable_auto_auth', '1'); // always show the account picker, so a second account can be added
  return u.toString();
}

function tokenFields(tok) {
  if (tok.error && tok.error !== 'ok' && !tok.access_token) {
    throw new PlatformError(`TikTok sign-in failed: ${tok.error_description || tok.error}`);
  }
  return {
    openId: tok.open_id,
    accessToken: tok.access_token,
    refreshToken: tok.refresh_token,
    expiresAt: Date.now() + (tok.expires_in || 86400) * 1000,
    refreshExpiresAt: Date.now() + (tok.refresh_expires_in || 31536000) * 1000,
    scope: tok.scope,
  };
}

async function handleCallback(code, redirectUri) {
  const tok = await http(api('/v2/oauth/token/'), {
    method: 'POST',
    form: { client_key: t.clientKey, client_secret: t.clientSecret, code, grant_type: 'authorization_code', redirect_uri: redirectUri },
  });
  const acct = tokenFields(tok);
  try {
    const info = await http(api('/v2/user/info/'), {
      headers: { Authorization: `Bearer ${acct.accessToken}` }, query: { fields: 'open_id,display_name' },
    });
    acct.displayName = info.data?.user?.display_name;
  } catch { /* name is optional */ }
  return { externalId: acct.openId, name: acct.displayName || 'TikTok account', data: acct };
}

// Returns a fresh access token, refreshing it if needed. Calls save() with the updated account.
async function ensureToken(account, save) {
  if (!account?.accessToken) throw new PlatformError('TikTok is not connected. Connect it on the Accounts tab.');
  if (account.expiresAt > Date.now() + 5 * 60 * 1000) return account.accessToken;
  if (account.refreshExpiresAt && account.refreshExpiresAt < Date.now()) {
    throw new PlatformError('Your TikTok sign-in expired. Reconnect TikTok on the Accounts tab.');
  }
  const tok = await http(api('/v2/oauth/token/'), {
    method: 'POST',
    form: { client_key: t.clientKey, client_secret: t.clientSecret, grant_type: 'refresh_token', refresh_token: account.refreshToken },
  });
  Object.assign(account, tokenFields(tok));
  save(account);
  return account.accessToken;
}

function check(res, what) {
  if (res?.error && res.error.code && res.error.code !== 'ok') {
    throw new PlatformError(`TikTok ${what} failed: ${res.error.message || res.error.code} (${res.error.code})`);
  }
  return res.data || {};
}

async function creatorInfo(account, save) {
  const token = await ensureToken(account, save);
  const res = await http(api('/v2/post/publish/creator_info/query/'), {
    method: 'POST', headers: { Authorization: `Bearer ${token}` }, json: {},
  });
  return check(res, 'creator info');
}

function chunkPlan(size) {
  const MB = 1024 * 1024;
  if (size <= 64 * MB) return { chunkSize: size, count: 1 };
  const chunkSize = 10 * MB;
  return { chunkSize, count: Math.floor(size / chunkSize) };
}

async function uploadChunks(uploadUrl, path, size, plan, mime) {
  for (let i = 0; i < plan.count; i++) {
    const start = i * plan.chunkSize;
    const end = i === plan.count - 1 ? size - 1 : start + plan.chunkSize - 1;
    const res = await http(uploadUrl, {
      method: 'PUT', raw: true,
      headers: {
        'Content-Type': mime || 'video/mp4',
        'Content-Length': String(end - start + 1),
        'Content-Range': `bytes ${start}-${end}/${size}`,
      },
      body: fileStream(path, start, end),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new PlatformError(`TikTok upload failed on part ${i + 1}/${plan.count}: ${res.status} ${txt.slice(0, 200)}`, { retryable: res.status >= 500 });
    }
  }
}

async function publish({ account, saveAccount, media, caption, options = {}, log }) {
  const token = await ensureToken(account, saveAccount);
  const auth = { Authorization: `Bearer ${token}` };
  const size = fs.statSync(media.path).size;
  const plan = chunkPlan(size);
  const source_info = { source: 'FILE_UPLOAD', video_size: size, chunk_size: plan.chunkSize, total_chunk_count: plan.count };
  const mode = options.mode === 'inbox' ? 'inbox' : 'direct';

  let init;
  let username = null;
  if (mode === 'inbox') {
    log('Starting TikTok upload (to your TikTok inbox)');
    init = check(await http(api('/v2/post/publish/inbox/video/init/'), { method: 'POST', headers: auth, json: { source_info } }), 'upload start');
  } else {
    const info = await creatorInfo(account, saveAccount);
    username = info.creator_username || null;
    const allowed = info.privacy_level_options || [];
    if (!options.privacy) throw new PlatformError('Pick who can see this TikTok before it can post.');
    if (allowed.length && !allowed.includes(options.privacy)) {
      throw new PlatformError(`TikTok won't allow "${options.privacy}" for this account right now. Allowed: ${allowed.join(', ')}.`);
    }
    log('Starting TikTok post');
    init = check(await http(api('/v2/post/publish/video/init/'), {
      method: 'POST', headers: auth,
      json: {
        post_info: {
          title: caption || '',
          privacy_level: options.privacy,
          disable_comment: !!options.disableComment || !!info.comment_disabled,
          disable_duet: !!options.disableDuet || !!info.duet_disabled,
          disable_stitch: !!options.disableStitch || !!info.stitch_disabled,
          brand_content_toggle: !!options.brandedContent,
          brand_organic_toggle: !!options.yourBrand,
          is_aigc: !!options.aiGenerated,
          ...(options.coverMs ? { video_cover_timestamp_ms: Number(options.coverMs) } : {}),
        },
        source_info,
      },
    }), 'post start');
  }

  log('Uploading video to TikTok');
  await uploadChunks(init.upload_url, media.path, size, plan, media.mime);

  log('Waiting for TikTok to process the video');
  const deadline = Date.now() + config.pollTimeoutMs;
  for (;;) {
    const st = check(await http(api('/v2/post/publish/status/fetch/'), { method: 'POST', headers: auth, json: { publish_id: init.publish_id } }), 'status check');
    if (st.status === 'FAILED') throw new PlatformError(`TikTok couldn't post the video: ${st.fail_reason || 'unknown reason'}`);
    if (st.status === 'SEND_TO_USER_INBOX') {
      return { remoteId: init.publish_id, url: null, note: 'Sent to your TikTok inbox. Open TikTok to finish posting.' };
    }
    if (st.status === 'PUBLISH_COMPLETE') {
      const postId = (st.publicaly_available_post_id || st.publicly_available_post_id || [])[0];
      const url = postId && username ? `https://www.tiktok.com/@${username}/video/${postId}` : null;
      return { remoteId: postId ? String(postId) : init.publish_id, url, note: postId ? null : 'Posted (visible only to you until TikTok approves your app).' };
    }
    if (Date.now() > deadline) {
      return { remoteId: init.publish_id, url: null, note: 'TikTok accepted the video and is still processing it.' };
    }
    await sleep(config.pollMs);
  }
}

module.exports = { authUrl, handleCallback, publish, creatorInfo, SCOPES };
