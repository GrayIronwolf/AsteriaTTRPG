# Character Forge · Magic Elements

Stage 6 follows Characteristics. [Skills](character-forge-stage-6.md) is Stage 7 and Skill & Magic Affinity is Stage 8. Divine Patronage stays inside Class & Multiclass. Review & Forge is Stage 11. Existing device drafts reopen by tab name or the old position, including the optional Patron screen. An incomplete prerequisite takes the player to the first required correction.

## Choosing elements

Choose a card with a click, tap, Enter or Space. Its information button opens the description and associations without changing access. Use the same card or its summary slot to remove an optional choice. The gold edge indicates class selection. A racial grant has its own label and counter. The Forge grants no spells, talents or powers through these controls.

The browser and the Firestore rules compiler use the same nineteen records and class tables in `js/asteria-magic-data.js`. The eighteen existing illustrations are packed by `node scripts/build-forge-emblems.cjs` with ImageMagick. Abyssal uses its own SVG. Run `npm run content:build` after changing Compendium rules and `npm run content:check` to check generated data.

- Druid, Bloodhunter, Primal and Reaper reserve Earth, Blood, Chaos and Death respectively. Ordinary racial access never fills a free choice. When the same element is mandatory and innate, the class still reserves its required slot. The sheet has one affinity record with both sources.
- Explicit racial grants and the existing Undien and Pixie rules supply innate access. A descriptive association alone supplies no element. Fixed percentages take precedence over rolling, including a recorded zero for an opposite element. An Ice Elf has no automatic Water grant in this catalogue.
- Each religious class links one selected class element to its confirmed patron. The current catalogue gives divine associations but no exclusive allowed lists. An association is guidance. Explicit allowed or required element lists constrain the choices if supplied. Two classes may link the same element. Replacing a deity clears its link. Old single links migrate only to the first applicable class. The first link remains readable by older consumers.
- Mancer designates one class choice for advantage. Stage 8 keeps the higher of two D100 results for that choice and the lower for each other class choice. Racial-only access uses the ordinary magic rule. Fixed and historical results remain locked. Stage 6 rolls no dice. Magic retains its own affinity table.

## Saving and release

The final save validates the selection again. A new character, its existing wealth and skill records, and the two new receipts at `forgeGrants/magic` and `forgeGrants/magicAffinities` commit in one atomic operation. Separate receipts keep rule evaluation within Firestore limits. The rules verify class quotas, required elements, race, patron links, Mancer settings, affinity keys, percentage bounds, fixed values and matching sheet fields. The existing character path preserves saved access, spells and historical results without issuing receipts retroactively.

Coordinate the website and Firestore rules release. The previous rules cannot accept the new receipt writes, and an older client cannot satisfy the new creation checks. There are no deployment workflow changes. Running the browser tests or emulators does not deploy these files.

## Verification

- `node --test scripts/character-forge-magic.test.mjs` covers the full catalogue, class pairs, racial changes, patron links, Mancer, migration and editing.
- `npm run test:firebase` exercises actual transactional saves and rejected writes against the local emulators.
- `node scripts/test-character-magic-browser.cjs 8680` uses a local browser fixture, including keyboard and touch selection, reload, previously recorded characteristics, navigation, layout measurements and screenshots. Set `FORGE_SCREENSHOT_DIR` to choose an output directory.
