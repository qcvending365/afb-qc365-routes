// Shared connector mechanics. Each vendor (nayax.mjs, sandstar.mjs) is its own
// connector with its own settings in clients/<client>/integrations.json.
//
// Modes:
//   disabled  - not used
//   sample    - reads fictional sample files; may SIMULATE writes (nothing leaves the server)
//   export    - reads files exported from the vendor portal and imported by an admin; no writes
//   live      - vendor API. Locked until AFB supplies official API docs and authorized
//               credentials, and an adapter is written against those docs.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

export const MODES = ['disabled', 'sample', 'export', 'live'];

export function todayAt(hhmm, now = new Date()) {
  const [h, m] = String(hhmm).split(':').map(Number);
  const d = new Date(now);
  d.setHours(h, m, 0, 0);
  return d;
}
export function localDateKey(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Minimal RFC 4180 CSV parser (quotes, commas and newlines inside quotes). */
export function parseCsv(text) {
  const rows = [];
  let row = []; let field = ''; let q = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((v) => v.trim() !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((v) => v.trim() !== '')) rows.push(row);
  return rows;
}

export class Connector {
  /**
   * @param {object} defaults vendor defaults ({ id, displayName, ... })
   * @param {object} cfg      this client's settings for the vendor
   * @param {object} ctx      { clientDir, dataDir, env, store, demo }
   */
  constructor(defaults, cfg, ctx) {
    this.id = defaults.id;
    this.displayName = cfg?.displayName || defaults.displayName;
    this.cfg = { ...defaults, ...cfg };
    this.ctx = ctx;
    this.mode = this.cfg.enabled === false ? 'disabled' : (MODES.includes(this.cfg.mode) ? this.cfg.mode : 'disabled');
    this.faults = {};      // sample-mode fault injection (tests and demo only)
    this.pushCount = 0;    // number of write attempts sent to the (simulated) vendor
    this.simFile = join(ctx.dataDir, `sim-${this.id}.json`);
  }

  get simulated() { return this.mode === 'sample'; }

  credentialPresent() {
    const name = this.cfg.liveApi?.credentialEnv;
    return Boolean(name && this.ctx.env[name]);
  }

  /** Why live API calls are not available. Null would mean live is usable. */
  liveBlocker() {
    const live = this.cfg.liveApi || {};
    if (!live.enabled) return 'Live API is turned off. It will be enabled after AFB provides the official API documentation and authorized credentials.';
    if (!live.docsReference) return 'Live API needs a reference to the official vendor API documentation (liveApi.docsReference).';
    if (!this.credentialPresent()) return `Live API credential is missing. Set the ${live.credentialEnv} environment variable on the server.`;
    return 'Live API adapter has not been written yet. It must be built and tested against the official documentation before use.';
  }

  canRead() {
    if (this.mode === 'sample') return true;
    if (this.mode === 'export') return true;
    return false;
  }

  canWrite() {
    if (this.mode === 'sample') return Boolean(this.cfg.sample?.simulateWrite);
    return false;
  }

  writeBlocker() {
    switch (this.mode) {
      case 'disabled': return `${this.displayName} connector is turned off.`;
      case 'export': return `${this.displayName} is set to export-only access. Counts must be entered in the ${this.displayName} app.`;
      case 'live': return this.liveBlocker();
      case 'sample': return this.cfg.sample?.simulateWrite ? null : `${this.displayName} sample mode is read-only (simulateWrite is off).`;
      default: return 'Unknown connector mode.';
    }
  }

  status() {
    const store = this.ctx.store;
    const imp = store.data.imports[this.id];
    return {
      id: this.id,
      name: this.displayName,
      mode: this.mode,
      simulated: this.simulated,
      canRead: this.canRead(),
      canWrite: this.canWrite(),
      writeBlocker: this.writeBlocker(),
      liveApi: { enabled: Boolean(this.cfg.liveApi?.enabled), docsReference: this.cfg.liveApi?.docsReference || null, blocker: this.liveBlocker() },
      credentialEnv: this.cfg.liveApi?.credentialEnv || null,
      credentialPresent: this.credentialPresent(), // never the value
      exportColumnsConfirmed: Boolean(this.cfg.exportImport?.columnsAreConfirmed),
      lastImport: imp ? { at: imp.importedAt, fileName: imp.fileName, rows: imp.readings.length, skipped: imp.skipped.length, sample: imp.sample } : null
    };
  }

  /* ----- simulated vendor (sample mode only) ----- */
  sim() {
    if (this._sim) return this._sim;
    if (existsSync(this.simFile)) this._sim = JSON.parse(readFileSync(this.simFile, 'utf8'));
    else {
      const file = this.cfg.sample?.inventoryFile;
      const seed = file ? JSON.parse(readFileSync(join(this.ctx.clientDir, file), 'utf8')).readings : [];
      const inventory = {};
      for (const r of seed) {
        inventory[`${r.vendorMachineId}|${r.vendorSlotId}`] = { vendorMachineId: r.vendorMachineId, vendorSlotId: r.vendorSlotId, sku: r.sku, count: r.count, at: todayAt(r.time).toISOString() };
      }
      this._sim = { seededFor: localDateKey(), inventory, applied: {} };
      this.saveSim();
    }
    return this._sim;
  }
  saveSim() {
    mkdirSync(this.ctx.dataDir, { recursive: true });
    writeFileSync(this.simFile + '.tmp', JSON.stringify(this._sim, null, 2));
    renameSync(this.simFile + '.tmp', this.simFile);
  }

  /* ----- reading ----- */
  async readInventory() {
    if (this.mode === 'sample') {
      return Object.values(this.sim().inventory).map((r) => ({ ...r, source: 'sample', simulated: true }));
    }
    if (this.mode === 'export') {
      const imp = this.ctx.store.data.imports[this.id];
      return imp ? imp.readings.map((r) => ({ ...r, source: imp.sample ? 'sample export' : 'export', simulated: Boolean(imp.sample) })) : [];
    }
    return [];
  }

  /** Sales/activity. Until vendor docs are available this comes only from sample files in demo mode. */
  async readSales() {
    const file = this.cfg.sample?.salesFile;
    if (this.mode === 'disabled' || !file || !this.ctx.demo) return [];
    const { sales } = JSON.parse(readFileSync(join(this.ctx.clientDir, file), 'utf8'));
    return sales.map((s) => ({ ...s, at: todayAt(s.time).toISOString(), vendor: this.id, simulated: true }));
  }

  /* ----- export import ----- */
  importExport(csvText, { fileName = 'upload.csv', sample = false, now = new Date() } = {}) {
    const cols = this.cfg.exportImport?.columns;
    if (!cols) throw new Error(`${this.displayName} has no exportImport.columns configured.`);
    const text = sample ? String(csvText).replaceAll('{{TODAY}}', localDateKey(now)) : String(csvText);
    const rows = parseCsv(text);
    if (rows.length < 2) throw new Error('The file has no data rows.');
    const header = rows[0].map((h) => h.trim());
    const idx = {};
    for (const [key, name] of Object.entries(cols)) idx[key] = header.indexOf(name);
    const missing = ['machineId', 'slotId', 'count'].filter((k) => idx[k] < 0).map((k) => `"${cols[k]}"`);
    if (missing.length) {
      throw new Error(`The file is missing column ${missing.join(', ')}. Found: ${header.join(', ')}. Update exportImport.columns for ${this.displayName} to match the export file.`);
    }
    const readings = []; const skipped = [];
    rows.slice(1).forEach((r, i) => {
      const line = i + 2;
      const get = (k) => (idx[k] >= 0 ? String(r[idx[k]] ?? '').trim() : '');
      const count = Number(get('count'));
      if (!get('machineId') || !get('slotId')) { skipped.push({ line, reason: 'Missing machine or slot ID' }); return; }
      if (!Number.isFinite(count) || count < 0 || !Number.isInteger(count)) { skipped.push({ line, reason: `Stock "${get('count')}" is not a whole number` }); return; }
      let at = now;
      if (get('timestamp')) {
        const t = new Date(get('timestamp').replace(' ', 'T'));
        if (Number.isNaN(t.getTime())) { skipped.push({ line, reason: `Timestamp "${get('timestamp')}" is not readable` }); return; }
        at = t;
      }
      readings.push({ vendorMachineId: get('machineId'), vendorSlotId: get('slotId'), sku: get('sku') || null, count, at: at.toISOString() });
    });
    this.ctx.store.data.imports[this.id] = { importedAt: now.toISOString(), fileName, sample, readings, skipped };
    return { vendor: this.id, rows: readings.length, skipped };
  }

  /* ----- writing ----- */
  /** Only the identifiers plus the single measurement the vendor endpoint requires. */
  buildStockPayload({ vendorMachineId, vendorSlotId, finalCount, quantityAdded }) {
    const w = this.cfg.stockWrite || {};
    const f = w.fieldNames || { machine: 'machineId', slot: 'slotId', value: 'quantity' };
    const value = w.measurement === 'quantityAdded' ? quantityAdded : finalCount;
    return { [f.machine]: vendorMachineId, [f.slot]: vendorSlotId, [f.value]: value };
  }

  /**
   * Send one stock measurement. The idempotency key is the AFB update ID, so a repeat
   * of the same update is recognised by the vendor (simulated here) and not applied twice.
   * Returns { outcome: 'confirmed' | 'unknown' | 'rejected', vendorRef?, message? }
   */
  async pushStock({ idempotencyKey, payload, vendorMachineId, vendorSlotId, value }) {
    if (!this.canWrite()) return { outcome: 'rejected', message: this.writeBlocker() };
    // sample mode: simulated vendor
    this.pushCount++;
    const sim = this.sim();
    if (this.faults.rejectNext) {
      this.faults.rejectNext = false;
      return { outcome: 'rejected', message: 'Simulated rejection: vendor did not accept the update.' };
    }
    if (!sim.applied[idempotencyKey]) {
      const key = `${vendorMachineId}|${vendorSlotId}`;
      const at = new Date().toISOString();
      sim.inventory[key] = { ...(sim.inventory[key] || { vendorMachineId, vendorSlotId }), count: value, at };
      sim.applied[idempotencyKey] = { vendorRef: `SIM-${this.id.toUpperCase()}-${Object.keys(sim.applied).length + 1001}`, at, payload };
      this.saveSim();
    }
    if (this.faults.unclearOnce) {
      // The vendor received and applied it, but the reply was lost.
      this.faults.unclearOnce = false;
      return { outcome: 'unknown', message: 'Simulated timeout: the vendor may have received the update, but no clear reply came back.' };
    }
    return { outcome: 'confirmed', vendorRef: sim.applied[idempotencyKey].vendorRef };
  }

  /** Ask the vendor whether an update was applied. found: true | false | null (cannot check). */
  async verifyUpdate(idempotencyKey) {
    if (this.mode !== 'sample') return { found: null };
    const hit = this.sim().applied[idempotencyKey];
    return hit ? { found: true, vendorRef: hit.vendorRef } : { found: false };
  }
}
