# World setup

Open **World → World setup** (`/#world`) as an Admin to populate existing terrain. For terrain, statics and tile changes use the [ISO world editor](iso-world-editor.md) at `/editor`. For placement records and rules open **Content → Catalogues** at `/studio`. The terrain, catalogue and backup links open in a separate tab so the current plan stays available.

## Check placement sources

**Placement catalogues** links to the [local change editor](content-layers.md) for decorations and doors, signs, teleporters, regional NPCs and XML spawners. Each link shows how many local replacements, additions and hidden records are saved. The stage totals above use the active scripts. Reload scripts if needed, then refresh the plan after publishing. A plan opened before a content publication or reload must be reviewed again.

Regional NPC totals use the first explicit location or the character's regional anchor. Restoring a source leaves existing world objects and characters in place. Use the World Editor to change the saved world itself.

## Populate a new shard

1. Check the current item, mobile and spawn group counts. **Awaiting full setup** means the normal spawn tick is paused. The world may already contain manually placed objects or the results of a partial run.
2. Select all six facets and all stages for a first full run. To inspect a smaller area, clear the facet list, tick one facet and choose a preset below. You can change individual stages after choosing a preset.
3. Review the source counts and plan. Counts come from the active command’s catalogues. A single row can place several objects or match an existing one. **Runtime** stages depend on the loaded scripts. A zero count on one facet can be normal, for example shrines are on Trammel. **Missing** indicates no source rows anywhere for that stage.
4. Choose **Review plan**. Verify the facets and stage list in the confirmation before applying the changes. Cancelling leaves the live world alone. A session may require a fresh password confirmation.
5. Check **Last command**, the save result and the command log. Only a full pass with all stages successful enables the normal spawn tick and records the new content version. Selecting XML spawners may place vendors immediately even during a partial run.

| Preset | Stages |
| --- | --- |
| Towns | Decorations, signs, doors, regional NPCs |
| Travel | Teleporters, moongates, shrines |
| Population | XML spawners, regional NPCs, quest NPCs |
| Quests & secrets | Doors, QuestNPCs and RuntimeLandmarks, including published puzzle trails |

**Save selection** keeps the chosen facets and stages in this browser. **Load selection** recalls a compatible selection without executing it. Review the plan again after a catalogue or shard state change.

## Quests and secrets

Expand **Quests & secrets** for a breakdown of the current registries and placement providers. Classic and ML quest IDs overlap. The stock catalogue has 154 adventures with destinations and payouts. A full rebuild checks required providers and reports unresolved built-in definitions. See the [quest coverage report](../game-systems/quest-registry-audit.md) for sources, dispatches and rewards.

Use **World → Puzzle Studio** (`/puzzle-studio`) to duplicate a built-in story or create a trail. A draft belongs to the shard's local library. Publication adds the adventure to future world builds and synchronizes its sites on a fully populated shard. If the world save fails, use **Sync world** after fixing the reported problem. Use **Export JSON** to download the local `puzzle-trails.json` and keep it alongside the SQLite backup. Restore the file into the shard save directory while the server is stopped. Editing a published trail starts players on the new version and preserves titles already earned. The [player and editor guide](../game-systems/puzzle-trails.md) includes a starting point in Britain.

For existing worlds, review the [Create World 8 audit](../game-systems/createworld-audit.md). The **Quests & secrets** preset updates only the selected stages. A shard-wide version upgrade requires every stage on every facet.

## Repair and recovery

On an already populated shard, **Review repair** uses the command’s existing placement and repair logic. It can correct generated records or fill missing ones. A partial repair keeps the previous full content version. Use all facets and all stages to upgrade a populated shard.

Each run requests a save. A failed stage can leave partial changes. If saving fails, check the server log and disk space, then use **Save world now** after resolving the cause. The browser waits up to three minutes for a response. After a lost connection or timeout, refresh and check server activity and the log before retrying. The server may still be saving.

**Destructive actions on all facets** ignore the current selection. Review backups under **Server → Operations → Storage** (`/#operations/storage`) first. **Recreate world** removes generated content, despawns groups and repopulates every facet. **Wipe world** removes all NPCs, houses, spawners and world items. Accounts, player characters and carried or equipped items survive.

## Verification

Run the following from the repository root. The browser check starts an isolated loopback admin server with a temporary save directory, populates travel sites on Tokuno, reloads the save, checks for duplicates on a second pass and cancels both destructive operations.

```sh
pnpm --filter @uo/server exec vitest run admin-world-setup createworld-spawners quest-landmark-upgrade
node tools/audit/createworld-integrity.mjs
node tools/audit/world-setup-browser.mjs
node tools/audit/createworld-cycle.mjs
```
