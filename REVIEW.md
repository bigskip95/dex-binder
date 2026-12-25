# Dex Binder: outside review

Reviewed 25 December 2026. Line numbers refer to the files as supplied (the baseline commit on `main`).

- **Safe to apply** items are done on the `review-cleanup` branch.
- **Needs my decision** items are not touched.
- **Reproduced** means I ran the original code and saw it happen. **By reading** means I didn't run it.

## Verdict

The app is well suited to a family tool. Firestore rules are sound, there's no leaked secret, escaping is nearly complete, and the "refuse to publish broken prices" idea is right. The weak spot is saving: the app stores the whole binder as one document and overwrites all of it on every change, with no history. Most of the serious findings come from that.

## Decide these first

1. **D1** A device left open can erase cards added on another device.
2. **D2** On a weak signal the app can take about 40 seconds to open.
3. **D3** GitHub's docs say the nightly price commit does not republish the site.
4. **D4** The price checks can pass while most of the data is missing.
5. **D5** Two repos can each deploy Firestore rules to the same project.

---

## Critical

### S1. Signing out during a price update could replace the saved binder with a few empty entries
**Safe to apply (done). Reproduced: 8 cards on the server became 3 entries with no "have" flag.**
`js/app.js:81-86, 341-361, 866, 880-884`

- **What goes wrong:** Tap "Update prices", sign out while it runs, sign back in, and switch apps while "Loading" shows. The leftover update marks the empty in-memory binder as changed. `store` is set before `store.load()` finishes, so the app-switch save writes that near-empty binder over the real one.
- **Fix:** Nothing is saved until the account's binder has loaded. Work started in one session can't write into the next.

### D1. A device left open overwrites everything another device saved
**Needs my decision. Reproduced.**
`js/backend.js:93-96`, `js/app.js:82-86, 330-340`

- **What goes wrong:** The phone has the app open. On a laptop you add Caterpie and Metapod. Back on the phone, you tap Ivysaur. The phone writes its old copy of the whole binder, and Caterpie and Metapod are gone from the server. No warning appears.
- **It's wider than the README says.** The README describes "two devices at the same moment". In fact the gap can be days, because iPhone home-screen apps are often resumed, not reloaded. You don't need to tap anything either: opening the Value tab refreshes the watchlist and saves the whole document.
- **Fix (recommended):** Save only the entries that changed (`updateDoc` with a field path per card, `deleteField` for removals) and listen for changes with `onSnapshot`. Both work offline. It needs a rebuild of `js/vendor/firebase.js` with four more exports: `updateDoc`, `deleteField`, `FieldPath`, `onSnapshot`. No rules change.
- **Safety net:** Once a day, before the first save, copy the binder to `users/{uid}/binder/backup-<weekday>`. Existing rules already allow it. Today there is no way back from a bad save except a manual export.

## High

### S2. The last change before signing out was lost
**Safe to apply (done). Reproduced.** `js/app.js:792, 866`

- **What goes wrong:** Mark Ivysaur, sign out within about half a second. The save ran after sign-out, so the server refused it.
- **Fix:** Sign out saves first, then waits up to 2.5 seconds for the server.

### S3. Script injection through TCGdex's set count
**Safe to apply (done). Reproduced: a fake API response ran script in the page.** `js/app.js:547`, `js/cards.js:127`

- **What goes wrong:** `d.official` went into the card close-up without `esc()`. If TCGdex were compromised or returned bad data, script would run in a signed-in session and could read or change that person's binder and workouts.
- **Fix:** Escaped, and converted to a number when stored. I checked every other `innerHTML` value. This was the only third-party one missing. Set names from `data.js` and the count from `prices.json` were also unescaped; both are your own files, and they're escaped now too.

### D2. About 40 seconds to open when there's signal but no data
**Needs my decision. Reproduced: 41 seconds with connections that never answer.** `js/backend.js:22, 60-71, 92`

- **What goes wrong:** This is the typical card-show hall. The phone shows bars, so the app doesn't count as offline. Firebase Auth waits up to 30 seconds to re-check the user, then Firestore waits about 10 more before using its saved copy. Real iPhones may wait longer: `getAuth()` also loads a Google sign-in frame there first, for pop-up sign-in the app doesn't use. True airplane mode is much quicker.
- **Fix, step 1 (small):** Use `initializeAuth` with IndexedDB persistence and no pop-up support. This skips the Google frame and shrinks the bundle.
- **Fix, step 2 (real fix):** Keep a local copy of the last binder and show it right away, read-only until sign-in is confirmed.

### D3. The nightly price commit may not republish the site
**Needs my decision. From GitHub's docs; I couldn't see your repo.** `.github/workflows/prices.yml:29-36`

- **What goes wrong:** GitHub says commits pushed by a workflow using `GITHUB_TOKEN` [do not trigger a Pages build](https://docs.github.com/en/actions/concepts/security/github_token). If so, `data/prices.json` changes in the repo every night, but the live site keeps old prices until you push something yourself.
- **Check:** In the Actions tab, look for a "pages build and deployment" run right after each "Update prices" run. Or see whether "Updated … ago" on the Need tab stays under a day.
- **Fix if it's missing:** Add `pages: write` to the workflow and a last step that requests a Pages build through GitHub's API.

### D4. A bad night can still publish bad prices
**Needs my decision. Reproduced with made-up data.** `tools/build-prices.mjs:47-57, 90-91`

- **What goes wrong:** The checks only count failed downloads and Pokémon with any price. In my test, 119 of 120 sets came back empty and every price was a 1-cent low listing. The script reported no failures and all 1,025 Pokémon priced, so it would have been published.
- **Fix:** Count an empty product or price list as a failure. Compare with yesterday's file and refuse if the total cost moves by more than about 40%, or if the number of matched cards drops by more than 10%. Mark prices that come from a listing, not from sales (the script works this out in `market` but never writes it).
- **What already works:** Download errors, too few sets, and hangs all fail safely and keep yesterday's file.

### D5. Two repos can deploy rules to one Firebase project
**Needs my decision. By reading.** `firestore.rules`, `firebase.json`

- **What goes wrong:** Deploying rules replaces all of them. If the Workout Tracker repo has an older copy, deploying from there silently undoes changes made here, and the reverse.
- **Fix:** Pick one repo to own the rules. Remove the file from the other, or leave a note there.

### S4. Prices disappeared offline after every app update
**Safe to apply (done). Reproduced.** `sw.js:12, 39`

- **What goes wrong:** `prices.json` was stored in the versioned cache. Bump VERSION, open the app at home, go to the show, and Card show has no prices.
- **Fix:** Prices have their own cache, and existing prices are carried over from v8.

## Medium

| # | Where | What went wrong | Fix | Status |
|---|---|---|---|---|
| S5 | `sw.js:10` | A new version was installed through the browser's 10-minute cache, so it could store old files. Old and new modules together can stop the app starting. Reproduced. | Install straight from the server. | Safe (done) |
| S6 | `sw.js:39-40` | If GitHub Pages returned a 503, you got the error page even with a saved copy. Reproduced. | Use the saved copy. | Safe (done) |
| S7 | `js/app.js:401, 727` | Closing any Pokémon jumped to the top of the page, cleared the Card show search and folded open groups. Reproduced: scroll went from 5485 to 0. | Redraw only if something changed; keep position. | Safe (done) |
| S8 | `js/app.js:560, 572` | Picking or watching a card with no signal recorded it as "price checked", so Update prices skipped it for a day. Reproduced. | Record the real price time, or none. | Safe (done) |
| S9 | `js/app.js:466` | A price that failed to load showed "no price" until the app restarted. Reproduced. | Shows "couldn't load" and retries when you reopen the Pokémon. | Safe (done) |
| S10 | `js/cards.js:93-103` | Searching `TG12/TG30`, `GG35/GG70` or `#12` found nothing. Reproduced for TG and #. | Check the card number only for subset counts; ignore `#`. | Safe (done) |
| S11 | `js/cards.js:52-63` | Offline, a card list older than 30 days was refused even though it was saved. Empty or half-failed answers were kept for 30 days. First part reproduced. | Fall back to the old list; don't store bad answers. | Safe (done) |
| S12 | `js/app.js:746-762` | Notes shared one timer with card search. Type a note, then search at once, and the note was lost. A quick toggle also put the old note back. Reproduced. | Separate timers; notes are saved on app switch, redraw and sign-out. | Safe (done) |
| S13 | `js/app.js:462-469` | Paging quickly through Pokémon stacked up requests to TCGdex: 13 at once in my test. | At most 6 at once; skip lookups for Pokémon you've left. | Safe (done) |
| S14 | `tools/build-prices.mjs:99` | `npm run prices` did nothing, with no error, on Windows or from a path with spaces. Path with spaces reproduced; Windows by reading. | Compare proper file URLs. | Safe (done) |
| D6 | `js/cards.js:10` | Card lists are kept 30 days with no refresh button. When a new set comes out, you can't find or pick its cards for up to a month. | Keep lists 7 days, or add "Refresh". I'd do 7 days. | Needs my decision |
| D7 | `js/app.js:581` | On a watched card, tapping another version to look at its price resets "price when starred" and its date. The history is lost with no warning. | Don't change the watch unless you ask it to. | Needs my decision |
| D8 | `tools/build-prices.mjs:46, 87` | tcgcsv [asks for](https://tcgcsv.com/docs) a 100 ms pause between requests, a check of `last-updated.txt` first, and a User-Agent like `App/1.0.0`. The script does none of these. Going too fast gets the address throttled for 10 minutes. About 450 requests a day is far under their 10,000 limit. | Add the pause, the check and a versioned name. | Needs my decision |
| D9 | `sw.js:35-46` | Each file independently picks network or saved copy after 3 seconds. On a poor signal just after an update, new `app.js` can load with old `cards.js`. | Serve site files from the versioned cache, and switch versions as a whole. Updates then show on the next open. | Needs my decision |
| D10 | `index.html` | There's no Content Security Policy, so one missed `esc()` is all it takes (see S3). | Add a policy allowing only this site, Firebase and TCGdex. Test on the phone, and do D2 step 1 first. | Needs my decision |
| D11 | `js/app.js:396-397, 386` | On iPhone, `print()` may return before the page is drawn, and the sheets are cleared right after. "Use Share › Print" also doesn't exist in a home-screen app. I can't test this without an iPhone. | Try the Print button on your phone. If it's blank, clear the sheets later. Reword the hint. | Needs my decision |

## Low

| # | Where | Finding | Status |
|---|---|---|---|
| S15 | `js/app.js:351, 360` | Update prices could say "Updated -3". Reproduced. | Safe (done) |
| S16 | `js/app.js:400` | Quick add moved the cursor out of its own number box. Reproduced. | Safe (done) |
| S17 | `js/app.js:678-679` | Print range: typing 1, a pause, then 2 gave 21. Reproduced. | Safe (done) |
| S18 | `js/app.js:390-397` | Printing from the browser menu gave a blank page. Reproduced. | Safe (done) |
| S19 | `js/app.js:650-655` | The CSV had no UTF-8 mark, so Excel can garble é, ♀ and ♂. | Safe (done) |
| S20 | `css/app.css:205` | `90vh` can push the × off the top in a Safari tab, and scrolling could move the page behind. Not a problem from the home screen. By reading. | Safe (done) |
| S21 | `js/cards.js:19-22` | When storage filled up, every cached card was dropped. Now only the older half goes first. | Safe (done) |
| S22 | `sw.js:22` | With storage full, a picture that had downloaded still showed as broken. By reading. | Safe (done) |
| S23 | `tools/build-data.py:28-34, 117-123` | No UTF-8 setting, which can break on Windows. The script also writes your progress to `js/import.json` in a public repo; that file is now ignored by git. **Drag-and-drop uploads don't follow `.gitignore`.** | Safe (done) |
| S24 | `js/backend.js:47, 101-126`, `js/util.js`, `js/app.js:450` | Dead code from the Workout Tracker. | Safe (done) |
| D12 | `css/app.css:117-124` | Contrast is too low in places. "Very hard" on the dark theme's difficulty box is 2.2:1, and white on the Electric type color is 2.2:1. The target for small text is 4.5:1. | Needs my decision (changes your colors) |
| D13 | `index.html:33-53` | VoiceOver can move behind an open sheet. The tab bar also announces itself as tabs without behaving that way. Fix: make the page behind `inert`, and use plain navigation buttons. | Needs my decision |
| D14 | `js/app.js:159-163, 583-594` | Search and Quick add replace the box you're typing in. That can make the iPhone keyboard flicker. Update only the results instead. | Needs my decision (test on phone) |
| D15 | `js/app.js:695-699` | Tapping a circle in the Dex list doesn't update the "/ 1025" count until you leave the tab. | Needs my decision |
| D16 | `sw.js:24` | The picture cache drops the oldest 200 of 1,500, which can include your own binder's cards. | Needs my decision |
| D17 | `js/app.js:637, 646` | Import says it "keeps everything else", but it also changes pockets per page. It also skips old Mega and form entries, so a restore isn't complete. | Needs my decision |
| D18 | `js/app.js:645, 301` | Import checks card entries but not watchlist entries. A hand-edited file with a numeric date would break the Value tab until fixed. By reading. | Needs my decision |
| D19 | `js/names.js:7`, `js/app.js:29` | Two nearly identical name-cleaning functions. Merge them the next time you're in there. | Needs my decision |

## By area

**Rules and access.** Good. A member can reach only their own `users/{uid}` data, plus read the family list, which means members see each other's emails. Outsiders and unverified accounts get nothing. All 24 tests pass. Worth adding: signed-out and unverified access to the binder document, and listing a collection. The comment at `firestore.rules:4` still says to replace a placeholder that's already replaced.

**Secrets.** None found. The Firebase config is fine where it is. One thing to know: every project under your `github.io` address shares browser storage. On a computer, anything else you publish there could read this app's sign-in.

**API volume.** Reasonable for one family. Opening a Pokémon costs one list request plus up to 12 price requests. "Cheapest" looks up every card of that Pokémon, which can be a lot for Pikachu, but it's cached for 12 hours. TCGdex [has no published hard limit](https://tcgdex.dev/faq) and asks people to cache.

**The Action.** `contents: write` is the least it needs, and it has no outside dependencies. Every file has a new timestamp, so it commits every night even when no price changed. That's harmless.

**Size of saves.** A fully picked binder is about 180 KB, and all of it is sent on every change. It fits Firestore's 1 MB limit. D1 fixes the waste too.

**Overbuilt or underbuilt.** The price tracking (Cardmarket trends, versions, watchlist) is generous for a family app, but it works. Saving is underbuilt: no merge, no history. `js/app.js` at 923 lines is long but orderly. I'd split out the sign-in screen and the card close-up when you next change them, not as a project of its own.

**README corrections** (not made): the two-devices note understates D1; "each run that changes prices" is really every run; and "Pages republishes" depends on D3.

## What was tested

| Check | Result |
|---|---|
| `node --check` on every JS file | Pass |
| Rules tests (Java and Firestore emulator) | 24 of 24 pass |
| Local-mode browser checks, original vs. branch | 8 of 27 pass before, 27 of 27 after |
| Sign-in and sync checks on Auth and Firestore emulators | 2 of 7 pass before, 5 of 7 after. The other two are D1 and D2. |
| Service worker checks | 2 of 5 pass before, 5 of 5 after |
| v8 to v9 update, then offline | Data and prices kept |
| Every tab, sheet, close-up, Quick add, import, print | Clicked through in Chromium at 390 × 844, light and dark |
| `tools/build-prices.mjs` | Same prices as the original, against a **fake** tcgcsv server |

One update test stalled once when I cut the connection in the middle of an update. It didn't happen again in 16 tries aimed at that moment on each version. The old and new versions behaved the same.

**Not tested:** a real iPhone or Safari; the live TCGdex and tcgcsv services (blocked here, so card data was made up); your live site, repo or Firebase project; `build-data.py` beyond a syntax check, because it needs your spreadsheets.

---

## Follow-up: 25 December 2026

Decisions taken and built on top of `review-cleanup`. Service worker is now **v10**.

| # | Decision | What changed |
|---|---|---|
| D1 | Do it | Saves send only the cards and watchlist entries that changed (`updateDoc` with a field path per entry, `deleteField` for removals). The app listens with `onSnapshot`, so other devices' changes arrive live; edits not yet sent win over incoming ones. A daily copy goes to `binder/backup-<weekday>` (the earliest of the day is kept), with a list and Restore under Settings > Daily backups. `js/vendor/firebase.js` rebuilt with the extra exports. No rules change. |
| D2 | Do it | `initializeAuth` with IndexedDB persistence and no pop-up resolver. The binder loads from the device cache first. Membership waits at most 2.5 s when this phone has seen the account before. Step 2 too: the app opens from a local copy of the last binder at once ("Connecting…"), keeps edits made meanwhile and sends them once sign-in is confirmed. Sign-out deletes the copy. Measured: 30.6 s down to 0.1 s with connections that never answer. |
| D3 | Do it | Workflow requests a Pages build after committing (`pages: write`). A refusal only logs a warning; the prices are already committed. |
| D4 | Do it | An empty product or price list counts as a failed set. Compared with the last good file, the run refuses if the total of the cheapest prices moves more than 40% or matched cards drop more than 10% (`FORCE=1` overrides). Listing-only prices carry a flag and show with `*` in Card show. Checked against today's real tcgcsv data: 5 of 219 sets are legitimately empty, under the 10% limit. |
| D5 | Note | README now says to deploy rules from one repo only. This repo's rules match the Workout Tracker's apart from comments. |
| D6 | Do it | Card lists kept 7 days instead of 30. |
| D7 | Do it | Looking at another version of a watched card no longer resets its starting price. |
| D8 | Do it | One request at a time with a 150 ms gap, `last-updated.txt` checked first (no run, no commit when unchanged), User-Agent `SkipperDex/1.1.0 (…)`. |
| D12 | Do it | Tier colors darkened to at least 5.5:1 with white text; type badges pick black or white text by contrast; the difficulty box text is lightened in dark mode. |
| D13 | Do it | The page behind an open sheet or close-up is `inert`. The tab bar is plain navigation with `aria-current`. |
| D15 | Do it | The progress count updates as soon as you tap a circle. |
| D17, D18 | Do it | Import keeps Mega and form entries (not shown, as before), validates every card and watchlist field, and its description mentions the pockets-per-page setting. |
| D9, D10, D11, D14, D16, D19 | Not yet | Still open. |

Also in this round, at Steven's request: renamed to **Skipper-Dex** with a black and red theme (the icon keeps its card-and-bolt design, recolored), and US-only prices: Cardmarket's euro prices are gone, the close-up shows TCGplayer Sold / Low / Mid, and watched cards keep one price a day to build a US 7-day and 30-day trend.

Tests: rules 30 of 30 (6 new: per-entry updates, backups, signed-out and unverified reads). Emulator end-to-end with three devices: live sync, a device left open, offline edits on one device while another edits, backups and restore, and opening with a hanging network. Price job against a fake tcgcsv: normal run, unchanged source, collapsed prices, empty sets, and `FORCE=1`. Local-mode browser checks at iPhone 13 and SE, light and dark.
