const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
process.removeAllListeners('warning'); // hide node:sqlite "experimental" notice
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

fs.mkdirSync(path.join(config.dataDir, 'uploads'), { recursive: true });
const db = new DatabaseSync(path.join(config.dataDir, 'scheduler.db'));

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS accounts (
  platform TEXT PRIMARY KEY,         -- meta | tiktok | youtube
  data TEXT NOT NULL,                -- JSON: tokens and account names
  connected_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,            -- meta | tiktok | youtube
  external_id TEXT NOT NULL,         -- Facebook user id, TikTok open_id, YouTube channel id
  name TEXT,
  data TEXT NOT NULL,                -- JSON: tokens (and Pages for Meta)
  connected_at TEXT NOT NULL,
  UNIQUE (provider, external_id)
);
CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  original_name TEXT,
  mime TEXT,
  size INTEGER,
  created_at TEXT NOT NULL,
  deleted_at TEXT,                   -- file removed to save space after posting
  public_token TEXT                  -- for thumbnails: lets Instagram fetch the image
);
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  media_id TEXT REFERENCES media(id),
  thumb_id TEXT REFERENCES media(id),-- optional custom thumbnail image
  scheduled_at TEXT,                 -- ISO UTC; NULL = draft
  status TEXT NOT NULL,              -- draft | scheduled | publishing | done | partial | failed
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS targets (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,            -- instagram | facebook | tiktok | youtube
  account_key TEXT,                  -- which account, e.g. instagram:1784..., tiktok:<connection id>
  caption TEXT,
  options TEXT,                      -- JSON
  status TEXT NOT NULL,              -- pending | publishing | published | failed
  remote_id TEXT,
  remote_url TEXT,
  error TEXT,
  note TEXT,                         -- info from the platform (e.g. 'sent to inbox')
  attempts INTEGER NOT NULL DEFAULT 0,
  published_at TEXT
);
CREATE INDEX IF NOT EXISTS posts_due ON posts(status, scheduled_at);
`);

// Upgrades for databases made by earlier versions.
for (const [table, col, type] of [['media', 'public_token', 'TEXT'], ['posts', 'thumb_id', 'TEXT'], ['targets', 'account_key', 'TEXT']]) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
}

const now = () => new Date().toISOString();
const id = () => crypto.randomBytes(9).toString('base64url');

function setting(key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  if (row) return row.value;
  if (fallback === undefined) return null;
  const v = typeof fallback === 'function' ? fallback() : fallback;
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, v);
  return v;
}

// ---------- connected accounts ----------
function listConnections(provider) {
  const rows = provider
    ? db.prepare('SELECT * FROM connections WHERE provider = ? ORDER BY connected_at').all(provider)
    : db.prepare('SELECT * FROM connections ORDER BY provider, connected_at').all();
  return rows.map((r) => ({ ...r, data: JSON.parse(r.data) }));
}
function getConnection(connId) {
  const r = db.prepare('SELECT * FROM connections WHERE id = ?').get(connId);
  return r ? { ...r, data: JSON.parse(r.data) } : null;
}
// Insert or update (reconnecting the same account refreshes it instead of adding a duplicate).
function upsertConnection(provider, externalId, name, data) {
  const existing = db.prepare('SELECT id FROM connections WHERE provider = ? AND external_id = ?').get(provider, String(externalId));
  if (existing) {
    db.prepare('UPDATE connections SET name = ?, data = ?, connected_at = ? WHERE id = ?').run(name, JSON.stringify(data), now(), existing.id);
    return existing.id;
  }
  const cid = id();
  db.prepare('INSERT INTO connections (id, provider, external_id, name, data, connected_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(cid, provider, String(externalId), name, JSON.stringify(data), now());
  return cid;
}
function saveConnectionData(connId, data) {
  db.prepare('UPDATE connections SET data = ? WHERE id = ?').run(JSON.stringify(data), connId);
}
function removeConnection(connId) {
  db.prepare('DELETE FROM connections WHERE id = ?').run(connId);
}

// Every place a post can go: one per Instagram account, Facebook Page, TikTok account and YouTube channel.
function listDestinations() {
  const out = [];
  const seen = new Set();
  for (const c of listConnections()) {
    if (c.provider === 'meta') {
      for (const p of c.data.pages || []) {
        if (p.ig && !seen.has(`instagram:${p.ig.id}`)) {
          seen.add(`instagram:${p.ig.id}`);
          out.push({ key: `instagram:${p.ig.id}`, platform: 'instagram', label: `@${p.ig.username}`, connectionId: c.id, pageId: p.id });
        }
        if (!seen.has(`facebook:${p.id}`)) {
          seen.add(`facebook:${p.id}`);
          out.push({ key: `facebook:${p.id}`, platform: 'facebook', label: p.name, connectionId: c.id, pageId: p.id });
        }
      }
    } else {
      const platform = c.provider;
      out.push({ key: `${platform}:${c.id}`, platform, label: c.name || platform, connectionId: c.id });
    }
  }
  return out;
}
function findDestination(key) {
  return listDestinations().find((d) => d.key === key) || null;
}

function hydrateTarget(t) {
  return { ...t, options: t.options ? JSON.parse(t.options) : {} };
}
function getPost(postId) {
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
  if (!post) return null;
  const labels = new Map(listDestinations().map((d) => [d.key, d.label]));
  post.targets = db.prepare('SELECT * FROM targets WHERE post_id = ? ORDER BY platform, account_key').all(postId).map(hydrateTarget)
    .map((t) => ({ ...t, account_label: (t.account_key && labels.get(t.account_key)) || null }));
  post.media = post.media_id ? db.prepare('SELECT * FROM media WHERE id = ?').get(post.media_id) : null;
  post.thumb = post.thumb_id ? db.prepare('SELECT id, original_name, mime, size, deleted_at FROM media WHERE id = ?').get(post.thumb_id) : null;
  if (post.media) delete post.media.public_token;
  return post;
}
function listPosts({ from, to } = {}) {
  let rows;
  if (from && to) {
    rows = db.prepare(`SELECT id FROM posts WHERE (scheduled_at >= ? AND scheduled_at < ?) OR scheduled_at IS NULL
      ORDER BY COALESCE(scheduled_at, created_at)`).all(from, to);
  } else {
    rows = db.prepare('SELECT id FROM posts ORDER BY COALESCE(scheduled_at, created_at) DESC LIMIT 500').all();
  }
  return rows.map((r) => getPost(r.id));
}

// Work out a post's overall status from its platform targets.
function refreshPostStatus(postId) {
  const post = db.prepare('SELECT status, scheduled_at FROM posts WHERE id = ?').get(postId);
  if (!post) return;
  const ts = db.prepare('SELECT status FROM targets WHERE post_id = ?').all(postId).map((t) => t.status);
  let status = post.status;
  if (ts.some((s) => s === 'publishing')) status = 'publishing';
  else if (ts.length && ts.every((s) => s === 'published')) status = 'done';
  else if (ts.some((s) => s === 'published') && ts.some((s) => s === 'failed')) status = 'partial';
  else if (ts.length && ts.every((s) => s === 'failed')) status = 'failed';
  else if (ts.some((s) => s === 'failed')) status = 'partial';
  else if (ts.every((s) => s === 'pending')) status = post.scheduled_at ? 'scheduled' : 'draft';
  db.prepare('UPDATE posts SET status = ?, updated_at = ? WHERE id = ?').run(status, now(), postId);
  return status;
}

module.exports = { db, now, id, setting, listConnections, getConnection, upsertConnection, saveConnectionData, removeConnection, listDestinations, findDestination, getPost, listPosts, refreshPostStatus };
