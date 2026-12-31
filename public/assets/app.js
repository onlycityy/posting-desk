/* Scheduling, accounts and navigation. The planning and money pages are in studio.js, which loads first. Plain JS, no build step. */
const PLATFORMS = [
  { key: 'instagram', name: 'Instagram', acct: 'meta', limit: 2200 },
  { key: 'facebook', name: 'Facebook', acct: 'meta', limit: 63206 },
  { key: 'tiktok', name: 'TikTok', acct: 'tiktok', limit: 2200 },
  { key: 'youtube', name: 'YouTube', acct: 'youtube', limit: 5000 },
];
const PNAME = Object.fromEntries(PLATFORMS.map((p) => [p.key, p.name]));
const TT_PRIVACY = {
  PUBLIC_TO_EVERYONE: 'Everyone',
  MUTUAL_FOLLOW_FRIENDS: 'Friends',
  FOLLOWER_OF_CREATOR: 'Followers',
  SELF_ONLY: 'Only me',
};

const $ = (s) => document.querySelector(s);
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'value') n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k !== null && k !== undefined && k !== false) n.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return n;
}
async function api(url, opts = {}) {
  const r = await fetch(url, {
    ...opts,
    headers: opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body && !(opts.body instanceof FormData) ? JSON.stringify(opts.body) : opts.body,
  });
  if (r.status === 401) { location.href = '/login'; throw new Error('Please log in.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `Something went wrong (${r.status}).`);
  return d;
}
function toast(msg) {
  const t = el('div', { class: 'toast' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 3200);
}
function flash(msg, kind = 'info') {
  const f = $('#flash');
  f.replaceChildren(el('div', { class: `notice ${kind}` }, msg));
  setTimeout(() => f.replaceChildren(), 9000);
}
const fmtTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const fmtDateTime = (iso) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const pad = (n) => String(n).padStart(2, '0');
const toLocalInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const STATUS_LABEL = { draft: 'Draft', scheduled: 'Scheduled', publishing: 'Posting…', done: 'Posted', partial: 'Needs attention', failed: 'Failed' };
const firstCaption = (p) => (p.targets.find((t) => t.caption)?.caption || p.note || '(no caption)').split('\n')[0];

const state = { view: 'calendar', month: new Date(), accounts: null, posts: [], allPosts: [], pollTimer: null };
state.month.setDate(1);

// ---------- navigation ----------
const VIEWS = [...Object.keys(STUDIO_VIEWS), 'calendar', 'queue', 'accounts'];
function show(view) {
  state.view = view;
  for (const b of document.querySelectorAll('nav.tabs button')) b.classList.toggle('active', b.dataset.view === view);
  for (const v of VIEWS) $(`#view-${v}`).classList.toggle('hidden', v !== view);
  if (view === 'calendar') loadCalendar();
  if (view === 'queue') loadQueue();
  if (view === 'accounts') loadAccounts();
  if (STUDIO_VIEWS[view]) loadStudioView(view);
}
function go(view) { history.replaceState(null, '', `#${view}`); window.scrollTo(0, 0); show(view); }
document.querySelectorAll('nav.tabs button').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));
$('#logout').addEventListener('click', async () => { await api('/api/logout', { method: 'POST' }); location.href = '/login'; });
$('#newPost').addEventListener('click', () => openComposer());

// ---------- calendar ----------
async function loadCalendar() {
  const m = state.month;
  $('#calTitle').textContent = m.toLocaleDateString([], { month: 'long', year: 'numeric' });
  const start = new Date(m); start.setDate(1 - ((start.getDay() + 6) % 7)); // weeks start Monday
  const end = new Date(start); end.setDate(start.getDate() + 42);
  const [posts] = await Promise.all([api(`/api/posts?from=${start.toISOString()}&to=${end.toISOString()}`), loadStudio()]);
  state.posts = posts;
  const grid = $('#calGrid');
  grid.replaceChildren(...['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => el('div', { class: 'cal-dow mono' }, d)));
  const todayKey = new Date().toDateString();
  for (let i = 0; i < 42; i++) {
    const day = new Date(start); day.setDate(start.getDate() + i);
    const dayPosts = posts.filter((p) => p.scheduled_at && new Date(p.scheduled_at).toDateString() === day.toDateString())
      .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
    const cell = el('div', {
      class: `cal-day${day.getMonth() !== m.getMonth() ? ' other' : ''}${day.toDateString() === todayKey ? ' today' : ''}`,
      onclick: () => {
        const at = new Date(day); at.setHours(12, 0, 0, 0);
        if (at < new Date()) { at.setTime(Date.now() + 60 * 60 * 1000); at.setMinutes(0, 0, 0); }
        openComposer(null, at);
      },
    }, el('span', { class: 'num' }, day.getDate()));
    for (const p of dayPosts) {
      cell.append(el('div', {
        class: `chip ${p.status}`, title: `${STATUS_LABEL[p.status]}: ${firstCaption(p)}`,
        onclick: (e) => { e.stopPropagation(); openComposer(p.id); },
      },
      el('span', { class: 't' }, fmtTime(p.scheduled_at)),
      el('span', { class: 'dots' }, p.targets.map((t) => el('span', { class: `dot ${t.platform}` }))),
      el('span', { class: 'cap-text' }, firstCaption(p))));
    }
    for (const i of plannedIdeas(dayOf(day))) {
      const b = brandOf(i.brand_id);
      cell.append(el('div', {
        class: 'chip planned', style: b ? `border-left-color:${b.color}` : null, title: `Planned: ${i.title}`,
        onclick: (e) => { e.stopPropagation(); editIdea(i); },
      }, el('span', { class: 'cap-text' }, i.title)));
    }
    grid.append(cell);
  }
  const drafts = posts.filter((p) => !p.scheduled_at);
  $('#draftList').replaceChildren(...(drafts.length ? drafts.map(postRow) : [el('p', { class: 'sub' }, 'No drafts. Save a post without a time and it lands here.')]));
  schedulePoll(posts);
}
$('#prevM').addEventListener('click', () => { state.month.setMonth(state.month.getMonth() - 1); loadCalendar(); });
$('#nextM').addEventListener('click', () => { state.month.setMonth(state.month.getMonth() + 1); loadCalendar(); });
$('#todayM').addEventListener('click', () => { state.month = new Date(); state.month.setDate(1); loadCalendar(); });

// ---------- queue ----------
function postRow(p) {
  const thumb = p.media && !p.media.deleted_at ? el('video', { class: 'thumb', src: `/media/${p.media.id}#t=0.5`, muted: true, preload: 'metadata' }) : el('div', { class: 'thumb' });
  return el('div', { class: 'row', onclick: () => openComposer(p.id) },
    thumb,
    el('div', {},
      el('div', { class: 'mono' }, p.scheduled_at ? fmtDateTime(p.scheduled_at) : 'Draft'),
      el('div', { class: 'cap' }, firstCaption(p)),
      el('div', { class: 'badges' }, p.targets.map((t) => el('span', { class: `badge ${t.status}` }, el('span', { class: `dot ${t.platform}` }), t.account_label || PNAME[t.platform],
        t.status === 'published' ? ' ✓' : t.status === 'failed' ? ' ✕' : t.status === 'publishing' ? ' …' : '')))),
    el('div', { class: 'status-pill' }, STATUS_LABEL[p.status] || p.status));
}
async function loadQueue() {
  const posts = await api('/api/posts');
  const upcoming = posts.filter((p) => ['scheduled', 'publishing'].includes(p.status)).sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
  const attention = posts.filter((p) => ['failed', 'partial'].includes(p.status));
  const past = posts.filter((p) => p.status === 'done');
  const list = $('#queueList');
  list.replaceChildren();
  const section = (title, arr, empty) => {
    list.append(el('h3', { class: 'mono', style: 'margin:18px 0 4px;text-transform:uppercase;color:var(--muted)' }, title));
    if (!arr.length) list.append(el('p', { class: 'sub' }, empty));
    arr.forEach((p) => list.append(postRow(p)));
  };
  if (attention.length) section('Needs attention', attention, '');
  section('Coming up', upcoming, 'Nothing scheduled yet.');
  section('Posted', past, 'Nothing has gone out yet.');
  schedulePoll(posts);
}

function schedulePoll(posts) {
  clearTimeout(state.pollTimer);
  const busy = posts.some((p) => p.status === 'publishing');
  const soon = posts.some((p) => p.status === 'scheduled' && new Date(p.scheduled_at) - Date.now() < 2 * 60 * 1000);
  if (busy || soon) {
    state.pollTimer = setTimeout(() => {
      if (!$('#composer').classList.contains('hidden')) return schedulePoll(posts);
      if (state.view === 'calendar') loadCalendar(); else if (state.view === 'queue') loadQueue();
    }, 4000);
  }
}

// ---------- accounts ----------
async function loadAccounts() {
  const a = await api('/api/accounts');
  state.accounts = a;
  const copyRow = (label, value) => el('div', {},
    el('div', { class: 'small' }, label),
    el('div', { class: 'copy' }, el('code', { title: value }, value),
      el('button', { class: 'btn small', onclick: () => { navigator.clipboard.writeText(value); toast('Copied'); } }, 'Copy')));
  const conns = (provider) => a.connections.filter((c) => c.provider === provider);
  const remove = (c) => el('button', { class: 'btn small danger', onclick: async (e) => {
    const b = e.currentTarget;
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Click again to remove'; setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Remove'; }, 4000); return; }
    await api(`/api/connections/${c.id}`, { method: 'DELETE' }); loadAccounts();
  } }, 'Remove');
  const connectBtn = (provider, any, label) => el('a', {
    class: `btn ${any ? '' : 'primary'}`, href: `/auth/${provider}/start`,
    style: 'text-decoration:none' + (a.configured[provider] ? '' : ';pointer-events:none;opacity:.5'),
  }, label);
  const statusLine = (provider) => (a.configured[provider]
    ? (conns(provider).length ? null : el('div', { class: 'state off' }, '○ No accounts connected yet'))
    : el('div', { class: 'state need' }, '○ App keys not added yet (see the setup guide)'));
  const acctRow = (dotClasses, title, sub, c) => el('div', { class: 'acct-row' },
    el('span', { class: 'dots' }, dotClasses.map((d) => el('span', { class: `dot ${d}` }))),
    el('div', { class: 'grow' }, el('div', {}, title), sub ? el('div', { class: 'small' }, sub) : null),
    c ? remove(c) : null);

  const metaRows = [];
  for (const c of conns('meta')) {
    for (const p of c.pages || []) {
      metaRows.push(acctRow(p.instagram ? ['facebook', 'instagram'] : ['facebook'], p.name,
        p.instagram ? `Facebook Page + Instagram @${p.instagram}` : 'Facebook Page only (no Instagram linked)', null));
    }
    metaRows.push(el('div', { class: 'small', style: 'display:flex;gap:8px;align-items:center;justify-content:space-between' },
      `Connected through ${c.name || 'your Facebook login'}`, remove(c)));
  }
  const metaCard = el('div', { class: 'card' },
    el('h3', {}, el('span', { class: 'dot instagram' }), el('span', { class: 'dot facebook' }), 'Instagram + Facebook'),
    statusLine('meta'), ...metaRows,
    el('p', { class: 'small' }, 'One Meta app covers every Page and Instagram you manage. To add or remove brands, press the button and tick the Pages and Instagram accounts you want on Facebook\'s screen. Each Instagram must be a Creator or Business account linked to its Page.'),
    copyRow('Redirect URL to paste in your Meta app', a.redirectUris.meta),
    el('div', {}, connectBtn('meta', conns('meta').length, conns('meta').length ? 'Update Pages and Instagrams' : 'Connect')));
  const ttCard = el('div', { class: 'card' },
    el('h3', {}, el('span', { class: 'dot tiktok' }), 'TikTok'),
    statusLine('tiktok'), ...conns('tiktok').map((c) => acctRow(['tiktok'], c.name, null, c)),
    el('p', { class: 'small' }, 'To add another TikTok account, log in to that account on TikTok\'s screen. Until TikTok approves your app, direct posts are only visible to you; use "Send to TikTok inbox" in the post to finish posting in the TikTok app.'),
    copyRow('Redirect URL to paste in your TikTok app', a.redirectUris.tiktok),
    el('div', {}, connectBtn('tiktok', conns('tiktok').length, conns('tiktok').length ? 'Connect another TikTok' : 'Connect')));
  const ytCard = el('div', { class: 'card' },
    el('h3', {}, el('span', { class: 'dot youtube' }), 'YouTube'),
    statusLine('youtube'), ...conns('youtube').map((c) => acctRow(['youtube'], c.name, null, c)),
    el('p', { class: 'small' }, 'Pick the channel on Google\'s screen; connect again to add another channel. Vertical videos up to 3 minutes post as Shorts. Until Google verifies your app, uploads are private and you make them public in YouTube Studio.'),
    copyRow('Redirect URL to paste in Google Cloud', a.redirectUris.youtube),
    el('div', {}, connectBtn('youtube', conns('youtube').length, conns('youtube').length ? 'Connect another channel' : 'Connect')));
  $('#acctGrid').replaceChildren(metaCard, ttCard, ytCard);
}
const destinations = () => state.accounts?.destinations || [];
const destByKey = (k) => destinations().find((d) => d.key === k);
const isConnected = (platformKey) => destinations().some((d) => d.platform === platformKey);
// Platforms of the accounts ticked in the composer, in a fixed order.
const selPlatforms = () => PLATFORMS.map((p) => p.key).filter((k) => [...C.dests].some((d) => d.split(':')[0] === k));

// ---------- composer ----------
const C = {};
function defaultOptions() {
  return {
    instagram: { shareToFeed: true },
    facebook: { title: '' },
    tiktok: { mode: 'direct', privacy: '', disableComment: false, disableDuet: false, disableStitch: false, disclose: false, yourBrand: false, brandedContent: false, aiGenerated: false },
    youtube: { title: '', privacy: 'public', madeForKids: null, tags: '', aiGenerated: false },
  };
}

async function openComposer(postId = null, at = null, idea = null) {
  if (!state.accounts) state.accounts = await api('/api/accounts').catch(() => null);
  Object.assign(C, { postId, idea, post: null, media: null, thumb: null, dests: new Set(), custom: {}, options: defaultOptions(), tab: null, tiktokInfo: null, tiktokKey: null, uploading: false, readOnly: false });
  $('#mainCaption').value = '';
  $('#note').value = '';
  $('#when').value = at ? toLocalInput(at) : '';
  $('#results').replaceChildren();
  $('#cMsg').textContent = '';
  setVideo(null);
  setThumb(null);
  if (postId) {
    const p = await api(`/api/posts/${postId}`);
    C.post = p;
    C.media = p.media;
    setVideo(p.media);
    C.thumb = p.thumb; setThumb(p.thumb);
    $('#note').value = p.note || '';
    $('#when').value = p.scheduled_at ? toLocalInput(new Date(p.scheduled_at)) : '';
    const caps = p.targets.map((t) => t.caption || '');
    const main = caps.sort((a, b) => caps.filter((c) => c === b).length - caps.filter((c) => c === a).length)[0] || '';
    $('#mainCaption').value = main;
    for (const t of p.targets) {
      const key = t.account_key || destinations().find((d) => d.platform === t.platform)?.key || `${t.platform}:none`;
      C.dests.add(key);
      if ((t.caption || '') !== main) C.custom[t.platform] = t.caption || '';
      C.options[t.platform] = { ...C.options[t.platform], ...t.options };
    }
    C.readOnly = p.targets.some((t) => ['published', 'publishing'].includes(t.status));
    $('#cStatus').textContent = STATUS_LABEL[p.status] || '';
    $('#cTitle').textContent = C.readOnly ? 'Post' : 'Edit post';
    renderResults(p);
  } else {
    // Start with the accounts used last time (handy when you post for one brand at a time).
    let last = [];
    try { last = JSON.parse(localStorage.getItem('lastDests') || '[]'); } catch { /* */ }
    for (const k of last) if (destByKey(k)) C.dests.add(k);
    $('#cStatus').textContent = '';
    $('#cTitle').textContent = 'New post';
    if (idea) {
      $('#mainCaption').value = idea.hook || '';
      $('#note').value = idea.title;
      if (idea.cover_id) { C.thumb = { id: idea.cover_id }; setThumb(C.thumb); }
    }
  }
  C.tab = selPlatforms()[0] || null;
  $('#editArea').classList.toggle('hidden', C.readOnly);
  for (const id of ['#cDraft', '#cNow', '#cSchedule']) $(id).classList.toggle('hidden', C.readOnly);
  $('#cDelete').classList.toggle('hidden', !postId);
  $('#replaceVideo').classList.toggle('hidden', C.readOnly || !C.media);
  $('#thumbAdd').classList.toggle('hidden', C.readOnly);
  $('#thumbRemove').classList.toggle('hidden', C.readOnly || !C.thumb);
  $('#thumbBox').classList.toggle('hidden', C.readOnly && !C.thumb);
  renderPlatforms();
  $('#composer').classList.remove('hidden');
  if (selPlatforms().includes('tiktok')) loadTikTokInfo();
}
function closeComposer() {
  $('#composer').classList.add('hidden');
  $('#preview').pause();
  show(state.view);
}
$('#cClose').addEventListener('click', closeComposer);
$('#composer').addEventListener('mousedown', (e) => { if (e.target.id === 'composer' && !C.uploading) closeComposer(); });

function renderResults(p) {
  const box = $('#results');
  box.replaceChildren();
  if (!p.targets.some((t) => t.status !== 'pending')) return;
  for (const t of p.targets) {
    const canRetry = t.status === 'failed';
    box.append(el('div', { class: 'result' },
      el('span', { class: `dot ${t.platform}`, style: 'margin-top:7px' }),
      el('div', { class: 'grow' },
        el('div', {}, el('strong', {}, PNAME[t.platform]), t.account_label ? ` ${t.account_label}` : '', ' · ', { pending: 'Waiting', publishing: 'Posting…', published: 'Posted', failed: 'Failed' }[t.status]),
        t.remote_url ? el('div', {}, el('a', { href: t.remote_url, target: '_blank', rel: 'noopener' }, 'Open post ↗')) : null,
        t.error ? el('div', { class: 'err' }, t.error) : null,
        t.note ? el('div', { class: 'note' }, t.note) : null),
      canRetry ? el('button', { class: 'btn small', onclick: async () => {
        await api(`/api/posts/${p.id}/targets/${t.id}/retry`, { method: 'POST', body: {} });
        toast(`Retrying ${PNAME[t.platform]}${t.account_label ? ` ${t.account_label}` : ''}`);
        pollOpenPost();
      } }, 'Retry') : null));
  }
  if (p.targets.some((t) => t.status === 'publishing')) pollOpenPost();
}
let openPoll = null;
function pollOpenPost() {
  clearTimeout(openPoll);
  openPoll = setTimeout(async () => {
    if ($('#composer').classList.contains('hidden') || !C.postId) return;
    const p = await api(`/api/posts/${C.postId}`).catch(() => null);
    if (!p) return;
    $('#cStatus').textContent = STATUS_LABEL[p.status] || '';
    renderResults(p);
  }, 3000);
}

// video
function setVideo(media) {
  const v = $('#preview');
  if (media && media.deleted_at) {
    v.classList.add('hidden');
    $('#dropText').classList.remove('hidden');
    $('#dropText').textContent = 'This video was removed from the scheduler to save space after it posted.';
    $('#fileInfo').textContent = '';
    return;
  }
  $('#dropText').replaceChildren('Drop your video here', el('br'), el('span', { class: 'small' }, 'or click to choose (MP4 or MOV, vertical 9:16 works everywhere)'));
  if (media) {
    v.src = `/media/${media.id}`;
    v.classList.remove('hidden');
    $('#dropText').classList.add('hidden');
    $('#fileInfo').textContent = `${media.original_name || 'video'} · ${(media.size / 1048576).toFixed(1)} MB`;
  } else {
    v.removeAttribute('src'); v.load();
    v.classList.add('hidden');
    $('#dropText').classList.remove('hidden');
    $('#fileInfo').textContent = '';
  }
}
function uploadFile(file) {
  if (!file || C.readOnly) return;
  if (!file.type.startsWith('video/')) { toast('That is not a video file.'); return; }
  const fd = new FormData(); fd.append('file', file);
  const xhr = new XMLHttpRequest();
  const bar = $('#upProg'); bar.classList.remove('hidden'); bar.firstElementChild.style.width = '0';
  C.uploading = true;
  $('#fileInfo').textContent = `Uploading ${file.name}…`;
  xhr.upload.onprogress = (e) => { if (e.lengthComputable) bar.firstElementChild.style.width = `${(e.loaded / e.total) * 100}%`; };
  xhr.onload = () => {
    C.uploading = false; bar.classList.add('hidden');
    if (xhr.status === 401) { location.href = '/login'; return; }
    let d = {}; try { d = JSON.parse(xhr.responseText); } catch { /* */ }
    if (xhr.status !== 200) { $('#fileInfo').textContent = d.error || 'Upload failed.'; return; }
    C.media = d; setVideo(d);
    $('#replaceVideo').classList.remove('hidden');
  };
  xhr.onerror = () => { C.uploading = false; bar.classList.add('hidden'); $('#fileInfo').textContent = 'Upload failed. Check your connection.'; };
  xhr.open('POST', '/api/media'); xhr.send(fd);
}
const drop = $('#drop');
drop.addEventListener('click', (e) => { if (!C.media && !C.readOnly && e.target.tagName !== 'VIDEO') $('#file').click(); });
$('#replaceVideo').addEventListener('click', () => $('#file').click());
$('#file').addEventListener('change', (e) => { uploadFile(e.target.files[0]); e.target.value = ''; });
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); uploadFile(e.dataTransfer.files[0]); });

// thumbnail
function setThumb(t) {
  const img = $('#thumbImg');
  if (t && !t.deleted_at) { img.src = `/media/${t.id}`; img.classList.remove('hidden'); }
  else { img.removeAttribute('src'); img.classList.add('hidden'); }
  $('#thumbAdd').textContent = t ? 'Change thumbnail' : 'Add thumbnail';
  $('#thumbRemove').classList.toggle('hidden', !t || C.readOnly);
}
$('#thumbAdd').addEventListener('click', () => $('#thumbFile').click());
$('#thumbRemove').addEventListener('click', () => { C.thumb = null; setThumb(null); });
$('#thumbFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  if (f.size > 2 * 1024 * 1024) { toast('Thumbnails must be under 2 MB. Save it as a JPG to make it smaller.'); return; }
  const fd = new FormData(); fd.append('file', f);
  $('#thumbAdd').disabled = true;
  try { C.thumb = await api('/api/media', { method: 'POST', body: fd }); setThumb(C.thumb); }
  catch (err) { toast(err.message); }
  finally { $('#thumbAdd').disabled = false; }
});

// platforms + per-platform panels
function renderPlatforms() {
  const chips = [];
  for (const p of PLATFORMS) {
    const ds = destinations().filter((d) => d.platform === p.key);
    if (!ds.length) {
      chips.push(el('span', { class: 'plat off', title: 'Connect it on the Accounts tab' }, el('span', { class: `dot ${p.key}` }), p.name, el('span', { class: 'warn' }, 'not connected')));
      continue;
    }
    for (const d of ds) {
      chips.push(el('span', {
        class: `plat${C.dests.has(d.key) ? ' on' : ''}`,
        onclick: () => {
          if (C.dests.has(d.key)) C.dests.delete(d.key); else C.dests.add(d.key);
          if (!selPlatforms().includes(C.tab)) C.tab = selPlatforms()[0] || null;
          if (p.key === 'tiktok') loadTikTokInfo();
          renderPlatforms();
        },
      }, el('span', { class: `dot ${p.key}` }), `${p.name} · ${d.label}`));
    }
  }
  // Accounts on an old post that have since been disconnected.
  for (const k of C.dests) {
    if (!destByKey(k)) chips.push(el('span', { class: 'plat on', onclick: () => { C.dests.delete(k); renderPlatforms(); } },
      el('span', { class: `dot ${k.split(':')[0]}` }), `${PNAME[k.split(':')[0]]} · disconnected (click to remove)`));
  }
  $('#plats').replaceChildren(...chips);
  const tabs = selPlatforms();
  $('#ptabs').replaceChildren(...tabs.map((k) => el('button', { class: C.tab === k ? 'active' : '', onclick: () => { C.tab = k; renderPlatforms(); } },
    el('span', { class: `dot ${k}` }), PNAME[k])));
  renderPanel();
  updateCount();
}
function captionFor(k) { return C.custom[k] !== undefined ? C.custom[k] : $('#mainCaption').value; }
function updateCount() {
  const v = $('#mainCaption').value;
  const limits = selPlatforms().filter((k) => C.custom[k] === undefined).map((k) => PLATFORMS.find((p) => p.key === k).limit);
  const lim = limits.length ? Math.min(...limits) : 2200;
  const c = $('#mainCount'); c.textContent = `${v.length} / ${lim}`; c.classList.toggle('over', v.length > lim);
}
$('#mainCaption').addEventListener('input', updateCount);

function renderPanel() {
  const k = C.tab; const panel = $('#ppanel');
  if (!k) { panel.replaceChildren(el('p', { class: 'small' }, 'Pick at least one platform above.')); return; }
  const o = C.options[k];
  const limit = PLATFORMS.find((p) => p.key === k).limit;
  const own = C.custom[k] !== undefined;
  const kids = [];
  const nAcc = [...C.dests].filter((d) => d.startsWith(`${k}:`)).length;
  if (nAcc > 1) kids.push(el('p', { class: 'small' }, `These ${PNAME[k]} settings apply to all ${nAcc} ${PNAME[k]} accounts you ticked.`));
  const text = (label, key, ph, max) => el('div', { class: 'field' }, el('label', {}, label),
    el('input', { type: 'text', value: o[key] || '', placeholder: ph || '', maxlength: max, oninput: (e) => { o[key] = e.target.value; } }));
  if (k === 'youtube') {
    kids.push(text('Title (required, up to 100 characters)', 'title', 'e.g. Before 2027: advice for women #Shorts', 100));
    if (!own) kids.push(el('p', { class: 'small', style: 'margin-top:-6px' }, 'Description: your caption above.'));
  }
  kids.push(el('label', { class: 'check' }, el('input', {
    type: 'checkbox', checked: own,
    onchange: (e) => { if (e.target.checked) C.custom[k] = $('#mainCaption').value; else delete C.custom[k]; renderPanel(); updateCount(); },
  }), k === 'youtube' ? 'Write a different description for YouTube' : `Write a different caption for ${PNAME[k]}`));
  if (own) {
    const count = el('span', { class: 'counter' }, `${C.custom[k].length} / ${limit}`);
    kids.push(el('div', { class: 'field' },
      el('textarea', { value: C.custom[k], oninput: (e) => { C.custom[k] = e.target.value; count.textContent = `${e.target.value.length} / ${limit}`; count.classList.toggle('over', e.target.value.length > limit); } }),
      count));
  }
  const check = (label, key, onchange) => el('label', { class: 'check' }, el('input', { type: 'checkbox', checked: !!o[key], onchange: (e) => { o[key] = e.target.checked; if (onchange) onchange(); } }), label);

  if (k === 'instagram') {
    kids.push(check('Also show the Reel in my main grid', 'shareToFeed'));
    kids.push(el('p', { class: 'small' }, 'Posts as a Reel. Instagram needs 3 seconds to 15 minutes, vertical works best.'));
  }
  if (k === 'facebook') {
    kids.push(text('Reel title (optional)', 'title', ''));
    kids.push(el('p', { class: 'small' }, 'Posts as a Reel on your Page (3 to 90 seconds). Page posts are always public.'));
  }
  if (k === 'youtube') {
    kids.push(el('div', { class: 'row2' },
      el('div', { class: 'field' }, el('label', {}, 'Visibility'),
        el('select', { onchange: (e) => { o.privacy = e.target.value; } },
          ['public', 'unlisted', 'private'].map((v) => el('option', { value: v, selected: o.privacy === v }, v[0].toUpperCase() + v.slice(1))))),
      el('div', { class: 'field' }, el('label', {}, 'Made for kids? (YouTube requires an answer)'),
        el('select', { onchange: (e) => { o.madeForKids = e.target.value === '' ? null : e.target.value === 'yes'; } },
          el('option', { value: '', selected: o.madeForKids === null }, 'Choose…'),
          el('option', { value: 'no', selected: o.madeForKids === false }, "No, it's not made for kids"),
          el('option', { value: 'yes', selected: o.madeForKids === true }, "Yes, it's made for kids")))));
    kids.push(text('Tags (optional, comma separated)', 'tags', 'advice, women, 2027'));
    kids.push(check('This video has realistic AI-made or altered content', 'aiGenerated'));
    kids.push(el('p', { class: 'small' }, 'Vertical videos up to 3 minutes appear as Shorts.'));
  }
  if (k === 'tiktok') kids.push(...tiktokPanel(o, check));
  panel.replaceChildren(...kids);
}

async function loadTikTokInfo() {
  const key = [...C.dests].find((d) => d.startsWith('tiktok:') && destByKey(d));
  if (!key) { C.tiktokInfo = null; C.tiktokKey = null; return; }
  if (key === C.tiktokKey && C.tiktokInfo) return;
  C.tiktokKey = key;
  try { C.tiktokInfo = await api(`/api/tiktok/creator?key=${encodeURIComponent(key)}`); } catch (e) { C.tiktokInfo = { error: e.message }; }
  if (C.tab === 'tiktok') renderPanel();
}
function tiktokPanel(o, check) {
  const info = C.tiktokInfo;
  const out = [];
  out.push(el('div', { class: 'field' }, el('label', {}, 'How to send it'),
    el('select', { onchange: (e) => { o.mode = e.target.value; renderPanel(); } },
      el('option', { value: 'direct', selected: o.mode !== 'inbox' }, 'Post directly to my profile'),
      el('option', { value: 'inbox', selected: o.mode === 'inbox' }, 'Send to my TikTok inbox (I finish posting in the app)'))));
  if (o.mode === 'inbox') {
    out.push(el('p', { class: 'small' }, 'TikTok sends you a notification. Open it in the app to add sounds and post. This works even before TikTok approves your app.'));
    return out;
  }
  if (info?.creator_nickname || info?.creator_username) out.push(el('p', { class: 'small' }, `Posting as ${info.creator_nickname || ''}${info.creator_username ? ` (@${info.creator_username})` : ''}`));
  if (info?.error) out.push(el('p', { class: 'small', style: 'color:var(--bad)' }, info.error));
  const opts = info?.privacy_level_options || Object.keys(TT_PRIVACY);
  out.push(el('div', { class: 'field' }, el('label', {}, 'Who can see this video'),
    el('select', { onchange: (e) => { o.privacy = e.target.value; } },
      el('option', { value: '', selected: !o.privacy }, 'Choose…'),
      opts.map((v) => el('option', { value: v, selected: o.privacy === v, disabled: o.brandedContent && v === 'SELF_ONLY' }, TT_PRIVACY[v] || v)))));
  out.push(el('div', { class: 'lbl', style: 'margin-top:6px' }, 'Allow people to'));
  const allow = (label, key, disabledByCreator) => el('label', { class: 'check' }, el('input', {
    type: 'checkbox', checked: !o[key] && !disabledByCreator, disabled: !!disabledByCreator,
    onchange: (e) => { o[key] = !e.target.checked; },
  }), label, disabledByCreator ? el('span', { class: 'small' }, ' (turned off in your TikTok settings)') : null);
  out.push(allow('Comment', 'disableComment', info?.comment_disabled));
  out.push(allow('Duet', 'disableDuet', info?.duet_disabled));
  out.push(allow('Stitch', 'disableStitch', info?.stitch_disabled));
  out.push(check('This post promotes a brand, product or service', 'disclose', () => { if (!o.disclose) { o.yourBrand = false; o.brandedContent = false; } renderPanel(); }));
  if (o.disclose) {
    out.push(el('div', { style: 'padding-left:24px' },
      check('Your brand (you are promoting yourself or your own business)', 'yourBrand', renderPanel),
      check('Branded content (you are promoting another brand or a partner)', 'brandedContent', () => { if (o.brandedContent && o.privacy === 'SELF_ONLY') o.privacy = ''; renderPanel(); })));
    if (o.yourBrand || o.brandedContent) {
      out.push(el('p', { class: 'small' }, o.brandedContent ? 'Your video will be labeled "Paid partnership".' : 'Your video will be labeled "Promotional content".'));
    }
  }
  out.push(check('This video is AI-generated', 'aiGenerated'));
  const coverInput = el('input', { type: 'text', inputmode: 'decimal', value: o.coverMs ? String(o.coverMs / 1000) : '', placeholder: '0',
    style: 'width:90px', oninput: (e) => { const v = parseFloat(e.target.value); o.coverMs = Number.isFinite(v) && v > 0 ? Math.round(v * 1000) : 0; } });
  out.push(el('div', { class: 'field', style: 'margin-top:10px' },
    el('label', {}, 'Cover frame (TikTok can\'t take an uploaded image, so pick a moment from the video)'),
    el('div', { style: 'display:flex;gap:8px;align-items:center' }, coverInput, el('span', { class: 'small' }, 'seconds in'),
      el('button', { class: 'btn small', onclick: () => {
        const t = $('#preview').currentTime || 0;
        o.coverMs = Math.round(t * 1000); coverInput.value = t.toFixed(1);
      } }, 'Use the frame showing in the preview'))));
  if (info?.max_video_post_duration_sec) out.push(el('p', { class: 'small' }, `Your account can post videos up to ${Math.round(info.max_video_post_duration_sec / 60)} minutes.`));
  out.push(el('p', { class: 'small' },
    'By posting, you agree to TikTok\'s ',
    o.brandedContent ? el('a', { href: 'https://www.tiktok.com/legal/page/global/bc-policy/en', target: '_blank', rel: 'noopener' }, 'Branded Content Policy') : null,
    o.brandedContent ? ' and ' : null,
    el('a', { href: 'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en', target: '_blank', rel: 'noopener' }, 'Music Usage Confirmation'), '. ',
    'It can take a few minutes for the video to appear on your profile.'));
  return out;
}

// save
function collect() {
  if (!C.dests.size) throw new Error('Tick at least one account to post to.');
  const targets = [...C.dests].map((key) => {
    const k = key.split(':')[0];
    if (!destByKey(key)) throw new Error(`A ${PNAME[k]} account on this post is disconnected. Click it to remove it, or reconnect it.`);
    const o = { ...C.options[k] };
    if (k === 'tiktok' && o.disclose && !o.yourBrand && !o.brandedContent) throw new Error('TikTok: pick "Your brand" or "Branded content", or untick the promotion box.');
    return { platform: k, accountKey: key, caption: captionFor(k), options: o };
  });
  localStorage.setItem('lastDests', JSON.stringify([...C.dests]));
  return { mediaId: C.media?.id || null, thumbId: C.thumb?.id || null, note: $('#note').value.trim() || null, targets };
}
async function save(mode) {
  const msg = $('#cMsg');
  try {
    if (C.uploading) throw new Error('Wait for the video to finish uploading.');
    const body = collect();
    if (mode === 'schedule') {
      const v = $('#when').value;
      if (!v) throw new Error('Pick a date and time first.');
      const d = new Date(v);
      if (d < new Date(Date.now() - 60 * 1000)) throw new Error('That time has already passed. Pick a later time or use Post now.');
      body.scheduledAt = d.toISOString();
    }
    if (mode === 'now') body.postNow = true;
    msg.textContent = 'Saving…';
    const p = C.postId
      ? await api(`/api/posts/${C.postId}`, { method: 'PUT', body })
      : await api('/api/posts', { method: 'POST', body });
    C.postId = p.id;
    if (C.idea) await api(`/api/studio/ideas/${C.idea.id}`, { method: 'PUT', body: { post_id: p.id } });
    if (mode === 'now') {
      toast('Posting now…');
      openComposer(p.id);
      return;
    }
    toast(mode === 'schedule' ? `Scheduled for ${fmtDateTime(p.scheduled_at)}` : 'Draft saved');
    closeComposer();
  } catch (e) {
    msg.textContent = e.message;
    msg.style.color = 'var(--bad)';
    setTimeout(() => { msg.textContent = ''; msg.style.color = ''; }, 7000);
  }
}
$('#cDraft').addEventListener('click', () => save('draft'));
$('#cSchedule').addEventListener('click', () => save('schedule'));
$('#cNow').addEventListener('click', () => save('now'));
$('#cDelete').addEventListener('click', async (e) => {
  const b = e.currentTarget;
  if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Click again to delete'; setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Delete'; }, 4000); return; }
  b.dataset.armed = ''; b.textContent = 'Delete';
  try { await api(`/api/posts/${C.postId}`, { method: 'DELETE' }); toast('Deleted'); closeComposer(); } catch (err) { toast(err.message); }
});

// ---------- start ----------
(function init() {
  const hash = location.hash.slice(1);
  const [view, query] = hash.split('?');
  if (query) {
    const q = new URLSearchParams(query);
    if (q.get('connected')) flash(`${q.get('connected') === 'meta' ? 'Instagram + Facebook' : q.get('connected')} connected.`, 'ok');
    if (q.get('error')) flash(q.get('error'), 'err');
    history.replaceState(null, '', `#${view}`);
  }
  api('/api/accounts').then((a) => { state.accounts = a; }).catch(() => {});
  show(VIEWS.includes(view) ? view : 'home');
}());
window.addEventListener('hashchange', () => {
  const v = location.hash.slice(1).split('?')[0];
  if (VIEWS.includes(v) && v !== state.view) show(v);
});
