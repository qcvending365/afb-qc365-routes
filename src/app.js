import { createStore } from './store.js';
import { evaluateReminders, validateVisit, checklistFor, issuesIn, fmtTime, fmtDay, parseTime } from './rules.js';
import { buildBrief } from './brief.js';

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const app = $('#app');
const live = $('#live');
let config;
let store;
let state;
let currentView = null;

/* ---------- clock (supports ?at=HH:MM for demos) ---------- */
function now() {
  const at = sessionStorage.getItem('demo-at');
  return at ? parseTime(at, new Date()) : new Date();
}
function todayKey(d = now()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/* ---------- state ---------- */
const visitKey = (routeId, stopId) => `${todayKey()}:${routeId}:${stopId}`;
const getVisit = (routeId, stopId) => state.visits[visitKey(routeId, stopId)] || null;
function ensureVisit(routeId, stopId) {
  const k = visitKey(routeId, stopId);
  state.visits[k] ||= { id: uid(), date: todayKey(), routeId, stopId, status: 'draft', checks: {}, issueNotes: '', notes: '', photos: [], startedAt: now().toISOString() };
  return state.visits[k];
}
function save() {
  if (!store.save(state)) announce('Warning: this phone could not save the visit. Storage may be full or turned off.');
}
function seedIfNeeded() {
  const today = todayKey();
  if (state.seededFor === today) return;
  // Keep two weeks of device-local history, drop the rest.
  const cutoff = new Date(now()); cutoff.setDate(cutoff.getDate() - 14);
  for (const [k, v] of Object.entries(state.visits)) if (new Date(v.date) < cutoff) delete state.visits[k];
  for (const s of config.demoSeed?.visits || []) {
    const k = visitKey(s.routeId, s.stopId);
    if (state.visits[k]) continue;
    const done = parseTime(s.completedAt, now());
    state.visits[k] = {
      id: uid(), date: today, routeId: s.routeId, stopId: s.stopId, status: 'complete', sample: true,
      checks: { ...s.checks }, issueNotes: s.issueNotes || '', notes: s.notes || '',
      photos: (s.photos || []).map((p) => ({ id: uid(), src: p.src, alt: p.alt, takenAt: done.toISOString() })),
      startedAt: new Date(done.getTime() - 10 * 60000).toISOString(), completedAt: done.toISOString()
    };
  }
  state.seededFor = today;
  save();
}

const findRoute = (id) => config.routes.find((r) => r.id === id);
const reminders = () => evaluateReminders(config, getVisit, now());
function stopStatus(route, stop) {
  const v = getVisit(route.id, stop.id);
  if (!v) return { cls: 'open', text: 'Not started' };
  if (v.status === 'draft') return { cls: 'draft', text: 'In progress' };
  const n = issuesIn(config, stop, v).length;
  return n ? { cls: 'issue', text: `Done, ${plural(n, 'issue')}` } : { cls: 'done', text: 'Done' };
}

/* ---------- a11y helpers ---------- */
function announce(msg) {
  live.textContent = '';
  setTimeout(() => { live.textContent = msg; }, 60);
}
function focusHeading() {
  const h = $('h1', app);
  if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
  window.scrollTo(0, 0);
}
function setTitle(t) { document.title = `${t} | ${config.brand.appTitle}`; }

/* ---------- router ---------- */
function render() {
  const hash = location.hash || '#/';
  if (!hash.startsWith('#/')) return; // in-page anchors, not routes
  const parts = hash.slice(2).split('/').filter(Boolean).map(decodeURIComponent);
  let html;
  if (parts[0] === 'route' && parts[2] === 'stop') html = viewVisit(parts[1], parts[3]);
  else if (parts[0] === 'route') html = viewRoute(parts[1]);
  else if (parts[0] === 'owner') html = viewOwner();
  else html = viewHome();
  app.innerHTML = html;
  hydratePhotos();
  if (currentView !== hash) focusHeading();
  currentView = hash;
  const pending = sessionStorage.getItem('announce');
  if (pending) { sessionStorage.removeItem('announce'); announce(pending); }
}
function go(hash, message) {
  if (message) sessionStorage.setItem('announce', message);
  if (location.hash === hash) render(); else location.hash = hash;
}

/* ---------- views ---------- */
function reminderList(list, emptyText) {
  if (!list.length) return emptyText ? `<p class="muted">${esc(emptyText)}</p>` : '';
  return `<ul class="reminders">${list.map((r) => `<li class="${esc(r.severity)}">${esc(r.text)}</li>`).join('')}</ul>`;
}

function viewHome() {
  setTitle('Home');
  return `
    <h1>${esc(config.brand.appTitle)}</h1>
    <p class="lead">${esc(config.brand.tagline || '')}</p>
    <h2>Drivers: choose your route</h2>
    <ul class="stop-list">
      ${config.routes.map((r) => {
        const done = r.stops.filter((s) => getVisit(r.id, s.id)?.status === 'complete').length;
        return `<li><a class="stop-link" href="#/route/${encodeURIComponent(r.id)}">
          <span class="name">${esc(r.name)}</span>
          <span class="meta">${esc(r.driver || '')}${r.driver ? '. ' : ''}${done} of ${r.stops.length} visits complete</span></a></li>`;
      }).join('')}
    </ul>
    <h2>Owner</h2>
    <a class="btn primary big" href="#/owner">Open owner view for ${esc(config.owner.name)}</a>
    <p class="muted">Demo only: there is no sign-in. In production, drivers and the owner sign in and only see what they are allowed to see.</p>`;
}

function viewRoute(routeId) {
  const route = findRoute(routeId);
  if (!route) return notFound('That route link is not valid.');
  setTitle(route.name);
  const done = route.stops.filter((s) => getVisit(route.id, s.id)?.status === 'complete').length;
  const pct = Math.round((done / route.stops.length) * 100);
  const mine = reminders().filter((r) => r.routeId === route.id && r.audience.includes('driver'));
  return `
    <h1>${esc(route.name)}</h1>
    <p class="lead">${esc(route.driver || '')}${route.driver ? '. ' : ''}${esc(fmtDay(now(), config.brand.locale))}</p>
    <p><strong>${done} of ${route.stops.length} visits complete.</strong></p>
    <div class="progress" aria-hidden="true"><span style="width:${pct}%"></span></div>
    ${mine.length ? `<h2>Reminders</h2>${reminderList(mine)}` : ''}
    <h2>Stops</h2>
    <ol class="stop-list">
      ${route.stops.map((s, i) => {
        const st = stopStatus(route, s);
        return `<li><a class="stop-link" href="#/route/${encodeURIComponent(route.id)}/stop/${encodeURIComponent(s.id)}">
          <span class="name">${i + 1}. ${esc(s.name)}</span>
          <span class="meta">${esc(s.address || '')}</span>
          ${s.window ? `<span class="meta">Window: ${esc(s.window)}</span>` : ''}
          <span class="badge ${st.cls}"><span class="visually-hidden">Status: </span>${esc(st.text)}</span></a></li>`;
      }).join('')}
    </ol>`;
}

function viewVisit(routeId, stopId) {
  const route = findRoute(routeId);
  const stop = route?.stops.find((s) => s.id === stopId);
  if (!stop) return notFound('That stop link is not valid.');
  setTitle(stop.name);
  const idx = route.stops.indexOf(stop);
  const v = getVisit(route.id, stop.id);
  const items = checklistFor(config, stop);
  const complete = v?.status === 'complete';
  const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(stop.address || stop.name)}`;
  const backHref = `#/route/${encodeURIComponent(route.id)}`;

  const details = `
    <section aria-labelledby="h-details">
      <h2 id="h-details">Stop details</h2>
      <div class="panel"><dl class="facts">
        ${stop.address ? `<dt>Address</dt><dd>${esc(stop.address)}</dd>` : ''}
        ${stop.window ? `<dt>Window</dt><dd>${esc(stop.window)}</dd>` : ''}
        ${stop.contact ? `<dt>Contact</dt><dd>${esc(stop.contact)}</dd>` : ''}
        ${stop.notes ? `<dt>Notes</dt><dd>${esc(stop.notes)}</dd>` : ''}
      </dl></div>
      <div class="btn-row">
        ${stop.address ? `<a class="btn" href="${mapUrl}" target="_blank" rel="noopener">Open map for ${esc(stop.name)}</a>` : ''}
        ${stop.phone ? `<a class="btn" href="tel:${esc(stop.phone.replace(/[^\d+]/g, ''))}">Call ${esc(stop.contact || stop.name)}</a>` : ''}
      </div>
    </section>`;

  if (complete) {
    return `
      <h1>${esc(stop.name)}</h1>
      <p class="lead">Stop ${idx + 1} of ${route.stops.length}, ${esc(route.name)}</p>
      <p class="panel"><span class="badge done">Visit complete</span><br>Completed at ${esc(fmtTime(new Date(v.completedAt), config.brand.locale))}${v.sample ? ' (sample data)' : ''}.</p>
      ${visitSummary(stop, v)}
      ${details}
      <a class="btn primary big" href="${backHref}">Back to ${esc(route.name)}</a>
      <button class="btn" type="button" data-action="reopen" data-route="${esc(route.id)}" data-stop="${esc(stop.id)}">Reopen this visit to make changes</button>`;
  }

  const val = v || { checks: {}, issueNotes: '', notes: '', photos: [] };
  return `
    <h1>${esc(stop.name)}</h1>
    <p class="lead">Stop ${idx + 1} of ${route.stops.length}, ${esc(route.name)}</p>
    ${details}
    <form id="visit-form" data-route="${esc(route.id)}" data-stop="${esc(stop.id)}" novalidate>
      <h2 id="h-check">Checklist</h2>
      <p class="muted">For each item, choose Done or Issue.</p>
      ${items.map((item, i) => `
        <fieldset class="check">
          <legend>${i + 1}. ${esc(item.label)}${item.requiresPhoto ? '<span class="req-note">Photo required</span>' : ''}</legend>
          <div class="seg">
            <input type="radio" id="item-${esc(item.id)}-ok" name="check-${esc(item.id)}" value="ok" ${val.checks[item.id] === 'ok' ? 'checked' : ''}>
            <label for="item-${esc(item.id)}-ok">Done</label>
            <input type="radio" id="item-${esc(item.id)}-issue" name="check-${esc(item.id)}" value="issue" ${val.checks[item.id] === 'issue' ? 'checked' : ''}>
            <label for="item-${esc(item.id)}-issue">Issue</label>
          </div>
        </fieldset>`).join('')}

      <h2 id="h-issue">Issue details</h2>
      <label class="field" for="issue-notes">Describe any issue (required if you chose Issue)</label>
      <textarea id="issue-notes" name="issueNotes" autocomplete="off">${esc(val.issueNotes)}</textarea>

      <h2 id="h-photos">Photos</h2>
      <div id="photo-area">${photoEditor(val.photos)}</div>
      <div class="btn-row">
        <button class="btn" type="button" id="take-photo" data-action="pick" data-input="camera-input">Take photo</button>
        <button class="btn" type="button" data-action="pick" data-input="library-input">Upload photo from phone</button>
      </div>
      <input class="file-input" type="file" id="camera-input" accept="image/*" capture="environment" tabindex="-1" aria-hidden="true">
      <input class="file-input" type="file" id="library-input" accept="image/*" multiple tabindex="-1" aria-hidden="true">

      <h2 id="h-notes">Other notes</h2>
      <label class="field" for="visit-notes">Notes for the office (optional)</label>
      <textarea id="visit-notes" name="notes" autocomplete="off">${esc(val.notes)}</textarea>

      <div id="errors" tabindex="-1"></div>
      <button class="btn primary big" type="submit">Complete visit</button>
      <a class="btn" href="${backHref}">Save and go back to ${esc(route.name)}</a>
      <p class="muted">Your answers save on this phone as you go.</p>
    </form>`;
}

function photoEditor(photos) {
  if (!photos.length) return '<p class="muted">No photos added yet.</p>';
  return `<p>${plural(photos.length, 'photo')} added.</p>
    <ul class="photo-grid">${photos.map((p, i) => `
      <li>
        <img ${p.src ? `src="${esc(p.src)}"` : `data-photo-id="${esc(p.id)}"`} alt="${esc(p.alt || `Photo ${i + 1}`)}">
        <label class="field" for="alt-${esc(p.id)}">Describe photo ${i + 1} (optional)</label>
        <input type="text" id="alt-${esc(p.id)}" data-alt-for="${esc(p.id)}" value="${esc(p.userAlt || '')}" placeholder="For example: damaged box">
        <button class="btn danger small" type="button" data-action="remove-photo" data-photo="${esc(p.id)}">Remove photo ${i + 1}</button>
      </li>`).join('')}</ul>`;
}

function visitSummary(stop, v) {
  const items = checklistFor(config, stop);
  return `
    <h2>Checklist results</h2>
    <ul>${items.map((i) => `<li>${esc(i.label)}: <strong>${v.checks[i.id] === 'issue' ? 'Issue' : v.checks[i.id] === 'ok' ? 'Done' : 'Not answered'}</strong></li>`).join('')}</ul>
    ${v.issueNotes ? `<h3>Issue details</h3><p>${esc(v.issueNotes)}</p>` : ''}
    ${v.notes ? `<h3>Notes</h3><p>${esc(v.notes)}</p>` : ''}
    <h3>Photos</h3>
    ${(v.photos || []).length ? `<ul class="thumbs">${v.photos.map((p, i) => `<li><img ${p.src ? `src="${esc(p.src)}"` : `data-photo-id="${esc(p.id)}"`} alt="${esc(p.alt || `Photo ${i + 1}`)}"></li>`).join('')}</ul>` : '<p class="muted">No photos.</p>'}`;
}

function viewOwner() {
  setTitle(`Owner view`);
  const rems = reminders().filter((r) => r.audience.includes('owner'));
  const brief = buildBrief(config, getVisit, rems, now());
  let total = 0; let done = 0; const issueStops = [];
  for (const r of config.routes) for (const s of r.stops) {
    total++;
    const v = getVisit(r.id, s.id);
    if (v?.status === 'complete') { done++; if (issuesIn(config, s, v).length) issueStops.push({ r, s, v }); }
  }
  const base = location.href.split('#')[0];
  const speech = 'speechSynthesis' in window;
  return `
    <h1>Owner view: ${esc(config.owner.name)}</h1>
    <p class="lead">${esc(fmtDay(now(), config.brand.locale))}</p>

    <section aria-labelledby="h-glance">
      <h2 id="h-glance">Today at a glance</h2>
      <ul>
        <li>${done} of ${total} visits complete</li>
        <li>${plural(issueStops.length, 'stop')} with issues</li>
        <li>${plural(rems.length, 'reminder')}</li>
      </ul>
    </section>

    <section aria-labelledby="h-brief">
      <h2 id="h-brief">Plain-text brief</h2>
      <div class="btn-row">
        ${speech ? `<button class="btn primary" type="button" data-action="speak" aria-pressed="false">Read brief aloud</button>` : ''}
        <button class="btn" type="button" data-action="copy-brief">Copy brief</button>
        ${navigator.share ? `<button class="btn" type="button" data-action="share-brief">Share brief</button>` : ''}
        <button class="btn" type="button" data-action="download-brief">Download brief as text file</button>
      </div>
      <div class="brief" id="brief-text">${esc(brief)}</div>
    </section>

    <section aria-labelledby="h-rem">
      <h2 id="h-rem">Reminders</h2>
      ${reminderList(rems, 'No reminders right now.')}
    </section>

    <section aria-labelledby="h-issues">
      <h2 id="h-issues">Issues</h2>
      ${issueStops.length ? issueStops.map(({ r, s, v }) => `
        <div class="card">
          <h3>${esc(s.name)}, ${esc(r.name)}</h3>
          <p>${esc(issuesIn(config, s, v).map((i) => i.label).join('; '))}</p>
          ${v.issueNotes ? `<p><strong>Driver note:</strong> ${esc(v.issueNotes)}</p>` : ''}
          ${(v.photos || []).length ? `<ul class="thumbs">${v.photos.map((p, i) => `<li><img ${p.src ? `src="${esc(p.src)}"` : `data-photo-id="${esc(p.id)}"`} alt="${esc(p.alt || `Photo ${i + 1}`)}"></li>`).join('')}</ul>` : ''}
        </div>`).join('') : '<p class="muted">No issues reported today.</p>'}
    </section>

    <section aria-labelledby="h-routes">
      <h2 id="h-routes">Routes</h2>
      ${config.routes.map((r) => `
        <h3>${esc(r.name)}${r.driver ? `, ${esc(r.driver)}` : ''}</h3>
        ${r.stops.map((s) => {
          const st = stopStatus(r, s);
          const v = getVisit(r.id, s.id);
          if (v?.status === 'complete') {
            return `<details><summary>${esc(s.name)}: ${esc(st.text)}</summary><div>
              <p>Completed at ${esc(fmtTime(new Date(v.completedAt), config.brand.locale))}${v.sample ? ' (sample data)' : ''}.</p>
              ${visitSummary(s, v).replace(/<h2>/g, '<h4>').replace(/<\/h2>/g, '</h4>').replace(/<h3>/g, '<h4>').replace(/<\/h3>/g, '</h4>')}
            </div></details>`;
          }
          return `<p class="card">${esc(s.name)}: ${esc(st.text)}${s.window ? `. Window ${esc(s.window)}` : ''}</p>`;
        }).join('')}`).join('')}
    </section>

    <section aria-labelledby="h-links">
      <h2 id="h-links">Driver route links</h2>
      <p>Send each driver the link for their route. It opens in Safari or Chrome.</p>
      ${config.routes.map((r) => {
        const url = `${base}#/route/${encodeURIComponent(r.id)}`;
        return `<div class="card"><h3>${esc(r.name)}</h3><p><code class="link">${esc(url)}</code></p>
          <button class="btn small" type="button" data-action="copy" data-text="${esc(url)}" data-label="${esc(r.name)} link">Copy ${esc(r.name)} link</button></div>`;
      }).join('')}
    </section>

    <section aria-labelledby="h-demo">
      <h2 id="h-demo">Demo tools</h2>
      <p class="muted">${esc(config.demoNotice || 'Demo data is stored on this device only.')}</p>
      <button class="btn" type="button" data-action="export">Download today's records (JSON)</button>
      <button class="btn danger" type="button" data-action="reset">Reset demo data on this device</button>
    </section>`;
}

function notFound(msg) {
  setTitle('Not found');
  return `<h1>Page not found</h1><p>${esc(msg)}</p><a class="btn primary" href="#/">Go to home</a>`;
}

/* ---------- photos ---------- */
async function hydratePhotos() {
  for (const img of app.querySelectorAll('img[data-photo-id]')) {
    const data = await store.getPhoto(img.dataset.photoId);
    if (data) img.src = data;
  }
}

async function fileToJpeg(file, max = 1600, quality = 0.8) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function addPhotos(form, files) {
  const { route: routeId, stop: stopId } = form.dataset;
  const route = findRoute(routeId);
  const stop = route.stops.find((s) => s.id === stopId);
  const v = ensureVisit(routeId, stopId);
  announce(files.length > 1 ? `Adding ${files.length} photos…` : 'Adding photo…');
  let added = 0;
  for (const file of files) {
    try {
      const data = await fileToJpeg(file);
      const id = uid();
      await store.putPhoto(id, data);
      const t = new Date();
      v.photos.push({ id, takenAt: t.toISOString(), alt: `Photo ${v.photos.length + 1} from ${stop.name}, added at ${fmtTime(t, config.brand.locale)}` });
      added++;
    } catch {
      announce('That photo could not be added. Try another photo.');
    }
  }
  save();
  $('#photo-area').innerHTML = photoEditor(v.photos);
  hydratePhotos();
  refreshErrors(form);
  if (added) announce(`${plural(added, 'photo')} added. ${plural(v.photos.length, 'photo')} total.`);
}

/* ---------- read aloud ---------- */
function speak(text, btn) {
  const synth = window.speechSynthesis;
  const setBtn = (on) => { btn.setAttribute('aria-pressed', String(on)); btn.textContent = on ? 'Stop reading' : 'Read brief aloud'; };
  if (synth.speaking || synth.pending) { synth.cancel(); setBtn(false); return; }
  // Short chunks avoid Chrome cutting off long utterances.
  const chunks = text.replace(/^- /gm, '').split(/\n+/).flatMap((line) => line.match(/[^.!?]+[.!?]*/g) || []).map((s) => s.trim()).filter(Boolean);
  chunks.forEach((c, i) => {
    const u = new SpeechSynthesisUtterance(c);
    u.lang = config.brand.locale || 'en-US';
    u.rate = 0.95;
    if (i === chunks.length - 1) { u.onend = () => setBtn(false); u.onerror = () => setBtn(false); }
    synth.speak(u);
  });
  setBtn(true);
}

/* ---------- clipboard / download ---------- */
async function copyText(text, label) {
  try {
    if (navigator.clipboard && window.isSecureContext) await navigator.clipboard.writeText(text);
    else {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy'); ta.remove();
      if (!ok) throw new Error('copy failed');
    }
    announce(`${label} copied.`);
  } catch {
    announce(`Could not copy ${label}. Select the text and copy it by hand.`);
  }
}
function download(name, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------- events ---------- */
let textTimer;
app.addEventListener('change', (e) => {
  const form = e.target.closest('#visit-form');
  if (!form) return;
  if (e.target.type === 'file') {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length) addPhotos(form, files);
    return;
  }
  if (e.target.type === 'radio') {
    const v = ensureVisit(form.dataset.route, form.dataset.stop);
    v.checks[e.target.name.replace(/^check-/, '')] = e.target.value;
    save();
    refreshErrors(form);
  }
});
app.addEventListener('input', (e) => {
  const form = e.target.closest('#visit-form');
  if (!form) return;
  const v = ensureVisit(form.dataset.route, form.dataset.stop);
  if (e.target.name === 'issueNotes' || e.target.name === 'notes') v[e.target.name] = e.target.value;
  if (e.target.dataset.altFor) {
    const p = v.photos.find((x) => x.id === e.target.dataset.altFor);
    if (p) { p.userAlt = e.target.value; p.alt = e.target.value.trim() || p.alt; }
  }
  clearTimeout(textTimer);
  textTimer = setTimeout(() => { save(); refreshErrors(form); }, 300);
});
function refreshErrors(form) {
  const box = $('#errors');
  if (!box || !box.innerHTML) return;
  const route = findRoute(form.dataset.route);
  const stop = route.stops.find((s) => s.id === form.dataset.stop);
  const errors = validateVisit(config, stop, ensureVisit(route.id, stop.id));
  if (!errors.length) { box.innerHTML = ''; box.className = ''; box.removeAttribute('role'); announce('Everything is filled in. You can complete the visit.'); return; }
  box.removeAttribute('role'); // update quietly; avoid re-alerting on every tap
  box.innerHTML = errorHtml(errors);
}
const errorHtml = (errors) => `<h2>${errors.length === 1 ? '1 thing' : `${errors.length} things`} to fix before completing</h2>
  <ul>${errors.map((er) => `<li><button type="button" data-action="focus" data-target="${esc(er.target)}">${esc(er.text)}</button></li>`).join('')}</ul>`;

app.addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.target;
  const route = findRoute(form.dataset.route);
  const stop = route.stops.find((s) => s.id === form.dataset.stop);
  const v = ensureVisit(route.id, stop.id);
  const errors = validateVisit(config, stop, v);
  const box = $('#errors');
  if (errors.length) {
    box.className = 'errors';
    box.setAttribute('role', 'alert');
    box.innerHTML = errorHtml(errors);
    box.focus();
    return;
  }
  v.status = 'complete';
  v.completedAt = now().toISOString();
  save();
  go(`#/route/${encodeURIComponent(route.id)}`, `Visit to ${stop.name} completed.`);
});
app.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const a = btn.dataset.action;
  if (a === 'pick') $(`#${btn.dataset.input}`).click();
  if (a === 'focus') { const t = document.getElementById(btn.dataset.target); if (t) { t.focus(); t.scrollIntoView({ block: 'center' }); } }
  if (a === 'remove-photo') {
    const form = $('#visit-form');
    const v = ensureVisit(form.dataset.route, form.dataset.stop);
    const i = v.photos.findIndex((p) => p.id === btn.dataset.photo);
    if (i >= 0) {
      const [p] = v.photos.splice(i, 1);
      if (!p.src) store.deletePhoto(p.id);
      save();
      $('#photo-area').innerHTML = photoEditor(v.photos);
      hydratePhotos();
      announce(`Photo removed. ${plural(v.photos.length, 'photo')} left.`);
      $('#take-photo').focus();
    }
  }
  if (a === 'reopen') {
    const v = getVisit(btn.dataset.route, btn.dataset.stop);
    v.status = 'draft'; delete v.completedAt; save();
    currentView = null;
    render();
    announce('Visit reopened. You can make changes and complete it again.');
  }
  if (a === 'speak') speak($('#brief-text').textContent, btn);
  if (a === 'copy-brief') copyText($('#brief-text').textContent, 'Brief');
  if (a === 'share-brief') navigator.share({ title: `${config.brand.name} brief`, text: $('#brief-text').textContent }).catch(() => {});
  if (a === 'download-brief') download(`${config.clientId}-brief-${todayKey()}.txt`, $('#brief-text').textContent);
  if (a === 'copy') copyText(btn.dataset.text, btn.dataset.label);
  if (a === 'export') {
    const today = Object.values(state.visits).filter((v) => v.date === todayKey());
    download(`${config.clientId}-visits-${todayKey()}.json`, JSON.stringify({ clientId: config.clientId, exportedAt: new Date().toISOString(), deviceLocal: true, visits: today }, null, 2), 'application/json');
  }
  if (a === 'reset') {
    if (!confirm('Erase all demo visits and photos on this device and restore the sample data?')) return;
    window.speechSynthesis?.cancel();
    store.clear().then(() => { state = { visits: {} }; seedIfNeeded(); currentView = null; render(); announce('Demo data reset.'); });
  }
});
$('#skip').addEventListener('click', (e) => { e.preventDefault(); $('#main').focus(); });
window.addEventListener('hashchange', () => { window.speechSynthesis?.cancel(); render(); });

/* ---------- boot ---------- */
async function init() {
  const at = new URLSearchParams(location.search).get('at');
  if (at && /^\d{1,2}:\d{2}$/.test(at)) sessionStorage.setItem('demo-at', at);
  try {
    const res = await fetch('config.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(res.status);
    config = await res.json();
  } catch {
    app.innerHTML = '<h1>Could not load the app settings</h1><p>Check your connection and reload the page.</p>';
    return;
  }
  document.documentElement.lang = (config.brand.locale || 'en').split('-')[0];
  const banner = $('#demo-banner');
  if (config.demo) {
    banner.textContent = config.demoNotice || 'Demo data is saved on this device only.';
    if (sessionStorage.getItem('demo-at')) banner.textContent += ` Demo clock set to ${sessionStorage.getItem('demo-at')}.`;
    banner.hidden = false;
  }
  store = createStore(config.clientId);
  state = store.load();
  state.visits ||= {};
  seedIfNeeded();
  render();
}
init();
