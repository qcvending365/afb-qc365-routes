// DEVICE-LOCAL demo storage. Nothing here leaves the phone.
// Visit records live in localStorage; photos live in IndexedDB.
// Every key and database is namespaced by clientId, so two clients never share data
// even when they are opened in the same browser.
// For production, replace this module with one that calls a shared backend
// (see docs/PRODUCTION.md). The rest of the app only uses the methods below.

export function createStore(clientId) {
  const KEY = `routes:${clientId}:v1`;
  const DB = `routes-photos:${clientId}`;
  const memory = new Map(); // fallback if IndexedDB is unavailable
  let dbPromise = null;

  function db() {
    if (!('indexedDB' in window)) return Promise.reject(new Error('no indexedDB'));
    dbPromise ||= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('photos');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  async function tx(mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction('photos', mode);
      const r = fn(t.objectStore('photos'));
      t.oncomplete = () => resolve(r?.result);
      t.onerror = () => reject(t.error);
    });
  }

  return {
    persistent: true,
    load() {
      try { return JSON.parse(localStorage.getItem(KEY)) || { visits: {} }; }
      catch { return { visits: {} }; }
    },
    save(state) {
      try { localStorage.setItem(KEY, JSON.stringify(state)); return true; }
      catch { this.persistent = false; return false; }
    },
    async putPhoto(id, dataUrl) {
      try { await tx('readwrite', (s) => s.put(dataUrl, id)); }
      catch { memory.set(id, dataUrl); this.persistent = false; }
    },
    async getPhoto(id) {
      if (memory.has(id)) return memory.get(id);
      try { return await tx('readonly', (s) => s.get(id)); } catch { return null; }
    },
    async deletePhoto(id) {
      memory.delete(id);
      try { await tx('readwrite', (s) => s.delete(id)); } catch { /* ignore */ }
    },
    async clear() {
      localStorage.removeItem(KEY);
      memory.clear();
      try { await tx('readwrite', (s) => s.clear()); } catch { /* ignore */ }
    }
  };
}
