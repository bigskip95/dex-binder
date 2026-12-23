// Small shared helpers. No dependencies.

export function dkey(t) {
  return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
}
export function today() { return dkey(new Date()); }
export function isDate(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }

// Monday-start week key for a YYYY-MM-DD date.
export function wkKey(d) {
  const t = new Date(d + 'T00:00:00');
  t.setDate(t.getDate() - ((t.getDay() + 6) % 7));
  return dkey(t);
}

export function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export function fmtD(d) { return new Date(d + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }
export function fmtDL(d) { return new Date(d + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }); }
export function mmss(s) { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
export function num(v) { const n = parseFloat(v); return isNaN(n) ? null : n; }
export function fmtN(n) { return (Math.round(n * 10) / 10).toLocaleString(); }
export function clone(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
