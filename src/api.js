// Talks to the AFB server (server/index.mjs). Paths are relative so the app also works under a sub-path.
// Never returns or stores vendor credentials: those exist only on the server.

export async function api(path, { method = 'GET', body, text, admin = false, timeout = 10000 } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (text !== undefined) headers['Content-Type'] = 'text/csv';
  if (admin) {
    const key = sessionStorage.getItem('admin-key');
    if (key) headers['X-Admin-Key'] = key;
  }
  try {
    const res = await fetch(path.replace(/^\//, ''), {
      method, headers, signal: ctl.signal, cache: 'no-store',
      body: body !== undefined ? JSON.stringify(body) : text
    });
    let data = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    return { ok: res.ok, status: res.status, data };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: e.name === 'AbortError' ? 'timeout' : 'network' };
  } finally {
    clearTimeout(t);
  }
}
