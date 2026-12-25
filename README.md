# Dex Binder

A tracker for the Pokédex binder challenge that runs as an app on your phone's home screen. The binder is the **base Pokédex: one card per Pokémon, #1 to #1025, in Dex order** (your Base Only list). Any card of a Pokémon counts for its slot.

- **Difficulty:** every Pokémon you still need is rated by how many sets have a card of it, from Very hard (1 set) to Easy (10+ sets). It shows on the Dex list, on binder pockets and on each Pokémon's page, with "#3 hardest of the 392 you still need".
- **Card pictures and live prices:** each Pokémon's page shows every English card of it with its raw TCGplayer market price underneath. Sort newest, cheapest or priciest. Tap a card for the close-up: market and lowest-listed price for each version (normal, holo, reverse holo…), the Cardmarket 7-day vs 30-day trend, and one-tap links to **PriceCharting** (sales chart), **eBay sold listings** (raw only: graded results are filtered out) and the exact **TCGplayer** product. Pictures and prices come from [TCGdex](https://tcgdex.dev), free and keyless, fetched by your phone. Card lists are cached for 30 days, prices for 12 hours.
- **This is my card:** in the close-up, mark which printing (and version) you own. Its picture fills that pocket in the Binder tab, and its value counts toward your binder's total.
- **Watchlist:** star any card to follow its price from the day you starred it.
- **Value tab:** binder value (your picked cards at raw market price), most valuable cards, the watchlist with % change, upgrade targets, and the owned Pokémon you haven't picked a card for yet. **Update prices** refreshes anything older than a day.
- **Where to find it:** each Pokémon's page lists the sets it appears in, newest first, grouped by era from Wizards of the Coast to Mega Evolution, plus any full-art and illustration cards.
- **Dex:** search by name or number, filter by missing, have, upgrades, difficulty or generation, and sort by Dex order or hardest first. Tap the circle to mark a card. **Quick add** is for going through a pile: type the Dex number and tap.
- **Binder:** each page laid out as 3 × 3 or 3 × 4 pockets, exactly as it goes in your binder. Missing pockets show their difficulty.
- **Need:** **Cost to complete** at the top: the cheapest raw copy of everything you still need, split by difficulty. **Card show** lists each missing Pokémon with its cheapest printing, set, number and price, plus two backups, with a search box; it works offline once loaded. **Hardest first**, grouped by difficulty, with the sets for each Pokémon. **By set** covers all 132 sets, with the best sets for your hardest Pokémon and the best sets overall. **Copy list** gives a hardest-first text list for trade posts or a card shop.
- **Print:** card-sized (2.5 × 3.5 in) placeholders with number, name, type and page / pocket, nine to a letter page with cut lines.
- **Card details:** a "want a better one" flag, a note for which card you have, and search links for TCGplayer, eBay and PriceCharting.

It uses the **same Firebase project and the same accounts as the Workout Tracker**. Each person's binder is private to them.

---

## Setup (about 5 minutes, no Firebase changes)

1. On your **personal** GitHub, create a new **public** repository, e.g. `dex-binder`, without a README.
2. On the empty repo page, click **uploading an existing file**. Drag in **everything inside this folder**, including the `css`, `js`, `icons`, `tests` and `tools` folders, then click **Commit changes**.
3. In the repo, go to **Settings > Pages**: branch **main**, folder **/ (root)**, then **Save**. After a minute it's live at `https://<your-username>.github.io/dex-binder/`.
4. On your iPhone, open that address in **Safari**, tap **Share > Add to Home Screen**, and open it from the new icon.
5. **Sign in** with your Workout Tracker account.
6. Tap the settings button (top right), then **Import**, and pick `dex-binder-import.json`. Your current progress loads.

Nothing to change in Firebase. The sign-in domain and API key restriction you set up for the Workout Tracker already cover every repo under `<your-username>.github.io`, and the existing `firestore.rules` already keeps each person's binder private. `tests/rules.test.mjs` checks this.

## Prices: one-time setup

Cost to complete and Card show read `data/prices.json`, which a GitHub Action rebuilds every night from TCGplayer prices (through [tcgcsv.com](https://tcgcsv.com), a free mirror; no key, no account). It's about 450 small requests and takes under a minute.

1. Make sure `.github/workflows/prices.yml` is in the repo. GitHub's drag-and-drop sometimes skips folders that start with a dot. If it's missing: **Add file > Create new file**, type `.github/workflows/prices.yml` as the name, paste the file's contents, and commit.
2. Open the **Actions** tab. If GitHub asks, click **I understand my workflows, go ahead and enable them**.
3. Click **Update prices** on the left, then **Run workflow > Run workflow**. In about a minute it commits `data/prices.json`, and Pages republishes the site a minute after that.
4. From then on it runs nightly at about 10:20 pm Eastern. Each run that changes prices adds a small commit from github-actions[bot].

If the run fails at the push step with a 403: **Settings > Actions > General > Workflow permissions > Read and write permissions > Save**, then run it again. If tcgcsv is down or returns too little, the run fails on purpose and keeps yesterday's prices.

How prices are matched: a TCGplayer card counts for a Pokémon if the Pokémon's name is in the card's name ("Alolan Raichu", "Lillie's Clefairy ex", "Pikachu & Zekrom GX" counts for both). Trainers, energy, sealed product, jumbo cards and World Championship deck copies are left out. A longer name wins, so a Porygon-Z card isn't counted for Porygon. Prices are TCGplayer **market** price (recent sales, near mint, raw), or the lowest listing when there haven't been sales.

---

## Where the data comes from

`js/data.js` is generated by `tools/build-data.py` from:

- **Pokedex_Binder_Checklist.xlsx, Base Only tab:** the 1,025 slots, what you own (for the one-time import), and the Card Set / Notes column. That column gives Sword & Shield-era-onward sets for Pokémon that aren't in the difficulty sheet.
- **Pokedex_Hardest_To_Find_Missing_All_Sets, Hardest To Find tab:** rank, difficulty, sets from every era, and full-art and illustration cards. It covers the 443 Pokémon you were missing when it was made, which includes all 393 you still need.
- **[PokeAPI](https://github.com/PokeAPI/pokeapi):** types and generations, for colors and filters.

Your progress is **not** in this repo. It's in `dex-binder-import.json`, which you import once, and then lives in your account.

### Updating the data later

New sets, or a refreshed hardest-to-find sheet? Download both as .xlsx, then:

```bash
pip install openpyxl
# put types.csv, pokemon_types.csv, pokemon_species.csv and pokemon_species_names.csv
# from https://github.com/PokeAPI/pokeapi/tree/master/data/v2/csv in a folder, then:
python3 tools/build-data.py Pokedex_Binder_Checklist.xlsx Pokedex_Hardest_To_Find.xlsx path/to/csv-folder js/
```

That rewrites `js/data.js` and also writes `js/import.json`. Delete that file, or don't upload it, if you don't want your progress public. Progress in the app is kept, because slots are keyed by Dex number and name. Then **bump `VERSION` in `sw.js`** and upload the changed files.

## Making changes

- **Other files:** `js/app.js` holds the screens, `css/app.css` the look, and the print layout is the `@media print` block at the bottom of the CSS.
- **Prices by hand:** `node tools/build-prices.mjs data/prices.json` (Node 20+) does what the nightly Action does.
- **After any change,** bump `VERSION` in `sw.js` so phones pick up the new version.
- **Testing on your computer:** run `python3 -m http.server 8000`. Setting `FIREBASE_CONFIG = null` in `js/config.js` gives local mode, with no sign-in.
- **Security tests:** run `npm install && npm run test:rules`. It needs Node.js and Java, and runs against a local copy of Firebase.

## Notes and limits

- **Printing:** print at **100% / Actual size**, not "Fit to page", or the cards won't be 2.5 × 3.5 in. It's easiest from a computer. On iPhone, use **Share > Print** or save as a PDF.
- **Prices are a guide, not an appraisal.** Market price is near mint and before shipping; condition, version and seller fees move real prices. Cheap commons often sell in bulk for less. Graded prices aren't included (PriceCharting's API is paid and can't be called from a public site without exposing its key, so the app links out to it instead).
- **Card pictures need a connection** the first time you open a Pokémon. Small pictures are then kept on the phone, so picked cards show in your binder offline. TCGdex includes promos and special sets, so you may see more cards than the set count in your difficulty sheet (which leaves promos out).
- **Placeholders are text only:** no official artwork, so they're quick to print and easy on ink.
- **Same person on two devices at the same moment:** the later save wins.
- **Megas, forms and V cards** aren't binder slots any more. If you imported the earlier file, those entries stay in your account but aren't shown.
- **Difficulty is a snapshot** from your sheet. New sets can make a Pokémon easier, so rebuild the data occasionally.
