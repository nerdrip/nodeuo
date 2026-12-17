# Shard readiness

Run these commands from the repository root using the project's Node version and installed workspaces. They do not need a production shard.

## Movement and active players

```sh
node tools/audit/performance-regression.mjs
node tools/audit/performance-regression.mjs --full
node tools/audit/shard-population.mjs --players 240 --rounds 10 --seed 1138
node --test tools/audit/shard-readiness.test.mjs
```

Use a quiet machine. The movement report in `artifacts/performance-regression.json` includes the cold sample, 131,072 warm-up moves and nine measured windows. Each window contains 256 batches of 256 moves, or 1,024 batches for the full check. The latency percentiles describe **batches**, not individual packets. The existing throughput floor applies to the median window rate. Cold and individual slow windows are reported separately. Both initial heap growth and additional retained growth during the measured windows must meet the existing regression budget. Absolute retained memory also has a soak limit. Avoid updating the reference on a busy machine.

The population run interleaves 1–1,000 actors over 1–20 rounds. Each actor moves, swings at a practice target, withdraws bank gold, buys reagents and answers a public moongate gump in every round. The report measures the time of those server operations, checks sector membership, totals and ownership, reloads a serialized snapshot and emits a repeatable digest. The seeded rolls are local to the simulation. Packet sinks count sends. This measures single-process gameplay and serialization. Use network checks separately for connection capacity and client rendering.

## External client and server

Use trusted, prebuilt Windows applications in a disposable local environment. Supply the directories explicitly. The desktop client requires a matching classic game installation. The web client requires its exported 2D assets, Playwright and Edge or another installed Playwright browser channel.

```powershell
$env:UO_SRC = 'D:\UO\Classic'
$env:NODEUO_CLASSIC_DIR = 'D:\Interop\ClassicUO'
$env:NODEUO_SERVUO_DIR = 'D:\Interop\ServUO'
node tools/audit/classic-interop.mjs --require-all
```

- `ClassicUO.exe` uses TCP and a temporary NodeUO world. A test participant creates a character, disconnects, and the desktop client must enter with that same serial. Override the default client version with `NODEUO_CLASSIC_VERSION`.
- `ServUO.exe` needs precompiled `Scripts.dll`, `Ultima.dll`, runtime libraries and content. The temporary server and bridge listen on loopback. A browser creates a character through the bridge, waits for nine surrounding map blocks and checks that no NodeUO extension was negotiated. Set `BROWSER_CHANNEL` to choose another browser.
- Use `--classic-only` or `--servuo-only` to isolate a direction. Missing prerequisites are reported as skipped. `--require-all` treats skips as failures. Failed runs return a nonzero exit code. Results are in `artifacts/classic-interop.json`. Both trials use disposable directories and random credentials. The tests cover world entry. Run targeted feature tests separately.

## Offline save rehearsal and rollback

1. Stop every writer and take an offline copy of the complete save directory, including SQLite sidecars and any legacy JSON files. Keep the previous server build, configuration and game scripts. Use a protected volume for the source, process temporary directory and backup. Allow space for both a scratch copy and a rollback copy.
2. Run the rehearsal on the offline copy. The optional backup must be a **new** directory with an existing parent outside the source.

```sh
node tools/audit/shard-migration.mjs --source ./offline/shard --backup ./backups/pre-upgrade
```

3. Check success, the source SHA-256, `sourceUnchanged`, `integrity`, the before/after counts and, if requested, `backupVerified`. Treat a partial backup from a failed run as unusable. Never merge its contents into an existing save. The command hashes every regular file and rejects links. Only the scratch copy is opened by SQLite. It goes through normal boot, account import, a full checkpoint, restart, database integrity checks and comparison of character slots, ownership, positions and inventory. The optional backup preserves the original bytes. The migrated scratch copy is discarded. Legacy import follows the server's players-only policy. Legacy NPC populations and world metadata are not imported.
4. Before upgrading, validate the backup on a separate test shard. Investigate any roster mismatch or unsupported snapshot. The rehearsal does not deploy or validate external scripts, plugins and ancillary services.
5. For rollback, stop writers, retain the failed save directory separately, restore the **entire** verified pre-upgrade directory to an empty path and switch back to the matching old build, scripts and configuration. Never reuse newer WAL or SHM files. Start isolated, verify a known character, bank and inventory, then reopen access. Account for any progress since the backup separately.
