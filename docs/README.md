# NodeUO guides

[Run locally](../QUICKSTART.md) · [See the 2D client](../README.md#screenshots) · [Upgrade a shard](../README.md#upgrading-an-existing-world) · [Changelog](../CHANGELOG.md) · [Script API](server-scripting.md)

## Play in the browser

| Start with | Guides |
| --- | --- |
| Your character | [Accounts and character slots](character-accounts.md) · [Movement and vitals](movement-and-vitals.md) · [Portraits](character-portraits.md) · [Paperdoll](illustrated-paperdoll.md) |
| The isometric view | [Field kit, targeting and outfits](2d-enhanced.md) · [Travel and camera](architecture/travel-camera.md) · [Arriving on horseback](architecture/arrival-streaming.md) |
| The world | [Weather and regions](regional-scenes.md) · [Atmosphere, music and photos](../apps/client/ATMOSPHERE.md) · [Seasons](operations/realm-cycle.md) |
| Quests and crafting | [Mondain quests and Haochi's trials](mondain-field-guide.md) · [Arcane Codex](arcane-codex.md) · [Letters and building plans](letters-and-plans.md) |
| Different clients | [Classic UO and NodeUO features](game-systems/compatibility.md) · [Emulator compatibility](architecture/emulator-scene-matrix.md) |

## Adventures

- **Chronicles** · [Fieldwork and hunts](game-systems/import-sources.md) · [Night Post](game-systems/restored-stories.md) · [Eight secret passages](game-systems/eight-secrets.md)
- **Puzzle trails** · [The ship inside a lamp and Puzzle Studio](game-systems/puzzle-trails.md) · [World generation audit](game-systems/createworld-audit.md) · [Quest coverage](game-systems/quest-registry-audit.md)
- **Sky Harbour** · [Nine adventures and the passport](game-systems/sky-harbour.md) · [Wayfinder](game-systems/wayfinder.md) · [Artwork](game-systems/sky-harbour-art.md)
- **Venture Atlas** · [Plan a session and follow 34 stories](game-systems/ventures.md) · [The Bell Below](game-systems/below.md) · [Field notes](game-systems/field-notes.md)
- **Minoc** · [The Fall of Minoc and the Herald](game-systems/fall-of-minoc.md) · [Wildlife, tactics and commerce](living-frontier.md)
- **Player workshops** · [Arcane Codex and Architect’s table](game-systems/arcane-workshop.md)
- **Town life** · [Living towns](game-systems/living-towns.md) · [Caravans and settlements](game-systems/frontier.md) · [Seven Ports](game-systems/seven-ports.md)
- **At sea** · [Living coast](game-systems/living-coast.md) · [The Lantern Watch](game-systems/lantern-watch.md) · [The Haunted Tide](game-systems/haunted-tide.md)
- **Encounters** · [Creature Hunt](creature-hunt.md) · [The Unlit Lantern](game-systems/bridge-watch.md) · [The Northern Lights](game-systems/northern-lights.md)
- **Magic** · [Astral Archive](game-systems/astral-archive.md) · [Arcane Stage](game-systems/arcane-stage.md)

## Run a shard and use GM Land

| Task | Guides |
| --- | --- |
| Launch and update | [Launchers and environment](../tools/README.md) · [Production security](operations/production-security.md) · [Release checks](operations/field-release.md) |
| Recover a world | [World boot](architecture/world-boot-recovery.md) · [Transaction recovery](architecture/transaction-recovery.md) · [Login and saves](architecture/login-and-save.md) |
| Try a change in isolation | [First GM Land session](admin/gm-land.md) · [Playground](nodeuo-playground.md) · [Ember Vault](admin/green-acres-vault.md) · [Compare images](admin/gm-land-images.md) |
| Populate a shard | [World setup](admin/world-setup.md) · [Installed content and local changes](admin/content-layers.md) · [Admin checks](admin/admin-audit.md) |
| Design items and characters | [Item Studio](admin/item-studio.md) · [NPC Studio](admin/npc-studio.md) · [Fitting room](admin/dressing-room.md) |
| Check imported artwork | [Equipment and forms](admin/item-studio.md#reading-the-classic-world-preview) · [Creature animations](admin/npc-studio.md#compare-animations) · [House and boat blueprints](architecture/multis-housing-boats.md#refreshing-an-extracted-catalogue) |
| Inspect and recover | [World inspector and time machine](admin/inspector.md) · [Load, interoperability and save rehearsal](operations/shard-readiness.md) |
| Build and rehearse | [Atelier](atelier.md) · [Isometric world editor](admin/iso-world-editor.md) · [Director](admin/director.md) · [Moderation and approvals](architecture/platform-operations.md) |
| Manage assets | [Artwork and extraction](../README.md#artwork-and-extraction) · [Originals character sets](architecture/originals-characters.md) · [Assets workbench](assets-workbench.md) · [KTX2 conversion](../packages/extractor/ktx2-readme.md) |

## Scripts and game systems

- **First script** · [Getting started](scripting/getting-started.md) · [Script Studio](scripting/script-studio.md) · [Examples](scripting/examples.md) · [API reference](server-scripting.md)
- **World data** · [Script package](../apps/scripts/SCRIPTING.md) · [Configuration](scripting/configuration.md) · [Data files](../apps/scripts/src/data/README.md) · [Skills](../apps/scripts/src/skills/README.md)
- **Activities** · [Catalogue](game-systems/overview.md) · [Authoring tutorial](game-systems/authoring-tutorial.md) · [Runtime API](game-systems/runtime-api.md)
- **Client and server** · [Gumps](scripting/gumps.md) · [Protocol extensions](architecture/nodeuo-extensions.md) · [Housing and boats](architecture/multis-housing-boats.md)
- **Engine** · [Content boundaries](../apps/server/src/content/ARCHITECTURE.md) · [Server systems](../apps/server/src/systems/README.md) · [Module ownership](architecture/hotspot-boundaries.md)

## Performance and verification

- [Performance measurements and limitations](operations/optimization-scope.md) · [2D animation](operations/perf-2d-results.md) · [3D and UI](operations/perf-3d-ui-results.md) · [Extraction](operations/perf-extractor-results.md) · [Server](operations/perf-server-results.md)
- [Performance lab](architecture/performance-lab.md) · [Adaptive quality](architecture/performance-slo.md) · [Mixed clients](architecture/server-pressure.md)
- [Login waves](../tools/audit/mixed-entry.md) · [Outbound queues](../tools/audit/outbound-pressure.md) · [Crowd visibility](movement-visibility.md) · [NPC decisions](ai-pressure.md)
- [Reference setup](reference-sources.md) · [Field rehearsal](field-rehearsal.md) · [Visual comparisons](visual-tour.md)
- Historical results are preserved in [the v1.3.2 audit archive](https://github.com/nerdrip/nodeuo/tree/v1.3.2/docs/audits). Use the [current checks](operations/field-release.md#check-a-candidate-locally) to evaluate a new build.

## Optional 3D view

| Topic | Guides |
| --- | --- |
| Play | [Controls](diorama.md) · [Gallery](diorama.md#screenshot-gallery) · [Field guide](3d-legends.md) · [Bestiary Island](3d-island.md) |
| Creatures | [Bestiary](3d-bestiary.md) · [Wildlife](3d-fauna.md) · [Actor motion](3d-living-actors.md) · [Riders](3d-riders.md) · [Magic](3d-schools.md) |
| Environments | [Districts](3d-living-world.md) · [Distant scenery](3d-horizon.md) · [Weather and caves](3d-atmosphere.md) · [Sound](3d-audio.md) |
| Models | [3D Studio](3d-studio.md) · [Model catalogue](3d-model-coverage.md) · [Equipment](3d-gear-models.md) · [World objects](3d-world-models.md) · [Heads](head-models.md) · [Credits](../apps/client/public/client-rigs/CREDITS.md) |

## Contributing

[Contribution guide](../CONTRIBUTING.md) · [Code of conduct](../CODE_OF_CONDUCT.md) · [License](../LICENSE)

- Keep root docs focused on onboarding and public project expectations.
- Keep module-specific docs next to the module they describe.
- Update documentation in the same change as public behavior changes.
- Never document a workflow that requires committed proprietary UO assets.
- If a README becomes stale, fix it or link to the canonical current document.
