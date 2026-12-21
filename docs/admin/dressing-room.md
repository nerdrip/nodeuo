# Fitting room

Open **Content → Fitting room** in the admin panel or visit `/dressing-room` with an Admin account. This is a visual preview. Only named outfits saved in the current browser persist. Trying on clothing leaves characters, inventories and server definitions unchanged.

Select a transforming **Definition**, such as `BloodwormCostume`, to preview its creature on the map. The paperdoll keeps the character and outfit. Remove the item before trying a second transformation. Raw art and NPC outfit drafts only preview clothing. A Classic accessory without a separate world layer can still appear on the paperdoll.

## Fit an NPC

Open the fitting room from the [NPC Studio](npc-studio.md) wardrobe to start with the selected NPC or variant. You can try presets and outfits saved in this browser. Choose **Original NPC draft** in the outfit list to start again. **Cancel** returns without changing the draft.

**Use outfit** sends equipped pieces and their hues back to the draft. Body, skin, animation and graphics mode are for inspection. Save the definition in NPC Studio to publish the outfit. Named items keep their template references. Choosing a graphic directly keeps the graphic and slot without adding a template or its effects. If an imported piece is invalid or its definition has changed, review the warning before applying.

## Try a combination

1. Choose a male or female human, elf or gargoyle in **Character**. **Skin** opens the same hue palette used by the equipment.
2. Start with the town guard, mage, traveller or gargoyle preset, or **Clear** the equipment. The gargoyle preset switches to the corresponding gargoyle body. Changing the body afterwards keeps the current pieces for comparison.
3. Search by name, definition ID, decimal graphic ID or hex graphic ID. Select a source and slot, or use the shortcuts for hair, hats and hands. Definitions include the server’s item bindings. Classic art and installed Originals patterns let you try the underlying assets directly.
4. Choose a piece to equip it. A new item replaces the previous occupant of its slot. Select the piece’s name in **Outfit** to find alternatives, or × to remove it. On small screens use the Preview, Outfit and Catalogue links.
5. Inspect the paperdoll at a larger size with the expand button. Rotate the world view, choose an action, change magnification, pause playback or scrub the frame slider. Eight facings use five source directions and three reflections. Actions include armed movement, unarmed and two-handed attacks, casting and rider poses. Rider poses show the character alone. Gargoyles also have four flight options. The mirrored directions also update equipment draw order.
6. When the local Originals pack is available, switch graphics to compare the same outfit in Classic. Without the pack the graphics switch and Originals catalogue are hidden.

The **i** beside **World** explains a limitation of the current Originals pack. Each body has one base sprite with hair, a shirt, trousers and boots already painted on. You may still see these after clearing the corresponding slots. The **Outfit** list shows what is equipped. Missing art warnings refer only to equipped pieces.

## Colour a layer

Select the colour beside any piece. Choose a swatch or type a UO hue ID in decimal or hex. Search for `SkinHue` or `HairHue` to narrow the palette when the asset library includes these names. Some extracted IDs contain unusual or multicoloured ramps. The paperdoll in the palette shows the effect before you commit. **Natural** uses the original graphic colours, **Cancel** restores the previous hue, and **Apply hue** keeps the colour for that layer. Existing skin and partial-dye flags are preserved when choosing a new colour.

## Save and troubleshoot

**Save outfit** keeps the body, skin, equipment, hue values, appearance bindings and graphics mode in this browser. Reusing an existing name requires confirmation. Select a saved outfit to restore it or delete it after confirmation. The set may be incomplete if the local art catalogue changes.

A preview can show the remaining equipment and list missing layers for either view. Check the source, slot, body, action and graphic bindings in [Item Studio](item-studio.md). Overlapping equipment can cover a piece even if its art is available. The fitting room previews artwork independently of character-specific equip rules. Use [NPC Studio](npc-studio.md) to edit persistent NPC outfits.
