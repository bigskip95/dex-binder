// Matching card names to Pokémon. Shared by the app (card pictures) and tools/build-prices.mjs (nightly prices).
// Any card that features the Pokémon counts for its slot: "Alolan Raichu", "Lillie's Clefairy ex",
// "Pikachu & Zekrom GX" (counts for both). A longer name wins over a shorter one inside it, so a
// "Porygon-Z" card is not counted for Porygon and a "Mewtwo" card is not counted for Mew.

// Loose, symbol-free form: "Farfetch'd" -> "farfetchd", "Ho-Oh" -> "ho oh", "Nidoran ♀" -> "nidoran♀".
export function matchKey(s) {
  return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’'.]/g, '').replace(/\s*([♀♂])/g, '$1')
    .replace(/[:\-&/,()[\]]/g, ' ').replace(/\s+/g, ' ').trim();
}
// "Zygarde (50% Forme)" -> "Zygarde"; "Luxio - 092/264 (#37 Pikachu Stamped)" -> "Luxio" (the stamp isn't the card's Pokémon)
export const baseName = name => String(name).replace(/\s*[([].*?[)\]]\s*/g, ' ').replace(/\s+-\s+[A-Za-z0-9]*\/?[A-Za-z0-9]+\s*$/, '').trim();

// list: [[dex, name], ...]. Returns card name -> [dex, ...] of every Pokémon on that card.
export function makeMatcher(list) {
  const keys = [];
  for (const [dex, name] of list) {
    const k = matchKey(baseName(name));
    keys.push({ dex, k: ' ' + k + ' ' });
    // Nidoran: shops write "Nidoran F", "Nidoran (F)", "Nidoran Female" as well as the symbol.
    const g = k.match(/^(.*)([♀♂])$/);
    if (g) for (const alt of g[2] === '♀' ? ['f', 'female'] : ['m', 'male']) keys.push({ dex, k: ' ' + g[1] + ' ' + alt + ' ' });
  }
  return function match(cardName) {
    const c = ' ' + matchKey(baseName(cardName)) + ' ';
    const hits = [];
    for (const { dex, k } of keys) {
      let i = c.indexOf(k);
      while (i >= 0) { hits.push({ dex, a: i, b: i + k.length }); i = c.indexOf(k, i + 1); }
    }
    const keep = hits.filter(h => !hits.some(o => o !== h && o.dex !== h.dex && o.a <= h.a && o.b >= h.b && (o.b - o.a) > (h.b - h.a)));
    return [...new Set(keep.map(h => h.dex))];
  };
}
