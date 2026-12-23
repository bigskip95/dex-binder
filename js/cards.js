// Card pictures from TCGdex (https://tcgdex.dev): free, open source, no API key. Runs in the browser.
// Lookup by Pokédex number first; if that returns nothing, by name. Every result is checked against the
// Pokémon's name so a loose match (e.g. "Mew" vs "Mewtwo") never slips in.
// Results are cached on the device for 30 days.

const API = 'https://api.tcgdex.net/v2/en';
const DAY = 86400000, TTL = 30 * DAY;

function cacheGet(k) {
  try { const r = localStorage.getItem(k); if (!r) return null; const o = JSON.parse(r); return Date.now() - o.t < TTL ? o.v : null; } catch (e) { return null; }
}
function cacheSet(k, v) { try { localStorage.setItem(k, JSON.stringify({ t: Date.now(), v })); } catch (e) { /* storage full or blocked */ } }

async function getJSON(url) {
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(tm); }
}

// Loose, symbol-free form of a name for matching: "Farfetch'd" -> "farfetchd", "Ho-Oh" -> "ho oh", "Nidoran ♀" -> "nidoran♀".
export function matchKey(s) {
  return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’'.]/g, '').replace(/\s*([♀♂])/g, '$1')
    .replace(/[:\-&/,()]/g, ' ').replace(/\s+/g, ' ').trim();
}
const baseName = name => name.replace(/\s*\(.*?\)\s*/g, ' ').trim();   // "Zygarde (50% Forme)" -> "Zygarde"
function isOf(cardName, pokemon) {
  const c = ' ' + matchKey(cardName) + ' ', p = ' ' + matchKey(baseName(pokemon)) + ' ';
  return c.includes(p);
}

let setsPromise = null;
function sets() {
  if (!setsPromise) {
    const hit = cacheGet('dex-binder:tcg-sets:v1');
    setsPromise = hit ? Promise.resolve(hit) : getJSON(API + '/sets').then(list => {
      const m = {}; (list || []).forEach((s, i) => { m[s.id] = { n: s.name, i }; });
      cacheSet('dex-binder:tcg-sets:v1', m); return m;
    }).catch(e => { setsPromise = null; throw e; });
  }
  return setsPromise;
}

// [{ id, num, name, img, setId, setName, order }] newest first. setOrder(name) gives a release position when known.
export async function cardsFor(dex, pokemon, setOrder) {
  const key = 'dex-binder:tcg-cards:v1:' + dex;
  let list = cacheGet(key);
  if (!list) {
    let raw = [];
    for (const url of [`${API}/cards?dexId=eq:${dex}`, `${API}/cards?dexId=${dex}`, `${API}/cards?name=${encodeURIComponent(baseName(pokemon))}`]) {
      try { const r = await getJSON(url); raw = (Array.isArray(r) ? r : []).filter(c => c && c.name && isOf(c.name, pokemon)); }
      catch (e) { if (url.includes('name=')) throw e; raw = []; }
      if (raw.length) break;
    }
    list = raw.map(c => ({ id: c.id, num: String(c.localId || ''), name: c.name, img: c.image || '' }));
    cacheSet(key, list);
  }
  let setMap = {};
  try { setMap = await sets(); } catch (e) { /* names fall back to set ids */ }
  return list.map(c => {
    const setId = c.num && c.id.endsWith('-' + c.num) ? c.id.slice(0, -(c.num.length + 1)) : c.id.replace(/-[^-]*$/, '');
    const s = setMap[setId];
    const setName = s ? s.n : setId;
    const known = setOrder(setName);
    return { ...c, setId, setName, order: s ? s.i : (known >= 0 ? known : -1) };   // TCGdex lists sets oldest to newest
  }).sort((a, b) => b.order - a.order || a.num.localeCompare(b.num, undefined, { numeric: true }));
}
export const thumb = c => c.img ? c.img + '/low.webp' : '';
export const large = c => c.img ? c.img + '/high.webp' : '';
