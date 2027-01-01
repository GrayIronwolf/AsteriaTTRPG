# Character Forge · Stage 8 · Skill & Magic Affinity

Stage 8 uses the six selections and explicit racial grants from [Starting Skills](character-forge-stage-6.md) and the class, racial and patron choices from [Magic Elements](character-forge-magic-elements.md). Both tabs belong to one step. The preview and reference tables only read those choices.

## What a roll changes

The original mastery card displays the earned rank. New skills start at Novice (−2). The separate D100 result limits training. Option B comes directly from `skillAffinityFromRoll`. The magic chart retains the site's seven classifications and modifiers. These two columns are independent.

| Skill maximum | D100 | Magical classification | D100 |
| --- | --- | --- | --- |
| Novice | 01–10 | Novice | 01–09 |
| Initiate | 11–25 | Initiate | 10–24 |
| Apprentice | 26–45 | Apprentice | 25–44 |
| Journeyman | 46–70 | Journeyman | 45–69 |
| Adept | 71–85 | Adept | 70–84 |
| Expert | 86–93 | Master | 85–97 |
| Master | 94–98 | Grandmaster | 98–100 |
| Grandmaster | 99–100 | | |

A Mancer keeps the higher D100 on the designated class choice and the lower on each other class choice. Racial-only access uses one die. Where a fixed affinity applies, its canonical value takes precedence, including zero. Changing the build reuses the original faces and asks only for a missing second die. Patron links are per religious class. The current catalogue defines no extra patron bonus or magical reroll rule. No affinity action grants spells, techniques or earned skill ranks.

## Saving and approvals

- The authenticated `forgeAffinity` action inside `asteriaAction` keeps a private record at `forgeAffinityDrafts/{uid}/characters/{id}`. The draft's stable creation ID also identifies the eventual sheet. A digital draw commits before display. Retrying returns the same dice. Confirming a physical roll validates the entire set of faces. Only active selections go onto the sheet.
- The final action recomputes the selection and roll outcomes. Firestore checks the resulting server record against the owner, character, build and affinity aliases in the existing atomic creation batch. The browser can keep an incomplete local draft while disconnected. Confirming results and creating a character require the service.
- A player can ask a linked campaign GM to reroll one confirmed skill. A draft can use a pending campaign when the player already has active membership. The GM's Requests and Player Management panels show the prior result, cap and reason. The owner cannot decide. Approval is checked again at use. Until a replacement is confirmed, the original remains valid.
- The transaction records the previous result, approval and replacement, updates linked sheets and the gameplay receipt, and consumes the approval once. Editing an older sheet preserves its historical outcomes and versions. Disagreements between saved records require review.

## Verification and release

Run `npm run build` before `npm test` and `npm run test:firebase`. The content build regenerates the compiled race and skill rules, so let it finish before starting emulators. Use `node scripts/test-character-affinity-browser.cjs 8687` with Playwright and `FORGE_SCREENSHOT_DIR` for screenshots and layout measurements. The browser uses the built website and an in-memory adapter for the real action. The emulator suite exercises Firestore authorization, transactions, GM decisions, retries and concurrent submissions.

Coordinate the website, the updated `asteriaAction` and Firestore rules before enabling character creation. The old function cannot reserve D100 rolls, and the old rules reject the new affinity payload. Existing characters do not need a bulk migration. This change leaves deployment workflows unchanged.
