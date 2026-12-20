# Admin interface audit

The browser checks used synthetic accounts, an in-memory world and disposable saves. The catalogues came from the local installation. No production saves, accounts or scripts were changed.

## What changed

- **Navigation** has a visible **Find** button and Ctrl+K shortcut. Search respects hidden sections, including the Admin-only World setup and Fitting room. Both the selected tab and search result stay visible when space is limited. Opening the shell leaves the fitting room unloaded.
- **Accounts and Characters** keep wide tables inside their own horizontal scroller. The header and rows share a column layout. **View** now hides columns in the first table, including virtual lists, and leaves unrelated tables alone.
- **Content Studio, Data Editor, Operations, Simulators, World Design and animation previews** keep controls accessible on narrow screens. Operations separates measurements from their labels.
- **Atelier** checks GM Land status before requesting a preview. With the lab stopped it supports local edits, explains how to start the lab and disables remote actions. Leaving a changed draft requires confirmation.

## Catalogue integrity and performance

- **[Local changes](content-layers.md)** are shared across Content Studio, Data Editor, the legacy JSON API, the visual definition editors and the game. A new profile writes overrides and additions to separate local files. A profile switch stages the layers first and rolls back a partially installed batch if a later write fails.
- **World setup** links directly to the placement catalogues and reports local changes. Regional NPCs use the same positions for preview and creation. Reloads release cached placement arrays, and the decoration and door passes share one parsed list per script generation.
- **Operations** loads the active panel on demand. The browser audit counted two requests when opening Operations and one when filtering the audit log. Stale reads cannot replace newer edits. The shell suspends unnecessary work when a view is hidden.
- **Recovery** covers stale editor tabs, failed activation, interrupted profile writes, changed source anchors, preserving local work across an update and explicit confirmation before clearing a conflicting catalogue.

The catalogue audit opened and validated 39 server JSON sources in Content Studio. The imported item class library includes 77 entries with graphic ID zero, including multi-part addons. These remain read-only library entries. Item Studio requires a usable inventory graphic before an override can be published.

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
| `pnpm audit:npc-wardrobe` | Fitting room inside NPC Studio, chance preview, authoring, reloading and restoring a profession's outfits |
| `node tools/audit/dressing-room-browser.mjs` | Six bodies, both preview surfaces, installed graphics modes, filters, colours, animation, local outfit storage and a Classic-only catalogue response |

World creation and editing are covered separately in [World setup](world-setup.md) and [World Editor](iso-world-editor.md).

## Limits

The layout checks used desktop Chromium with resized viewports. Touch input, physical devices, other browser engines and a screen reader still need separate testing. The checks sample common actions and equipment combinations. They do not validate every outfit, every animation frame, a production deployment or destructive changes on a live shard.
