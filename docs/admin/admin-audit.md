# Admin interface audit

The browser checks used synthetic accounts, an in-memory world and disposable saves. The catalogues came from the local installation. No production saves, accounts or scripts were changed.

## What changed

- **Content** groups the editors [by task](content-layers.md#choose-an-editor). The shared navigation includes a small-screen selector. Old bookmarks retain their role checks. Only the active editor loads. **NPCs & mobs → Animations** plays bodies, while **Assets** manages the underlying files. Switching an asset to 3D leaves the selected library accessible.
- **Navigation** groups the main controls under **People**, **World**, **Tools** and **Server**. Dashboard, Content, Script Studio and Docs remain direct destinations. A compact picker uses the same permissions on narrow screens. Press Escape to close an open group. **Find** (Ctrl+K) honours section permissions and can jump straight to a panel such as **Operations → Storage** by searching for `backup`.
- **People → Characters → Item locator** is the shared search for live items. Search by owner, name, definition, graphic ID or serial and choose owned items, ground items or all locations. **Inspect** includes a teleport action for authorised staff and a link to the definition when available. Edit definitions under **Content → Items**.
- **Server → Platform** filters moderation cases on Enter or with **Filter**. This sends one request to the moderation endpoint and preserves the unsaved approval policy.
- **Accounts and Characters** keep wide tables inside their own horizontal scroller. The header and rows share a column layout. **View** now hides columns in the first table, including virtual lists, and leaves unrelated tables alone.
- **Content Studio, Data Editor, Operations, Simulators, World Design and animation previews** keep controls accessible on narrow screens. Operations separates measurements from their labels.
- **Atelier** checks GM Land status before requesting a preview. With the lab stopped it supports local edits, explains how to start the lab and disables remote actions. Leaving a changed draft requires confirmation.

## Catalogue integrity and performance

- **Item identity** uses the declared ServUO class. References to other classes in the same file cannot rename a template or replace its graphic. For example, `[give EnhancedBandage` creates a bandage, and the bandage command cannot consume a fountain or first-aid belt. A placement-only controller or blueprint cannot be put into a backpack by name.
- **Item Studio** separates templates from definitions, searches variants by label and graphic ID, and opens an imported definition from the protected source list. See [the catalogue checks](item-studio.md#verify-a-servuo-refresh) for import and preview coverage.

- **[Local changes](content-layers.md)** are shared across Content Studio, Data Editor, the legacy JSON API, the visual definition editors and the game. A new profile writes overrides and additions to separate local files. A profile switch stages the layers first and rolls back a partially installed batch if a later write fails.
- **World setup** links directly to the placement catalogues and reports local changes. Regional NPCs use the same positions for preview and creation. Reloads release cached placement arrays, and the decoration and door passes share one parsed list per script generation.
- **Server → Operations** loads the selected panel on demand and records it in the URL. The browser audit counted two requests when opening Runtime and one when filtering the audit log. **Live metrics** shows measurements. **Server → Performance lab** runs diagnostic sessions.
- **Recovery** covers stale editor tabs, failed activation, interrupted profile writes, changed source anchors, preserving local work across an update and explicit confirmation before clearing a conflicting catalogue.

The catalogue audit opened and validated 39 server JSON sources in Content Studio. [Item Studio](item-studio.md#servuo-artwork) distinguishes fixed artwork, selectable variants, multis, add-ons, hidden markers, runtime assignments and internal objects. Use **Needs graphic** to investigate unresolved static artwork.

The GM Land check used a copy of the installed 107,951-row decoration list. One static became a gate and two new statics were added. Active decoration counts changed from 105,632 to 105,633 and doors from 2,094 to 2,095. One additional regional character changed that count from 141 to 142. Restart and restore checks compared the installed files byte for byte.

## Coverage

The layout pass covered 35 distinct views and states at 375, 768 and 1440 CSS pixels. It included login, the shell, search, accounts, characters, Content Studio, Assets, Item Studio, NPC Studio, Script Studio, 3D Studio, Director, Atelier, GM Land, AI Graphs, Simulators, Platform, Operations, Performance, World Inspector, logs, documentation and legacy bookmarks. It checked for page overflow, clipped controls, missing labels, duplicate IDs and browser errors. Embedded tools were measured inside their frames.

Run the browser checks from the repository root with Playwright available. Set `BROWSER_CHANNEL=msedge` to use an installed Edge browser.

| Command | Main checks |
| --- | --- |
| `pnpm audit:content-layers` | All Studio catalogues, full placement list, comparison, restores, stale drafts and layer conflicts |
| `pnpm audit:gm-land-catalogues` | Runtime changes in a real sandbox, world counts, restart and recovery |
| `node tools/audit/admin-director-browser.mjs` | Dialogue, NPC overrides, events, terrain and play testing |
| `node tools/audit/script-studio-browser.mjs` | Source, activation, concurrent changes and recovery on disposable scripts |
| `node tools/audit/world-inspector-browser.mjs` | Live inspection and checkpoint comparisons |
| `node tools/audit/performance-lab-browser.mjs` | Replay cancellation and isolation |
| `node tools/audit/admin-browser-e2e.mjs` | Navigation, role-aware search, form cancellation, virtual tables, responsive layouts, offline recovery, Content Studio, Assets and embedded editors |
| `node tools/audit/map-workbench-browser.mjs` | Map generation, saving changes and loading the saved map again on a disposable shard |
| `node tools/audit/atelier-browser.mjs` | Painting, undo, timeline, preview, install, play, restore and export on disposable GM Land |
| `node tools/audit/gm-land-browser.mjs` | Role limits, sign-on, lab lifecycle, AI inspection, invitations, revocation and simulations |
| `pnpm audit:classic-equipment` | Native paperdoll and world bindings, gargoyle stances, missing layers and creature transformations |
| `pnpm audit:item-studio` | Item edits, source variants, overrides, restoration, effects, appearance pickers and Classic-only mode |
| `pnpm audit:npc-studio` | Animation sources, playback and seeking, body links, definition editing, Classic-only checks and phone layout |
| `pnpm audit:npc-wardrobe` | Fitting room inside NPC Studio, chance preview, authoring, reloading and restoring a profession's outfits |
| `node tools/audit/dressing-room-browser.mjs` | Six bodies, both preview surfaces, installed graphics modes, filters, colours, animation, local outfit storage and a Classic-only catalogue response |

World creation and editing are covered separately in [World setup](world-setup.md) and [World Editor](iso-world-editor.md).

## Limits

The layout checks used desktop Chromium with resized viewports. Touch input, physical devices, other browser engines and a screen reader still need separate testing. The checks sample common actions and equipment combinations. They do not validate every outfit, every animation frame, a production deployment or destructive changes on a live shard.
