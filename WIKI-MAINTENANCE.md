# CaeLum Wiki — maintenance guide

## Sources of truth
- `data/world.json`: current lore, world settings, campus references, game design, and author-managed content. Keep the existing entry IDs, section IDs, visibility, and status. Update through the existing ChatGPT/GitHub or Author Mode workflow.
- Published Monster Database CSV: structured monster data. The wiki reads it without writing back. The existing published URL is retained, and a valid locally configured override is retained under `caelum_monster_csv`. An override can be shared explicitly through the settings panel.
- Published Spell Database (gid 225456299) and Spell Progression (gid 225456300) are read independently and joined by SpellID. Spell Database supplies the name, category and combat mechanics; Spell Progression supplies unlock conditions. No other tabs are connected. Keep authoritative values in Sheets rather than duplicating them in lore entries.
- The existing repository is public. The Author Mode UI is not an access-control boundary for the public JSON. Private material requires a genuinely private storage/access design.

## Links
- `#home`, `#all`, `#design`, `#section/{id}`, `#entry/{id}`, `#novel`, and `#chapter/{id}` retain their existing meanings.
- `#database/monsters`, `#monster/{MonsterID}`, `#search/{query}`, `#database/spells`, `#spell/{SpellID}`, and `#sources` are stable shareable routes.
- `monsters.html` redirects to the unified wiki while preserving query parameters.
- `#sources` provides the actual raw JSON and public CSV links for programmatic analysis. A general wiki link alone may not be sufficient for a non-JavaScript client to retrieve every article.

## Extension
`wiki-data.js` contains the published source definition, CSV parser, source validation, refresh state and subscriptions. To add spells, items, characters or other categories, introduce a separate approved schema, ID key, source validation and state for the category. Use the same archive/profile layout, direct record URL and global search index, without exposing empty placeholder records or requiring visitors to select a separate developer mode. Do not infer a field or introduce gameplay rules just to populate a page. `wiki.css` is the final UI layer; existing styles and author controls remain in place.

## Archive presentation
- `wiki-archive.js` shares the responsive catalog/profile layout between monsters and spells. Each page shows at most 24 cards, with live search, category/tier filters, type filter and sorting.
- Optional future monster columns `ImageURL` (or `Image` / `Portrait`), `Lore`, `Habitat`, `Behavior`, `Weaknesses`, `Resistance`, `Notes` appear automatically when populated. Use direct image URLs or same-site asset paths. No image or lore is generated from a missing field; other populated additional columns are displayed with their original header.
- Progression data is matched strictly by ID, never by row index. Empty reserved IDs without names remain hidden from directory listings. Missing numeric fields are rendered as —, not as zero. Stale data is identified when a refresh fails.
- Sheets are read on load and periodically (60 seconds while the page is visible); Google publication delays may apply. No cells are edited by the wiki.

## Validation
The initial change was validated in Node against all 68 public sections and 134 public entries in world version 126, and against a simulated CSV including quoted text, duplicate IDs, missing headers, blank placeholders, search and profile links. No live sheet data was changed.


## Monster profile authoring
- Monster Database CSV owns Weakness and Resistance (optional headers during publication lag). No Sheets writeback.
- `data/world.json` stores `monsterProfiles` keyed by MonsterID; profile editor uses existing Author Mode, merges latest world JSON with SHA protection, verifies saved record, and preserves other entries. Images use HTTPS URLs, not uploads. Public repository: all saved lore is public, even if not linked. Alternate CSV sources do not join canonical profiles. Save explicitly commits; no keystroke autosave.
