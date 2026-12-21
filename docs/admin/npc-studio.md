# NPC Studio

Open **Content → NPCs & mobs** from the admin panel or [open the local editor](http://127.0.0.1:2596/npc-studio). Sign in as an Admin. Select **NPCs** for townspeople and services or **Mobs** for creatures. Search by name, ID, role or body number.

## Compare animations

Select **Mobs** and pick a creature to see its animation in the editor. Select **Animations** for a read-only list of available bodies. Open [body 59](http://127.0.0.1:2596/npc-studio?body=59) to try the dragon. Change the action and facing, pause playback and drag the frame slider. A body can have several definitions, each with its own gameplay behaviour. Editing one requires selecting its definition.

**Classic**, **Originals** and custom frames depend on the files installed for that body. Unavailable sources are omitted. Use [Assets → Animation files](../assets-workbench.md) to import or restore frame files. The file editor links back to the same body in the player.

## Edit, duplicate or restore

[Item Studio](item-studio.md) uses the same controls.

| Filter | Meaning | How to use it |
| --- | --- | --- |
| Default | Installed server, library or script definition | **Save override** changes the behaviour associated with this ID. |
| Override | Local replacement for an existing ID | **Compare & restore** shows the original and the changes. **Restore default** removes this one override after confirmation. |
| Custom | Independent definition with its own ID | Use **New** or **Duplicate** and choose a unique ID. Further saves update this record. |

**Discard** drops the unsaved draft. An ID is fixed after publication. If the editor reports a conflict, refresh the catalogue and reapply the edit. An override whose original script or library has been removed can be compared and restored once its source is available again.

## Make a village banker

1. Open [banker](http://127.0.0.1:2596/npc-studio?kind=npcs&id=banker) and choose **Duplicate**. You can also search by definition ID and press Enter to open the first result. If you have unsaved edits, confirm **Duplicate** to keep them in the copy and leave the original intact. Set the ID to `village-banker`. Enter a name, title, body, hue and notoriety. Retain the banker behaviour and service.
2. In **Stats**, set the starting and maximum hit points. Ranges are rolled for each new spawn. **Skills** takes displayed game values such as 82.1.
3. In **Outfit**, choose a preset or customise the pieces. Add an item by its definition to follow future item edits. Use a graphic and explicit slot for a fixed appearance. Two pieces cannot occupy the same slot. **Automatic** uses the role's outfit where available. **No outfit** explicitly disables clothing.
4. Check the paperdoll. Humanoids have Classic and, when the local pack is available, Originals previews. Other bodies use the animation player with the selected hue. A missing preview indicates incomplete graphics, an unavailable frame or an unsupported combination.
5. Save and copy the command. In game, use `[spawnnpc village-banker` and try saying `bank` nearby. Published NPC changes apply to future spawns. Existing characters keep their own saved state.

For a creature, start with [dragon](http://127.0.0.1:2596/npc-studio?kind=monsters&id=dragon). Review the AI, aggression range, attack interval in milliseconds, damage, resistances and taming settings. **Loot** supports named tables or item drops with an amount range and percentage chance. Test with `[spawnmob dragon` or the command for your new ID.

## Give a profession several outfits

The installed banker wears **Noble**, the mage wears **Mage** and the farmer wears **Peasant**. Their default clothes stay in place until you save an override. The same tools work on custom definitions and humanoid mobs.

1. Find the exact definition, for example `banker`, and open **Outfit**. Use **Fitting room** to edit a single fixed outfit, or **Create variants** to start a list with the current clothes.
2. Name the first variant. **Duplicate outfit** copies its equipment and weight. **New** starts empty. A list can hold 1–16 distinct names. Give every variant at least one piece and a whole weight from 1 to 100.
3. Choose a variant and open **Fitting room**. Change equipment and colours or load a set saved in this browser. You can compare bodies and skin tones there. **Use outfit** returns only the equipment and its hues to the selected draft. **Cancel** leaves the draft unchanged. To change the actual body or skin, use **Profile**.
4. Check **Chance** and **Test draw**. A weight of 3 for a teller's day outfit and 1 for an evening outfit gives each new spawn a 75% or 25% chance respectively. The server draws a whole outfit together. Test draws only change the preview.
5. Choose **Save override** or save the custom definition. New spawns use the changed list. A saved character keeps the equipment it rolled across restarts. A spawn with its own explicitly assigned outfit keeps that choice.

Each definition has its own wardrobe. For example, `banker-female` is separate from `banker`. You can reuse the same clothes by loading a browser preset in both definitions. Presets become editable copies. A piece selected from **Definitions** retains its item reference and behaviour. Picking a graphic directly keeps its art ID, slot and colour.

Use **Restore default outfit** to put the shipped clothing back in the current draft while keeping other edits. Save to publish that change. **Compare & restore** applies to the whole definition.

## Where the server stores changes

Paths below are relative to `apps/scripts/src/data/` in the active scripts directory.

| Directory | Contents |
| --- | --- |
| `config/` | Installed `items.json`, `npcs.json`, `monsters.json` and import libraries. The editors leave these files intact. |
| `local/overrides/` | Complete replacement records, one array per catalogue. Restoring a record reveals the currently installed default. |
| `local/custom/` | New records in independent `items.json`, `npcs.json` and `monsters.json` arrays. |

The local directories are created on demand and ignored by Git. Include them in deployment backups alongside the save directory. A server update can change the default under an override. Review the comparison before restoring. Files manually edited in `config/` are treated as the installed base.

The two studios save with version checks and request a script reload. A failed activation rolls back the file and retries the previous content. Each local file keeps five adjacent backups. If no runtime is attached, reload scripts before testing. Content Studio, Director and the JSON editors read the merged arrays. Publishing through them also routes changes to local files. The import catalogues are read-only.

**Content → Catalogues → Profiles** checkpoints a whole configuration. Restoring **Factory defaults** also clears local additions from the active view. Switch back to the working profile to recover them. For one definition, use **Compare & restore** in its studio.

Profiles from older installations are compared with their historical factory snapshot. Changes become overrides and additions become custom definitions. Removed factory entries return. If the active files differ from the recovered profile, the server keeps the installed state in a separate profile. You can switch to the recovered profile or export it. Ambiguous duplicate IDs require manual review before activation.

## Verification

Run `pnpm audit:npc-wardrobe` to test the fitting room, weighted outfits and restore flow. Run `pnpm audit:npc-studio` or `pnpm audit:item-studio` with Playwright and the extracted atlases installed. The browser checks use temporary content and exercise both the installed configuration and a Classic-only fixture. Screenshots are saved under `artifacts/audit/`.
