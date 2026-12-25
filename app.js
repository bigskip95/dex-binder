import { APP_NAME, FIREBASE_CONFIG, OWNER_EMAIL } from './config.js';
import { DATA } from './data.js';
import { today, esc, clone, fmtD } from './util.js';
import { localStore } from './store-local.js';
import { cardsFor, thumb, large, cardDetail, cachedDetail, pool, rawPrice, variants, vLabel, defaultVariant, tcgplayerId,
  priceChartingUrl, ebaySoldUrl, tcgplayerUrl, market, marketFor, cardFinder, loadAbbrs } from './cards.js';
import { makeMatcher } from './names.js';

const $ = id => document.getElementById(id);
const view = $('view');

/* ---------- Reference data ---------- */
// Difficulty tiers from your hardest-to-find sheet: how many packs-and-boxes sets have a card of that Pokémon.
const TIER = [null,
  { l: 'Very hard', s: '1 set', c: '#B4232A' },
  { l: 'Hard', s: '2 sets', c: '#D2552B' },
  { l: 'Tough', s: '3 sets', c: '#B07A00' },
  { l: 'Moderate', s: '4–5 sets', c: '#6F8A1A' },
  { l: 'Findable', s: '6–9 sets', c: '#2F7D52' },
  { l: 'Easy', s: '10+ sets', c: '#2B5FAE' }];
const GENS = [[1, 151], [152, 251], [252, 386], [387, 493], [494, 649], [650, 721], [722, 809], [810, 905], [906, 1025]];
const TYPE_COLOR = { normal: '#9A9A7A', fire: '#E0612B', water: '#3D7DD8', electric: '#D9A800', grass: '#4E9E3A', ice: '#3FA7B5', fighting: '#B23A2E', poison: '#8E44A0', ground: '#B8893A', flying: '#7A8FD6', psychic: '#E0457A', bug: '#8A9A1E', rock: '#A08A3C', ghost: '#5E4E94', dragon: '#5A3FD6', dark: '#5A4A40', steel: '#7E8A9A', fairy: '#D66FA8' };
const ALL_ERAS = new Set(DATA.allEras);
const ALL = DATA.slots.map(([id, dex, name], i) => {
  const inf = DATA.info[dex], d = DATA.diff[dex];
  return { id, dex, name, gen: inf[0], types: inf[1], order: i, key: norm(name), rank: d ? d[0] : 9999, tier: d ? d[1] : 0, sets: DATA.dexSets[dex] || [], allEras: ALL_ERAS.has(dex) };
});
const BY_ID = Object.fromEntries(ALL.map(s => [s.id, s]));
function norm(s) { return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’'.]/g, '').replace(/[:\-]/g, ' ').replace(/\s+/g, ' ').trim(); }
const pad4 = n => '#' + String(n).padStart(4, '0');
const tcolor = s => TYPE_COLOR[s.types[0]] || '#7E8A9A';
const setName = i => DATA.sets[i][0];
const MATCH = makeMatcher(DATA.slots.map(([, dex, name]) => [dex, name]));
const money = v => v == null ? '—' : '$' + (v >= 1000 ? Math.round(v).toLocaleString() : v >= 100 ? v.toFixed(0) : v.toFixed(2));
const eur = v => v == null ? '—' : '€' + v.toFixed(2);
function ago(t) {
  if (!t) return '';
  const d = typeof t === 'number' ? t : Date.parse(t); if (!d) return '';
  const m = Math.round((Date.now() - d) / 60000);
  return m < 2 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' hr ago' : Math.round(m / 1440) + ' days ago';
}
const tierBadge = (s, long) => s.tier ? `<span class="diff" style="--dc:${TIER[s.tier].c}">${long ? TIER[s.tier].l + ' · ' : ''}${TIER[s.tier].s}</span>` : '';

/* ---------- State ---------- */
// C: { slotId: { o: 1 have, u: 1 want an upgrade, n: note, k: my card (TCGdex id), ki: its picture, ks: set, kn: number,
//       kv: version (normal, reverse-holofoil…), kx: its last raw price in USD, kt: when that price was checked } }
// W: watchlist { cardId: { d: dex, nm, s: set, n: number, i: picture, v: version, p0: price when starred, t0: date, p: latest, t: checked } }
// P: settings
let C, W, P, M = null, tab, filt, binderPage, needMode, printOpt, sheetMode, sheetSlot, store, dirty, saveT, be, me, lastSt;
function defaults() { return { per: 12 }; }
function resetState() {
  C = {}; W = {}; P = defaults(); tab = 'dex'; filt = { q: '', show: 'all', tier: 0, gen: 0, sort: 'dex', limit: 150 };
  binderPage = 1; needMode = 'hard'; printOpt = { what: 'missing', from: '', to: '' };
  sheetMode = null; sheetSlot = null; store = null; dirty = false; clearTimeout(saveT); me = null; lastSt = { pending: 0, err: null };
}
resetState();

let POS = {};
function buildLayout() {
  POS = {};
  ALL.forEach((s, i) => { POS[s.id] = { i, page: Math.floor(i / P.per) + 1, pocket: (i % P.per) + 1 }; });
}
const pages = () => Math.ceil(ALL.length / P.per);
const has = s => !!(C[s.id] && C[s.id].o);
const posText = s => `p.${POS[s.id].page} · ${POS[s.id].pocket}`;
// Live rank among what you still need, hardest first.
function hardRank() { const m = {}; ALL.filter(s => !has(s) && s.tier).sort((a, b) => a.rank - b.rank).forEach((s, i) => { m[s.id] = i + 1; }); return m; }

/* ---------- Saving ---------- */
function setStatus(t, warn) { const el = $('status'); el.textContent = t; el.classList.toggle('warn', !!warn); }
function showStatus() {
  if (!store) return;
  const st = lastSt;
  if (st.err) setStatus(st.err.code === 'permission-denied' ? 'Save blocked. Check family access.' : 'Save failed: ' + (st.err.code || 'error'), true);
  else if (store.local) setStatus('Saved on this device');
  else if (st.pending) setStatus(navigator.onLine ? 'Syncing…' : 'Offline. Saved on this phone, will sync.');
  else setStatus('Saved');
}
window.addEventListener('online', showStatus);
window.addEventListener('offline', showStatus);
function save() { dirty = true; setStatus('Saving…'); clearTimeout(saveT); saveT = setTimeout(flush, 600); }
function flush() {
  if (!store || !dirty) return;
  dirty = false;
  store.put(clone({ v: 3, cards: C, settings: P, watch: W }));
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { clearTimeout(saveT); flush(); } });
function applyLoaded(d) {
  C = {}; W = {}; P = defaults();
  if (d && d.watch && typeof d.watch === 'object') for (const id in d.watch) W[id] = { ...d.watch[id] };
  // Slots that aren't in the binder any more (Megas, forms, V cards from the earlier layout) are kept as-is but not shown.
  if (d && d.cards && typeof d.cards === 'object') for (const id in d.cards) C[id] = { ...d.cards[id] };
  if (d && d.settings && d.settings.per === 9) P.per = 9;
  buildLayout();
}
function setHave(id, on) {
  const e = { ...(C[id] || {}) };
  if (on) e.o = 1; else delete e.o;
  if (Object.keys(e).length) C[id] = e; else delete C[id];
  save();
}

/* ---------- Progress ---------- */
function stats(list) { const h = list.filter(has).length; return { h, n: list.length, pct: list.length ? Math.round(1000 * h / list.length) / 10 : 0 }; }
function progressCard() {
  const all = stats(ALL), miss = ALL.filter(s => !has(s));
  const byTier = [1, 2, 3, 4, 5, 6].map(t => miss.filter(s => s.tier === t).length);
  let h = `<div class="card"><div class="prog"><div><b>${all.h}<small class="fine"> / ${all.n}</small></b><span>in your binder · ${all.pct}%</span><div class="bar"><i style="width:${all.pct}%"></i></div></div><div><b>${miss.length}</b><span>still to find</span>
    <div class="tierbar" aria-label="Still to find by difficulty">${byTier.map((n, i) => n ? `<i style="flex:${n};background:${TIER[i + 1].c}" title="${TIER[i + 1].l}: ${n}"></i>` : '').join('')}</div></div></div>
    <div class="tierkey">${byTier.map((n, i) => n ? `<button class="tk" data-tierf="${i + 1}"><i style="background:${TIER[i + 1].c}"></i>${TIER[i + 1].l} <b>${n}</b></button>` : '').join('')}</div>
    <details class="more"><summary>By generation</summary><div class="gens">` + GENS.map(([a, b], i) => {
    const g = stats(ALL.filter(s => s.dex >= a && s.dex <= b));
    return `<span>Gen ${i + 1}</span><div class="bar"><i style="width:${g.pct}%"></i></div><span class="num">${g.h}/${g.n}</span>`;
  }).join('') + `</div></details></div>`;
  return h;
}

/* ---------- Dex tab ---------- */
function filtered() {
  const q = norm(filt.q), num = /^#?\d+$/.test(filt.q.trim()) ? parseInt(filt.q.replace('#', ''), 10) : null;
  const list = ALL.filter(s => {
    if (filt.gen && s.gen !== filt.gen) return false;
    if (filt.tier && s.tier !== filt.tier) return false;
    if (filt.show === 'have' && !has(s)) return false;
    if (filt.show === 'missing' && has(s)) return false;
    if (filt.show === 'upgrade' && !(C[s.id] && C[s.id].u)) return false;
    if (num !== null) return s.dex === num;
    if (q && !s.key.includes(q)) return false;
    return true;
  });
  if (filt.sort === 'hard') list.sort((a, b) => (a.tier || 9) - (b.tier || 9) || a.rank - b.rank || a.dex - b.dex);
  return list;
}
function slotRow(s) {
  const c = C[s.id] || {}, miss = !has(s);
  const mine = !miss && c.k ? `${esc(c.ks || '')} ${esc(c.kn || '')}${c.kx ? ' · ' + money(c.kx) : ''}` : '';
  const extra = [miss && s.tier ? tierBadge(s) : '', mine, c.u ? '<span class="flag">Upgrade wanted</span>' : '', c.n ? esc(c.n) : ''].filter(Boolean).join(' · ');
  return `<li class="slot${has(s) ? ' have' : ''}" data-id="${s.id}"><button class="own" data-act="own" aria-label="${has(s) ? 'Mark ' + esc(s.name) + ' as missing' : 'Mark ' + esc(s.name) + ' as owned'}" aria-pressed="${has(s)}"><i>✓</i></button>
    <button class="main" data-act="open"><span class="nm"><span class="num">${pad4(s.dex)}</span> ${esc(s.name)}</span>${extra ? `<span class="sub">${extra}</span>` : ''}</button>
    <span class="pos">${posText(s)}</span></li>`;
}
function renderDex() {
  const list = filtered();
  let h = progressCard();
  h += `<div class="filters"><div class="search"><input type="search" id="q" placeholder="Name or number" value="${esc(filt.q)}" autocomplete="off" aria-label="Search by name or number"><button class="btn pri" data-act="quick">Quick add</button></div>
    <div class="chips" role="group" aria-label="Show">${[['all', 'All'], ['missing', 'Missing'], ['have', 'Have'], ['upgrade', 'Upgrades']].map(([v, l]) => `<button class="chip" data-show="${v}" aria-pressed="${filt.show === v}">${l}</button>`).join('')}
    <select id="tierSel" aria-label="Difficulty" style="min-height:40px;flex:none"><option value="0">Any difficulty</option>${[1, 2, 3, 4, 5, 6].map(t => `<option value="${t}"${filt.tier === t ? ' selected' : ''}>${TIER[t].l} (${TIER[t].s})</option>`).join('')}</select>
    <select id="gen" aria-label="Generation" style="min-height:40px;flex:none"><option value="0">All gens</option>${GENS.map((g, i) => `<option value="${i + 1}"${filt.gen === i + 1 ? ' selected' : ''}>Gen ${i + 1}</option>`).join('')}</select>
    <select id="sortSel" aria-label="Sort" style="min-height:40px;flex:none"><option value="dex"${filt.sort === 'dex' ? ' selected' : ''}>Dex order</option><option value="hard"${filt.sort === 'hard' ? ' selected' : ''}>Hardest first</option></select></div></div>`;
  h += `<p class="fine" style="margin:4px 2px 8px">${list.length} Pokémon${filt.tier || filt.show !== 'all' || filt.gen || filt.q ? ` · <button class="link" data-act="clearf" style="padding:0">Clear filters</button>` : ''}</p>`;
  if (!list.length) h += `<p class="empty center">Nothing matches.</p>`;
  else {
    h += `<ul class="list" id="dexList">` + list.slice(0, filt.limit).map(slotRow).join('') + `</ul>`;
    if (list.length > filt.limit) h += `<button class="btn more-btn" data-act="morelist">Show ${Math.min(300, list.length - filt.limit)} more</button>`;
  }
  view.innerHTML = h;
}
// Re-render only while typing, keeping the keyboard up.
function refreshList() {
  const keep = $('q'); const pos = keep ? keep.selectionStart : null;
  renderDex();
  const q = $('q'); if (q && keep) { q.focus(); try { q.setSelectionRange(pos, pos); } catch (e) { /* ignore */ } }
}

/* ---------- Binder tab ---------- */
function renderBinder() {
  const n = pages(); binderPage = Math.min(Math.max(1, binderPage), n);
  const start = (binderPage - 1) * P.per, slice = ALL.slice(start, start + P.per);
  const done = slice.filter(has).length;
  let h = `<div class="pager"><button class="btn" data-act="pg" data-d="-1" aria-label="Previous page"${binderPage === 1 ? ' disabled' : ''}>‹</button>
    <select id="pageSel" aria-label="Page">${Array.from({ length: n }, (_, i) => { const a = ALL[i * P.per], b = ALL[Math.min(ALL.length, (i + 1) * P.per) - 1]; return `<option value="${i + 1}"${i + 1 === binderPage ? ' selected' : ''}>Page ${i + 1} · ${pad4(a.dex)}–${pad4(b.dex)}</option>`; }).join('')}</select>
    <button class="btn" data-act="pg" data-d="1" aria-label="Next page"${binderPage === n ? ' disabled' : ''}>›</button></div>`;
  h += `<p class="fine center" style="margin:0 0 8px">${done} of ${slice.length} on this page · ${P.per} pockets a page</p>`;
  h += `<div class="page" id="page" style="grid-template-columns:repeat(3,1fr)">`;
  for (let i = 0; i < P.per; i++) {
    const s = slice[i];
    if (!s) { h += `<div class="pocket empty"></div>`; continue; }
    const tier = !has(s) && s.tier ? TIER[s.tier] : null, c = C[s.id] || {}, art = has(s) && c.ki;
    h += `<button class="pocket${has(s) ? ' have' : ''}${art ? ' art' : ''}" style="--tc:${tcolor(s)}${tier ? ';--dc:' + tier.c : ''}" data-act="open" data-id="${s.id}" aria-label="${esc(s.name)}, ${has(s) ? 'owned' + (c.k ? ', ' + esc(c.ks || '') + ' ' + esc(c.kn || '') : '') : 'missing' + (tier ? ', ' + tier.l.toLowerCase() : '')}">${art ? `<img class="pimg" src="${esc(c.ki)}/low.webp" alt="" loading="lazy" decoding="async" crossorigin="anonymous">` : ''}<span class="pn">${pad4(s.dex)}</span><span class="pk">${esc(s.name)}</span>${tier ? `<span class="pd">${tier.s}</span>` : '<span class="pt">&nbsp;</span>'}</button>`;
  }
  h += `</div><p class="fine center" style="margin-top:8px">Missing pockets show how many sets that Pokémon is in. Cards you've picked show their picture. Swipe or use the arrows to turn pages.</p>`;
  view.innerHTML = h;
}
function gotoSlot(id) {
  if (!POS[id]) return;
  tab = 'binder'; binderPage = POS[id].page; closeSheet(); render(); window.scrollTo(0, 0);
  const el = view.querySelector(`.pocket[data-id="${id}"]`); if (el) { el.classList.add('hit'); setTimeout(() => el.classList.remove('hit'), 2000); }
}

/* ---------- Need tab ---------- */
function newestSets(s, n) {
  const l = s.sets.slice().reverse();
  return l.slice(0, n).map(setName).join(', ') + (l.length > n ? ` +${l.length - n} more` : '');
}
function renderNeed() {
  const miss = ALL.filter(s => !has(s));
  const ups = ALL.filter(s => C[s.id] && C[s.id].u);
  let h = costCard(miss) + `<div class="card"><div class="row sp"><div><h2>${miss.length} Pokémon to find</h2><p class="fine" style="margin:2px 0 0">${ups.length ? ups.length + ' marked for upgrade. ' : ''}Difficulty = how many sets have a card of it (promos and non-pack sets not counted).</p></div><button class="btn sm" data-act="copyneed">Copy list</button></div><div class="msg ok" id="needMsg"></div></div>`;
  h += `<div class="chips" role="group" aria-label="View" style="margin-bottom:10px">${[['hard', 'Hardest first'], ['show', 'Card show'], ['sets', 'By set'], ['number', 'By number']].map(([v, l]) => `<button class="chip" data-need="${v}" aria-pressed="${needMode === v}">${l}</button>`).join('')}</div>`;
  const link = s => `<span class="nw"><button data-act="open" data-id="${s.id}">${esc(s.name)}</button></span>`;
  const links = list => list.map((s, i) => link(s).replace(/<\/span>$/, (i < list.length - 1 ? ',' : '') + '</span>')).join(' ');
  if (needMode === 'hard') {
    [1, 2, 3, 4, 5, 6, 0].forEach(t => {
      const list = miss.filter(s => s.tier === t).sort((a, b) => a.rank - b.rank);
      if (!list.length) return;
      const T = TIER[t];
      h += `<details class="tiergrp"${t && t <= 3 ? ' open' : ''}><summary><span class="dot" style="background:${T ? T.c : 'var(--mute)'}"></span><b>${T ? T.l : 'Not rated'}</b><span class="fine">${T ? T.s : ''}</span><span class="cnt">${list.length}</span></summary><ul class="list">`;
      list.forEach(s => {
        h += `<li class="hrow" data-id="${s.id}"><button class="main" data-act="open"><span class="nm"><span class="num">${pad4(s.dex)}</span> ${esc(s.name)}</span><span class="sub">${s.sets.length ? (t && t <= 3 ? s.sets.map(setName).join(', ') : 'Newest: ' + newestSets(s, 3)) : 'No set data'}${DATA.art[s.dex] ? ' · <span class="art">art card</span>' : ''}</span></button><span class="pos">${posText(s)}</span></li>`;
      });
      h += `</ul></details>`;
    });
  } else if (needMode === 'show') {
    h += showList(miss);
  } else if (needMode === 'sets') {
    const bySet = DATA.sets.map(([n, e], i) => ({ n, e, i, list: miss.filter(s => s.sets.includes(i)) }));
    const hardest = bySet.map(x => ({ ...x, hard: x.list.filter(s => s.tier && s.tier <= 2) })).filter(x => x.hard.length).sort((a, b) => b.hard.length - a.hard.length || b.list.length - a.list.length).slice(0, 6);
    const best = bySet.filter(x => x.list.length).sort((a, b) => b.list.length - a.list.length).slice(0, 6);
    h += `<div class="card"><h3>Best sets for your hardest</h3><p class="fine" style="margin:2px 0 0">Sets with the most of your Very hard and Hard Pokémon (1–2 sets).</p><ol class="top3">${hardest.map(x => `<li><span>${esc(x.n)}<br><span class="fine">${x.hard.map(s => esc(s.name)).join(', ')}</span></span><b class="num">${x.hard.length}</b></li>`).join('')}</ol></div>`;
    h += `<div class="card"><h3>Best sets overall</h3><p class="fine" style="margin:2px 0 0">Most of everything you're still missing.</p><ol class="top3">${best.map(x => `<li><span>${esc(x.n)}</span><b class="num">${x.list.length}</b></li>`).join('')}</ol></div>`;
    let era = -1;
    bySet.forEach(x => {
      if (x.e !== era) { if (era >= 0) h += `</div>`; era = x.e; h += `<div class="era">${esc(DATA.eras[era])}</div><div class="list">`; }
      const hardN = x.list.filter(s => s.tier && s.tier <= 3).length;
      h += `<details class="setrow"><summary><b>${esc(x.n)}</b><span class="cnt">${x.list.length}${hardN ? ` <span class="diff" style="--dc:${TIER[1].c}">${hardN} hard</span>` : ''}</span></summary><div class="names">${x.list.length ? links(x.list.sort((a, b) => (a.tier || 9) - (b.tier || 9) || a.dex - b.dex)) : '<span class="fine">Nothing you still need.</span>'}</div></details>`;
    });
    if (era >= 0) h += `</div>`;
  } else {
    h += miss.length ? `<ul class="list">` + miss.map(slotRow).join('') + `</ul>` : `<p class="empty center">Nothing missing. Binder complete!</p>`;
  }
  view.innerHTML = h;
}
function needText() {
  const miss = ALL.filter(s => !has(s)).sort((a, b) => (a.tier || 9) - (b.tier || 9) || a.rank - b.rank);
  return 'Pokémon cards I still need (' + miss.length + '), hardest first:\n' + miss.map(s => { const m = M && marketFor(M, s.dex); return `${pad4(s.dex)} ${s.name}${s.tier ? ' – ' + TIER[s.tier].s : ''}${m && m.opts.length ? ' – from ' + money(m.opts[0].p) : ''}`; }).join('\n');
}

/* ---------- Prices: cost to complete and card show mode ---------- */
// M: the nightly price file (cheapest raw TCGplayer copies per Pokémon). undefined while loading, null if there isn't one yet.
function loadMarket() { market().then(m => { M = m; if (tab === 'need' || tab === 'value') render(); else if (sheetMode === 'slot') paintMarketLine(); }); }
function marketNote() {
  if (M === undefined) return `<p class="fine">Loading prices…</p>`;
  if (!M) return `<p class="fine">Couldn't load prices${navigator.onLine ? '' : ' (you\'re offline)'}. <button class="link" data-act="retrymkt" style="padding:0">Try again</button></p>`;
  if (M.missing) return `<p class="fine">Prices aren't set up yet. In GitHub, open the <b>Actions</b> tab and run <b>Update prices</b> once (see the README). Card pictures still show live prices.</p>`;
  return '';
}
function costCard(miss) {
  const note = marketNote();
  if (note) return `<div class="card">${note}</div>`;
  let total = 0, n = 0, none = 0;
  const byT = {};
  miss.forEach(s => {
    const m = marketFor(M, s.dex);
    if (!m || !m.opts.length) { none++; return; }
    const p = m.opts[0].p; total += p; n++;
    const t = s.tier || 0; byT[t] = byT[t] || { n: 0, p: 0 }; byT[t].n++; byT[t].p += p;
  });
  return `<div class="card cost"><span class="fine">Cost to complete</span><b class="bignum">${money(total)}</b>
    <p class="fine" style="margin:2px 0 8px">Cheapest raw copy of each of the ${n} you still need, at TCGplayer market price (recent sales, near mint, before shipping). Updated ${esc(ago(M.updated))}.${none ? ` ${none} with no recent sales aren't counted.` : ''}</p>
    <div class="costgrid">${[1, 2, 3, 4, 5, 6, 0].filter(t => byT[t]).map(t => `<span class="dot" style="background:${TIER[t] ? TIER[t].c : 'var(--mute)'}"></span><span>${TIER[t] ? TIER[t].l : 'Not rated'} <span class="fine">(${byT[t].n})</span></span><b class="num">${money(byT[t].p)}</b>`).join('')}</div></div>`;
}
function showList(miss) {
  const note = marketNote();
  if (note) return `<div class="card">${note}</div>`;
  const list = miss.slice().sort((a, b) => (a.tier || 9) - (b.tier || 9) || a.rank - b.rank);
  let h = `<div class="card"><p class="fine" style="margin:0 0 8px">For a card show or a shop. Each row is the cheapest raw copy (TCGplayer market price, near mint), so you know a fair price at a glance. Works offline once it has loaded.</p>
    <input type="search" id="showQ" placeholder="Find a Pokémon: name or number" autocomplete="off" aria-label="Find a Pokémon" style="width:100%"></div><ul class="list" id="showList">`;
  list.forEach(s => {
    const m = marketFor(M, s.dex), o = m && m.opts[0];
    const more = m ? m.opts.slice(1).map(x => `${money(x.p)} ${esc(x.set)} ${esc(x.num)}`).join(' · ') : '';
    h += `<li class="srow" data-id="${s.id}" data-k="${esc(s.key)} ${s.dex}"><button class="main" data-act="open"><span class="nm"><span class="num">${pad4(s.dex)}</span> ${esc(s.name)} ${s.tier ? tierBadge(s) : ''}</span>
      <span class="sub">${o ? `<b>${esc(o.name)}</b> · ${esc(o.set)} ${esc(o.num)}` : 'No recent sales'}</span>${more ? `<span class="sub fine">Also ${more}${m.count > 3 ? ` · ${m.count} printings in all` : ''}</span>` : ''}</button>
      <span class="spr">${o ? money(o.p) : '—'}</span></li>`;
  });
  return h + `</ul><p class="empty center" id="showNone" hidden>No match.</p>`;
}

/* ---------- Value tab: binder value, cards to pick, upgrade targets, watchlist ---------- */
let valLimit = 30, valBusy = false;
const STALE = 24 * 3600000;
function valueStats() {
  const owned = ALL.filter(has), picked = owned.filter(s => C[s.id].k);
  const priced = picked.filter(s => C[s.id].kx != null);
  const total = priced.reduce((t, s) => t + C[s.id].kx, 0);
  const stale = picked.filter(s => !C[s.id].kt || Date.now() - C[s.id].kt > STALE);
  return { owned, picked, priced, total, stale };
}
function thumbRow(s, right, sub) {
  const c = C[s.id] || {};
  return `<li class="vrow" data-id="${s.id}"><button class="main" data-act="open">${c.ki ? `<img src="${esc(c.ki)}/low.webp" alt="" loading="lazy" crossorigin="anonymous">` : `<span class="noimg" style="--tc:${tcolor(s)}">${pad4(s.dex)}</span>`}<span class="tx"><span class="nm">${esc(s.name)}</span><span class="sub">${sub}</span></span></button><span class="spr">${right}</span></li>`;
}
function renderValue() {
  const v = valueStats();
  let h = `<div class="card cost"><span class="fine">Binder value</span><b class="bignum">${money(v.total)}</b>
    <p class="fine" style="margin:2px 0 8px">Raw TCGplayer market price of the ${v.priced.length} card${v.priced.length === 1 ? '' : 's'} you've picked (${v.picked.length} of ${v.owned.length} owned).${v.picked.length ? ' Prices checked within a day: ' + (v.picked.length - v.stale.length) + ' of ' + v.picked.length + '.' : ''}</p>
    <div class="bar"><i style="width:${v.owned.length ? Math.round(100 * v.picked.length / v.owned.length) : 0}%"></i></div>
    ${v.picked.length ? `<button class="btn" data-act="refreshval" style="margin-top:10px"${valBusy || !v.stale.length ? ' disabled' : ''}>${v.stale.length ? 'Update ' + v.stale.length + ' price' + (v.stale.length === 1 ? '' : 's') : 'Prices are up to date'}</button>` : ''}<div class="msg ok" id="valMsg"></div></div>`;
  const top = v.priced.slice().sort((a, b) => C[b.id].kx - C[a.id].kx).slice(0, 6);
  if (top.length) h += `<h3 class="vh">Most valuable</h3><ul class="list">${top.map(s => thumbRow(s, money(C[s.id].kx), `${esc(C[s.id].ks || '')} ${esc(C[s.id].kn || '')}${C[s.id].kv ? ' · ' + esc(vLabel(C[s.id].kv)) : ''}`)).join('')}</ul>`;
  // Watchlist
  const wl = Object.entries(W).sort((a, b) => (b[1].t0 || '').localeCompare(a[1].t0 || ''));
  h += `<h3 class="vh">Watchlist</h3>`;
  if (!wl.length) h += `<p class="fine">Open any Pokémon, tap a card picture and choose <b>Watch price</b> to follow it here.</p>`;
  else {
    h += `<ul class="list">` + wl.map(([id, w]) => {
      const s = ALL.find(x => x.dex === w.d);
      const ch = w.p != null && w.p0 ? Math.round(100 * (w.p - w.p0) / w.p0) : null;
      const chg = ch == null ? '' : ch > 0 ? `<span class="up">▲ ${ch}%</span>` : ch < 0 ? `<span class="down">▼ ${Math.abs(ch)}%</span>` : '<span class="fine">no change</span>';
      return `<li class="vrow" data-id="${s ? s.id : ''}"><button class="main" data-act="${s ? 'open' : ''}">${w.i ? `<img src="${esc(w.i)}/low.webp" alt="" loading="lazy" crossorigin="anonymous">` : '<span class="noimg"></span>'}<span class="tx"><span class="nm">${esc(w.nm)}</span><span class="sub">${esc(w.s)} ${esc(w.n)}${w.v ? ' · ' + esc(vLabel(w.v)) : ''}</span><span class="sub">${w.p0 != null ? 'Was ' + money(w.p0) + ' on ' + esc(fmtD(w.t0)) : 'Watching since ' + esc(fmtD(w.t0))} ${chg}</span></span></button><span class="spr">${money(w.p)}<button class="x" data-act="unwatch" data-cid="${esc(id)}" aria-label="Stop watching ${esc(w.nm)}">×</button></span></li>`;
    }).join('') + `</ul>`;
  }
  // Upgrade targets
  const ups = ALL.filter(s => C[s.id] && C[s.id].u);
  h += `<h3 class="vh">Upgrade targets</h3>`;
  h += ups.length ? `<ul class="list">${ups.map(s => { const c = C[s.id]; return thumbRow(s, c.kx != null ? money(c.kx) : '', c.k ? `Now: ${esc(c.ks || '')} ${esc(c.kn || '')}` : (has(s) ? 'No card picked yet' : 'Not owned yet')); }).join('')}</ul>`
    : `<p class="fine">Turn on <b>Want a better one</b> for a Pokémon and it shows up here with the card you have now.</p>`;
  // Owned but not picked
  const todo = v.owned.filter(s => !C[s.id].k);
  h += `<h3 class="vh">Pick your cards <span class="fine">(${todo.length} left)</span></h3>`;
  if (!todo.length) h += `<p class="fine">${v.owned.length ? 'Every card you own is picked. Nice.' : 'Mark cards as owned first.'}</p>`;
  else {
    h += `<p class="fine" style="margin:0 0 6px">Tap one and type the number on your card, like <b>002/132</b>, then choose <b>This is my card</b>. It shows in your binder and counts toward the value.</p>`;
    h += `<ul class="list" data-pick="1">${todo.slice(0, valLimit).map(s => thumbRow(s, '<span class="fine">Pick ›</span>', posText(s))).join('')}</ul>`;
    if (todo.length > valLimit) h += `<button class="btn more-btn" data-act="morepick">Show ${Math.min(100, todo.length - valLimit)} more</button>`;
  }
  view.innerHTML = h;
  refreshWatch();
}
let watchBusy = false;
async function refreshWatch(force) {
  const ids = Object.keys(W).filter(id => force || !W[id].t || Date.now() - W[id].t > 12 * 3600000);
  if (!ids.length || watchBusy) return;
  watchBusy = true; let changed = false;
  await pool(ids, 3, async id => {
    const d = await cardDetail(id); const p = rawPrice(d, W[id] && W[id].v);
    if (W[id] && !d.stale) { W[id] = { ...W[id], p, t: Date.now() }; if (W[id].p0 == null && p != null) W[id].p0 = p; changed = true; }
  });
  watchBusy = false;
  if (changed) { save(); if (tab === 'value' && $('sheet').hidden) renderValue(); }
}
async function refreshValues() {
  const { stale } = valueStats(); if (!stale.length || valBusy) return;
  valBusy = true; let done = 0, fail = 0;
  const btn = view.querySelector('[data-act=refreshval]'); if (btn) btn.disabled = true;
  const msg = t => { const m = $('valMsg'); if (m) m.textContent = t; };
  msg(`Updating 0 of ${stale.length}…`);
  await pool(stale, 3, async s => {
    const c = C[s.id]; if (!c || !c.k) return;
    try {
      const d = await cardDetail(c.k);
      if (d.stale) { fail++; return; }
      const p = rawPrice(d, c.kv), e = { ...C[s.id], kt: Date.now() };
      if (p != null) e.kx = p; else delete e.kx;
      C[s.id] = e;
    } catch (err) { fail++; }
    done++; msg(`Updating ${done} of ${stale.length}…`);
    if (done % 25 === 0) save();
  });
  valBusy = false; save();
  if (tab === 'value') { renderValue(); msg(fail ? `Updated ${done - fail}. ${fail} couldn't be reached${navigator.onLine ? '; try again later' : ' (offline)'}.` : `Updated ${done} price${done === 1 ? '' : 's'}.`); }
}

/* ---------- Print tab ---------- */
function printList() {
  let list = ALL.slice();
  const range = () => { const a = Math.max(1, parseInt(printOpt.from, 10) || 1), b = Math.min(pages(), parseInt(printOpt.to, 10) || a); return s => POS[s.id].page >= a && POS[s.id].page <= b; };
  if (printOpt.what === 'missing') list = list.filter(s => !has(s));
  if (printOpt.what === 'pages') list = list.filter(range());
  if (printOpt.what === 'missingPages') { const r = range(); list = list.filter(s => !has(s) && r(s)); }
  return list;
}
function placeholder(s) {
  const p = POS[s.id];
  return `<div class="ph" style="--tc:${tcolor(s)}"><div class="band"><span class="dex">${pad4(s.dex)}</span><small>Gen ${s.gen}</small></div>
    <div class="body"><div class="nm">${esc(s.name)}</div><div class="ty">${s.types.join(' · ')}</div></div>
    <div class="ft"><span>Page ${p.page}</span><span>Pocket ${p.pocket}</span></div></div>`;
}
function renderPrint() {
  const list = printList(), sheets = Math.ceil(list.length / 9);
  const opt = (v, l) => `<button class="chip" data-pw="${v}" aria-pressed="${printOpt.what === v}">${l}</button>`;
  let h = `<div class="card"><h2>Placeholder cards</h2><p class="fine" style="margin:2px 0 10px">Card-sized (2.5 × 3.5 in) with the number, name, type and binder position. Nine to a letter page with cut lines. Print at 100% scale ("Actual size").</p>
    <div class="chips" role="group" aria-label="What to print">${opt('missing', 'All missing')}${opt('missingPages', 'Missing on pages…')}${opt('pages', 'All on pages…')}${opt('all', 'Every slot')}</div>`;
  if (printOpt.what === 'pages' || printOpt.what === 'missingPages') h += `<div class="row" style="margin-top:10px;align-items:flex-end"><label class="f">From page<input type="number" id="pFrom" inputmode="numeric" min="1" max="${pages()}" value="${esc(printOpt.from || 1)}" style="width:100px"></label><label class="f">To page<input type="number" id="pTo" inputmode="numeric" min="1" max="${pages()}" value="${esc(printOpt.to || printOpt.from || 1)}" style="width:100px"></label></div>`;
  h += `<p style="margin:12px 0 0"><b>${list.length}</b> card${list.length === 1 ? '' : 's'} · ${sheets} sheet${sheets === 1 ? '' : 's'} of paper</p>
    <button class="btn pri big" data-act="print" style="width:100%;margin-top:10px"${list.length ? '' : ' disabled'}>Print placeholders</button>
    <p class="fine" style="margin:8px 0 0">Easiest from a computer. On iPhone, use Share › Print, or save as PDF and print later.</p></div>`;
  if (list.length) h += `<div class="card"><h3>Preview</h3><div class="ph-preview">${list.slice(0, 6).map(placeholder).join('')}</div></div>`;
  view.innerHTML = h;
}
function doPrint() {
  const list = printList(); if (!list.length) return;
  let h = '';
  for (let i = 0; i < list.length; i += 9) h += `<div class="psheet">${list.slice(i, i + 9).map(placeholder).join('')}</div>`;
  $('printArea').innerHTML = h;
  setTimeout(() => { window.print(); }, 50);
}
window.addEventListener('afterprint', () => { $('printArea').innerHTML = ''; });

/* ---------- Detail, quick add and settings sheet ---------- */
function openSheet(mode, id) { picAll = false; picSort = 'new'; picQ = ''; sheetMode = mode; sheetSlot = id || null; $('sheet').hidden = false; renderSheet(); $('sheetClose').focus(); }
function closeSheet() { $('sheet').hidden = true; sheetMode = null; sheetSlot = null; if (!$('gate').innerHTML) $('acctBtn').focus(); }
function renderSheet() {
  if (sheetMode === 'slot') renderSlot();
  else if (sheetMode === 'quick') renderQuick();
  else renderAccount();
}
function searchLinks(s) {
  const nm = s.name.replace(/\s*\(.*?\)\s*/g, ' ').trim();
  const q = encodeURIComponent(nm + ' pokemon card');
  return `<div class="links"><a class="btn sm" href="https://www.tcgplayer.com/search/pokemon/product?q=${encodeURIComponent(nm)}" target="_blank" rel="noopener">TCGplayer</a><a class="btn sm" href="https://www.ebay.com/sch/i.html?_nkw=${q}" target="_blank" rel="noopener">eBay</a><a class="btn sm" href="https://www.pricecharting.com/search-products?type=prices&q=${q}" target="_blank" rel="noopener">PriceCharting</a></div>`;
}
function renderSlot() {
  const s = BY_ID[sheetSlot]; if (!s || !POS[s.id]) { closeSheet(); return; }
  const c = C[s.id] || {}, p = POS[s.id], idx = s.order;
  let h = `<p class="fine" style="margin:0">${pad4(s.dex)} · Gen ${s.gen}</p><h2>${esc(s.name)}</h2>
    <div class="typeline">${s.types.map(t => `<span class="tp" style="--tc:${TYPE_COLOR[t] || '#7E8A9A'}">${t}</span>`).join('')}</div>
    <p style="margin:6px 0 8px">Binder <b>page ${p.page}</b>, <b>pocket ${p.pocket}</b> (row ${Math.ceil(p.pocket / 3)}, ${['left', 'middle', 'right'][(p.pocket - 1) % 3]}) <button class="link" data-act="goto" style="padding:0 0 0 6px">Show in binder</button></p>`;
  if (s.tier) {
    const r = !has(s) ? hardRank()[s.id] : null;
    h += `<div class="diffbox" style="--dc:${TIER[s.tier].c}"><b>${TIER[s.tier].l}</b> · only in ${TIER[s.tier].s}${r ? `<br><span class="fine">#${r} hardest of the ${ALL.filter(x => !has(x) && x.tier).length} you still need</span>` : ''}</div>`;
  }
  h += mineBlock(s);
  h += `<div class="toggle"><span><b>I have this card</b></span><button class="switch" role="switch" data-act="sw-own" aria-checked="${!!c.o}" aria-label="I have this card"></button></div>
    <div class="toggle"><span><b>Want a better one</b><br><span class="fine">Holo, full art, better condition…</span></span><button class="switch" role="switch" data-act="sw-up" aria-checked="${!!c.u}" aria-label="Want a better one"></button></div>
    <label class="f" style="margin-top:6px">Which card (set, number, condition)<input type="text" id="slotNote" maxlength="200" placeholder="e.g. Stellar Crown 017, full art" value="${esc(c.n || '')}"></label>`;
  h += `<h3 style="margin-top:16px">Where to find it</h3>`;
  if (s.sets.length) {
    const byEra = {};
    s.sets.forEach(i => { const e = DATA.sets[i][1]; (byEra[e] = byEra[e] || []).push(setName(i)); });
    h += Object.keys(byEra).map(Number).sort((a, b) => b - a).map(e => `<p class="setlist"><span class="fine">${esc(DATA.eras[e])}</span><br>${byEra[e].slice().reverse().map(esc).join(' · ')}</p>`).join('');
    if (!s.allEras) h += `<p class="fine">Sword & Shield era onward (from your checklist notes). Older sets aren't listed for Pokémon you already have.</p>`;
  } else h += `<p class="fine">No set data.</p>`;
  h += `<h3 style="margin-top:16px">Cards</h3><p class="mkt" id="mktLine"></p>
    <input type="search" id="cardQ" class="cardq" placeholder="Find your card: 002/132, MEG 134, Mega Evolution" value="${esc(picQ)}" enterkeyhint="search" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" aria-label="Find your card by number or set">
    <div id="cardPics" data-dex="${s.dex}"><p class="fine">Loading card pictures…</p></div>`;
  const art = DATA.art[s.dex];
  if (art) h += `<h3 style="margin-top:16px">Full art and illustration cards</h3><ul class="artlist">${art.map(a => `<li>${esc(a)}</li>`).join('')}</ul>`;
  h += `<h3 style="margin-top:16px">Shop for one</h3>${searchLinks(s)}`;
  h += `<div class="row sp" style="margin-top:18px"><button class="btn" data-act="step" data-d="-1"${idx <= 0 ? ' disabled' : ''}>‹ Previous</button><button class="btn" data-act="step" data-d="1"${idx >= ALL.length - 1 ? ' disabled' : ''}>Next ›</button></div>`;
  $('sheetBody').innerHTML = h;
  paintMarketLine();
  loadPics(s);
}

/* ---------- Card pictures and live prices ---------- */
const SET_POS = Object.fromEntries(DATA.sets.map(([n], i) => [norm(n), i]));
let picCache = {}, picAll = false, picSort = 'new', picQ = '';
const abbrTried = {};
const PRICE = {};   // TCGdex card id -> price record (or null if it has none)
const ownerOf = id => { for (const k in C) if (C[k].k === id) return k; return null; };
function priceText(id) {
  const d = PRICE[id];
  if (d === undefined) return '<span class="fine">…</span>';
  const p = d ? rawPrice(d) : null;
  return p == null ? '<span class="fine">no price</span>' : money(p) + (variants(d).length > 1 ? '<span class="fine">+</span>' : '');
}
function picHTML(s, c) {
  const mine = (C[s.id] || {}).k === c.id;
  return `<button class="pic" data-act="zoom" data-cid="${esc(c.id)}" aria-label="${esc(c.name)}, ${esc(c.setName)} ${esc(c.num)}${mine ? ', your card' : ''}"><span class="pw">${c.img ? `<img src="${esc(thumb(c))}" alt="" loading="lazy" decoding="async" crossorigin="anonymous">` : '<span class="noimg">No picture</span>'}${mine ? '<span class="tag mine">Mine</span>' : ''}${W[c.id] ? '<span class="tag star" aria-label="Watching">★</span>' : ''}</span><span class="cap"><b>${esc(c.setName)}</b> · ${esc(c.num)}</span><span class="pr" data-cid="${esc(c.id)}">${priceText(c.id)}</span></button>`;
}
function paintPrice(id) { view.ownerDocument.querySelectorAll(`.pr[data-cid="${CSS.escape(id)}"]`).forEach(el => { el.innerHTML = priceText(id); }); }
async function priceAll(list, onStep) {
  const need = list.filter(c => PRICE[c.id] === undefined || (PRICE[c.id] && Date.now() - PRICE[c.id].at > 12 * 3600000));
  let done = 0;
  await pool(need, 4, async c => {
    try { PRICE[c.id] = await cardDetail(c.id); } catch (e) { if (PRICE[c.id] === undefined) PRICE[c.id] = null; }
    done++; paintPrice(c.id); if (onStep) onStep(done, need.length);
  });
}
async function loadPics(s) {
  const box = () => { const el = $('cardPics'); return el && +el.dataset.dex === s.dex ? el : null; };
  let list = picCache[s.dex];
  if (!list) {
    try { list = await cardsFor(s.dex, s.name, n => (n && SET_POS[norm(n)] !== undefined) ? SET_POS[norm(n)] : -1, n => MATCH(n).includes(s.dex)); picCache[s.dex] = list; }
    catch (e) { const el = box(); if (el) el.innerHTML = `<p class="fine">Couldn't load card pictures${navigator.onLine ? '' : ' (you\'re offline)'}. <button class="link" data-act="retrypics" style="padding:0">Try again</button></p>`; return; }
  }
  list.forEach(c => { if (PRICE[c.id] === undefined) { const old = cachedDetail(c.id); if (old) PRICE[c.id] = old; } });
  let el = box(); if (!el) return;
  if (!list.length) { el.innerHTML = `<p class="fine">No card pictures found for ${esc(s.name)}.</p>`; return; }
  const sortChips = `<div class="chips" role="group" aria-label="Sort cards" style="margin-bottom:8px">${[['new', 'Newest'], ['low', 'Cheapest'], ['high', 'Priciest']].map(([v, l]) => `<button class="chip sm" data-psort="${v}" aria-pressed="${picSort === v}">${l}</button>`).join('')}</div>`;
  let order = list;
  if (picSort !== 'new') {
    const missing = list.filter(c => PRICE[c.id] === undefined).length;
    if (missing) {
      el.innerHTML = sortChips + `<p class="fine">Checking prices for ${list.length} cards… <span id="picProg">0</span> of ${missing}</p>`;
      await priceAll(list, (n) => { const pg = $('picProg'); if (pg) pg.textContent = n; });
      el = box(); if (!el) return;
    }
    const val = c => { const p = PRICE[c.id] ? rawPrice(PRICE[c.id]) : null; return p == null ? (picSort === 'low' ? Infinity : -Infinity) : p; };
    order = list.slice().sort((a, b) => picSort === 'low' ? val(a) - val(b) : val(b) - val(a));
  }
  const find = cardFinder(picQ, s.name.split(/[\s.:\-()]+/).filter(Boolean));
  if (find) order = order.filter(find);
  const shown = picAll || find ? order : order.slice(0, 12);
  const note = !find ? `${list.length} card${list.length === 1 ? '' : 's'}${picSort === 'new' ? ', newest first' : picSort === 'low' ? ', cheapest first' : ', priciest first'}. Raw TCGplayer market price under each (+ means other versions too). Tap one for prices and links.`
    : order.length ? `<b>${order.length} match${order.length === 1 ? '' : 'es'}</b> for “${esc(picQ.trim())}”. ${order.length === 1 ? 'Press Search to open it.' : ''} <button class="link" data-act="clearq" style="padding:0">Show all ${list.length}</button>`
    : `No card matches “${esc(picQ.trim())}”. Try just the number (like 002), the set code printed on the card (like MEG) or part of the set name. <button class="link" data-act="clearq" style="padding:0">Show all ${list.length}</button>`;
  el.innerHTML = sortChips + `<p class="fine" style="margin:0 0 8px">${note}</p><div class="pics">` +
    shown.map(c => picHTML(s, c)).join('') + `</div>` + (order.length > shown.length ? `<button class="btn more-btn" data-act="allpics">Show all ${order.length}</button>` : '');
  priceAll(shown);
}
function mineBlock(s) {
  const c = C[s.id] || {};
  if (c.k) return `<div class="mycard">${c.ki ? `<img src="${esc(c.ki)}/low.webp" alt="" crossorigin="anonymous">` : ''}<div><span class="fine">Your card</span><br><b>${esc(c.ks || '')} ${esc(c.kn || '')}</b>${c.kv ? ' · ' + esc(vLabel(c.kv)) : ''}<br>${c.kx ? `<b>${money(c.kx)}</b> <span class="fine">raw · checked ${esc(ago(c.kt))}</span>` : '<span class="fine">No price yet</span>'}</div></div>`;
  if (has(s)) return `<p class="fine hint">Which one do you have? Type its number under <b>Cards</b> below (like 002/132), tap it, then <b>This is my card</b>. Its picture goes in your binder and its value is tracked.</p>`;
  return '';
}
function paintMarketLine() {
  const el = $('mktLine'), s = BY_ID[sheetSlot]; if (!el || !s) return;
  const m = M && marketFor(M, s.dex);
  el.innerHTML = m && m.opts.length ? `Cheapest raw copy: <b>${money(m.opts[0].p)}</b> · ${esc(m.opts[0].set)} ${esc(m.opts[0].num)} <span class="fine">(${m.count} printing${m.count === 1 ? '' : 's'} on TCGplayer, prices from ${esc(ago(M.updated))})</span>` : '';
}

/* ---------- Card close-up: prices, "This is my card", watch, links ---------- */
let LB = null;   // { c, d, v, sid, err }
async function zoom(c) {
  const sid = sheetSlot, e = C[sid] || {};
  LB = { c, d: PRICE[c.id] || cachedDetail(c.id) || null, v: e.k === c.id ? e.kv : (W[c.id] ? W[c.id].v : null), sid, err: false };
  paintLB(); $('lightbox').hidden = false;
  const f = $('lightbox').querySelector('[data-act=lbclose]'); if (f) f.focus();
  if (!LB.d || LB.d.stale || Date.now() - LB.d.at > 12 * 3600000) {
    try { const d = await cardDetail(c.id); PRICE[c.id] = d; paintPrice(c.id); if (LB && LB.c.id === c.id) { LB.d = d; paintLB(); } }
    catch (err) { if (LB && LB.c.id === c.id) { LB.err = true; paintLB(); } }
  }
}
function trendLine(cm) {
  if (!cm) return '';
  const a7 = cm.a7 || cm.ha7, a30 = cm.a30 || cm.ha30, tr = cm.tr || cm.htr;
  if (!a7 && !tr) return '';
  const pct = a7 && a30 ? Math.round(100 * (a7 - a30) / a30) : null;
  const arrow = pct == null ? '' : pct > 2 ? `<span class="up">▲ ${pct}%</span>` : pct < -2 ? `<span class="down">▼ ${Math.abs(pct)}%</span>` : '<span class="fine">flat</span>';
  return `<p class="trend">Cardmarket (Europe): trend ${eur(tr)} · last 7 days ${eur(a7)} · last 30 days ${eur(a30)} ${pct == null ? '' : '· week vs month ' + arrow}</p>`;
}
function paintLB() {
  if (!LB) return;
  const { c, d, sid } = LB, e = C[sid] || {}, mine = e.k === c.id, watching = !!W[c.id];
  const vs = variants(d), v = LB.v && vs.includes(LB.v) ? LB.v : defaultVariant(d);
  let pr;
  if (!d) pr = `<p class="fine">${LB.err ? 'Couldn\'t load prices' + (navigator.onLine ? '.' : ' (you\'re offline).') : 'Loading prices…'}</p>`;
  else if (!vs.length && !trendLine(d.cm)) pr = `<p class="fine">No sales data for this card yet.</p>`;
  else {
    pr = vs.length ? `<table class="ptab"><thead><tr><th>Version</th><th>Market</th><th>Lowest listed</th></tr></thead><tbody>${vs.map(k => `<tr${k === v && vs.length > 1 ? ' class="sel"' : ''}><td>${vs.length > 1 ? `<button class="link" data-lbv="${esc(k)}" aria-pressed="${k === v}">${esc(vLabel(k))}</button>` : esc(vLabel(k))}</td><td><b>${money(d.tp[k].m)}</b></td><td>${money(d.tp[k].l)}</td></tr>`).join('')}</tbody></table>
      <p class="fine" style="margin:4px 0 0">TCGplayer market price = what it has recently sold for, raw, near mint. ${d.tpAt ? 'Updated ' + esc(ago(d.tpAt)) + '.' : ''}${d.stale ? ' (Saved copy, you\'re offline.)' : ''}${vs.length > 1 ? ' Tap a version to choose yours.' : ''}</p>` : '';
    pr += trendLine(d.cm);
  }
  const lb = $('lightbox');
  lb.innerHTML = `<button class="lbx" data-act="lbclose" aria-label="Close">×</button><div class="lbin"><img src="${esc(large(c))}" alt="${esc(c.name)}, ${esc(c.setName)} ${esc(c.num)}" crossorigin="anonymous"><p class="lbt"><b>${esc(c.name)}</b><br>${esc((d && d.setName) || c.setName)} · #${esc(c.num)}${d && d.official ? '/' + d.official : ''}${d && d.rarity ? ' · ' + esc(d.rarity) : ''}</p>
    <div class="lbbox">${pr}
    <div class="row" style="margin-top:10px">${sid ? `<button class="btn ${mine ? '' : 'pri'}" data-act="lbmine" aria-pressed="${mine}">${mine ? '✓ Your card · Unpick' : 'This is my card'}</button>` : ''}<button class="btn" data-act="lbwatch" aria-pressed="${watching}">${watching ? '★ Watching' : '☆ Watch price'}</button></div>
    <div class="msg ok" id="lbMsg"></div>
    <div class="links"><a class="btn sm" href="${esc(priceChartingUrl(c, d))}" target="_blank" rel="noopener">PriceCharting</a><a class="btn sm" href="${esc(ebaySoldUrl(c, d))}" target="_blank" rel="noopener">eBay sold</a><a class="btn sm" href="${esc(tcgplayerUrl(c, d, v))}" target="_blank" rel="noopener">TCGplayer</a></div></div></div>`;
}
function lbMsg(t) { const m = $('lbMsg'); if (m) m.textContent = t; }
function setMine() {
  const { c, d, sid } = LB; if (!sid) return;
  const e = { ...(C[sid] || {}) }, v = LB.v || defaultVariant(d), s = BY_ID[sid];
  if (e.k === c.id) { ['k', 'ki', 'ks', 'kn', 'kv', 'kx', 'kt'].forEach(k => delete e[k]); lbMsg('Unpicked. ' + s.name + ' is still marked as owned.'); }
  else {
    const was = !!e.o;
    Object.assign(e, { o: 1, k: c.id, ki: c.img || '', ks: (d && d.setName) || c.setName, kn: c.num, kv: v || '', kx: rawPrice(d, v), kt: Date.now() });
    if (e.kx == null) delete e.kx;
    lbMsg(was ? 'Saved as your ' + s.name + '.' : 'Saved, and ' + s.name + ' is now marked as owned.');
  }
  C[sid] = e; save();
}
function toggleWatch() {
  const { c, d } = LB, v = LB.v || defaultVariant(d);
  if (W[c.id]) { delete W[c.id]; lbMsg('Removed from your watchlist.'); }
  else {
    if (Object.keys(W).length >= 200) { lbMsg('Your watchlist is full (200). Remove some first.'); return; }
    const p = rawPrice(d, v), s = BY_ID[LB.sid];
    W[c.id] = { d: s ? s.dex : 0, nm: c.name, s: (d && d.setName) || c.setName, n: c.num, i: c.img || '', v: v || '', p0: p, t0: today(), p, t: Date.now() };
    lbMsg(p == null ? 'Watching. No price yet; it will show once there are sales.' : 'Watching from ' + money(p) + '. See it in the Value tab.');
  }
  save();
}
function chooseVersion(k) {
  LB.v = k;
  const { c, d, sid } = LB, e = C[sid];
  if (e && e.k === c.id) { C[sid] = { ...e, kv: k, kx: rawPrice(d, k), kt: Date.now() }; if (C[sid].kx == null) delete C[sid].kx; save(); }
  if (W[c.id]) { const p = rawPrice(d, k); W[c.id] = { ...W[c.id], v: k, p0: p, t0: today(), p, t: Date.now() }; save(); }
}
let qaNum = '';
function renderQuick() {
  const n = parseInt(qaNum, 10), hits = n ? ALL.filter(s => s.dex === n) : [];
  let h = `<h2>Quick add</h2><p class="fine" style="margin:2px 0 10px">Going through a pile? Type the Dex number from the card, then tap to add it. Any card of that Pokémon counts.</p>
    <input type="text" id="qaIn" class="qa-num" inputmode="numeric" pattern="[0-9]*" maxlength="4" placeholder="Dex #" value="${esc(qaNum)}" autocomplete="off" aria-label="Dex number">
    <div class="qa-hits" id="qaHits">`;
  if (n && !hits.length) h += `<p class="empty center">No Pokémon #${n}.</p>`;
  hits.forEach(s => { h += `<button class="qa-hit${has(s) ? ' have' : ''}" data-act="qa" data-id="${s.id}"><span><span class="num">${pad4(s.dex)}</span> <b>${esc(s.name)}</b><br><span class="fine">${posText(s)}${!has(s) && s.tier ? ' · ' + TIER[s.tier].l : ''}</span></span><span class="st">${has(s) ? '✓ Have' : 'Tap to add'}</span></button>`; });
  h += `</div><div class="msg ok" id="qaMsg"></div>`;
  $('sheetBody').innerHTML = h;
  const inp = $('qaIn'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
}
let familyCache = null;
function renderAccount() {
  let h = `<h2>${me.role === 'local' ? 'This device' : esc(me.name || 'Your account')}</h2>`;
  h += me.role === 'local' ? `<p class="fine">Local mode: no sign-in, data stays in this browser. Add your Firebase settings to config.js to turn on accounts.</p>` : `<p class="fine">${esc(me.email)} · same account as your Workout Tracker</p>`;
  h += `<h3 style="margin-top:18px">Binder</h3><p class="fine" style="margin:2px 0 8px">Base Dex, one card per Pokémon, #1 to #1025. Pockets per page sets every page and pocket number.</p>
    <div class="chips"><button class="chip" data-set="per" data-v="12" aria-pressed="${P.per === 12}">12 (3 × 4)</button><button class="chip" data-set="per" data-v="9" aria-pressed="${P.per === 9}">9 (3 × 3)</button></div>
    <p style="margin:10px 0 0"><b>${ALL.length}</b> slots · <b>${pages()}</b> pages</p>`;
  h += `<h3 style="margin-top:18px">Your data</h3><p class="fine">Import adds cards you have and keeps everything else. Export a backup or a spreadsheet (CSV) any time.</p>
    <div class="row"><label class="btn" for="importFile">Import</label><input type="file" id="importFile" accept="application/json,.json" hidden><button class="btn" data-act="export">Export backup</button><button class="btn" data-act="csv">Export spreadsheet</button></div><div class="msg ok" id="dataMsg"></div>`;
  if (me.role === 'owner') h += `<h3 style="margin-top:18px">Family</h3><p class="fine">Shared with the Workout Tracker. Everyone on the list gets their own private binder.</p><div id="famList"><p class="fine">Loading…</p></div>
    <form class="row" data-form="addfam" style="margin-top:8px;align-items:flex-end"><label class="f" style="flex:1">Add an email<input type="email" name="email" autocomplete="off" autocapitalize="none" placeholder="name@example.com"></label><button class="btn">Add</button></form><div class="msg" id="famMsg"></div>`;
  if (me.role !== 'local') h += `<button class="btn" data-act="signout" style="margin-top:18px">Sign out</button>`;
  $('sheetBody').innerHTML = h;
  if (me.role === 'owner') loadFamily();
}
async function loadFamily() {
  const el = $('famList'); if (!el) return;
  try { familyCache = await be.getFamily(); paintFamily(); }
  catch (e) { el.innerHTML = `<p class="msg">Could not load the family list.</p>`; }
}
function paintFamily() {
  const el = $('famList'); if (!el) return;
  el.innerHTML = familyCache.length ? `<ul class="list" style="padding:0 12px">` + familyCache.map(e => `<li class="row sp" style="min-height:44px"><span>${esc(e)}</span><button class="link" data-act="rmfam" data-email="${esc(e)}">Remove</button></li>`).join('') + `</ul>` : `<p class="empty">Just you so far.</p>`;
}

/* ---------- Import / export ---------- */
async function shareOrDownload(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return 'Shared. Save it to Files to keep it.'; }
    catch (e) { if (e && e.name === 'AbortError') return 'Cancelled.'; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name;
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  return 'Downloaded ' + name + '.';
}
function doImport(text) {
  let o;
  try { o = JSON.parse(text); } catch (e) { throw new Error('That file is not valid JSON.'); }
  if (!o || o.kind !== 'dex-binder-backup' || typeof o.cards !== 'object') throw new Error('That file is not a Dex Binder backup.');
  let added = 0, notes = 0, skipped = 0, picks = 0, watched = 0;
  for (const id in o.cards) {
    const src = o.cards[id]; if (!BY_ID[id]) { skipped++; continue; }
    const e = { ...(C[id] || {}) };
    if (src.o && !e.o) { e.o = 1; added++; }
    if (src.u) e.u = 1;
    if (src.n && !e.n) { e.n = String(src.n).slice(0, 200); notes++; }
    if (src.k && !e.k && typeof src.k === 'string') { picks++; for (const k of ['k', 'ki', 'ks', 'kn', 'kv']) if (typeof src[k] === 'string') e[k] = src[k].slice(0, 300); if (typeof src.kx === 'number') e.kx = src.kx; if (typeof src.kt === 'number') e.kt = src.kt; }
    if (Object.keys(e).length) C[id] = e;
  }
  if (o.watch && typeof o.watch === 'object') for (const id in o.watch) { if (!W[id] && Object.keys(W).length < 200 && o.watch[id] && typeof o.watch[id] === 'object') { W[id] = { ...o.watch[id] }; watched++; } }
  if (o.settings && o.settings.per) { P.per = o.settings.per === 9 ? 9 : 12; buildLayout(); }
  save();
  return `Added ${added} card${added === 1 ? '' : 's'}${notes ? ', ' + notes + ' note' + (notes === 1 ? '' : 's') : ''}${picks ? ', ' + picks + ' picked card' + (picks === 1 ? '' : 's') : ''}${watched ? ', ' + watched + ' watched' : ''}.${skipped ? ' Skipped ' + skipped + ' Mega, form or V slots that are no longer in the binder.' : ''}`;
}
function csvText() {
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const rows = [['Dex #', 'Name', 'Page', 'Pocket', 'Have', 'My card', 'Version', 'Value (USD, raw)', 'Upgrade wanted', 'Note', 'Difficulty', 'Cheapest raw (USD)', 'Sets']];
  ALL.forEach(s => { const c = C[s.id] || {}, p = POS[s.id], m = M && marketFor(M, s.dex); rows.push([s.dex, s.name, p.page, p.pocket, c.o ? 'Yes' : '', c.k ? `${c.ks || ''} ${c.kn || ''}`.trim() : '', c.kv ? vLabel(c.kv) : '', c.kx != null ? c.kx.toFixed(2) : '', c.u ? 'Yes' : '', c.n || '', s.tier ? TIER[s.tier].l + ' (' + TIER[s.tier].s + ')' : '', m && m.opts.length ? m.opts[0].p.toFixed(2) : '', s.sets.map(setName).join('; ')]); });
  return rows.map(r => r.map(q).join(',')).join('\r\n');
}

/* ---------- Navigation ---------- */
function render() {
  document.querySelectorAll('.tab').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === tab));
  if (tab === 'dex') renderDex(); else if (tab === 'binder') renderBinder(); else if (tab === 'need') renderNeed(); else if (tab === 'value') renderValue(); else renderPrint();
}
document.querySelector('.tabs').addEventListener('click', e => { const b = e.target.closest('.tab'); if (!b) return; tab = b.dataset.tab; render(); window.scrollTo(0, 0); });

/* ---------- Events: main view ---------- */
let qT = null;
view.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'q') { filt.q = t.value.slice(0, 40); filt.limit = 150; clearTimeout(qT); qT = setTimeout(refreshList, 180); }
  if (t.id === 'showQ') {
    const q = norm(t.value), num = /^#?\d+$/.test(t.value.trim()) ? String(parseInt(t.value.replace('#', ''), 10)) : null;
    let any = false;
    view.querySelectorAll('#showList .srow').forEach(li => {
      const [k, d] = [li.dataset.k.slice(0, li.dataset.k.lastIndexOf(' ')), li.dataset.k.slice(li.dataset.k.lastIndexOf(' ') + 1)];
      const ok = num ? d === num : (!q || k.includes(q)); li.hidden = !ok; if (ok) any = true;
    });
    $('showNone').hidden = any;
  }
  if (t.id === 'pFrom') { printOpt.from = t.value; clearTimeout(qT); qT = setTimeout(() => { renderPrint(); const f = $('pFrom'); if (f) { f.focus(); } }, 400); }
  if (t.id === 'pTo') { printOpt.to = t.value; clearTimeout(qT); qT = setTimeout(() => { renderPrint(); const f = $('pTo'); if (f) { f.focus(); } }, 400); }
});
view.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'gen') { filt.gen = +t.value; filt.limit = 150; renderDex(); }
  if (t.id === 'tierSel') { filt.tier = +t.value; filt.limit = 150; renderDex(); }
  if (t.id === 'sortSel') { filt.sort = t.value; filt.limit = 150; renderDex(); }
  if (t.id === 'pageSel') { binderPage = +t.value; renderBinder(); }
});
view.addEventListener('click', async e => {
  const sh = e.target.closest('[data-show]'); if (sh) { filt.show = sh.dataset.show; filt.limit = 150; renderDex(); return; }
  const tk = e.target.closest('[data-tierf]'); if (tk) { filt = { ...filt, tier: +tk.dataset.tierf, show: 'missing', sort: 'hard', limit: 150 }; renderDex(); const l = $('dexList'); if (l) l.scrollIntoView({ block: 'start' }); return; }
  const nd = e.target.closest('[data-need]'); if (nd) { needMode = nd.dataset.need; renderNeed(); return; }
  const pw = e.target.closest('[data-pw]'); if (pw) { printOpt.what = pw.dataset.pw; renderPrint(); return; }
  const a = e.target.closest('[data-act]'); if (!a) return;
  const act = a.dataset.act, id = a.dataset.id || (a.closest('[data-id]') && a.closest('[data-id]').dataset.id);
  if (act === 'own') {
    const s = BY_ID[id]; setHave(id, !has(s));
    const li = a.closest('.slot'); li.classList.toggle('have', has(s)); a.setAttribute('aria-pressed', has(s));
    a.setAttribute('aria-label', (has(s) ? 'Mark ' + s.name + ' as missing' : 'Mark ' + s.name + ' as owned'));
  }
  else if (act === 'open') { openSheet('slot', id); if (a.closest('[data-pick]') || (has(BY_ID[id]) && !(C[id] || {}).k && tab === 'value')) { const q = $('cardQ'); if (q) q.focus(); } }
  else if (act === 'quick') { qaNum = ''; openSheet('quick'); }
  else if (act === 'morelist') { filt.limit += 300; renderDex(); }
  else if (act === 'clearf') { filt = { q: '', show: 'all', tier: 0, gen: 0, sort: 'dex', limit: 150 }; renderDex(); }
  else if (act === 'pg') { binderPage += +a.dataset.d; renderBinder(); }
  else if (act === 'refreshval') refreshValues();
  else if (act === 'retrymkt') { M = undefined; render(); loadMarket(); }
  else if (act === 'morepick') { valLimit += 100; renderValue(); }
  else if (act === 'unwatch') { delete W[a.dataset.cid]; save(); renderValue(); }
  else if (act === 'print') doPrint();
  else if (act === 'copyneed') {
    const m = $('needMsg');
    try { await navigator.clipboard.writeText(needText()); m.textContent = 'Copied. Paste it into a message or a trade post.'; }
    catch (err) { m.textContent = await shareOrDownload('cards-i-need.txt', needText(), 'text/plain'); }
  }
});
// Swipe to turn binder pages.
let sx = null, sy = null;
view.addEventListener('touchstart', e => { if (tab !== 'binder' || !e.target.closest('#page')) return; sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
view.addEventListener('touchend', e => {
  if (sx === null) return;
  const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy; sx = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) { const n = binderPage + (dx < 0 ? 1 : -1); if (n >= 1 && n <= pages()) { binderPage = n; renderBinder(); } }
});

/* ---------- Events: sheet ---------- */
$('acctBtn').addEventListener('click', () => openSheet('account'));
$('sheetClose').addEventListener('click', () => { closeSheet(); render(); });
$('sheet').addEventListener('click', e => { if (e.target === $('sheet')) { closeSheet(); render(); } });
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (!$('lightbox').hidden) { closeLB(); return; }
  if (!$('sheet').hidden) { closeSheet(); render(); }
});
function closeLB() {
  const changed = LB && LB.changed; $('lightbox').hidden = true; $('lightbox').innerHTML = ''; LB = null;
  if (changed) { if (sheetMode === 'slot') { const pn = $('sheet').querySelector('.panel'), top = pn.scrollTop; renderSlot(); pn.scrollTop = top; } else render(); }
}
$('lightbox').addEventListener('click', e => {
  if (e.target === $('lightbox') || e.target.closest('[data-act=lbclose]')) { closeLB(); return; }
  if (!LB) return;
  const vb = e.target.closest('[data-lbv]'); if (vb) { chooseVersion(vb.dataset.lbv); LB.changed = true; paintLB(); return; }
  const a = e.target.closest('[data-act]'); if (!a) return;
  if (a.dataset.act === 'lbmine') { setMine(); LB.changed = true; const m = $('lbMsg').textContent; paintLB(); lbMsg(m); }
  if (a.dataset.act === 'lbwatch') { toggleWatch(); LB.changed = true; const m = $('lbMsg').textContent; paintLB(); lbMsg(m); }
});
let noteT = null;
$('sheetBody').addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'slotNote') {
    const id = sheetSlot, v = t.value.slice(0, 200);
    clearTimeout(noteT); noteT = setTimeout(() => { const c = { ...(C[id] || {}) }; if (v.trim()) c.n = v; else delete c.n; if (Object.keys(c).length) C[id] = c; else delete C[id]; save(); }, 400);
  }
  if (t.id === 'cardQ') {
    picQ = t.value.slice(0, 60);
    const s = BY_ID[sheetSlot];
    clearTimeout(noteT); noteT = setTimeout(() => loadPics(s), 150);
    // Set codes (MEG, MEW…) are fetched the first time you search a Pokémon's cards.
    if (/[a-z]/i.test(picQ) && !abbrTried[s.dex] && picCache[s.dex]) { abbrTried[s.dex] = 1; loadAbbrs(picCache[s.dex]).then(ch => { if (ch && sheetSlot === s.id) loadPics(s); }); }
  }
  if (t.id === 'qaIn') {
    qaNum = t.value.replace(/\D/g, '').slice(0, 4);
    clearTimeout(noteT); noteT = setTimeout(renderQuick, 150);
  }
});
$('sheetBody').addEventListener('click', async e => {
  const st = e.target.closest('[data-set]');
  if (st) {
    const k = st.dataset.set, v = st.dataset.v;
    if (k === 'per') P.per = +v;
    buildLayout(); save(); renderAccount(); return;
  }
  const ps = e.target.closest('[data-psort]'); if (ps) { picSort = ps.dataset.psort; picAll = false; loadPics(BY_ID[sheetSlot]); return; }
  const a = e.target.closest('[data-act]'); if (!a) return;
  const act = a.dataset.act;
  if (act === 'zoom') { const list = picCache[BY_ID[sheetSlot].dex], c = list && list.find(x => x.id === a.dataset.cid); if (c) zoom(c); return; }
  if (act === 'allpics') { picAll = true; loadPics(BY_ID[sheetSlot]); return; }
  if (act === 'clearq') { picQ = ''; const q = $('cardQ'); if (q) q.value = ''; loadPics(BY_ID[sheetSlot]); return; }
  if (act === 'retrypics') { delete picCache[BY_ID[sheetSlot].dex]; loadPics(BY_ID[sheetSlot]); return; }
  if (act === 'sw-own') { const s = BY_ID[sheetSlot]; setHave(s.id, !has(s)); renderSlot(); }
  else if (act === 'sw-up') { const c = { ...(C[sheetSlot] || {}) }; if (c.u) delete c.u; else c.u = 1; if (Object.keys(c).length) C[sheetSlot] = c; else delete C[sheetSlot]; save(); renderSlot(); }
  else if (act === 'goto') gotoSlot(sheetSlot);
  else if (act === 'step') { const n = ALL[BY_ID[sheetSlot].order + (+a.dataset.d)]; if (n) { sheetSlot = n.id; picAll = false; picSort = 'new'; picQ = ''; $('sheet').querySelector('.panel').scrollTop = 0; renderSlot(); } }
  else if (act === 'qa') {
    const s = BY_ID[a.dataset.id], was = has(s);
    setHave(s.id, !was);
    qaNum = ''; renderQuick();
    const m = $('qaMsg'); if (m) m.textContent = was ? `Removed ${s.name}.` : `Added ${s.name} · ${posText(s)}`;
  }
  else if (act === 'export') { flush(); const m = $('dataMsg'); m.textContent = await shareOrDownload('dex-binder-' + today() + '.json', JSON.stringify({ app: APP_NAME, kind: 'dex-binder-backup', v: 3, exported: today(), cards: C, settings: P, watch: W }, null, 1), 'application/json'); }
  else if (act === 'csv') { const m = $('dataMsg'); m.textContent = await shareOrDownload('dex-binder-' + today() + '.csv', csvText(), 'text/csv'); }
  else if (act === 'rmfam') { const em = a.dataset.email; if (confirm('Remove ' + em + '? Their data stays, but they lose access to both apps.')) { try { await be.setFamily(familyCache.filter(x => x !== em)); familyCache = familyCache.filter(x => x !== em); paintFamily(); } catch (err) { $('famMsg').textContent = 'Could not save.'; } } }
  else if (act === 'signout') { closeSheet(); if (be) be.signOutUser(); }
});
$('sheetBody').addEventListener('keydown', e => {
  if (e.target.id !== 'cardQ' || e.key !== 'Enter') return;
  e.preventDefault();
  clearTimeout(noteT);
  const s = BY_ID[sheetSlot];
  loadPics(s).then(() => { const first = $('cardPics') && $('cardPics').querySelector('.pic'); if (first && picQ.trim()) { e.target.blur(); first.click(); } });
});
$('sheetBody').addEventListener('change', e => {
  if (e.target.id !== 'importFile') return;
  const f = e.target.files && e.target.files[0], m = $('dataMsg'); if (!f) return;
  if (f.size > 5 * 1024 * 1024) { m.className = 'msg'; m.textContent = 'That file is too large to be a backup.'; return; }
  const rd = new FileReader();
  rd.onload = () => { try { m.className = 'msg ok'; m.textContent = doImport(String(rd.result)); renderAccount(); $('dataMsg').className = 'msg ok'; $('dataMsg').textContent = m.textContent; } catch (err) { m.className = 'msg'; m.textContent = err.message; } e.target.value = ''; };
  rd.readAsText(f);
});
$('sheetBody').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target;
  if (f.dataset.form === 'addfam') {
    const em = f.elements.namedItem('email').value.trim().toLowerCase(), m = $('famMsg');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) { m.textContent = 'Enter a valid email.'; return; }
    if (!familyCache || familyCache.includes(em) || em === OWNER_EMAIL.toLowerCase()) { m.textContent = 'Already on the list.'; return; }
    try { await be.setFamily(familyCache.concat(em)); familyCache = familyCache.concat(em); paintFamily(); m.className = 'msg ok'; m.textContent = 'Added ' + em + '.'; f.elements.namedItem('email').value = ''; }
    catch (err) { m.className = 'msg'; m.textContent = 'Could not save. Check your connection.'; }
  }
});

/* ---------- Sign-in gate (same flow as the Workout Tracker) ---------- */
const AUTH_ERR = {
  'auth/invalid-credential': 'Email or password is wrong.', 'auth/wrong-password': 'Email or password is wrong.', 'auth/user-not-found': 'Email or password is wrong.',
  'auth/invalid-email': 'That email address looks wrong.', 'auth/email-already-in-use': 'An account with that email already exists. Sign in instead.',
  'auth/weak-password': 'Use at least 8 characters.', 'auth/too-many-requests': 'Too many tries. Wait a few minutes and try again.',
  'auth/network-request-failed': 'No connection. Check your signal and try again.', 'auth/missing-password': 'Enter your password.'
};
const authMsg = e => AUTH_ERR[e && e.code] || ('Something went wrong' + (e && e.code ? ' (' + e.code + ')' : '') + '.');
let gateUser = null;
function showGate(kind, opts) {
  opts = opts || {};
  document.body.classList.toggle('gated', !!kind);
  if (!kind) { $('gate').innerHTML = ''; return; }
  const email = opts.email || '';
  let h = `<div class="gatebox"><h1>${esc(APP_NAME)}</h1>`;
  if (kind === 'loading') h += `<p class="fine">Loading…</p>`;
  if (kind === 'signin') h += `<h2>Sign in</h2><p class="fine">Use the same account as your Workout Tracker.</p>
    <form data-form="signin"><label class="f">Email<input type="email" name="email" autocomplete="username" autocapitalize="none" required value="${esc(email)}"></label>
    <label class="f">Password<input type="password" name="pw" autocomplete="current-password" required></label>
    <button class="btn pri big">Sign in</button></form><div class="msg" id="gateMsg"></div>
    <div class="links-col"><button class="link" data-gate="signup">Create an account</button><button class="link" data-gate="reset">Forgot password?</button></div>`;
  if (kind === 'signup') h += `<h2>Create an account</h2><p class="fine">Your email needs to be on the family list first.</p>
    <form data-form="signup"><label class="f">First name<input type="text" name="name" autocomplete="given-name" maxlength="40" required></label>
    <label class="f">Email<input type="email" name="email" autocomplete="username" autocapitalize="none" required value="${esc(email)}"></label>
    <label class="f">Password (8+ characters)<input type="password" name="pw" autocomplete="new-password" minlength="8" required></label>
    <button class="btn pri big">Create account</button></form><div class="msg" id="gateMsg"></div>
    <div class="links-col"><button class="link" data-gate="signin">I already have an account</button></div>`;
  if (kind === 'reset') h += `<h2>Reset your password</h2>
    <form data-form="reset"><label class="f">Email<input type="email" name="email" autocomplete="username" autocapitalize="none" required value="${esc(email)}"></label>
    <button class="btn pri big">Send reset link</button></form><div class="msg" id="gateMsg"></div>
    <div class="links-col"><button class="link" data-gate="signin">Back to sign in</button></div>`;
  if (kind === 'verify') h += `<h2>Check your email</h2><p>We sent a link to <b>${esc(email)}</b>. Tap it, then come back here.</p>
    <button class="btn pri big" data-act="verified">I've verified</button><div class="msg" id="gateMsg"></div>
    <div class="links-col"><button class="link" data-act="resend">Send the email again</button><button class="link" data-act="signout">Sign out</button></div>`;
  if (kind === 'notmember') h += `<h2>Almost there</h2><p>You're signed in as <b>${esc(email)}</b>, but that email isn't on the family list yet.</p>
    <button class="btn pri big" data-act="recheck">Check again</button><div class="msg" id="gateMsg"></div>
    <div class="links-col"><button class="link" data-act="signout">Sign out</button></div>`;
  if (kind === 'loaderr') h += `<h2>Can't load your binder</h2><p>Connect to the internet once so this phone can download your data. After that it works offline.</p>
    <button class="btn pri big" data-act="recheck">Try again</button><div class="links-col"><button class="link" data-act="signout">Sign out</button></div>`;
  h += `</div>`;
  $('gate').innerHTML = h;
}
function gateMsg(t, ok) { const m = $('gateMsg'); if (m) { m.textContent = t; m.className = 'msg' + (ok ? ' ok' : ''); } }
async function enter(user) {
  gateUser = user;
  if (!user) { if (store) { clearTimeout(saveT); flush(); } closeSheet(); resetState(); view.innerHTML = ''; showGate('signin'); return; }
  if (!user.emailVerified) { showGate('verify', { email: user.email }); return; }
  showGate('loading');
  const flag = 'dex-member:' + user.uid;
  let role;
  try {
    role = await be.membership(user, OWNER_EMAIL);
    try { if (role === 'none') localStorage.removeItem(flag); else localStorage.setItem(flag, role); } catch (e) { /* ignore */ }
  } catch (e) {
    try { role = localStorage.getItem(flag); } catch (x) { role = null; }
    if (!role) { showGate('loaderr'); return; }
  }
  if (role === 'none') { showGate('notmember', { email: user.email }); return; }
  me = { uid: user.uid, email: user.email, name: user.displayName || '', role };
  store = be.binderStore(user.uid);
  await startApp();
}
async function startApp() {
  try { applyLoaded(await store.load()); }
  catch (e) { showGate('loaderr'); return; }
  store.onStatus(st => { lastSt = st; showStatus(); });
  $('acctBtn').textContent = me.role === 'local' ? '⚙' : ((me.name || me.email || '·').trim().charAt(0).toUpperCase() || '·');
  showGate(null); tab = 'dex'; M = undefined; loadMarket(); render(); showStatus();
}
$('gate').addEventListener('click', async e => {
  const g = e.target.closest('[data-gate]');
  if (g) { const em = $('gate').querySelector('input[name=email]'); showGate(g.dataset.gate, { email: em ? em.value : '' }); return; }
  const a = e.target.closest('[data-act]'); if (!a) return;
  if (a.dataset.act === 'signout') { be.signOutUser(); return; }
  if (a.dataset.act === 'resend') { try { await be.resendVerification(); gateMsg('Sent. Check your inbox.', true); } catch (err) { gateMsg(authMsg(err)); } return; }
  if (a.dataset.act === 'verified') { try { const u = await be.refreshUser(); if (u && u.emailVerified) enter(u); else gateMsg('Not verified yet. Tap the link in the email first.'); } catch (err) { gateMsg(authMsg(err)); } return; }
  if (a.dataset.act === 'recheck') { try { const u = await be.refreshUser(); enter(u || gateUser); } catch (err) { enter(gateUser); } }
});
$('gate').addEventListener('submit', async e => {
  e.preventDefault();
  const f = e.target, kind = f.dataset.form, btn = f.querySelector('button'), v = n => f.elements.namedItem(n).value;
  btn.disabled = true; gateMsg('');
  try {
    if (kind === 'signin') await be.signIn(v('email'), f.pw.value);
    if (kind === 'signup') { if (f.pw.value.length < 8) throw { code: 'auth/weak-password' }; await be.signUp(v('name'), v('email'), f.pw.value); }
    if (kind === 'reset') { await be.resetPassword(v('email')); gateMsg('If that email has an account, a reset link is on its way.', true); }
  } catch (err) {
    if (kind === 'reset' && err && err.code === 'auth/user-not-found') gateMsg('If that email has an account, a reset link is on its way.', true);
    else gateMsg(authMsg(err));
  } finally { btn.disabled = false; }
});

/* ---------- Boot ---------- */
document.title = APP_NAME;
$('appName').textContent = APP_NAME;
buildLayout();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => { /* offline install unavailable */ });
(async function boot() {
  if (!FIREBASE_CONFIG) { me = { role: 'local', name: '', email: '' }; store = localStore('local'); await startApp(); return; }
  showGate('loading');
  try { be = await import('./backend.js'); be.init(FIREBASE_CONFIG); be.onUser(u => { enter(u); }); }
  catch (e) { $('gate').innerHTML = `<div class="gatebox"><h1>${esc(APP_NAME)}</h1><p class="msg">Could not start: ${esc(e.message || e)}. Check FIREBASE_CONFIG in js/config.js.</p></div>`; }
})();
