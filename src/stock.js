// Driver stock check-in and sync status. Rendering only; data comes from the AFB server.
import { esc, plural, statusBadge, whenText } from './ui.js';

const CHANGE_TYPES = { product_swap: 'Product swap', planogram: 'Planogram edit', price: 'Price edit' };
const isWhole = (v) => /^\d+$/.test(String(v ?? '').trim());

/** Last loaded stock view per machine, so the form still works if the server drops out. */
export function cacheMachine(clientId, view) {
  try { localStorage.setItem(`routes:${clientId}:machine:${view.afbMachineId}`, JSON.stringify({ savedAt: new Date().toISOString(), view })); } catch { /* ignore */ }
}
export function cachedMachine(clientId, machineId) {
  try { return JSON.parse(localStorage.getItem(`routes:${clientId}:machine:${machineId}`)); } catch { return null; }
}

/** The stock part of the visit form. */
export function stockForm({ view, cachedAt, serverOnline, visit, locale }) {
  if (!view) {
    return `<h2 id="h-stock">Machine stock</h2>
      <p class="panel warn-panel">This machine's slots could not be loaded because the AFB server is not connected. Connect to the internet and reopen this stop to record stock counts.</p>`;
  }
  const stock = visit?.stock || {};
  const changes = visit?.changes || [];
  return `
    <h2 id="h-stock">Machine stock: ${esc(view.name)}</h2>
    <p class="muted">AFB machine ${esc(view.afbMachineId)}. For each slot, enter how many you added and the final count you verified at the machine.</p>
    ${!serverOnline ? `<p class="panel warn-panel">The AFB server is not connected. Showing stock as last loaded ${esc(whenText(cachedAt, locale))}. Your counts save on this phone and are sent when the server is reachable.</p>` : ''}
    ${view.slots.map((s) => {
      const v = stock[s.afbSlotId] || {};
      const lk = s.lastKnown;
      return `
      <fieldset class="check slot" id="slot-${esc(s.afbSlotId)}">
        <legend>${esc(s.afbSlotId)}, ${esc(s.shelf || '')}: ${esc(s.productName)}</legend>
        <p class="muted slot-meta">SKU ${esc(s.sku)}${s.capacity ? `. Holds ${s.capacity}.` : ''}</p>
        <p class="last-known">${lk
          ? `<strong>Last known stock: ${lk.count}</strong><br><span>${esc(whenText(lk.at, locale))}, from ${esc(lk.source)}</span>`
          : '<strong>Last known stock: no record</strong>'}</p>
        <p class="muted">${s.mapped
          ? `Inventory record: ${esc(s.inventoryOwnerName)}${s.canWrite ? (s.simulated ? ' (simulated sync)' : '') : ' (count will be entered in the vendor app)'}.`
          : 'This slot is not mapped to a vendor slot yet. Your count is saved and sent to the admin for review.'}</p>
        <div class="count-row">
          <div>
            <label class="field" for="add-${esc(s.afbSlotId)}">Quantity added</label>
            <input type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" id="add-${esc(s.afbSlotId)}" data-stock="quantityAdded" data-slot="${esc(s.afbSlotId)}" value="${esc(v.quantityAdded ?? '')}">
          </div>
          <div>
            <label class="field" for="final-${esc(s.afbSlotId)}">Verified final count</label>
            <input type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="off" id="final-${esc(s.afbSlotId)}" data-stock="finalCount" data-slot="${esc(s.afbSlotId)}" value="${esc(v.finalCount ?? '')}">
          </div>
        </div>
      </fieldset>`;
    }).join('')}

    <h2 id="h-changes">Changes for manager review</h2>
    <p class="muted">Product swaps, planogram edits and price edits are not sent to Nayax or SandStar. They go to the manager for review.</p>
    <div id="change-list">${changeList(changes)}</div>
    <div class="panel">
      <label class="field" for="change-slot">Slot</label>
      <select id="change-slot">${view.slots.map((s) => `<option value="${esc(s.afbSlotId)}">${esc(s.afbSlotId)}: ${esc(s.productName)}</option>`).join('')}<option value="">Whole machine</option></select>
      <label class="field" for="change-type">Type of change</label>
      <select id="change-type">${Object.entries(CHANGE_TYPES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
      <label class="field" for="change-details">What changed or what is needed</label>
      <textarea id="change-details" autocomplete="off"></textarea>
      <button class="btn" type="button" data-action="add-change">Add change for manager review</button>
    </div>`;
}

export function changeList(changes) {
  if (!changes.length) return '<p class="muted">No changes reported.</p>';
  return `<ul class="plain-list">${changes.map((c, i) => `
    <li class="card">${esc(CHANGE_TYPES[c.type])}${c.afbSlotId ? ` at ${esc(c.afbSlotId)}` : ''}: ${esc(c.details || 'no details')}
      <button class="btn danger small" type="button" data-action="remove-change" data-index="${i}">Remove change ${i + 1}</button></li>`).join('')}</ul>`;
}

/** Blocking checks for the stock part of a visit. */
export function validateStock(view, visit) {
  if (!view) return [];
  const errors = [];
  for (const s of view.slots) {
    const v = visit.stock?.[s.afbSlotId] || {};
    if (!isWhole(v.quantityAdded)) errors.push({ text: `Enter quantity added for ${s.afbSlotId} ${s.productName} (a whole number, 0 if none).`, target: `add-${s.afbSlotId}` });
    if (!isWhole(v.finalCount)) errors.push({ text: `Enter the verified final count for ${s.afbSlotId} ${s.productName}.`, target: `final-${s.afbSlotId}` });
    else if (s.capacity && Number(v.finalCount) > s.capacity) errors.push({ text: `${s.afbSlotId} final count ${v.finalCount} is more than the slot holds (${s.capacity}). Recount.`, target: `final-${s.afbSlotId}` });
  }
  return errors;
}

export function stockPayload(view, visit, extra) {
  return {
    ...extra,
    stock: view.slots.map((s) => ({ afbSlotId: s.afbSlotId, quantityAdded: Number(visit.stock[s.afbSlotId].quantityAdded), finalCount: Number(visit.stock[s.afbSlotId].finalCount) })),
    changes: (visit.changes || []).map((c) => ({ afbSlotId: c.afbSlotId || null, type: c.type, details: c.details }))
  };
}

/** Copy-ready text built on the phone when the server can't be reached. */
function localCopyText(view, s, v, visit, driver) {
  const owner = s.inventoryOwnerName || 'Vendor (not mapped)';
  const vmid = s.inventoryOwner ? view.vendorMachineIds?.[s.inventoryOwner] : null;
  return [
    `${owner} stock update (not yet sent to the AFB server)`,
    `Machine: ${view.name} (AFB ${view.afbMachineId}${vmid ? `, ${owner} ${vmid}` : ''})`,
    `Slot: ${s.afbSlotId}${s.vendorSlotId ? ` (${owner} slot ${s.vendorSlotId})` : ' (vendor slot ID not mapped)'}${s.shelf ? `, ${s.shelf}` : ''}`,
    `SKU: ${s.sku} (${s.productName})`,
    `Verified count: ${v.finalCount}`,
    `Counted: ${new Date(visit.completedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} by ${driver || 'driver'}`,
    `AFB visit ID: ${visit.id}`
  ].join('\n');
}

export function copyBlock(text, label, id) {
  return `<div class="copy-block">
      <h4 id="${esc(id)}-h">Copy-ready update: ${esc(label)}</h4>
      <pre class="copy-text" id="${esc(id)}" tabindex="0" aria-labelledby="${esc(id)}-h">${esc(text)}</pre>
      <button class="btn small" type="button" data-action="copy" data-text="${esc(text)}" data-label="Update for ${esc(label)}">Copy update for ${esc(label)}</button>
    </div>`;
}

export function updateCard(u, locale, { showActions = true } = {}) {
  const source = u.vendorName
    ? (u.confirmedVia === 'manual' ? `${u.vendorName}, entered by hand` : `${u.vendorName}${u.simulated ? ' (SIMULATED sample sync, nothing sent to the vendor)' : ''}`)
    : 'No vendor (slot not mapped)';
  return `<div class="card sync-card">
    <h3>${esc(u.afbSlotId)}: ${esc(u.productName)}</h3>
    <p>Added ${u.quantityAdded}. Verified count ${u.finalCount}. SKU ${esc(u.sku)}.</p>
    <p>${statusBadge(u)}</p>
    <dl class="facts">
      <dt>Source</dt><dd>${esc(source)}</dd>
      <dt>Last confirmed sync</dt><dd>${u.confirmedAt ? esc(whenText(u.confirmedAt, locale)) : 'Not confirmed yet'}</dd>
      ${u.detail ? `<dt>Details</dt><dd>${esc(u.detail)}</dd>` : ''}
      ${u.action ? `<dt>Who acts</dt><dd>${esc(u.action.who)}: ${esc(u.action.what)}</dd>` : ''}
    </dl>
    ${u.copyText ? copyBlock(u.copyText, `${u.afbSlotId} ${u.productName}`, `copy-${u.id}`) : ''}
    ${showActions && u.status !== 'confirmed' ? `
      ${u.status === 'pending' || u.status === 'needs_review' ? `<button class="btn small" type="button" data-action="retry-update" data-update="${esc(u.id)}">${u.verifyBeforeRetry ? 'Verify, then retry' : 'Retry sync'} for ${esc(u.afbSlotId)}</button>` : ''}
      ${u.status === 'needs_manual_entry' || u.status === 'needs_review' ? `<button class="btn small" type="button" data-action="mark-entered" data-update="${esc(u.id)}">Mark ${esc(u.afbSlotId)} as entered in ${esc(u.vendorName || 'vendor')} app</button>` : ''}` : ''}
  </div>`;
}

/** Results shown after a machine visit is completed. */
export function syncResults({ view, visit, result, serverOnline, driver, locale }) {
  if (result) {
    const counts = {};
    for (const u of result.updates) counts[u.status] = (counts[u.status] || 0) + 1;
    return `
      <h2 id="h-sync">Stock and sync</h2>
      <p>Saved in the AFB system ${esc(whenText(result.visit.receivedAt, locale))}.
        ${plural(counts.confirmed || 0, 'slot')} confirmed, ${counts.pending || 0} pending, ${counts.needs_manual_entry || 0} needs manual entry, ${counts.needs_review || 0} needs review.</p>
      ${result.updates.map((u) => updateCard(u, locale)).join('')}
      ${result.reviews.length ? `<h3>Sent for manager review</h3><ul>${result.reviews.map((r) => `<li>${esc(r.typeLabel)}${r.afbSlotId ? ` at ${esc(r.afbSlotId)}` : ''}: ${esc(r.details || 'no details')}. Not sent to any vendor.</li>`).join('')}</ul>` : ''}`;
  }
  if (!view) return '';
  return `
    <h2 id="h-sync">Stock and sync</h2>
    <p class="panel warn-panel"><strong>Saved on this phone only.</strong> Not yet sent to the AFB server${serverOnline ? '' : ' (server not reachable)'}.</p>
    <button class="btn primary" type="button" data-action="send-visit">Send counts to AFB server</button>
    ${view.slots.map((s) => {
      const v = visit.stock?.[s.afbSlotId];
      if (!v) return '';
      return `<div class="card"><h3>${esc(s.afbSlotId)}: ${esc(s.productName)}</h3><p>Added ${esc(v.quantityAdded)}. Verified count ${esc(v.finalCount)}.</p>
        ${copyBlock(localCopyText(view, s, v, visit, driver), `${s.afbSlotId} ${s.productName}`, `copy-local-${s.afbSlotId}`)}</div>`;
    }).join('')}`;
}
