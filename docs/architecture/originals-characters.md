# Originals characters in the 2D client

A player and an NPC use the same appearance path when their current humanoid body and equipment match. The 2D client reads an optional `characterSets` object from the Originals index, keyed by decimal body ID. The server sends the usual body, layers, graphic IDs and hues. Switching graphics leaves character saves unchanged. Classic and custom body replacements bypass this path.

## Using a published pack

Start with the [standard extraction](../../packages/extractor/README.md). Place the private pack under `apps/client/public/custom/nodeuo-originals/` with `index.json` at its root. Keep the index, its shards and all referenced files together. For Wardrobe v2 this includes the world manifests in `characters/`, paperdoll manifests in `fits/` and shared PNGs in `art/characters/`. Players only need the published files. The source sheets stay with the maintainer.

Select **NodeUO Originals** in the client. A production build uses a generated runtime catalogue. After changing the installed pack, run `pnpm --filter @uo/client build` again. By default the local build links the art directory. Set `GFXV2_DIST_COPY=1` for a portable build.

## Wardrobe v2

The local pack covers human, elf and gargoyle players and NPCs (400, 401, 605, 606, 666 and 667). It replaces the former bank of individually fitted world frames. Keep the two Savage monsters (183 and 184) even if an older layout stores them under `art/mobiles/player`.

| Surface | Coverage |
| --- | --- |
| World | Two builds, five drawn facings mirrored to eight directions. Each build uses 175 source poses shared between races, including five combat, five riding, five movement, five gesture and five fall poses per facing in addition to the earlier walking and action sheets. The diagonal bow draw uses the profile pose to keep the weapon pointing towards the target. Each frame registers the belt, hands, crown and shoulders. The map uses a default travel outfit, equipment shapes and colour masks. Tiny jewellery and face markers are omitted. |
| Movement | The six-frame run combines contact drawings with four running poses. Arm and shoulder tracks follow each pose during both fidgets, directed and area spells, a hit, a bow and a salute. Mounted groups 23–29 use an upright seat, a forward seat and three attack poses. Seated characters use a chair pose. |
| Airborne gargoyles | Local groups 62–72, 75 and 76 cover travel, hovering, combat, casting, hits, landing, takeoff and blocking. Three additional wing poses reuse the hovering drawing, giving 38 poses per facing. The flight sampler adds vertical displacement to the entire figure. |
| Death | Groups 21 and 22 end in different prone drawings. When the client sees the death, the 0xAF handler captures the current equipment and facing. The [corpse renderer](../../apps/client/src/renderer/originals-corpse.js) plays the remaining part of a 420 ms fall on the lootable item. Reduced motion skips to the last frame. A client arriving later with only the corpse item can show the final pose without the former equipment. |
| Paperdoll and NPC portrait | Six illustrated bodies, shared transparent plates, ten hair shapes, horns and beard. Item and slot select the plate. Multiple items share a drawing, including items with different dyes. Server IDs and clickable serials remain distinct. |
| Other equipment or actions | The standard renderer supplies the whole unsupported pose. The two surfaces choose their coverage independently. A custom body override bypasses this pack. |

## Atlas contract

`characterSets[body].world` points to `/custom/nodeuo-originals/characters/world-<body>-<sha256>.json`. See [the parser](../../apps/client/src/assets/originals-character-set.js) and [the packer](../../tools/content/originals-wardrobe.mjs) for an executable example.

* Set `format` to `nodeuo.character-world`, `schemaVersion` to 1 and `wearer` to the numeric body ID.
* Each atlas declares a file under `art/characters/`, its physical dimensions `w` and `h`, and integer pixel scale. A decoded sheet is shared across actors and frames until the final texture is evicted.
* A layout maps a numeric animation group (or `*` for equipment) and facing 0–4 to an ordered array of crops. Each crop gives physical pixels `x, y, w, h` and a pivot `cx, cy` measured from its top left to the feet. Each part selects an atlas index, layout and optional sheet offset `dx, dy`. The client converts the pivot to the same units as its native feet.
* Parts have a default depth `z`. Each drawing can override it, allowing an item to move from behind the body to the front. Depth 0 normally represents the body. The body drawing supplies the shadow silhouette. Shirt, trouser and shoe masks cover the inked base in the same pose.
* A part's `dye` can be `full`, `partial`, `none` or `skin`. The `mix` fraction runs from 0 to 1. The renderer takes the skin hue from the mobile and clothing hues from the equipped items.
* An attached part uses a named point from the body crop. A point is `[x,y]` or `[x,y,z]`. Explicit crop depth takes priority. Slot rules may specify `hide` to cover inner garments. Cycles are rejected.
* Attached crops optionally specify integer rotation `turn` in degrees (−180 through 180) and scale factors `sx` and `sy` (0.2 through 2). The crop pivot is the grip or collar. The sampler converts the body point through the inverse rotation and scale so the grip stays on the hand. Mirroring reverses the angle. Both uniform and varying tracks share the body phase, including a server-supplied frame count.
* For non-static one-shots, the renderer samples the animation over the duration sent by the server, including fractional tick progress. Explicit group 9 without a one-handed weapon can select group 12, 13 or 14 for recognized two-handed weapons. A specific server attack still takes precedence.
* The bow and crossbow use an extra grip at the other palm during the draw. The builder projects the string between the two painted hands. Occlusion can move it behind the body. Rotating an already drawn weapon off that axis would separate the string from the hand.
* A mounted body crop supplies `saddle` and `knee`. The client places the entire dressed figure at the current mount contact. In front, rear and oblique views, a small mesh samples the same mount texture over the far leg. The near hand and shield remain available above it. This path requires an Originals rider with a registered saddle.
* Each look gives a body part and slot rules. A rule maps an array of item IDs to one named part. Slots are required unless listed in `optional`. Declare tiny omitted accessories explicitly in `ignore`. Put more specific looks first. Matching stops at the first compatible outfit.
* The existing action clock chooses direction and phase. A part with fewer drawings is sampled proportionally. Every visible part must resolve together. For a cold replacement sheet, the renderer can retain the complete previous pose for up to 350 ms. Unknown gear and missing actions immediately take the standard path.

## Paperdoll contract

`characterSets[body].paperdoll` points at a `nodeuo.original-paperdoll-fit` manifest in `fits/paperdoll-<body>-<sha256>.json`. Use `registration: "front"` and assign each wearable an `itemOverrides[itemId].gumpId`. Where the same ID belongs to multiple slots, `layerOverrides[layer][itemId]` takes precedence. Each plate uses a transparent 260 × 237 logical canvas at 4× scale, with a shared origin and its own alpha mask for hit testing. The existing controls retain the original inventory item serial and server layer.

For a pose tailored to a specific outfit, `paperdollOutfits` may additionally map an ascending, hyphen-separated list of item IDs to another manifest. Its `outfitKey` must match the key. Backpack and mount are excluded. Both UI paths try the exact pose, the general character set, then the previous full paperdoll. A partial set never gets combined with an unrelated body.

## Rebuilding the local pack

The optional art pack is local and excluded from Git. Keep the source art and provenance with the pack. The builder reads the following PNG sheets under `apps/client/public/custom/nodeuo-originals/.sources/characters/wardrobe-v2/source/`.

* `registered`, `woman`, `poses` and `actionwoman` supply the world poses. Update [the registration table](../../tools/content/originals-wardrobe-anchors.mjs) when changing a sheet.
* `fighters`, `fighters-f`, `riders` and `riders-f` supply the additional combat and mounted actions. [Registration and stirrup fitting](../../tools/content/originals-wardrobe-actions.mjs) use source pixels before the clothing masks are extracted. [Action sequences](../../tools/content/originals-wardrobe-motion.mjs) also control shield projection, weapon angles and the three cape shapes.
* `sprint`, `sprint-f`, `spell`, `spell-f`, `fall` and `fall-f` add running, hovering, spell and gesture poses, and the two falls. [Joint registration](../../tools/content/originals-wardrobe-gestures.mjs) includes the head and chest lean. [Archery](../../tools/content/originals-wardrobe-archery.mjs) generates the arrow, string and stock around the original bow limbs.
* The builder packs variable-size crops with a gutter. The same coordinates on two pairs of masks cover trousers, footwear, shirt and gloves. All texture edges stay within 4096 pixels. The optional `d` and `pose` on each frame identify the source facing and pose for audits.
* `bases`, `starter` and `doll` supply paperdoll bases and trousers.
* `heads`, `garments`, `gear`, `details` and `mantles` supply the clothing, hair, equipment and capes.
* The item catalogue uses the local `assets/tiledata.json` metadata. The packer does not read or rebuild any Classic sprites.

```powershell
node tools/content/originals-wardrobe.mjs
```

The dry run assembles the pack in memory. Review the paths, sizes and `index` field in its JSON output. To publish, pass `--publish` followed by that lowercase SHA-256 digest to the same command. The writer takes the Originals lock, checks the current digest, verifies the immutable art and manifests on disk, then rechecks the digest before replacing the index. If the digest has changed, review a new dry run.

Use a sharded Originals pack with the old player animation banks retired. The publisher rejects `wearableFits`, `wearableOutfits` or `creatureAnimations` entries for the six bodies and ghosts 402 and 403. It also rejects any remaining `equipmentAnimations` entries. The [publisher](../../tools/content/originals-wardrobe.mjs) checks the allowed humanoid creature banks separately.

## Verification

* `pnpm originals:check --required` checks the base library and samples PNGs. Its `--full` option expands the image check for the formats it reads. Neither mode follows `characterSets`.
* `node tools/content/originals-wardrobe.mjs --verify` requires the private source sheets, matching tile data and the same Sharp version. It rebuilds the expected Wardrobe files in memory, compares all six pairs of references and every expected file byte for byte, and checks the active mobile pages for obsolete layers. It allows only the two Savage monster directories under `art/mobiles/player/`.

Run the client and extractor tests from the repository root. Tests that inspect local item coverage or the published poses skip when their inputs are absent.

```powershell
pnpm --filter @uo/client exec vitest run originals-character mobile-continuity
node --test "packages/extractor/test/originals-wardrobe-*.test.mjs"
```
