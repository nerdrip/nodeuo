# Installed content and local changes

Open **Content → Catalogues** at `/studio` or the JSON **Data Editor** at `/data-editor` to change the server's data. The installation includes the ServUO imports and the project's shipped definitions. These form the default layer. The panel leaves those files intact.

| Status | Meaning | How to undo |
| --- | --- | --- |
| Default | The value from the installed pack | No local change exists. |
| Override | A replacement for an existing record | **Compare & restore → Restore default** |
| Custom | A new entry, including a duplicate | Remove the local entry, then publish. |
| Removed | A local instruction to hide a shipped entry in a general catalogue | **Review changes** and restore that entry. |

## Choose an editor

Use the **Content** tab in the main panel. The same navigation appears above each editor. On a phone, use the section selector beside **Admin**. Ctrl+K in the panel opens a specific tool directly.

| Task | Section |
| --- | --- |
| Rules, world placement, gumps, stock and recovery | **Catalogues** |
| Inventory, clothing, equipment and effects | [Items](item-studio.md) |
| Services, AI, creatures, outfits and body playback | [NPCs & mobs](npc-studio.md) |
| Try a whole outfit on several characters | [Fitting room](dressing-room.md) |
| Import or restore an image, frame or multi | [Assets](../assets-workbench.md) |
| Assign a mesh to a graphic or body | [3D models](../3d-studio.md) |

Use **Catalogues → Advanced sources** for file-level work such as inspecting script bindings, editing type tables and comparing several records at once. Existing file and record bookmarks still open the source editor. The section list respects the current role. Game Masters retain the source tools they can access without the Admin-only studios.

## Edit a town

1. Open **World setup → Placement catalogues → Decorations & doors**. It opens the [placement catalogue](http://127.0.0.1:2596/studio?domain=world&file=world%2Fdecorations.json) in a separate tab. Use the record filter and the map and coordinates to distinguish similar objects. Doors and decorations share a source file.
2. Select a record. Change its hue or position to create an override. **Duplicate** starts a separate object. Give it its own location. Removing a shipped placement hides it in the local layer.
3. **Review changes** lists changed, added and hidden entries. Compare the installed value with the draft. A single restore keeps unrelated edits. **Restore entire file** returns the whole catalogue to the installed version, including removal of local additions. Review and publish the draft to make it effective.
4. Refresh **World setup**. If the editor saved without activation, reload the scripts first. Counts reflect the active catalogues on the selected facets. Recheck the plan before applying it.
5. For existing scenery, inspect the saved world in [World Editor](iso-world-editor.md). A template change affects subsequent placement. Repair can add missing records or correct supported generated objects. Restoring a catalogue alone does not move existing chairs, remove old decorations, reroll an NPC's clothes or undo terrain edits.

A regional NPC has a unique ID, a name and a valid region or explicit coordinates. The first explicit location takes precedence. The preview counts the same target as creation. Saved XML spawn groups use their source row positions, so review reordering or removals carefully.

## Profiles and recovery

**Profiles** lists the published local changes by catalogue. Open a file from that list to inspect it. The initial **Factory defaults** profile is locked. The first publication creates a working profile. If a new installation already contains local layers, the panel collects them in a recovered working profile. Switching profiles checkpoints the current working state. Restoring **Factory defaults** clears the active local layers for the whole pack. Restoring the previous working profile brings its changes back. A profile stores content, independently of the world save.

A stale tab cannot overwrite a newer revision. Keep a copy of the draft, reopen the catalogue and reapply the relevant changes. A failed activation restores the earlier layers and tries to load them again. If recovery also fails, inspect the reported error before continuing.

An updated pack can move an original record. The loader matches stable identifiers and checks the original value for positional entries. If it cannot unambiguously locate the target, the runtime warns and uses the installed catalogue for that file. The editors show a conflict and block ordinary changes. Export the profile before discarding work. Repair the local data to keep it, or use **Reset this file** and confirm with `RESET` to clear both local layers for that catalogue.

Legacy profiles containing full files are compared with the historical factory snapshot. The migration retains the old objects for export. It does not rewrite files in the installation. If the installed files already contained earlier direct edits, those edits are part of the installed base until the operator replaces them in code. The panel cannot reconstruct a missing original from those bytes alone.

## Storage

All server paths below are relative to the active scripts directory.

| Path | Purpose |
| --- | --- |
| `data/config/`, `data/world/` | Installed data. Update through code or the import process. |
| `data/local/overrides/world/decorations.json` | Replacements and hidden placements, with original row identities. |
| `data/local/custom/world/decorations.json` | New placements only. Other catalogues follow the same relative path convention. |
| `data/local/{overrides,custom}/{items,npcs,monsters}.json` | Existing definition layers keyed by `definitionId`. |
| `<saveDir>/content-studio-profiles/` | Profile index, history and content objects. |

Back up the active `data/local/` directory and the save directory together. Each changed local file keeps five adjacent backups. Preserve the matching server version as well. A server update changes the installed layer even if an older profile is active.

Use [Item Studio](item-studio.md) or [NPC Studio](npc-studio.md) to edit imported and scripted definitions, including restoring individual records. Their source libraries remain read-only. Entries in a grouped catalogue such as a crafting profession can have separate recipe overrides and additions. A change to a field inside one record, such as a vendor's stock, belongs to that record.

JavaScript source editing, the browser client's bundled layouts, asset overrides, operational settings and live world saves have separate publication and recovery mechanisms. The server JSON layers do not take snapshots of those systems.

## Verification

Run the following checks on a development machine with the local assets and Playwright installed. They create temporary shards.

```sh
pnpm audit:content-layers
pnpm audit:gm-land-catalogues
pnpm --filter @uo/server exec vitest run catalogue-editor content-profile-store layered-catalog-runtime admin-world-setup
```
