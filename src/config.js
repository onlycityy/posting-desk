// All settings come from environment variables (or a .env file next to package.json).
const fs = require('node:fs');
const path = require('node:path');

const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}

const env = (k, d = '') => (process.env[k] ?? d).trim();
const port = Number(env('PORT', '3000'));

const config = {
  port,
  baseUrl: env('BASE_URL', `http://localhost:${port}`).replace(/\/$/, ''),
  dataDir: path.resolve(env('DATA_DIR', path.join(__dirname, '..', 'data'))),
  appPassword: env('APP_PASSWORD'),
  sessionSecret: env('SESSION_SECRET'),
  timezone: env('TZ_LABEL', ''),

  meta: {
    appId: env('META_APP_ID'),
    appSecret: env('META_APP_SECRET'),
    version: env('META_API_VERSION', 'v27.0'),
    graphBase: env('META_GRAPH_BASE', 'https://graph.facebook.com'),
    ruploadBase: env('META_RUPLOAD_BASE', 'https://rupload.facebook.com'),
    dialogBase: env('META_DIALOG_BASE', 'https://www.facebook.com'),
  },
  tiktok: {
    clientKey: env('TIKTOK_CLIENT_KEY'),
    clientSecret: env('TIKTOK_CLIENT_SECRET'),
    apiBase: env('TIKTOK_API_BASE', 'https://open.tiktokapis.com'),
    authBase: env('TIKTOK_AUTH_BASE', 'https://www.tiktok.com'),
  },
  google: {
    clientId: env('GOOGLE_CLIENT_ID'),
    clientSecret: env('GOOGLE_CLIENT_SECRET'),
    apiBase: env('GOOGLE_API_BASE', 'https://www.googleapis.com'),
    tokenUrl: env('GOOGLE_TOKEN_URL', 'https://oauth2.googleapis.com/token'),
    authUrl: env('GOOGLE_AUTH_URL', 'https://accounts.google.com/o/oauth2/v2/auth'),
  },
  // How often the scheduler checks for due posts, and how long to wait between platform status checks.
  // Delete a video file this many days after every platform has posted it (0 = keep forever).
  mediaKeepDays: Number(env('MEDIA_KEEP_DAYS', '7')),
  tickMs: Number(env('TICK_MS', '20000')),
  pollMs: Number(env('POLL_MS', '5000')),
  pollTimeoutMs: Number(env('POLL_TIMEOUT_MS', String(10 * 60 * 1000))),
};

config.configured = {
  meta: !!(config.meta.appId && config.meta.appSecret),
  tiktok: !!(config.tiktok.clientKey && config.tiktok.clientSecret),
  youtube: !!(config.google.clientId && config.google.clientSecret),
};

module.exports = config;
