# Character Forge · Part 1

Creation and editing share a single view inside the existing website header. My Characters and Campaign Forge keep their own gallery layout. The left rail gives the current step out of ten and its position as a percentage. Check marks record completion separately. Choosing a family opens its races. A valid individual race unlocks navigation to the other pages. Review checks the existing requirements again before save.

## Using the Forge

- Search by family or race. Previous returns from a race to its family list. Choosing another family clears the old race and its bonuses.
- Select with a click, tap, Enter or Space. The information button opens the Compendium entry. Escape closes it and restores focus. The footer also links to the selected race details below the cards.
- Wider screens have independently scrollable panels. At 1100 CSS pixels and below the navigation and preview expand above the current step. The footer stays in reach. Expansion choices survive redraws.
- Save Draft stores changes on this device for the current account. Exit saves before returning to My Characters. Open Forge a Character to resume a new draft, or Edit on the same character to resume an edit. A newer saved character revision supersedes an old edit. Start over asks before clearing a new draft. A failed storage write reports the failure and keeps the editor open.
- Only the review action calls the existing character save and campaign linking path. The preview reads the draft and saved sheet without making grants or writing data. Editing keeps earned characteristic values, resource balances, ranks, techniques, affinities, talents, belongings, currency and links. Preview and final save use the same characteristic and resource helpers.

## Compendium coverage

At review time the catalogue contains 201 playable races. Grouping ignores size and uses the most specific authored family. Ten entries have only a size category. The **Family unavailable** group keeps them selectable alongside the 32 named families. It is a display label and adds no lore or mechanics. Sixteen races have portrait assets. Other cards use the existing Asteria illustration and an initial. Missing structured traits, languages, automatic skills and wealth are identified as unavailable.

## Original Part 1 scope

For the current eleven stages see [Magic Elements](character-forge-magic-elements.md) and [Starting skills](character-forge-stage-6.md).

Patron, when applicable, and Magic remain accessible within Class & Multiclass. The current four-skill selection and magic affinity rules continue to apply. Languages & Beliefs shows recorded information. Part 2 covers changes to grants, class progression, skill counts and rolls, starting wealth, languages, the shop, campaign joining and cross-device drafts. This change does not modify Firebase permissions or deployment settings.

## Verification

Run `npm test`, `npm run lint`, `npm run audit:production`, `npm run release:check`, `npm run content:check`, `npm run build` and `npm run test:firebase`. The ownership suite includes `scripts/character-forge-three-panel.test.mjs`. Its tests exercise real selection, validation, preview and save handlers with a test account and isolated storage.

With Playwright and Chromium available, run the following from the repository root. The browser checks use loopback fixtures. Set `PLAYWRIGHT_EXECUTABLE_PATH` if using a separate Chromium binary and `FORGE_SCREENSHOT_DIR` to choose the output directory.

```sh
node scripts/test-character-creator-browser.cjs 8217
node scripts/test-forge-browser.cjs 8218
node scripts/test-startup-browser.cjs 8219
```

The creator test records family and race views at 360×800, 390×844, 844×390, 768×1024, 1024×768, 1366×768, 1440×1000 and 1920×1080. It checks geometry, keyboard and touch, invalid transitions, the details window, and the updated preview. The 360px and 1440px journeys also cover every stage, a reload, final creation and a level 17 edit. These are browser emulations. They do not require live characters or a Firebase deployment.
