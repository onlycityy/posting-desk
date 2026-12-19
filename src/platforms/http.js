const fs = require('node:fs');

class PlatformError extends Error {
  constructor(message, { status, body, retryable } = {}) {
    super(message);
    this.status = status;
    this.body = body;
    this.retryable = !!retryable;
  }
}

// fetch wrapper: parses JSON, turns API errors into readable messages.
async function http(url, { method = 'GET', headers = {}, json, form, body, query, duplex, raw } = {}) {
  const u = new URL(url);
  if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
  const opts = { method, headers: { ...headers } };
  if (json !== undefined) {
    opts.body = JSON.stringify(json);
    opts.headers['Content-Type'] = opts.headers['Content-Type'] || 'application/json; charset=UTF-8';
  } else if (form !== undefined) {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(form)) if (v !== undefined && v !== null) p.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    opts.body = p;
  } else if (body !== undefined) {
    opts.body = body;
    if (duplex || (body && typeof body[Symbol.asyncIterator] === 'function')) opts.duplex = 'half';
  }
  let res;
  try {
    res = await fetch(u, opts);
  } catch (e) {
    throw new PlatformError(`Network error reaching ${u.host}: ${e.cause?.message || e.message}`, { retryable: true });
  }
  if (raw) return res;
  const text = await res.text();
  let data;
  // Keep large IDs (TikTok post IDs are 64-bit) exact instead of rounding them.
  const reviver = (k, v, ctx) => (typeof v === 'number' && !Number.isSafeInteger(v) && Number.isInteger(v) && ctx?.source ? ctx.source : v);
  try { data = text ? JSON.parse(text, reviver) : {}; } catch { data = { raw: text }; }
  if (!res.ok) {
    const msg = data?.error?.error_user_msg || data?.error?.message || data?.error_description
      || (typeof data?.error === 'string' ? data.error : null) || data?.message || text.slice(0, 300) || res.statusText;
    throw new PlatformError(`${u.host} ${res.status}: ${msg}`, { status: res.status, body: data, retryable: res.status >= 500 || res.status === 429 });
  }
  return data;
}

function fileStream(path, start, end) {
  return fs.createReadStream(path, start !== undefined ? { start, end } : undefined);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { http, PlatformError, fileStream, sleep };
