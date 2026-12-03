// The AFB integration system for ONE client: connectors, mappings, visits, sync.
// Everything client-specific is read from clients/<client>/ (settings) and data/<client>/ (records).
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createStore } from './store.mjs';
import { NayaxConnector } from './connectors/nayax.mjs';
import { SandStarConnector } from './connectors/sandstar.mjs';
import { validateMappings, slotMapping } from './mappings.mjs';
import { localDateKey } from './connectors/base.mjs';

const CONNECTOR_CLASSES = { nayax: NayaxConnector, sandstar: SandStarConnector };

export const STATUS_LABELS = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  needs_manual_entry: 'Needs Manual Entry',
  needs_review: 'Needs Review'
};
export const CHANGE_TYPES = {
  product_swap: 'Product swap',
  planogram: 'Planogram edit',
  price: 'Price edit'
};

export function createSystem({ rootDir, clientId, dataDir, env = {}, log = () => {} }) {
  const clientDir = join(rootDir, 'clients', clientId);
  dataDir ||= join(rootDir, 'data', clientId);
  mkdirSync(dataDir, { recursive: true });
  const clientConfig = JSON.parse(readFileSync(join(clientDir, 'config.json'), 'utf8'));
  const integrations = JSON.parse(readFileSync(join(clientDir, 'integrations.json'), 'utf8'));
  const store = createStore(dataDir);
  const ctx = { clientDir, dataDir, env, store, demo: Boolean(clientConfig.demo) };

  const connectors = {};
  for (const [id, cfg] of Object.entries(integrations.connectors || {})) {
    const Cls = CONNECTOR_CLASSES[id];
    if (!Cls) throw new Error(`integrations.json: no connector named "${id}". Available: ${Object.keys(CONNECTOR_CLASSES).join(', ')}`);
    connectors[id] = new Cls(cfg, ctx);
  }
  const connectorIds = Object.keys(connectors);
  const vendorName = (id) => connectors[id]?.displayName || id || 'none';
  const resp = { manualEntry: 'Office', mapping: 'Admin', review: 'Owner', syncCheck: 'Office', ...integrations.responsibilities };

  /* ----- mappings ----- */
  const mappingsOverride = join(dataDir, 'mappings.json');
  let mappings = JSON.parse(readFileSync(existsSync(mappingsOverride) ? mappingsOverride : join(clientDir, 'mappings.json'), 'utf8'));
  const machine = (id) => mappings.machines.find((m) => m.afbMachineId === id);
  function saveMappings(next) {
    const errors = validateMappings(next, connectorIds);
    if (errors.length) return { ok: false, errors };
    mappings = next;
    writeFileSync(mappingsOverride, JSON.stringify(next, null, 2));
    return { ok: true };
  }

  /* ----- first-run sample export imports (demo only) ----- */
  for (const c of Object.values(connectors)) {
    const ei = c.cfg.exportImport;
    if (ctx.demo && c.mode === 'export' && ei?.autoImportSampleOnFirstRun && ei.sampleFile && !store.data.imports[c.id]) {
      c.importExport(readFileSync(join(clientDir, ei.sampleFile), 'utf8'), { fileName: `${ei.sampleFile} (sample)`, sample: true });
    }
  }
  store.save();

  /* ----- stock view ----- */
  const updatesFor = (machineId, slotId) => Object.values(store.data.updates)
    .filter((u) => u.machineId === machineId && u.afbSlotId === slotId);

  async function stockView(machineId) {
    const m = machine(machineId);
    if (!m) return null;
    const inv = {};
    for (const c of Object.values(connectors)) inv[c.id] = c.canRead() ? await c.readInventory() : [];
    const slots = m.slots.map((s) => {
      const map = slotMapping(m, s);
      const candidates = [];
      if (map.mapped) {
        const r = inv[map.owner].find((x) => x.vendorMachineId === map.vendorMachineId && x.vendorSlotId === map.vendorSlotId);
        if (r) {
          const how = r.source === 'sample' ? 'sample data (simulated)' : r.source === 'sample export' ? 'sample export file' : 'imported export file';
          candidates.push({ count: r.count, at: r.at, source: `${vendorName(map.owner)} ${how}`, simulated: r.simulated });
        }
      }
      const ups = updatesFor(machineId, s.afbSlotId);
      const lastAfb = ups.sort((a, b) => b.countedAt.localeCompare(a.countedAt))[0];
      if (lastAfb) candidates.push({ count: lastAfb.finalCount, at: lastAfb.countedAt, source: `AFB verified count by ${lastAfb.driver || 'driver'}`, simulated: false });
      const lastKnown = candidates.sort((a, b) => b.at.localeCompare(a.at))[0] || null;
      const confirmed = ups.filter((u) => u.status === 'confirmed').sort((a, b) => b.confirmedAt.localeCompare(a.confirmedAt))[0];
      return {
        afbSlotId: s.afbSlotId, shelf: s.shelf, sku: s.sku, productName: s.productName, capacity: s.capacity ?? null,
        inventoryOwner: map.owner, inventoryOwnerName: map.owner ? vendorName(map.owner) : null,
        vendorSlotId: map.vendorSlotId, mapped: map.mapped, mappingProblem: map.problem,
        canWrite: map.mapped ? connectors[map.owner].canWrite() : false,
        simulated: map.mapped ? connectors[map.owner].simulated : false,
        lastKnown,
        lastConfirmedSync: confirmed ? { at: confirmed.confirmedAt, via: confirmed.confirmedVia, vendor: vendorName(confirmed.vendor), simulated: confirmed.simulated } : null
      };
    });
    return {
      afbMachineId: m.afbMachineId, name: m.name, location: m.location,
      vendorMachineIds: m.vendorMachineIds, salesReportingSource: m.salesReportingSource,
      salesReportingSourceName: vendorName(m.salesReportingSource),
      slots, connectors: Object.values(connectors).map((c) => c.status()),
      lastConfirmedSyncByVendor: Object.fromEntries(connectorIds.map((v) => {
        const c = Object.values(store.data.updates).filter((u) => u.machineId === machineId && u.vendor === v && u.status === 'confirmed' && u.confirmedVia === 'vendor')
          .sort((a, b) => b.confirmedAt.localeCompare(a.confirmedAt))[0];
        return [v, c ? c.confirmedAt : null];
      }))
    };
  }

  /* ----- sales activity, counted once ----- */
  async function activity(machineId, dateKey = localDateKey()) {
    const m = machine(machineId);
    if (!m) return null;
    const out = { reportingSource: m.salesReportingSource, reportingSourceName: vendorName(m.salesReportingSource), units: 0, byVendor: {}, sampleData: false };
    for (const c of Object.values(connectors)) {
      const vmid = m.vendorMachineIds?.[c.id];
      const sales = (await c.readSales()).filter((x) => x.vendorMachineId === vmid && localDateKey(new Date(x.at)) === dateKey);
      const row = (out.byVendor[c.id] = { name: c.displayName, reported: 0, counted: 0, ignored: 0 });
      for (const sale of sales) {
        if (sale.simulated) out.sampleData = true;
        const slot = m.slots.find((s) => s.vendorSlotIds?.[c.id] === sale.vendorSlotId);
        const source = slot?.salesReportingSource || m.salesReportingSource;
        row.reported += sale.qty;
        if (source === c.id) { row.counted += sale.qty; out.units += sale.qty; } else row.ignored += sale.qty;
      }
    }
    return out;
  }

  /* ----- unmapped vendor slots ----- */
  async function unmapped() {
    const vendorSlots = [];
    for (const c of Object.values(connectors)) {
      if (!c.canRead()) continue;
      const seen = new Set();
      for (const r of await c.readInventory()) {
        const k = `${r.vendorMachineId}|${r.vendorSlotId}`;
        if (seen.has(k)) continue; seen.add(k);
        const m = mappings.machines.find((x) => x.vendorMachineIds?.[c.id] === r.vendorMachineId);
        if (!m) { vendorSlots.push({ vendor: c.id, vendorName: c.displayName, vendorMachineId: r.vendorMachineId, vendorSlotId: r.vendorSlotId, sku: r.sku, count: r.count, problem: 'Vendor machine is not mapped to any AFB machine' }); continue; }
        if (!m.slots.some((s) => s.vendorSlotIds?.[c.id] === r.vendorSlotId)) {
          vendorSlots.push({ vendor: c.id, vendorName: c.displayName, afbMachineId: m.afbMachineId, vendorMachineId: r.vendorMachineId, vendorSlotId: r.vendorSlotId, sku: r.sku, count: r.count, problem: 'Vendor slot is not mapped to any AFB slot' });
        }
      }
    }
    const afbSlots = [];
    for (const m of mappings.machines) for (const s of m.slots) {
      const map = slotMapping(m, s);
      if (!map.mapped) afbSlots.push({ afbMachineId: m.afbMachineId, afbSlotId: s.afbSlotId, sku: s.sku, productName: s.productName, problem: map.problem });
    }
    return { vendorSlots, afbSlots };
  }

  /* ----- copy-ready text for manual entry in a vendor app ----- */
  function copyText(u) {
    const m = machine(u.machineId);
    const vName = u.vendor ? vendorName(u.vendor) : 'Vendor (not mapped)';
    const when = new Date(u.countedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    return [
      `${vName} stock update${u.vendor ? '' : ' (slot not mapped to a vendor yet)'}`,
      `Machine: ${m?.name || u.machineId} (AFB ${u.machineId}${u.vendorMachineId ? `, ${vName} ${u.vendorMachineId}` : ''})`,
      `Slot: ${u.afbSlotId}${u.vendorSlotId ? ` (${vName} slot ${u.vendorSlotId})` : ' (vendor slot ID not mapped)'}${u.shelf ? `, ${u.shelf}` : ''}`,
      `SKU: ${u.sku} (${u.productName})`,
      `Verified count: ${u.finalCount}`,
      `Counted: ${when} by ${u.driver || 'driver'}`,
      `AFB update ID: ${u.id}`
    ].join('\n');
  }

  function event(u, text) { (u.history ||= []).push({ at: new Date().toISOString(), event: text }); }

  function actionFor(u) {
    if (u.status === 'needs_manual_entry') return { who: resp.manualEntry, what: `Enter the verified count in the ${vendorName(u.vendor)} app` };
    if (u.status === 'needs_review' && u.reason === 'mapping') return { who: resp.mapping, what: `Map slot ${u.afbSlotId} to its vendor slot, then retry sync` };
    if (u.status === 'needs_review') return { who: resp.syncCheck, what: `Check the ${vendorName(u.vendor)} app for this count before re-sending` };
    if (u.status === 'pending' && u.verifyBeforeRetry) return { who: resp.syncCheck, what: 'Waiting to verify with the vendor' };
    return null;
  }

  function publicUpdate(u) {
    const { inFlight, ...rest } = u;
    return { ...rest, statusLabel: STATUS_LABELS[u.status] + (u.status === 'confirmed' && u.simulated ? ' (simulated)' : ''),
      vendorName: u.vendor ? vendorName(u.vendor) : null, action: actionFor(u), copyText: u.status === 'confirmed' ? null : copyText(u) };
  }

  /* ----- sync ----- */
  async function attempt(updateId, { auto = false } = {}) {
    const u = store.data.updates[updateId];
    if (!u || u.status === 'confirmed' || u.inFlight) return u;
    // Re-read the CURRENT mapping each time, so an admin fix is picked up on retry.
    const m = machine(u.machineId);
    const s = m?.slots.find((x) => x.afbSlotId === u.afbSlotId);
    const map = s ? slotMapping(m, s) : { mapped: false, problem: 'Slot no longer exists in the mapping.' };
    Object.assign(u, { vendor: map.owner || null, vendorMachineId: map.vendorMachineId || null, vendorSlotId: map.vendorSlotId || null });
    if (!map.mapped) {
      if (u.status !== 'needs_review' || u.reason !== 'mapping') event(u, `Needs review: ${map.problem}`);
      Object.assign(u, { status: 'needs_review', reason: 'mapping', detail: map.problem });
      await store.save();
      return u;
    }
    const c = connectors[map.owner];
    u.simulated = c.simulated;
    if (!c.canWrite()) {
      if (u.status !== 'needs_manual_entry') event(u, `Needs manual entry: ${c.writeBlocker()}`);
      Object.assign(u, { status: 'needs_manual_entry', reason: 'write_unavailable', detail: c.writeBlocker() });
      await store.save();
      return u;
    }

    u.inFlight = true;
    if (auto) u.autoAttempts = (u.autoAttempts || 0) + 1;
    try {
      if (u.verifyBeforeRetry) {
        const v = await c.verifyUpdate(u.id);
        if (v.found === true) {
          Object.assign(u, { status: 'confirmed', reason: null, detail: 'Vendor already had this update (verified before retry).', vendorRef: v.vendorRef, confirmedAt: new Date().toISOString(), confirmedVia: 'vendor', verifyBeforeRetry: false });
          event(u, `Verified: vendor already applied it (${v.vendorRef}). Not re-sent.`);
          return u;
        }
        if (v.found === null) {
          Object.assign(u, { status: 'needs_review', reason: 'unverifiable', detail: `${c.displayName} cannot be checked automatically. Look in the ${c.displayName} app before re-sending.` });
          event(u, 'Needs review: vendor cannot be checked automatically.');
          return u;
        }
        event(u, 'Verified: vendor does not have it. Re-sending with the same update ID.');
      }
      const payload = c.buildStockPayload({ vendorMachineId: map.vendorMachineId, vendorSlotId: map.vendorSlotId, finalCount: u.finalCount, quantityAdded: u.quantityAdded });
      u.sentPayload = payload;
      u.attempts = (u.attempts || 0) + 1;
      event(u, `Sent to ${c.displayName}${c.simulated ? ' (SIMULATED, nothing left the server)' : ''}: ${JSON.stringify(payload)}`);
      const value = (c.cfg.stockWrite?.measurement === 'quantityAdded') ? u.quantityAdded : u.finalCount;
      let r;
      try { r = await c.pushStock({ idempotencyKey: u.id, payload, vendorMachineId: map.vendorMachineId, vendorSlotId: map.vendorSlotId, value }); }
      catch (e) { r = { outcome: 'unknown', message: `No clear reply: ${e.message}` }; }
      if (r.outcome === 'confirmed') {
        Object.assign(u, { status: 'confirmed', reason: null, detail: c.simulated ? 'Simulated sync confirmed. Nothing was sent to the real vendor.' : 'Confirmed by vendor.', vendorRef: r.vendorRef, confirmedAt: new Date().toISOString(), confirmedVia: 'vendor', verifyBeforeRetry: false });
        event(u, `Confirmed (${r.vendorRef}).`);
      } else if (r.outcome === 'unknown') {
        Object.assign(u, { status: 'pending', reason: 'unclear', detail: `${r.message} It will be verified before any retry.`, verifyBeforeRetry: true });
        event(u, `Unclear reply: ${r.message}`);
      } else {
        Object.assign(u, { status: 'needs_review', reason: 'rejected', detail: r.message || 'Vendor rejected the update.' });
        event(u, `Rejected: ${r.message}`);
      }
      return u;
    } finally {
      delete u.inFlight;
      await store.save();
    }
  }

  function validateVisitInput(b) {
    const errs = [];
    if (!/^[A-Za-z0-9_-]{6,64}$/.test(b?.visitId || '')) errs.push('visitId is missing or invalid');
    const m = machine(b?.machineId);
    if (!m) errs.push(`Unknown machine "${b?.machineId}"`);
    if (!Array.isArray(b?.stock) || !b.stock.length) errs.push('stock counts are required');
    for (const e of b?.stock || []) {
      const s = m?.slots.find((x) => x.afbSlotId === e.afbSlotId);
      if (!s) { errs.push(`Unknown slot "${e.afbSlotId}"`); continue; }
      if (!Number.isInteger(e.finalCount) || e.finalCount < 0) errs.push(`Slot ${s.afbSlotId}: verified final count must be a whole number, 0 or more`);
      else if (s.capacity && e.finalCount > s.capacity) errs.push(`Slot ${s.afbSlotId}: verified final count ${e.finalCount} is above capacity ${s.capacity}`);
      if (!Number.isInteger(e.quantityAdded) || e.quantityAdded < 0) errs.push(`Slot ${s.afbSlotId}: quantity added must be a whole number, 0 or more`);
    }
    for (const ch of b?.changes || []) {
      if (!CHANGE_TYPES[ch.type]) errs.push(`Unknown change type "${ch.type}"`);
    }
    return errs;
  }

  /**
   * Save the visit FIRST, then attempt sync. Idempotent on visitId + revision:
   * repeated taps or retries of the same submission return the same records and create no new jobs.
   */
  async function submitVisit(b) {
    const errors = validateVisitInput(b);
    if (errors.length) return { ok: false, errors };
    const revision = Number.isInteger(b.revision) ? b.revision : 0;
    const visitKey = `${b.visitId}-r${revision}`;
    const existing = store.data.visits[visitKey];
    if (existing) return { ok: true, duplicate: true, ...visitResult(existing) };

    // --- everything below runs synchronously until store.save(), so a concurrent duplicate sees it ---
    const m = machine(b.machineId);
    const countedAt = b.countedAt && !Number.isNaN(new Date(b.countedAt).getTime()) ? new Date(b.countedAt).toISOString() : new Date().toISOString();
    const visit = {
      visitKey, visitId: b.visitId, revision, routeId: b.routeId || null, stopId: b.stopId || null,
      machineId: m.afbMachineId, driver: b.driver || null, countedAt, receivedAt: new Date().toISOString(),
      checks: b.checks || {}, issueNotes: b.issueNotes || '', notes: b.notes || '',
      stock: b.stock.map((e) => ({ afbSlotId: e.afbSlotId, quantityAdded: e.quantityAdded, finalCount: e.finalCount })),
      updateIds: [], reviewIds: []
    };
    store.data.visits[visitKey] = visit;
    for (const e of visit.stock) {
      const s = m.slots.find((x) => x.afbSlotId === e.afbSlotId);
      const id = `${visitKey}-${m.afbMachineId}-${s.afbSlotId}`;
      if (!store.data.updates[id]) {
        store.data.updates[id] = {
          id, visitKey, machineId: m.afbMachineId, afbSlotId: s.afbSlotId, shelf: s.shelf, sku: s.sku, productName: s.productName,
          quantityAdded: e.quantityAdded, finalCount: e.finalCount, countedAt, driver: visit.driver,
          status: 'pending', reason: null, detail: 'Saved. Sync not attempted yet.', attempts: 0, autoAttempts: 0, history: []
        };
        event(store.data.updates[id], 'Saved in AFB system.');
      }
      visit.updateIds.push(id);
    }
    (b.changes || []).forEach((ch, i) => {
      const id = `${visitKey}-change-${i + 1}`;
      store.data.reviews[id] = {
        id, visitKey, machineId: m.afbMachineId, afbSlotId: ch.afbSlotId || null, type: ch.type, typeLabel: CHANGE_TYPES[ch.type],
        details: String(ch.details || '').slice(0, 2000), status: 'open', createdAt: countedAt, driver: visit.driver,
        note: 'Manager review item. Not sent to any vendor.'
      };
      visit.reviewIds.push(id);
    });
    await store.save(); // visit and updates are durable before any vendor call
    log(`visit ${visitKey} saved with ${visit.updateIds.length} stock updates`);

    await Promise.all(visit.updateIds.map((id) => attempt(id)));
    return { ok: true, duplicate: false, ...visitResult(visit) };
  }

  function visitResult(visit) {
    return {
      visit: { visitKey: visit.visitKey, visitId: visit.visitId, revision: visit.revision, machineId: visit.machineId, countedAt: visit.countedAt, receivedAt: visit.receivedAt },
      updates: visit.updateIds.map((id) => publicUpdate(store.data.updates[id])),
      reviews: visit.reviewIds.map((id) => store.data.reviews[id])
    };
  }
  function getVisit(visitId, revision = 0) {
    const v = store.data.visits[`${visitId}-r${revision}`];
    return v ? visitResult(v) : null;
  }

  async function retry(updateId) {
    const u = store.data.updates[updateId];
    if (!u) return null;
    await attempt(updateId);
    return publicUpdate(store.data.updates[updateId]);
  }

  async function markEntered(updateId, by) {
    const u = store.data.updates[updateId];
    if (!u) return null;
    if (u.status === 'confirmed') return publicUpdate(u);
    Object.assign(u, { status: 'confirmed', reason: null, detail: `Entered by hand in the vendor app${by ? ` by ${by}` : ''}.`, confirmedAt: new Date().toISOString(), confirmedVia: 'manual', simulated: false, verifyBeforeRetry: false });
    event(u, `Marked as entered in vendor app${by ? ` by ${by}` : ''}.`);
    await store.save();
    return publicUpdate(u);
  }

  async function resolveReview(id, by) {
    const r = store.data.reviews[id];
    if (!r) return null;
    Object.assign(r, { status: 'resolved', resolvedAt: new Date().toISOString(), resolvedBy: by || null });
    await store.save();
    return r;
  }

  function importExport(vendor, text, fileName) {
    const c = connectors[vendor];
    if (!c) throw new Error(`Unknown vendor "${vendor}"`);
    const result = c.importExport(text, { fileName });
    store.save();
    return result;
  }
  function importSampleExport(vendor) {
    const c = connectors[vendor];
    const f = c?.cfg.exportImport?.sampleFile;
    if (!f) throw new Error(`${vendorName(vendor)} has no sample export file configured.`);
    const result = c.importExport(readFileSync(join(clientDir, f), 'utf8'), { fileName: `${f} (sample)`, sample: true });
    store.save();
    return result;
  }

  /* ----- owner brief data ----- */
  async function briefData(dateKey = localDateKey()) {
    const machines = [];
    for (const m of mappings.machines) {
      const visits = Object.values(store.data.visits).filter((v) => v.machineId === m.afbMachineId && localDateKey(new Date(v.countedAt)) === dateKey)
        .sort((a, b) => a.countedAt.localeCompare(b.countedAt));
      const reviews = Object.values(store.data.reviews).filter((r) => r.machineId === m.afbMachineId && (r.status === 'open' || localDateKey(new Date(r.createdAt)) === dateKey));
      const openUpdates = Object.values(store.data.updates).filter((u) => u.machineId === m.afbMachineId && u.status !== 'confirmed');
      machines.push({
        afbMachineId: m.afbMachineId, name: m.name,
        visits: visits.map((v) => ({ visitKey: v.visitKey, countedAt: v.countedAt, driver: v.driver, updates: v.updateIds.map((id) => publicUpdate(store.data.updates[id])) })),
        openUpdatesFromEarlier: openUpdates.filter((u) => !visits.some((v) => v.visitKey === u.visitKey)).map(publicUpdate),
        reviews,
        activity: await activity(m.afbMachineId, dateKey)
      });
    }
    return {
      date: dateKey,
      responsibilities: resp,
      simulatedVendors: Object.values(connectors).filter((c) => c.simulated).map((c) => c.displayName),
      connectors: Object.values(connectors).map((c) => c.status()),
      machines,
      unmapped: await unmapped()
    };
  }

  /* ----- background verify/retry for unclear updates ----- */
  let timer = null;
  function startAutoRetry() {
    const sec = integrations.sync?.autoRetrySeconds || 30;
    const max = integrations.sync?.maxAutoAttempts || 3;
    timer = setInterval(async () => {
      for (const u of Object.values(store.data.updates)) {
        if (u.status !== 'pending' || u.inFlight) continue;
        if ((u.autoAttempts || 0) >= max) {
          Object.assign(u, { status: 'needs_review', reason: 'unclear', detail: `Still unclear after ${max} automatic checks. Look in the ${vendorName(u.vendor)} app before re-sending.` });
          event(u, 'Moved to Needs Review after automatic checks.');
          await store.save();
          continue;
        }
        await attempt(u.id, { auto: true }).catch((e) => log(`auto-retry ${u.id}: ${e.message}`));
      }
    }, sec * 1000);
    timer.unref?.();
  }

  async function resetDemo() {
    if (!ctx.demo) throw new Error('Reset is only available for demo clients.');
    await store.reset();
    for (const c of Object.values(connectors)) { rmSync(c.simFile, { force: true }); c._sim = null; c.faults = {}; }
    rmSync(mappingsOverride, { force: true });
    mappings = JSON.parse(readFileSync(join(clientDir, 'mappings.json'), 'utf8'));
    for (const c of Object.values(connectors)) {
      const ei = c.cfg.exportImport;
      if (c.mode === 'export' && ei?.autoImportSampleOnFirstRun && ei.sampleFile) importSampleExport(c.id);
    }
    await store.save();
  }

  return {
    clientId, clientConfig, integrations, connectors, store, demo: ctx.demo,
    getMappings: () => mappings, saveMappings, machine, stockView, activity, unmapped,
    submitVisit, getVisit, retry, markEntered, resolveReview, attempt,
    importExport, importSampleExport, briefData, startAutoRetry, resetDemo,
    stop: () => clearInterval(timer),
    syncQueue: () => Object.values(store.data.updates).filter((u) => u.status !== 'confirmed').map(publicUpdate),
    allUpdates: () => Object.values(store.data.updates).map(publicUpdate),
    reviews: () => Object.values(store.data.reviews),
    health: () => ({ ok: true, clientId, demo: ctx.demo, connectors: Object.values(connectors).map((c) => c.status()), responsibilities: resp })
  };
}
