# Character Forge · Review & Forge

Stage 11 shows the same draft, catalogue and derived results as the previous ten stages. Expand a summary for the full selection or use Edit to return to a stage. Return to Review is available after an edit. If a changed prerequisite affects another stage, the validation panel identifies the first dependency to resolve. Existing dice stay reserved under the same character ID.

## Save and recover

- The backstory uses the existing biography. Family, history and beliefs are references. The editor, ordinary worship and additional language are optional.
- While editing, the browser keeps the device recovery copy. Save Draft and Exit also try to write an owner-only account copy. A device-only message means the player should keep that device copy until an account save succeeds.
- My Characters displays the unfinished new draft separately from playable characters. An established character uses a separate edit slot. Another device can resume the last account save. If copies conflict, the player chooses which to keep. A stale account revision cannot silently overwrite a newer one.
- Confirm & Forge uses the draft's stable ID. The authenticated `asteriaAction` resolves the build, grants, affinity records, starting order, race, identity and background. Firestore verifies the submitted values against that record and the existing creation rules. The character, owner index, grant receipts and removal of the matching account draft commit together.
- A lost response can be retried with the same ID. Reopen My Characters to check for an already committed character. An existing starting grant prevents replay. Failed writes leave the device draft available and do not publish a playable character.
- The success dialog opens the saved dashboard, the gallery or the existing campaign invitation form. A campaign link is attempted only after the personal save succeeds. Existing authorised memberships use the campaign link transaction. Campaigns on membership schema 2 retain their existing feature flag and request approval checks. A pending or unsuccessful request is reported separately from character creation.
- Wealthy and Upper Class offers stay locked through creation. Joining a campaign does not approve wealth. An authorised GM can resolve the existing request once.
- Save Character on an established character writes identity and any edited biography over the current sheet, with a progression revision check. Creation grants are never replayed.

## Verification

Run `npm test`, `npm run lint`, `npm run build` and `npm run test:firebase`. With Chromium available to Playwright, run `node scripts/test-character-creator-browser.cjs 8712` and `npm run test:forge-review-browser`. Use different `FORGE_SCREENSHOT_DIR` directories for the two browser suites. Run the Firebase suites separately so that their emulators can use the same local ports.

The creator suite exercises stage navigation from race selection through character editing. The review suite feeds an authenticated emulator transaction from the browser, checks the saved sheet and draft removal, and opens the player dashboard through private and campaign routes. It uses local test principals and a fixture for account chrome and live listeners. These tests do not contact the production project.

## Release dependencies

The site, `asteriaAction` and Firestore rules must be coordinated for release. A previous backend cannot validate the new reviewed identity. No production deployment or workflow change is part of this PR.

The [equipment catalogue notes](character-forge-equipment.md) list outstanding grants and unpriced class packs. The published races also have gaps in language and automatic skill definitions. Racial languages are taken only from published entries. Automatic skill grants and priced class packs are exercised with isolated fixtures until approved records are available. Test fixtures do not change character entitlements.
