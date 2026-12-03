// Builds a deployable folder for ONE client: node scripts/build.mjs <client> [outDir]
// Output contains only that client's config and brand files, never another client's.
import { readFileSync, writeFileSync, rmSync, mkdirSync, cpSync, readdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { validateConfig } from './validate.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const client = process.argv[2] || process.env.CLIENT || 'afb';
const out = resolve(ROOT, process.argv[3] || 'dist');

const errors = validateConfig(client);
if (errors.length) {
  console.error(`Config for "${client}" has problems:\n  - ${errors.join('\n  - ')}`);
  process.exit(1);
}
const clientDir = join(ROOT, 'clients', client);
const config = JSON.parse(readFileSync(join(clientDir, 'config.json'), 'utf8'));
const b = config.brand;

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'brand'), { recursive: true });
cpSync(join(ROOT, 'src'), out, { recursive: true });
// Only public image assets go to the site. integrations.json, mappings.json and
// sample-data/ are server-only and are never published.
const PUBLIC_ASSET = /\.(svg|png|jpe?g|webp|ico)$/i;
for (const f of readdirSync(clientDir)) {
  if (PUBLIC_ASSET.test(f)) cpSync(join(clientDir, f), join(out, 'brand', f));
}
writeFileSync(join(out, 'config.json'), JSON.stringify(config, null, 2));

const vars = {
  APP_TITLE: b.appTitle, PRIMARY: b.primary, ON_PRIMARY: b.onPrimary, ACCENT: b.accent || b.primary,
  LOGO: b.logo, LANG: (b.locale || 'en').split('-')[0]
};
const escAttr = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const html = readFileSync(join(out, 'index.html'), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, k) => escAttr(vars[k] ?? ''));
writeFileSync(join(out, 'index.html'), html);

writeFileSync(join(out, 'manifest.webmanifest'), JSON.stringify({
  name: b.appTitle, short_name: b.name, start_url: './', scope: './', display: 'standalone',
  background_color: '#f4f6f8', theme_color: b.primary,
  icons: [{ src: `brand/${b.logo}`, sizes: 'any', type: b.logo.endsWith('.svg') ? 'image/svg+xml' : 'image/png' }]
}, null, 2));

let commit = 'unknown';
try { commit = execSync('git rev-parse --short HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* not a git checkout */ }
writeFileSync(join(out, 'version.txt'), `client=${client}\ncommit=${commit}\nbuilt=${new Date().toISOString()}\n`);

console.log(`Built "${client}" into ${out}`);
