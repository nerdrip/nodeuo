# Configuration and world data

JSON files in `apps/scripts/src/data` are divided into type configuration and
facts placed in the world. This distinction determines whether a reload is
enough or world content must be regenerated.

The installed files define the defaults. Use [Content Studio or Data Editor](../admin/content-layers.md)
for changes specific to a shard. The panel stores replacements and removals in
`data/local/overrides/` and additions in `data/local/custom/`. A direct edit
to an installed file changes what **Restore default** will return.

## Config versus world

| Kind | Directory | Meaning |
| --- | --- | --- |
| Config | `data/config/` | what an item, mobile, spell, skill, loot table, or recipe is |
| World | `data/world/` | where content is placed, what spawns, and how a quest/event proceeds |

A config change affects new instances and systems that read their definition
live. It does not necessarily rewrite an existing item. A world-data change
does not automatically remove objects that were placed previously.

## Item identity

Do not mix a stable definition with its graphic:

```json
{
  "definitionId": "golden-hunt-ticket",
  "artId": 5359,
  "name": "golden hunt ticket",
  "hue": 2213,
  "weight": 1,
  "script": "golden-hunt-ticket"
}
```

- `definitionId` identifies gameplay and persisted data; it must be stable and unique.
- `artId`/`itemId` selects an Ultima graphic. Many definitions can share it.
- `name` is the displayed name.
- `hue` changes the palette without changing the graphic.
- `script` binds the item's lifecycle behavior.

Changing an existing `definitionId` is a data migration. Changing `artId` is
only a presentation change unless a script incorrectly relies on the graphic.

## Mobiles and AI

For example, the banker in `config/npcs.json` has these fields.

```json
{
  "definitionId": "banker",
  "title": "the banker",
  "bodyId": 400,
  "hue": 33770,
  "vendorKind": "banker",
  "ai": "wander",
  "behavior": "banker",
  "outfit": "noble"
}
```

`definitionId` is the stable identity and `bodyId` selects the graphic.
The registries also expose `kind` and `body` for older scripts. A lookup by
ServUO class or by a spelling without hyphens or underscores must identify
one NPC unambiguously.

The banker service handles speech even when the template also lists
`wander`. Shops require stock. A gypsy banker provides bank access without
opening a shop. For working service NPCs, use the
[vendor factory](../server-scripting.md#mobiles-and-npcs).

## Spells

```json
{
  "id": 17,
  "name": "Fireball",
  "school": "magery",
  "circle": 3,
  "skillId": 25,
  "minSkill": 300,
  "mana": 9,
  "delayMs": 1000,
  "requiresTarget": true,
  "reagents": ["Black Pearl"],
  "script": "magery/circle3/fireball.js"
}
```

Casting metadata lives in `spells.json`; effects live in modules under
`spells/`. Content Studio can open the assigned script, select another module,
and validate the casting lifecycle without executing the spell in the world.

## Main config files

| File | Responsibility |
| --- | --- |
| `items.json` | item definitions, graphics, layers, weight, and script |
| `item-types.json` | item tags and families |
| `monsters.json` | monsters, animals, bosses, and tameables |
| `npcs.json` | NPC, vendor, and resident archetypes |
| `mobile-types.json` | generated ServUO definitions for creatures and NPCs missing from the authored catalogs |
| `skills.json` | canonical skill IDs and metadata |
| `spells.json` | every spell school and its linked modules |
| `recipes.json` | crafting requirements, materials, and results |
| `loot-tables.json` | named loot tables |
| `vendor-inventory.json` | vendor stock, prices, and restocking |
| `gumps.json` | visually described server gumps |

## Main world-data files

| File | Responsibility |
| --- | --- |
| `decorations.json` | map decorations |
| `signs.json` | signs and town labels |
| `teleporters.json` | transitions between locations/facets |
| `regional-npcs.json` | named NPCs at specific locations |
| `xmlspawners.json` | spawn rectangles, entry limits and delays for NPCs, creatures, treasure and items |
| `quest-chains.json` | quest steps, conditions, and rewards |
| `seasonal-events.json` | event windows and settings |

## Publishing

- Content Studio validates, shows a diff, creates a backup, and writes safely.
- Raw Data Editor handles files that do not yet have a specialized UI.
- Do not edit generated files when their header identifies a generator.
- After changing the gump catalog, run its generator instead of manually
  appending discovered records.
- Create a snapshot before changing world data. `wipeworld` is destructive.

## World lifecycle

Use the Admin **World** page or the equivalent commands for bulk world
maintenance:

- `[createworld` runs all stages on a clean shard. A successful full run
  stamps the content version. Repeating the bare command then shows the
  available repair options.
- `[createworld gump` previews the stages and lets you select which to run.
  `[createworld force` fills missing content without clearing the world.
  Use `[createworld force 1` to limit that pass to Trammel. Selecting only
  certain stages or facets leaves the full-world version unchanged.
- `[deleteworld` removes every generated stage, despawns actors owned by its
  spawner definitions and cascades their nested inventory. It preserves
  accounts, player characters and player-owned item trees.
- `[wipeworld` removes every NPC, top-level world item, house and dynamic
  side-registry entry. Accounts, player mobiles and their nested
  carried/equipped possessions are preserved. Spawner definitions remain but
  stay dormant until creation succeeds.
- `[recreateworld` performs removal and population as one operator action.

### XML groups and existing saves

The `XmlSpawners` stage registers the selected rectangles. After the other
stages finish, CreateWorld fills groups made up entirely of town NPCs and
vendors before refreshing clients and requesting a save. These groups keep
their configured head counts even at reduced wilderness density. A blocked
placement is reported as `retry pending` and retried on the normal schedule.
Groups containing wildlife keep their staggered deadlines.

Restarting a populated shard restores the saved XML groups, reuses their
occupants and fills vacant town roles. A partial import stays partial.
Older saves with a completed world but no XML markers rebuild the catalog.
An empty shard stays empty until an operator requests population. The
regular spawner tick requires a successful full `[createworld`.

During restore, the server can correct blocked or stacked town positions
and misplaced floors. It reattaches banker and healer speech and fills
vacant clothing layers on underdressed vendors. Check a restored bank by
walking up to a teller and saying `bank` and then `balance` in ordinary chat.

XML item sources have separate respawn slots, including eggs among livestock
and serpent nests among snakes. Older imports could create NPCs for nine
item classes. During restore the importer retires a matching placeholder
only after placing or finding its replacement in the same group. It checks
the original XML entry, facet, home, identity and equipment. Actors with
signs of ownership, custom equipment or uncertain identity remain in place.
Moved or collected items no longer belong to the spawner.

Use `pnpm audit:xml-live` from the repository root to check the catalog
against the live registries and factories. This uses a separate test world.

### Storage and backups

Before a destructive operation, create a verified backup through the admin
workflow. Core world entities and accounts live in `world.sqlite`; routine
autosaves commit only dirty rows through SQLite WAL. A wipe also queues the
small auxiliary house, bazaar, bulletin-board and world-state snapshots. Use
graceful shutdown from the panel; it drains pending transactions, performs a
complete reconciliation and checkpoints the WAL. After restart,
**Operations → Readiness** must report a valid database, no command collisions
and zero integrity errors.

Persistence tuning:

- `UO_WAL_FLUSH_MS` — dirty-queue flush cadence; default `250` ms.
- `UO_SQLITE_BATCH_SIZE` — maximum rows per worker transaction; default `2048`.
- `UO_SQLITE_WAL_PAGES` — automatic SQLite checkpoint threshold; default `2048` pages.
- `UO_SQLITE_SYNCHRONOUS=FULL` — maximum power-loss durability at higher write latency.
- `UO_BOOTSTRAP_ADMIN_PASSWORD` with optional `UO_ADMIN_USER` — securely creates
  the first durable Admin account when the account table is empty. No default
  password is generated.
