// Card pictures and live prices from TCGdex (https://tcgdex.dev): free, open source, no API key. Runs in the browser.
// Pictures: lookup by Pokédex number first; if that returns nothing, by name. Every result is checked with the
// name matcher so a loose match (e.g. "Mew" vs "Mewtwo") never slips in. Cached on the device for 30 days.
// Prices: TCGplayer market price (based on recent sales) and Cardmarket averages, from each card's full record.
// TCGdex refreshes TCGplayer prices about hourly; we keep a card's prices for 12 hours.

import { baseName } from './names.js';

const API = 'https://api.tcgdex.net/v2/en';
const DAY = 86400000, TTL = 7 * DAY, PRICE_TTL = 12 * 3600000;   // card lists a week, so new sets show up soon
const P_CARDS = 'dex-binder:tcg-cards:v2:', P_DETAIL = 'dex-binder:tcg-card:v1:', K_SETS = 'dex-binder:tcg-sets:v2', K_ABBR = 'dex-binder:tcg-abbr:v1';

function cacheGet(k, ttl, stale) {
  try { const r = localStorage.getItem(k); if (!r) return null; const o = JSON.parse(r); return (stale || Date.now() - o.t < (ttl || TTL)) ? o.v : null; } catch (e) { return null; }
}
function cacheSet(k, v) {
  const body = JSON.stringify({ t: Date.now(), v });
  try { localStorage.setItem(k, body); }
  catch (e) {
    // Storage full: drop the older half of the cached card records, then the rest if that wasn't enough.
    const saved = x => Number((localStorage.getItem(x).match(/^\{"t":(\d+)/) || [])[1]) || 0;
    try {
      const old = Object.keys(localStorage).filter(x => x.startsWith(P_DETAIL) || x.startsWith(P_CARDS)).map(x => [saved(x), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
      const half = Math.ceil(old.length / 2);
      old.slice(0, half).forEach(x => localStorage.removeItem(x));
      try { localStorage.setItem(k, body); }
      catch (x) { old.slice(half).forEach(y => localStorage.removeItem(y)); localStorage.setItem(k, body); }
    } catch (x) { /* give up quietly */ }
  }
}

// At most 6 requests to TCGdex at once across the whole app; the rest wait their turn.
let active = 0; const waiting = [];
async function getJSON(url) {
  if (active >= 6) await new Promise(res => waiting.push(res)); else active++;
  try { return await fetchJSON(url); }
  finally { const next = waiting.shift(); if (next) next(); else active--; }
}
async function fetchJSON(url) {
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(tm); }
}

let setsPromise = null;
function sets() {
  if (!setsPromise) {
    const hit = cacheGet(K_SETS, DAY);   // the set list is checked daily, so a new set is noticed within a day
    setsPromise = hit ? Promise.resolve(hit) : getJSON(API + '/sets').then(list => {
      const m = {}; (list || []).forEach((s, i) => { const cc = s.cardCount || {}; m[s.id] = { n: s.name, i, o: cc.official || 0, t: cc.total || 0 }; });
      cacheSet(K_SETS, m); return m;
    }).catch(e => { setsPromise = null; const old = cacheGet(K_SETS, 0, true); if (old) return old; throw e; });
  }
  return setsPromise;
}

// Pokémon TCG Pocket (the phone game) cards share TCGdex with real cards. They aren't physical, so they're left out.
const isPocket = c => /\/tcgp\//.test(c.img || '') || /^(A\d+[a-z]?|B\d+[a-z]?|P-[AB])$/.test(c.setId || '');

// [{ id, num, name, img, setId, setName, official, total, order }] newest first.
// isOf(cardName) says whether a card features this Pokémon; setOrder(name) gives a release position when known.
// A card list is fetched again after 7 days, when TCGdex adds a set (checked daily), or when you tap Refresh.
// Both lookups are merged: by Pokédex number, and by name (which catches new cards before their number is filled in).
export function forgetCards(dex) { try { localStorage.removeItem(P_CARDS + dex); } catch (e) { /* ignore */ } }
export async function cardsFor(dex, pokemon, setOrder, isOf) {
  const key = P_CARDS + dex;
  let setMap = {};
  try { setMap = await sets(); } catch (e) { /* names fall back to set ids */ }
  const nSets = Object.keys(setMap).length;
  let entry = cacheGet(key);
  if (entry && Array.isArray(entry)) entry = null;                    // older format: fetch again
  if (entry && nSets && entry.n < nSets) entry = null;                // TCGdex has a set this list hasn't seen
  let list = entry && entry.list;
  if (!list) {
    const old = cacheGet(key, 0, true), oldList = old && !Array.isArray(old) ? old.list : (old || []);   // still better than nothing with no signal
    const got = await Promise.allSettled([`${API}/cards?dexId=eq:${dex}`, `${API}/cards?name=${encodeURIComponent(baseName(pokemon))}`].map(getJSON));
    const raw = new Map();
    for (const g of got) if (g.status === 'fulfilled' && Array.isArray(g.value)) for (const c of g.value) if (c && c.id && c.name && isOf(c.name)) raw.set(c.id, c);
    if (got.every(g => g.status === 'rejected') && !oldList.length) throw got[0].reason;
    list = [...raw.values()].map(c => ({ id: c.id, num: String(c.localId || ''), name: c.name, img: c.image || '' }));
    if (!list.length) list = oldList;
    else if (got.every(g => g.status === 'fulfilled')) cacheSet(key, { n: nSets, list });   // don't keep an empty or partly failed answer
  }
  return list.map(c => {
    const setId = c.num && c.id.endsWith('-' + c.num) ? c.id.slice(0, -(c.num.length + 1)) : c.id.replace(/-[^-]*$/, '');
    const s = setMap[setId];
    const setName = s ? s.n : setId;
    const known = setOrder(setName);
    return { ...c, setId, setName, official: s ? s.o : 0, total: s ? s.t : 0, abbr: abbrs()[setId] || '', order: s ? s.i : (known >= 0 ? known : -1) };   // TCGdex lists sets oldest to newest
  }).filter(c => !isPocket(c)).sort((a, b) => b.order - a.order || a.num.localeCompare(b.num, undefined, { numeric: true }));
}

/* ---------- Finding a card: "002/132", "Mega Evolution 2", "MEG 134", "Ivysaur 002/132" ---------- */
// Set codes printed on cards (MEG, MEW, BS…) only come with each set's full record, so we fetch them
// for the sets one Pokémon has, the first time you search, and keep them for 30 days.
let abbrCache = null;
function abbrs() { if (!abbrCache) abbrCache = cacheGet(K_ABBR) || {}; return abbrCache; }
export async function loadAbbrs(list) {
  const have = abbrs(), need = [...new Set(list.map(c => c.setId))].filter(id => !(id in have));
  if (!need.length) return false;
  await pool(need, 4, async id => { try { const s = await getJSON(`${API}/sets/${encodeURIComponent(id)}`); have[id] = (s.abbreviation && s.abbreviation.official) || ''; } catch (e) { /* try again next time */ } });
  cacheSet(K_ABBR, have);
  list.forEach(c => { c.abbr = have[c.setId] || ''; });
  return true;
}
const normNum = s => String(s || '').toUpperCase().replace(/^([A-Z-]*)0+(?=\d)/, '$1');
const words = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’'.:&,()]/g, ' ').split(/[\s\-/]+/).filter(Boolean);
// Returns a test for cards. pokemonWords are dropped from the query, so "Ivysaur 002/132" works on Ivysaur's page.
export function cardFinder(query, pokemonWords) {
  let q = String(query || '').replace(/#/g, ' ').trim();
  const slash = q.match(/([A-Za-z-]*\d+[A-Za-z]*)\s*\/\s*([A-Za-z-]*\d+)/);
  let num = null, of = null;   // "TG12/TG30": the TG30 is a subset count TCGdex doesn't give, so only the TG12 is checked
  if (slash) { num = normNum(slash[1]); of = /^\d/.test(slash[2]) ? normNum(slash[2]) : null; q = q.replace(slash[0], ' '); }
  const skip = new Set(pokemonWords.map(w => w.toLowerCase()));
  const toks = words(q).filter(t => !skip.has(t));
  const nums = toks.filter(t => /\d/.test(t)), text = toks.filter(t => !/\d/.test(t));
  const loose = nums.map(normNum);   // numbers without a slash: the card number, or part of a set name ("151")
  if (!num && !text.length && !loose.length) return null;
  return c => {
    if (num && normNum(c.num) !== num) return false;
    if (of && c.official && String(c.official) !== of && String(c.total) !== of) return false;
    const hay = words(c.setName).concat(words(c.name), [String(c.abbr || '').toLowerCase(), String(c.setId || '').toLowerCase()]);
    for (const t of text) if (!hay.some(h => h.startsWith(t))) return false;
    const inHay = x => hay.some(h => normNum(h) === x);
    if (!loose.length) return true;
    if (loose.every(inHay)) return true;
    // one of them is the card number and the rest are in the set name
    return !num && loose.some((x, i) => normNum(c.num) === x && loose.every((y, j) => j === i || inHay(y)));
  };
}
// Pictures: TCGdex gives a base address (add /low.webp or /high.webp); Japanese cards use TCGplayer's full addresses.
export const isTcgdexImg = u => /^https:\/\/assets\.tcgdex\.net\//.test(u || '');
export const thumbFrom = base => !base ? '' : isTcgdexImg(base) ? base + '/low.webp' : base;
export const thumb = c => thumbFrom(c.img);
export const large = c => c.big || (c.img && isTcgdexImg(c.img) ? c.img + '/high.webp' : c.img || '');

/* ---------- Prices ---------- */
const n2 = v => (typeof v === 'number' && isFinite(v) && v > 0) ? Math.round(v * 100) / 100 : null;
function slim(c) {
  // US prices only (TCGplayer). TCGdex also sends Cardmarket's European prices; those are left out.
  const tp = {}, t = c.pricing && c.pricing.tcgplayer;
  if (t) for (const k in t) {
    const v = t[k];
    if (v && typeof v === 'object') tp[k] = { m: n2(v.marketPrice), l: n2(v.lowPrice), mid: n2(v.midPrice), h: n2(v.highPrice), pid: v.productId || null };
  }
  return {
    id: c.id, name: c.name, num: String(c.localId || ''), img: c.image || '', setName: (c.set && c.set.name) || '',
    official: Number(c.set && c.set.cardCount && c.set.cardCount.official) || null, rarity: c.rarity || '',
    tp, tpAt: (t && t.updated) || null, at: Date.now()
  };
}
const inflight = {};
// Full record with prices. Fresh copy if under 12 hours old; otherwise the network; if that fails, the old copy (marked stale).
export async function cardDetail(id) {
  if (String(id).startsWith('jp-')) return jpDetail(id);
  const k = P_DETAIL + id;
  const hit = cacheGet(k, PRICE_TTL); if (hit) return hit;
  if (inflight[id]) return inflight[id];
  inflight[id] = getJSON(`${API}/cards/${encodeURIComponent(id)}`).then(c => { const s = slim(c); cacheSet(k, s); return s; })
    .catch(e => { const old = cacheGet(k, 0, true); if (old) return { ...old, stale: true }; throw e; })
    .finally(() => { delete inflight[id]; });
  return inflight[id];
}
export function cachedDetail(id) { return cacheGet(P_DETAIL + id, 0, true); }

// Run fn over items, n at a time, so we never flood the API.
export async function pool(items, n, fn) {
  let i = 0;
  const run = async () => { while (i < items.length) { const it = items[i++]; try { await fn(it); } catch (e) { /* one failure doesn't stop the rest */ } } };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
}

const VLABEL = { normal: 'Normal', holofoil: 'Holo', 'reverse-holofoil': 'Reverse holo', '1st-edition': '1st Edition', '1st-edition-holofoil': '1st Ed. holo', '1st-edition-normal': '1st Edition', unlimited: 'Unlimited', 'unlimited-holofoil': 'Unlimited holo' };
export const vLabel = k => VLABEL[k] || String(k).replace(/-/g, ' ').replace(/^./, c => c.toUpperCase());
export const variants = d => Object.keys((d && d.tp) || {}).filter(k => d.tp[k].m || d.tp[k].l);
// Raw (ungraded, near mint) price in USD: TCGplayer market price, or the low listing if there's no market price yet.
// For a version you picked, that version; otherwise the cheapest version.
export function rawPrice(d, v) {
  if (!d || !d.tp) return null;
  const one = x => x ? (x.m || x.l || null) : null;
  if (v && d.tp[v]) return one(d.tp[v]);
  const all = Object.values(d.tp).map(one).filter(Boolean);
  return all.length ? Math.min(...all) : null;
}
export function defaultVariant(d) {
  const vs = variants(d);
  return vs.includes('normal') ? 'normal' : vs.includes('holofoil') ? 'holofoil' : vs[0] || '';
}
function tcgplayerId(d, v) {
  if (!d || !d.tp) return null;
  if (v && d.tp[v] && d.tp[v].pid) return d.tp[v].pid;
  const f = Object.values(d.tp).find(x => x.pid); return f ? f.pid : null;
}

/* ---------- Shop links (raw / ungraded) ---------- */
const numOf = (c, d) => {
  const n = String((d && d.num) || c.num || '');
  const off = d && d.official;
  return /^\d+$/.test(n) && off ? n.padStart(String(off).length, '0') + '/' + off : n;
};
export function priceChartingUrl(c, d) {
  const n = String((d && d.num) || c.num || '').replace(/^0+(?=\d)/, '');
  return 'https://www.pricecharting.com/search-products?type=prices&q=' + encodeURIComponent(`${c.name} ${(d && d.setName) || c.setName} ${n}`.trim());
}
export function ebaySoldUrl(c, d) {
  const q = `${c.name} ${numOf(c, d)}${c.lang === 'ja' ? ' japanese' : ''} -psa -bgs -cgc -sgc -graded`;
  return 'https://www.ebay.com/sch/i.html?_nkw=' + encodeURIComponent(q) + '&LH_Sold=1&LH_Complete=1&_sop=13';
}
export function tcgplayerUrl(c, d, v) {
  const pid = tcgplayerId(d, v);
  return pid ? 'https://www.tcgplayer.com/product/' + pid : 'https://www.tcgplayer.com/search/pokemon/product?q=' + encodeURIComponent(`${c.name} ${(d && d.setName) || c.setName}`);
}

/* ---------- Nightly price file (built by the "Update prices" GitHub Action) ---------- */
let marketP = null;
const stamp = () => { const d = new Date(); return d.getFullYear() + '' + (d.getMonth() + 1) + d.getDate(); };
export function market() {
  if (!marketP) {
    // { dex, sets, updated } when there's a price file; { missing: true } before the first Action run; null if it couldn't be reached.
    marketP = fetch('./data/prices.json?d=' + stamp()).then(r => { if (r.status === 404) return { missing: true }; if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(j => (j && (j.missing || (j.dex && j.sets))) ? j : null)
      .then(j => { if (!j) marketP = null; return j; })
      .catch(() => { marketP = null; return null; });
  }
  return marketP;
}
// Cheapest options for a Pokémon: [{ p, name, set, num, pid, sub }], plus how many printings were priced.
export function marketFor(m, dex) {
  const e = m && m.dex && m.dex[dex]; if (!e) return null;
  return { count: e[0], opts: e.slice(1).map(o => ({ p: o[0], name: o[1], set: m.sets[o[2]] || '', num: o[3], pid: o[4], sub: o[5] || '', listing: o[6] === 1 })) };
}

// Art cards for a Pokémon from the nightly file: { count, opts: [{ p, name, set, num, pid, label }] } (cheapest first).
export function artFor(m, dex) {
  const e = m && m.art && m.art[dex]; if (!e) return null;
  return { count: e[0], opts: e.slice(1).map(o => ({ p: o[0], name: o[1], set: m.sets[o[2]] || '', num: o[3], pid: o[4], label: o[5] })) };
}

/* ---------- Japanese cards (TCGplayer "Pokemon Japan", built nightly into data/jp/jp-<n>.json) ---------- */
// Each file holds 100 Pokémon. Rows: [TCGplayer id, name, set, number, rarity, art label, price, version, 1 if a listing].
export const JP_CHUNK = 100;
const jpFiles = {};
function jpFile(dex) {
  const k = Math.floor((dex - 1) / JP_CHUNK);
  if (!jpFiles[k]) jpFiles[k] = fetch(`./data/jp/jp-${k}.json?d=${stamp()}`)
    .then(r => { if (r.status === 404) return null; if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .catch(e => { delete jpFiles[k]; throw e; });
  return jpFiles[k];
}
const cdn = (pid, size) => `https://tcgplayer-cdn.tcgplayer.com/product/${pid}_${size}.jpg`;
function jpCard(dex, f, r) {
  const set = f.sets[r[2]] || '', m = String(r[3] || '').match(/^([A-Za-z-]*\d+[A-Za-z]*)(?:\/(\d+))?$/);
  return { id: `jp-${dex}-${r[0]}`, pid: r[0], name: r[1], setName: set, setId: set.split(':')[0].trim(), abbr: set.split(':')[0].trim(),
    num: m ? m[1] : String(r[3] || ''), official: m && m[2] ? +m[2] : 0, total: 0, rarity: r[4] || '', art: r[5] || '',
    img: cdn(r[0], '200w'), big: cdn(r[0], 'in_1000x1000'), lang: 'ja', price: r[6], sub: r[7] || 'normal', listing: r[8] === 1, updated: f.updated };
}
// null when the Japanese files haven't been built yet.
export async function jpCardsFor(dex) {
  const f = await jpFile(dex); if (!f) return null;
  return (f.dex[dex] || []).map(r => jpCard(dex, f, r));
}
async function jpDetail(id) {
  const [, dex, pid] = String(id).match(/^jp-(\d+)-(\d+)$/) || [];
  const f = dex && await jpFile(+dex);
  const r = f && (f.dex[dex] || []).find(x => String(x[0]) === pid);
  if (!r) throw new Error('not found');
  const c = jpCard(+dex, f, r), tp = {};
  if (c.price != null) tp[c.sub] = { m: c.listing ? null : c.price, l: c.listing ? c.price : null, mid: null, h: null, pid: c.pid };
  else tp[c.sub] = { m: null, l: null, mid: null, h: null, pid: c.pid };
  return { id, name: c.name, num: c.num, img: c.img, setName: c.setName, official: c.official || null, rarity: c.rarity, tp, tpAt: f.updated || null, at: Date.now(), lang: 'ja' };
}
