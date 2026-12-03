import { createStore } from './store.js';
import { evaluateReminders, validateVisit, checklistFor, issuesIn, fixedIn, openIssues, answerLabel, isFollowUp, ANSWERS, fmtTime, fmtDay, parseTime, teamWorkload } from './rules.js';
import { buildBrief } from './brief.js';
import { api } from './api.js';
import { esc, plural, whenText } from './ui.js';
import { stockForm, changeList, validateStock, stockPayload, syncResults, updateCard, cacheMachine, cachedMachine, copyBlock } from './stock.js';
import { adminView, adminLogin, collectMappings } from './admin.js';

const $ = (sel, el = document) => el.querySelector(sel);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const app = $('#app');
const live = $('#live');
let config;
let store;
let state;
let currentView = null;
let server = null;      // AFB server health, or null when running as a static site
let data = {};          // server data fetched for the current screen
let renderToken = 0;
let submitting = false;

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
    const day = new Date(now()); day.setDate(day.getDate() - (s.daysAgo || 0));
    const k = `${todayKey(day)}:${s.routeId}:${s.stopId}`;
    if (state.visits[k]) continue;
    const done = parseTime(s.completedAt, day);
    state.visits[k] = {
      id: uid(), date: todayKey(day), routeId: s.routeId, stopId: s.stopId, status: 'complete', sample: true,
      checks: { ...s.checks }, issueNotes: s.issueNotes || '', notes: s.notes || '',
      photos: (s.photos || []).map((p) => ({ id: uid(), src: p.src, alt: p.alt, takenAt: done.toISOString() })),
      startedAt: new Date(done.getTime() - 10 * 60000).toISOString(), completedAt: done.toISOString()
    };
  }
  state.seededFor = today;
  save();
}

const findRoute = (id) => config.routes.find((r) => r.id === id);
const allOpenIssues = () => openIssues(config, Object.values(state.visits), state.resolved || {});
const lowChange = () => {
  const out = [];
  for (const r of config.routes) for (const s of r.stops) {
    const v = getVisit(r.id, s.id);
    if (v?.status === 'complete' && isFollowUp(v.checks?.change) && !state.resolved?.[`${v.id}:change`]) out.push(s.name);
  }
  return out;
};
const reminders = () => evaluateReminders(config, getVisit, now());
function stopStatus(route, stop) {
  const v = getVisit(route.id, stop.id);
  if (!v) return { cls: 'open', text: 'Not started' };
  if (v.status === 'draft') return { cls: 'draft', text: 'In progress' };
  const n = issuesIn(config, stop, v).filter((i) => !state.resolved?.[`${v.id}:${i.id}`]).length;
  const f = fixedIn(config, stop, v).length;
  if (n) return { cls: 'issue', text: `Finished, ${plural(n, 'open issue')}` };
  return { cls: 'done', text: f ? `Done, ${f} fixed` : 'Done' };
}

/* ---------- a11y helpers ---------- */
let audioCtx = null;
function tone(kind) {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    const notes = kind === 'error' ? [[220, 0, 0.18], [196, 0.2, 0.25]] : kind === 'success' ? [[660, 0, 0.12], [880, 0.13, 0.16]] : [[520, 0, 0.08]];
    for (const [f, start, len] of notes) {
      const o = audioCtx.createOscillator(); const g = audioCtx.createGain();
      o.frequency.value = f; o.type = kind === 'error' ? 'square' : 'sine';
      const t = audioCtx.currentTime + start;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.15, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g).connect(audioCtx.destination); o.start(t); o.stop(t + len + 0.02);
    }
  } catch { /* no audio on this device */ }
}
const rateValue = () => (RATES.find(([k]) => k === (loadDisplay().rate || 'normal')) || RATES[1])[2];
function sayNow(text) {
  if (!('speechSynthesis' in window)) return;
  const synth = window.speechSynthesis;
  if (reading) return; // never talk over the brief
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = config?.brand?.locale || 'en-US';
  u.rate = rateValue();
  synth.speak(u);
}
/** Screen-reader announcement, plus optional spoken message and sound. kind: info, success or error. */
function announce(msg, kind = 'info') {
  live.textContent = '';
  setTimeout(() => { live.textContent = msg; }, 60);
  const d = loadDisplay();
  if (d.sounds) tone(kind);
  if (d.spoken) setTimeout(() => sayNow(msg), d.sounds ? 350 : 0);
}
function focusHeading() {
  const h = $('h1', app);
  if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
  window.scrollTo(0, 0);
}
function setTitle(t) { document.title = `${t} | ${config.brand.appTitle}`; }

/* ---------- router ---------- */
/** Fetch what a screen needs from the AFB server before drawing it (avoids redraws under a screen reader). */
async function loadData(parts) {
  const d = {};
  if (parts[0] === 'route' && parts[2] === 'stop') {
    const stop = findRoute(parts[1])?.stops.find((x) => x.id === parts[3]);
    if (stop?.machineId) {
      const cached = cachedMachine(config.clientId, stop.machineId);
      if (server) {
        const r = await api(`api/machines/${encodeURIComponent(stop.machineId)}/stock`);
        if (r.ok) { d.view = r.data; d.cachedAt = new Date().toISOString(); cacheMachine(config.clientId, r.data); d.online = true; }
      }
      if (!d.view && cached) { d.view = cached.view; d.cachedAt = cached.savedAt; d.online = false; }
      const v = getVisit(parts[1], parts[3]);
      if (server && v?.status === 'complete' && v.server?.saved) {
        const r = await api(`api/visits/${encodeURIComponent(v.id)}?revision=${v.revision || 0}`);
        if (r.ok) d.result = r.data;
      }
    }
  } else if (parts[0] === 'owner' && server) {
    const r = await api(`api/brief-data?date=${todayKey()}`);
    if (r.ok) d.report = r.data;
  } else if (parts[0] === 'admin' && server) {
    const [h, m, u, q] = await Promise.all([api('api/health'), api('api/admin/mappings', { admin: true }), api('api/admin/unmapped', { admin: true }), api('api/admin/queue', { admin: true })]);
    if (m.status === 401) d.adminLocked = m.data?.error || 'Admin key required';
    else if (h.ok && m.ok && u.ok && q.ok) Object.assign(d, { health: h.data, mappings: m.data, unmapped: u.data, queue: q.data });
    else d.adminError = 'Could not load admin data from the AFB server.';
  }
  return d;
}

async function render({ keepFocus = false } = {}) {
  const hash = location.hash || '#/';
  if (!hash.startsWith('#/')) return; // in-page anchors, not routes
  const token = ++renderToken;
  const parts = hash.slice(2).split('/').filter(Boolean).map(decodeURIComponent);
  const fresh = await loadData(parts);
  if (token !== renderToken) return; // user moved on while loading
  data = fresh;
  let html;
  if (parts[0] === 'route' && parts[2] === 'stop') html = viewVisit(parts[1], parts[3]);
  else if (parts[0] === 'route') html = viewRoute(parts[1]);
  else if (parts[0] === 'owner') html = viewOwner();
  else if (parts[0] === 'admin') html = viewAdmin();
  else if (parts[0] === 'settings') html = viewSettings();
  else html = viewHome();
  if (currentView !== hash && reading) { window.speechSynthesis.cancel(); reading = null; } // leaving a screen stops reading
  const y = window.scrollY;
  app.innerHTML = html;
  hydratePhotos();
  if (currentView !== hash) focusHeading();
  else if (keepFocus) window.scrollTo(0, y);
  currentView = hash;
  const pending = sessionStorage.getItem('announce');
  if (pending) {
    sessionStorage.removeItem('announce');
    announce(pending, /completed|saved/i.test(pending) ? 'success' : 'info');
    const h1 = $('h1', app);
    if (h1) h1.insertAdjacentHTML('afterend', `<p class="panel flash">${esc(pending)}</p>`);
  }
}
function go(hash, message) {
  if (message) sessionStorage.setItem('announce', message);
  if (location.hash === hash) render(); else location.hash = hash;
}

/* ---------- display settings (per phone) ---------- */
const DISPLAY_KEY = 'routes:display';
const TEXT_SIZES = [['normal', 'Normal (follows iPhone text size)'], ['large', 'Large'], ['xlarge', 'Extra large']];
function loadDisplay() {
  try { return JSON.parse(localStorage.getItem(DISPLAY_KEY)) || {}; } catch { return {}; }
}
function applyDisplay(d = loadDisplay()) {
  const root = document.documentElement;
  root.dataset.text = TEXT_SIZES.some(([k]) => k === d.text) ? d.text : 'normal';
  if (d.contrast) root.dataset.contrast = 'high'; else delete root.dataset.contrast;
}
function saveDisplay(patch) {
  const d = { ...loadDisplay(), ...patch };
  try { localStorage.setItem(DISPLAY_KEY, JSON.stringify(d)); } catch { /* private mode: still applies for this visit */ }
  applyDisplay(d);
  for (const b of document.querySelectorAll('[data-action="text-size"]')) b.setAttribute('aria-pressed', String(b.dataset.size === document.documentElement.dataset.text));
  for (const b of document.querySelectorAll('[data-action="contrast"]')) b.setAttribute('aria-pressed', String(Boolean(d.contrast)));
  for (const b of document.querySelectorAll('[data-action="audio"]')) b.setAttribute('aria-pressed', String(Boolean(d[b.dataset.key])));
  for (const b of document.querySelectorAll('[data-action="rate"]')) b.setAttribute('aria-pressed', String(b.dataset.rate === (d.rate || 'normal')));
  for (const s of document.querySelectorAll('.display > summary')) s.textContent = `Display and sound: ${settingsSummary(d)}`;
}
const RATES = [['slow', 'Slow', 0.8], ['normal', 'Normal', 1], ['fast', 'Fast', 1.2]];
function settingsSummary(d = loadDisplay()) {
  const size = TEXT_SIZES.find(([k]) => k === (d.text || 'normal'))[1].replace(' (follows iPhone text size)', '');
  return [`${size} text`, d.contrast ? 'high contrast' : '', d.spoken ? 'spoken messages on' : '', d.sounds ? 'sounds on' : ''].filter(Boolean).join(', ');
}
function settingsControls() {
  const d = loadDisplay();
  const size = d.text || 'normal';
  const rate = d.rate || 'normal';
  const speech = 'speechSynthesis' in window;
  return `
    <h2 class="sub">Display</h2>
    <p class="muted">Normal follows the iPhone's own Text Size setting and works with Zoom.</p>
    <div class="btn-row" role="group" aria-label="Text size">
      ${TEXT_SIZES.map(([k, label]) => `<button class="btn small" type="button" data-action="text-size" data-size="${k}" aria-pressed="${size === k}">${esc(label.replace(' (follows iPhone text size)', ''))} text</button>`).join('')}
    </div>
    <button class="btn small" type="button" data-action="contrast" aria-pressed="${Boolean(d.contrast)}">High contrast</button>
    <h2 class="sub">Sound</h2>
    <p class="muted">Each switch is separate. If you use VoiceOver or TalkBack, you may want spoken messages off, since your screen reader already reads them.</p>
    ${speech ? `<button class="btn small" type="button" data-action="audio" data-key="spoken" aria-pressed="${Boolean(d.spoken)}">Speak confirmations and errors</button>` : '<p>This browser cannot speak text.</p>'}
    <button class="btn small" type="button" data-action="audio" data-key="sounds" aria-pressed="${Boolean(d.sounds)}">Sounds for success and errors</button>
    ${speech ? `<div class="btn-row" role="group" aria-label="Reading speed">
      ${RATES.map(([k, label]) => `<button class="btn small" type="button" data-action="rate" data-rate="${k}" aria-pressed="${rate === k}">${label} reading</button>`).join('')}
    </div>` : ''}
    <button class="btn small" type="button" data-action="test-audio">Test sound and voice</button>`;
}
function displayControls() {
  const d = loadDisplay();
  const chosen = Boolean(d.text || d.contrast || d.spoken || d.sounds || d.rate);
  return `
    <details class="panel display"${chosen ? '' : ' open'}>
      <summary>Display and sound: ${esc(settingsSummary(d))}</summary>
      <div><p class="muted">Saved on this phone.</p>${settingsControls()}</div>
    </details>`;
}
function viewSettings() {
  setTitle('Settings');
  return `
    <h1>Display and sound settings</h1>
    <p class="lead">Saved on this phone, for every screen.</p>
    <div class="panel display">${settingsControls()}</div>
    <a class="btn" href="#/">Back to home</a>`;
}
function backupText(r) { return r.backup ? `Backup: ${r.backup}` : ''; }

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
          <span class="meta">${esc(r.driver || '')}${r.driver ? '. ' : ''}${done} of ${r.stops.length} visits complete</span>
          ${r.backup ? `<span class="meta">${esc(backupText(r))}</span>` : ''}</a></li>`;
      }).join('')}
    </ul>
    <h2>Owner</h2>
    <a class="btn primary big" href="#/owner">Open owner view for ${esc(config.owner.name)}</a>
    ${server ? '<a class="btn" href="#/admin">Admin: vendor connectors and slot mapping</a>' : ''}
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
    ${route.backup ? `<p>${esc(backupText(route))}. Ask your backup if you fall behind.</p>` : ''}
    ${'speechSynthesis' in window ? `<button class="btn" type="button" data-action="speak" data-part="route" data-route="${esc(route.id)}" aria-pressed="false">Hear route status</button>` : ''}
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
      ${stop.machineId ? syncResults({ view: data.view, visit: v, result: data.result, serverOnline: Boolean(server), driver: route.driver, locale: config.brand.locale }) : ''}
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
      ${stop.machineId ? stockForm({ view: data.view, cachedAt: data.cachedAt, serverOnline: data.online, visit: v, locale: config.brand.locale }) : ''}
      <h2 id="h-check">Checklist</h2>
      <p class="muted">For each item choose <strong>Done</strong>, <strong>Fixed</strong> (you found a problem and fixed it, add a note) or <strong>Can't fix</strong> (it needs follow-up, add a note and a photo). Can't fix items stay open until someone resolves them.</p>
      ${items.map((item, i) => `
        <fieldset class="check">
          <legend>${i + 1}. ${esc(item.label)}${item.hint ? `<span class="req-note">${esc(item.hint)}</span>` : ''}${item.requiresPhoto ? '<span class="req-note">Photo required</span>' : ''}</legend>
          <div class="seg">
            ${ANSWERS.map(([ans, label]) => {
              const on = ans === 'followup' ? isFollowUp(val.checks[item.id]) : val.checks[item.id] === ans;
              return `<input type="radio" id="item-${esc(item.id)}-${ans}" name="check-${esc(item.id)}" value="${ans}" ${on ? 'checked' : ''}>
            <label for="item-${esc(item.id)}-${ans}">${esc(label)}</label>`;
            }).join('')}
          </div>
        </fieldset>`).join('')}

      <h2 id="h-issue">What you fixed or what needs follow-up</h2>
      <label class="field" for="issue-notes">Describe it (required if you chose Fixed or Can't fix)</label>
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
    <ul>${items.map((i) => `<li>${esc(i.label)}: <strong>${esc(answerLabel(v.checks[i.id]))}</strong></li>`).join('')}</ul>
    ${v.issueNotes ? `<h3>What was fixed or needs follow-up</h3><p>${esc(v.issueNotes)}</p>` : ''}
    ${v.notes ? `<h3>Notes</h3><p>${esc(v.notes)}</p>` : ''}
    <h3>Photos</h3>
    ${(v.photos || []).length ? `<ul class="thumbs">${v.photos.map((p, i) => `<li><img ${p.src ? `src="${esc(p.src)}"` : `data-photo-id="${esc(p.id)}"`} alt="${esc(p.alt || `Photo ${i + 1}`)}"></li>`).join('')}</ul>` : '<p class="muted">No photos.</p>'}`;
}

function viewOwner() {
  setTitle(`Owner view`);
  const rems = reminders().filter((r) => r.audience.includes('owner'));
  const report = data.report || null;
  const open = allOpenIssues();
  const low = lowChange();
  const brief = buildBrief(config, getVisit, rems, now(), report, { openIssues: open });
  let total = 0; let done = 0;
  for (const r of config.routes) for (const s of r.stops) {
    total++;
    if (getVisit(r.id, s.id)?.status === 'complete') done++;
  }
  const base = location.href.split('#')[0];
  const speech = 'speechSynthesis' in window;
  return `
    <h1>Owner view: ${esc(config.owner.name)}</h1>
    <p class="lead">${esc(fmtDay(now(), config.brand.locale))}</p>
    ${displayControls()}

    <section aria-labelledby="h-glance">
      <h2 id="h-glance">Today at a glance</h2>
      <ul>
        <li>${done} of ${total} visits complete</li>
        <li>${plural(open.length, 'open issue')}</li>
        <li>${low.length ? `Low change: ${esc(low.join(', '))}` : 'No low change reported'}</li>
        <li>${plural(rems.length, 'reminder')}</li>
      </ul>
    </section>

    <section aria-labelledby="h-team">
      <h2 id="h-team">Team today</h2>
      ${config.team?.note ? `<p>${esc(config.team.note)}</p>` : ''}
      <ul class="team">
        ${teamWorkload(config, getVisit).map((p) => `<li><strong>${esc(p.name)}</strong>: ${p.done} of ${p.total} done, ${p.open} open<span class="meta">${esc(p.routes.join(', '))}</span></li>`).join('')}
      </ul>
      ${config.team?.backupForAll?.length ? `<p><strong>Backup for every location:</strong> ${esc(config.team.backupForAll.join(' and '))}${config.team.trainees?.length ? `. In training: ${esc(config.team.trainees.join(', '))}` : ''}.</p>` : ''}
    </section>

    <section aria-labelledby="h-brief">
      <h2 id="h-brief">Plain-text brief</h2>
      ${readerControls()}
      <div class="btn-row">
        <button class="btn" type="button" data-action="copy-brief">Copy brief</button>
        ${navigator.share ? `<button class="btn" type="button" data-action="share-brief">Share brief</button>` : ''}
        <button class="btn" type="button" data-action="download-brief">Download brief as text file</button>
      </div>
      <div class="brief" id="brief-text">${esc(brief)}</div>
    </section>

    ${report ? machinesSection(report) : (server ? '<p class="panel warn-panel">Machine stock and sync could not be loaded from the AFB server.</p>' : '')}

    <section aria-labelledby="h-rem">
      <h2 id="h-rem">Reminders</h2>
      ${reminderList(rems, 'No reminders right now.')}
    </section>

    <section aria-labelledby="h-issues">
      <h2 id="h-issues">Open issues</h2>
      <p class="muted">Items marked Can't fix. They stay here, day after day, until someone marks them resolved.</p>
      ${open.length ? open.map((o) => {
        const when = new Date(o.since);
        const v = o.visit;
        return `
        <div class="card">
          <h3>${esc(o.stop.name)}: ${esc(o.item.label)}</h3>
          <p>${esc(o.route.name)}${o.route.driver ? `, ${esc(o.route.driver)}` : ''}. Reported ${esc(fmtDay(when, config.brand.locale))} at ${esc(fmtTime(when, config.brand.locale))}${v.sample ? ' (sample data)' : ''}.</p>
          ${o.note ? `<p><strong>Note:</strong> ${esc(o.note)}</p>` : ''}
          ${(v.photos || []).length ? `<ul class="thumbs">${v.photos.map((p, i) => `<li><img ${p.src ? `src="${esc(p.src)}"` : `data-photo-id="${esc(p.id)}"`} alt="${esc(p.alt || `Photo ${i + 1}`)}"></li>`).join('')}</ul>` : ''}
          <button class="btn small" type="button" data-action="resolve-issue" data-key="${esc(o.key)}" data-label="${esc(`${o.stop.name}: ${o.item.label}`)}">Mark resolved: ${esc(o.item.label)}</button>
        </div>`;
      }).join('') : '<p>No open issues.</p>'}
    </section>

    <section aria-labelledby="h-routes">
      <h2 id="h-routes">Routes</h2>
      ${config.routes.map((r) => `
        <h3>${esc(r.name)}${r.driver ? `, ${esc(r.driver)}` : ''}</h3>
        ${r.backup ? `<p class="muted">${esc(backupText(r))}</p>` : ''}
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

function machinesSection(report) {
  const locale = config.brand.locale;
  const vendorsLine = report.connectors.map((c) => `${c.name}: ${c.mode === 'sample' ? 'sample data, sync SIMULATED' : c.mode === 'export' ? 'export files only, counts entered by hand' : c.mode === 'live' ? 'live API' : 'off'}`).join('. ');
  return `
    <section aria-labelledby="h-machines">
      <h2 id="h-machines">Machines and stock sync</h2>
      <p class="muted">${esc(vendorsLine)}.</p>
      ${report.machines.map((m) => {
        const updates = [...m.visits.flatMap((v) => v.updates), ...(m.openUpdatesFromEarlier || [])];
        const open = updates.filter((u) => u.status !== 'confirmed');
        const openReviews = m.reviews.filter((r) => r.status === 'open');
        const a = m.activity;
        return `
        <h3>${esc(m.name)} (${esc(m.afbMachineId)})</h3>
        ${m.visits.length ? m.visits.map((v) => `<p>Counted ${esc(whenText(v.countedAt, locale))}${v.driver ? ` by ${esc(v.driver)}` : ''}.</p>`).join('') : '<p>Not restocked today.</p>'}
        ${a ? `<p>Sales today: ${a.units}, counted from ${esc(a.reportingSourceName)} only${a.sampleData ? ' (sample data)' : ''}.</p>` : ''}
        ${updates.length ? `<h4>Stock and sync status</h4>
          <ul>${updates.map((u) => `<li>${esc(u.afbSlotId)} ${esc(u.productName)}: added ${u.quantityAdded}, count ${u.finalCount}. <strong>${esc(u.statusLabel)}</strong>${u.confirmedAt ? `, ${esc(whenText(u.confirmedAt, locale))}` : ''}.</li>`).join('')}</ul>` : ''}
        ${open.length ? `<h4>Needs action</h4>${open.map((u) => updateCard(u, locale)).join('')}` : ''}
        ${openReviews.length ? `<h4>Manager review</h4>${openReviews.map((r) => `
          <div class="card"><p><strong>${esc(r.typeLabel)}${r.afbSlotId ? ` at ${esc(r.afbSlotId)}` : ''}</strong>: ${esc(r.details || 'no details')}</p>
          <p class="muted">Not sent to any vendor.</p>
          <button class="btn small" type="button" data-action="resolve-review" data-review="${esc(r.id)}">Mark ${esc(r.typeLabel.toLowerCase())} as reviewed</button></div>`).join('')}` : ''}`;
      }).join('')}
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
let reading = null; // label of what is being read
function setPlayer(label) {
  reading = label;
  const status = $('#reading-status');
  if (status) status.textContent = label ? `Reading: ${label}.` : 'Not reading.';
  for (const b of document.querySelectorAll('[data-action="speak"]')) b.setAttribute('aria-pressed', String(b.dataset.part === label));
  const pause = $('[data-action="pause-reading"]');
  if (pause) { pause.textContent = 'Pause'; pause.setAttribute('aria-pressed', 'false'); }
}
function speakText(text, label) {
  const synth = window.speechSynthesis;
  synth.cancel();
  // Short chunks avoid Chrome cutting off long utterances.
  const chunks = text.replace(/^- /gm, '').split(/\n+/).flatMap((line) => line.match(/[^.!?]+[.!?]*/g) || []).map((s) => s.trim()).filter(Boolean);
  if (!chunks.length) { setPlayer(null); sayNow(`Nothing to read for ${label}.`); return; }
  setPlayer(label);
  chunks.forEach((c, i) => {
    const u = new SpeechSynthesisUtterance(c);
    u.lang = config.brand.locale || 'en-US';
    u.rate = rateValue();
    if (i === chunks.length - 1) { u.onend = () => { if (reading === label) setPlayer(null); }; }
    u.onerror = () => { if (reading === label) setPlayer(null); };
    synth.speak(u);
  });
}
/** Split the brief into parts to read on their own. */
function briefParts(text) {
  const blocks = text.split(/\n\s*\n/);
  const find = (start) => blocks.find((b) => b.startsWith(start)) || '';
  const ri = blocks.findIndex((b) => b.startsWith('Routes:'));
  const routeLines = ri >= 0 ? blocks.slice(ri).join('\n').split('\n') : [];
  const todo = routeLines.filter((l) => /not visited yet|visit in progress/.test(l));
  const done = routeLines.filter((l) => /finished at/.test(l));
  return {
    whole: text,
    status: [find('Summary:'), find('Team today:')].join('\n'),
    todo: [find('Reminders:'), todo.length ? `Still to do:\n${todo.join('\n')}` : 'Still to do: nothing.'].join('\n'),
    issues: [find('Open issues'), find('Low change:'), find('Fixed on the spot'), find('Who needs to act:')].filter(Boolean).join('\n'),
    done: done.length ? `Completed visits:\n${done.join('\n')}` : 'Completed visits: none yet.'
  };
}
const PARTS = [['whole', 'Read whole brief'], ['status', 'Status and team'], ['todo', 'Still to do'], ['issues', 'Issues and low change'], ['done', 'Completed visits']];
function readerControls() {
  if (!('speechSynthesis' in window)) return '<p class="muted">This browser cannot read aloud. Use Copy brief instead.</p>';
  return `
    <div class="reader" role="group" aria-label="Read the brief aloud">
      <button class="btn primary" type="button" data-action="speak" data-part="whole" aria-pressed="false">Read whole brief</button>
      <div class="btn-row">
        ${PARTS.slice(1).map(([k, l]) => `<button class="btn small" type="button" data-action="speak" data-part="${k}" aria-pressed="false">${l}</button>`).join('')}
      </div>
      <div class="btn-row">
        <button class="btn small" type="button" data-action="pause-reading" aria-pressed="false">Pause</button>
        <button class="btn small" type="button" data-action="stop-reading">Stop</button>
      </div>
      <p id="reading-status" class="muted">Not reading. Reading speed is set under Display and sound.</p>
    </div>`;
}
function routeStatusText(route) {
  const done = route.stops.filter((s) => getVisit(route.id, s.id)?.status === 'complete');
  const next = route.stops.find((s) => getVisit(route.id, s.id)?.status !== 'complete');
  const open = allOpenIssues().filter((o) => o.route.id === route.id);
  const rems = reminders().filter((r) => r.routeId === route.id && r.audience.includes('driver'));
  return [`${route.name}. ${done.length} of ${route.stops.length} visits complete.`,
    next ? `Next stop: ${next.name}${next.window ? `, window ${next.window}` : ''}.` : 'All stops are done.',
    open.length ? `${plural(open.length, 'open issue')}: ${open.map((o) => `${o.stop.name}, ${o.item.label}`).join('. ')}.` : 'No open issues.',
    ...rems.map((r) => r.text)].join('\n');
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
  if (e.target.dataset.stock) {
    v.stock ||= {};
    (v.stock[e.target.dataset.slot] ||= {})[e.target.dataset.stock] = e.target.value.trim();
  }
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
  if (!errors.length) { box.innerHTML = ''; box.className = ''; box.removeAttribute('role'); announce('Everything is filled in. You can complete the visit.', 'success'); return; }
  box.removeAttribute('role'); // update quietly; avoid re-alerting on every tap
  box.innerHTML = errorHtml(errors);
}
const errorHtml = (errors) => `<h2>${errors.length === 1 ? '1 thing' : `${errors.length} things`} to fix before completing</h2>
  <ul>${errors.map((er) => `<li><button type="button" data-action="focus" data-target="${esc(er.target)}">${esc(er.text)}</button></li>`).join('')}</ul>`;

app.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  if (form.id === 'admin-login') { sessionStorage.setItem('admin-key', $('#admin-key').value); render(); return; }
  if (form.id === 'mapping-form') { saveMappings(form); return; }
  if (form.id === 'import-form') { importFile(); return; }
  if (form.id !== 'visit-form') return;
  if (submitting) return; // a second tap while saving does nothing
  const route = findRoute(form.dataset.route);
  const stop = route.stops.find((s) => s.id === form.dataset.stop);
  const v = ensureVisit(route.id, stop.id);
  clearTimeout(textTimer); // make sure the latest typing is in the visit
  const errors = [...(stop.machineId ? validateStock(data.view, v) : []), ...validateVisit(config, stop, v)];
  const box = $('#errors');
  if (errors.length) {
    box.className = 'errors';
    box.setAttribute('role', 'alert');
    box.innerHTML = errorHtml(errors);
    box.focus();
    const d = loadDisplay();
    if (d.sounds) tone('error');
    if (d.spoken) setTimeout(() => sayNow(`${errors.length === 1 ? '1 thing' : `${errors.length} things`} to fix. ${errors[0].text}`), d.sounds ? 450 : 0);
    return;
  }
  if (stop.machineId && data.view) {
    submitting = true;
    const btn = form.querySelector('button[type="submit"]');
    btn.setAttribute('aria-disabled', 'true');
    btn.textContent = 'Saving visit…';
    announce('Saving visit.');
    // 1. Save on the phone first.
    v.status = 'complete';
    v.completedAt = now().toISOString();
    v.revision ||= 0;
    save();
    // 2. Send to the AFB server (it saves before trying any vendor sync).
    const msg = await sendVisit(route, stop, v);
    submitting = false;
    currentView = null; // move focus to the heading of the completed visit
    go(location.hash, msg);
    return;
  }
  v.status = 'complete';
  v.completedAt = now().toISOString();
  save();
  go(`#/route/${encodeURIComponent(route.id)}`, `Visit to ${stop.name} completed.`);
});

/** Send a completed machine visit to the AFB server. Safe to call again: the server dedupes by visit ID + revision. */
async function sendVisit(route, stop, v) {
  const view = data.view || cachedMachine(config.clientId, stop.machineId)?.view;
  if (!view) return 'Visit saved on this phone. Machine details are not loaded, so counts could not be sent.';
  const body = stockPayload(view, v, {
    visitId: v.id, revision: v.revision || 0, machineId: stop.machineId, routeId: route.id, stopId: stop.id,
    driver: route.driver || null, countedAt: v.completedAt, checks: v.checks, issueNotes: v.issueNotes, notes: v.notes
  });
  const r = server ? await api('api/visits', { method: 'POST', body }) : { ok: false, status: 0 };
  if (r.ok) {
    v.server = { saved: true, savedAt: r.data.visit.receivedAt };
    save();
    const c = {};
    for (const u of r.data.updates) c[u.status] = (c[u.status] || 0) + 1;
    const parts = [`${c.confirmed || 0} confirmed`];
    if (c.pending) parts.push(`${c.pending} pending`);
    if (c.needs_manual_entry) parts.push(`${c.needs_manual_entry} need manual entry`);
    if (c.needs_review) parts.push(`${c.needs_review} need review`);
    return `Visit to ${stop.name} saved in the AFB system. Stock sync: ${parts.join(', ')}.`;
  }
  if (r.status === 400) {
    // Server refused the counts: reopen so the driver can fix them.
    v.status = 'draft'; delete v.completedAt; save();
    return `The AFB server could not accept the counts: ${(r.data?.errors || []).join(' ')}`;
  }
  v.server = { saved: false, lastTry: new Date().toISOString() };
  save();
  return `Visit saved on this phone. Not sent to the AFB server yet${server ? ' because it did not respond' : ''}. Use Send counts to AFB server when you have a connection.`;
}
app.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const a = btn.dataset.action;
  if (a === 'pick') $(`#${btn.dataset.input}`).click();
  if (a === 'resolve-issue') {
    (state.resolved ||= {})[btn.dataset.key] = { at: now().toISOString(), by: config.owner.name };
    save();
    currentView = null;
    await render();
    announce(`Resolved: ${btn.dataset.label}.`, 'success');
    $('#h-issues')?.focus?.();
  }
  if (a === 'text-size') { saveDisplay({ text: btn.dataset.size }); announce(`${btn.textContent.trim()} on.`); }
  if (a === 'contrast') { const on = !loadDisplay().contrast; saveDisplay({ contrast: on }); announce(`High contrast ${on ? 'on' : 'off'}.`); }
  if (a === 'audio') { const k = btn.dataset.key; const on = !loadDisplay()[k]; saveDisplay({ [k]: on }); announce(`${k === 'spoken' ? 'Spoken messages' : 'Sounds'} ${on ? 'on' : 'off'}.`, on ? 'success' : 'info'); }
  if (a === 'rate') { saveDisplay({ rate: btn.dataset.rate }); announce(`${btn.textContent.trim()} on.`); }
  if (a === 'test-audio') { tone('success'); setTimeout(() => sayNow('This is how spoken messages will sound.'), 400); }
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
    v.status = 'draft'; delete v.completedAt;
    if (v.server) { v.revision = (v.revision || 0) + 1; delete v.server; } // corrected counts become a new update
    save();
    currentView = null;
    render();
    announce('Visit reopened. You can make changes and complete it again.');
  }
  if (a === 'add-change') {
    const form = $('#visit-form');
    const v = ensureVisit(form.dataset.route, form.dataset.stop);
    const details = $('#change-details').value.trim();
    if (!details) { announce('Describe the change first.'); $('#change-details').focus(); return; }
    (v.changes ||= []).push({ afbSlotId: $('#change-slot').value || null, type: $('#change-type').value, details });
    save();
    $('#change-details').value = '';
    $('#change-list').innerHTML = changeList(v.changes);
    announce(`Change added for manager review. ${plural(v.changes.length, 'change')} listed.`);
  }
  if (a === 'remove-change') {
    const form = $('#visit-form');
    const v = ensureVisit(form.dataset.route, form.dataset.stop);
    v.changes.splice(Number(btn.dataset.index), 1);
    save();
    $('#change-list').innerHTML = changeList(v.changes);
    announce('Change removed.');
    $('#change-details').focus();
  }
  if (a === 'send-visit') {
    if (submitting) return;
    const parts = location.hash.slice(2).split('/').map(decodeURIComponent);
    const route = findRoute(parts[1]);
    const stop = route?.stops.find((x) => x.id === parts[3]);
    const v = stop && getVisit(route.id, stop.id);
    if (!v) return;
    submitting = true;
    btn.setAttribute('aria-disabled', 'true');
    btn.textContent = 'Sending…';
    if (!server) { const h = await api('api/health', { timeout: 4000 }); server = h.ok ? h.data : null; }
    const msg = await sendVisit(route, stop, v);
    submitting = false;
    go(location.hash, msg);
  }
  if (a === 'retry-update' || a === 'mark-entered') {
    if (btn.getAttribute('aria-disabled') === 'true') return;
    btn.setAttribute('aria-disabled', 'true');
    const id = btn.dataset.update;
    const r = a === 'retry-update'
      ? await api(`api/updates/${encodeURIComponent(id)}/retry`, { method: 'POST' })
      : await api(`api/updates/${encodeURIComponent(id)}/entered`, { method: 'POST', body: { by: location.hash.startsWith('#/owner') ? config.owner.name : 'Office' } });
    if (!r.ok) { btn.removeAttribute('aria-disabled'); announce('The AFB server did not respond. Try again.'); return; }
    sessionStorage.setItem('announce', `${r.data.afbSlotId}: ${r.data.statusLabel}. ${r.data.detail || ''}`);
    render({ keepFocus: true });
  }
  if (a === 'add-slot') {
    const form = $('#mapping-form');
    data.mappings = collectMappings(form, data.mappings);
    data.mappings.machines[Number(btn.dataset.m)].slots.push({ _new: true, afbSlotId: '', sku: '', productName: '', shelf: '', capacity: null, inventoryOwner: null, vendorSlotIds: {} });
    const y = window.scrollY;
    app.innerHTML = viewAdmin();
    window.scrollTo(0, y);
    const ids = app.querySelectorAll('input[data-field="afbSlotId"]');
    ids[ids.length - 1]?.focus();
    announce('New slot added. Enter its details, then save mappings.');
  }
  if (a === 'import-sample') {
    const vendor = $('#import-vendor').value;
    const r = await api(`api/admin/import-sample/${vendor}`, { method: 'POST', admin: true });
    sessionStorage.setItem('announce', r.ok ? `Imported sample export: ${plural(r.data.rows, 'row')}${r.data.skipped.length ? `, ${r.data.skipped.length} skipped` : ''}.` : `Import failed: ${r.data?.error || 'server did not respond'}`);
    render({ keepFocus: true });
  }
  if (a === 'resolve-review') {
    const r = await api(`api/admin/reviews/${encodeURIComponent(btn.dataset.review)}/resolve`, { method: 'POST', admin: true, body: { by: location.hash.startsWith('#/owner') ? config.owner.name : 'Admin' } });
    if (r.status === 401) { announce('An admin key is needed. Open the Admin screen first.'); return; }
    sessionStorage.setItem('announce', r.ok ? 'Review item marked as reviewed.' : 'Could not update the review item.');
    render({ keepFocus: true });
  }
  if (a === 'simulate') {
    const r = await api('api/admin/simulate', { method: 'POST', admin: true, body: { vendor: btn.dataset.vendor, fault: btn.dataset.fault } });
    announce(r.ok ? 'Simulation armed. It applies to the next sync attempt for that vendor.' : `Could not arm simulation: ${r.data?.error || 'no response'}`);
  }
  if (a === 'reset-server') {
    if (!confirm('Erase all stock counts, sync records, imports and mapping edits on the AFB demo server?')) return;
    const r = await api('api/admin/reset-demo', { method: 'POST', admin: true });
    sessionStorage.setItem('announce', r.ok ? 'Server demo data reset.' : `Reset failed: ${r.data?.error || 'no response'}`);
    render({ keepFocus: true });
  }
  if (a === 'speak') {
    if (reading === btn.dataset.part) { window.speechSynthesis.cancel(); setPlayer(null); announce('Stopped reading.'); return; }
    const label = btn.dataset.part === 'route' ? 'route status' : (PARTS.find(([k]) => k === btn.dataset.part) || [, 'brief'])[1];
    const text = btn.dataset.part === 'route' ? routeStatusText(findRoute(btn.dataset.route)) : briefParts($('#brief-text').textContent)[btn.dataset.part];
    speakText(text, btn.dataset.part === 'route' ? 'route' : btn.dataset.part);
    const st = $('#reading-status'); if (st) st.textContent = `Reading: ${label}.`;
  }
  if (a === 'pause-reading') {
    const synth = window.speechSynthesis;
    if (!reading) { announce('Nothing is being read.'); return; }
    if (synth.paused) { synth.resume(); btn.textContent = 'Pause'; btn.setAttribute('aria-pressed', 'false'); }
    else { synth.pause(); btn.textContent = 'Resume'; btn.setAttribute('aria-pressed', 'true'); }
  }
  if (a === 'stop-reading') { window.speechSynthesis.cancel(); setPlayer(null); announce('Stopped reading.'); }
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

/* ---------- admin helpers ---------- */
async function saveMappings(form) {
  const next = collectMappings(form, data.mappings);
  const r = await api('api/admin/mappings', { method: 'PUT', admin: true, body: next });
  if (r.ok) { sessionStorage.setItem('announce', 'Mappings saved. Retry any Needs Review counts in the sync queue to send them.'); render({ keepFocus: true }); return; }
  data.mappings = next;
  const box = $('#mapping-errors');
  box.className = 'errors';
  box.setAttribute('role', 'alert');
  box.innerHTML = `<h3>Mappings were not saved</h3><ul>${(r.data?.errors || [r.data?.error || 'The server did not respond.']).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  box.focus();
}
async function importFile() {
  const file = $('#import-file').files[0];
  const vendor = $('#import-vendor').value;
  const out = $('#import-result');
  if (!file) { announce('Choose an export file first.'); $('#import-file').focus(); return; }
  const r = await api(`api/admin/import/${vendor}?file=${encodeURIComponent(file.name)}`, { method: 'POST', admin: true, text: await file.text(), timeout: 30000 });
  if (r.ok) {
    sessionStorage.setItem('announce', `Imported ${file.name}: ${plural(r.data.rows, 'row')}${r.data.skipped.length ? `, ${r.data.skipped.length} skipped (${r.data.skipped.slice(0, 3).map((x) => `line ${x.line}: ${x.reason}`).join('; ')})` : ''}.`);
    render({ keepFocus: true });
    return;
  }
  out.className = 'errors';
  out.setAttribute('role', 'alert');
  out.innerHTML = `<p>Import failed: ${esc(r.data?.error || 'the server did not respond')}</p>`;
  out.focus();
}

function viewAdmin() {
  setTitle('Admin');
  if (!server) return `<h1>Admin</h1><p class="panel warn-panel">The admin screen needs the AFB server. This copy of the app is running as a static site without it. See docs/DEPLOY.md.</p>`;
  if (data.adminLocked) return adminLogin(sessionStorage.getItem('admin-key') ? 'That admin key was not accepted.' : '');
  if (data.adminError) return `<h1>Admin</h1><p class="errors" role="alert">${esc(data.adminError)}</p>`;
  return adminView({ ...data, locale: config.brand.locale });
}

/* ---------- boot ---------- */
async function init() {
  applyDisplay();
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
  const h = await api('api/health', { timeout: 4000 });
  server = h.ok && h.data?.ok ? h.data : null;
  if (config.demo && server) {
    const sim = server.connectors.filter((c) => c.simulated).map((c) => c.name);
    banner.textContent += ` Stock counts and sync status are saved on the AFB demo server.${sim.length ? ` ${sim.join(' and ')} sync is SIMULATED: nothing is sent to ${sim.join(' or ')}.` : ''}`;
  }
  store = createStore(config.clientId);
  state = store.load();
  state.visits ||= {};
  seedIfNeeded();
  render();
}
init();
