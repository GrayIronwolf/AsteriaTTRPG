# Stage 9 · Languages & Beliefs

Stage 9 shares the character draft, the right-hand preview and the Review & Forge screen. Saving a draft writes to the current browser and account. The final character save uses the authenticated Firebase transaction. Drafts do not sync between devices.

## Language data

The Forge reads `metadata.languages` from the public race catalogue. The importer preserves some multiple grants as a single string, so the shared model splits a spaced dash, keeps hyphens inside names, and removes duplicate identifiers. For example, the Flowborn Undien's two grants are Common and Aquatic. The additional slot can remain empty irrespective of Intelligence. Choosing another language replaces that slot. If a race change makes it automatic the slot clears.

At implementation time, 13 of 201 race entries publish grants. The other 188 show a missing-data notice and contribute no automatic languages. An empty list allows creation to continue. An invalid identifier blocks creation until resolved. Ice Elf has an empty field in `content/races/ice-elf/index.md`. The two source notes disagree on the third language. Neither list has been promoted into the site catalogue.

The additional choices combine the public racial vocabulary with the enabled Dragmirian entry from the Asteria language register (version 1.0.0). The interface uses decorative symbols. They do not define an alphabet or proficiency. New published racial languages appear from the catalogue. Standalone packs need a public enabled entry in the shared model.

## Persistence and permissions

- The server resolves the race and optional identifier again when finalising the existing Forge transaction. The private creation record binds `startingLanguages` (racial identifiers and one optional additional identifier) and `languages` (the initial known list) to that build. Firestore compares both lists before accepting the character. Changing a draft or fabricating an additional array cannot bypass the check.
- Existing characters show their recorded languages as read-only. The starting allowance is never reapplied. The editor leaves learned languages, progress, prior grants, affinity history and gameplay fields untouched. Gameplay and authorised GM grants remain separate from creation.
- Ordinary worship uses the narrative `backstory.worship` field. A deity selection starts as Worshipper. Devotee changes the narrative commitment. Clearing affiliation leaves every Stage 2 class assignment intact. The same public Theology groups, emblems, portraits, detail dialog and class patron records support both stages.
- The six text fields use the existing biography and its established mirrors. Ideals is shared with Origin & Background. Review displays the values as escaped text.

## Verification

Run `npm run build`, `npm run lint`, `npm test` and `npm run test:firebase`. With Playwright and Chromium installed, run `node scripts/test-character-languages-browser.cjs 8693` and `node scripts/test-character-creator-browser.cjs 8694` against the built bundle. Set `FORGE_SCREENSHOT_DIR` to keep the screenshots and measurements. The browser tests use a local fixture account. The emulator suite exercises the real server action and Firestore permissions separately.

The website, updated `asteriaAction` and Firestore rules need coordinated release. No data migration is required.
