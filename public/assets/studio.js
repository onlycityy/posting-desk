/* Planning and money pages. Loaded before app.js, whose helpers ($, el, api, toast, go) are used inside functions only. */
let S = null; // everything from /api/studio
const F = { brand: '', kind: '', planDay: null, incomeYear: null };
const STAGE_NAME = { idea: 'Idea', scripted: 'Scripted', filmed: 'Filmed', edited: 'Edited', posted: 'Posted' };
const DEAL_NAME = { talking: 'In talks', agreed: 'Agreed', delivered: 'Delivered, waiting on payment', paid: 'Paid' };
const STUDIO_VIEWS = { home: renderHome, today: renderToday, ideas: renderIdeas, hooks: renderHooks, feed: renderFeed, deals: renderDeals, income: renderIncome };

// ---------- days and money ----------
const two = (n) => String(n).padStart(2, '0');
const dayOf = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const asDate = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (day, n) => { const d = asDate(day); d.setDate(d.getDate() + n); return dayOf(d); };
const today = () => dayOf(new Date());
const fmtDay = (day, opts = { month: 'short', day: 'numeric' }) => asDate(day).toLocaleDateString([], opts);
const relDay = (day) => (day === today() ? 'Today' : day === addDays(today(), 1) ? 'Tomorrow' : fmtDay(day, { weekday: 'short', month: 'short', day: 'numeric' }));
const money = (cents) => (cents / 100).toLocaleString([], { style: 'currency', currency: S.profile.currency, minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
const sum = (rows) => rows.reduce((t, r) => t + r.amount_cents, 0);
function parseMoney(v) {
  const s = String(v).replace(/[^\d.,-]/g, '').replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) throw new Error('Enter an amount like 1500 or 1500.50.');
  return Math.round(Number(s) * 100);
}

const brandOf = (brandId) => S.brands.find((b) => b.id === brandId);
const brandTag = (brandId) => { const b = brandOf(brandId); return b ? el('span', { class: 'btag' }, el('i', { style: `background:${b.color}` }), b.name) : null; };
// Ideas with a day that aren't on the calendar already as a scheduled post.
function plannedIdeas(day) {
  return S.ideas.filter((i) => i.plan_date && (!day || i.plan_date === day) && i.stage !== 'posted' && !S.scheduledPosts.has(i.post_id));
}

async function loadStudio() {
  const [s, posts] = await Promise.all([api('/api/studio'), api('/api/posts')]);
  S = { ...s, posts, scheduledPosts: new Set(posts.filter((p) => p.scheduled_at).map((p) => p.id)) };
  $('#appName').textContent = S.profile.app_name;
  document.title = S.profile.app_name;
  return S;
}
async function loadStudioView(view) {
  try { await loadStudio(); } catch (e) { flash(e.message, 'err'); return; }
  if (state.view === view) STUDIO_VIEWS[view]($(`#view-${view}`));
}
const refresh = () => show(state.view);
const save_ = (table, row, body) => api(`/api/studio/${table}${row?.id ? `/${row.id}` : ''}`, { method: row?.id ? 'PUT' : 'POST', body });
// For one-tap buttons on a page: do it, then redraw, and say so if it fails.
const act = (fn) => async () => { try { await fn(); refresh(); } catch (e) { toast(e.message); } };

const paint = (root, ...kids) => root.replaceChildren(...kids.flat(Infinity).filter(Boolean));
function head(title, sub, ...actions) {
  return el('div', { class: 'page-head' }, el('div', {}, el('h2', {}, title), sub ? el('p', { class: 'sub' }, sub) : null), el('div', { class: 'head-actions' }, actions));
}
const empty = (msg, label, fn) => el('div', { class: 'empty' }, el('p', {}, msg), label ? el('button', { class: 'btn', onclick: fn }, label) : null);
const stat = (label, value, note) => el('div', { class: 'stat' }, el('div', { class: 'small' }, label), el('div', { class: 'big' }, value), note ? el('div', { class: 'small' }, note) : null);
function brandFilter() {
  const chip = (id, name) => el('button', { class: `fchip${F.brand === id ? ' on' : ''}`, 'aria-pressed': F.brand === id ? 'true' : 'false', onclick: () => { F.brand = id; refresh(); } }, name);
  if (F.brand && !brandOf(F.brand)) F.brand = '';
  return el('div', { class: 'filters' }, chip('', 'All brands'), S.brands.map((b) => chip(b.id, b.name)));
}
const byBrand = (rows) => (F.brand ? rows.filter((r) => r.brand_id === F.brand) : rows);

// ---------- one form dialog for every kind of record ----------
// Field: { key, label, type: text|area|select|date|time|money|cover, options: [[value, label]], required, hint, full }
function openForm({ title, fields, row = {}, saveLabel = 'Save', onSave, onDelete, extra }) {
  const inputs = {};
  let busy = false;
  const err = el('div', { class: 'notice err hidden', role: 'alert' });
  const fail = (m) => { err.textContent = m; err.classList.remove('hidden'); };
  const build = (f) => {
    const v = row[f.key] ?? '';
    const base = { id: `f-${f.key}`, required: f.required || null };
    let n;
    if (f.type === 'area') n = el('textarea', { ...base, rows: f.rows || 4, placeholder: f.hint || null, value: v });
    else if (f.type === 'select') n = el('select', base, f.required ? null : el('option', { value: '' }, f.none || 'None'), f.options.map(([val, l]) => el('option', { value: val, selected: v === val }, l)));
    else if (f.type === 'money') n = el('input', { ...base, type: 'text', inputmode: 'decimal', placeholder: '0', value: row[f.key] ? String(row[f.key] / 100) : '' });
    else if (f.type === 'cover') return coverField(f, v, inputs, fail, (b) => { busy = b; });
    else n = el('input', { ...base, type: f.type || 'text', placeholder: f.hint || null, value: v });
    inputs[f.key] = () => (f.type === 'money' ? (n.value.trim() ? parseMoney(n.value) : 0) : n.value);
    return el('div', { class: `field${f.full || f.type === 'area' ? ' full' : ''}` }, el('label', { for: `f-${f.key}` }, f.label), n);
  };
  const read = () => Object.fromEntries(Object.entries(inputs).map(([k, get]) => [k, get()]));
  const submit = el('button', { class: 'btn primary', type: 'submit' }, saveLabel);
  const run = async (fn) => {
    if (busy) { fail('Wait for the cover to finish uploading.'); return; }
    submit.disabled = true;
    try { await fn(); d.close(); refresh(); } catch (e) { fail(e.message); } finally { submit.disabled = false; }
  };
  const del = onDelete ? el('button', { class: 'btn danger', type: 'button', onclick: () => {
    if (del.dataset.armed !== '1') { del.dataset.armed = '1'; del.textContent = 'Click again to delete'; setTimeout(() => { del.dataset.armed = ''; del.textContent = 'Delete'; }, 4000); return; }
    run(onDelete);
  } }, 'Delete') : null;
  const d = el('dialog', { class: 'form', 'aria-label': title },
    el('form', { novalidate: true, onsubmit: (e) => { e.preventDefault(); run(() => onSave(read())); } },
      el('div', { class: 'form-head' }, el('h3', {}, title), el('button', { class: 'btn small', type: 'button', onclick: () => d.close() }, 'Close')),
      err, el('div', { class: 'form-grid' }, fields.map(build)),
      el('div', { class: 'form-foot' }, del, el('div', { class: 'spacer' }), extra ? extra(run, read) : null, submit)));
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
  if (matchMedia('(pointer: fine)').matches) d.querySelector('.form-grid input, .form-grid textarea')?.focus(); else d.querySelector('.form-head button').focus();
}
// Phone photos are far over the 2 MB cover limit, so shrink them here first.
async function shrink(file) {
  const bmp = await createImageBitmap(file).catch(() => { throw new Error('That picture could not be opened. Try a JPG or PNG.'); });
  const k = Math.min(1, 1080 / bmp.width, 1920 / bmp.height);
  const c = el('canvas', { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((r) => { c.toBlob(r, 'image/jpeg', 0.85); });
  return new File([blob], 'cover.jpg', { type: 'image/jpeg' });
}
function coverField(f, start, inputs, fail, setBusy) {
  let cur = start || '';
  const img = el('img', { class: 'cover-prev', alt: '' });
  const pick = el('input', { type: 'file', accept: 'image/*', class: 'hidden', onchange: async (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    setBusy(true); add.disabled = true; add.textContent = 'Uploading…';
    try { const fd = new FormData(); fd.append('file', await shrink(file)); cur = (await api('/api/media', { method: 'POST', body: fd })).id; } catch (x) { fail(x.message); }
    setBusy(false); add.disabled = false; draw();
  } });
  const add = el('button', { class: 'btn small', type: 'button', onclick: () => pick.click() });
  const rm = el('button', { class: 'btn small', type: 'button', onclick: () => { cur = ''; draw(); } }, 'Remove');
  const draw = () => {
    img.classList.toggle('hidden', !cur); rm.classList.toggle('hidden', !cur);
    if (cur) img.src = `/media/${cur}`;
    add.textContent = cur ? 'Change cover' : 'Add cover';
  };
  draw();
  inputs[f.key] = () => cur;
  return el('div', { class: 'field full' }, el('span', { class: 'lbl' }, f.label), el('div', { class: 'cover-row' }, img, add, rm, pick));
}
const brandField = (label = 'Brand') => ({ key: 'brand_id', label, type: 'select', options: S.brands.map((b) => [b.id, b.name]) });
const opts = (list) => list.map((x) => [x, x]);

// ---------- streak ----------
function streak() {
  const days = new Set([...S.checkins, ...S.published.map((iso) => dayOf(new Date(iso)))]);
  let d = days.has(today()) ? today() : addDays(today(), -1); // today still counts as open until midnight
  let n = 0;
  while (days.has(d)) { n += 1; d = addDays(d, -1); }
  return { n, days, auto: S.published.some((iso) => dayOf(new Date(iso)) === today()), done: days.has(today()) };
}
async function toggleCheckin() {
  const s = streak();
  await api(`/api/studio/checkins/${today()}`, { method: s.done ? 'DELETE' : 'PUT' });
  if (!s.done) toast(s.n ? `${s.n + 1} days in a row` : 'Day 1 is in');
}

// ---------- home ----------
function agenda(from, to) {
  const items = [];
  for (const p of S.posts) {
    if (!p.scheduled_at || !['scheduled', 'publishing'].includes(p.status)) continue;
    const day = dayOf(new Date(p.scheduled_at));
    if (day >= from && day <= to) items.push({ day, time: fmtTime(p.scheduled_at), sort: p.scheduled_at, title: p.note || firstCaption(p), tag: 'Scheduled', open: () => openComposer(p.id) });
  }
  for (const i of plannedIdeas()) if (i.plan_date >= from && i.plan_date <= to) items.push({ day: i.plan_date, sort: `${i.plan_date}T~`, title: i.title, brand: i.brand_id, tag: STAGE_NAME[i.stage], open: () => editIdea(i) });
  for (const d of S.deals) if (d.due_day && ['talking', 'agreed'].includes(d.stage) && d.due_day >= from && d.due_day <= to) items.push({ day: d.due_day, sort: `${d.due_day}T!`, title: `${d.company} is due`, brand: d.brand_id, tag: 'Brand deal', open: () => editDeal(d) });
  return items.sort((a, b) => a.day.localeCompare(b.day) || a.sort.localeCompare(b.sort));
}
const agendaRow = (x, showDay = true) => el('button', { class: 'line', onclick: x.open },
  el('span', { class: 'when' }, showDay ? relDay(x.day) : (x.time || 'Any time')),
  el('span', { class: 'grow' }, x.title, showDay && x.time ? el('span', { class: 'small' }, ` ${x.time}`) : null), x.brand ? brandTag(x.brand) : null, el('span', { class: 'pill' }, x.tag));

function renderHome(root) {
  const h = new Date().getHours();
  const s = streak();
  const t = today();
  const overdue = S.tasks.filter((x) => !x.done_day && x.day < t);
  const todays = S.tasks.filter((x) => x.day === t);
  const open = [...overdue, ...todays.filter((x) => !x.done_day)];
  const upcoming = agenda(t, addDays(t, 14));
  const month = t.slice(0, 7);
  const owed = S.deals.filter((d) => d.stage === 'delivered');
  const planned = S.ideas.filter((i) => i.plan_date >= t && i.plan_date <= addDays(t, 30));
  const themeCount = S.lists.themes.map((name) => [name, planned.filter((i) => i.theme === name).length]);
  const maxTheme = Math.max(1, ...themeCount.map((x) => x[1]));
  const quiet = themeCount.filter((x) => !x[1]).map((x) => x[0]);
  const dots = Array.from({ length: 14 }, (_, k) => addDays(t, k - 13));

  paint(root,
    head(`Good ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}, ${S.profile.owner_name}`, new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }),
      el('button', { class: 'btn', onclick: () => editIdea() }, 'Add an idea')),
    el('div', { class: 'hero' },
      el('div', { class: 'streak-n' }, s.n),
      el('div', { class: 'grow' },
        el('div', { class: 'streak-t' }, s.n === 1 ? 'day in a row' : 'days in a row'),
        el('div', { class: 'streak-dots', role: 'img', 'aria-label': `Posted on ${dots.filter((d) => s.days.has(d)).length} of the last 14 days` },
          dots.map((d) => el('span', { class: `sd${s.days.has(d) ? ' on' : ''}${d === t ? ' now' : ''}`, title: `${fmtDay(d)}: ${s.days.has(d) ? 'posted' : 'no post'}` })))),
      s.auto ? el('span', { class: 'hero-ok' }, 'Posted today ✓')
        : el('button', { class: `btn ${s.done ? 'ghost' : 'accent'}`, onclick: act(toggleCheckin) }, s.done ? 'Posted today ✓ (undo)' : 'I posted today')),
    el('div', { class: 'cols' },
      el('div', { class: 'panel' },
        el('div', { class: 'panel-head' }, el('h3', {}, 'Coming up'), el('button', { class: 'linkish', onclick: () => go('calendar') }, 'Calendar')),
        upcoming.length ? upcoming.slice(0, 6).map((x) => agendaRow(x)) : empty('Nothing planned for the next two weeks.', 'Plan an idea', () => go('ideas'))),
      el('div', { class: 'panel' },
        el('div', { class: 'panel-head' }, el('h3', {}, 'To do today'), el('button', { class: 'linkish', onclick: () => go('today') }, 'Daily plan')),
        open.length ? open.slice(0, 6).map((x) => taskRow(x)) : empty(todays.length ? 'Everything on today\'s list is done.' : 'No tasks for today yet.', todays.length ? null : 'Plan your day', () => go('today')))),
    el('div', { class: 'cols' },
      el('div', { class: 'panel' },
        el('div', { class: 'panel-head' }, el('h3', {}, 'Your themes, next 30 days')),
        themeCount.map(([name, n]) => el('div', { class: 'hbar' }, el('span', { class: 'hbar-l' }, name), el('span', { class: 'hbar-t' }, el('i', { style: `width:${(n / maxTheme) * 100}%` })), el('span', { class: 'hbar-v' }, n))),
        planned.length && quiet.length ? el('p', { class: 'small' }, `Nothing planned yet for ${quiet.join(', ').toLowerCase()}.`) : null),
      el('div', { class: 'panel' },
        el('div', { class: 'panel-head' }, el('h3', {}, 'Money'), el('button', { class: 'linkish', onclick: () => go('income') }, 'Income')),
        el('div', { class: 'stats two' },
          stat('Earned this month', money(sum(S.income.filter((x) => x.day.startsWith(month))))),
          stat('Owed to you', money(sum(owed)), owed.length ? owed.map((d) => d.company).join(', ') : 'No unpaid deals')))));
}

// ---------- daily plan ----------
function taskRow(x) {
  const late = !x.done_day && x.day < today();
  return el('div', { class: `line task${x.done_day ? ' done' : ''}` },
    el('input', { type: 'checkbox', checked: !!x.done_day, 'aria-label': `Done: ${x.title}`, onchange: act(() => save_('tasks', x, { done_day: x.done_day ? '' : today() })) }),
    el('button', { class: 'grow linkrow', onclick: () => editTask(x) }, x.title),
    late ? el('span', { class: 'pill late' }, `From ${fmtDay(x.day)}`) : x.time ? el('span', { class: 'small' }, fmtTime(`${x.day}T${x.time}`)) : null);
}
function editTask(x) {
  openForm({ title: 'Edit task', row: x,
    fields: [{ key: 'title', label: 'Task', required: true, full: true }, { key: 'day', label: 'Day', type: 'date', required: true }, { key: 'time', label: 'Time (optional)', type: 'time' }],
    onSave: (b) => save_('tasks', x, b), onDelete: () => api(`/api/studio/tasks/${x.id}`, { method: 'DELETE' }) });
}
function renderToday(root) {
  const t = today();
  const day = F.planDay || t;
  const list = S.tasks.filter((x) => x.day === day);
  const late = day === t ? S.tasks.filter((x) => !x.done_day && x.day < t) : [];
  const onDay = agenda(day, day);
  const move = (n) => { F.planDay = addDays(day, n); refresh(); };
  const title = el('input', { type: 'text', placeholder: 'Add a task', 'aria-label': 'New task', maxlength: 300 });
  const at = el('input', { type: 'time', 'aria-label': 'Time (optional)' });
  const add = async (e) => {
    e.preventDefault();
    if (!title.value.trim()) return;
    try { await save_('tasks', null, { title: title.value, day, time: at.value }); await loadStudioView('today'); $('#view-today form input')?.focus(); } catch (x) { toast(x.message); }
  };
  const done = list.filter((x) => x.done_day).length;
  paint(root,
    head(day === t ? 'Today' : relDay(day), fmtDay(day, { weekday: 'long', month: 'long', day: 'numeric' }),
      el('button', { class: 'btn small', 'aria-label': 'Previous day', onclick: () => move(-1) }, '‹'),
      el('button', { class: 'btn small', onclick: () => { F.planDay = null; refresh(); } }, 'Today'),
      el('button', { class: 'btn small', 'aria-label': 'Next day', onclick: () => move(1) }, '›')),
    el('div', { class: 'cols wide-left' },
      el('div', { class: 'panel' },
        el('div', { class: 'panel-head' }, el('h3', {}, 'Tasks'), list.length ? el('span', { class: 'small' }, `${done} of ${list.length} done`) : null),
        el('form', { class: 'quick', onsubmit: add }, title, at, el('button', { class: 'btn primary' }, 'Add')),
        late.length ? [el('div', { class: 'grp' }, el('span', {}, 'Still open from before'), el('button', { class: 'linkish', onclick: act(() => Promise.all(late.map((x) => save_('tasks', x, { day: t })))) }, 'Move all to today')), late.map(taskRow)] : null,
        list.length ? list.map(taskRow) : el('p', { class: 'sub' }, 'Nothing on the list for this day.')),
      el('div', { class: 'panel' },
        el('div', { class: 'panel-head' }, el('h3', {}, 'Content and deadlines')),
        onDay.length ? onDay.map((x) => agendaRow(x, false)) : el('p', { class: 'sub' }, 'No posts or deals land on this day.'))));
}

// ---------- ideas ----------
function editIdea(i = {}) {
  openForm({ title: i.id ? 'Edit idea' : 'New idea', row: { stage: 'idea', brand_id: F.brand, ...i }, saveLabel: i.id ? 'Save' : 'Add idea',
    fields: [
      { key: 'title', label: 'What is it about?', required: true, full: true },
      { key: 'hook', label: 'Hook', type: 'area', rows: 2, hint: 'The first line people hear or read' },
      brandField(), { key: 'theme', label: 'Theme', type: 'select', options: opts(S.lists.themes) },
      { key: 'format', label: 'Format', type: 'select', options: opts(S.lists.formats) },
      { key: 'stage', label: 'Stage', type: 'select', required: true, options: S.lists.stages.map((x) => [x, STAGE_NAME[x]]) },
      { key: 'plan_date', label: 'Day you want to post it', type: 'date' },
      { key: 'notes', label: 'Script and notes', type: 'area', rows: 6 },
      { key: 'cover_id', label: 'Cover (shows in your grid preview)', type: 'cover' },
    ],
    onSave: (b) => save_('ideas', i, b),
    onDelete: i.id ? () => api(`/api/studio/ideas/${i.id}`, { method: 'DELETE' }) : null,
    // Saves the form, then opens the scheduler with the caption, note and cover filled in.
    extra: (run, read) => (i.stage === 'posted' ? null : el('button', { class: 'btn', type: 'button', onclick: () => run(async () => {
      const saved = await save_('ideas', i, read());
      if (saved.post_id) { openComposer(saved.post_id); return; }
      let at = null;
      if (saved.plan_date) { at = asDate(saved.plan_date); at.setHours(12); if (at < new Date()) at = null; }
      openComposer(null, at, saved);
    }) }, i.post_id ? 'Open its post' : 'Schedule the video')) });
}
function renderIdeas(root) {
  const rows = byBrand(S.ideas);
  paint(root,
    head('Ideas', 'Every piece from first thought to posted.', el('button', { class: 'btn primary', onclick: () => editIdea() }, 'Add an idea')),
    brandFilter(),
    el('div', { class: 'board' }, S.lists.stages.map((st, k) => {
      let mine = rows.filter((i) => i.stage === st);
      const total = mine.length;
      if (st === 'posted') mine = mine.sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 12);
      const next = S.lists.stages[k + 1];
      return el('div', { class: 'bcol' }, el('div', { class: 'bcol-h' }, STAGE_NAME[st], el('span', {}, total)),
        mine.map((i) => el('div', { class: 'icard' },
          el('button', { class: 'linkrow', onclick: () => editIdea(i) },
            i.cover_id ? el('img', { src: `/media/${i.cover_id}`, alt: '', loading: 'lazy' }) : null,
            el('strong', {}, i.title), i.hook ? el('span', { class: 'hooktext' }, i.hook) : null),
          el('div', { class: 'meta' }, brandTag(i.brand_id), i.theme ? el('span', {}, i.theme) : null, i.plan_date ? el('span', {}, relDay(i.plan_date)) : null),
          next ? el('button', { class: 'linkish', onclick: act(() => save_('ideas', i, { stage: next })) }, `Mark ${STAGE_NAME[next].toLowerCase()}`) : null)),
        !mine.length ? el('p', { class: 'small pad' }, st === 'idea' ? 'Add the next thing on your mind.' : 'Nothing here.') : null);
    })));
}

// ---------- grid preview ----------
function renderFeed(root) {
  const linked = new Map(S.ideas.filter((i) => i.post_id).map((i) => [i.post_id, i]));
  const items = [];
  for (const i of S.ideas) if (i.plan_date && !['Story', 'Podcast'].includes(i.format) && !S.scheduledPosts.has(i.post_id)) items.push({ day: i.plan_date, sort: i.plan_date, title: i.title, brand_id: i.brand_id, img: i.cover_id, idea: i.stage === 'posted' ? null : i, live: i.stage === 'posted', open: () => editIdea(i) });
  for (const p of S.posts) {
    if (!p.scheduled_at || !p.targets.some((t) => t.platform === 'instagram')) continue;
    const i = linked.get(p.id);
    const day = dayOf(new Date(p.scheduled_at));
    items.push({ day, sort: `${day}T${p.scheduled_at}`, title: i?.title || p.note || firstCaption(p), brand_id: i?.brand_id, img: i?.cover_id || (p.thumb && !p.thumb.deleted_at ? p.thumb.id : null),
      video: p.media && !p.media.deleted_at ? p.media.id : null, live: ['done', 'partial'].includes(p.status), open: () => openComposer(p.id) });
  }
  const list = byBrand(items).sort((a, b) => b.sort.localeCompare(a.sort)).slice(0, 30);
  let dragged = null;
  const cell = (x) => {
    const n = el('button', { class: `gcell${x.live ? ' live' : ''}`, draggable: x.idea ? 'true' : null, title: x.title, onclick: x.open },
      x.img ? el('img', { src: `/media/${x.img}`, alt: '', loading: 'lazy' }) : x.video ? el('video', { src: `/media/${x.video}#t=0.5`, muted: true, preload: 'metadata' }) : el('span', { class: 'gtext' }, x.title),
      el('span', { class: 'gday' }, x.live ? 'Posted' : fmtDay(x.day)));
    if (x.idea) {
      n.addEventListener('dragstart', (e) => { dragged = x.idea; e.dataTransfer.setData('text/plain', x.idea.id); e.dataTransfer.effectAllowed = 'move'; });
      n.addEventListener('dragover', (e) => { if (dragged && dragged.id !== x.idea.id) { e.preventDefault(); n.classList.add('over'); } });
      n.addEventListener('dragleave', () => n.classList.remove('over'));
      n.addEventListener('drop', (e) => { e.preventDefault(); if (dragged && dragged.id !== x.idea.id) act(() => api('/api/studio/ideas/swap', { method: 'POST', body: { a: dragged.id, b: x.idea.id } }))(); });
    }
    return n;
  };
  paint(root,
    head('Grid preview', 'How your Instagram grid will look, newest first.', el('button', { class: 'btn', onclick: () => editIdea() }, 'Add an idea')),
    brandFilter(),
    list.length ? el('div', { class: 'gridwrap' }, el('div', { class: 'igrid' }, list.map(cell)),
      el('p', { class: 'small' }, 'Drag one planned piece onto another to swap their days. On your phone, open a piece and change its day. This shows what you plan and post here, not older posts already on Instagram.'))
      : empty('Give an idea a day and a cover, and it shows up here.', 'Go to ideas', () => go('ideas')));
}

// ---------- hook bank ----------
function editHook(h = {}) {
  openForm({ title: h.id ? 'Edit hook' : 'Save a hook', row: h, fields: [
    { key: 'text', label: 'Hook', type: 'area', rows: 3, hint: 'Use [brackets] for the part you swap out' },
    { key: 'kind', label: 'Type', type: 'select', options: opts(S.lists.hookKinds) },
    { key: 'source', label: 'Where you saw it', hint: 'Link or name' },
    { key: 'notes', label: 'Why it works', type: 'area', rows: 2 }],
  onSave: (b) => save_('hooks', h, b), onDelete: h.id ? () => api(`/api/studio/hooks/${h.id}`, { method: 'DELETE' }) : null });
}
function renderHooks(root) {
  const chip = (k, l) => el('button', { class: `fchip${F.kind === k ? ' on' : ''}`, 'aria-pressed': F.kind === k ? 'true' : 'false', onclick: () => { F.kind = k; refresh(); } }, l);
  const rows = S.hooks.filter((h) => !F.kind || h.kind === F.kind);
  paint(root,
    head('Hook bank', 'First lines worth reusing.', el('button', { class: 'btn primary', onclick: () => editHook() }, 'Save a hook')),
    el('div', { class: 'filters' }, chip('', 'All'), S.lists.hookKinds.map((k) => chip(k, k))),
    rows.length ? el('div', { class: 'hooks' }, rows.map((h) => el('div', { class: 'hcard' },
      el('button', { class: 'linkrow htext', onclick: () => editHook(h) }, h.text),
      h.notes ? el('p', { class: 'small' }, h.notes) : null,
      el('div', { class: 'meta' }, h.kind ? el('span', {}, h.kind) : null, h.source ? (/^https?:\/\//.test(h.source) ? el('a', { href: h.source, target: '_blank', rel: 'noopener noreferrer' }, 'Source') : el('span', {}, h.source)) : null),
      el('div', {}, el('button', { class: 'btn small', onclick: () => editIdea({ hook: h.text }) }, 'Use in a new idea'))))) : empty('No hooks of this type yet.', 'Save a hook', () => editHook()));
}

// ---------- brand deals ----------
function editDeal(d = {}) {
  openForm({ title: d.id ? d.company : 'New brand deal', row: { stage: 'talking', brand_id: F.brand, ...d }, saveLabel: d.id ? 'Save' : 'Add deal', fields: [
    { key: 'company', label: 'Who is it with?', required: true }, { key: 'amount_cents', label: `Fee (${S.profile.currency})`, type: 'money' },
    { key: 'stage', label: 'Stage', type: 'select', required: true, options: S.lists.dealStages.map((x) => [x, DEAL_NAME[x]]) }, brandField('For which of your brands?'),
    { key: 'due_day', label: 'Content due', type: 'date' }, { key: 'paid_day', label: 'Paid on', type: 'date' },
    { key: 'deliverables', label: 'What you agreed to make', type: 'area', rows: 3 }, { key: 'contact', label: 'Contact', hint: 'Name or email', full: true }, { key: 'notes', label: 'Notes', type: 'area', rows: 3 }],
  onSave: (b) => save_('deals', d, b), onDelete: d.id ? () => api(`/api/studio/deals/${d.id}`, { method: 'DELETE' }) : null });
}
function renderDeals(root) {
  const rows = byBrand(S.deals);
  const year = today().slice(0, 4);
  const at = (st) => rows.filter((d) => d.stage === st);
  const paid = at('paid').filter((d) => d.paid_day?.startsWith(year));
  const next = rows.filter((d) => d.due_day && ['talking', 'agreed'].includes(d.stage))[0];
  const nextStep = { talking: 'agreed', agreed: 'delivered', delivered: 'paid' };
  const row = (d) => el('div', { class: 'line deal' },
    el('button', { class: 'grow linkrow', onclick: () => editDeal(d) }, el('strong', {}, d.company), d.deliverables ? el('span', { class: 'small' }, d.deliverables.split('\n')[0]) : null),
    brandTag(d.brand_id),
    d.stage === 'paid' ? el('span', { class: 'small' }, `Paid ${fmtDay(d.paid_day)}`) : d.due_day && d.stage !== 'delivered' ? el('span', { class: `pill${d.due_day < today() ? ' late' : ''}` }, `${d.due_day < today() ? 'Overdue' : 'Due'} ${fmtDay(d.due_day)}`) : null,
    el('span', { class: 'amt' }, money(d.amount_cents)),
    nextStep[d.stage] ? el('button', { class: 'btn small', onclick: act(() => save_('deals', d, nextStep[d.stage] === 'paid' ? { stage: 'paid', paid_day: today() } : { stage: nextStep[d.stage] })) }, { agreed: 'Mark agreed', delivered: 'Mark delivered', paid: 'Mark paid' }[nextStep[d.stage]]) : null);
  paint(root,
    head('Brand deals', 'A deal marked paid is added to your income automatically.', el('button', { class: 'btn primary', onclick: () => editDeal() }, 'Add a deal')),
    brandFilter(),
    el('div', { class: 'stats' }, stat(`Paid in ${year}`, money(sum(paid)), `${paid.length} ${paid.length === 1 ? 'deal' : 'deals'}`), stat('Owed to you', money(sum(at('delivered'))), 'Delivered, not paid'),
      stat('Agreed', money(sum(at('agreed'))), 'Still to deliver'), stat('Next due', next ? fmtDay(next.due_day) : 'None', next?.company)),
    rows.length ? ['delivered', 'agreed', 'talking', 'paid'].filter((st) => at(st).length).map((st) => el('div', { class: 'panel' }, el('div', { class: 'panel-head' }, el('h3', {}, DEAL_NAME[st])), at(st).map(row)))
      : empty('Track a deal from first message to paid.', 'Add a deal', () => editDeal()));
}

// ---------- income ----------
function editIncome(x = {}) {
  if (x.deal_id) { editDeal(S.deals.find((d) => d.id === x.deal_id)); return; }
  openForm({ title: x.id ? 'Edit income' : 'Add income', row: { day: today(), brand_id: F.brand, ...x }, saveLabel: x.id ? 'Save' : 'Add income', fields: [
    { key: 'amount_cents', label: `Amount (${S.profile.currency})`, type: 'money', required: true }, { key: 'day', label: 'Date', type: 'date', required: true },
    { key: 'source', label: 'Source', type: 'select', required: true, options: opts(S.lists.sources) }, brandField(),
    { key: 'label', label: 'Description', hint: 'e.g. Amazon storefront, December', full: true }],
  onSave: (b) => { if (!b.amount_cents) throw new Error('Enter an amount.'); return save_('income', x, b); },
  onDelete: x.id ? () => api(`/api/studio/income/${x.id}`, { method: 'DELETE' }) : null });
}
function renderIncome(root) {
  const thisYear = Number(today().slice(0, 4));
  const year = F.incomeYear || thisYear;
  const rows = byBrand(S.income).filter((x) => x.day.startsWith(String(year)));
  const months = Array.from({ length: 12 }, (_, k) => sum(rows.filter((x) => Number(x.day.slice(5, 7)) === k + 1)));
  const max = Math.max(...months, 1);
  const top = months.indexOf(Math.max(...months));
  const total = sum(rows);
  const sources = S.lists.sources.map((s) => [s, sum(rows.filter((x) => x.source === s))]).filter((x) => x[1]).sort((a, b) => b[1] - a[1]);
  const mName = (k, f = 'short') => new Date(year, k, 1).toLocaleDateString([], { month: f });
  const setYear = (y) => { F.incomeYear = y; refresh(); };
  const thisMonth = year === thisYear ? Number(today().slice(5, 7)) - 1 : top;
  paint(root,
    head('Income', `All your money in for ${year}.`, el('button', { class: 'btn small', 'aria-label': 'Previous year', onclick: () => setYear(year - 1) }, '‹'), el('span', { class: 'mono' }, year),
      el('button', { class: 'btn small', 'aria-label': 'Next year', onclick: () => setYear(year + 1) }, '›'), el('button', { class: 'btn primary', onclick: () => editIncome() }, 'Add income')),
    brandFilter(),
    ...(rows.length ? [
      el('div', { class: 'stats' }, stat(`Earned in ${year}`, money(total), `${rows.length} ${rows.length === 1 ? 'payment' : 'payments'}`),
        stat(year === thisYear ? 'This month' : 'Best month', money(months[thisMonth]), mName(thisMonth, 'long')), stat('Top source', sources[0] ? sources[0][0] : 'None', sources[0] ? `${Math.round((sources[0][1] / total) * 100)}% of the year` : '')),
      el('div', { class: 'cols' },
        el('div', { class: 'panel' }, el('div', { class: 'panel-head' }, el('h3', {}, 'By month')),
          el('div', { class: 'mbars' }, months.map((v, k) => el('div', { class: 'mb', tabindex: 0, 'aria-label': `${mName(k, 'long')}: ${money(v)}` },
            el('span', { class: 'tip' }, `${mName(k)}: ${money(v)}`), el('span', { class: 'mv' }, k === top && v ? money(v) : ''), el('i', { style: `height:${(v / max) * 150}px` }), el('span', { class: 'ml' }, mName(k, 'narrow')))))),
        el('div', { class: 'panel' }, el('div', { class: 'panel-head' }, el('h3', {}, 'Where it comes from')),
          sources.map(([s, v]) => el('div', { class: 'hbar' }, el('span', { class: 'hbar-l' }, s), el('span', { class: 'hbar-t' }, el('i', { style: `width:${(v / sources[0][1]) * 100}%` })), el('span', { class: 'hbar-v' }, money(v)))))),
      el('div', { class: 'panel' }, el('div', { class: 'panel-head' }, el('h3', {}, 'Every payment')),
        rows.map((x) => el('button', { class: 'line', onclick: () => editIncome(x) }, el('span', { class: 'when' }, fmtDay(x.day)), el('span', { class: 'grow' }, x.label || x.source, x.label ? el('span', { class: 'small' }, ` ${x.source}`) : null), brandTag(x.brand_id), el('span', { class: 'amt' }, money(x.amount_cents)))))]
      : [empty(`Nothing recorded for ${year}${F.brand ? ' for this brand' : ''}. Add affiliate payouts, YouTube, merch or anything else you earn.`, 'Add income', () => editIncome())]));
}

// ---------- settings ----------
async function openSettings() {
  if (!S) await loadStudio();
  openForm({ title: 'Settings', row: S.profile, fields: [
    { key: 'app_name', label: 'App name', required: true }, { key: 'owner_name', label: 'Your name', required: true },
    { key: 'currency', label: 'Currency (changes the symbol, not the amounts)', type: 'select', required: true, options: opts(['USD', 'EUR', 'GBP', 'CAD', 'NGN']), full: true }],
  onSave: (b) => api('/api/studio/profile', { method: 'PUT', body: b }) });
  const list = el('div', { class: 'field full' });
  const fail = (e) => toast(e.message);
  const draw = () => list.replaceChildren(el('span', { class: 'lbl' }, 'Your brands'),
    ...S.brands.map((b) => {
      const name = el('input', { type: 'text', value: b.name, 'aria-label': 'Brand name' });
      const color = el('input', { type: 'color', value: b.color, 'aria-label': `Color for ${b.name}` });
      const upd = () => save_('brands', b, { name: name.value, color: color.value }).then((n) => Object.assign(b, n)).catch((e) => { name.value = b.name; fail(e); });
      name.addEventListener('change', upd); color.addEventListener('change', upd);
      const rm = el('button', { class: 'btn small danger', type: 'button', onclick: async () => {
        if (rm.dataset.armed !== '1') { rm.dataset.armed = '1'; rm.textContent = 'Click again'; setTimeout(() => { rm.dataset.armed = ''; rm.textContent = 'Remove'; }, 4000); return; }
        try { await api(`/api/studio/brands/${b.id}`, { method: 'DELETE' }); S.brands = S.brands.filter((x) => x !== b); draw(); } catch (e) { fail(e); }
      } }, 'Remove');
      return el('div', { class: 'brow' }, color, name, rm);
    }),
    el('div', {}, el('button', { class: 'btn small', type: 'button', onclick: async () => { try { S.brands.push(await save_('brands', null, { name: 'New brand', color: '#6b6f76' })); draw(); } catch (e) { fail(e); } } }, 'Add a brand')),
    el('p', { class: 'small' }, 'Brand changes save as you make them. ', el('a', { href: '/api/studio/export' }, 'Download a copy of your ideas, hooks, deals and income')));
  draw();
  document.querySelector('dialog.form .form-grid').append(list);
}
document.getElementById('openSettings').addEventListener('click', () => openSettings().catch((e) => toast(e.message)));
