# Playing in 3D

**Bestiary Island.** Enter `[gmland bestiary` in GM Land and look north. Use `[bestiary` on the 2D map to compare actions, or inspect a figure in 3D. The [island guide](3d-island.md) covers the wardrobe, stage selection, performance counters and links to the animation tools.

**Quick tour.** Enter `[gmland legends` on the GM Land map and press **F8**. The private cast appears to the west for 26 seconds. Read the [field guide](3d-legends.md) to reproduce the scenes, try the visual spell editor and inspect the performance counters.

## Your first walk

1. Open the NodeUO web client in a browser with WebGL 2 support and enter the game. In GM Land with the Town layout, type `[gmland gate`.
2. Press **F8** and turn north towards the portal. Drag with the left mouse button to look around, or press **M** to look around without holding the button.
3. Face east, walk a few tiles with **W**, then look northwest. After sunset the lamps and portal light up the square. Press **H** to hide the interface for a screenshot.
4. Press **Enter**, type `[gmland market`, then press **Enter** again. The camera follows your character to the market. Try `[gmland lamps` or `[gmland frost` next.
5. Press **F** to see the town from above. Press it again to return to first person. **F8** takes you back to 2D from either camera.

The commands `[fps`, `[3d eyes` and `[3d fps` open the first-person view. Use `[3d` or `[diorama` to start in orbit view. The web client handles these commands locally, so you can also try them on other emulators. Commands starting with `[gmland` require NodeUO's test world.

**Fly between views.** Press **F8** to zoom toward your character, turn with their gaze and settle at eye level. Press it again to pull back, even during the approach. Choose a different shortcut or **Off** under **Options → Input → Switch 2D / 3D view**. Existing macros and key bindings take priority. Finish targeting, dragging an item or editing text before switching.

**Mouse wheel.** Enable wheel zoom, point at the map, hold **Ctrl** and scroll up one step past maximum zoom. Reverse by holding **Ctrl** in first person and scrolling down past minimum zoom. The gesture ignores game windows. Reduced motion in the client or operating system replaces camera travel with a short crossfade.

**Chat in either camera.** Press **Enter** or click **Chat**. Typing releases mouse look and stops movement. The same chat bar handles channel selection, line history and the shard's command catalogue in both 2D and 3D. Type `/where` to see your coordinates. Try **[** followed by `gml` and **Tab** on GM Land. Use **Esc** to discard the line. Commands such as `[gmland` open their windows above the current scene. Staff tools with a separate full-screen canvas can still switch views.

**Weather and light.** Both cameras follow the shard's clock, lighting and weather. Staff can set conditions through GM Land's **Weather** tab. Rain and snow appear outdoors in first person.

On a wet bridge, watch the paving dry under open sky. The renderer skips covered or offscreen rain reflections and limits the reflected scene to the visible rows below the horizon. In the [Minoc mine](game-systems/fall-of-minoc.md), watch the fire return to the forge after a delivery.

**Movement and combat.** Watch a planted foot as a figure turns, then steps away. A hit with a known direction pushes the torso away from the contact and throws sparks on the incoming side. At close range, the camera gives large opponents more room and holds its framing briefly if the reticle slips away.

**The game keeps running.** Walking changes your character's position on the server. Switching views, looking around and rotating the diorama leave your character in place. Start in a safe area.

## Controls

| Key or gesture | Action |
| --- | --- |
| **F8** | Enter first person from 2D or return to 2D from either 3D camera. |
| **Enter**, **[**, **/** | Open chat, start a shard command or start a slash command. Press **Enter** to send. |
| **↑**, **↓**, **Tab** in chat | Browse sent lines or complete a shard command. |
| **W A S D** | Move relative to the camera in the eight UO directions. Your character may spend the first step turning. |
| **Shift** + movement | Run according to the shard's rules. |
| **E** | Use a nearby door when the prompt appears. The server checks access. |
| **U**, **Y** | **U** interacts with the character or world item under the reticle, mounts an animal or dismounts if nothing is targeted. **Y** dismounts even with a target under the reticle. |
| **X**, **V** | **X** enters war mode and attacks a living target. **V** switches between war and peace. |
| **1**, **2**, **3**, **4** | Select Heal, Magic Arrow, Fireball or Lightning. The spell menu lists all 64 Magery spells across eight circles. |
| **C** | Attempt to cast the selected spell. Wait for the server to request a target. |
| **Q** or click | Q uses the reticle. A click uses the mouse position. Tools can also target a static graphic without a serial number. |
| **G**, **R** | **G** targets the ground for an area spell. **R** targets yourself. |
| Drag or arrow keys | Look around or rotate the diorama. |
| Mouse wheel or **+** and **−** | Zoom in or out. |
| **M** or **Alt** | Toggle mouse look with M. Alt frees the pointer. Double-click an object to use it. |
| **F**, **T** | F switches between orbit and first person. T switches to and from shoulder view. The camera retracts when obstructed. |
| **Tab** | Open Adventure. Select Character, Speech or Display. Tab inside an editor or chat retains its normal function. |
| **B**, **P**, **I**, **K**, **N** | Backpack, equipment, attributes, skills and spellbook. |
| **O** or **Items** | Show or hide names and stack counts above nearby objects. Aim at the object under its marker. |
| **Z**, **J**, **L** | Shared action bar, journal and last mobile target when prompted. |
| Right-click | Request a context menu. With a target cursor active, cancel the request. |
| Shift-click | Walk to visible ground or lift a nearby item. Click a container, a character or a surface to drop. Esc sends a held item back to the backpack. |
| **Reset** | Restore the camera position, angle and zoom. |
| **Refresh** | Reload nearby scenery. |
| **H** | Hide or show the interface. Double-clicking also restores hidden controls. |
| **Esc** | Release the mouse, close a container, cancel targeting or return to the isometric view. |

## Things to try in GM Land

1. **Riding.** As an Admin, stand in an open area and enter `[mounts horse`, followed by `[fps`. Look east and slightly down at the horse beside you. When its name appears below the compass, press **U**. Ride a few tiles, look away from other targets and press **U** again. In regular play you need a mount the shard allows you to ride.
2. **Combat.** Enter `[gmland arena`. Open `[gmland`, choose **Creatures** and place an orc in the arena. Enter `[fps`, look at the orc, select **3** and press **C**. Press **Q** when prompted for a target. Try **X** at close range and then **V** to leave war mode. Leaving 3D alone does not end combat.
3. **Healing.** Choose **1**, press **C** and then press **R** when prompted for a target. The mana cost in the menu is an estimate. The server sets the requirements, range, damage and cost. Use a character with Player privileges to check mana and reagent consumption.
4. **Night market.** In the Town layout, enter `[gmland thieves` and walk four tiles west. An Admin can also use `[go 5706 1194 0` on Trammel. Enter `[fps` and look west (270°) and about 30° down at the wooden chest. Press **U** within two tiles of the chest. The lid opens when the server responds. **Take** moves the selected stack to your backpack. **Full bag** opens the shared container above the scene. **Open in 2D** also changes camera. **Esc** closes the chest. A fresh chest includes 37 gold coins. All players share its contents.

After updating, restart GM Land with the Town layout. When an older save first loads town revision 5, the market appears only if its spot is clear. The market chest is separate from the three locked practice chests. Opening it again does not replenish the contents.

See the [screenshot gallery](#screenshot-gallery). In first person, open **Camera** for **Reset** and **Refresh**.

## A close look in 3D

Use an isolated GM Land session for these examples. The travel and item commands require staff permissions.

- **Walk across the moat.** Enter `[go 1406 1626 28`, press **F8** from 2D and face west (270°). Walk with **W**, run with **Shift + W** and switch shoulders with **T**. The camera tracks distance travelled, changes rhythm on a mount, and settles when you stop. Set **Tab → Display → Footstep motion** between 0 and 150. The default is 100. A previous explicit choice to disable bob starts at 0. Enable motion and check the system's reduced motion setting if the view remains still.
- **Watch a cast.** In the arena, face a creature, close the shared action bar if open, press **3**, then **C**. Wait for the target request and use **Q**. Switch to shoulder view with **T**, choose **4**, press **C** and use **L** at the next prompt. The casting pose can hold while the cursor is up. Cancelling creates no projectile. A swing, hit reaction and loss of health are separate events.
- **Find a specific item.** On empty paving, enter `[add 0xEED` twice, then `[add 0xF0C` and `[add 0xF26`. Back up two tiles and look down. Toggle **O**, Shift-click one of the coins, then press **Esc** with the pointer unlocked. Check the stack in **B**. The renderer spreads small overlapping drops within their original tile. Pickup and targeting still use the server ID and position. The client shows up to ten labels within six tiles and skips occluded or crowded labels. Gear in hand follows your equipped layers.

## Characters and equipment

Open the expanded paperdoll with **P** and choose **3D**. Drag the portrait to see the back of a cloak or pack. In the world, use **F8** to enter first person and **T** to look over the shoulder. Equip a book, staff, ring or lantern. Look for changes to wrist details, the grip, the outer layer of a sleeve and the free hand during an attack. During a cast an equipped spellbook can stay open while the free hand traces the school's seal. The server still owns the item and determines which layers can be occupied together. See [Riders, portraits and spell gestures](3d-riders.md).

The character renderer uses articulated limbs, shaped sleeves, fingers, faces, hair, headwear, outer garments and accessories. The portrait uses the same outfit without its mount. A partial set of clothes can cover inner layers. The first-person camera draws what falls within the hand view. Ghosts and transformations keep their own silhouettes.

In the admin asset library, choose **3D model** beside **2D artwork**. A base item mapping places a model in the world. The **Equipped (hand or head)** variant can replace a held prop or headpiece independently. See the [fitting instructions and example GLBs](3d-studio.md). Use **Refresh** in the 3D view after changing the catalogue and reopen the portrait if it was already open.

The following measurements come from the local catalogues and extracted TileData. They describe coverage of the sampled inputs. Several entries can use the same rig or inventory style.

| Survey | Result | Interpretation |
| --- | --- | --- |
| Creature definitions | 1,639 entries, 378 body IDs, 614 distinct front and side mask pairs | The [bestiary audit](3d-bestiary.md) includes script aliases. 43 definitions need a name or a negotiated key to distinguish their family on a shared body. |
| Equipment | 1,220 wearable graphics in 138 styles | Tested on a human one at a time. Each changed the geometry or material of the sampled outfit. The audit excludes 26 unnamed face slots. |
| World items | 514 definitions, 468 art IDs | On the local catalogue, every ID produced selectable geometry at zero and twenty tiles. Some items use simplified packages or decorative shapes. |

Shards can supply custom art, different labels or no name. The renderer falls back to the body family and local TileData. A small set of unlabeled add-ons uses local definitions only after NodeUO negotiation and a metadata match. Characters sharing the same appearance can look alike. A full replacement for a creature takes precedence over its generated outfit. Custom equipment meshes are used for your character and for nearby figures within eight tiles in groups of up to twelve. In larger crowds, other characters keep their built-in representations.

### Reproduce the wardrobe survey

From the repository root, with local TileData available, run the two catalogue checks. The first saves `artifacts/sculpt/coverage.json` and the second writes `artifacts/diorama/item-coverage.json`.

```sh
node tools/audit/diorama-silhouettes.mjs
node tools/audit/diorama-items.mjs
```

The silhouette check rasterizes the front and side projections into 96 × 96 masks after normalizing for overall size. Colour alone cannot create a distinct outline. It also checks attack, hit and cast meshes for finite coordinates and verifies hand geometry for held items. These checks do not test every layer combination, visual fit or animation frame.

The following commands render posed WebGL studies and open the results to inspection without a private graphics pack or a running server. Open `artifacts/NodeUO-Wardrobe/index.html` afterwards. To compare two revisions, save the first set of PNGs in `artifacts/diorama/wardrobe-before/` before capturing the second. The gallery compares matching poses only.

```sh
node apps/client/scripts/diorama-creatures-gallery.mjs --wardrobe
node tools/audit/diorama-gallery.mjs --wardrobe
```

Run `node tools/audit/diorama-browser.mjs --fitting` to test both a headpiece and a hand model on the temporary market map. The test serves a catalogue only to its own browser, checks the worn serials, inspects the portrait and compares the gemstone on screen before and after restoring defaults. Add `--originals` for the optional pack. Rebuild the gallery to include the new captures.

## How the client builds the scene

- `diorama-model` samples a 51 × 51 tile area and an extra row of corner heights. The centre moves every four tiles. `diorama-stream` reuses the client's block cache, responds to changes in items and houses, and discards late results after a long teleport. The network update range stays the same.
- `diorama-buildings` and `diorama-roofs` assemble walls, openings, floors, stairs, roofs and ships from map components, multis and house designs supplied by the server. Doors sent as separate objects take priority. One tile equals one horizontal unit. Seven UO Z units equal one vertical unit.
- `diorama-worker` builds the scenery mesh off the main thread and passes the buffer to WebGL 2. If the browser blocks the worker, the client builds the geometry on the main thread. A job that misses its six-second deadline falls back locally. The client discards the delayed result but can reuse the worker if it responds within the next six seconds. Otherwise the worker stops. A separate buffer for moving characters lets the client animate them without rebuilding the town.
- `diorama-gl` draws the scene with materials generated in the browser, a shadow map and up to twelve nearby light sources at once. Auto adjusts distant detail or reflection cost before it reduces the rendering resolution. Closing the view releases GPU resources and stops the worker.
- `diorama-walk` uses the client's regular movement system, including prediction, server acknowledgements and corrections. The camera follows changes in elevation, interpolated steps, mounts and ghost state. The UO protocol and exported artwork stay unchanged.
- `diorama-local-art` builds materials for wood, masonry, brick, roofing, paving, grass, rock, soil and sand in memory. When you select Originals, it reads the corresponding files from the private library. It fills any gaps from one page of the local Classic atlas and uses procedural patterns if that data is unavailable. It never modifies the source images.
- `diorama-visibility` groups scenery triangles into cells six tiles across. The first-person camera skips cells outside the frame and draws nearby cells first. The depth buffer discards hidden fragments. The GPU renders instances of precipitation and dust. Lower quality settings reduce their number and shading cost.
- `diorama-light-field` computes lamp shadows from wall orientation and door state. Up to three nearby people carrying lit lanterns share the existing lighting budget. The shadow masks follow the bearers in eighth-tile increments and refresh with the streamed walls and doors. Light range and hand position are approximate. Orbit view hides vaulted ceilings. Dungeons use the client's reverb when ambient audio is enabled.
- `diorama-actions` compares where a ray from the reticle hits characters and scenery. A wall in front of a character blocks selection. `diorama-effects` responds to incoming animations, effects and damage. The system's reduced motion setting disables hand gestures, brief flashes and elaborate particle effects.

### Adaptive detail and motion

Use **F8** to enter first person, **T** to watch the character over the shoulder and **Tab → Display** to choose a quality preset.

- **Auto** measures CPU time during consecutive frames. On devices exposing `EXT_disjoint_timer_query_webgl2`, it also samples GPU time asynchronously every eighth frame. Disjoint timings, loading pauses and idle gaps do not count as sustained load. Telemetry labels these figures in milliseconds. CPU time includes the browser's rendering submission cost. These measurements are estimates and can overlap.
- Under sustained CPU load the renderer reuses unchanged idle poses beyond six tiles and eases distant detail. Active targets, movement, casts and equipment changes retain fresh poses. GPU pressure first replaces planar mirrors with local reflections and lowers texture filtering. The pixel budget can then step down. Recovery requires a longer run of fast frames. Manual presets retain their selected resolution budget.
- Supported devices filter oblique material sheets at up to 2× anisotropy in Medium or Auto and 4× from High upwards. Low uses trilinear filtering. Look along a paved road or across a timber floor, then walk past grass verges, stone footings and recessed windows. Close architectural trim depends on the local triangle budget.
- On a riverbank, look for gnats by day and fireflies after dark. Compare open grass, flags and leaves against sheltered spots behind walls. The same wind drives rain, smoke and foliage. Near-ground mist collects under trees and between raised banks. Low quality skips the meadow and detailed shelter samples.
- Watch a companion stop, climb a straight staircase or turn with a shield. Boots follow the three rendered treads using the current storey. Ambiguous decks and unsupported stair shapes retain ordinary foot placement. The saddle, rider and reins share the mount's gait. Equipment inertia and hit reactions affect presentation only.
- Shards may send optional regional weather, marks and resident tasks. The renderer follows the local front, draws marks on matching ground and gives visible residents work poses. Classic shards keep standard packet weather and local occupation cues. No effect changes collision, movement, combat or server visibility.

### Streets, rivers and woodland

Use the travel table below on a shard that allows GM travel. Try the same route with Classic and, if installed, Originals. Geometry follows local tile data. The chosen pack supplies the surface grain. Reduced motion suppresses animated effects such as projected window light, wakes and bird flights.

- **Britain bank and courtyard.** Walk up to a wall. Matching tile IDs and names distinguish wood, masonry, marble, sandstone and plaster. The local radar palette contributes to the tone where available. Explicit colours take precedence. Near the camera, look for timber braces, recessed bays, log courses and plinths. Custom tiles keep the general material when their names disagree with the classic IDs.
- **Window light.** Stand indoors next to an outside window during the day. A shaft follows the pane and the game clock. Watch the projected bars and drifting dust. Return outside at night for warm spill. The renderer uses nearby roof and wall samples to select a side. These are local approximations, so adjoining rooms can suppress the effect.
- **Bridge and docks.** Look down at the transition from paths to grass and from wet banks to moving foam. Where the map gives no bed height, distance from shore suggests depth. Water motion and wakes are visual. A raised bridge keeps the water beneath it separate from steps on the deck.
- **Yew.** Use Medium or higher. Approach a stand of trees on foot. Ferns, litter and mushrooms favour exposed ground below the canopy. Look for shafts between branches and a brief flight of birds. The flock is decorative, cannot be targeted and rests between flights.
- **Arena.** Press **T** and compare a practice partner in plate with one in leather. Watch the arms and shoulders at impact. A swing alone produces no hit reaction. Visible gear and body type guide the brief sparks, chips or soft flecks. These cues cannot tell you the server's damage type or the exact piece of equipment struck.

### The Northern Lights

Visit Dagger Isle on Trammel at night while the event is active. From the snow at `3994, 180, 0`, look north across the water. In first person, tilt the camera up by about twelve degrees to frame the curtains and both moons. Step closer to the shore to see the reflected light break into small ripples. The active crystal brightens while its matching item remains on the correct tile.

The three crystals have distinct cuts and colours. Tide is turquoise, Star is violet and Dawn is amber. Each cluster belongs to one real item. The shader follows the growth planes inside each crystal and picks up the shifting sky on its sloping faces.

The four phases build from a faint glow to a folded green and violet curtain. Watch the northwestern sky as the last phase begins. A meteor crosses towards the moons, with long gaps between trails. Reduced motion holds the sky still and omits the meteor. The light recedes in poor weather, with distance and at dawn. It stays off in underground scenes, in the overhead view and on other facets.

In the graphics report, `aurora` is the current sky strength from zero to one. `meteor` is the progress of the visible trail, or `-1` between passes. These effects reuse the sky and opaque surface passes. The lighter profile samples one curtain instead of two. Crystal notes change a shader parameter without rebuilding the terrain.

### Britain harbour at night

Visit the south pier on Trammel around `1482, 1767, -2`. Face east across the water. As you walk, look for warm streaks below illuminated lamp posts. The streaks follow the same ripples as the sky reflection and appear on wet decking after rain. Occlusion, weather, the viewing angle and the active light budget all affect the result. Unlit posts have no light. A fixed world-space flicker phase keeps each flame steady across terrain reloads.

During the harbour watch, use `[watch` and follow the three posts in order. When all three are lit, stand back from the last post, near `1484, 1770, -2`. Look towards the incoming ship. In first person or over the shoulder, an amber beam crosses the water at night. With reduced motion, it stays on a fixed bearing. The beam requires the current event, the matching visible lamp and open water. Roof and wall samples limit its reach. The renderer draws a single depth-tested strip and shares its direction with the water shader.

The graphics report records `activeLights` and `signalRange` in tiles. A zero range means the beam is inactive. The renderer keeps the existing six, nine or twelve light slots per quality preset. At capacity, distant lights near the selection boundary fade as the camera moves. Carried lights retain their reserved slots.

### Harbours, shelter and hardware budgets

- **Britain docks.** Walk along the low boardwalk over water. Compare the staggered plank ends, fastenings and tide marks with the wood on a high bridge. Approach a vessel to hear the rigging. Watch the stays, climbing ropes and canvas from the side. The hull rocks slightly in the swell. A stern wake follows an active UO `0xF6` movement step over exposed water. The renderer keeps interaction targets on the server tiles. Custom model overrides keep their own geometry.
- **The Pale Meridian.** On GM Land, enter `[gmland tide`, wait for the bell and use `[tide` to board. Examine the torn sail, glowing crest and light at the waterline in daylight and after dark. The special hull follows the event serial supplied by the shard. Regular boats need no extension.
- **Stone and timber.** At the castle, follow the mortar courses around corners and look under the stone arches. Approach a window in the rain to see runoff and wet timber. Change the viewing angle over stone paving to see grazing reflections. Frost, dirt and drying vary with the surface and weather.
- **Indoors.** Walk through an inn doorway during rain and close the door. Listen for the change in the rain. Turn from the window towards a lit hearth. Exposure settles over time. Chairs and cabinets cast short shadows away from visible firelight on the same floor. The static shadows refresh with the streamed scene. Embers and ash require a lit graphic.
- **Yew.** Look for small folded sprays near the canopy, then turn towards the light between the branches. Walk through leaf litter to disturb it. Use **T** and compare the motion of a cloak in strong rain, under cover and while turning. A swinging foot reaches over the lip of a step before the body moves up.

The renderer chooses persistent texture sizes once when opening a WebGL context. The performance readout shows the active resource profile alongside tracked memory. It uses the memory estimate exposed by the browser and the WebGL maximum texture size. These are allocation hints. They do not measure graphics memory. The most conservative applicable row wins.

| Resource profile | Browser hints | Material side | Shadow map side |
| --- | --- | ---: | ---: |
| Compact | Up to 2 GB or a texture limit below 4096 | 128 | 768 |
| Balanced | Up to 4 GB or a texture limit below 8192 | 256 | 1024 |
| Full | All other devices, including unknown memory with a sufficient texture limit | 256 | 1536 |

The **Auto** quality setting also limits weather instances as frame or memory pressure rises. Changing quality adjusts the effects budget without reallocating the material array. Fine branches and architectural accents yield to the remaining scenery budget. The main walls, decks and ordinary walk planes take priority.

## Town, travel and building

Try [The Unlit Lantern](game-systems/bridge-watch.md) in a Town lab using `[gmland britain`. Press **F8**. Face northwest towards Elian and use **U** or double-click him. Choose **Accept quest**. Right-click Ida to buy supplies. For the shorter story, use `[gmland lantern` in Lantern Row. Both use server gumps and one reward per character per route.

- **Inventory**. Use **List** on a bag to search and sort, then return to the bag or grid layout. On the expanded paperdoll, choose **3D** and drag the portrait sideways. The preview affects no equipment slots.
- **Abilities**. Open **Z**. Drag skills, spell icons and macro rows to the action bar. Alt-drag a bag item to bind it without lifting it. The shared bar takes over keys 1 through 0 while shown. Close it to restore the quick Magery selector.
- **Services**. Right-click a person, use the normal trade or conversation menu, or choose a phrase from **Adventure → Speech**. Review the chat line and press Enter to speak. Shards set their own vocabulary, prices, target range and services.
- **Travel**. Use **Adventure → Character** for radar, world map, party, buffs, quests and macros. If the client witnessed the death, the spirit notice shows your last position and the remaining number of tiles. After resurrection the marker stays until you reach the site or dismiss it. Switching cameras preserves the marker. Logging out clears it. A healer and the shard determine resurrection and loot rights.
- **Housing**. Request a house deed placement, aim down and confirm the footprint with G or a click. For an existing editable house, enter customization at its sign. Use F for an overhead view, drag to orbit, select a floor and a piece, then click the grid. Red marks an out-of-bounds brush or eraser. Use the existing editor to change floors, erase, revert, sync or submit for a quote. A preview is an estimate. Only the server can authorize placement or commitment.
- **Display**. Adjust field of view, HUD scale, sensitivity, motion, weather flashes, optional turn to speaker and quality. Auto adapts resolution to sustained frame times. System reduced motion takes precedence. **Save local model report** downloads a JSON summary of rendering counters, unknown body IDs and simplified artwork, without chat, names or account information.

## Scope and limits

The native interface draws server windows above the world using the same response handlers as 2D. Full-screen tools such as the world inspector may leave the camera. Static map objects have no serial number. You can target a static tile with a tool but cannot open it as a live container. The server decides collisions and access rights. Using a container and lifting and dropping items use standard UO packets.

The client interprets 2D data procedurally. Related creatures share skeletons, and distant figures have fewer details in a crowd. Rare creatures and equipment may have approximate shapes. The client may omit some decorations. Distant scenery on the horizon is decorative. In [3D Studio](3d-studio.md), admins can assign a model to an item, creature or building ID and restore its default appearance later.

The renderer combines procedural models with 32 KayKit models adapted to the client's materials. The [CC0 sources and licences](../apps/client/src/renderer/props/README.md) include optional instructions for rebuilding them. The client needs no external model downloads during play. For some unrecognised decorations, it builds simplified shapes from local artwork and dimensions.

Each area allows up to 210,000 triangles for scenery, 60,000 for characters and 59,000 for moving parts and simplified decorations. The client samples up to 9,216 objects, 80 characters and 32 multis. The browser test’s **ms mesh** counter covers data collection and geometry preparation on the CPU. Frame time and network latency are separate measurements.

## Browser tests

Run `pnpm audit:diorama` from the repository root. The test starts a temporary GM Land instance and opens Edge. It checks both cameras, lighting changes, input isolation, crossing the sampled area's boundary with server position confirmation, teleporting to a house and reopening the view in other districts. It saves screenshots to `artifacts/diorama`. Local world and building data are required.

Run `node tools/audit/diorama-browser.mjs --play` to check riding, Fireball, close combat and Lightning. By default, browser tests block access to the private art pack. Add `--originals` to test with the installed pack. Set `BROWSER_CHANNEL` to use another installed Chromium channel.

- `node tools/audit/diorama-browser.mjs --field` spawns eight objects, checks their labels and selects a specific coin. It verifies the increase in backpack gold even when the shard merges stacks, then checks that travel clears the old labels. At midnight it equips an unlit lantern and a lit one on the same bridge and compares the light on the planks.
- `node tools/audit/diorama-browser.mjs --stride --originals` measures the eye position sent to WebGL and saves the canvas as `artifacts/diorama/originals-walk.webm`. Omit the pack option for Classic. The gallery can include MP4 conversions named `bridge-walk.mp4` for Originals and `classic-walk.mp4` for Classic.
- `node tools/audit/diorama-browser.mjs --play --film` records the arena encounter as `classic-arena.webm` or `originals-arena.webm` with `--originals`. The recording contains only the game canvas. For the gallery, convert the file to MP4 with the same base name.
- `node tools/audit/diorama-items.mjs --gallery` checks the server catalogue at two distances and saves posed object studies and `item-coverage.json`. A shared mesh or a simplified relief can represent several graphics. The catalogue covers a subset of all possible shard art.
- `node tools/audit/diorama-browser.mjs --endurance --short` measures a short mounted crossing and saves `patrol-short.json` separately from a full patrol.

Use `--adventure` to check the Lantern Row quest, `--watch` for an on-foot Britain run, `--windows` for the shop and paperdoll, and `--endurance` for a five-minute mounted bridge patrol. Add `--short` to shorten the patrol to 15 seconds. The browser scripts run only on a temporary Town save. The patrol stores frame intervals and renderer counters under `artifacts/diorama/patrol.json`.

Use `--watch --witness` to connect two separate browser sessions. A Player buys supplies and retrieves the lens on foot. Another Player remains in 2D by the bridge and checks that the same lamp changes state. Use `--house` to place and erase a wall and switch floors on a new foundation. Use `--adventure --firefox` with Playwright Firefox and port 5173 free to check the second browser engine. The Firefox run binds the local Vite server to the sign-in origin so that module workers load from the same origin.

The `--profile` option measures client performance in the isometric view, in each 3D view and after returning to 2D. Add `--cycles` to check repeated transitions and forced context loss. See the archived [performance report](https://github.com/nerdrip/nodeuo/blob/v1.3.2/docs/audits/client-performance-2026-12-15.md) and [adventure checks](https://github.com/nerdrip/nodeuo/blob/v1.3.2/docs/audits/3d-adventure-2026-12-15.md) for results and reproduction steps.

### Models and camera

- `node tools/audit/diorama-browser.mjs --controls` checks the view shortcut, server lighting and weather, speech, command input, travel in both cameras and 2D chat history.
- `node tools/audit/diorama-browser.mjs --recovery` exercises the lab's death and resurrection commands. The test walks a ghost away from the body and checks the marker after switching views.
- `node tools/audit/diorama-browser.mjs --passage` checks transitions in both directions with the mouse wheel, position preservation, **Esc** and reduced motion.
- `node tools/audit/diorama-browser.mjs --props` opens a chest, checks the change in backpack gold, closes the chest and verifies the handoff to 2D. It then captures six locations on Trammel by day and night. Repeat with `--originals` if you have the pack.
- `node tools/audit/diorama-coverage.mjs` checks geometry generation for each static art ID on Trammel. The report at `artifacts/diorama/coverage.json` includes occurrence counts and sample coordinates. Geometry checks cannot assess visual quality.
- After both `--props` runs, run `node apps/client/scripts/diorama-creatures-gallery.mjs` and `node tools/audit/diorama-models-gallery.mjs`. Open `artifacts/NodeUO-Models/index.html`. The gallery labels staged demonstrations separately from captures of live server sessions. It includes local model studies and the video at `artifacts/diorama/passage/Moonwell.mp4` if available.

### Trammel tour

If you have permission to use `[go`, press **F8**, then **Enter** and type a command from the table. Use the compass to set your heading. Press **H** to hide the interface in first person. Press **Enter** to reopen chat for the next destination.

| Location | Travel command | Heading and what to check |
| --- | --- | --- |
| Britain bridge | `[go 1406 1626 28` | 270°. Hold **W** until X = 1393. Check both gates and the change in elevation from 28 to 30. |
| Courtyard | `[go 1385 1625 30` | 270°. Walk up the stairs. |
| Docks | `[go 1488 1760 -2` | 63°. Look at the mooring lines at sunset. |
| Bank | `[go 1444 1698 0` | 300°. View the street during a storm. |
| Bank interior | `[go 1439 1691 0` | 316°. Check the furnishings and ceiling. |
| Yew | `[go 664 859 0` | 35°. Look up through the canopy. |
| Waterfall | `[go 1327 535 39` | 270°. Look down from the bridge. |
| Wetlands | `[go 1208 2298 0` | 340°. Check the reeds by the hedge. |
| Despise | `[go 1304 1081 0` | 270°. Approach the entrance. |
| Deceit | `[go 5188 578 0` | 180°. Look at the light behind the gate and press **F** to change views. |
| Despise cavern | `[go 5521 671 22` | 270°. Look at the vault and cobwebs. |
| Smithy | `[go 1508 1467 0` | 0°. Look down at the anvils beside the forge. |
| Fountain | `[go 1369 1657 30` | 5°. Inspect the basin and water jets. |
| Wooden bridge | `[go 2690 2116 0` | 87°. Check the posts and ropes along the walkway. |
| Kitchen | `[go 1505 1449 0` | 21°. Look at the grill and hearth. |
| Music room | `[go 1548 1440 0` | 175°. Check the instruments and furnishings. |
| Coast | `[go 119 1362 -1` | 35°. Check the undergrowth and tree canopies. |

Sign in again and select the other art pack to compare textures. Buildings, passages and static objects have the same positions in both versions.

### Automated comparison

The [Trammel test report](https://github.com/nerdrip/nodeuo/blob/v1.3.2/docs/audits/trammel-3d-2026-12-15.md) records results for both packs, details of the bridge crossing and the limits of the tests.

Run the following commands from the repository root. The first works without the private art pack. The full comparison requires Originals for the second run and both sets of captures for the gallery.

```sh
node tools/audit/diorama-browser.mjs --trammel
node tools/audit/diorama-browser.mjs --trammel --originals
node tools/audit/diorama-gallery.mjs
```

The test starts a temporary GM Land process and visits locations outside the test area on the regular Trammel map. It passes through both gates and summons a crimson dragon in the temporary world. The main world save stays untouched. NPCs and decorations may differ on a persistent shard. Combine `--trammel` with `--bridge`, `--water` or `--dragon` to repeat a specific part of the test.

Find the results in `artifacts/diorama/trammel` and `artifacts/diorama/trammel-originals`. The suffixes `classic`, `day`, `night` and `orbit` identify the isometric view, daytime and nighttime first-person views, and the diorama. Open `artifacts/NodeUO-3D/index.html` to browse the offline gallery. If available, it also includes earlier shots from `trammel-before` and demonstrations of characters, combat and the editor. Keep generated gallery files and private textures out of Git.

Run the gallery command again after a field test or an encounter. Open `artifacts/NodeUO-3D/rendering.html` for the latest captures. **Classic / Originals** compares material sets. **Before / After** compares revisions with the same set. Posed studies are labelled separately from gameplay.

## Screenshot gallery

Use **F8** to switch between the two views of Moonwell. In GM Land, enter
`[gmland gate` at night, walk a few tiles east and turn northwest to see the
lanterns around the portal. Press **H** to hide the controls in first person.

| Classic · Moonwell in the browser | Diorama · The same square in 3D |
| --- | --- |
| [![Moonwell in the isometric browser client](screenshots/moonwell-classic.png)](screenshots/moonwell-classic.png) | [![The same square from above in WebGL 2](screenshots/moonwell-orbit.jpg)](screenshots/moonwell-orbit.jpg) |
| **Britain** · Across the castle bridge | **Trammel** · Above the falls |
| [![First-person view across a wooden bridge through the open castle arch](screenshots/britain-bridge.jpg)](screenshots/britain-bridge.jpg) | [![A waterfall seen over the railing of a bridge on Trammel](screenshots/trammel-falls.jpg)](screenshots/trammel-falls.jpg) |
| **Britain** · The smithy at night | **GM Land** · Looting a chest in 3D |
| [![Anvils and chain mail lit by three forges](screenshots/britain-smithy.jpg)](screenshots/britain-smithy.jpg) | [![An open wooden chest with coins, a potion and the Take controls](screenshots/market-chest.jpg)](screenshots/market-chest.jpg) |

### The Unlit Lantern

The [Britain night watch](game-systems/bridge-watch.md) starts at the east end of the bridge.
These two views use Classic materials in a temporary GM Land session.

| Crossing the drawbridge in shoulder view | Relighting the lamp in first person |
| --- | --- |
| [![A traveller approaching the castle in the rain](screenshots/watch-bridge.png)](screenshots/watch-bridge.png) | [![Elian beside the lit lantern with sparks rising over the gate](screenshots/watch-lantern.png)](screenshots/watch-lantern.png) |

### Creatures and 3D Studio

For a 26-second private show, enter `[gmland legends` from the map in
GM Land, then press **F8**. Face west and watch the castle courtyard.
Try the [3D field guide](3d-legends.md) for the controls, full
animation workflow, spell rehearsal, weather and profiling tour.

Enter `[gmland bestiary` to visit [Bestiary Island](3d-island.md).
Face north, then Alt-click a figure to compare the native sprite and 3D
animation. Both art sets stream models on demand. The [3D model catalogue](3d-model-coverage.md)
covers 621 creature and character profiles, with 37 [imported rigs](../apps/client/public/client-rigs/CREDITS.md)
and a native model for every profile. Run `node tools/audit/model-folio.mjs`
to browse the animated library offline without a shard or a game data export.

The bestiary image shows a staged encounter in the client renderer. In
[3D Studio](3d-studio.md), you can preview a dragon in the admin panel
before publishing a model override.

| Bestiary · Crimson dragon | 3D Studio · Model preview |
| --- | --- |
| [![A crimson dragon spreading its wings between two fires](screenshots/crimson-dragon.jpg)](screenshots/crimson-dragon.jpg) | [![Dragon preview with material, scale and rotation controls](screenshots/3d-studio.jpg)](screenshots/3d-studio.jpg) |
| **GM Land** · Frost at the castle | **3D Studio** · Skeleton and sprite in motion |
| [![Dragon breathing frost over the castle approach](screenshots/legends-frost.jpg)](screenshots/legends-frost.jpg) | [![A skeleton on the animated model timeline with the 2D reference enabled](screenshots/animated-studio.jpg)](screenshots/animated-studio.jpg) |
| **Bestiary Island** · Whisperwood | **Round Hall** · Comparing the attack poses |
| [![A timber wolf at the Whisperwood landing](screenshots/whisperwood.jpg)](screenshots/whisperwood.jpg) | [![A skeleton and its native sprite with the 3D joints visible](screenshots/round-hall.jpg)](screenshots/round-hall.jpg) |

| From the saddle | Lantern Row after dark |
| --- | --- |
| [![First-person riding view with the spell and combat controls](screenshots/saddle.jpg)](screenshots/saddle.jpg) | [![Moonlight and warm light on a timber house](screenshots/lantern-row.jpg)](screenshots/lantern-row.jpg) |

### Living districts and the Director

Visit `[gmland living` and try **Magic → Sanctuary** at Ember Yard. Close the
register, then press **F8** to see the archways at eye level. Use **Alt+Shift+2**
in 2D for the Field kit. In 3D open **Adventure → Display** to measure frame
times, capture a local take and export a silent WebM. The world stays live.

| Ember Yard · Sanctuary | 3D Studio · Dye protection |
| --- | --- |
| [![A glowing arch over the lamp-lit workshop](screenshots/ember-yard.jpg)](screenshots/ember-yard.jpg) | [![Comparing the base hue with a painted protection mask](screenshots/dye-atelier.jpg)](screenshots/dye-atelier.jpg) |

Follow the [five-minute route](field-rehearsal.md) or test
[workshop repairs and house spells](3d-living-world.md).
