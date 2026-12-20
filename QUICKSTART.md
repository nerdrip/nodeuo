# Quickstart

This is the shortest path to a local development shard. The full project
overview is in [README.md](README.md), and launcher details are in
[tools/README.md](tools/README.md).

## Requirements

- Node.js `>=22.23` (`24.18.0` is pinned in `.nvmrc` and `.node-version`)
- pnpm `9.12.x` through Corepack or a global install
- A legal local installation of Ultima Online Classic if you need to extract
  client assets

```bash
node -v
corepack enable
pnpm -v
```

## Install

```bash
pnpm install
```

## Extract Assets

The repository does not ship Ultima Online art, maps, sounds, or client data.
Generate local assets from your own UO Classic install:

```bash
# Linux/macOS/Git Bash
export UO_SRC="/path/to/Ultima Online Classic"
sh tools/sh/extract-assets.sh
```

```powershell
# Windows PowerShell
$env:UO_SRC="C:\Program Files (x86)\Electronic Arts\Ultima Online Classic"
tools\bats\extract-assets.bat
```

Output goes to:

```text
apps/client/public/assets/
```

That directory is ignored by Git. Run `node packages/extractor/classic-ready.mjs`
to check the core Classic files. If extraction was interrupted, repeat the
full command or use `run-all` with `UO_SRC` set. See the
[extractor guide](packages/extractor/README.md#verify-classic-data).

## Run

### Linux/macOS

```bash
sh tools/sh/run-server.sh
```

In another terminal:

```bash
sh tools/sh/run-client.sh
```

### Windows

```powershell
tools\bats\run-server.bat
```

In another terminal:

```powershell
tools\bats\run-client.bat
```

Open:

```text
http://localhost:5173
```

The browser client connects to:

```text
ws://127.0.0.1:2593/game
```

## One-Command Dev Launch

Linux/macOS:

```bash
sh tools/sh/run-all.sh
```

Windows:

```powershell
tools\bats\run-all.bat
```

`run-all` starts the server with TCP and admin enabled, then starts the browser
client. The launchers bind the game and admin listeners to `127.0.0.1` by
default. The admin panel is local-only unless you change its bind address:

```text
http://127.0.0.1:2596/
user: admin
pass: admin
```

The `admin` password above is for local development only. Set a strong
`UO_ADMIN_PASS` and disable development account auto-creation with
`UO_DEV_AUTO_ACCEPT=0` before intentionally binding the shard to a network
interface with `UO_HOST`. If `UO_ADMIN_HOST` is non-loopback, the server also
requires a password of at least 12 characters and
`UO_ADMIN_HTTPS_TERMINATED=1` behind a TLS-terminating reverse proxy. The
launchers do not print your configured admin password. For a new
network-exposed shard, set `UO_BOOTSTRAP_ADMIN_PASSWORD` separately to create
the first game Admin account.

For production, set `NODE_ENV=production` and configure `UO_GAME_ORIGINS`
when the client is on a different host or port. The optional bridge requires
`UO_BRIDGE_ALLOW` in production even on loopback. Review the
[production upgrade guide](docs/operations/production-security.md) before
switching traffic to the new server.

The server allows five characters per account by default. Set
`UO_CHARACTER_SLOTS=1` through `7`, or change **Character slots** in the launcher
settings before starting it. See [character accounts](docs/character-accounts.md)
for migration and deletion behavior.

## Populate a new world

After `run-all`, open [the browser client](http://localhost:5173) and sign
in with your game Admin account. On a fresh local installation the launcher
defaults use the panel credentials for the first game Admin.

1. Create a character and enter the main shard. To populate an empty world,
   open [World setup](docs/admin/world-setup.md) in the panel. Select all
   facets and stages, choose **Review plan** and confirm. You can also run
   `[createworld` once in game chat as an administrator.
2. Wait for the completion and save messages. Enter `[go britain-bank`
   and approach the counter. Say `bank` in ordinary chat to open your box.

For a saved world, back up the save directory and any
[local changes](docs/admin/content-layers.md) in `apps/scripts/src/data/local/`
together. Follow the [upgrade instructions](README.md#upgrading-an-existing-world).
For a separate test world, try [GM Land](README.md#try-gm-land).

## Optional: Native UO Clients

To connect ClassicUO/Razor/OSI-style clients directly to this server, start the
raw TCP listener:

```bash
sh tools/sh/run-server-tcp.sh
```

or:

```powershell
tools\bats\run-server-tcp.bat
```

Then point the native client at:

```text
127.0.0.1:2594
```

## Useful In-Game Commands

Commands are typed into chat with the `[` prefix.

| Command | Effect |
| --- | --- |
| `[help` | list commands |
| `[who` | online players |
| `[where` | current position and region |
| `[go 1495 1626 10` | teleport to coordinates |
| `[tele` | targeted teleport |
| `[bag` | open backpack |
| `[bank` | open bank |
| `[paperdoll` | character paperdoll |
| `[skills` | skill list |
| `[add torch` | add a torch |
| `[vendor` | spawn/test vendor |
| `[light 0` / `[light 31` | light level |
| `[daynight on` | day/night cycle |
| `[weather rain` | weather |
| `[reload` | hot-reload gameplay scripts |

## Tests

```bash
pnpm test
pnpm --filter @uo/server test
pnpm --filter @uo/client build
```

Client smoke tests are more granular and live in `apps/client/package.json`.

## Common Problems

| Problem | Check |
| --- | --- |
| Blank client screen | `apps/client/public/assets/meta.json` exists |
| Missing art/map | run asset extraction from a valid UO Classic directory |
| `toktx` missing | run `pnpm extract:ktx2:tool:install` or skip KTX2 |
| Port `5173` busy | stop old Vite process or change Vite port |
| Port `2593` busy | stop old server or set `UO_PORT` |
| ClassicUO cannot connect | use `run-server-tcp` and port `2594` |
