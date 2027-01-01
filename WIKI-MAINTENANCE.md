# CaeLum Wiki — maintenance guide

## Sources of truth
- `data/world.json`: current lore, world settings, campus references, game design, and author-managed content. Keep the existing entry IDs, section IDs, visibility, and status. Update through the existing ChatGPT/GitHub or Author Mode workflow.
- Published Monster Database CSV: structured monster data. The wiki reads it without writing back. The existing published URL is retained, and a valid locally configured override is retained under `caelum_monster_csv`. An override can be shared explicitly through the settings panel.
- No other Google Sheets tab is published or connected by this revision. Connect one only after the owner approves public publication and confirms column names. Keep authoritative values in Sheets rather than duplicating them in lore entries.
- The existing repository is public. The Author Mode UI is not an access-control boundary for the public JSON. Private material requires a genuinely private storage/access design.

## Links
- `#home`, `#all`, `#design`, `#section/{id}`, `#entry/{id}`, `#novel`, and `#chapter/{id}` retain their existing meanings.
- `#database/monsters`, `#monster/{MonsterID}`, `#search/{query}`, and `#sources` are stable shareable routes.
- `monsters.html` redirects to the unified wiki while preserving query parameters.
- `#sources` provides the actual raw JSON and public CSV links for programmatic analysis. A general wiki link alone may not be sufficient for a non-JavaScript client to retrieve every article.

## Extension
`wiki-data.js` contains the published source definition, CSV parser, source validation, refresh state and subscriptions. To add spells, items, characters or other categories, introduce a separate approved schema, ID key, source validation and state for the category. Use the same archive/profile layout, direct record URL and global search index, without exposing empty placeholder records or requiring visitors to select a separate developer mode. Do not infer a field or introduce gameplay rules just to populate a page. `wiki.css` is the final UI layer; existing styles and author controls remain in place.

## Validation
The initial change was validated in Node against all 68 public sections and 134 public entries in world version 126, and against a simulated CSV including quoted text, duplicate IDs, missing headers, blank placeholders, search and profile links. No live sheet data was changed.
