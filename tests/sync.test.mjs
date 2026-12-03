// Integration tests for the Kings Mountain drink machine (AFB-KMRS-01) using fictional sample data.
// Nayax is configured export-only; SandStar is in sample mode with simulated writes.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSystem } from '../server/system.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let sys; let dir;
const env = { AFB_SANDSTAR_API_TOKEN: 'test-secret-value-should-never-appear' };

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'afb-test-'));
  sys = createSystem({ rootDir: ROOT, clientId: 'afb', dataDir: dir, env });
});
afterEach(() => { sys.stop(); rmSync(dir, { recursive: true, force: true }); });

const visit = (over = {}) => ({
  visitId: 'visit-test-001', revision: 0, machineId: 'AFB-KMRS-01', driver: 'Dana (demo driver)',
  countedAt: new Date().toISOString(),
  stock: [
    { afbSlotId: 'A1', quantityAdded: 9, finalCount: 12 },
    { afbSlotId: 'A2', quantityAdded: 5, finalCount: 10 },
    { afbSlotId: 'B1', quantityAdded: 6, finalCount: 10 },
    { afbSlotId: 'B2', quantityAdded: 6, finalCount: 8 },
    { afbSlotId: 'C1', quantityAdded: 6, finalCount: 12 }
  ],
  changes: [{ afbSlotId: 'B2', type: 'product_swap', details: 'Site asked for pretzels instead of trail mix.' }],
  ...over
});
const byslot = (out) => Object.fromEntries(out.updates.map((u) => [u.afbSlotId, u]));

test('last known stock shows vendor reading with timestamp and source', async () => {
  const v = await sys.stockView('AFB-KMRS-01');
  const a1 = v.slots.find((s) => s.afbSlotId === 'A1');
  assert.equal(a1.lastKnown.count, 3);
  assert.match(a1.lastKnown.source, /SandStar sample data \(simulated\)/);
  assert.ok(!Number.isNaN(new Date(a1.lastKnown.at).getTime()));
  const b1 = v.slots.find((s) => s.afbSlotId === 'B1');
  assert.match(b1.lastKnown.source, /Nayax sample export file/);
  assert.equal(v.slots.find((s) => s.afbSlotId === 'C1').mapped, false);
});

test('confirmed sample sync: SandStar-owned slots confirm, payload carries only the stock measurement', async () => {
  const out = await sys.submitVisit(visit());
  assert.equal(out.ok, true);
  const s = byslot(out);
  for (const id of ['A1', 'A2']) {
    assert.equal(s[id].status, 'confirmed');
    assert.equal(s[id].simulated, true);
    assert.equal(s[id].statusLabel, 'Confirmed (simulated)');
    assert.ok(s[id].confirmedAt);
  }
  assert.deepEqual(s.A1.sentPayload, { deviceId: 'SS-KMRS-0007', position: '1-1', quantity: 12 });
  assert.deepEqual(Object.keys(s.A1.sentPayload).sort(), ['deviceId', 'position', 'quantity']);
  // AFB keeps both numbers locally
  assert.equal(s.A1.quantityAdded, 9);
  assert.equal(s.A1.finalCount, 12);
  // last known stock now reflects the confirmed count
  const v = await sys.stockView('AFB-KMRS-01');
  const a1 = v.slots.find((x) => x.afbSlotId === 'A1');
  assert.equal(a1.lastKnown.count, 12);
  assert.ok(a1.lastConfirmedSync.at);
  assert.ok(v.lastConfirmedSyncByVendor.sandstar);
});

test('duplicate tap: same visit submitted twice (even concurrently) creates one job per slot and one vendor write', async () => {
  const [a, b] = await Promise.all([sys.submitVisit(visit()), sys.submitVisit(visit())]);
  const c = await sys.submitVisit(visit());
  assert.equal([a, b, c].filter((x) => x.duplicate).length, 2);
  assert.equal(Object.keys(sys.store.data.visits).length, 1);
  assert.equal(Object.keys(sys.store.data.updates).length, 5);
  assert.equal(Object.keys(sys.store.data.reviews).length, 1);
  assert.equal(sys.connectors.sandstar.pushCount, 2); // A1 and A2, once each
  assert.deepEqual(a.updates.map((u) => u.id), c.updates.map((u) => u.id));
});

test('unmapped slot: Needs Review for the admin, with copy-ready text, never sent', async () => {
  const s = byslot(await sys.submitVisit(visit()));
  assert.equal(s.C1.status, 'needs_review');
  assert.equal(s.C1.reason, 'mapping');
  assert.equal(s.C1.action.who, 'Nakia (admin)');
  assert.equal(s.C1.sentPayload, undefined);
  assert.match(s.C1.copyText, /SKU: AFB-FRZ-FRT/);
  assert.match(s.C1.copyText, /Verified count: 12/);
  const un = await sys.unmapped();
  assert.ok(un.afbSlots.some((x) => x.afbSlotId === 'C1'));
  assert.ok(un.vendorSlots.some((x) => x.vendor === 'sandstar' && x.vendorSlotId === '3-1'));
  // After the admin maps it, retry syncs it.
  const m = structuredClone(sys.getMappings());
  const c1 = m.machines[0].slots.find((x) => x.afbSlotId === 'C1');
  c1.inventoryOwner = 'sandstar'; c1.vendorSlotIds = { sandstar: '3-1', nayax: '31' };
  assert.equal(sys.saveMappings(m).ok, true);
  const r = await sys.retry(s.C1.id);
  assert.equal(r.status, 'confirmed');
});

test('export-only vendor: Nayax slots Need Manual Entry with copy-ready update; marking entered confirms', async () => {
  const s = byslot(await sys.submitVisit(visit()));
  for (const id of ['B1', 'B2']) {
    assert.equal(s[id].status, 'needs_manual_entry');
    assert.equal(s[id].action.who, 'Nakia (Mel learning)');
    assert.equal(s[id].sentPayload, undefined);
  }
  assert.equal(s.B1.copyText, [
    'Nayax stock update',
    'Machine: Kings Mountain Drink Machine (AFB AFB-KMRS-01, Nayax NX-48213)',
    'Slot: B1 (Nayax slot 21), Shelf 2, left',
    'SKU: AFB-SPT-BLU (Sports Drink Blue 600 mL)',
    'Verified count: 10',
    s.B1.copyText.split('\n')[5],
    `AFB update ID: ${s.B1.id}`
  ].join('\n'));
  const done = await sys.markEntered(s.B1.id, 'Nakia');
  assert.equal(done.status, 'confirmed');
  assert.equal(done.confirmedVia, 'manual');
  assert.equal(done.simulated, false);
});

test('unclear vendor response: verified before retry, not sent twice', async () => {
  sys.connectors.sandstar.faults.unclearOnce = true;
  const out = await sys.submitVisit(visit({ stock: [{ afbSlotId: 'A1', quantityAdded: 9, finalCount: 12 }] }));
  const u = out.updates[0];
  assert.equal(u.status, 'pending');
  assert.equal(u.verifyBeforeRetry, true);
  assert.equal(sys.connectors.sandstar.pushCount, 1);
  const r = await sys.retry(u.id);
  assert.equal(r.status, 'confirmed');
  assert.equal(sys.connectors.sandstar.pushCount, 1); // verified, not re-sent
  assert.match(r.history.map((h) => h.event).join(' | '), /Verified: vendor already applied it/);
});

test('rejected update needs review; product swap stays a separate review item', async () => {
  sys.connectors.sandstar.faults.rejectNext = true;
  const out = await sys.submitVisit(visit({ stock: [{ afbSlotId: 'A2', quantityAdded: 1, finalCount: 6 }] }));
  assert.equal(out.updates[0].status, 'needs_review');
  assert.equal(out.reviews[0].typeLabel, 'Product swap');
  assert.match(out.reviews[0].note, /Not sent to any vendor/);
});

test('sales reported by both vendors are counted once, from the reporting source', async () => {
  const a = await sys.activity('AFB-KMRS-01');
  assert.equal(a.reportingSource, 'nayax');
  assert.equal(a.byVendor.nayax.reported, 9);
  assert.equal(a.byVendor.sandstar.reported, 9);
  assert.equal(a.units, 9);
  assert.equal(a.byVendor.sandstar.ignored, 9);
});

test('invalid counts are rejected before anything is saved', async () => {
  const out = await sys.submitVisit(visit({ visitId: 'visit-bad-01', stock: [{ afbSlotId: 'A1', quantityAdded: 2, finalCount: 99 }] }));
  assert.equal(out.ok, false);
  assert.match(out.errors[0], /above capacity/);
  assert.equal(Object.keys(sys.store.data.visits).length, 0);
});

test('secrets never appear in status output', async () => {
  const text = JSON.stringify([sys.health(), await sys.briefData(), await sys.stockView('AFB-KMRS-01')]);
  assert.ok(!text.includes(env.AFB_SANDSTAR_API_TOKEN));
  assert.match(text, /"credentialPresent":true/);
});

test('live mode stays locked without official docs, even with a credential', () => {
  const c = sys.connectors.sandstar;
  c.cfg.liveApi = { enabled: true, docsReference: null, credentialEnv: 'AFB_SANDSTAR_API_TOKEN' };
  c.mode = 'live';
  assert.equal(c.canWrite(), false);
  assert.match(c.writeBlocker(), /official vendor API documentation/);
});

test('export import reports a column mismatch clearly', () => {
  assert.throws(() => sys.importExport('nayax', 'Foo,Bar\n1,2\n', 'x.csv'), /missing column "Machine ID"/);
  const r = sys.importExport('nayax', 'Machine ID,Slot,Product Code,Current Stock,Last Updated\nNX-48213,21,AFB-SPT-BLU,7,2026-12-03 09:00\nNX-48213,22,,lots,\n', 'x.csv');
  assert.equal(r.rows, 1);
  assert.equal(r.skipped.length, 1);
});
