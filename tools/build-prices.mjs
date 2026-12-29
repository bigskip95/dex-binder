// Builds the nightly price data from TCGplayer prices, through tcgcsv.com (a free nightly mirror; no key):
//   data/prices.json      English: the cheapest raw copies of every Pokémon, plus its art cards (Illustration Rares,
//                         full arts, secrets, gallery cards)
//   data/jp/jp-0.json …   Japanese (TCGplayer's "Pokemon Japan"): every card of every Pokémon, with picture id and
//   data/jp/index.json    price, in 11 files of 100 Pokémon each, so the app only loads the one it needs
// Runs daily in the "Update prices" GitHub Action; you can also run it yourself with Node 20+:
//   node tools/build-prices.mjs data/prices.json
//
// Follows tcgcsv's guidance (https://tcgcsv.com/docs): checks last-updated.txt first and skips the run if nothing
// changed, makes one request at a time with a pause between them, and sends a named User-Agent.
// About 450 requests for English and 930 for Japanese.
//
// English: if anything looks wrong it exits with an error and leaves the existing files alone:
//   - the source is down, or more than 1 in 10 sets fail or come back empty
//   - fewer than 9 in 10 Pokémon end up with a price
//   - compared with the last good file: the total of the cheapest prices moves more than 40%, or the number of
//     matched cards drops more than 10%. Set FORCE=1 to accept a run like that on purpose.
// Japanese uses the same checks, but a bad Japanese run only skips the Japanese files (with a warning); English
// prices still update.

import { writeFile, rename, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeMatcher } from '../js/names.js';
import { DATA } from '../js/data.js';

const BASE = process.env.TCGCSV_BASE || 'https://tcgcsv.com/tcgplayer/3';   // 3 = Pokémon (English)
const BASE_JP = BASE.replace(/\/3$/, '/85');                                // 85 = Pokémon Japan
const ORIGIN = new URL(BASE).origin;
const UA = 'SkipperDex/1.2.0 (personal Pokemon binder tracker; one run a day)';
const GAP_MS = 150;   // tcgcsv asks for at least 100 ms between requests
// Not real cards for the binder: oversized cards, gold-bordered World Championship deck copies, Japan-only kits.
const SKIP_GROUP = /jumbo|oversize|world championship|jp exclusive/i;
const SKIP_PRODUCT = /jumbo|oversize|code card/i;
const NOT_POKEMON = /trainer|item|supporter|stadium|tool|energy/i;
export const CHUNK = 100;   // Pokémon per Japanese file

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
const cleanName = n => String(n).replace(/\s+-\s+[A-Za-z0-9]*\/[A-Za-z0-9]+/, '');

// Art cards: the full-picture cards collectors look for over bulk. '' when it's a regular card.
export function artLabel(rarity, name, group, number) {
  const r = String(rarity || '').toLowerCase(), n = String(name || ''), g = String(group || '');
  // Numbered past the set's official count (182/165): a secret card, which in modern sets is a full art.
  const m = String(number || '').match(/^(\d+)\/(\d+)$/), beyond = m && +m[1] > +m[2];
  if (/special illustration rare|special art rare/.test(r)) return 'Special Illustration Rare';
  if (/^illustration rare$/.test(r)) return 'Illustration Rare';
  if (/^art rare$/.test(r)) return 'Art Rare';
  if (/\((alternate full art|alternate art secret|alternate art)\)/i.test(n)) return 'Alt Art';
  if (/character (super )?rare/.test(r) || /trainer gallery|galarian gallery/i.test(g)) return 'Gallery';
  if (/\(full art\)/i.test(n) || /^super rare$/.test(r)) return 'Full Art';
  if (/hyper rare|rainbow rare|secret rare/.test(r)) return 'Secret';
  if (r === 'ultra rare' && /^japan /i.test(g)) return 'Secret';   // Japanese UR: the gold cards
  if (/\((secret|rainbow)\)/i.test(n)) return 'Secret';
  if (beyond && r === 'ultra rare') return 'Full Art';
  if (beyond && /rare/.test(r) && !/promo/.test(r)) return 'Secret';
  if (/shiny (ultra|super) rare/.test(r)) return 'Shiny';
  return '';
}

// Pure part, so it can be tested without the network. groups: [{groupId, name}], load(groupId) -> {products, prices}.
// keepAll: also return every matched card per Pokémon (used for Japanese).
export async function build(groups, load, slots, { concurrency = 1, keepAll = false, jp = false } = {}) {
  const match = makeMatcher(slots.map(([, dex, name]) => [dex, name]));
  const wanted = new Set(slots.map(s => s[1]));
  const byDex = {}, artByDex = {}, allByDex = {}, setIdx = new Map(), sets = [];
  let groupsDone = 0, productsSeen = 0, cardsMatched = 0, failed = [];
  const keepGroups = groups.filter(g => !SKIP_GROUP.test(g.name));
  const order = new Map(keepGroups.map((g, i) => [g.groupId, i]));   // tcgcsv lists newest sets first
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
      const pp = price[p.productId];
      if (!pp && !keepAll) continue;
      const dexes = match(p.name).filter(d => wanted.has(d));
      if (!dexes.length) continue;
      cardsMatched++;
      if (!setIdx.has(g.name)) { setIdx.set(g.name, sets.length); sets.push(g.name); }
      const si = setIdx.get(g.name), label = artLabel(ext(p, 'Rarity'), p.name, jp ? 'japan ' + g.name : g.name, ext(p, 'Number'));
      if (keepAll) {
        // [TCGplayer id, name, set, number, rarity, art label, price, version, 1 if the price is a listing, set order]
        const row = [p.productId, cleanName(p.name), si, ext(p, 'Number'), ext(p, 'Rarity'), label, pp ? pp.p : null, pp ? pp.sub : '', pp && !pp.market ? 1 : 0, order.get(g.groupId)];
        for (const d of dexes) (allByDex[d] = allByDex[d] || []).push(row);
      }
      if (!pp) continue;
      // [price, name, set, number, TCGplayer id, version, 1 if the price is a listing rather than recent sales]
      const opt = [pp.p, cleanName(p.name), si, ext(p, 'Number'), p.productId, pp.sub];
      if (!pp.market) opt.push(1);
      for (const d of dexes) (byDex[d] = byDex[d] || []).push(opt);
      if (label) for (const d of dexes) (artByDex[d] = artByDex[d] || []).push([pp.p, cleanName(p.name), si, ext(p, 'Number'), p.productId, label]);
    }
  });
  const top3 = list => {
    const all = list.sort((a, b) => a[0] - b[0] || a[4] - b[4]);
    const seen = new Set(), top = [];
    for (const o of all) { if (seen.has(o[4])) continue; seen.add(o[4]); top.push(o); if (top.length === 3) break; }
    return [new Set(all.map(o => o[4])).size, ...top];
  };
  const dex = {}, art = {};
  for (const d in byDex) dex[d] = top3(byDex[d]);
  for (const d in artByDex) art[d] = top3(artByDex[d]);
  for (const d in allByDex) allByDex[d].sort((a, b) => a[9] - b[9] || String(a[3]).localeCompare(String(b[3]), undefined, { numeric: true }));
  const total = Math.round(Object.values(dex).reduce((t, e) => t + e[1][0], 0) * 100) / 100;
  return { out: { v: 2, updated: new Date().toISOString(), source: 'TCGplayer market prices (raw, near mint) via tcgcsv.com', total, cards: cardsMatched, sets, dex, art },
    all: allByDex,
    stats: { groups: keepGroups.length, groupsDone, failed, productsSeen, cardsMatched, pokemonPriced: Object.keys(dex).length, pokemonTotal: wanted.size, pokemonWithArt: Object.keys(art).length } };
}

// Japanese files: one per 100 Pokémon, each with only the set names it uses.
export function jpChunks(out, all) {
  const files = {};
  for (const d in all) {
    const k = Math.floor((+d - 1) / CHUNK);
    const f = files[k] = files[k] || { v: 1, updated: out.updated, sets: [], dex: {} };
    const local = new Map(f.sets.map((n, i) => [n, i]));
    f.dex[d] = all[d].map(r => {
      const name = out.sets[r[2]];
      if (!local.has(name)) { local.set(name, f.sets.length); f.sets.push(name); }
      const row = [r[0], r[1], local.get(name), r[3], r[4], r[5], r[6], r[7]];
      if (r[8]) row.push(1);
      return row;
    });
  }
  return files;
}

async function writeAtomic(path, text) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path + '.tmp', text);
  await rename(path + '.tmp', path);
}
const groupsOf = async base => ((await getJSON(base + '/groups')).results || []).map(x => ({ groupId: x.groupId, name: x.name }));
const loader = base => async id => ({ products: (await getJSON(`${base}/${id}/products`)).results, prices: (await getJSON(`${base}/${id}/prices`)).results });

async function main() {
  const outPath = process.argv[2] || 'data/prices.json';
  const jpDir = join(dirname(outPath), 'jp');
  let prev = null, prevJp = null;
  try { prev = JSON.parse(await readFile(outPath, 'utf8')); } catch (e) { /* first run */ }
  try { prevJp = JSON.parse(await readFile(join(jpDir, 'index.json'), 'utf8')); } catch (e) { /* first run */ }
  // Nothing new since the last run: leave the files as they are (no commit tonight).
  let srcUpdated = '';
  try { srcUpdated = await getJSON(ORIGIN + '/last-updated.txt', 2, true); } catch (e) { console.log('Could not read last-updated.txt; building anyway.'); }
  const fresh = srcUpdated && prev && prev.srcUpdated === srcUpdated && prev.v >= 2 && prevJp && prevJp.srcUpdated === srcUpdated;
  if (fresh && !process.env.FORCE) { console.log('tcgcsv has not updated since ' + srcUpdated + '; nothing to do.'); return; }

  // English
  const groups = await groupsOf(BASE);
  if (groups.length < 100) throw new Error('Only ' + groups.length + ' sets came back from tcgcsv; not updating.');
  const { out, stats } = await build(groups, loader(BASE), DATA.slots);
  console.log('English: ' + JSON.stringify(stats));
  if (stats.failed.length > stats.groups * 0.1) throw new Error(stats.failed.length + ' sets failed to load; not updating.');
  if (stats.pokemonPriced < stats.pokemonTotal * 0.9) throw new Error('Only ' + stats.pokemonPriced + ' Pokémon priced; not updating.');
  if (prev && prev.total && prev.cards && !process.env.FORCE) {
    const move = Math.abs(out.total - prev.total) / prev.total;
    if (move > 0.4) throw new Error(`The total of the cheapest prices moved ${Math.round(move * 100)}% (${prev.total} to ${out.total}); not updating. Run with FORCE=1 if that's real.`);
    if (out.cards < prev.cards * 0.9) throw new Error(`Matched cards dropped from ${prev.cards} to ${out.cards}; not updating. Run with FORCE=1 if that's real.`);
  }
  out.srcUpdated = srcUpdated;
  await writeAtomic(outPath, JSON.stringify(out));
  console.log('Wrote ' + outPath);

  // Japanese: a bad run keeps yesterday's files and only warns.
  try {
    const gj = await groupsOf(BASE_JP);
    if (gj.length < 100) throw new Error('only ' + gj.length + ' Japanese sets came back');
    const r = await build(gj, loader(BASE_JP), DATA.slots, { keepAll: true, jp: true });
    console.log('Japanese: ' + JSON.stringify(r.stats));
    if (r.stats.failed.length > r.stats.groups * 0.15) throw new Error(r.stats.failed.length + ' Japanese sets failed to load');
    if (r.stats.cardsMatched < 3000) throw new Error('only ' + r.stats.cardsMatched + ' Japanese cards matched');
    if (prevJp && prevJp.cards && r.stats.cardsMatched < prevJp.cards * 0.9 && !process.env.FORCE) throw new Error(`Japanese cards dropped from ${prevJp.cards} to ${r.stats.cardsMatched}`);
    const files = jpChunks(r.out, r.all);
    for (const k in files) await writeAtomic(join(jpDir, `jp-${k}.json`), JSON.stringify(files[k]));
    await writeAtomic(join(jpDir, 'index.json'), JSON.stringify({ v: 1, updated: r.out.updated, srcUpdated, cards: r.stats.cardsMatched, chunk: CHUNK, files: Object.keys(files).map(Number).sort((a, b) => a - b) }));
    console.log('Wrote ' + Object.keys(files).length + ' Japanese files');
  } catch (e) {
    console.log('::warning::Japanese cards not updated: ' + (e.message || e));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e.message || e); process.exit(1); });
