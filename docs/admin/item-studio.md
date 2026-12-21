# Item Studio

Open **Content → Items** in the admin panel or visit [the local editor](http://127.0.0.1:2596/item-studio). The editor requires Admin access. A save may prompt for the password again. Editing the form and previewing an animation do not change the world.

Both studios detect the installed character graphics automatically. With Classic alone, the editor hides the Originals pickers, outfit catalogue and comparison mode. An ordinary edit preserves hidden bindings. Moving an item to another slot while the pack is absent clears its incompatible bindings. Refresh the catalogue after installing or removing the pack.

## Make a wearable

1. Search for `robe` by name, ID, variant, decimal graphic or hex graphic. Press Enter to open the first match. Filter by slot or choose **Outfit templates** to start with a fitted pattern. Templates have a separate count and enter the item catalogue only when you save a definition. Choose **Duplicate** to keep an existing item intact.
2. In **Details**, give the copy a unique definition ID such as `tide-robe`, a display name and an inventory graphic. Select a slot. The graphic is shared by the backpack and the ground. **Match graphic to slot** resets worn artwork and uses the graphic’s natural layer when available.
3. In **Appearance**, select a hue, then compare Classic and Originals if available. Inspect the fit on a male or female human, elf or gargoyle. Change the facing, select an action and pause or scrub the timeline. Five source facings cover the mirrored directions used in game. The preview shows the selected piece in isolation. Use the [Fitting room](dressing-room.md) to check combinations across slots.
4. In **Bonuses**, enter 9 INT and add 7.5 Magery. Equipment adjusts effective attributes and skill checks while worn. The character keeps their base values and training progress. Up to eight distinct skills are supported.
5. In **Effects**, select **Command**, enter `tide` and add a message followed by **Restore mana** with a value of 10. Set the cooldown to 30 seconds. Add an **Equip** message if desired.
6. Save with **Save item** or Ctrl/Cmd+S. After a successful reload, copy the command from the saved definition. As GM or Admin, type `[give tide-robe` to create the item in your pack. Equip it or leave it in an unlocked bag inside the backpack, then type `[item tide`. A raw graphic number would create an ordinary graphic without this identity.

## Pick an appearance

| Field | Meaning |
| --- | --- |
| Inventory graphic | Static item art ID. Also used for the ground and automatic equipment lookup. |
| Colour | UO hue ID. Zero keeps the original colours. Dye masks can protect trim and skin. |
| Classic world | Equipped animation ID. The picker lists animations for this slot. |
| Classic paperdoll | Gump IDs. A male or female override takes precedence over the shared default. The picker offers matching artwork and an option to browse all gumps. |
| Originals world | Item art ID of a fitted pattern on this layer. |
| Originals paperdoll | Independently selected fitted pattern for the paperdoll and NPC portrait. |

Empty overrides use automatic lookup. **Reset to automatic** clears the worn overrides and keeps the inventory art and hue. Numbers can be decimal or hexadecimal. The editor references installed graphics. To add a drawing to Originals, follow the [character pack guide](../architecture/originals-characters.md). The web client uses NodeUO’s modern protocol to receive the extra appearance fields. Standard legacy clients have only their usual equipment data.

An unavailable preview means a local atlas, action or matching pattern is missing. For a custom identity with unrelated inventory art, set both worn views explicitly. A library entry without a standalone graphic can still represent a valid world object.

### ServUO artwork

Use the source filter under **Catalogue** to inspect imported artwork. **Preview variant** changes the preview without modifying the draft. The ID in the form stays at the definition's default.

| Filter | What to expect |
| --- | --- |
| Variants | Pick a beverage, orientation, colour, wand style or effect state. The initial preview uses a deterministic example where ServUO makes a random choice. |
| Multis | Select a blueprint. Boats can have different facings and damage states. The blueprint uses a multi ID, including zero for the north-facing small ship. **Open in Assets** opens that exact design. |
| Add-ons | Inspect the actual parts and their active states. The controller has no inventory sprite. |
| Hidden triggers | Inspect the marker ID without showing the marker as a visible item. A standalone copy needs a new graphic. |
| Set at creation | A house, station, mount or placement tool supplies the ID at runtime. |
| Internal | Engine objects such as the vendor cache or unarmed combat have no standalone picture. |
| Needs graphic | Only an unclassified missing static ID appears here. Check the installed atlases separately if an image fails to load. |

**Duplicate variant** and **Copy component** create a draft with the selected graphic and its applicable hue. For example, search for `Pitcher`, choose **Milk** and duplicate that variant to start with `0x09F0`. Other standalone copies need their own inventory graphic. An explicit replacement graphic removes the imported visual rules from that local record. Restoring the default brings those rules back. A preview of a ServUO state does not by itself add the corresponding game behaviour.

### Verify a ServUO refresh

The reference for this pass is [pub57 at d76bf44](https://github.com/ServUO/ServUO/commit/d76bf4443cf76d081ddaf8f57c87ff33749256af). The [importer](../../packages/extractor/servuo-item-types.js) reads the local C# sources, using [constructor signatures](../../packages/extractor/servuo-item-art.js), [catalogue exceptions](../../packages/extractor/servuo-catalogue-art.js), [add-on layouts](../../packages/extractor/servuo-addon-art.js), [colour defaults](../../packages/extractor/servuo-item-hues.js) and [beverage states](../../apps/scripts/src/_beverage-art.js). It does not execute the C# scripts. Review these rules when changing the reference version. Rebuilding the shipped data leaves local overrides separate.

1. With the reference under `templates/ServUO`, run `node packages/extractor/servuo-item-types.js`. Classic tile and gump data refresh the equipment bindings. Without those atlases the importer retains existing bindings for matching graphics.
2. Run `pnpm audit:item-paperdolls` and `pnpm audit:servuo-item-art` with local assets installed. The latter renders each unique inventory graphic and hue from both shipped JSON catalogues, including parts and variants. It checks multi IDs separately. It always checks Classic and adds Originals when installed. A blank image fails the check. A successful render cannot establish that the object looks right.
3. Run `pnpm audit:classic-equipment` to verify every imported wearable against six character bodies. The check resolves the actual stand group, renders directional strips for equipment without group 4, and tests creature transformations in each installed pack. See `artifacts/audit/classic-equipment/wearables.tsv` and `summary.json` for the results.
4. Run `pnpm audit:item-studio` to exercise the editor in a disposable world. This includes creating an item from a variant, restoring a default and editing with only Classic installed.

**Legacy** identifies older source records still available for compatibility. Short class names are catalogue keys, so nested helpers with the same name share a key. An add-on uses the parts from its own source. Transparent support tiles remain in `servuoArt.nonVisualParts` outside the variant picker. Where a source ID points to the wrong object in this client, `servuoArtId` preserves it for inspection.

### Reading the Classic world preview

- **Show on gargoyle** switches to the corresponding male or female gargoyle. Some weapons only have a gargoyle animation. Classic uses the equipment's own standing action (often 37) on this body. The human and elf previews do not borrow a different weapon.
- Some jewellery, talismans, circlets and other accessories have inventory and paperdoll artwork only in the installed archives. Others have no visible layer from a particular angle. The preview explains which case applies. A manually selected animation that cannot be loaded still reports a missing pose.
- **World form** identifies an item that changes the wearer’s body. Try Idle, Walk and Run to see the creature in each installed pack. The paperdoll shows the original wearer and their gear. A standard costume comes off on damage. Barreraak’s ring and Xenrr’s fishing pole keep their forms until unequipped. `BaseCostume` is a template without a creature.
- Editing the original definition keeps its transformation. A duplicate inherits its artwork only. Choosing the same graphic on a new item cannot grant the original ability.

## Other items and triggers

Choose **New item** and leave **Equipment slot** at **Not worn** for a floor tile. Pick a graphic, clear **Movable**, and add a **Step on** heal and a **Step off** sound. Place the item on the ground using world editing tools. Items in bags cannot trigger floor effects. Enable **Container** to choose a container gump, capacity and weight limit. Hand slots expose weapon skill, damage, speed, range and ammunition. Range 1 is melee. **Two-handed** frees both hands when equipped.

The six triggers are double-click, equip, remove, step on, step off and command. Each runs up to eight actions in order. Available actions include messages, health, damage, mana, stamina, sound and a visual effect on the actor. A lethal effect ends the sequence. A registered lifecycle script can coexist with these rules. Studio effects run first. A command invokes only its configured effects.

Command words are unique per definition and case-insensitive. They start with a letter, allow letters, digits, underscores or hyphens, and have a 32-character limit. The player command checks equipped items first, then accessible items in the player's backpack. Only one copy activates. Double-click and command share one reuse timer per character and definition. Each other trigger gets its own timer. Reloads and restarts clear these timers.

## Storage and recovery

Use the **Default**, **Override** and **Custom** filters to see who owns each entry. **Save override** keeps the ID of the shipped record. **Compare & restore → Restore default** removes only that local override. **Discard** cancels an unsaved edit. **Duplicate** and **New item** create independent definitions. A wardrobe pattern also starts a new definition.

**Scripts** includes live registrations, even those with generated IDs such as `leather-cap@1db9`. The game keeps native functions on an overridden record. **Needs graphic** lists incomplete source entries. Choose valid art before saving one.

The [shared definition storage guide](npc-studio.md#where-the-server-stores-changes) covers local files, backups, upgrades and profile recovery. If another administrator changes the definition, refresh and reapply the edit.

Rules follow the definition ID, including on existing copies. Reloading refreshes definition-owned graphics and equipment metadata. Existing per-instance properties such as name, colour and weapon stats may persist. Test new defaults with a fresh copy. The editor prevents a slot change that would strand a worn item or put it over another equipped item.

## Verify locally

Run `pnpm audit:item-studio` from the repository root with the extracted Classic atlases, the Originals pack and a Playwright browser installed. This starts an isolated admin server with temporary configuration and checks the editor at desktop and phone widths. Screenshots go to `artifacts/audit/item-studio/`. Run `pnpm --filter @uo/server exec vitest run test/item-studio` for HTTP, preview, registration and gameplay tests.
