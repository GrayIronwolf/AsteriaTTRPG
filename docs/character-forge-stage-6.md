# Character Forge · Starting skills (Stage 7)

New characters choose six distinct public skills. The Forge uses the shared mastery cards, rank definitions, emblems and information window. A gold edge marks a choice independently of the earned rank. Click or tap once to toggle, use Space to toggle from the keyboard, or open Details with Enter, a double click or the Details button. The rank tabs support arrow keys, Home and End. The information window has no gameplay actions in the Forge.

## Catalogue and racial grants

The picker indexes the existing Skill Compendium. Search prioritises matching names, then descriptions. Category, search, page and choices persist in the owner's existing device draft. Older named picks resolve against the same index. Changes to race remove overlaps with automatic grants and leave the other picks intact.

At implementation time the catalogue contains 154 skills and 201 race entries. No race publishes an explicit automatic skill list. The Forge reports this gap. Recommendations, ordinary descriptive traits and the example selections in the artwork confer no skills.

For a published grant, use the race's `metadata.automaticRacialSkills` list with canonical skill IDs. An empty list explicitly means no grants. The resolver also understands legacy grant fields. The catalogue build rejects unresolvable references. Regenerate the content and rules together with `npm run content:build`. The positive browser fixtures add two grants only to a loopback response. They do not modify the catalogue.

## Saving and affinity

The creation transaction writes the sheet and immutable receipts at `forgeGrants/starting` and `forgeGrants/skills` under the owner's character. The second receipt holds the `startingSkills.selected` and `startingSkills.racial` ID lists. The rules validate the same post-transaction sheet, including exact ID and name pairs, the race's compiled grants, Novice ranks, empty training and techniques, and agreement with server-confirmed affinity rolls. Each receipt has its own Firestore evaluation budget. Any failure rejects the batch. Existing characters need no new receipt. Their earned skills remain read-only in the Forge.

The affinity step receives each skill's ID, acquisition source and any matching historical roll. Removed skills keep their locked rolls in the local draft so reselecting them cannot provide another attempt. Stage 7 never rolls a D100. [Stage 8](character-forge-affinity.md) records the starting rolls through the trusted action. The existing gameplay system handles later training.

## Verification and release

Run `npm run build`, then `npm test` and `npm run test:firebase`. Run `node scripts/test-character-skills-browser.cjs 8674` with Playwright against the built site. Set `FORGE_SCREENSHOT_DIR` to capture the canonical and clearly labelled fixture runs. The full creator browser test also checks the handoff, final save and subsequent edit.

Coordinate the reviewed website, asteriaAction and Firestore rules releases. The existing rules do not accept the new skills receipt and the updated rules require it for a new Forge sheet. Refresh open Forge tabs at cutover. The existing callable gains an action. Deployment workflows are unchanged.
