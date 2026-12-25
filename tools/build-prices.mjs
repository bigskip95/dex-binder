// Builds data/prices.json: the cheapest raw (ungraded) TCGplayer market price for every Pokémon in the binder.
// Source: tcgcsv.com, a free nightly mirror of TCGplayer's prices (no key). Runs daily in the "Update prices"
// GitHub Action; you can also run it yourself with Node 20+:   node tools/build-prices.mjs data/prices.json
//
// Follows tcgcsv's guidance (https://tcgcsv.com/docs): checks last-updated.txt first and skips the run if nothing
// changed, makes one request at a time with a pause between them, and sends a named User-Agent. About 450 requests.
//
// If anything looks wrong it exits with an error and leaves the existing prices.json alone:
//   - the source is down, or more than 1 in 10 sets fail or come back empty
//   - fewer than 9 in 10 Pokémon end up with a price
//   - compared with the last good file: the total of the cheapest prices moves more than 40%, or the number of
//     matched cards drops more than 10%. Set FORCE=1 to accept a run like that on purpose.

import { writeFile, rename, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeMatcher } from '../js/names.js';
import { DATA } from '../js/data.js';

const BASE = process.env.TCGCSV_BASE || 'https://tcgcsv.com/tcgplayer/3';   // 3 = Pokémon (English)
const ORIGIN = new URL(BASE).origin;
const UA = 'SkipperDex/1.1.0 (personal Pokemon binder tracker; one run a day)';
const GAP_MS = 150;   // tcgcsv asks for at least 100 ms between requests
// Not real cards for the binder: oversized cards, gold-bordered World Championship deck copies, Japan-only kits.
const SKIP_GROUP = /jumbo|oversize|world championship|jp exclusive/i;
const SKIP_PRODUCT = /jumbo|oversize|code card/i;
const NOT_POKEMON = /trainer|item|supporter|stadium|tool|energy/i;

let lastReq = 0;
async function polite() { const wait = lastReq + GAP_MS - Date.now(); if (wait > 0) await new Promise(r => setTimeout(r, wait)); lastReq = Date.now(); }
async function getJSON(url, tries = 3, text = false) {
  for (let i = 1; ; i++) {
    try {
      await polite();
      const r = await fetch(url, { headers: { 'user-agent': UA } });
      if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url);
      return text ? (await r.text()).trim() : await r.json();
    } catch (e) {
      if (i >= tries) throw e;
      await new Promise(res => setTimeout(res, 1500 * i));
    }
  }
}
async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}
const ext = (p, name) => { const e = (p.extendedData || []).find(x => x.name === name); return e ? String(e.value) : ''; };
const subKey = s => String(s || 'Normal').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Pure part, so it can be tested without the network. groups: [{groupId, name}], load(groupId) -> {products, prices}.
export async function build(groups, load, slots, concurrency = 1) {
  const match = makeMatcher(slots.map(([, dex, name]) => [dex, name]));
  const wanted = new Set(slots.map(s => s[1]));
  const byDex = {}, setIdx = new Map(), sets = [];
  let groupsDone = 0, productsSeen = 0, cardsMatched = 0, failed = [];
  const keepGroups = groups.filter(g => !SKIP_GROUP.test(g.name));
  await pool(keepGroups, concurrency, async g => {
    let data;
    try { data = await load(g.groupId); } catch (e) { failed.push(g.name); return; }
    // An empty list is a failure too: a set always has products, and products always have prices.
    if (!Array.isArray(data.products) || !data.products.length || !Array.isArray(data.prices) || !data.prices.length) { failed.push(g.name + ' (empty)'); return; }
    groupsDone++;
    const price = {};
    for (const pr of data.prices || []) {
      const v = pr.marketPrice || pr.lowPrice;
      if (typeof v !== 'number' || !(v > 0)) continue;
      const k = subKey(pr.subTypeName);
      const cur = price[pr.productId];
      if (!cur || v < cur.p) price[pr.productId] = { p: Math.round(v * 100) / 100, sub: k, market: !!pr.marketPrice };
    }
    for (const p of data.products || []) {
      productsSeen++;
      if (!ext(p, 'Number') || !ext(p, 'HP')) continue;                 // sealed product, trainer or energy
      if (NOT_POKEMON.test(ext(p, 'Card Type')) || SKIP_PRODUCT.test(p.name)) continue;
      const pp = price[p.productId]; if (!pp) continue;
      const dexes = match(p.name).filter(d => wanted.has(d));
      if (!dexes.length) continue;
      cardsMatched++;
      if (!setIdx.has(g.name)) { setIdx.set(g.name, sets.length); sets.push(g.name); }
      // [price, name, set, number, TCGplayer id, version, 1 if the price is a listing rather than recent sales]
      const opt = [pp.p, p.name.replace(/\s+-\s+[A-Za-z0-9]*\/[A-Za-z0-9]+/, ''), setIdx.get(g.name), ext(p, 'Number'), p.productId, pp.sub];
      if (!pp.market) opt.push(1);
      for (const d of dexes) (byDex[d] = byDex[d] || []).push(opt);
    }
  });
  const dex = {};
  for (const d in byDex) {
    const all = byDex[d].sort((a, b) => a[0] - b[0] || a[4] - b[4]);
    const seen = new Set(), top = [];
    for (const o of all) { if (seen.has(o[4])) continue; seen.add(o[4]); top.push(o); if (top.length === 3) break; }
    dex[d] = [new Set(all.map(o => o[4])).size, ...top];
  }
  const total = Math.round(Object.values(dex).reduce((t, e) => t + e[1][0], 0) * 100) / 100;
  return { out: { v: 1, updated: new Date().toISOString(), source: 'TCGplayer market prices (raw, near mint) via tcgcsv.com', total, cards: cardsMatched, sets, dex },
    stats: { groups: keepGroups.length, groupsDone, failed, productsSeen, cardsMatched, pokemonPriced: Object.keys(dex).length, pokemonTotal: wanted.size } };
}

async function main() {
  const outPath = process.argv[2] || 'data/prices.json';
  let prev = null;
  try { prev = JSON.parse(await readFile(outPath, 'utf8')); } catch (e) { /* first run */ }
  // Nothing new since the last run: leave the file as it is (no commit tonight).
  let srcUpdated = '';
  try { srcUpdated = await getJSON(ORIGIN + '/last-updated.txt', 2, true); } catch (e) { console.log('Could not read last-updated.txt; building anyway.'); }
  if (srcUpdated && prev && prev.srcUpdated === srcUpdated && !process.env.FORCE) { console.log('tcgcsv has not updated since ' + srcUpdated + '; nothing to do.'); return; }
  const g = await getJSON(BASE + '/groups');
  const groups = (g.results || []).map(x => ({ groupId: x.groupId, name: x.name }));
  if (groups.length < 100) throw new Error('Only ' + groups.length + ' sets came back from tcgcsv; not updating.');
  const load = async id => ({ products: (await getJSON(`${BASE}/${id}/products`)).results, prices: (await getJSON(`${BASE}/${id}/prices`)).results });
  const { out, stats } = await build(groups, load, DATA.slots);
  console.log(JSON.stringify(stats));
  if (stats.failed.length > stats.groups * 0.1) throw new Error(stats.failed.length + ' sets failed to load; not updating.');
  if (stats.pokemonPriced < stats.pokemonTotal * 0.9) throw new Error('Only ' + stats.pokemonPriced + ' Pokémon priced; not updating.');
  if (prev && prev.total && prev.cards && !process.env.FORCE) {
    const move = Math.abs(out.total - prev.total) / prev.total;
    if (move > 0.4) throw new Error(`The total of the cheapest prices moved ${Math.round(move * 100)}% (${prev.total} to ${out.total}); not updating. Run with FORCE=1 if that's real.`);
    if (out.cards < prev.cards * 0.9) throw new Error(`Matched cards dropped from ${prev.cards} to ${out.cards}; not updating. Run with FORCE=1 if that's real.`);
  }
  out.srcUpdated = srcUpdated;
  await mkdir(dirname(outPath), { recursive: true });
  const tmp = outPath + '.tmp';
  await writeFile(tmp, JSON.stringify(out));
  await rename(tmp, outPath);
  console.log('Wrote ' + outPath);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e.message || e); process.exit(1); });
