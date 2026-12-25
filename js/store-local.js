// Local-mode storage: one device, no account. Same interface as binderStore in backend.js.
export function localStore(ns) {
  const K = 'dex-binder:' + ns;
  const listeners = new Set();
  const emit = st => listeners.forEach(f => f(st));
  const write = full => {
    try { localStorage.setItem(K, JSON.stringify(full)); emit({ pending: 0, err: null }); }
    catch (e) { emit({ pending: 0, err: e }); }
  };
  return {
    local: true,
    async load() { try { const r = localStorage.getItem(K); return { data: r ? JSON.parse(r) : null, fromCache: false }; } catch (e) { return { data: null, fromCache: false }; } },
    put({ full }) { write(full()); },
    replace(full) { write(full); },
    watch() { /* one device: nothing comes from elsewhere */ },
    onStatus(f) { listeners.add(f); },
    close() { listeners.clear(); },
    async backups() { return []; }
  };
}
