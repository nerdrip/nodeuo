# `apps/scripts/src/data/` — taxonomy

The installed pack has two source directories, `config/` and `world/`.
Admin changes live separately in `local/overrides/` and `local/custom/`.
See [Content → Catalogues](../../../../docs/admin/content-layers.md) for comparison, recovery and backups.

The installed puzzle trails in `world/puzzle-trails.json` are read-only. [Puzzle Studio](../../../../docs/game-systems/puzzle-trails.md) stores drafts and published additions in the shard save directory. A full Create World pass includes the installed trails and the published layer.

Use `readContentJSON(file)` from `../_content-layers.js` to read a general catalogue at runtime.
Use `readDefinitionLayers` or `readDefinitionRows` from `../_definition-layers.js` for items, NPCs and monsters.
Reading a source JSON file directly returns only the shipped values.

```
data/
├── README.md          (this file)
├── local/             (ignored, created on the first local edit)
│   ├── overrides/     (changes to the installed pack, including hidden placements)
│   └── custom/        (new local records)
├── config/            (A — source-of-truth templates)
│   ├── npcs.json      (authored NPC archetypes)
│   ├── monsters.json  (authored hostile and ambient creature templates)
│   ├── mobile-types.json (generated ServUO mobile definitions)
│   ├── npc-names.json (random-name pools per race/gender/monster)
│   └── items.json, item-types.json, magic-properties.json, loot-*.json,
│       recipes.json, skills.json, spells.json,
│       poison-levels.json, vendor-inventory.json, store-catalogue.json,
│       housedata.json, game-systems.json, sfx-table.js, magincia-recipes.json
└── world/             (B — placement data + quest content)
    ├── decorations.json, signs.json, teleporters.json,
    ├── regional-npcs.json, xmlspawners.json, camps.json, addons.json,
    ├── decoratives.json, quest-chains.json, quest-reward-items.json,
    ├── quest-actors.json, quest-visits.json, quest-discoveries.json,
    ├── puzzle-trails.json, quests-extracted.json, revamped-dungeons.json,
    ├── seasonal-events.json, anniversary-tiers.json,
    ├── peerless-arenas.json, termur-content.json, books-extended.json,
    ├── artifacts.json, eodon-artifacts.json,
    └── spawns/         (10 JSONs — every hardcoded spawn-script block extracted)
        ├── aetheric-sanctuary.json  (2 SA boss encounters; region regex as string)
        ├── champions.json           (13 champion altar definitions)
        ├── despise-pillars.json     (2 pillars + aura cadence + buff effects)
        ├── doom-gauntlet.json       (altar + 10 gauntlet keys + 12 doom artifacts)
        ├── dungeon-revamp-bosses.json (3 boss encounters; region regex as string)
        ├── magincia-bazaar.json     (4x4 stall grid center + spacing)
        ├── moongates.json           (4 facet networks: trammel/felucca/malas/tokuno)
        ├── random-encounters.json   (6 wilderness encounter pools + cadence + chance)
        ├── storyteller-tales.json   (4-tale pool + line delay)
        └── tokuno-sky-garden.json   (Makoto-Jima center + 6 bonsai species + economy)
```

### Spawn data conventions

Every hardcoded `const ALTARS = [...]` / `const NPCS = [...]` /
`const ENCOUNTERS = [...]` block in `spawns/*.js` has been lifted into
`world/spawns/*.json`. The script keeps the logic; the JSON owns the
data. Use the Data Editor for local changes and activate with `[reload`. Editing the installed JSON in code replaces the default.

Regex literals in source (`region: /Hythloth/i`) are stored as a string
in JSON; the loader compiles to `new RegExp(src, 'i')` at script-load.
Hex literals (`0x28DC`) are stored as decimal integers. Multi-line
strings with embedded `"` use JSON's standard `\"` escape.


---

## A) CONFIG / TEMPLATES — source of truth for *types*

These define **what things ARE**. A change here ripples to every spawn,
craft, drop, or skill check after the next script reload.

| File | What it defines | Consumed by |
| --- | --- | --- |
| **`config/npcs.json`** | Authored NPC archetypes. `definitionId` identifies the role, `bodyId` selects the graphic, and `behavior`, `vendorKind`, `outfit` and `stats` configure the character. Named placements may supply a personal name. | `data.js` → `NpcRegistry` → `npcs/vendors/vendor.js` |
| **`config/monsters.json`** | Authored creature templates keyed by `definitionId`, with `bodyId`, stats, damage, notoriety, AI, loot and optional boss, pet, outfit and skill metadata. | `data.js` → `MonsterRegistry` → `npcs/ai/aggressive.js` |
| `mobile-types.json` | Generated ServUO classes fill gaps in the two registries after the authored definitions load. Use NPC Studio to override imported records locally. | `npcs/00-servuo-mobile-catalog.js` |
| `npc-names.json` | Random name pools — `human.male`/`human.female` (1487 / 2110), `tokuno`/`elf`/`gargoyle` + per-monster pools (daemon, ratman, lizardman, savage…). Extracted from ServUO `Data/names.xml` by `tools/extractors/extract-names.mjs`. | `server/src/world/npc-names.js#pickNameForMob` |
| `items.json` | Item templates (graphic, layer, weight, stackable, script hook). | `data.js` → `templates.registerTemplate` |
| `item-types.json` | Imported ServUO item definitions, inventory variants, wearable layers, paperdoll bindings and transformations. Use [Item Studio](../../../../docs/admin/item-studio.md) to create a local override or duplicate. | `server/src/world/item-types.js` |
| `magic-properties.json` | AOS magic-property catalog (HCI, DCI, SDI, Splintering, Velocity, …). | `loot.js` rollMagicProperties + reforging |
| `loot-tables.json` | Named drop tables (entries: `{template, chance, amount}`). Monsters point at one via `loot:` field. | `data.js` → `LootRegistry` |
| `loot-packs.json` | Tier-based loot packs (lich-rich, dragon-hoard, boss-rare-drop, …). | spawn/death pipeline |
| `recipes.json` + `magincia-recipes.json` | Crafting recipes (skill ID, ingredients, output template). | crafting dispatchers |
| `skills.json` | Skill registry (`id`, `name`, primary stat, group). **Canonical ID source — every `mob.skills[N]` lookup needs the right N here.** | `data.js` → `SkillRegistry` |
| `spells.json` | Unified spell catalog — one row per spell id with `{name, school, skillId, circle, minSkill, mana, delayMs, soundId, requiresTarget, reagents, script}`. Replaces the legacy `spell-names.json` + `spell-reagents.json` + `spell-data.json` triad (merged 2026-05-17). `script` points to the per-spell impl file under `apps/scripts/src/spells/<school>/<spell>.js`. | spell dispatcher + spellbook gump + reagent engine |
| `poison-levels.json` | Poison tier configs (Lesser/Regular/Greater/Deadly/Lethal) — dmg per tick, tick count, cure DC. | poison system + crafting |
| `vendor-inventory.json` | Stock per vendor-kind (item template, base price, max quantity). Paired with `npcs.json` `vendorKind`. | `vendor.js` VENDOR_KINDS aggregation |
| `store-catalogue.json` | UO Store premium currency item definitions. | `systems/economy/ultima-store.js` |
| `housedata.json` | House component catalog (wall pieces, doors, floors, stairs, roofs by category). | `data.js` → `housedata` accessor (shared with client) |
| `sfx-table.js` | Sound effect ID lookup (spell sfx, weapon hit, ambient). | spell + combat sfx broadcast |
| `game-systems.json` | Extensible activity catalog: compatibility, stages, events, parties, difficulty, rewards, and links to established subsystem adapters. The shipped catalog has 100 complete loops. | `GameSystemRuntime`, Classic `[activities` gump, NodeUO workbench, and Admin Content Studio |

---

## B) WORLD DATA — facts placed by `[createworld` and quest engines

These define **where things ARE** (or, for quests, what to do). They're
"world facts" the engines consume to populate a fresh shard or drive a
quest line. Editing them changes spawned state, not type behavior.

| File | What it defines | Consumed by |
| --- | --- | --- |
| `decorations.json` | 107 951 furniture / decoration statics across 6 facets — every chair, plant, table. | `[decorate` (stage of `[createworld`) |
| `signs.json` | 834 town sign placements (sign graphic + label + facet coordinates). | `[signgen` (stage of `[createworld`) |
| `teleporters.json` | 1374 teleporter pads across 5 facets. | `[telgen` (stage of `[createworld`) |
| `regional-npcs.json` | Named characters with a stable `id`, a personal name and either explicit `locations` or a deterministic offset from a regional anchor. | `[createworld` → `RegionalNPCs` → `spawns/regional-npcs.js#placeRegionalNpcs` |
| `spawns/champions.json`, `spawns/doom-gauntlet.json`, `spawns/despise-pillars.json` | Script-owned landmarks and their encounter coordinates. | `[createworld` → `RuntimeLandmarks`; removed by `[deleteworld`/`[wipeworld` |
| `xmlspawners.json` | ServUO spawn rectangles, entry limits and delays for NPCs, creatures, treasure and item sources. The facet, rectangle origin and row index form the persistent group ID. | `[createworld` → `XmlSpawners` or `[xmlload` → `commands/admin/xmlload.js` |
| `camps.json` | Brigand / orc camp blueprints (tent statics + per-camp NPC list). | `systems/housing/camps.js` |
| `addons.json` | House addon definitions (placeable furniture sets, e.g. fountain, vendor stall). | housing placement + `[addon` admin |
| `decoratives.json` | Decorative items subset (christmas tree, banners). | `[decorate` + holiday systems |
| `artifacts.json` | Named-artifact registry (used both as loot definitions AND as drop targets for create-world bosses). | loot pipeline + `[artifact spawn` admin |
| `eodon-artifacts.json` | Eodon facet artifact subset (Sky Garden, tribes). | Eodon systems |
| `puzzle-trails.json` | Read-only bundled adventures, separate local library in the shard save. | Puzzle Studio, RuntimeLandmarks |
| `quest-actors.json` | Named quest contacts and their home locations. | Create World |
| `quest-visits.json` | Journey stones for visit objectives. | RuntimeLandmarks |
| `quest-discoveries.json` | Quest search points and mechanisms. | RuntimeLandmarks |
| `quest-chains.json` | Quest-chain definitions (id, prerequisites, ordered steps). | quest engine |
| `quest-reward-items.json` | Per-quest reward item table. | quest completion handler |
| `quests-extracted.json` | Full ServUO-port quest catalog (MLQuests, chain quests). | `mlQuests` system |
| `revamped-dungeons.json` | Dungeon revamp boss / room layout / encounter definitions. | `systems/bosses/*` |
| `seasonal-events.json` | Seasonal event windows (Halloween, Christmas, Krampus, Easter). | `systems/events/seasonal-events.js` |
| `anniversary-tiers.json` | Anniversary gift tier definitions (rewards by years played). | `systems/anniversary.js` |
| `peerless-arenas.json` | Peerless boss arena coords + teleport anchor per arena. | `systems/peerless` |
| `termur-content.json` | TerMur (Stygian Abyss) facet content (Royal City vendors, gargoyle districts). | TerMur boot |
| `books-extended.json` | Pre-written book texts (lore books placed by `[decorate`). | book item script |

---

## Quick rules

- Editing **CONFIG** affects new instances and live definition lookups.
  Existing characters keep their saved identities and equipment.
- Editing **WORLD DATA** changes placement. Preserve XML row order and raw
  entry names across exports so saved occupants can rejoin their groups.
  Run `pnpm audit:xml-live` from the repository root to check resolution,
  placement and a second import. See [world population and upgrades](../../../../docs/scripting/configuration.md#world-lifecycle)
  before changing an existing shard.
- `data.js` loads the authored NPC and monster templates. Other loaders
  handle specialized catalogs such as vendor stock. WORLD DATA is
  consumed by its specific engine, often a `[createworld` stage in
  `commands/admin/createworld.js`.
- World scripts register behaviour at boot but must register deterministic
  physical seeds through `_world-content.js`; a clean shard may not place
  NPCs or items before `[createworld`.
- Put fixed personal names in named placements. When a vendor placement
  omits `name`, the factory selects a personal name from `npc-names.json`
  for supported bodies, falling back to the vendor's generic name.
- A few files straddle the line — `artifacts.json` is mostly config but
  also referenced as "spawn these on Doom altars" world data. When in
  doubt, the loader location decides: anything `data.js` registers is
  config; anything a `[createworld` stage or quest engine reads on demand
  is world data.
