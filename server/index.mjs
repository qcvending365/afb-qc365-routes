// AFB server: serves the built app (dist/) and the integration API for ONE client.
// Usage: CLIENT=afb node server/index.mjs     (npm start builds first)
// Secrets come from environment variables or a git-ignored .env file, never from the repo.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { join, resolve, extname, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { loadEnv } from './env.mjs';
import { createSystem } from './system.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const env = loadEnv(join(ROOT, '.env'));
const clientId = env.CLIENT || 'afb';
const port = Number(env.PORT || 8080);
const host = env.HOST || '0.0.0.0';
const production = env.NODE_ENV === 'production';
const adminKey = env.ADMIN_KEY || '';
const staticRoot = resolve(env.STATIC_DIR || join(ROOT, 'dist'));

const sys = createSystem({ rootDir: ROOT, clientId, dataDir: env.DATA_DIR ? resolve(env.DATA_DIR) : undefined, env, log: (m) => console.log(`[${new Date().toISOString()}] ${m}`) });
if (production && !adminKey) {
  console.error('ADMIN_KEY must be set when NODE_ENV=production. Admin screens stay locked until it is.');
}
sys.startAutoRetry();

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8'
};
const send = (res, code, body) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(body));
};
function readBody(req, limit) {
  return new Promise((resolveBody, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(Object.assign(new Error('Request is too large'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
async function json(req) {
  const t = await readBody(req, 1_000_000);
  try { return t ? JSON.parse(t) : {}; } catch { throw Object.assign(new Error('Body is not valid JSON'), { code: 400 }); }
}
function adminAllowed(req) {
  if (!adminKey) return !production; // open only for local demos
  const given = Buffer.from(String(req.headers['x-admin-key'] || ''));
  const want = Buffer.from(adminKey);
  return given.length === want.length && timingSafeEqual(given, want);
}

async function api(req, res, path) {
  const m = (re) => path.match(re);
  let r;
  if (req.method === 'GET' && path === '/api/health') return send(res, 200, { ...sys.health(), adminProtected: Boolean(adminKey), adminOpen: !adminKey && !production });
  if (req.method === 'GET' && (r = m(/^\/api\/machines\/([^/]+)\/stock$/))) {
    const v = await sys.stockView(decodeURIComponent(r[1]));
    return v ? send(res, 200, v) : send(res, 404, { error: 'Unknown machine' });
  }
  if (req.method === 'POST' && path === '/api/visits') {
    const out = await sys.submitVisit(await json(req));
    return send(res, out.ok ? 200 : 400, out);
  }
  if (req.method === 'GET' && (r = m(/^\/api\/visits\/([^/]+)$/))) {
    const rev = Number(new URL(req.url, 'http://x').searchParams.get('revision') || 0);
    const v = sys.getVisit(decodeURIComponent(r[1]), rev);
    return v ? send(res, 200, v) : send(res, 404, { error: 'Visit not found on server' });
  }
  if (req.method === 'POST' && (r = m(/^\/api\/updates\/([^/]+)\/retry$/))) {
    const u = await sys.retry(decodeURIComponent(r[1]));
    return u ? send(res, 200, u) : send(res, 404, { error: 'Unknown update' });
  }
  if (req.method === 'POST' && (r = m(/^\/api\/updates\/([^/]+)\/entered$/))) {
    const b = await json(req);
    const u = await sys.markEntered(decodeURIComponent(r[1]), String(b.by || '').slice(0, 80));
    return u ? send(res, 200, u) : send(res, 404, { error: 'Unknown update' });
  }
  if (req.method === 'GET' && path === '/api/brief-data') {
    const date = new URL(req.url, 'http://x').searchParams.get('date') || undefined;
    return send(res, 200, await sys.briefData(date));
  }

  // ----- admin -----
  if (path.startsWith('/api/admin/')) {
    if (!adminAllowed(req)) return send(res, 401, { error: adminKey ? 'Admin key required' : 'Admin is locked: set ADMIN_KEY on the server' });
    if (req.method === 'GET' && path === '/api/admin/mappings') return send(res, 200, sys.getMappings());
    if (req.method === 'PUT' && path === '/api/admin/mappings') {
      const out = sys.saveMappings(await json(req));
      return send(res, out.ok ? 200 : 400, out);
    }
    if (req.method === 'GET' && path === '/api/admin/unmapped') return send(res, 200, await sys.unmapped());
    if (req.method === 'GET' && path === '/api/admin/queue') return send(res, 200, { updates: sys.syncQueue(), reviews: sys.reviews() });
    if (req.method === 'POST' && (r = m(/^\/api\/admin\/import\/([a-z0-9-]+)$/))) {
      const fileName = String(new URL(req.url, 'http://x').searchParams.get('file') || 'upload.csv').slice(0, 120);
      try { return send(res, 200, sys.importExport(r[1], await readBody(req, 5_000_000), fileName)); }
      catch (e) { return send(res, e.code === 413 ? 413 : 400, { error: e.message }); }
    }
    if (req.method === 'POST' && (r = m(/^\/api\/admin\/import-sample\/([a-z0-9-]+)$/))) {
      try { return send(res, 200, sys.importSampleExport(r[1])); } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (req.method === 'POST' && (r = m(/^\/api\/admin\/reviews\/([^/]+)\/resolve$/))) {
      const b = await json(req);
      const out = await sys.resolveReview(decodeURIComponent(r[1]), String(b.by || '').slice(0, 80));
      return out ? send(res, 200, out) : send(res, 404, { error: 'Unknown review item' });
    }
    if (req.method === 'POST' && path === '/api/admin/simulate') {
      const b = await json(req);
      const c = sys.connectors[b.vendor];
      if (!c || c.mode !== 'sample') return send(res, 400, { error: 'Simulation is only available for a connector in sample mode.' });
      if (!['unclearOnce', 'rejectNext'].includes(b.fault)) return send(res, 400, { error: 'Unknown fault' });
      c.faults[b.fault] = true;
      return send(res, 200, { ok: true, vendor: c.id, fault: b.fault });
    }
    if (req.method === 'POST' && path === '/api/admin/reset-demo') {
      try { await sys.resetDemo(); return send(res, 200, { ok: true }); } catch (e) { return send(res, 400, { error: e.message }); }
    }
  }
  return send(res, 404, { error: 'Not found' });
}

const server = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path.startsWith('/api/')) return await api(req, res, path);
    let file = resolve(join(staticRoot, path));
    if (file !== staticRoot && !file.startsWith(staticRoot + sep)) { res.writeHead(403).end('Forbidden'); return; }
    if ((await stat(file).catch(() => null))?.isDirectory()) file = join(file, 'index.html');
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    res.end(body);
  } catch (e) {
    if (res.headersSent) return;
    if (e.code === 'ENOENT') { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found'); return; }
    send(res, e.code === 400 || e.code === 413 ? e.code : 500, { error: e.code === 400 || e.code === 413 ? e.message : 'Server error' });
    if (!(e.code === 400 || e.code === 413)) console.error(e);
  }
});

server.listen(port, host, () => {
  console.log(`\nAFB server for client "${clientId}" serving ${staticRoot}\n`);
  console.log(`  On this computer:  http://localhost:${port}/`);
  const lan = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal);
  for (const i of lan) console.log(`  On your phone:     http://${i.address}:${port}/   (same Wi-Fi)`);
  console.log(`  Owner view: #/owner    Admin: #/admin`);
  for (const c of Object.values(sys.connectors)) {
    const s = c.status();
    console.log(`  ${s.name.padEnd(9)} mode=${s.mode}${s.simulated ? ' (SIMULATED)' : ''} write=${s.canWrite ? 'yes' : 'no'} credential=${s.credentialPresent ? 'set' : 'not set'}`);
  }
  console.log(adminKey ? '  Admin: protected by ADMIN_KEY' : (production ? '  Admin: LOCKED (set ADMIN_KEY)' : '  Admin: OPEN (local demo only; set ADMIN_KEY to protect)'));
  console.log('\nPress Ctrl+C to stop.\n');
});
