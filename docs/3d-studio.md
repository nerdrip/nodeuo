# 3D Studio

Sign in with an Admin account and choose **3D models** in the content navigation bar or open `/model-studio`. You can preview and test changes in the GM Land admin panel. Use the main shard's panel to publish models for everyone.

## Start from a 2D graphic

1. In **Assets**, select **Static Art / Items**, **Animation files** or **Multis**. Choose a row and switch from **2D artwork** to **3D model**. The model appears in the detail pane. The asset categories, search and results stay available. Select another row to inspect that graphic in the same view. The same numeric ID can refer to an unrelated body, building and item.
2. **Default** shows generated geometry. A **3D** badge can indicate a built-in animated rig, a published override or a conditional variant. Read the status beside the ID for details. **Inherited** identifies a model supplied by another mapping or pack. **Override** appears for a saved mapping. To create a replacement, choose a preset or use **Import local GLB**. **Draft** marks a private edit. The **Published** list shows the saved variants for the current ID.
3. Review the result, then **Publish override** and confirm. To replace a published mesh, use **Replace GLB**. **Restore default** clears only the base assignment. **Remove this variant** clears only the selected variant.
4. Choose **2D artwork** or press **Esc** to return to the same selection and search. Leaving a modified draft requires confirmation. The 2D artwork, animation frames and building blueprints remain independent.

In a **Catalogues** form that exposes a graphic or body ID, choose **3D** beside the field. In the visual picker, switch to **3D · Models** and select a thumbnail. Both shortcuts open the model in a new tab and leave the original draft and search in place. Switch back to **2D · Select** to choose a graphic for the record. Use the left and right arrow keys to focus a switch option, then press Enter or Space.

Direct links accept decimal and hexadecimal IDs. Try `/assets-workbench?kind=multi&id=0x000A&view=3d` for a ship, `/assets-workbench?kind=animation&id=12`, `/model-studio?kind=body&id=0x000C` or `/model-studio?kind=art&id=0x0B20&variant=hue&match=21`. The **Open 2D artwork** link in the standalone editor opens the corresponding asset library.

## Try a model override

1. In the standalone editor, choose **Lamp post** under **Examples**. **Default** shows the generated geometry for lamp post `0x0B20`. **Preset** previews the example before publication. If the ID already has a published model, **Override** displays that assignment.
2. Select **Runic obelisk**, choose the **Iron** material and pick a tint. Drag to rotate the view and scroll to zoom. With the preview focused, you can also use the left and right arrow keys and `+` or `-`. **Fit view** resets the camera.
3. Compare **Daylight**, **Twilight** and **Midnight**. The preview uses the client's WebGL 2 renderer, local Classic materials and its own scene lighting. In the game, neighbouring objects, weather and the player's art pack also affect the result. The preview automatically fits large models in the frame. The dimensions below it show the model's size in the game world in X, height, Z order.
4. To experiment privately, stay in the preview. With **All instances** selected, choose **Publish override** and confirm to set the fallback model for this ID in the selected family. In the game, open `[3d` or `[fps` and choose **Refresh**.
5. Under **Published**, select the entry, choose **Restore default** and confirm. After **Refresh**, the client rebuilds the default geometry. Removing one entry leaves the others intact.

## Browse the bestiary

Open **Bestiary** in the standalone editor. It reads the live monster and NPC registries. Search by name, definition key, family, decimal body ID or hexadecimal body ID. The filter separates animated GLBs, other active custom mappings, procedural models and generic fallbacks. Coverage reflects the idle body. A model marked as procedural may share geometry with others in its family.

Select a row to open **Specific NodeUO definition**. This rule distinguishes creatures sharing one UO body when the shard provides a matching visual key. A definition draft inherits its active family or base model. Publishing it creates a separate entry. For example, open `/model-studio?kind=body&id=50&variant=definition&match=skeleton`. On a shard that supplies only normal UO data, use **Creature family** or **All instances**. The client can resolve some ambiguous families from the creature name.

## Animate a body

1. Select **Skeleton** under **Examples** to try the local starter rig. Choose **2D** on the timeline to compare it with the local mobile atlas in motion. The comparison uses the nearest available 2D action and one direction. The animations can have different lengths and frame counts.
2. Choose a clip, press **Play** or **Pause**, and drag the timeline to inspect a pose. **Rainfall** previews a wet stage. **Combat** selects an attack when available and adds a light pulse. The inspector shows joints, clip count, texture dimensions, packed size and a GPU memory estimate for vertex, index and texture data. Look for a warning when the mesh dips below the floor.
3. Use **Match clips to actions** to override automatic matching for idle, movement, attacks, spellcasting, hits and death. **Speed** adjusts looping motion. **Blend** adjusts the crossfade duration in seconds. Server action frames take precedence during combat. Test **Roughness**, **Metallic** and **Emission** under different lights.
4. Open **Equipment joints** and assign a bone to the head or either hand. A brass marker follows the chosen point. The offsets use the unscaled bind pose. During play a humanoid with a published **Equipped** GLB on a matching layer can display that attachment on the new rig. This does not retarget the original clothing mesh.
5. To replace the rig, choose **Replace GLB**. Expand **Source clips** after import to change the set of up to twelve clips. **Apply clip selection** resets action assignments. The raw source and unselected clips remain in this browser draft only. Reimport the file to change the source set after leaving the draft.

### Motion graph

1. Choose **Skeleton → Graph → Attack**. Green nodes have authored motion. A dashed node has no matching clip. Use **Next take** to inspect all five melee takes on the timeline. Check one or more clips in the graph to choose the rotation. The first take in game depends on the actor serial. Subsequent actions rotate through the checked takes. Movement loops and death use the first selected take.
2. Set **Contact** to the point in a take that should coincide with the middle of a received action. Set **Blend** for any incoming pose or select a specific link such as **run → attack** and edit its time. **Reset this action** restores name-based assignments. Choosing a single clip under **Match clips to actions** replaces that action's graph settings. A new source clip selection clears mappings to avoid stale clip indices.
3. Try **Blood Fox → Graph → Attack → Rehearse response**. This model has three authored clips. The procedural response moves the existing neck, head, paws and tail. The preview stretches the response across the current timeline. In game the action follows the shard's animation frames. It never schedules a hit or applies damage.
4. Open **Joints and stride** and choose a joint. The brass marker and coordinates follow the pose. **Show joint cloud** hides the skin to inspect connections. New imports store parent indices. Old assets show inferred limb links where recognized. **Preview distant mesh** shows the lighter bind-space mesh, keeping the same joint matrices and texture coordinates. Small meshes can retain their full geometry.
5. **Scan current clip** checks all stored frames of the selected mesh. It measures the lowest skinned vertex relative to the stage floor, total height, peak joint movement between samples and largest joint gap when looping. A one-shot action need not loop. This does not test garment collisions against every possible outfit.
6. During travel, compatible legs use two-link inverse kinematics near the viewer. Feet follow the current gait and the step slope. **Tiles / cycle** overrides the automatic stride estimate. **Use automatic stride** restores calibration from planted toe velocities. The near mesh receives bounded foot corrections. The far mesh shares its phase but skips that solve. Extreme poses and abrupt changes of surface may still slide.

### Transfer settings or animation

**Motion profile → Remember** keeps the assignments, transition times, stride and attachment points in this open tab. Open another rig in the same editor and select **Apply profile**. Review the match counts before confirming. The editor matches normalized bone and clip names and can fall back to motion roles. It rejects unrelated skeletons. Only the draft changes. The model file and its licensing fields remain independent.

**Transfer from another GLB** appends one selected motion to a compatible skeleton. Free one of the twelve clip slots first if necessary. Joint names must be unambiguous. Bind positions must agree within 0.004 normalized units on each axis. This supports reordered joints in similarly exported rigs. Skeletons with different bind poses need offline retargeting. The editor clears the license field on append. Check both source licenses, add the required credits and review the draft before publishing.

To undo a publication, open the exact ID and variant. In **Recent checkpoints** choose the snapshot, select **Preview previous mapping** and review the result. The current mapping remains live until you confirm **Publish override**.

### Animated GLB limits

- Choose a binary glTF 2.0 file up to 8 MiB with one embedded buffer, one skin, up to 48 joints, 128 nodes, 6,000 triangles and four joint weights per vertex. Bind every visible mesh to this skin. Include an embedded base color atlas up to 2,048 × 2,048, or use material colors. The importer downsizes the atlas to at most 256 × 256. Normals are read from the mesh or generated from geometry.
- Export triangle primitives, LINEAR or STEP translation, rotation and scale channels. The browser samples up to 12 seconds per clip at 18 Hz, capped at 61 samples. Skin matrices are quantized to 16 bits. The published animation asset can occupy up to 3 MiB. Compression extensions, morph targets, additional weights, external resource links and cubic spline animation are unsupported.
- Select a **Distribution license** before publishing a rig. Enter the required attribution for CC BY or other licenses. Include additional license files alongside the client when needed. The editor cannot determine whether a file is yours to redistribute.
- The game loads a rig when the actor enters the nearby geometry budget. A full crowd, distant actor, rider, ghost, missing asset or failed verification can use procedural geometry. A failed GPU skin shader falls back to CPU poses. The default stage is independent of gameplay lighting and collisions.

### Runtime loading and memory

The client uses local content-addressed JSON under `/client-rigs/`. Production builds can serve the same bytes via HTTP Brotli or gzip negotiation. Keep the uncompressed file alongside the encodings. SHA-256 verification covers the decoded response, capped at 3 MiB. A malformed file or missing Web Crypto support leaves the procedural actor available.

The game starts a local module worker on first demand. It checks the digest, validates the streams, creates the distant mesh, decodes the atlas and prepares vertex and index buffers for both detail levels. A worker startup failure reuses the bounded response on the main thread with the same checks. A digest mismatch rejects the model. The worker receives only data bytes and the digest and shuts down after 30 seconds idle.

Each active catalogue keeps up to twelve verified assets and 18 MiB of typed buffers, with at most two requests in flight. Recently used actors remain pinned for two seconds. Under memory pressure a deferred actor keeps its procedural form. These figures exclude temporary decode memory, bookkeeping and the rest of the scene. The renderer reuses an atlas across both detail levels. The WebGL cache evicts inactive meshes above twelve meshes or an estimated 12 MiB. Active draws stay pinned. `rigGpuBytes` estimates vertex buffers, index buffers and mipmapped textures.

Run `node apps/client/scripts/smoke-rig-worker.mjs` to exercise a Vite production bundle on loopback. The check serves the starter rigs with Brotli, verifies both worker and fallback paths in Edge, draws their lighter meshes and rejects tampered bytes. It does not need game data or a running shard.

### Model packs

Enter a lowercase group under **Local pack** on each related mapping and publish. Choose **Model packs** to enable or disable the group for all web clients. Disabled assignments remain editable and retain their files. Pack switches apply immediately on confirmation, separately from any unpublished draft. The bundled starter pack is independent of the optional `nodeuo-originals` graphics directory.

## ID families

Select a family, enter a decimal or hexadecimal ID and click **Open**. Each family has its own ID space.

| Family | Example | Scope |
| --- | --- | --- |
| Item / static | `0x0F6C` | A static map graphic, world item or building component |
| Mobile body | `0x000C` | A creature or character body |
| Multi / house | `0x0064` | The entire structure identified by the multi ID, taking precedence over its components |

Creature models use built-in movement and action animations. For a body, try **Walking**, **Attacking** and **Taking a hit**. Assign a creature model to a static object to use it as a statue. Ghosts, riders and characters drawn with reduced detail in crowds retain their default geometry. The preview lacks the context of neighbouring tiles and custom house designs.

**Scale** multiplies the model's size. **Yaw** rotates it around the vertical axis in degrees. **Lift** shifts the base vertically in renderer units. One vertical unit equals seven UO map Z units. Overrides affect appearance only. The game still determines movement, physics, house ownership and interactions. After changing doors or passageways, check that the visible openings match the paths players can take.

## Inspect a stock outfit

For live color checks, use [the dye preview in the wardrobe](3d-model-coverage.md#inspect-dyes-in-game). A worn item's server hue takes precedence over the generic outfit color. Select **Leather** for a grained surface. A specific hue mapping remains a deliberate exception.

Open a wearable under **Static Art / Items** and choose **3D model → Default**. The **Fit preview** menu offers **On ground** and **On character**. Try platemail `0x1415`, a robe `0x1F03` or a spellbook `0x0EFA`. Select a mannequin and pose, then drag to rotate. The preview uses the item's actual equipment layer from TileData. If an item has no wearable layer, that menu stays hidden.

The fitting is local to the preview. It creates no draft or item. Clothing, sleeves and boots use the built-in articulated rig. A custom GLB for an equipped item can attach to a hand or the head. Other item mappings change the object's appearance in the world.

To replace a worn garment's tint and surface, choose **Clothing finish → Open**. Pick a fabric, painted surface, iron or arcane glow and a color. Preview both mannequins before publishing. The mapping follows the original articulated garment on layers 3, 4, 5, 7, 10, 13, 17, 19, 20, 22, 23 and 24. It leaves ground art, trim and game item data intact. The preview reports the complete mannequin's geometry for this mode.

## Align a model and create variants

Turn on **Tile grid** and open **Anchor point**. The orange, gold and cyan lines indicate positive X, Y and Z. Choose the point in local model space that should sit on the tile origin. Each coordinate accepts values from −8 to 8. The renderer subtracts the anchor before scaling and rotating the model, then applies lift. For example, a positive X anchor shifts an unrotated model towards negative X. Use **Reset anchor** to return to the original pivot.

Choose **Apply to** and click **Open** to edit a variant. A new variant starts from the published **All instances** model when one exists. Each variant counts as one assignment. Publishing or removing it leaves the other variants untouched.

| Apply to | Available for | Matching rule |
| --- | --- | --- |
| Specific NodeUO definition | Mobile bodies | Exact definition key for the body |
| Creature family | Mobile bodies | Resolved family for the body |
| Attacking, Taking a hit, Moving | Mobile bodies | Current action or movement |
| Equipped (hand or head) | Item graphics | Separate GLB for hand layers 1 and 2 or head layer 6 |
| Clothing finish | Item graphics | Tint and surface on the original articulated garment |
| Exact UO hue | Items, statics and bodies | Decimal or hexadecimal hue from 0 to 65535 |
| Stack of two or more | Items | Quantity greater than one |
| Map facet | Items, statics and multis | Map ID from 0 to 255 |
| All instances | Every family | Fallback when no variant matches |

Definition takes precedence over family, then attack or hit, movement, hue and the base mapping. Published mappings take priority over both bundled libraries. Open **Bestiary**, filter for **Native rig** and search for `crimson-dragon` to load a native example. **Model packs** controls `starter` and `anatomy` separately. Disabling both retains procedural rendering. A matching multi override also replaces its components. **Default** shows the generated geometry. See the [catalogue](3d-model-coverage.md) for lookup and fallback details.

## Fit a held or worn model

Choose **Equipped (hand or head)**, then **Open**. Import a GLB up to 450 triangles. The model's base starts at the grip or brow. Move **Anchor point** to the point on the unscaled mesh that should touch the grip or brow. The grid marks the origin. One unit is one tile, so start near 0.32 for a book. Scale can reach 2. Each anchor and the vertical lift must stay between −1 and 1.

**Ground art** shows the generated ground reference. With the imported draft or saved override selected, use **Fit preview** to switch between the mesh and axes, either hand or the head of a human mannequin. Try both body types and poses. The mannequin uses the same joints as the 3D client. Triangle counts and dimensions refer to the mesh alone. Preview choices never change the inventory layer or the published model.

Check fit and clipping on a character in the 3D portrait and shoulder view. Check held items in first person too. The client prioritizes the player and limits equipped replacements for nearby characters to control geometry cost. Placing the item on the ground uses its regular art mappings. Publishing an equipped variant leaves them intact.

## Review changes and roll back

Use **Discard draft** to undo local edits. To recover a previous publication, open the exact ID and variant, select a timestamp under **Recent checkpoints** and choose **Preview previous mapping**. This loads only the matching entry as a private draft. Review the preview and choose **Publish override** to restore it. If that entry was absent, select a different checkpoint or remove the current mapping. Other IDs and variants keep their current settings.

## Import a static GLB model

- Choose **Import local GLB** and select a GLB 2.0 file up to 2 MiB. Export the default scene with static triangles, an embedded data buffer and flat material colours. Remove textures, animations, skeletons and compression. The importer combines node transforms and preserves each material's base colour.
- Use up to 2,400 triangles per model, 800 per body and 12,000 across all imported meshes. The catalogue supports up to 256 assignments and 1 MiB of JSON. In scenes with many repeated models, the client gives priority to the nearest overrides and keeps generated geometry for the rest.
- The longest dimension of an imported model starts at one unit. Y points up and the model faces +Z. The origin sits at the centre of its base. A white tint preserves the GLB colours.
- The admin's browser reads the GLB file locally. Publishing shares normalised vertex positions, indices, colours and model settings with players. Only use assets you have permission to distribute. **Public attribution and licence** stores up to 180 plain-text characters in the public catalogue. Include the required attribution and distribute any additional licence files with the client.
- The preview displays the triangle count of the current model. The two meters below it estimate the total imported triangles and UTF-8 catalogue size after publishing the draft. Resolve validation errors before publishing.

## Deployment and verification

The server checks the catalogue version before writing `apps/client/public/client-models.json`. It keeps up to five recent backups in `client-model-backups` under the save directory. The public file belongs in the repository and includes imported model data after publication. Review the diff before committing it. The separate `nodeuo-originals` pack and exported UO artwork remain untouched.

Plain catalogues retain schema 1. The original conditional variants, nonzero anchors and attribution use schema 2. Rig references, definition and family selectors, pack groups and license fields require schema 3. Upgrade web clients before publishing these features.

The panel updates the existing managed local build and its compressed catalogue copies. For separate deployments, copy `public/client-rigs/` with the build before deploying `public/client-models.json`. The optional `client-rigs/stock.json` lists bundled rigs. Each animation asset is stored at `client-rigs/<sha256>.json`. Serve these files unchanged from the same origin over HTTPS or localhost. The loader verifies their SHA-256 digests, limits concurrent downloads to two and keeps up to twelve recently used assets. Keep old files available while clients or backups can still reference them.

The client fetches the catalogues when you open 3D or choose **Refresh**. Missing or invalid catalogues fall back to default geometry. Standard body, item and multi mappings work without protocol extensions. Only the exact NodeUO definition selector depends on a shard-provided key.

Run `node tools/audit/model-studio.mjs` to start a temporary admin panel and open the WebGL preview in Edge. The test publishes to an isolated directory and verifies reload, GLB import with attribution, anchors, variant removal, draft discard, checkpoint recovery and restoration of default settings. It saves screenshots to `artifacts/diorama/model-studio*.png`.

With the local UO artwork extracted, add `--library` to exercise the 2D and 3D switches, the Content Studio picker, mobile width, equipped GLB validation, draft exit and restoration on the same isolated panel. The extended audit saves `artifacts/diorama/admin-library-*.png`.

For the animated workflow, place the original KayKit Skeletons `Skeleton_Minion.glb` in `artifacts/rigs/` or set `NODEUO_RIG_GLB` to its path. Run `node tools/audit/model-studio.mjs --rig`. This checks the starter pack, registry, moving 2D and 3D comparison, local GLB import, GPU skinning, action mapping, attachment, publication, mobile viewport, pack switch and removal. Captures appear in `artifacts/diorama/admin-rig-*.png`.

The extended audit also generates `artifacts/diorama/admin-library-circlet.glb`, an original 368-triangle example with three flat materials. To try it locally, open royal circlet `0x2B6F` in **Static Art / Items**, choose **3D model**, then **Equipped (hand or head)** and **Open**. Import the file and set **Fit preview** to **Head · 6**. The initial scale of 0.32 places it across the brow. Discard the draft when you finish experimenting.

For a hand example run `node tools/audit/diorama-browser.mjs --fitting` from the repository root. This produces `artifacts/diorama/admin-library-orrery.glb` and a set of in-game captures from a disposable shard. Start with wand `0x0DF2` and **Equipped (hand or head)**. Import the orrery, choose **Hand · 1**, set scale to 0.57 and Y anchor to 0.17, and use white tint and iron material. Leave the other anchors, lift and rotation at zero. Inspect the result in **Fit preview**. Use **Discard draft** to leave the public catalogue unchanged.
