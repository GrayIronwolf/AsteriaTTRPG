# Character Forge · Stage 10

Stage 10 uses the social class recorded in Origin & Background. The draft holds only the chosen ration ID, up to three distinct free choices, a single class key and paid item IDs with positive integer quantities. The shop and cart use the published Common and Uncommon entries with positive merchant purchase prices. A missing price never means free.

## Published inventory

The current public Compendium contains 136 item records. Of these, 30 have both an eligible rarity and a purchase price. Some categories, including weapons, have no qualifying priced entry. Filters follow the eligible items.

| Entitlement | Current handling |
| --- | --- |
| Waterskin | One empty Waterskin, using the published empty weight of 0.2 kg |
| Three meals | Three copies of the same Food Ration. Nine races specify Small. For the other 192, the player chooses Tiny, Small, Medium, Large or Extra Large (XL). |
| Basic clothing, backpack or suitable bag, coin pouch, footwear | No matching published items. The Forge lists the gaps and grants no placeholders. Legacy sample bags and demo gear stay out of a Forge inventory even if the player later empties it. |
| Additional free choices | One catalogue unit per selection. Standard Bedroll, Flint & Steel, Hemp Rope (15 m or 30 m), Cooking Pot (four sizes) or one additional matching Food Ration. Different lengths of rope or sizes of pot occupy the same choice. |
| Other proposed choices | Blanket, torches, utility knife, travel cloak, writing supplies, fishing supplies and small pouch need approved records and bundle quantities. |
| Class equipment packs | None of the 30 classes currently has a complete qualifying priced pack. Fighter, Artificer and Bloodhunter list starting equipment but have unresolved names or missing prices. Generic legacy kits have no approved class mapping. |

The current grants are a partial set. Complete the missing catalogue definitions before approving this content for release. A pack card remains unavailable if any component cannot be verified. No class pack or shop purchase is required.

## Adding approved content

Use the regular item Compendium, including the canonical identifier, rarity, market price, weight, image, stack rules and any race, size or anatomy requirements. Reconcile the approved grant keys and quantities in `src/state/forgeEquipment.mjs` with the published entries. The class definition may supply `metadata.equipmentPack` with a title, image and items, or its existing `metadata.startingEquipment` list. Components reference published item IDs or slugs, with `qty` or `quantity` for multiple units. Confirm that all items in a pack are eligible. Each class key identifies at most one pack.

The total pack price is rounded once to the nearest copper after multiplying the combined item price by 0.75. The displayed saving is the difference from the normal price. A second selection replaces the first. Identical shop purchases still cost full price.

## Creation and recovery

- The browser recomputes prices, availability, counts, weight and remaining wealth on every edit or draft restore. The local draft contains no spendable wallet. A budget reduction keeps the cart visible until the player fixes it.
- The authenticated `asteriaAction` finalisation step resolves the race and classes, recalculates the entire order from the server catalogue and records the proposed receipt in the private Forge record. Firestore checks that receipt during the existing atomic character and grant writes. An affinity-only record cannot authorise an inventory.
- The one-time starting wealth marker survives deletion. Retried submissions reuse the same character ID and return the existing character if creation already committed. Wealthy and Upper Class retain their full pending entitlement with an empty initial wallet. The existing campaign GM process issues it once without reopening the shop.
- An immutable receipt records the source and quantities of each grant, the pack discount and paid lines. Inventory uses the live item normaliser, stable instance IDs and existing stacking rules. No starting auto-equip rule is published. Slot information is advisory and gear starts unequipped.
- Existing characters see their owned inventory. The Forge does not reconstruct their historical purchases, currency or gear. The private sheet rules protect issued inventory from direct player replacement. Authorised campaign gameplay continues through the existing trusted inventory actions.

## Verification and release

Run `npm test`, `npm run test:firebase`, `npm run lint` and `npm run build`. Use `node scripts/test-character-equipment-browser.cjs 8700` and `node scripts/test-character-creator-browser.cjs 8703` for interactive regression coverage. Set `FORGE_SCREENSHOT_DIR` independently for each run. Discounted pack scenarios use temporary in-memory associations between real catalogue entries. They do not publish any new pack.

Coordinate the website, `asteriaAction` and Firestore rules before enabling Stage 10. A mixed release can reject character creation. There is no bulk migration, workflow change or deployment in this implementation.
