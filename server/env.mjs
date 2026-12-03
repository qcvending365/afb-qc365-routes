// Loads KEY=value lines from a .env file into a plain object (process env wins).
// .env files are git-ignored. Secrets live only here or in the host's environment settings.
import { readFileSync, existsSync } from 'node:fs';

export function loadEnv(file) {
  const env = {};
  if (file && existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && !line.trim().startsWith('#')) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
    }
  }
  return { ...env, ...process.env };
}
