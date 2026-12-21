# Changelog

All notable NodeUO changes are documented here. Application releases use
[Semantic Versioning](https://semver.org/). The independently negotiated
`@uo/nodeuo-protocol` package keeps its own schema-package version.

## [1.6.0] - 2026-12-21

### Upgrading from an earlier release

Back up the save directory and `apps/scripts/src/data/local/` together.
Preserve any direct edits to the installed catalogues. No world wipe is required.

**Refresh house and boat blueprints once.** Run this from the repository root
with the path to your Classic installation. A fresh full extraction already
includes the fix.

```sh
pnpm extract --src "/path/to/Ultima Online Classic" --only multi
```

If you use Originals, refresh the private character pack to get the new
paperdoll fittings. This source release excludes game files and private
artwork. Rebuild the production client if applicable, restart the shard
and reload the browser. See the [upgrade guide](https://github.com/nerdrip/nodeuo/blob/v1.6.0/README.md#upgrading-an-existing-world).

### Equipment and transformations

- Gargoyle weapons and books now use their own Classic standing and movement
  animations. Corrected the pose selection for 49 weapons and 11 books.
  Missing rear views no longer make an idle character's equipment walk in place.
- Equip any of 33 costumes to change form. Taking damage returns the costume
  to your backpack. Barreraak’s ring and Xenrr’s fishing pole keep their forms
  until removed. The NodeUO paperdoll keeps the original character visible.
- Try transformations in [Item Studio](https://github.com/nerdrip/nodeuo/blob/v1.6.0/docs/admin/item-studio.md)
  or the [Fitting room](https://github.com/nerdrip/nodeuo/blob/v1.6.0/docs/admin/dressing-room.md).
  The Classic preview explains when an accessory has no separate world
  layer, when a facing is empty and when to switch to a gargoyle.
- Updated the optional Originals generator to fit hats, sleeves and shoes
  to the character's pose.

### Items, houses and boats

- Refreshed the ServUO catalogue to 5,841 item definitions. Compared with
  1.5.0, 569 existing definitions gained or changed a graphic, 620 stopped
  using a fixed placeholder and 970 changed their default hue. These groups
  overlap. Corrected 23 additional server templates.
- Browse colours, contents, facings, add-on parts and blueprint variants
  in Item Studio. Hidden triggers, internal objects and graphics chosen
  during creation now have separate explanations.
- Item commands, shops, crafting and healing use the definition to distinguish
  items that share a graphic. Corrected scrolls, drinks, bandages and gems.
- Fixed the missing final component in UOP blueprints and the record size
  used for older MUL files. The preview also handles large sails.

### Admin panel

- Open **Content** for catalogues, items, NPCs and mobs, the fitting room,
  assets and 3D models. Ctrl+K jumps to an editor. The catalogue still
  supports [comparison and restoration](https://github.com/nerdrip/nodeuo/blob/v1.6.0/docs/admin/content-layers.md)
  of local overrides.
- Compare available Classic, Originals and custom animations in
  [NPCs & mobs → Animations](https://github.com/nerdrip/nodeuo/blob/v1.6.0/docs/admin/npc-studio.md#compare-animations).
  Select a body, action, direction and frame in one player.
- Switching between [2D and 3D](https://github.com/nerdrip/nodeuo/blob/v1.6.0/docs/3d-studio.md)
  keeps the asset list and search in place. Model previews identify the
  source of a mapping and distinguish drafts from published overrides.
- Added repeatable checks for [item graphics and wearable layers](https://github.com/nerdrip/nodeuo/blob/v1.6.0/docs/admin/item-studio.md#verify-a-servuo-refresh)
  and expanded the release tests for equipment, NPC previews and transformations.

## [1.5.0] - 2026-12-20

### Upgrading a shard

Back up the full save directory. Include `apps/scripts/src/data/local/` in
the same backup if it exists. Preserve any direct edits to the installed
`data/config/` and `data/world/` files before updating. Restart the server
and reload the browser client. No world wipe is required.

The installed files are the baseline for **Restore default**. Restoring a
catalogue changes future placements and spawns. Existing buildings, terrain
and saved characters keep their state. See
[installed content and local changes](https://github.com/nerdrip/nodeuo/blob/v1.5.0/docs/admin/content-layers.md)
for profile migration, backups and recovery.

### World building

- Open [World setup](https://github.com/nerdrip/nodeuo/blob/v1.5.0/docs/admin/world-setup.md)
  to choose facets and stages, inspect source counts and review a creation
  or repair plan. Jump directly to decorations, doors, signs, travel routes,
  regional NPCs and XML spawners.
- Edit a shipped record as an override or duplicate it to create an
  independent entry. Compare changes, restore one record or a full file,
  or switch back to **Factory defaults**. The panel leaves imported
  ServUO files intact.
- Content Studio, Data Editor and the server now use the same local changes.
  The editors detect stale drafts and flag ambiguous matches after updates.
  Failed activations roll back to the previous layers.

### Items, characters and outfits

- Use [Item Studio](https://github.com/nerdrip/nodeuo/blob/v1.5.0/docs/admin/item-studio.md)
  to set inventory and equipped graphics, colours, stat and skill bonuses.
  Trigger effects on double-click, equip, removal, stepping on or off a tile,
  or a player command such as `[item tide`.
- Edit services, stats, skills, AI and loot in
  [NPC Studio](https://github.com/nerdrip/nodeuo/blob/v1.5.0/docs/admin/npc-studio.md).
  Give a profession up to 16 weighted outfits. Each new spawn draws one
  complete outfit and keeps it across restarts.
- Try equipment and dyes on human, elf and gargoyle characters in the
  [Fitting room](https://github.com/nerdrip/nodeuo/blob/v1.5.0/docs/admin/dressing-room.md).
  Compare the paperdoll with the moving character, then send the outfit
  back to the NPC draft.
- Updated the optional Originals fitting tools for hand positions,
  headwear, armour, weapons and shields. The editors hide Originals controls
  when the compatible [character pack](https://github.com/nerdrip/nodeuo/blob/v1.5.0/docs/architecture/originals-characters.md)
  is absent. The source release excludes game art and the private pack.

### Admin panel and release checks

- Find tools with Ctrl+K, use wide tables on narrow screens and open
  Operations without loading every tab. Background views do less work.
- Release checks now exercise catalogue restoration, world setup and
  NPC outfit editing in isolated browser sessions.

## [1.4.0] - 2026-12-19

### Upgrading a shard

Back up the entire save directory before starting the new server. On a
populated shard, restart the server and reload the browser client. The
server restores registered spawners, reconnects NPC services and repairs
missing outfits. It also moves generated characters from obsolete spawn
locations and retires identifiable XML placeholders once their replacement
items exist. No world wipe is required.

Use `[createworld` on an empty shard. For an existing shard, preview the
stages with `[createworld gump` or run `[createworld force` as Admin to
fill missing content and record world content version 6. See the
[upgrade rehearsal](https://github.com/nerdrip/nodeuo/blob/v1.4.0/docs/operations/shard-readiness.md).

### Adventures and workshops

- Rescue the mine in **The Fall of Minoc** with `[gmland minoc`. Read the
  outcome in `[herald` and follow trade, wildlife and dungeon activity in
  `[frontier`. Hunting and supply disruptions influence later encounters
  and local prices.
- Trace a spell and check its cost in the Arcane Codex. Preview a house in
  3D, copy and rotate rooms, and trade signed plans through the Architect’s
  exchange.
- Follow NPCs and inspect recent activity in **World inspector**. Compare
  GM Land checkpoints before restoring a test world.

### World generation and NPCs

- Populate shops and banks before the first save. Respect XML profession
  limits and floor heights. Keep wilderness respawns on their own schedule.
- Restore banker, healer, trainer and shop services after a restart.
  A single request opens one bank box even when several tellers hear it.
  ClassicUO encoded speech and browser chat use the same service handlers.
- Correct quest, settlement and camp locations. Create nine XML item types,
  including pumpkins, nests and generators, as items. Special encounters,
  trap activation and Exodus chest rewards still have gaps.

### Client and performance

- Keep visible equipment during crowded scene updates and draw held books
  behind the cloak in rear-facing Classic views. Optional Originals packs
  can share character atlases across players, NPCs and portraits.
- Stream compact Classic animation sheets and prioritize visible actors
  and player spell effects. Existing extractions with native animation
  PNGs and metadata can use `pnpm extract:classic-poses`.
- Check Classic source files before a full extraction and verify the
  generated map, statics and atlas files before starting services with
  `run-all`. After an interruption, rerun the full extraction. Custom
  output directories now keep housing data inside the selected directory.
- Batch login, movement and combat traffic. Reuse visibility and equipment
  lookups and schedule NPC work according to load. See the
  [measurements and limitations](https://github.com/nerdrip/nodeuo/blob/v1.4.0/docs/operations/optimization-scope.md).
  The negotiated schema package remains at 2.1.0.

## [1.3.2] - 2026-12-17

This patch includes the shard and bridge safeguards from 1.3.0 and 1.3.1.
When upgrading from 1.2, review [production settings and backup
steps](https://github.com/nerdrip/nodeuo/blob/v1.3.2/docs/operations/production-security.md).
Existing 1.3.x settings and classic UO packets are unchanged.

- Resolve admin navigation through immutable registered views.
- Enforce PNG file size and dimension limits before previewing custom art.
- Parse the desktop launcher template without executing scripts in the
  syntax check. Include admin rendering and account lifecycle regressions
  in every release check.

## [1.3.1] - 2026-12-17

Upgrading from 1.2 or earlier? Check the [production settings and backup
steps](https://github.com/nerdrip/nodeuo/blob/v1.3.1/docs/operations/production-security.md)
before starting the shard or the optional bridge.

### Security and compatibility

- Render connection errors and admin editor messages as text. Decode classic
  gump entities once and preserve cliloc line breaks in effects and tooltips.
- Restrict admin navigation to registered views. Keep unexpected handler
  details in server logs and return a request identifier for diagnosis.
  Encode generated Script Studio literals and comments consistently.
- Verify cached and downloaded Windows KTX installers against pinned SHA-256
  digests. Run quality checks directly with Node. Extend release checks to
  cover both protocol packages, the extractor, quest UI and Script Studio.
- Preserve the classic 0x11 status layouts while reading only the fields
  sent by the requested version. Existing 1.3.0 settings remain valid.
- Flush rejected bridge upgrades before closing the socket and check
  response codes during fragmented classic login tests.

## [1.3.0] - 2026-12-17

### Upgrade notes

- Read the [production upgrade guide](https://github.com/nerdrip/nodeuo/blob/v1.3.0/docs/operations/production-security.md)
  before restarting a public shard. Back up the entire save directory.
- Set `UO_GAME_ORIGINS` for browser clients on a separate host or port.
  Production and public bridge listeners require `UO_BRIDGE_ALLOW`. Set
  `UO_BRIDGE_ORIGINS` for browser clients served outside loopback.
- Production disables automatic account creation. Configured panel and
  bootstrap passwords must be at least 12 characters. If enabled, the local
  shutdown token must be at least 32 characters.

### Security and reliability

- Enforced browser origin policies, stricter listener configuration and
  admin connection restrictions. Removed raw login data from routine
  diagnostics and scoped launcher settings to individual services.
- Bounded concurrent bridge sessions and the wait for the first packet.
  Cluster workers now consume short-lived game relay grants atomically.
- Abort startup if account restoration fails. Improved save recovery,
  movement delivery under load and cleanup of delayed client windows.
- Added production and workspace dependency checks, direct manifest
  verification for GitHub advisories and launcher and bridge regressions
  to the local release checks.

### Gameplay and client

- Restored creature pursuit and corrected combat, trade and quest lifecycles.
  Completed 17 quests, four player commands and three arcane invocations.
- Added regional weather, seasonal events, the Haunted Tide, the Amber Tern
  and the Northern Lights over Dagger Isle.
- Expanded 2D and 3D presentation with animated creatures, dyeable gear,
  portraits, fitting rooms, cinematic replays and 3D Studio.
- Classic TCP and browser clients keep their existing UO packet formats.
  Optional NodeUO features still require negotiation. The separate schema
  package stays at 2.1.0.

## [1.2.0] - 2026-12-15

This is the first tagged release since 1.0.0. It includes the 1.1.0
changes prepared on `develop` and the first playable 3D view.

### Added

- Press **F8** to move between the isometric map and first person.
  Explore the same world on foot or on horseback, open doors, loot chests,
  fight and cast spells. **F** switches to an overhead view.
- **Enter** opens the same chat bar in both cameras. It preserves channel,
  sent history and shard command completion. Full game windows return to 2D.
- GM Land gives staff and invited testers an isolated shard with a town,
  travel destinations, building plots, encounters and restorable checkpoints.
- The Arcane Codex, player-authored spells, living towns and the Seven Ports
  expand the shard. Administrators can edit scripts, gumps and model overrides.

### Changed

- Both cameras follow the shard's weather and lighting. Reduced motion
  replaces the camera flight with a short crossfade. The client pauses
  covered 2D rendering and updates moving characters separately from scenery.
- Shared UI and dialogue art ships with the client. The optional Originals
  pack belongs in `apps/client/public/custom/nodeuo-originals/` and stays
  outside Git. Classic art remains usable without the pack.
- The application packages use 1.2.0. The independent JSON schema package
  stays at 2.1.0. The 3D cameras require WebGL 2 and use existing UO packets.

### Fixed

- Corrected creature bodies, animation selection, wearable layer ordering,
  mount artwork and the handling of older animation atlases.
- Improved door placement and motion, signs, rooftop lighting, movement
  timing, stamina costs, transformations and the visibility of nearby NPCs.
- Fixed a hole in the ground that appeared during the camera transition.

### Upgrading

Back up the shard's saves before upgrading. Follow the [asset instructions](README.md#upgrade-an-existing-mobile-atlas)
when refreshing existing animation atlases. See the [3D guide](docs/diorama.md)
for controls, browser requirements and the actions that still use 2D.

## [1.1.0] - 2026-11-01

### Fixed

- Resized text buttons use scalable client chrome instead of stretching tiny
  native icons behind captions. Native server buttons retain their artwork,
  proportions and response IDs. Pressed/hover textures cannot overwrite newer
  states, and disabled actions block pointer, keyboard and gamepad activation.
- Corrected local cancel artwork, selected/disabled states, marker colour
  swatches and malformed Info Bar button calls. Quest, trade and crafting
  layouts reserve space for their actions; editable profiles avoid duplicate
  text layers and the chat-name picker opens correctly.
- Vendor buy/sell windows keep lists and scroll tracks inside the native
  parchment, use the artwork's Accept/Clear hotspots, and fit icons and item
  names to their rows. Filtering, right-click actions and quantity editing
  preserve the visible selection; pending purchases cannot change the basket
  or submit twice, and refused stock requests can be retried.
- Running remains animated when NodeUO position updates include the protocol
  run bit. Remote position updates interpolate real steps, ready clothing
  layers keep animating while another atlas page loads, and movement releases
  a fixed server pose instead of sliding indefinitely in Stand.
- Classic TCP login redirects to the TCP listener, carries the declared client
  version across the one-use relay key, and selects legacy or modern feature
  and character-list packet layouts accordingly.
- The browser client preserves packet bytes across receive-buffer compaction
  and decodes Huffman as a stream across fragmented bridge messages.
- The bridge distinguishes a game seed from packet opcodes even when the last
  byte of the relay key equals a login opcode.
- Private WebSocket messages have bounded payloads and handler exceptions are
  contained within the connection. Existing player accounts are not implicitly
  promoted by the development administrator name in production.
- Admin code editing, validation and reload enforce administrator access and
  recent authentication; revoked access is reflected in open admin sessions.
- Launcher service starts are serialized, window navigation is constrained,
  and IPv6 endpoint probes use valid hostnames.
- Popup menus use correct hue colors, submenu positioning and dismissal;
  context-menu listeners are released, and the toolbar adapts to narrow views.
- The shutdown command uses the full runtime shutdown coordinator, honors zero
  delay, and clears all countdown warnings on abort or script reload.
- Accounts support 1–7 character slots configured by `UO_CHARACTER_SLOTS`
  (default 5), including sparse slot selection, authoritative deletion and
  migration of legacy single-character bindings. Lower limits preserve saved
  characters in higher slots.
- Character creation/deletion commit the account and complete entity tree
  together; allocator high-water metadata prevents deleted serials from being
  reused after a crash. Invalid slots, duplicate creation and adopting another
  account's avatar are rejected.
- Character lists use stored names and match the actual starting cities. The
  NodeUO client receives exact custom slot limits through a separate selection
  handshake, while classic clients retain standard binary packets.
- Mobile removal releases guild/party membership after the world lookup has
  been removed; roster migration and account administration preserve slot IDs.
- Invalid legacy bindings are quarantined without claiming or deleting foreign
  avatars. The legitimate world owner takes precedence over stale account rows.
  Repeated selection skips unchanged metadata writes; changed selection updates
  one account instead of rewriting the entire registry.
- Character deletion checks unresolved property, pets, auctions and active
  activities. Administrative account deletion refuses non-empty accounts.
- The experimental game-crypt factory fails explicitly for unsupported profiles
  instead of returning cipher prototypes that cannot interoperate with UO.

### Changed

- Updated vulnerable development and desktop dependencies, including Electron,
  Vite, Vitest, Happy DOM, Undici and Minimatch.
- Production builds reuse unchanged compressed files and perform new compression
  in a bounded worker pool; dist smoke checks compare decompressed payloads.
- Application packages share version 1.1.0. The independent NodeUO JSON schema
  package remains 2.1.0; the classic UO opcode boundary is unchanged.
- Added regression coverage for classic login variants, streamed receive data,
  menu lifecycles, administrative permissions and shutdown cancellation.
- Ignore local `.tmp/` output alongside the existing temporary/artifact paths.
  In-progress graphics and their generation pipeline are preserved.

Verification and interoperability limits are recorded in
[the archived release audit](https://github.com/nerdrip/nodeuo/blob/v1.3.2/docs/release-1.1.0-audit.md).

## [1.0.0] - 2026-09-05

First tagged end-to-end release.

### Added

- A catalog of 100 server-authoritative, persistent game systems with 300
  editable stages, Classic UO fallbacks, NodeUO views, rewards, teams,
  telemetry, anti-exploit limits, and account-wide progression.
- Dedicated engines for collectible cards, deckbuilding expeditions, music,
  mosaics and painting, player-authored adventures, and chronicle replays.
- The string-keyed `game.systems` NodeUO JSON feature and generated protocol
  schemas, without allocating another classic UO opcode or capability bit.
- Game-system authoring and operations workbenches in the admin panel.
- A transactional ISO world editor with Z-floor slicing, selection transforms,
  paths, prefab rotation and mirroring, map painting, runtime statics, spawners,
  canonical houses, custom multis, and operational undo.
- English authoring, compatibility, runtime API, and world-editor documentation.

### Changed

- House and multi placement is atomic across physical components and the house
  registry. Boats placed from staff and admin tools use the authoritative boat
  runtime rather than decorative multi stamps.
- Map and static editing validate complete batches before mutation, persist
  before broadcast, and restore sparse overlays after failed writes.
- Prefab export uses exact rectangular sector queries and block-level baked
  static reads instead of scanning the complete world or each cell repeatedly.
- Activity actions now have execute, support, and prepare tactics with bounded
  focus, momentum, streaks, stamina costs, team scores, and winner settlement.
- Client builds embed their package version, so `/version` reports the release
  instead of a development placeholder.

### Compatibility

- Unmodified UO clients can connect to the NodeUO server and use all standard
  gameplay, receiving classic gumps when an enhanced presentation is absent.
- The NodeUO browser client can connect through the bridge to compatible
  ServUO, RunUO, POL, and other classic UO shards without sending private JSON.
- Enhanced-only activities remain visible to classic users through an explicit
  informational gump and never block the rest of the game.

### Verification

- 1,504 automated tests across the workspace, including 1,375 server tests.
- Production client build, repository lint, 12-category quality audit, asset
  integrity audit, admin browser E2E, and live client-server E2E.
- The standard game-system performance audit processes over 300,000 actions per
  second on the release verification host.

[1.6.0]: https://github.com/nerdrip/nodeuo/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/nerdrip/nodeuo/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/nerdrip/nodeuo/compare/v1.3.2...v1.4.0
[1.3.2]: https://github.com/nerdrip/nodeuo/compare/v1.3.1...v1.3.2
[1.3.1]: https://github.com/nerdrip/nodeuo/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/nerdrip/nodeuo/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/nerdrip/nodeuo/compare/v1.0.0...v1.2.0
[1.1.0]: https://github.com/nerdrip/nodeuo/compare/v1.0.0...1e38608457b3945b48dc18f4fd8132a4c42cd894
[1.0.0]: https://github.com/nerdrip/nodeuo/releases/tag/v1.0.0
