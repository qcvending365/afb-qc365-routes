// Checks a client config for mistakes before building. Usage: node scripts/validate.mjs [client ...]
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RULE_TYPES } from '../src/rules.js';
import { validateMappings } from '../server/mappings.mjs';
import { MODES } from '../server/connectors/base.mjs';

const KNOWN_CONNECTORS = ['nayax', 'sandstar'];
const SECRETISH = /^(api[_-]?key|apikey|password|secret|token|access[_-]?token|client[_-]?secret|bearer)$/i;
function findSecrets(obj, path = '') {
  const hits = [];
  if (obj && typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      if (SECRETISH.test(k) && v) hits.push(path + k);
      hits.push(...findSecrets(v, `${path}${k}.`));
    }
  }
  return hits;
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;
const HEX = /^#[0-9a-fA-F]{6}$/;

function luminance(hex) {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

export function validateConfig(client) {
  const dir = join(ROOT, 'clients', client);
  const errors = [];
  const file = join(dir, 'config.json');
  if (!existsSync(file)) return [`clients/${client}/config.json not found`];
  let c;
  try { c = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { return [`config.json is not valid JSON: ${e.message}`]; }
  const need = (cond, msg) => { if (!cond) errors.push(msg); };

  need(c.clientId === client, `clientId must be "${client}" (matches the folder name)`);
  need(/^[a-z0-9-]+$/.test(c.clientId || ''), 'clientId may use only lowercase letters, numbers and dashes');
  for (const k of ['name', 'appTitle', 'logo', 'primary', 'onPrimary']) need(c.brand?.[k], `brand.${k} is required`);
  for (const k of ['primary', 'onPrimary', 'accent']) if (c.brand?.[k]) need(HEX.test(c.brand[k]), `brand.${k} must look like #12AB34`);
  if (HEX.test(c.brand?.primary || '') && HEX.test(c.brand?.onPrimary || '')) {
    const r = contrast(c.brand.primary, c.brand.onPrimary);
    need(r >= 4.5, `brand.primary and brand.onPrimary contrast is ${r.toFixed(2)}:1; it must be at least 4.5:1 for readable buttons`);
  }
  if (c.brand?.logo) need(existsSync(join(dir, c.brand.logo)), `logo file clients/${client}/${c.brand.logo} is missing`);
  need(c.owner?.name, 'owner.name is required');
  need(c.checklists && Object.keys(c.checklists).length, 'at least one checklist is required');
  for (const [id, list] of Object.entries(c.checklists || {})) {
    need(Array.isArray(list.items) && list.items.length, `checklist "${id}" needs items`);
    const ids = (list.items || []).map((i) => i.id);
    need(new Set(ids).size === ids.length, `checklist "${id}" has duplicate item ids`);
    for (const i of list.items || []) need(i.id && i.label, `checklist "${id}" has an item without id or label`);
  }
  need(Array.isArray(c.routes) && c.routes.length, 'at least one route is required');
  const routeIds = new Set();
  for (const r of c.routes || []) {
    need(r.id && /^[a-z0-9-]+$/.test(r.id), `route id "${r.id}" must use lowercase letters, numbers and dashes`);
    need(!routeIds.has(r.id), `duplicate route id "${r.id}"`); routeIds.add(r.id);
    need(r.name, `route "${r.id}" needs a name`);
    const stopIds = new Set();
    for (const s of r.stops || []) {
      need(s.id && /^[a-z0-9-]+$/.test(s.id), `stop id "${s.id}" in route "${r.id}" must use lowercase letters, numbers and dashes`);
      need(!stopIds.has(s.id), `duplicate stop id "${s.id}" in route "${r.id}"`); stopIds.add(s.id);
      need(s.name, `stop "${s.id}" needs a name`);
      if (s.due) need(TIME.test(s.due), `stop "${s.id}" due must be HH:MM (24-hour)`);
      if (s.checklist) need(c.checklists?.[s.checklist], `stop "${s.id}" uses unknown checklist "${s.checklist}"`);
    }
    need(stopIds.size, `route "${r.id}" needs at least one stop`);
  }
  for (const rule of c.reminderRules || []) {
    need(RULE_TYPES.includes(rule.type), `reminder rule "${rule.id}" has unknown type "${rule.type}". Known: ${RULE_TYPES.join(', ')}`);
    need(rule.message, `reminder rule "${rule.id}" needs a message`);
    if (rule.time) need(TIME.test(rule.time), `reminder rule "${rule.id}" time must be HH:MM`);
  }
  for (const s of c.demoSeed?.visits || []) {
    const r = (c.routes || []).find((x) => x.id === s.routeId);
    need(r?.stops.some((x) => x.id === s.stopId), `demoSeed visit points to unknown stop ${s.routeId}/${s.stopId}`);
    need(TIME.test(s.completedAt || ''), `demoSeed visit ${s.stopId} completedAt must be HH:MM`);
  }
  // Credentials never belong in a client folder; they go in the host's secret settings.
  for (const f of readdirSync(dir)) {
    need(!/^\.env|secret|credential|\.pem$|\.key$/i.test(f), `clients/${client}/${f} looks like a credential file. Keep secrets in your hosting provider's settings, not in the repo.`);
  }
  // Optional server-only integration files
  const intFile = join(dir, 'integrations.json');
  const mapFile = join(dir, 'mappings.json');
  if (existsSync(intFile) !== existsSync(mapFile)) errors.push('integrations.json and mappings.json must be added together');
  if (existsSync(intFile) && existsSync(mapFile)) {
    let ints; let maps;
    try { ints = JSON.parse(readFileSync(intFile, 'utf8')); } catch (e) { errors.push(`integrations.json is not valid JSON: ${e.message}`); }
    try { maps = JSON.parse(readFileSync(mapFile, 'utf8')); } catch (e) { errors.push(`mappings.json is not valid JSON: ${e.message}`); }
    if (ints && maps) {
      const ids = Object.keys(ints.connectors || {});
      for (const id of ids) {
        const cc = ints.connectors[id];
        need(KNOWN_CONNECTORS.includes(id), `integrations.json: unknown connector "${id}"`);
        need(MODES.includes(cc.mode), `integrations.json: ${id}.mode must be one of ${MODES.join(', ')}`);
        for (const f of [cc.sample?.inventoryFile, cc.sample?.salesFile, cc.exportImport?.sampleFile].filter(Boolean)) {
          need(existsSync(join(dir, f)), `integrations.json: ${id} refers to missing file ${f}`);
        }
        if (cc.stockWrite) need(['finalCount', 'quantityAdded'].includes(cc.stockWrite.measurement), `integrations.json: ${id}.stockWrite.measurement must be finalCount or quantityAdded`);
        if (cc.mode === 'live') need(cc.liveApi?.enabled && cc.liveApi?.docsReference, `integrations.json: ${id} is in live mode without liveApi.enabled and liveApi.docsReference`);
      }
      for (const h of findSecrets(ints)) errors.push(`integrations.json: "${h}" looks like a secret value. Put secrets in server environment variables and reference them with liveApi.credentialEnv.`);
      errors.push(...validateMappings(maps, ids).map((e) => `mappings.json: ${e}`));
      const machineIds = new Set((maps.machines || []).map((mm) => mm.afbMachineId));
      for (const r of c.routes || []) for (const s of r.stops || []) {
        if (s.machineId) need(machineIds.has(s.machineId), `stop "${s.id}" refers to unknown machine "${s.machineId}"`);
      }
    }
  } else {
    for (const r of c.routes || []) for (const s of r.stops || []) {
      need(!s.machineId, `stop "${s.id}" has a machineId but the client has no mappings.json`);
    }
  }
  if (/"(api[_-]?key|password|secret|token)"\s*:/i.test(readFileSync(file, 'utf8'))) {
    errors.push('config.json contains a key named like a password, token or API key. Config is public once deployed; keep secrets out.');
  }
  return errors;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const clients = process.argv.slice(2).length ? process.argv.slice(2) : readdirSync(join(ROOT, 'clients'));
  let failed = false;
  for (const client of clients) {
    const errs = validateConfig(client);
    if (errs.length) { failed = true; console.error(`✗ ${client}\n  - ${errs.join('\n  - ')}`); }
    else console.log(`✓ ${client} config is valid`);
  }
  process.exit(failed ? 1 : 0);
}
