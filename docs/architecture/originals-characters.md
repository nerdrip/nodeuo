# Originals characters in the 2D client

A player and an NPC use the same appearance path when their current humanoid body and equipment match. The 2D client reads an optional `characterSets` object from the Originals index, keyed by decimal body ID. The server sends the usual body, layers, graphic IDs and hues. Switching graphics leaves character saves unchanged. Classic and custom body replacements bypass this path.

## Using a published pack

Start with the [standard extraction](../../packages/extractor/README.md). It supplies the Classic assets. Originals requires a separate private pack. Place it under `apps/client/public/custom/nodeuo-originals/` with `index.json` at its root. Keep the index, its shards and all referenced files together. For Wardrobe v2 this includes the world manifests in `characters/`, paperdoll manifests in `fits/` and shared PNGs in `art/characters/`. Players only need the published files. The source sheets stay with the maintainer.

Select **NodeUO Originals** in the client. A production build uses a generated runtime catalogue. After changing the installed pack, run `pnpm --filter @uo/client build` again. By default the local build links the art directory. Set `GFXV2_DIST_COPY=1` for a portable build.

## Wardrobe v2

The local pack covers human, elf and gargoyle players and NPCs (400, 401, 605, 606, 666 and 667). It replaces the former bank of individually fitted world frames. Keep the two Savage monsters (183 and 184) even if an older layout stores them under `art/mobiles/player`.

| Surface | Coverage |
| --- | --- |
| World | Two builds, five drawn facings mirrored to eight directions. Each build shares the source poses between races. The diagonal bow draw uses the profile pose to keep the weapon pointing towards the target. Each frame registers the belt, hands, crown and shoulders. Hair, headwear and outerwear use side and back views. Rings and bracelets use small hand attachments. The face is part of the body drawing. |
| Movement | The [gait builder](../../tools/content/originals-wardrobe-gait.mjs) registers opposite foot contacts and arm swing for eight walking and six running phases per facing. Arm and shoulder tracks follow both fidgets, directed and area spells, a hit, a bow and a salute. Mounted groups 23–29 use an upright seat, a forward seat and three attack poses. Seated characters use a chair pose. |
| Airborne gargoyles | Local groups 62–72, 75 and 76 cover travel, hovering, combat, casting, hits, landing, takeoff and blocking. Three additional wing poses reuse the hovering drawing, giving 38 poses per facing. The flight sampler adds vertical displacement to the entire figure. |
| Death | Groups 21 and 22 end in different prone drawings. When the client sees the death, the 0xAF handler captures the current equipment and facing. The [corpse renderer](../../apps/client/src/renderer/originals-corpse.js) plays the remaining part of a 420 ms fall on the lootable item. Reduced motion skips to the last frame. A client arriving later with only the corpse item can show the final pose without the former equipment. |
| Paperdoll and NPC portrait | Six illustrated bodies with the creator’s hair, beard, horn and jaw options, jewellery and equipment. Both surfaces use the same item and slot bindings, garment coverage and stacking order. Multiple items share each drawing and can use different dyes. Server IDs and clickable serials remain distinct. |
| Other equipment or actions | The standard renderer supplies the whole unsupported pose. The two surfaces choose their coverage independently. A custom body override bypasses this pack. |

### Clothing catalogue

The [design registry](../../tools/content/originals-wardrobe-designs.mjs) resolves each equipment layer and animation number together. It distinguishes missing animation numbers by item ID for waraji, tabi, trousers and kimonos. A fur cloak, a corsage and mushroom earrings have independent fittings even where the source catalogue shares a number. The same apron can be sold on more than one layer.

The December 2026 local catalogue has 765 clothing, armour and accessory bindings. These include 17 alternate orientations for scripted outfits whose tiles lack the wearable flag, the travel pack (0xAF9E on layer 20) and a compatibility binding for 0x13D5 gloves stored on layer 13 in older saves. Layer 21 remains the inventory backpack. There are 415 designs including alternate apron slots, with 412 distinct frontal images per body. The six bodies share two sets of garment registrations. Gargoyles also have articulated wing armour. Its paperdoll plate can select a `winglessBody` to avoid drawing two sets of wings. Names, orientations and dyes can share a design. These figures exclude handheld objects, hair and beards. Custom shard items need a registry entry if their layer and animation have no matching cut.

The [barber](../../tools/content/originals-wardrobe-barber.mjs) and [horn fitter](../../tools/content/originals-wardrobe-horns.mjs) keep all 62 non-empty creator choices distinct within their respective menus, including the crown and jaw interpretations of 0x42B0. The pack carries 88 hair and facial hair bindings including NPC variants. With clothing and both hand slots this gives 1,266 layer and graphic pairs on each of the six bodies. [Item Studio](../admin/item-studio.md) can assign different existing patterns to the map and the paperdoll.

The same catalogue has 413 bindings for the two hand slots. The 252 slot variants use 245 drawings, including 29 shields. Two ground orientations often describe one weapon. Several distinct weapons also share an animation number. Check item IDs when adding to the [blades](../../tools/content/originals-wardrobe-blades.mjs), [polearms](../../tools/content/originals-wardrobe-poles.mjs), [shields and impact weapons](../../tools/content/originals-wardrobe-shields.mjs) or [archery and handheld objects](../../tools/content/originals-wardrobe-relics.mjs) registries. The build rejects unknown handheld designs. It reports the two hand slots in `coverage[body].hands`.

## Atlas contract

`characterSets[body].world` points to `/custom/nodeuo-originals/characters/world-<body>-<sha256>.json`. See [the parser](../../apps/client/src/assets/originals-character-set.js) and [the packer](../../tools/content/originals-wardrobe.mjs) for an executable example.

* Set `format` to `nodeuo.character-world`, `schemaVersion` to 1 and `wearer` to the numeric body ID.
* Each atlas declares a file under `art/characters/`, its physical dimensions `w` and `h`, and integer pixel scale. A decoded sheet is shared across actors and frames until the final texture is evicted.
* A layout maps a numeric animation group (or `*` for equipment) and facing 0–4 to an ordered array of crops. Each crop gives physical pixels `x, y, w, h` and a pivot `cx, cy` measured from its top left to the feet. Each part selects an atlas index, layout and optional sheet offset `dx, dy`. The client converts the pivot to the same units as its native feet.
* Parts have a default depth `z`. Each drawing can override it, allowing an item to move from behind the body to the front. Depth 0 normally represents the body. The body drawing supplies the shadow silhouette. Shirt, trouser and shoe masks cover the inked base in the same pose.
* A part's `dye` can be `full`, `partial`, `none` or `skin`. The `mix` fraction runs from 0 to 1. The renderer takes the skin hue from the mobile and clothing hues from the equipped items.
* An attached part uses a named point from the body crop. A point is `[x,y]` or `[x,y,z]`. Explicit crop depth takes priority. Slot rules may specify `hide` to cover inner garments. Cycles are rejected.
* A shirt, tunic or robe rule may reference a second part in `cuffs`. It follows the arm tracks independently of the chest pivot. The outermost visible pair of sleeves inherits the item's hue, including during a fall. The renderer reserves bit 30 for this drawing and leaves network equipment unchanged.
* Attached crops optionally specify integer rotation `turn` in degrees (−180 through 180) and scale factors `sx` and `sy` (0.2 through 2). The crop pivot is the grip or collar. The sampler converts the body point through the inverse rotation and scale so the grip stays on the hand. Mirroring reverses the angle. Both uniform and varying tracks share the body phase, including a server-supplied frame count.
* For non-static one-shots, the renderer samples the animation over the duration sent by the server, including fractional tick progress. Explicit group 9 without a one-handed weapon can select group 12, 13 or 14 for recognized two-handed weapons. A specific server attack still takes precedence.
* Attached equipment can provide a local `frames` array with up to 4096 crops and transforms. Its layout then contains zero-based indices into that array. The parser compiles each referenced frame once. Ordinary tracks still use inline frames. Ship the updated client together with the new pack.
* The bow and crossbow use an extra grip at the other palm during the draw. The builder projects the string between the two painted hands. Occlusion can move it behind the body. Rotating an already drawn weapon off that axis would separate the string from the hand.
* A mounted body crop supplies `saddle` and `knee`. The client places the entire dressed figure at the current mount contact. In front, rear and oblique views, a small mesh samples the same mount texture over the far leg. The near hand and shield remain available above it. This path requires an Originals rider with a registered saddle.
* Each look gives a body part and slot rules. A rule maps an array of item IDs to one named part. Slots are required unless listed in `optional`. Declare tiny omitted accessories explicitly in `ignore`. Put more specific looks first. Matching stops at the first compatible outfit.
* The existing action clock chooses direction and phase. A part with fewer drawings is sampled proportionally. Every visible part must resolve together. For a cold replacement sheet, the renderer can retain the complete previous pose for up to 350 ms. Unknown gear and missing actions immediately take the standard path.

## Paperdoll contract

`characterSets[body].paperdoll` points at a `nodeuo.original-paperdoll-fit` manifest in `fits/paperdoll-<body>-<sha256>.json`. Use `registration: "front"` and assign each wearable an `itemOverrides[itemId].gumpId`. Where the same ID belongs to multiple slots, `layerOverrides[layer][itemId]` takes precedence. Each plate uses a transparent 260 × 237 logical canvas at 4× scale, with a shared origin and its own alpha mask for hit testing. The existing controls retain the original inventory item serial and server layer.

The [portrait stance](../../tools/content/originals-wardrobe-stance.mjs) fixes both fists at rest, including when the equipment changes. The wearer's right hand is on the viewer's left at (190, 452) on the 4× canvas. The other hand sits lower at (532, 498). Each pose uses the same head and clothing registrations across the three races. The [body builder](../../tools/content/originals-wardrobe-posed-body.mjs) combines the torso, angled legs and separate bent arms. For elves and gargoyles it clips the round ears along the cheek contour of each base head before adding the pointed pair. The same cut applies to the alternate body used with wing armour. The shared human drawing stays intact. The [sleeve fitter](../../tools/content/originals-wardrobe-raised-sleeves.mjs) follows the shoulder, elbow and wrist and restores the garment below the former cuff.

Fit short cuffs above each elbow, following the two arm angles separately. Animation 913 uses a sleeveless cut in the shirt slot and gathered sleeves in the tunic slot. In the [footwear table](../../tools/content/originals-wardrobe-forge.mjs), register each pair at the knee, calf, ankle and toe before projecting the stance. Check both bare ankles and long trousers. The [banker](../admin/npc-studio.md#make-a-village-banker) wears this doublet with shoes and a feathered hat by default.

The [headwear fittings](../../tools/content/originals-wardrobe-millinery.mjs) register the inside band against the forehead. `portraitFits` gives the top and optional width and height in the straight 4× drawing before the stance transform. Check the temples and both eyes on each build. Tassels, bells and the back edge of a brim can extend below the band. The map uses independent `brimDrop` values in source pixels from front to back. Poses 33 and 34 retain the reference pivot as the face turns upwards.

The [prop fitter](../../tools/content/originals-wardrobe-raised-props.mjs) seats upright weapons, spellbooks, bows and crossbows in the right fist. Shields and lanterns use the left hand. A paired weapon occupies both hands on one clickable plate. The `hand` mask uses 1 for the wearer's right hand, 2 for the left and 3 for both. When two equipped items need the same fist, layer 1 switches to its `alternateHand` plate. With a second item equipped, a paired weapon uses its single right-hand plate to free the left fist. These swaps preserve server slots, hit targets and dye channels. The map renderer resolves the grip on each pose separately, keeping paired props on free hands and adjusting depth around the head. The client can still read older packs with `grasp` and `grips[mask]` alternatives for the lowered stance.

Set `requireItemBinding: true` for generated plate IDs. An item without a Classic gump can still resolve through its binding. A numerical match with a generated ID alone cannot select a plate. The flags `coversHair`, `coversBeard` and `coversShirt` suppress inner layers on the fitted figure. A neck guard may cover the beard. Capes and quivers go behind the body. The `coversHands` flag moves gloves above skirts, robes and belts while preserving the original order of kilts in the same slot. Rings and bracelets sit above gloves. The source alpha around each hand leaves the fingers visible over the held item.

For a pose tailored to a specific outfit, `paperdollOutfits` may additionally map an ascending, hyphen-separated list of item IDs to another manifest. Its `outfitKey` must match the key. Backpack and mount are excluded. Both UI paths try the exact pose, the general character set, then the previous full paperdoll. A partial set never gets combined with an unrelated body.

## Rebuilding the local pack

The optional art pack is local and excluded from Git. Keep the source art and provenance with the pack. The builder reads the following PNG sheets under `apps/client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/`.

* `registered`, `woman`, `poses` and `actionwoman` supply the world poses. Update [the registration table](../../tools/content/originals-wardrobe-anchors.mjs) when changing a sheet.
* `fighters`, `fighters-f`, `riders` and `riders-f` supply the additional combat and mounted actions. [Registration and stirrup fitting](../../tools/content/originals-wardrobe-actions.mjs) use source pixels before the clothing masks are extracted. [Action sequences](../../tools/content/originals-wardrobe-motion.mjs) also control shield projection, weapon angles and the three cape shapes.
* `sprint`, `sprint-f`, `spell`, `spell-f`, `fall` and `fall-f` add running, hovering, spell and gesture poses, and the two falls. [Joint registration](../../tools/content/originals-wardrobe-gestures.mjs) includes the head and chest lean. [Archery](../../tools/content/originals-wardrobe-archery.mjs) uses each weapon's own limbs or stock, plus a moving arrow and bowstring.
* The [textile builder](../../tools/content/originals-wardrobe-textiles.mjs) projects each cut onto fitted moving panels or masks for both builds. A family shares the same pivots, with a different atlas offset for each design. The base and small attachments use 3× resolution, baked textiles use 2× and paperdolls use 4×. All texture edges stay within 4096 pixels. The optional `d` and `pose` on each frame identify the source facing and pose for audits.
* Clothing and accessories add 31 private source sheets. `forge-*` supplies footwear, lower garments, gauntlets and arm armour. `tailor-*` supplies shirts, torso armour, sashes, dresses and robes. `millinery-*` supplies headwear and back equipment. Headwear uses front, profile and rear drawings, with oblique views sharing a neighbouring angle. `collars`, `finery`, `trinkets` and `sashes` provide masks, jewellery, talismans, waist pieces and aprons.
* The armory adds 24 private sheets. Keep six `blades-*`, five `poles-*`, eight `shields-*` and three `relics-*` sheets with `grip-hands` and `grip-gauntlets`. The raised stance also requires `stance-arms.png`, a separate painting of the left and right arms for both builds. The world renderer projects the shield face, edge and back from separate drawings.
* `barber-hair`, `barber-beards`, `barber-cuts` and `gargoyle-horns` supply the additional styles. `journey-pack` provides the travel pack worn in the cloak slot.
* `bases` and `trousers` supply the frontal bodies, trousers and shorts.
* `heads`, `garments`, `gear`, `details`, `mantles`, `attire` and `armory` supply hair, clothing and equipment. Keep the matching `gear-color.jpg`, `garments-color.jpg` and `details-color.jpg` alongside them. The [sheet reader](../../tools/content/originals-wardrobe-sheets.mjs) restores polished highlights lost during background removal.
* `head-profile`, `head-back`, `outer-facing` and `attire-facing` supply the additional angles. The [garment builder](../../tools/content/originals-wardrobe-garments.mjs) registers these against the world poses. The [portrait builder](../../tools/content/originals-wardrobe-portraits.mjs) fits the frontal pieces independently.
* The [item catalogue](../../tools/content/originals-wardrobe-items.mjs) combines `apps/client/public/assets/tiledata.json` and `apps/scripts/src/data/config/item-types.json`. This includes configured equipment missing a wearable flag. Regenerate after changing either input. The packer does not read or rebuild any Classic sprites.

Install the base pack before running the builder. Even a dry run reads its existing `index.json` to calculate the digest needed for publication.

```powershell
node tools/content/originals-wardrobe.mjs
```

The dry run assembles the pack in memory. Review the paths, sizes, `coverage` and `index` fields in its JSON output. The [coverage check](../../tools/content/originals-wardrobe-coverage.mjs) compares the frontal idle pixels and portrait files for each layer on every body. It rejects missing bindings, empty map crops and accidental reuse within a slot. Inspect overlays and motion separately, since distinct files can still be misaligned.

To publish, pass `--publish` followed by the lowercase SHA-256 digest from `index` to the same command. The writer takes the Originals lock, checks the current digest, verifies the immutable art and manifests on disk, then rechecks the digest before replacing the index. If the digest has changed, review a new dry run.

Use a sharded Originals pack with the old player animation banks retired. The publisher rejects `wearableFits`, `wearableOutfits` or `creatureAnimations` entries for the six bodies and ghosts 402 and 403. It also rejects any remaining `equipmentAnimations` entries. The [publisher](../../tools/content/originals-wardrobe.mjs) checks the allowed humanoid creature banks separately.

## Verification

Inspect the published pack in the [Fitting room](../admin/dressing-room.md) and in the client. The admin samples the same pose tracks, hand assignments and sleeve order as the world renderer. A character equipment plate with explicit `full` dye uses the whole hue ramp even when the Classic item is marked for partial dyeing. Skin and trim masks retain their own dye rules. Portrait arms use source-over compositing against the wings. Full aprons have separate front and rear straps. The world base sheets still include starter clothing, boots and hair where no outer layer covers them.

* `pnpm originals:check --required` checks the base library and samples PNGs. Its `--full` option expands the image check for the formats it reads. Neither mode follows `characterSets`.
* `node tools/content/originals-wardrobe.mjs --verify` requires the private source sheets, matching tile data and the same Sharp version. It rebuilds the expected Wardrobe files in memory, compares all six pairs of references and every expected file byte for byte, and checks the active mobile pages for obsolete layers. It allows only the two Savage monster directories under `art/mobiles/player/`.

Run the client and extractor tests from the repository root. Tests that inspect local item coverage or the published poses skip when their inputs are absent.

```powershell
pnpm --filter @uo/client exec vitest run originals-character mobile-continuity
node --test "packages/extractor/test/originals-wardrobe-*.test.mjs"
```
