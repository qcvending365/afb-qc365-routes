// Admin screen: connector status, export imports, machine/slot mapping, sync queue, review items.
import { esc, plural, whenText } from './ui.js';
import { updateCard } from './stock.js';

const MODE_LABEL = { disabled: 'Turned off', sample: 'Sample data', export: 'Export file import only', live: 'Live API' };

export function adminLogin(message) {
  return `<h1>Admin</h1>
    ${message ? `<p class="errors" role="alert">${esc(message)}</p>` : ''}
    <form id="admin-login" class="panel">
      <label class="field" for="admin-key">Admin key</label>
      <input type="password" id="admin-key" autocomplete="current-password">
      <button class="btn primary" type="submit">Open admin</button>
    </form>
    <p class="muted">The admin key is set on the server (ADMIN_KEY). It is kept only for this browser tab.</p>`;
}

function connectorCard(c, locale) {
  return `<div class="card">
    <h3>${esc(c.name)}</h3>
    <dl class="facts">
      <dt>Mode</dt><dd>${esc(MODE_LABEL[c.mode] || c.mode)}${c.simulated ? ' (SIMULATED: nothing is sent to ' + esc(c.name) + ')' : ''}</dd>
      <dt>Reads stock</dt><dd>${c.canRead ? 'Yes' : 'No'}</dd>
      <dt>Sends stock</dt><dd>${c.canWrite ? (c.simulated ? 'Yes, simulated' : 'Yes') : `No. ${esc(c.writeBlocker || '')}`}</dd>
      <dt>Live API</dt><dd>${c.liveApi.enabled ? 'Enabled in settings' : 'Off'}. ${esc(c.liveApi.blocker || '')}</dd>
      <dt>Credential</dt><dd>${c.credentialEnv ? `${esc(c.credentialEnv)}: ${c.credentialPresent ? 'set on server' : 'not set'}` : 'None configured'}</dd>
      <dt>Last import</dt><dd>${c.lastImport ? `${esc(c.lastImport.fileName)}, ${plural(c.lastImport.rows, 'row')}${c.lastImport.skipped ? `, ${c.lastImport.skipped} skipped` : ''}, ${esc(whenText(c.lastImport.at, locale))}` : 'None'}</dd>
    </dl>
    ${c.mode === 'export' && !c.exportColumnsConfirmed ? '<p class="muted">Export column names are placeholders until they are checked against a real export file or the vendor\'s documentation.</p>' : ''}
  </div>`;
}

function mappingForm(mappings, connectors) {
  const vendors = connectors.map((c) => ({ id: c.id, name: c.name }));
  const opt = (v, sel) => `<option value="${esc(v.id)}" ${sel === v.id ? 'selected' : ''}>${esc(v.name)}</option>`;
  return `<form id="mapping-form">
    ${mappings.machines.map((m, mi) => `
      <div class="card">
        <h3>${esc(m.name)} (${esc(m.afbMachineId)})</h3>
        <label class="field" for="m${mi}-name">Machine name</label>
        <input type="text" id="m${mi}-name" data-m="${mi}" data-field="name" value="${esc(m.name)}">
        ${vendors.map((v) => `
          <label class="field" for="m${mi}-vm-${v.id}">${esc(v.name)} machine ID</label>
          <input type="text" id="m${mi}-vm-${v.id}" data-m="${mi}" data-vm="${esc(v.id)}" value="${esc(m.vendorMachineIds?.[v.id] || '')}">`).join('')}
        <label class="field" for="m${mi}-src">Sales reporting source (counted once)</label>
        <select id="m${mi}-src" data-m="${mi}" data-field="salesReportingSource">${vendors.map((v) => opt(v, m.salesReportingSource)).join('')}</select>
        <p class="muted">If both vendors report the same sale, only this one is counted in totals.</p>
        ${m.slots.map((s, si) => `
          <fieldset class="check">
            <legend>Slot ${esc(s.afbSlotId || 'new')}${s.productName ? `: ${esc(s.productName)}` : ''}</legend>
            ${s._new ? `<label class="field" for="m${mi}s${si}-id">AFB slot ID</label>
              <input type="text" id="m${mi}s${si}-id" data-m="${mi}" data-s="${si}" data-field="afbSlotId" value="${esc(s.afbSlotId || '')}">` : ''}
            <label class="field" for="m${mi}s${si}-sku">Product SKU</label>
            <input type="text" id="m${mi}s${si}-sku" data-m="${mi}" data-s="${si}" data-field="sku" value="${esc(s.sku || '')}">
            <label class="field" for="m${mi}s${si}-pn">Product name</label>
            <input type="text" id="m${mi}s${si}-pn" data-m="${mi}" data-s="${si}" data-field="productName" value="${esc(s.productName || '')}">
            <label class="field" for="m${mi}s${si}-sh">Shelf or position</label>
            <input type="text" id="m${mi}s${si}-sh" data-m="${mi}" data-s="${si}" data-field="shelf" value="${esc(s.shelf || '')}">
            <label class="field" for="m${mi}s${si}-cap">Capacity</label>
            <input type="text" inputmode="numeric" id="m${mi}s${si}-cap" data-m="${mi}" data-s="${si}" data-field="capacity" value="${esc(s.capacity ?? '')}">
            <label class="field" for="m${mi}s${si}-own">Vendor that owns the inventory record</label>
            <select id="m${mi}s${si}-own" data-m="${mi}" data-s="${si}" data-field="inventoryOwner">
              <option value="" ${!s.inventoryOwner ? 'selected' : ''}>Not set (counts go to review)</option>
              ${vendors.map((v) => opt(v, s.inventoryOwner)).join('')}
            </select>
            ${vendors.map((v) => `
              <label class="field" for="m${mi}s${si}-vs-${v.id}">${esc(v.name)} slot ID</label>
              <input type="text" id="m${mi}s${si}-vs-${v.id}" data-m="${mi}" data-s="${si}" data-vs="${esc(v.id)}" value="${esc(s.vendorSlotIds?.[v.id] || '')}">`).join('')}
          </fieldset>`).join('')}
        <button class="btn small" type="button" data-action="add-slot" data-m="${mi}">Add slot to ${esc(m.name)}</button>
      </div>`).join('')}
    <div id="mapping-errors" tabindex="-1"></div>
    <button class="btn primary" type="submit">Save mappings</button>
  </form>`;
}

/** Read the mapping form back into the mappings structure. */
export function collectMappings(form, mappings) {
  const next = structuredClone(mappings);
  for (const el of form.querySelectorAll('[data-m]')) {
    if (el.tagName === 'BUTTON') continue;
    const m = next.machines[Number(el.dataset.m)];
    const val = el.value.trim();
    if (el.dataset.s === undefined) {
      if (el.dataset.vm) { m.vendorMachineIds ||= {}; if (val) m.vendorMachineIds[el.dataset.vm] = val; else delete m.vendorMachineIds[el.dataset.vm]; }
      else m[el.dataset.field] = val || null;
      continue;
    }
    const s = m.slots[Number(el.dataset.s)];
    if (el.dataset.vs) { s.vendorSlotIds ||= {}; if (val) s.vendorSlotIds[el.dataset.vs] = val; else delete s.vendorSlotIds[el.dataset.vs]; }
    else if (el.dataset.field === 'capacity') s.capacity = val === '' ? null : Number(val);
    else s[el.dataset.field] = val || null;
  }
  for (const m of next.machines) for (const s of m.slots) delete s._new;
  return next;
}

export function adminView({ health, mappings, unmapped, queue, locale }) {
  const sampleVendors = health.connectors.filter((c) => c.mode === 'sample');
  return `
    <h1>Admin</h1>
    ${health.adminOpen ? '<p class="panel warn-panel">Admin is open because no ADMIN_KEY is set. This is fine for a local demo only.</p>' : ''}

    <section aria-labelledby="h-conn">
      <h2 id="h-conn">Vendor connectors</h2>
      <p class="muted">Each connector is set up separately in the server's integrations file. Live API access stays off until AFB provides official API documentation and authorized credentials. Credentials are stored only on the server and are never shown here.</p>
      ${health.connectors.map((c) => connectorCard(c, locale)).join('')}
    </section>

    <section aria-labelledby="h-import">
      <h2 id="h-import">Import a vendor export file</h2>
      <form id="import-form" class="panel">
        <label class="field" for="import-vendor">Vendor</label>
        <select id="import-vendor">${health.connectors.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select>
        <label class="field" for="import-file">Export file (CSV)</label>
        <input type="file" id="import-file" accept=".csv,text/csv">
        <button class="btn primary" type="submit">Import file</button>
        <button class="btn" type="button" data-action="import-sample">Import the sample export file for the selected vendor</button>
      </form>
      <div id="import-result" tabindex="-1"></div>
    </section>

    <section aria-labelledby="h-map">
      <h2 id="h-map">Machine and slot mapping</h2>
      <p class="muted">Links each AFB machine and slot to the vendor's IDs, the product SKU, and which vendor keeps its inventory record. Stock counts are sent only to the inventory owner.</p>
      ${mappingForm(mappings, health.connectors)}
    </section>

    <section aria-labelledby="h-unmapped">
      <h2 id="h-unmapped">Unmapped slots</h2>
      <h3>AFB slots missing a vendor mapping</h3>
      ${unmapped.afbSlots.length ? `<ul>${unmapped.afbSlots.map((s) => `<li>${esc(s.afbMachineId)} slot ${esc(s.afbSlotId)} (${esc(s.productName || s.sku)}): ${esc(s.problem)}</li>`).join('')}</ul>` : '<p class="muted">None.</p>'}
      <h3>Vendor slots not mapped to AFB</h3>
      ${unmapped.vendorSlots.length ? `<ul>${unmapped.vendorSlots.map((s) => `<li>${esc(s.vendorName)} machine ${esc(s.vendorMachineId)}, slot ${esc(s.vendorSlotId)}${s.sku ? `, SKU ${esc(s.sku)}` : ''}${s.count != null ? `, stock ${s.count}` : ''}: ${esc(s.problem)}</li>`).join('')}</ul>` : '<p class="muted">None.</p>'}
    </section>

    <section aria-labelledby="h-queue">
      <h2 id="h-queue">Sync queue</h2>
      ${queue.updates.length ? queue.updates.map((u) => updateCard(u, locale)).join('') : '<p class="muted">Nothing waiting. All stock counts are confirmed.</p>'}
    </section>

    <section aria-labelledby="h-reviews">
      <h2 id="h-reviews">Manager review items</h2>
      ${queue.reviews.filter((r) => r.status === 'open').length ? queue.reviews.filter((r) => r.status === 'open').map((r) => `
        <div class="card"><h3>${esc(r.typeLabel)}${r.afbSlotId ? ` at ${esc(r.afbSlotId)}` : ''}</h3>
          <p>${esc(r.details || 'No details')}</p>
          <p class="muted">${esc(r.machineId)}. Reported ${esc(whenText(r.createdAt, locale))}${r.driver ? ` by ${esc(r.driver)}` : ''}. Not sent to any vendor.</p>
          <button class="btn small" type="button" data-action="resolve-review" data-review="${esc(r.id)}">Mark ${esc(r.typeLabel.toLowerCase())} as reviewed</button></div>`).join('') : '<p class="muted">No open review items.</p>'}
    </section>

    ${health.demo ? `<section aria-labelledby="h-sim">
      <h2 id="h-sim">Demo tools</h2>
      ${sampleVendors.map((c) => `
        <button class="btn" type="button" data-action="simulate" data-vendor="${esc(c.id)}" data-fault="unclearOnce">Simulate an unclear ${esc(c.name)} reply on the next sync</button>
        <button class="btn" type="button" data-action="simulate" data-vendor="${esc(c.id)}" data-fault="rejectNext">Simulate a ${esc(c.name)} rejection on the next sync</button>`).join('')}
      <button class="btn danger" type="button" data-action="reset-server">Reset server demo data</button>
    </section>` : ''}`;
}
