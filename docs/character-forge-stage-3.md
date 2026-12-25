# Character Forge · Identity & Appearance

Stage 3 builds on the three-panel Forge and the class and patron controls in #437. Open **My Characters → Edit** to change an existing character. A non-blank name is required. The other identity and appearance fields are optional. Age, measurements and randomisation have no effect on character rules.

## Catalogue and compatibility

The appearance adapter reads the public Racial Features lists, structured family defaults, individual overrides, image records and lifespan text. It hides unavailable features, lists metric ranges with optional imperial conversions and keeps unknown references marked unavailable. Family cosmetics reuse the existing Forge categories. Palette shades are visual approximations of authored names. New metadata can supply `familyAppearance` and `appearance` with `heightRange`, `weightRange`, `lifespan`, colour arrays, style lists, presence flags or `specialFeatures` lists. The same adapter drives rendering, compatibility checks and randomisation.

Changing race removes incompatible features and obsolete race artwork. Personal uploads, identity and compatible custom descriptions remain. Randomisation never edits the portrait, identity, progression or equipment. The preview shows descriptive changes as text. Static images stay unchanged.

## Saving and media

The existing signed-in draft slot is local to the current browser and account. Profile-only edits check the saved revision and send only identity and appearance fields to the character transaction. The owner, linked campaigns, abilities, earned ranks, resource pools and inventory remain on the existing record. Version 2 Forge writes require a non-blank name under the Firestore rules.

PNG, JPEG and WebP inputs must match their signatures, decode and stay within 8 MiB and 40 megapixels. The browser re-encodes the image at up to 1,600 pixels on the longest side. The existing Firebase Storage gallery path uses the current UID, a checked character ID or a unique draft key, and a unique filename. A replacement must upload and decode before the selection changes. Crop and zoom are stored as percentages alongside the image reference. No image bytes go into the character document. Previous uploads and abandoned draft objects are retained. The Forge never deletes a shared or previously selected file.

## Verification and release

- Run `npm run lint`, `npm run content:check`, `npm run build` and `npm test`.
- Run `npm run test:firebase` against the demo emulators. The tests exercise the real save transaction, upload function and access rules.
- With Playwright and Chromium available, run `node scripts/test-character-identity-browser.cjs 8260`. Set `FORGE_SCREENSHOT_DIR` for PNGs and geometry measurements. Browser tests use the loopback account fixture and simulate the upload service boundary, including interruption and retry.
- The gallery, shared creator and startup browser scripts cover existing navigation and responsive behaviour. No live account or production service is required for these tests.

Review #437 first. The site assets and Firestore rules need a separately authorised release. This change does not require a Storage rules change.
