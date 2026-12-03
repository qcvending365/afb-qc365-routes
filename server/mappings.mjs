// Validation for machine/slot mappings. Used by the server (admin saves) and scripts/validate.mjs.

export function validateMappings(m, connectorIds) {
  const errors = [];
  const need = (c, msg) => { if (!c) errors.push(msg); };
  need(Array.isArray(m?.machines), 'mappings.machines must be a list');
  const machineIds = new Set();
  const vendorMachineSeen = {};
  for (const mc of m?.machines || []) {
    const id = mc.afbMachineId;
    need(typeof id === 'string' && /^[A-Za-z0-9_-]+$/.test(id), `AFB machine ID "${id}" may use only letters, numbers, dashes and underscores`);
    need(!machineIds.has(id), `Duplicate AFB machine ID "${id}"`); machineIds.add(id);
    need(mc.name, `Machine ${id} needs a name`);
    for (const [v, vid] of Object.entries(mc.vendorMachineIds || {})) {
      need(connectorIds.includes(v), `Machine ${id}: unknown vendor "${v}"`);
      if (!vid) continue;
      const k = `${v}|${vid}`;
      need(!vendorMachineSeen[k], `${v} machine ID "${vid}" is mapped to both ${vendorMachineSeen[k]} and ${id}`);
      vendorMachineSeen[k] = id;
    }
    const src = mc.salesReportingSource;
    need(src == null || connectorIds.includes(src), `Machine ${id}: sales reporting source "${src}" is not a configured vendor`);
    const slotIds = new Set();
    const vendorSlotSeen = {};
    for (const s of mc.slots || []) {
      const sid = s.afbSlotId;
      need(typeof sid === 'string' && /^[A-Za-z0-9_-]+$/.test(sid), `Machine ${id}: slot ID "${sid}" may use only letters, numbers, dashes and underscores`);
      need(!slotIds.has(sid), `Machine ${id}: duplicate slot "${sid}"`); slotIds.add(sid);
      need(s.sku, `Machine ${id} slot ${sid}: product SKU is required`);
      need(s.capacity == null || (Number.isInteger(s.capacity) && s.capacity > 0), `Machine ${id} slot ${sid}: capacity must be a whole number above 0`);
      need(s.inventoryOwner == null || connectorIds.includes(s.inventoryOwner), `Machine ${id} slot ${sid}: inventory owner "${s.inventoryOwner}" is not a configured vendor`);
      need(s.salesReportingSource == null || connectorIds.includes(s.salesReportingSource), `Machine ${id} slot ${sid}: sales reporting source "${s.salesReportingSource}" is not a configured vendor`);
      for (const [v, vs] of Object.entries(s.vendorSlotIds || {})) {
        need(connectorIds.includes(v), `Machine ${id} slot ${sid}: unknown vendor "${v}"`);
        if (!vs) continue;
        const k = `${v}|${vs}`;
        need(!vendorSlotSeen[k], `Machine ${id}: ${v} slot "${vs}" is mapped to both ${vendorSlotSeen[k]} and ${sid}`);
        vendorSlotSeen[k] = sid;
      }
    }
  }
  return errors;
}

/** Is this slot fully mapped to the vendor that owns its inventory record? */
export function slotMapping(machine, slot) {
  const owner = slot.inventoryOwner || null;
  const vendorMachineId = owner ? machine.vendorMachineIds?.[owner] || null : null;
  const vendorSlotId = owner ? slot.vendorSlotIds?.[owner] || null : null;
  let problem = null;
  if (!owner) problem = 'No vendor is set as the owner of this slot\'s inventory record.';
  else if (!vendorMachineId) problem = `Machine has no ${owner} machine ID.`;
  else if (!vendorSlotId) problem = `Slot has no ${owner} slot ID.`;
  return { owner, vendorMachineId, vendorSlotId, mapped: !problem, problem };
}
