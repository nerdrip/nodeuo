# NodeUO

Play Ultima Online in **classic isometric 2D** in your browser. NodeUO includes
a web client, a Node.js shard and an admin panel for building quests, placing
NPCs and running events. You can also connect a compatible desktop client
or press **F8** in the browser to try the optional 3D view.

**[New in 1.6.0](CHANGELOG.md)** · Browse [items and their variants](docs/admin/item-studio.md),
compare [creature animations](docs/admin/npc-studio.md#compare-animations)
and try transforming items in the [Fitting room](docs/admin/dressing-room.md).
[Upgrading an existing world?](#upgrading-an-existing-world) Refresh the house and boat blueprints once.

[Run locally](#run-locally) · [Screenshots](#screenshots) · [Game files](#artwork-and-extraction) · [Connect](#connections-and-compatibility) · [GM Land](#try-gm-land) · [Script API](docs/server-scripting.md) · [All guides](docs/README.md)

## Screenshots

[![A traveller crosses a wooden footbridge beside the falls and a garden of flowering trees on Trammel](docs/screenshots/classic-trammel-falls.webp)](docs/screenshots/classic-trammel-falls.webp)

**Trammel falls in Classic 2D.** These screenshots use the original Ultima Online
art from a [local game installation](#artwork-and-extraction). Click any image
to see it at full size. To take a picture without the interface, open
**Field → View → Photo mode** and press **Enter**.

| Plate armour and an open backpack | Magery spellbook and skills |
| --- | --- |
| [![A knight in plate armour in the 2D paperdoll, with the backpack open at Moonwell](docs/screenshots/classic-paperdoll.webp)](docs/screenshots/classic-paperdoll.webp) | [![A spellbook open to the first two circles of Magery beside the skills window on the Britain drawbridge](docs/screenshots/classic-spellbook.webp)](docs/screenshots/classic-spellbook.webp) |
| **Britain** · A dragon in the courtyard | **The Haunted Tide** · The Pale Meridian |
| [![A dragon facing a traveller on the stone path inside the castle walls](docs/screenshots/classic-dragon.webp)](docs/screenshots/classic-dragon.webp) | [![A boat draws alongside the ghost ship with its pale sails and spectral crew](docs/screenshots/classic-meridian.webp)](docs/screenshots/classic-meridian.webp) |
| **Yew** · Autumn under the trees | **Yew** · The same clearing in winter |
| [![An adventurer among amber leaves and tall trees near Yew](docs/screenshots/classic-autumn.webp)](docs/screenshots/classic-autumn.webp) | [![Wildlife between the same trees after snow covers the ground](docs/screenshots/classic-winter.webp)](docs/screenshots/classic-winter.webp) |
| **Trammel** · The hedge maze | **GM Land** · Lanterns at Moonwell |
| [![A footbridge leads into a maze of hedges at the edge of the woods](docs/screenshots/classic-hedge-maze.webp)](docs/screenshots/classic-hedge-maze.webp) | [![Lanterns light the blue portal and blossom trees in Moonwell square](docs/screenshots/classic-moonwell.webp)](docs/screenshots/classic-moonwell.webp) |

Try the [2D Field kit](docs/2d-enhanced.md) for targeting, outfits and window
layouts. In a separate [GM Land](#try-gm-land) session, enter `[gmland legends`
to watch the courtyard encounter or `[gmland tide` to play
[The Haunted Tide](docs/game-systems/haunted-tide.md).

### Optional 3D view

Press **F8** to see the same world through your character's eyes. Press it
again to return to the isometric view. [Controls](#play-in-first-person) ·
[Full 3D gallery](docs/diorama.md#screenshot-gallery)

| Moonwell after dark | Looking through the castle gate |
| --- | --- |
| [![Lanterns around the Moonwell portal in first person](docs/screenshots/moonwell-night.jpg)](docs/screenshots/moonwell-night.jpg) | [![First-person view across Britain's drawbridge through the open arch](docs/screenshots/britain-bridge.jpg)](docs/screenshots/britain-bridge.jpg) |

<details>
<summary>Admin tools · World editor and Spell Studio</summary>

| Atelier · Painting a test world | Spell Studio · Checking a cast |
| --- | --- |
| [![Atelier map editor with a path, trees and lanterns](docs/screenshots/atelier.png)](docs/screenshots/atelier.png) | [![Spell Studio evaluating the skill check for a spell](docs/screenshots/spell-studio.png)](docs/screenshots/spell-studio.png) |

</details>

## What you can do

- **Play in the browser.** The isometric client streams map chunks, animates
  characters and scenery, hides roofs indoors, and renders local lighting.
  It includes character creation, equipment and paperdolls, maps, journal,
  chat, targeting, macros, vendors and server-supplied windows called *gumps*.
- **Explore in 3D.** Press **F8** for first person or enter `[3d` for a diorama
  in a WebGL 2 browser. Both use the current game session. In first person
  you can move, open doors, loot chests, attack, cast Magery spells and ride mounts.
  **The world keeps running.** The server checks actions and movement.
  Use **T** for the shoulder camera or **Tab** for equipment, party, spells,
  house tools and display settings. Shard windows stay above the 3D world.
  Geometry, materials and character models are approximations.
- **Run a shard.** The server manages movement, visibility, combat, skills,
  magic, crafting, trade, pets, guilds, parties, death and resurrection.
  Scripts supply encounters, quests, vendors, housing, boats and world events.
- **Create in the game.** Compose a spell in the [Arcane Codex](docs/arcane-codex.md),
  share a scroll or attach rules to objects in a house. Draft a
  [building plan](docs/letters-and-plans.md), follow residents in
  [living towns](docs/game-systems/living-towns.md) or run a campaign with the
  [Folio and Director](docs/game-systems/seven-ports.md). Feature availability
  depends on the shard and negotiated client capabilities. See the
  [Mondain field guide](docs/mondain-field-guide.md) for quests, masteries,
  bonded pets and arcane invocations.
- **Author and operate.** In the admin panel, inspect accounts and entities,
  manage saves, edit content and gumps, inspect NPC behaviour, simulate
  quests and compare performance captures. The [world editor](docs/admin/iso-world-editor.md)
  includes a terrain generator, map layers, prefabs and undo. Use
  [World setup](docs/admin/world-setup.md) to review and run content stages
  for selected facets. **Content** groups the editors in one menu.
  In [Catalogues](docs/admin/content-layers.md), compare or restore individual entries,
  review a profile's local changes and manage new records separately.
  [Item Studio](docs/admin/item-studio.md)
  edits equipment and ordinary items with stat and skill bonuses, commands and
  triggered effects. [NPC Studio](docs/admin/npc-studio.md) manages townsfolk,
  creatures, outfits and loot. **NPCs & mobs → Animations** lets you compare
  Classic and installed Originals by body, action and facing. Both studios
  separate shipped definitions, reversible overrides and new records.
  Originals previews appear automatically
  when a character pack is available. The [Fitting room](docs/admin/dressing-room.md)
  shows the same outfit on a paperdoll and a moving character, with separate
  colours for each slot and local presets. Open it from **NPC Studio → Outfit**
  to assign a fixed outfit or weighted outfit variants to a profession.
  Script Studio offers source
  editing, visual rules, usage search and an integrated API reference.

## Run locally

Use Node.js `>=22.23` and pnpm `9.12.0`. The repository pins Node `24.18.0`
in `.nvmrc` and `.node-version`. Install pnpm globally or run `corepack enable`
if Corepack is available.

**Bring your own licensed Ultima Online Classic installation.** Game data is
excluded from Git. Point `UO_SRC` at the folder containing the MUL/UOP files.
Run the following commands from the repository root, replacing the example
path with yours.

### Windows PowerShell

```powershell
pnpm install
$env:UO_SRC = "C:\Program Files (x86)\Electronic Arts\Ultima Online Classic"
node packages/extractor/extract.js --src "$env:UO_SRC" --out apps/client/public/assets
.\tools\bats\run-all.bat
```

### Linux and macOS

```sh
pnpm install
chmod +x tools/run-control-panel.sh tools/sh/*.sh
export UO_SRC="/path/to/Ultima Online Classic"
node packages/extractor/extract.js --src "$UO_SRC" --out apps/client/public/assets
tools/sh/run-all.sh
```

For a graphical setup, run `tools\run-control-panel.bat` on Windows or
`tools/run-control-panel.sh` on Linux or macOS. The Electron Control Panel
manages extraction, dependencies, services, ports and logs. The web admin
panel manages the running shard.

### First login

1. Open the [web admin panel](http://127.0.0.1:2596/). The `run-all` and
   `run-server-admin` launchers default to **`admin` / `admin`** for local
   development. Override those credentials **before first launch** if you
   want different ones. See [settings](#settings-and-saves).
2. Open the [browser client](http://localhost:5173), connect to the local
   shard and create a character. On an empty local database with the launcher
   defaults, the first game Admin uses the panel credentials.
3. For a test session, follow [Try GM Land](#try-gm-land). To populate a new
   **main world**, open [World setup](docs/admin/world-setup.md) in the admin
   panel. Select all six facets and all stages, choose **Review plan** and
   confirm. In game, an administrator can also run `[createworld`. Either
   method changes persistent world data. Extraction supplies the terrain
   and fixed scenery.
4. To check a populated world, walk up to a banker and say `bank` in
   ordinary chat. Say `balance` to check your gold. GMs can use
   `[go britain-bank` to reach the bank entrance in Trammel.

### Upgrading an existing world

Before updating to 1.6.0, back up the full save directory together with
`apps/scripts/src/data/local/` if present. Preserve any direct edits to the
installed `data/config/` and `data/world/` files before updating the code.
The panel saves [local changes](docs/admin/content-layers.md) separately.
Restoring a catalogue leaves previously placed objects and terrain in place.

**Upgrading from 1.5.0 or earlier?** Refresh `multi.json` once to recover
the last component of affected houses and ships. From the repository root,
replace the path below with your Classic installation directory.

```sh
pnpm extract --src "/path/to/Ultima Online Classic" --only multi
```

A fresh full extraction already includes this fix. The [multi refresh](docs/architecture/multis-housing-boats.md#refreshing-an-extracted-catalogue)
leaves saves and local overrides intact. If you use Originals, install the
updated private pack for the revised hats, sleeves and shoes. Rebuild the
client if you serve a production build.

Restart the server and reload the client. On a populated shard the server
restores registered XML groups, repairs missing NPC clothes and reconnects
shops and other services. It also corrects obsolete spawn locations and
replaces recognizable XML placeholders with their intended items.

Use `[createworld gump` to review the stages. An Admin can run
`[createworld force` to fill missing content and record world content
version 6 without wiping the shard. To limit a repair to Trammel, use
`[createworld force 1`. A partial run leaves the full-world version alone.
See [save rehearsals](docs/operations/shard-readiness.md) and
[production settings](docs/operations/production-security.md).

## Try GM Land

GM Land runs a separate NodeUO process with its own accounts, characters and
saves. The town uses Green Acres in Trammel, so both clients can use an
ordinary map installation.

1. As an Admin, open [GM Land](http://127.0.0.1:2596/#gmland), choose
   **Start town**, **Open empty field** or **Resume world**, and wait for
   **online**.
2. As a GM or Admin, choose **Play in browser** to enter from the panel
   session. For desktop play, **ClassicUO login** displays a TCP port and
   a single-use login valid for 90 seconds. **Invite a tester → Create tester**
   lets an Admin issue an account confined to GM Land.
3. Enter `[gmland` in game chat. Choose **Field kit** for supplies, then
   try **Creatures**, **Housing**, **Magic**, **Weather** or **Systems**.
   In the town, use `[gmland gate` for the portal square, `[gmland market`
   for vendors, `[gmland build` for a building plot and `[gmland lamps`
   to compare day and night.
4. In the main panel, use **Refresh world** and select a character to
   adjust equipment, skills or rank. Reconnect as **Player** to test costs
   and permissions without staff privileges.
5. Use **Save checkpoint** before an experiment. Saving disconnects testers.
   **Restore** rolls back the test world and accounts. Script files keep
   their current contents.

The [GM Land guide](docs/admin/gm-land.md), [playground walkthrough](docs/nodeuo-playground.md)
and [Atelier guide](docs/atelier.md) include more scenarios in Polish.

### The Fall of Minoc

Open `[gmland minoc` in GM Land to start a cooperative mine rescue.
Fight the raiders, recover a shipment or supply the smiths, then read
the result in `[herald`. Start with the [scenario guide](docs/game-systems/fall-of-minoc.md).
The [frontier guide](docs/living-frontier.md) covers the market, wildlife
and dungeon camps on a regular shard.

Try the [spell and building workshops](docs/game-systems/arcane-workshop.md),
inspect [NPC activity and save differences](docs/admin/inspector.md)
or [rehearse a save upgrade](docs/operations/shard-readiness.md).

## Play in first person

Press **F8** to move from the map to your character's eye level and back.
The camera follows movement, elevation and mounts. Reassign or disable
the shortcut in **Options → Input → Switch 2D / 3D view**. Existing bindings
take priority. The local commands `[fps` and `[3d` open first person and
orbit view. Try them in GM Land at `[gmland gate` or `[gmland lamps`.

| Action | Controls |
| --- | --- |
| Fly between 2D and first person | Hold **Ctrl** over the world and scroll up one step past maximum zoom. Reverse past minimum zoom in first person or press **Esc**. The client respects reduced motion. |
| Walk or run | **W A S D** relative to the camera. Hold **Shift** to run. |
| Look around | Drag, use the arrow keys or press **M** for mouse look. Scroll to zoom. |
| Open a door or interact | **E** uses a nearby door. **U** interacts with a character or world item under the reticle or mounts a tame animal. **Y** dismounts. |
| Fight | Aim at a living target and press **X**. Toggle war mode with **V**. |
| Choose a spell | **1–4** select Heal, Magic Arrow, Fireball or Lightning. The spell menu lists all 64 Magery spells. |
| Cast | Press **C** and wait for the targeting prompt. Use **Q** for the centre reticle, click for a pointer target, **R** for yourself, **L** for the last visible mobile or **G** for ground. |
| Chat and commands | **Enter** opens chat and sends a line. **[** and **/** start commands. Use **Tab** for shard command completion, **↑ ↓** for sent lines and **Esc** to cancel. Use **Tab** outside chat to open Adventure. |
| Change the view | **T** toggles the shoulder camera, **F** toggles orbit, **H** hides the interface and **Camera → Reset** restores the camera. The shard supplies the time of day, lighting and weather. |
| Loot a nearby chest | Aim at the chest within two tiles and press **U**. **Take** moves a stack into your backpack. **Full bag** opens the container over 3D. **Open in 2D** changes views. |
| Inventory and spells | **B** opens the backpack, **P** equipment, **K** skills, **N** spellbook and **Z** the shared action bar. Right-click a merchant for services. |
| Return to the game interface | **Esc** releases the mouse, closes the container, cancels targeting, then exits on successive presses. Use **×** to finish targeting an item in 2D. |

Try [The Unlit Lantern](docs/game-systems/bridge-watch.md) on the Town layout.
Enter `[gmland britain`, speak to Elian and cross the castle bridge in the rain.
The journey uses the ordinary Trammel map inside the disposable world.

For a quick ride in GM Land, enter `[mounts horse` as an Admin in an
open area, then `[fps`. Look down to the east and press **U** when the
horse's name appears. Try `[gmland arena` and **Creatures** for combat.
To try the market chest in the Town layout, go to `[gmland thieves`,
walk four tiles west, enter `[fps` and look west and down at the chest.
The [2D and 3D field journal](docs/visual-tour.md) walks through the fitting
room, close creature models, distant terrain, 3D Studio and local comparison
gallery. Try the docks at dusk or the bank windows in rain.

For a closer look, open **Paperdoll → Gear → Art**. Turn the figure, zoom
to the face or try **Fit** to preview an outfit. The [illustrated paperdoll
guide](docs/illustrated-paperdoll.md) covers the optional full-body camera,
[character portraits](docs/character-portraits.md) and paired local screenshots.
Close views use [adapted MakeHuman head geometry](docs/head-models.md) under CC0.

The [3D guide](docs/diorama.md) includes a route through Trammel with
coordinates and camera directions for the bridge, waterfall and smithy.

The renderer builds geometry from the live map, static objects, structures
and characters. It derives nine surface materials from the selected set.
Missing Originals textures fall back to Classic and then to procedural
materials. Both views use the same world data and movement rules.
The 3D view uses articulated creature families and stylised mounts.
Doors, gates and chest lids follow server state. Inventory, custom housing
and trade windows share the same controls across views. The client
combines procedural models and [32 adapted CC0 props by Kay Lousberg](apps/client/src/renderer/props/README.md).
These ship with the 3D module and work without the optional Originals pack.

Administrators can use [3D Studio](docs/3d-studio.md) to preview models,
import static and skinned GLBs, edit clips, assign appearances by art,
multi, body, family or definition, and restore the defaults. Published geometry is public.
Open **3D model** next to **2D artwork** in the asset library to keep the
selected ID. Items can have a separate fitted model for either hand or
the head. See [the wardrobe guide](docs/diorama.md#characters-and-equipment)
for the fitting workflow, stock models and limitations.

## Connections and compatibility

| Client and destination | Connection | Local launcher |
| --- | --- | --- |
| Browser → NodeUO | `ws://127.0.0.1:2593/game` | `run-all` |
| ClassicUO or another compatible desktop client → NodeUO | Plain TCP on `127.0.0.1:2594` | `run-server-tcp` or `run-server-admin` |
| Browser → external UO shard | `ws://127.0.0.1:2595/bridge` → shard TCP | `run-client-bridge host:port` |

Use `tools\bats\<name>.bat` on Windows or `tools/sh/<name>.sh` on Linux and
macOS. Separate launchers include `run-server`, `run-client` and `run-bridge`.
For an external shard, pass its actual `host:port` to the bridge launcher.
See the [launcher and bridge guide](tools/README.md).

The classic UO binary protocol carries ordinary gameplay. The browser and
NodeUO server negotiate an additional JSON protocol for richer interfaces.
Classic and hybrid activities use standard packets, commands and gumps.
Enhanced-only activities show a notice on a classic client. A bridge forwards
the UO stream and cannot add NodeUO server features to another shard.

The raw TCP path expects **unencrypted UO traffic**. Set compatible client
and shard versions, data files and encryption options before connecting.
Test the specific client or emulator you intend to use. Browser deployments
can terminate TLS at a reverse proxy for HTTPS and WSS. See the
[compatibility guide](docs/game-systems/compatibility.md) and
[protocol extensions](docs/architecture/nodeuo-extensions.md).

## Settings and saves

Set environment variables in the process that starts the server. `pnpm server`
starts the shard directly. TCP and admin listeners are opt-in when starting
without launchers. `pnpm client` starts Vite separately on port `5173`.

| Variable | Effect |
| --- | --- |
| `UO_HOST`, `UO_PORT` | Bind the WebSocket server. Defaults to `127.0.0.1` and `2593`. |
| `UO_GAME_ORIGINS` | Allow these exact browser origins (comma-separated, including scheme and port). Set this for a separate client host or port in production. |
| `UO_TCP_HOST`, `UO_TCP_PORT` | Enable TCP by setting a separate port. Host inherits `UO_HOST`. |
| `UO_SHARD_NAME`, `UO_ADVERTISED_ADDRESS` | Set the shard name and the address advertised to clients. |
| `UO_ADMIN_HOST`, `UO_ADMIN_PORT` | Bind the web panel. The admin launchers use `127.0.0.1` and `2596`. |
| `UO_ADMIN_USER`, `UO_ADMIN_PASS` | Configure panel credentials. Setting the password or admin port enables the panel. |
| `UO_BOOTSTRAP_ADMIN_PASSWORD` | Create a persistent game Admin named by `UO_ADMIN_USER` on an empty account table. Existing passwords are preserved. |
| `UO_DEV_AUTO_ACCEPT` | Auto-create unknown accounts locally. Defaults to `0` in production. Set to `0` on any non-loopback game listener. |
| `UO_BRIDGE_ALLOW`, `UO_BRIDGE_ORIGINS` | Limit the optional bridge to specific `host:port` targets and browser origins. Production requires explicit targets, even on loopback. |
| `UO_CHARACTER_SLOTS` | Allow 1–7 slots per account, default 5. Lowering the limit preserves existing characters. |
| `UO_SAVE_DIR` | Override the default `saves/` directory. Use an absolute path for a predictable location. |

**Before exposing a service**, follow the [production upgrade guide](docs/operations/production-security.md).
Replace launcher credentials and set a separate
bootstrap password for a new shard. Only local development with automatic
account creation can reuse `UO_ADMIN_PASS` for the first game account.
Public game listeners validate supplied bootstrap passwords at 12 or more
characters. A non-loopback admin listener requires a password of at least
12 characters and `UO_ADMIN_HTTPS_TERMINATED=1`. Set that flag only after
configuring HTTPS termination. See [server configuration](apps/server/src/config.js).

**Back up the entire save directory.** The server batches dirty entities
through a persistence worker. While it runs, `world.sqlite-wal` and
`world.sqlite-shm` accompany `world.sqlite`. Use the admin backup operation
or shut down gracefully and checkpoint SQLite before copying files. Preserve
auxiliary state such as houses and map edits. Include the active scripts
directory’s [local content layers](docs/admin/content-layers.md#storage)
in the same backup.

On first migration, legacy accounts, player characters, inventories and pets
are imported. Legacy NPCs and generated objects are discarded. Keep a backup
before migration and review the [account lifecycle](docs/character-accounts.md).

## Artwork and extraction

| Directory | Contents | Tracked in Git |
| --- | --- | --- |
| `apps/client/public/assets/` | Extracted maps, terrain, art, gumps, animations, fonts, sound, housing data and manifests | No |
| `apps/client/public/custom/ui/` | Shared NodeUO interface illustrations | Yes |
| `apps/client/public/custom/npc-dialog/` | Shared dialogue artwork | Yes |
| `apps/client/public/custom/nodeuo-originals/` | Optional private world and character graphics | No |

Classic works with the standard extraction. For **NodeUO Originals · 4×**,
unpack the private folder once so that `index.json` sits directly inside
`apps/client/public/custom/nodeuo-originals/`. Run `pnpm originals:check`
to inspect the base installation. For layered characters, use the separate
[character checks](docs/architecture/originals-characters.md). Refresh the
login screen or rebuild the production client. The graphics selector appears only with a compatible installation.
Removing the folder restores Classic. Shared UI and NPC illustrations still
load. The browser can use standard atlases for sprite geometry and missing
frames when legacy `assets/nodeuo-originals-support/` metadata is absent.

Compatible packs can supply [layered character sets](docs/architecture/originals-characters.md)
for human, elf and gargoyle players and NPCs. Clothing follows movement
and falls. If a pose is missing, the client uses the standard renderer for
that pose. Players need the finished private pack. Source sheets stay with
the pack author.

The extractor reads MUL/UOP files and writes PNG, JSON and binary data.
For selective updates, use `tools\bats\extract-assets.bat "multi,music"` or
`tools/sh/extract-assets.sh multi,music` with `UO_SRC` set. Preserve PNG
fallbacks when generating optional KTX2 textures. Check for Khronos `toktx`
with `pnpm extract:ktx2:tool:check`, install it with
`pnpm extract:ktx2:tool:install` if needed, then run `pnpm extract:ktx2`.

From a clean checkout, install the workspace dependencies and run
`pnpm extract --src "/path/to/Ultima Online Classic"` from the repository root.
The default output is `apps/client/public/assets`. The animation step writes
the native PNGs, hashed metadata and compact Classic sheets for idle poses,
movement, combat, casting and hit reactions in the same pass. No previous
extraction or KTX2 tool is required.
Run `node packages/extractor/classic-ready.mjs` to check the core files.
If extraction was interrupted, repeat the full command above. With
`UO_SRC` set, `run-all` can do this automatically before starting services.
See the [extractor guide](packages/extractor/README.md) for source requirements.

Use `--only anim` for animation updates. If the native PNGs and shards are
already present, `pnpm extract:classic-poses` rebuilds just the compact sheets.
Run `node tools/audit/enhanced-2d-browser.mjs --strides` to check a real
walk and run in a disposable GM Land session after a full extraction.
Use `node tools/audit/enhanced-2d-browser.mjs --combat-poses` to check
equipped attack, spell and hit animations on first play and replay.
Run `node tools/audit/enhanced-2d-browser.mjs --combat-prediction` to check
a peaceful step, a spell shortcut hover and the switch into war mode before
the corresponding animation packets arrive.
Run `node tools/audit/enhanced-2d-browser.mjs --spell-volley` to check
shared animation frames, overflow priority, and 32 equipped casters in
the same scene. Add `--originals` to exercise the optional art pack.

### Upgrade an existing mobile atlas

The corrected reader uses the hexadecimal flags in `mobtypes.txt`. If
`mobiles-atlas-index.json` lacks `"animationLayout":2`, regenerate animations
from your local UO installation. Copying a new client over an old atlas
cannot repair incorrect frame offsets.

Older private Originals packs can refer to cells in the old atlas. Before
replacing that atlas, run the following command **once** if your pack has
no `animation-keys/index.json`. Use the original index with its matching
body shards. Keep `animation-keys/` with the private pack when distributing
it. Classic users can skip this step.

```powershell
node packages/extractor/index-original-mobile-keys.mjs apps/client/public/assets/mobiles-atlas-index.json apps/client/public/custom/nodeuo-originals
```

Rebuild and verify from the repository root. The KTX2 step is optional.

```powershell
node packages/extractor/extract.js --src "$env:UO_SRC" --out apps/client/public/assets --only anim
node packages/extractor/ktx2.js --out apps/client/public/assets --only mobiles
node tools/audit/mobile-appearance.mjs --items --verify
```

The audit checks frame bounds and the standing, walking and running cycles
in eight directions. `--verify` also hashes every published mobile page.
`--items` checks door, sign and animated static graphics and looks for a
paperdoll plate on at least one wearer for each named wearable. Use `--json`
to identify substitutions by template. Rebuild the production client, restart
the server and reload the browser. Startup repairs only eligible wild
creatures that still match the old stock appearances.

<details>
<summary>Maintain a private Originals library</summary>

Keep working files and prior layouts in `.sources/` inside the private
directory. Exclude them from player downloads. Vite blocks them during
development and excludes them from builds. Local builds link published PNGs
and support data. Set `GFXV2_DIST_COPY=1` to produce a portable copy.

Under the private folder, `art/` holds `lands/`, `texmaps/`, `statics/` and
`gumps/`. `mobs/` groups creatures by body, animation and direction.
Wardrobe v2 keeps character sheets in `art/characters/`, world manifests
in `characters/` and portrait fits in `fits/`. Older packs use per-frame
player and equipment animation data in `art/mobiles/`.

Run `node packages/extractor/nodeuo-originals.mjs` with the appropriate
arguments from the repository root. Some import and audit modes read
`apps/client/public/assets/nodeuo-originals-support/index.json`.

| Arguments | Result |
| --- | --- |
| `--organize-plan`, then `--organize` | Preview and apply the layout of a sharded library. |
| `<recipe.json>` | Publish runtime images and update the index. Counts distinguish source cells, PNGs and client targets. |
| `--fits <bundle.json>` | Publish verified animation and paperdoll fits. An `items` array scopes an exact outfit and `dyeMix` accepts 0–1. |
| `--canonical-paperdolls <bundle.json>` | Publish a wearer body with independent equipment layers. |
| `--auxiliary <index.json>` | Publish cursors and lights. |

Paint each paperdoll item on a transparent 260 × 237 logical canvas at 4×
with a shared origin. Match the frontal landmarks of each body and race.
The client applies layer order and hues. An unavailable frontal layer makes
the entire figure fall back to the compatible Classic layout.

| Check | Command |
| --- | --- |
| Importer fixtures without the private library | `node --test "packages/extractor/test/nodeuo-originals*.test.mjs"` |
| Install and removal without the private library | `node apps/client/scripts/smoke-originals-folder.mjs` |
| Wardrobe v2 with private source sheets | `node tools/content/originals-wardrobe.mjs --verify` |
| Legacy per-frame library coverage | `node tools/content/audit-nodeuo-originals-coverage.mjs --require-complete` |
| Legacy paperdoll alignment | `node tools/audit/originals-paperdolls.mjs --strict --json artifacts/originals-paperdolls.json` |
| In-game equipment previews | `node tools/audit/live-paperdoll-contacts.mjs --out artifacts/contacts --presets` |

</details>

## Architecture

| Workspace | Responsibility |
| --- | --- |
| [apps/server](apps/server) | Authoritative world, sessions, packet handlers, spatial and ownership indexes, persistence, [systems](apps/server/src/systems/README.md) and admin HTTP service |
| [apps/scripts](apps/scripts) | JavaScript gameplay modules, item and creature definitions, AI, skills, spells, loot, quests, events and commands |
| [apps/client](apps/client) | Vite, PixiJS v8, isometric rendering, WebGL 2 exploration, asset caches and interaction |
| [apps/bridge](apps/bridge) | WebSocket to raw TCP transport for external shards |
| [apps/control-panel](apps/control-panel) | Electron service manager and local tooling |
| [packages/protocol](packages/protocol) | UO packets, binary codecs and Huffman compression |
| [packages/nodeuo-protocol](packages/nodeuo-protocol) | Independently versioned NodeUO JSON schemas |
| [packages/extractor](packages/extractor/README.md) | Offline conversion and atlas generation using Node.js and sharp |

Application version `1.6.0` follows [package.json](package.json). The private
[JSON protocol package](packages/nodeuo-protocol/package.json) is at `2.1.0`.
See the [changelog](CHANGELOG.md) for release history.

### Write a gameplay module

Read the [engine and content boundary](apps/server/src/content/ARCHITECTURE.md)
and [Script API](docs/server-scripting.md). On a running shard,
[Admin → Docs](http://127.0.0.1:2596/docs) provides a searchable Scriptbook,
examples and an inventory of active scripts. Open
[Script Studio](http://127.0.0.1:2596/script-studio) to edit and test rules.

Keep gameplay definitions in `apps/scripts/src`. Use `defineScript()` for
simple modules, `api.lifecycle` for reloadable registrations and `api.systems`
for engine services. Prefer indexed `api.game` reads and helper modules
`_inventory.js`, `_movement.js`, `_spatial.js` and `_entities.js` over full
world scans. Move entities through `api.game.item.move`, `api.game.mobile.move`
or `api.game.mobile.teleport` so ownership and position indexes stay current.

See [gump authoring](docs/scripting/gumps.md), [configuration and publishing](docs/scripting/configuration.md)
and the [game-system tutorial](docs/game-systems/authoring-tutorial.md).

### World events and diagnostics

Open **Director → World events** to rehearse a sequence in GM Land, or
**Performance lab** to compare replay times, examine recorded stalls and
inspect busy regions. The [operator guide](docs/operations/field-release.md)
covers the timeline, testing, local diagnostics and rollback boundaries.
Use **Director → Seasons & wildlife** to try a short year in Yew or pin a
climate to a district. [A year in Trammel](docs/operations/realm-cycle.md)
covers the two siege outcomes, player-led repairs and a local comparison
gallery for both graphics sets.
Set **Weather → Midnight** in GM Land, then enter `[gmland watch` to bring
the Amber Tern home. Read `[watch`, light three posts on Britain south pier
and face southeast. [The Lantern Watch](docs/game-systems/lantern-watch.md)
covers the group activity, Director controls and the 2D and 3D comparison.

For [The Northern Lights](docs/game-systems/northern-lights.md), enter
`[gmland aurora`, then `[aurora`. Play three phrases on the crystals, collect
a shard and press **F8** to look north over the water at midnight.

Open [Creature Hunt](docs/creature-hunt.md) with `[gmland hunt` as a GM.
Watch a wolf pack or a mixed patrol pick targets in 2D and 3D, then inspect
each creature's decisions with `[gmland hunt read`.

See [AI pulse measurements](docs/ai-pressure.md) for a crowded shard and
[login waves](tools/audit/mixed-entry.md) for **Performance lab → World entry**,
queue settings and a repeatable local test.

For a crewed ghost ship, try `[gmland tide`, wait for the vessel to arrive
and enter `[tide`. [The Haunted Tide](docs/game-systems/haunted-tide.md)
covers the two endings, freight, rescue, the route editor and the local gallery.
See [sea trials](docs/operations/field-release.md#review-the-sea-trials) to reproduce the checks.
See [regional scenes](docs/regional-scenes.md) for client features and weather,
and [2D travel](docs/architecture/travel-camera.md) for camera controls and streaming.

## Build and verify

The [performance checklist](docs/operations/optimization-scope.md) links each acceptance check to its measurements and reproduction commands.

Run checks from the workspace root. Choose focused checks during development.
Browser audits need local game data and the browser specified by the audit.

| Scope | Command |
| --- | --- |
| [Gameplay, persistence and script wiring](docs/operations/field-release.md#wider-regression-checks) | `pnpm audit:systems` runs seven package suites and script checks. `pnpm audit:systems:full` also probes local world data, Chromium and isolated shards. |
| [Login and world saves](docs/architecture/login-and-save.md) | `node tools/audit/auth-save-budget.mjs` |
| [Siege and position recovery](docs/architecture/server-pressure.md) | `node tools/audit/mixed-shard.mjs --siege --groups 3 --save` |
| [Combat delivery and WebSocket traffic](docs/architecture/server-pressure.md#combat-delivery) | `node tools/audit/combat-delivery.mjs` and `node tools/audit/combat-websocket.mjs` |
| [Movement visibility in a crowd](docs/movement-visibility.md) | `node tools/audit/movement-visibility.mjs` |
| [Crowded entry and world replication](docs/architecture/server-pressure.md#crowded-entry-and-world-replication) | `node tools/audit/entry-visibility.mjs` and `node tools/audit/world-components.mjs` |
| [Adaptive crowd replication](docs/architecture/server-pressure.md#adaptive-crowd-replication) | `node tools/audit/adaptive-crowd.mjs` and `node tools/audit/mixed-shard.mjs --groups 22 --seconds 12 --spectator` |
| [Outbound queues and slow receivers](tools/audit/outbound-pressure.md) | `node tools/audit/outbound-pressure.mjs` |
| [The Northern Lights over native TCP](docs/game-systems/northern-lights.md) | `node tools/audit/gm-land.mjs --aurora` |
| [First arrival and movement](docs/architecture/arrival-streaming.md) | `pnpm --dir apps/client exec vitest run arrival-streaming` |
| [Catalogue changes and restoration](docs/admin/content-layers.md) | `pnpm audit:content-layers`, `pnpm audit:gm-land-catalogues` |
| [Item graphics, Classic equipment and transformations](docs/admin/item-studio.md#verify-a-servuo-refresh) | `pnpm audit:servuo-item-art`, `pnpm audit:classic-equipment` |
| [Item Studio](docs/admin/item-studio.md) and [NPC outfits](docs/admin/npc-studio.md) | `pnpm audit:item-studio`, `pnpm audit:npc-wardrobe` |
| [Local release checks and recovery](docs/operations/field-release.md) | `pnpm release:check` |
| [XML spawns, NPC outfits and item sources](apps/scripts/src/data/README.md) | `pnpm audit:xml-live` with all six maps extracted |
| [Production security and deployment](docs/operations/production-security.md) | `pnpm audit:security`, `pnpm release:check --github` |
| [Mixed client pressure test](docs/architecture/server-pressure.md) | `node tools/audit/mixed-shard.mjs --groups 2 --save` |
| [Regional weather and events](docs/regional-scenes.md) | `node tools/audit/diorama-browser.mjs --edition` and repeat with `--originals` |
| Workspace | `pnpm lint`, `pnpm test`, `pnpm build` |
| Server and scripts | `pnpm --filter @uo/server test`, `pnpm audit:quest-chains` |
| Client build and smoke suite | `pnpm --filter @uo/client build`, then `pnpm --filter @uo/client run smoke` |
| Lighting and roofs | `pnpm --filter @uo/client run smoke:light`, `pnpm --filter @uo/client run smoke:roof` |
| [Client performance](docs/operations/field-release.md#investigate-a-stall) | `pnpm client:perf-smoke`, `pnpm client:profile`, `node tools/audit/diorama-browser.mjs --profile` |
| GM Land, [3D](docs/diorama.md) and authoring | `pnpm audit:gm-land`, `pnpm audit:diorama`, `pnpm audit:script-studio` |
| First-person riding, spells and combat with Classic assets | `node tools/audit/diorama-browser.mjs --play` |
| Equipment, creature silhouettes and GLB fitting | `node tools/audit/diorama-silhouettes.mjs`, `node tools/audit/diorama-browser.mjs --fitting` |
| View shortcut, chat, server weather and camera transitions | `node tools/audit/diorama-browser.mjs --controls --passage` |
| Loot and scenery | `node tools/audit/diorama-browser.mjs --props`, optionally with `--originals`. Run `node tools/audit/diorama-coverage.mjs` to check geometry coverage on local Trammel statics. |
| Trammel map comparison | Run `node tools/audit/diorama-browser.mjs --trammel`, repeat with `--originals` if installed, then run `node tools/audit/diorama-gallery.mjs` to generate `artifacts/NodeUO-3D/index.html`. |
| [3D Studio](docs/3d-studio.md) | `node tools/audit/model-studio.mjs` checks the WebGL preview, GLB import, publishing and restoring defaults in a temporary directory. |
| Seven Ports | `pnpm audit:voyage` |
| Asset conversion preview | `pnpm --filter @uo/extractor run ktx2:dry-run` |
| Reference comparisons | `pnpm audit:servuo`, `pnpm audit:servuo:map:check`, `pnpm audit:classicuo:map:check` |

ServUO and ClassicUO parity audits require optional local trees in
`templates/`. Follow [reference setup](docs/reference-sources.md) before
running those comparisons. The runtime has no dependency on those checkouts.

## Contributing and licensing

Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md).
Describe the change and include tests or reproduction steps. Keep generated
assets, private libraries, world saves, player data, accounts and secrets
out of commits.

Project code is licensed under [AGPL-3.0-or-later](LICENSE). Contributions
must be compatible with that license. When distributing modified versions or
offering them over a network, follow the corresponding source requirements
in the license. Respect third-party notices in source files and documentation.
Ultima Online game files are supplied separately by the operator.
