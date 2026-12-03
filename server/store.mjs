// AFB system of record for the demo server: one JSON file per client in data/<client>/.
// Writes are serialized and atomic (write temp file, then rename).
// For production, replace with a real database (see docs/PRODUCTION.md); keep the same shape.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

const EMPTY = () => ({ visits: {}, updates: {}, reviews: {}, imports: {} });

export function createStore(dataDir) {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, 'db.json');
  const data = existsSync(file) ? { ...EMPTY(), ...JSON.parse(readFileSync(file, 'utf8')) } : EMPTY();
  // In-flight markers don't survive a restart; those updates are verified before any retry.
  for (const u of Object.values(data.updates)) {
    if (u.inFlight) { delete u.inFlight; u.verifyBeforeRetry = true; }
  }
  let chain = Promise.resolve();
  return {
    data,
    file,
    save() {
      chain = chain.then(() => {
        writeFileSync(file + '.tmp', JSON.stringify(data, null, 2));
        renameSync(file + '.tmp', file);
      });
      return chain;
    },
    reset() {
      Object.assign(data, EMPTY());
      for (const k of Object.keys(data)) if (!(k in EMPTY())) delete data[k];
      return this.save();
    }
  };
}
