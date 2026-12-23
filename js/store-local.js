// Local-mode storage: one device, no account. Same interface as binderStore in backend.js.
export function localStore(ns) {
  const K = 'dex-binder:' + ns;
  const listeners = new Set();
  const emit = st => listeners.forEach(f => f(st));
  return {
    local: true,
    async load() { try { const r = localStorage.getItem(K); return r ? JSON.parse(r) : null; } catch (e) { return null; } },
    put(body) {
      try { localStorage.setItem(K, JSON.stringify(body)); emit({ pending: 0, err: null }); }
      catch (e) { emit({ pending: 0, err: e }); }
    },
    onStatus(f) { listeners.add(f); }
  };
}
