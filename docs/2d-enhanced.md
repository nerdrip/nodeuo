# Enhanced 2D and the Field kit

Open **Field** on the game toolbar or press **Alt+Shift+2** while the game has keyboard focus. Under **View**, select **Enhanced**. The same switch is in **Options → Graphics → Enhanced 2D**. Classic is the default. The kit, its HUD layouts, outfit manager and photo mode work independently of the rendering switch.

## Pack, outfits and shop previews

Open **Field → Outfits**, save the current outfit, then choose **Pack → Open bag**. Open a nested pouch or a bank box to load its contents. Search by name, bag, outfit, private note or serial. Narrow the scope to the backpack, equipped items or currently open containers. **Sets** shows pieces from saved outfits. Stars use the same favorite and lift protection as the Folio. Sorting affects this list only. Free placement inside each bag is preserved.

Select an item to see its properties against the worn piece. **Compare** holds the first selection while you choose another. Only numeric properties supplied by the shard can be compared. External containers allow inspection. Equipping always checks your own backpack. **Try on** opens the local fitting room. In a shop that stocks wearables, click **Try on**, then a stock row. The sample never enters the basket or equipment queue. Close the preview and click **Done** to resume shopping.

On NodeUO, **History** opens the selected keepsake directly. On a classic client connected to NodeUO, use `[legends <serial>` for a non-stackable item you wear or carry. The server verifies possession again before opening the history.

## World Map and paper charts

1. In **World Map**, right-click a location or choose **Mark center**. Name a landmark, ore vein, timber stand, harbor, danger or treasure and choose a color. **Notes** locates or removes saved markers.
2. Select **Draw ink**, drag over the map, then choose **Finish ink** to resume panning. **Undo ink** removes the latest local stroke. Use **Start route**, click waypoints and choose **Save route**. These paths never trigger movement.
3. On NodeUO, **Share path** sends the route or most recent stroke to your character, party or guild. Personal and guild notes survive a restart. Party notes last for the party session. Shared paths support up to 96 points. The server checks facet bounds, membership and edit rights.
4. For a tradable chart, buy a blank map from a cartographer. For private practice type `[map` in chat, then close the blank sheet without adding pins. **Copy chart** writes your current facet's local markers, route and ink to an empty sheet in your backpack. Purchased paper takes priority. Each sheet holds up to 32 markers, 50 route points and 12 strokes. Review the counts and title before clicking **Inscribe**. This seals the chart. The practice sheet stays on your account.
5. Double-click a completed chart in your pack. **Hide chart** removes its read-only overlay. Classic clients receive the regular map packet, up to 50 projected pins and a journal description of landmarks. Editable blank sheets use standard map commands. The chat forms `[map pin add 12 34 Gate`, `[map pin del 0` and `[map pin clear` remain available. Coordinates on a blank sheet range from 0 to 319.

For a disposable browser check run `node tools/audit/enhanced-2d-browser.mjs --atlas`. Add `--originals` for the optional graphics pack. Screenshots are written under `artifacts/atlas-pack/`.

## Try it in game

1. Walk through a busy market. Labels reserve space above speakers and around visible health bars. The selected character and your own name take priority. Lower-priority names that cannot fit within a short distance of the speaker temporarily disappear.
2. Point at overlapping characters or loose items. Hold **Alt** and roll the wheel in either direction. A small counter shows the selected name and position in the stack. Click normally to use the selection. Moving away or waiting 2.4 seconds clears it. During ordinary spell targeting the stack can also include visible map statics. Multi placement retains its tile cursor.
3. Use **Ctrl+wheel** or the viewport **+** and **−** buttons. The enhanced camera eases between the normal zoom stops. It stays aligned to the projected tile grid. Reduced motion keeps immediate changes. At full magnification, the existing shortcut into first-person mode still applies.
4. Visit the street outside the Britain bank at Trammel (1444, 1698, 0), step inside at (1439, 1691, 0), then visit the castle bridge at (1406, 1626, 28). **Clear sight** fades wall, tree and roof pieces over the character. **Cutaway** also fades upper walls of the same connected building while indoors. **Normal roofs** preserves the usual roof and circle-of-transparency settings. These controls affect drawing only.
5. At dusk, stand near a torch in armor, then compare a leather or cloth outfit. Turn on **Environmental details** and select **Enhanced** or **Cinematic** in the existing atmosphere setting. Nearby equipment and qualifying loose objects catch directional light after dye processing. Rain darkens material and strengthens reflections, snow adds a cool edge and indoor cover keeps the character dry. Soft contact shadows anchor actors beneath their projected silhouettes.
6. On a NodeUO GM Land instance with living scenes, enter `[gmland living`. Open **Magic** and try **Wild garden**. Close the server gump and look for green motes over the visible parts of the workshop. **Field → View** also lists nearby residents and workshop state when the shard provides that information. Reopen this tab to refresh the snapshot.

## Camera, weather and spells

Open **Field → View** and select **Enhanced**. Rendering settings are stored for the current character.

| Setting | What to try |
| --- | --- |
| Zoom stops | **Smooth** eases between the regular stops. **Pixel perfect** jumps between 1×, 2×, 3× and 4× at integral render resolution. This can cost more on a slower device. The setting preserves the sampling chosen by the active art pack. Browser zoom and operating system scaling still affect physical pixels. |
| Overhead text | **Adaptive** keeps labels readable when zoomed out and limits their size up close. **Large** increases the target by 28%. **Scale with world** retains the original scale. Window bounds also reserve space when arranging visible names. |
| Ground and sky | **Tracks only** distinguishes boots and hooves. Try snow, sand, dirt and rain. Running over sand kicks up dust. Wet stone and shallow water splash. **Tracks + weather** adds low mist around rivers, cloud shadows on open ground and patches of sunlight near trees. **Classic** keeps the existing environment effects. |
| Spell visuals | **Target only** marks the hovered aim point of a recognized cast. Its rim follows the shard's harmful or beneficial cursor flag. **Schools + target** adds a caster seal, school-specific trails and interrupted-cast feedback. **Classic** leaves the ordinary effect renderer in charge. |

For the full environment, enable **Environmental details**, weather and animated water. Select **Cinematic** in the atmosphere options. Try the castle bridge during rain and compare it with a wooded path at noon. Moving marks are limited to 25 in Enhanced and 48 in Cinematic. Nearby hidden, flying and dead actors leave no new marks. The client sorts mist at water height and checks for a walkable surface before stamping a footfall. A projected wisp can drift beyond the shoreline.

Cast **Heal** from the book or a macro. Aim at a visible character, then select yourself. Try another cast and dismiss the cursor with **Esc**. Cancellation contracts the seal. A recognized disruption breaks it apart. A school-specific release requires a matching effect. Unknown graphics, thrown objects and arrows keep the shard's visuals. Spell IDs come from the normal cast intent, explicit effect metadata or a negotiated NodeUO spell cooldown start. Ordinary UO effects do not always identify a caster or school. On shards without that information, unidentified effects retain their regular appearance. Local reticles make no predictions about spell success, range or line of sight.

## Harbour lights

Visit the south pier in Britain at night. When the harbour watch is active, a gold compass points to the next unlit post. A turquoise compass with side ornaments marks the last post when the watch succeeds. Both markers work in Classic atmosphere and reduced motion. A missing, moved or hidden lamp cannot display a marker. Use `[watch` to check the order.

With Enhanced or Cinematic atmosphere and animated water, visible street lamps cast broken reflections onto open water. Static plank decks and bridges mask the water underneath. Wet boards catch fine highlights in the rain. During the completed watch the moving reflection shares the direction of the 3D beacon. The Classic atmosphere preset and reduced motion suppress animated glints.

The local pass considers up to nine visible lamp posts, with at most 14 reflected tiles on Enhanced or 27 on Cinematic. It samples the existing surface map and draws at the receiving tile's depth, keeping players and ships in front of the light. The signal uses at most ten or eighteen additional water tiles respectively.

Under critical frame pressure, the harbour watch samples only its three live posts, with a limit of six reflected tiles for lamps and six for the signal. This keeps the objective visible while the general surface pass is suspended.

## Windows and panel finishes

Open Skills, Status and a bag, then choose **Field → Windows**. **Manual** is the default. **Explore** favors a high map position, **Combat** places stats and combat tools near the upper corners, and **Workshop** puts supplies and character equipment on opposite sides. The presets also place newly opened local windows. Dragging a window keeps that placement for the current preset. **Arrange now** recomputes placement and **Undo** restores the previous positions in Manual mode. When there is insufficient space the solver minimizes overlap, with extra weight on title bars.

Name a layout and choose **Save layout**. Up to six layouts of 32 movable windows are stored per character. **Restore** positions matching open windows, using relative coordinates to accommodate display and UI scale changes. It never opens a missing bag or sends a game action. Locked, grouped, pinned, modal and shard windows are outside the placement solver.

**Nightfall** and **Amber** replace the resizable background of compatible local windows and large standard shard panels. **Classic** brings the original frame back immediately. Page numbers, button IDs, text fields, server geometry and single-image artwork stay intact. These settings are independent of Enhanced rendering.

## Inventory and outfits

The **3D fitting room** shortcut in **Field → View** opens the same fitting room as the paperdoll.

- In **Pack**, click **Open bag** and open any nested containers you want to inspect. The list includes known items inside your backpack. Use the category tabs, favorites or a search by name, private note or serial. Only 24 rows are mounted at once. A thumbnail uses available base art, with the current dye number in the detail row. Compressed or unloaded art can show a category symbol instead.
- Click an item to see its slot and compare available numeric properties with the worn piece. The order is **worn → selected**. Missing values are shown as a dash. **Inspect** pins the shard's property list when available. Click **Unpin** to remove it. **Use** runs the normal item action. **Equip** fills an empty wearable slot. **Swap** asks for confirmation before stowing the old piece.
- In **Outfits**, enter a name and choose **Save current**. Up to eight sets are kept locally for this character. They remember item serials, art IDs, layers and the saved hue. Redyeing a piece does not break its identity. Reapplying a set does not redye it.
- Reopen the relevant bags and check the piece states before choosing **Equip**. **Missing** blocks the operation. Only slots present in the set change. Hair, faces, mounts, backpacks and internal containers are excluded. The shard decides whether each item can be worn. A conflicting two-handed item, insufficient strength or a full backpack can prevent a change. Clear the conflict in the normal paperdoll first.
- Changes use the ordinary lift, container drop and equip packets. Each action waits for the shard's inventory or worn-layer update and a minimum 650 ms interval. **Stop change**, leaving the tab, a rejection, a target prompt, a held item or a four-second acknowledgement timeout stops further moves. Already confirmed moves remain in place. Check your backpack and equipment after an interruption.

## HUD and photos

| View choice | Behavior |
| --- | --- |
| Standard | Keeps the regular menu, action bar and effect gump. |
| Travel | Replaces the action bar and effect window with vitals, effect timers and a shortcut to the full effects list. |
| Minimal | Also tucks away the top menu, compact journal and staff diagnostics. Use **Field** on the strip or **Alt+Shift+2** to return. |

**Effects** lists harmful effects first and sorts shorter timers first within each group. Timers use the shard's reported deadlines. Effects without a deadline show **Ongoing**. No expiry is invented locally.

Choose **View → Photo mode** when the cursor is free. The HUD, overhead labels, combat rings and health lines are hidden. The wheel or **+** and **−** change magnification. Click **Save PNG** or press **Enter** for a local picture of the gameplay viewport at its active render resolution. **Esc** returns to the previous controls. The world continues to run. Incoming server gumps, trade prompts and targeting requests leave photo mode.

## Compatibility and rendering budgets

- In a mine, ground targeting and dropping use the height of the visible cave floor. The cursor returns to the land surface at the exit. An explicit construction plane still takes precedence.
- Rain reflections use the terrain block's existing height samples and follow the wet edge as puddles recede. Torchlight spilling through a window follows the flame on that floor. Try the [Minoc exercise](game-systems/fall-of-minoc.md) to compare a banked and a working forge.
- Walking gives the next blocks and their frequently used art priority over speculative loading in other directions. Turning cancels obsolete work. Loading the visible field takes precedence when frame time rises.
- On arrival, the central block gets first access to texture loading. A single contiguous range of neighboring map data can load while the central textures decode. Idle loading waits for the centre. Subsequent reads group map and static data for up to four queued visible blocks at a time (two on low-end devices). Sprite creation stays inside the normal per-frame budget. Teleports detach outgoing terrain in one pass on large layers, keeping the draw order of retained buildings and characters.
- Originals shares decoded images for identical content-addressed land, slope, static and animation PNGs with matching dimensions and scale. Each texture retains its own tint and placement. The final texture releases the underlying image. When the decode queue has room, the next two visible blocks can prepare one batch of static paintings. The current mobile pose takes priority over future frames. A requested frame already waiting in the queue moves up without restarting.
- The low, balanced and high profiles target 96, 160 and 192 MiB respectively for decoded Originals and compressed copies combined. Up to a quarter of that budget can hold compact PNGs for repeat visits. During travel the client releases large idle images in batches of up to 24, starting with those it can decode locally after three seconds of disuse. Images requiring a new request get a minute, or 12 seconds when memory exceeds 125% of the target. Sprites and in-flight loads can keep the client above the target. A long-hidden tab drops the PNGs and targets half the usual budget.
- In Classic, the low, balanced and high profiles start trimming idle world atlases above 384, 544 and 640 MiB of RGBA-equivalent data. An unused warmup can expire after three seconds. During travel the client retires at most one page per pass, preserving live sprites, pending loads and UI pages. A recently reloaded page gets 45 seconds of protection. The visible scene can exceed the target.
- For sparse land, texmap and static pages, the client can copy the original compressed blocks into a smaller atlas. Single-level BC7, BC3 and ETC2 RGBA8 pages are eligible. Previously seen tiles can return from this compact copy. Unseen IDs still use the full atlas. Other formats follow normal eviction and reload. Item cursors share the two most recently requested PNG pages for DOM previews.
- Classic character and equipment art can retain a block-aligned horizontal strip for one body on one atlas page. It includes every facing and action stored there. The first request still fetches and transcodes the full page. Once a strip exists, movement and outfit changes can use it directly. Strips use at most a quarter of the page per body and half the page in total. Dense bodies, unsupported formats and custom art keep their usual loading path.
- Resource diagnostics shows the page count, texture data size, RGBA estimate and compact page count. Data size uses the actual transcoded mip buffers where available and an RGBA estimate for regular images. Neither counter includes driver overhead or browser caches.
- Run `node tools/audit/enhanced-2d-browser.mjs --journey --walk --wardrobe` for two laps of 12 locations, a walk in the mine and a Classic equipment check. The disposable character puts a worn item in the backpack and equips it again. The test checks server confirmation, layer removal, restored pixels and mobile atlas loads. The report in `artifacts/texture-journey/classic/report.json` separates mobile art from total atlas data. After the route the audit compares nonempty rendered crops from up to 16 compact pages with the full-size originals. These verification loads are outside the measured route. Use `--originals` instead of `--wardrobe` to measure the Originals pack.
- The Vite development server streams gzip for the Originals index when supported. The build prepares gzip and Brotli copies for indices from 1 KiB to 128 MiB. Preview serves current copies. On other static hosts enable content negotiation for the `.br` and `.gz` files, including `Vary: Accept-Encoding`. The uncompressed index remains available and the optional pack still works without a build.
- Originals reads action lengths, variants, hues and equipment from a compact catalogue. The first request for a creature loads its frame descriptions, with up to three distinct bodies loading concurrently. Creatures sharing a body reuse the same request. The client verifies size and SHA-256 before accepting frames. A failed request uses the base variant or native art when available and becomes eligible for retry after five seconds.
- For a new creature outside the camera, the 2D renderer checks its largest silhouette across all poses and mirrored directions. It keeps a one-tile margin on the normal rendering path. Further away, it projects about 400 ms of the player's stride and the remainder of the creature's own step. The earliest approaching animal or monster can prepare one frame at low priority while visible work has capacity. Turning away cancels pending preparation before the image request. Movement, queued steps and explicit server animations keep running. This uses only actors the server has already sent.
- `pnpm --dir apps/client run smoke:encounters` checks a controlled crossing in the browser with a published Originals pack. It verifies one frame before entry, immediate reuse by the renderer and no animation request for the animal behind the player. The test drives the camera and animation clock directly in an isolated scene.
- Vite generates this catalogue on first use in development. On a static host, publish `custom/nodeuo-originals/runtime/` from the client build together with its matching `index.json`. Replace both when changing the pack. Only the hashed `creature-*.json` files can be cached as immutable. Hosts without the catalogue and browsers without Web Crypto still use the full index. To check a published pack with animal and variant animations, run `pnpm --dir apps/client run smoke:originals-creatures` against Vite on port 5173 or set `GFXV2_SMOKE_URL` to the preview URL with `?runtimeAudit=1`.
- Cave floors retain their geometry per block. A new or removed block updates the rock edges of touching blocks. Changing floor height or leaving the mine releases the old geometry. Under critical frame pressure, with reduced motion, or for inactive blocks, land skips the arrival animation.
- No new packet type or art set is required. Standard shard equipment, targeting, property lists and effect packets remain authoritative. Custom graphics are optional. Original art files remain unchanged.
- Silhouette tests use packed one-bit alpha masks keyed by the current texture. The body, mount and visible gear share one serial. Bounds remain usable when pixels cannot be read. The mask cache resets around 2 MiB. A click is resolved against the current frame. Switching layers alone sends nothing to the shard.
- Local lights, contact shadows and living-scene motes follow the existing atmosphere and runtime performance settings. Up to five or ten material layers receive the extra light pass in the enhanced and cinematic tiers respectively. Critical frame pressure, the classic atmosphere tier or reduced motion suppresses these optional effects. Targeting and the kit remain available.
- Each 8×8 terrain block samples a shared 9×9 height grid through the same map-editor-aware land accessor. This takes 81 reads for a fully drawable block whose independent corners previously required 256 reads. A per-population cache groups repeated atlas lookups by kind and art ID. Every tile retains its own depth, hue, water clipping, animation and positional overrides. `TileRenderer.diagnosticsSnapshot().textureBatch` reports texture lookups and reuse inside the renderer across resident blocks.
- Houses and ships prepare distinct multi graphics in batches of up to six concurrent lookups per structure. Once ready, the pieces mount in authored order. Stale results are discarded if the structure or facet changes.
- Profile keys are `video.enhanced2D`, `video.fieldFloors`, `video.fieldHud`, `video.fieldZoom`, `video.fieldText`, `video.fieldWeather`, `video.fieldMagic`, `video.fieldWindows`, `video.fieldTheme`, `video.fieldDesks` and `ui.fieldOutfits`. The client event bus accepts `ui:field-controls`, `ui:field-photo` and `ui:fitting-room`.

## Validation

From the repository root, run the focused client tests and the isolated browser check.

```sh
pnpm --dir apps/client exec vitest run test/field-mode.test.js test/field-detail.test.js test/journal-options.test.js test/atmosphere.test.js test/chunk-visual-activation.test.js
node tools/audit/enhanced-2d-browser.mjs
node tools/audit/enhanced-2d-browser.mjs --originals
node tools/audit/enhanced-2d-browser.mjs --stream
node tools/audit/enhanced-2d-browser.mjs --stream --originals --walk
```

The streaming check visits the Minoc mine, Britain bank, the bridge and the mine again using server teleports. It leaves adaptive quality enabled. `arrivalMs` runs from the command to the first animation frame at the destination. `centreMs` and `visibleMs` start at that frame. `readyMs` covers the entire time from command to complete visible terrain. The final 400 ms of stable coverage confirm completion and are excluded from the reported times. Compare first arrival and return separately.

The report includes animation frame gaps, update and draw timings, resolution, frame pressure and missing blocks. `textures.peakQueue` measures the shared decode queue. Texture request and failure counts cover individual GFXV2 images, excluding classic atlas pages. `shared` counts reuse of pending or resident images. `liveMiB` estimates live decoded pixels and excludes other GPU allocations. Index transfer sizes appear separately under `index`. Screenshots and JSON go to `artifacts/field-stream/<art set>/`. Add `--originals` for the alternate pack and `--walk` for a short keyboard walk across a block boundary with server acknowledgements.

The browser tool starts a disposable GM Land instance, serves the client through Vite and signs in with a temporary staff ticket. It expects local classic assets and Edge, or a Chromium channel selected by `BROWSER_CHANNEL`. The second run requires the optional Originals directory. It saves PNGs and a JSON report in `artifacts/enhanced-2d/<art set>/`. Equipment moves, a Heal macro and its target reply, travel, the living workshop and rain use the disposable shard. Timed effects, the six-step track replay, Spellweaving projectile and interruption use deterministic client fixtures. The visual probes briefly request nominal quality to exercise effects even on a software renderer, then restore the governor. These captures demonstrate rendering behavior under that budget and do not measure frame rate.
