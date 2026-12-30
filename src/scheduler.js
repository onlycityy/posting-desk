// Checks for due posts and publishes each platform target.
const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');
require('./studio'); // makes the ideas table the clean-up below checks
const { db, now, getConnection, saveConnectionData, listDestinations, getPost, refreshPostStatus } = require('./db');
const meta = require('./platforms/meta');
const tiktok = require('./platforms/tiktok');
const youtube = require('./platforms/youtube');

const PUBLISHERS = {
  instagram: meta.publishInstagram,
  facebook: meta.publishFacebook,
  tiktok: tiktok.publish,
  youtube: youtube.publish,
};

const running = new Set();
let timer = null;
const listeners = new Set();
const emit = (evt) => { for (const fn of listeners) { try { fn(evt); } catch { /* ignore */ } } };

async function publishTarget(post, target) {
  const platform = target.platform;
  const log = (msg) => {
    db.prepare('UPDATE targets SET note = ? WHERE id = ?').run(msg, target.id);
    emit({ type: 'progress', postId: post.id, targetId: target.id, platform, message: msg });
  };
  db.prepare("UPDATE targets SET status = 'publishing', error = NULL, note = NULL, attempts = attempts + 1 WHERE id = ?").run(target.id);
  refreshPostStatus(post.id);
  try {
    if (!post.media) throw new Error('This post has no video attached.');
    if (post.media.deleted_at) throw new Error('The video was already removed to save space. Upload it again in a new post.');
    // Older posts saved before multiple accounts have no account_key: use the first account for that platform.
    const dest = listDestinations().find((d) => (target.account_key ? d.key === target.account_key : d.platform === platform));
    if (!dest) throw new Error('That account is no longer connected. Reconnect it on the Accounts tab, then press Retry.');
    const conn = getConnection(dest.connectionId);
    const page = dest.pageId ? conn.data.pages.find((p) => p.id === dest.pageId) : null;
    const media = { ...post.media, path: path.join(config.dataDir, 'uploads', post.media.filename) };
    let thumb = null;
    if (post.thumb_id) {
      const t = db.prepare('SELECT * FROM media WHERE id = ? AND deleted_at IS NULL').get(post.thumb_id);
      if (t) {
        thumb = { ...t, path: path.join(config.dataDir, 'uploads', t.filename), publicUrl: `${config.baseUrl}/cover/${t.public_token}` };
        thumb.isPublic = !/^http:\/\/(localhost|127\.0\.0\.1)/.test(config.baseUrl);
      }
    }
    const result = await PUBLISHERS[platform]({
      page,
      account: conn.data,
      saveAccount: (a) => saveConnectionData(conn.id, a),
      media,
      thumb,
      caption: target.caption,
      options: target.options || {},
      log,
    });
    db.prepare(`UPDATE targets SET status = 'published', remote_id = ?, remote_url = ?, note = ?, error = NULL, published_at = ? WHERE id = ?`)
      .run(result.remoteId || null, result.url || null, result.note || null, now(), target.id);
    console.log(`[publish] ${platform} ok for post ${post.id}: ${result.url || result.remoteId}`);
  } catch (e) {
    console.error(`[publish] ${platform} failed for post ${post.id}: ${e.message}`);
    db.prepare("UPDATE targets SET status = 'failed', error = ?, note = NULL WHERE id = ?").run(e.message, target.id);
  }
  refreshPostStatus(post.id);
  emit({ type: 'target', postId: post.id, targetId: target.id });
}

async function publishPost(postId, { onlyTargetId } = {}) {
  if (running.has(postId)) return;
  running.add(postId);
  try {
    const post = getPost(postId);
    if (!post) return;
    const todo = post.targets.filter((t) => (onlyTargetId ? t.id === onlyTargetId : t.status === 'pending' || t.status === 'failed'));
    // Platforms upload in parallel; each one is independent.
    await Promise.all(todo.map((t) => publishTarget(post, t)));
  } finally {
    running.delete(postId);
  }
}

// Free disk space: remove video files once every post using them is fully posted and old enough.
function cleanupMedia() {
  if (!config.mediaKeepDays) return;
  const cutoff = new Date(Date.now() - config.mediaKeepDays * 86400000).toISOString();
  const rows = db.prepare(`SELECT m.id, m.filename FROM media m WHERE m.deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM posts p WHERE p.media_id = m.id)
    AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.media_id = m.id AND p.status != 'done')
    AND NOT EXISTS (SELECT 1 FROM posts p JOIN targets t ON t.post_id = p.id WHERE p.media_id = m.id AND (t.published_at IS NULL OR t.published_at > ?))`).all(cutoff);
  for (const r of rows) {
    const thumbs = db.prepare(`SELECT m.id, m.filename FROM media m JOIN posts p ON p.thumb_id = m.id
      WHERE p.media_id = ? AND m.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM ideas i WHERE i.cover_id = m.id)`).all(r.id);
    for (const f of [r, ...thumbs]) {
      fs.rm(path.join(config.dataDir, 'uploads', f.filename), { force: true }, () => {});
      db.prepare('UPDATE media SET deleted_at = ? WHERE id = ?').run(now(), f.id);
    }
  }
}

async function tick() {
  try { cleanupMedia(); } catch (e) { console.error('[cleanup]', e.message); }
  const due = db.prepare(`SELECT id FROM posts WHERE status = 'scheduled' AND scheduled_at IS NOT NULL AND scheduled_at <= ?`).all(now());
  for (const { id } of due) {
    // Mark first so a slow upload is never started twice.
    db.prepare("UPDATE posts SET status = 'publishing', updated_at = ? WHERE id = ?").run(now(), id);
    publishPost(id).catch((e) => console.error('[scheduler]', e));
  }
  return due.length;
}

function start() {
  // A restart in the middle of an upload: don't silently re-post; flag it so you can retry.
  const stuck = db.prepare("SELECT id, post_id FROM targets WHERE status = 'publishing'").all();
  for (const t of stuck) {
    db.prepare("UPDATE targets SET status = 'failed', error = ? WHERE id = ?")
      .run('The app restarted while this was posting. Check the platform, then press Retry if it is not there.', t.id);
    refreshPostStatus(t.post_id);
  }
  const stuckPosts = db.prepare("SELECT id FROM posts WHERE status = 'publishing'").all();
  for (const p of stuckPosts) refreshPostStatus(p.id);
  timer = setInterval(() => tick().catch((e) => console.error('[scheduler]', e)), config.tickMs);
  tick().catch((e) => console.error('[scheduler]', e));
}

function stop() { if (timer) clearInterval(timer); timer = null; }
function onEvent(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const isRunning = (postId) => running.has(postId);

module.exports = { start, stop, tick, cleanupMedia, publishPost, onEvent, isRunning };
