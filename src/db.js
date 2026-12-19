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
for (const [table, col, type] of [['media', 'public_token', 'TEXT'], ['posts', 'thumb_id', 'TEXT']]) {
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

function getAccount(platform) {
  const row = db.prepare('SELECT data, connected_at FROM accounts WHERE platform = ?').get(platform);
  return row ? { ...JSON.parse(row.data), connectedAt: row.connected_at } : null;
}
function saveAccount(platform, data) {
  const { connectedAt, ...rest } = data;
  db.prepare(`INSERT INTO accounts (platform, data, connected_at) VALUES (?, ?, ?)
    ON CONFLICT(platform) DO UPDATE SET data = excluded.data`).run(platform, JSON.stringify(rest), connectedAt || now());
}
function removeAccount(platform) {
  db.prepare('DELETE FROM accounts WHERE platform = ?').run(platform);
}

function hydrateTarget(t) {
  return { ...t, options: t.options ? JSON.parse(t.options) : {} };
}
function getPost(postId) {
  const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(postId);
  if (!post) return null;
  post.targets = db.prepare('SELECT * FROM targets WHERE post_id = ? ORDER BY platform').all(postId).map(hydrateTarget);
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

module.exports = { db, now, id, setting, getAccount, saveAccount, removeAccount, getPost, listPosts, refreshPostStatus };
