# Character Forge Stage 5

The Characteristics screen uses the existing ten-stage Forge. It records nine base rolls, applies the documented racial modifiers and limits, and shows the values used at review and on the saved sheet. The milestone strip reports thresholds reached by each characteristic. It never awards a feat or spends points.

## Source of the rules

- The shared model in `src/state/forgeCharacteristics.mjs` prefers a published individual roll, modifier and cap. The catalogue currently has 16 races with explicit roll tables. Another 60 use an explicit size with a formula in the existing size table. The other 125 have no supported roll formula. Their cards keep the previous manual range of zero to the configured cap, normally 100. A missing formula is labelled unavailable. Family names do not imply a size. The preview applies only documented modifiers.
- A cap such as “Tier 3” means the upper bound of Tier III, which is 79. The live dashboard, combat and progression code agree on thresholds of 0, 20, 40, 60, 80 and 100. Tier V begins at 100 and the existing creation ceiling is 100. The legacy combat fallback previously stopped at +4. It now reads the progression helper, including +5 at 100.
- HP, SP and MP use the existing maximum calculator with Constitution, Endurance and Wisdom. New characters start with 10 plus ten times the governing score. Editing a saved sheet preserves its existing values, including a current resource of zero, resource modifiers, earned progression and historical rolls. A missing historical base stays unavailable in the cards.
- The same catalogue compiler generates the Firestore profiles. Run `npm run content:build` after changing race data. The required atomic character and starting grant writes check the roll sources, integer ranges, formulas, race identity, modifiers, caps, totals, matching nested values and starting resources. The grant write checks the numeric profile within its own rules evaluation budget. The history map is immutable on client edits. Older sheets can still be edited without adding rolls.

## Dice and drafts

Digital rolls use the existing signed-in `asteriaAdvancedDice` callable. The draft stores the request ID before the call. A retry reuses it, and the service deduplicates it while it remains in the private dice history. The Forge validates the faces, label, formula and total, then locks the result. The optional 3D tray replays the record. Reduced motion keeps the numeric breakdown. The creation rules validate the allowed values for both sources. They do not attest physical dice or cross-check an old digital record against a private journal that can be cleared.

Navigation and page reloads preserve local drafts. Changing race keeps rolls for the same dice and remembers incompatible results by formula for a return visit. Earlier drafts contain prefilled tens that cannot be distinguished from player input. Their numbers remain visible and require confirmation through entry or a roll. No saved character requires this confirmation.

## Verification and release

- Run `npm run build`, `npm run content:check`, `npm run lint`, `npm test` and `npm run test:firebase`. The emulator uses the demo project. The integration tests exercise all generated profiles, including dual religious classes with nine digital results, and invalid direct writes.
- With Chromium and Playwright available, run `node scripts/test-character-origin-browser.cjs 8654` and `node scripts/test-character-creator-browser.cjs 8653`. Set `PLAYWRIGHT_EXECUTABLE_PATH` and `FORGE_SCREENSHOT_DIR` as needed. These scripts use a loopback fixture and synthetic accounts.
- This change builds on the checks repaired in PR #440. No workflow or runtime deployment is included. Rules enforcement in a hosted environment requires a separately authorised release of `firestore.rules`. The current deployment workflow restricts that operation to the production branch. No new callable is introduced.
