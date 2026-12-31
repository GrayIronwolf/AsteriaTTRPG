# Character Forge · Stage 2

Class & Multiclass uses the eleven-stage creation shell. Select a primary card, then use **Add Second Class** or **Change** to choose the slot for the next card. Select an occupied slot to inspect its five talent tiers without changing classes. Use arrow keys, Home and End on the tier tabs. A talent name opens the complete Compendium entry.

**Choose Patron** opens a conditional panel inside Stage 2. Choose a pantheon, inspect a deity and confirm it for the named class. Unconfirmed choices remain in the account-specific device draft. Two religious classes can serve the same deity or different deities. The preview and Review show confirmed relationships only. Worship is separate from patronage.

**Continue** goes to Identity & Appearance once the class requirements are met. Select [Magic Elements](character-forge-magic-elements.md) at Stage 6 after Characteristics. Each religious class links a selected element to its own confirmed patron. An element grants no starting spell. Both classes use the same character level and the existing talent purchase checks.

## Data and artwork

- The Class Compendium supplies playable classes, symbols, colours, characteristics and talents. Theology supplies pantheons, courts and deities. Pantheon pages are excluded from the deity list.
- The art sheets in `assets/ui/forge/` are original illustrations for missing artwork. The veiled figures are symbolic placeholders. Compendium portraits and emblems take precedence. Missing lore is labelled unavailable. No combat or divine benefits are inferred from images or lore.
- Restrictions are enforced when explicitly designated. There are no authored conflicting patron pairs or approved exception records in the current catalogue. A local draft cannot approve a restricted deity. Changes following creation remain a GM matter.
- Drafts use this browser and account. They do not sync between devices.

## Persistence and release

New Forge sheets have `forgeClassVersion: 2`, one or two unique classes, Level 0 and empty talents and spells. Class snapshots contain authored metadata only. Existing sheets keep their original class and patron fields, including historical aliases and absent keys. There is no bulk rewrite or migration.

Firestore rules protect established class aliases and private patron records and validate the new Forge schema against the public catalogue. `npm run content:build` refreshes the generated class and deity lists in `firestore.rules`. `npm run content:check` checks that they match the source content. Catalogue additions affecting those lists require a corresponding rules release. The normal website build does not publish Firebase rules.

Deploy the reviewed Firestore rules separately through the authorised Firebase release process for server enforcement. No Functions or Storage changes are required.

## Verification

- `npm run test:ownership` runs the real selection, draft, preview and save handlers with the canonical catalogue.
- `npm run test:firebase` exercises private writes, existing characters, campaign ownership and the Level 0 to Level 1 purchase boundary in the demo emulators.
- After `npm run build`, run `node scripts/test-character-creator-browser.cjs 8217` with Playwright and Chromium. Set `FORGE_SCREENSHOT_DIR` to choose an output folder. The loopback fixture exercises eight viewports, keyboard and touch, page reload, class and deity windows, confirmation, navigation and editing.
