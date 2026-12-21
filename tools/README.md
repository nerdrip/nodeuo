# Tools And Launchers

This directory contains the local development launchers and utility scripts for
the NodeUO workspace.

## Directory Layout

```text
tools/
  run-control-panel.bat   Windows Electron launcher
  run-control-panel.sh    Linux/macOS Electron launcher
  bats/                   Windows cmd launchers
  sh/                     Linux/macOS POSIX shell launchers
  audit/                  ServUO parity and coverage audit tools
  content/                optional Originals artwork and character pack tools
  extractors/             ServUO data extraction helpers
```

## Windows Launchers

| Script | Purpose |
| --- | --- |
| `tools\bats\install.bat` | install pnpm workspace dependencies |
| `tools\bats\extract-assets.bat [steps]` | extract UO assets into `apps/client/public/assets` |
| `tools\bats\run-server.bat` | server WebSocket on `/game` |
| `tools\bats\run-server-tcp.bat` | server WebSocket plus raw TCP for ClassicUO/Razor |
| `tools\bats\run-server-admin.bat` | server plus TCP plus admin panel |
| `tools\bats\run-client.bat` | browser client Vite dev server |
| `tools\bats\run-all.bat` | server+admin and browser client |
| `tools\bats\run-bridge.bat [host:port]` | WebSocket-to-TCP bridge with debug logs |
| `tools\bats\run-bridge-quiet.bat [host:port]` | bridge without packet debug logs |
| `tools\bats\run-client-bridge.bat [host:port]` | bridge plus browser client |
| `tools\bats\build-client.bat` | production client build |
| `tools\bats\test.bat` | workspace test helper |

## Linux/macOS Launchers

Run them from the repository root or directly by path:

```bash
chmod +x tools/run-control-panel.sh tools/sh/*.sh
tools/sh/install.sh
tools/sh/extract-assets.sh
tools/sh/run-server.sh
tools/sh/run-client.sh
```

| Script | Purpose |
| --- | --- |
| `tools/sh/install.sh` | install pnpm workspace dependencies |
| `tools/sh/extract-assets.sh [steps]` | extract UO assets into `apps/client/public/assets` |
| `tools/sh/run-server.sh` | server WebSocket on `/game` |
| `tools/sh/run-server-tcp.sh` | server WebSocket plus raw TCP |
| `tools/sh/run-server-admin.sh` | server plus TCP plus admin panel |
| `tools/sh/run-client.sh` | browser client Vite dev server |
| `tools/sh/run-all.sh` | server+admin and browser client in one terminal session |
| `tools/sh/run-bridge.sh [host:port]` | WebSocket-to-TCP bridge with debug logs |
| `tools/sh/run-bridge-quiet.sh [host:port]` | bridge without packet debug logs |
| `tools/sh/run-client-bridge.sh [host:port]` | bridge plus browser client |
| `tools/sh/build-client.sh` | production client build |
| `tools/sh/test.sh` | workspace test helper |

The shell launchers share `tools/sh/_common.sh`, which resolves the repository
root, checks Node/pnpm, and supplies a few default paths.

## Control Panel

`tools/run-control-panel.bat` and `tools/run-control-panel.sh` start the
Electron control panel. Its status header validates the configured UO source,
the optional local ServUO reference tree, and the optional KTX2 encoder before work starts.
It provides focused service groups for:

- the server, optional admin backend, and opt-in classic TCP listener;
- the browser client and optional outbound TCP bridge;
- selectable asset extraction, including an animations-only preset and an
  explicit ServUO content refresh;
- KTX2 conversion tool checks/install; and
- project dependency install/update.

The panel streams batched service logs into tabs, supports restart/copy actions,
uses the configured ports for conflict cleanup, attempts an authenticated
graceful server shutdown, and stops spawned child processes when the window
closes. Settings are local to the workstation and remain collapsed until they
are needed.

## Asset Extraction

The repository does not include UO client assets. Set `UO_SRC` to your local
Ultima Online Classic install and run extraction:

```bash
UO_SRC="/path/to/Ultima Online Classic" tools/sh/extract-assets.sh
```

```powershell
$env:UO_SRC="C:\Program Files (x86)\Electronic Arts\Ultima Online Classic"
tools\bats\extract-assets.bat
```

The optional positional argument is a comma-separated subset:

```bash
tools/sh/extract-assets.sh anim
tools/sh/extract-assets.sh multi,music
```

Supported steps include:

```text
hues,tiledata,art,texmaps,gumps,cursors,fonts,radarcol,map,statics,cliloc,
sounds,anim,music,multi,animdata,housedata,lights,verdata,professions,
speeches,multimap,unifont
```

Both `run-all` launchers [verify the core Classic files](../packages/extractor/README.md#verify-classic-data)
and retry a full extraction from `UO_SRC` after an interrupted run.

The `anim` step also builds compact Classic sheets for idle poses, travel,
combat and casting. With native PNGs and animation metadata already in
place, run `pnpm extract:classic-poses` to rebuild only the sheets. See
[Originals character sets](../docs/architecture/originals-characters.md)
for the separate optional pack.

## Verify a release

From the repository root, run `pnpm audit:xml-live` to check the world
catalogue and NPC outfits against all six extracted maps. Run
`pnpm release:check` for the [full release checks](../docs/operations/field-release.md#check-a-candidate-locally).
Add `--github` to include open Dependabot alerts when signed in with GitHub CLI.

With [local assets](../packages/extractor/README.md) installed, use
`pnpm audit:servuo-item-art` for inventory graphics, colours and blueprint
IDs. Run `pnpm audit:classic-equipment` for wearable layers and transformations.
The latter writes `artifacts/audit/classic-equipment/wearables.tsv` and
`summary.json`. See [how to read the results](../docs/admin/item-studio.md#reading-the-classic-world-preview).

To repeat individual checks of the admin panel, use the following commands.
The browser checks start temporary servers.

| Scenario | Command |
| --- | --- |
| Compare and restore catalogue changes | `pnpm audit:content-layers` |
| Restart GM Land with its own catalogues | `pnpm audit:gm-land-catalogues` |
| Populate and repair a selected facet | `node tools/audit/world-setup-browser.mjs` |
| Edit item appearances and effects | `pnpm audit:item-studio` |
| Preview and save an NPC outfit | `pnpm audit:npc-wardrobe` |

## Runtime Ports

| Service | Default |
| --- | --- |
| Browser client Vite | `http://localhost:5173` |
| Server WebSocket | `ws://127.0.0.1:2593/game` |
| Raw TCP listener | `127.0.0.1:2594` |
| Bridge WebSocket | `ws://127.0.0.1:2595/bridge` |
| Admin panel | `http://127.0.0.1:2596/` |

## Environment Variables

| Variable | Used by | Default |
| --- | --- | --- |
| `UO_SRC` | asset extraction | platform-specific guess |
| `UO_HOST` | server bind host | `127.0.0.1`; set explicitly for LAN |
| `UO_PORT` | server WebSocket port | `2593` |
| `UO_TCP_PORT` | raw TCP listener | unset except TCP launchers, then `2594` |
| `UO_CHARACTER_SLOTS` | character creation limit per account, integer `1..7`; existing higher slots are preserved | `5` |
| `UO_ADMIN_HOST` | admin bind host | `127.0.0.1` |
| `UO_ADMIN_PORT` | admin port | `2596` |
| `UO_ADMIN_USER` | admin auth | `admin` |
| `UO_ADMIN_PASS` | admin auth | set by admin launchers, change for real use |
| `UO_ADMIN_HTTPS_TERMINATED` | external admin bind guard | set to `1` only behind a TLS-terminating reverse proxy |
| `UO_DEV_AUTO_ACCEPT` | development account auto-creation | disable (`0`) when accepting network connections |
| `UO_BRIDGE_HOST` | bridge bind host | `127.0.0.1` |
| `UO_BRIDGE_PORT` | bridge WebSocket port | `2595` |
| `UO_BRIDGE_DEFAULT` | fallback target when URL omits `?target=` | empty |
| `UO_BRIDGE_ALLOW` | comma-separated allowed `host:port` targets | empty; required for a non-loopback bind |
| `UO_BRIDGE_ORIGINS` | comma-separated allowed browser origins | loopback origins only |
| `KTX2_TOKTX` | optional `toktx` path | auto-detected |

## Bridge Modes

The bridge lets the browser client connect to an external raw-TCP shard:

```text
browser client -> ws://localhost:2595/bridge -> external host:port
```

Use:

```bash
tools/sh/run-client-bridge.sh my.shard.example:2593
```

or:

```powershell
tools\bats\run-client-bridge.bat my.shard.example:2593
```

Passing `host:port` to a bridge launcher sets both the fallback target and a
single-target allowlist. A browser page with a non-loopback Origin needs an
explicit `UO_BRIDGE_ORIGINS` entry such as `https://client.example`; a
non-loopback `UO_BRIDGE_HOST` also requires `UO_BRIDGE_ALLOW`. Origin checks
apply to browsers, while the target allowlist also constrains native WebSocket
clients that do not send an Origin header.

## KTX2

PNG assets are the canonical fallback. KTX2/Basis is optional and improves GPU
upload/VRAM behavior for large atlases.

```bash
pnpm extract:ktx2:tool:check
pnpm extract:ktx2:tool:install
pnpm extract:ktx2
```

More details: [packages/extractor/ktx2-readme.md](../packages/extractor/ktx2-readme.md).
