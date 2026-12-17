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

## Active AI and distant NPCs

Run `node tools/audit/ai-pressure.mjs` several times on an idle machine. It places 12,000 distant NPCs ahead of 160 nearby actors. The second fixture includes 96 players and 32 guards. After warm-up, check `activeTicks` against `expectedTicks` (25,600) and aim for zero `missedProbeTicks`. The probe uses a simulated 500 ms clock. A skipped turn contributes 500 ms to its response time. Network traffic is measured separately.

The scheduler serves combatants and explicit wake-ups first, with one turn for nearby actors after three urgent turns when both queues have work. A separate rotating sweep checks script-assigned targets and proximity deadlines. After three incomplete sweeps, the next pulse starts with a slice of this sweep. `runtimeSnapshot()` exposes the current `urgentPending` and `nearbyPending` counts plus cumulative `priorityVisits` and `deferredSweeps`. An interrupted sweep can coexist with complete service for every active actor.

## Sustained mixed connections

Use the standard Trammel map assets and a quiet machine. The first example checks the harness with six clients. The second keeps eighteen clients connected for two hours.

```sh
node tools/audit/mixed-shard.mjs --soak --groups 2 --seconds 40 --events
node tools/audit/mixed-shard.mjs --soak --groups 6 --events --p95 100 --rss-mib 512 --retained-mib 32
```

Each invocation creates a disposable shard and fresh credentials on loopback. Each group contributes a TCP, a classic WebSocket and a negotiated NodeUO WebSocket connection. The test buys goods, checks PvP, fights a dragon, sails and patrols at two movement slots per second per walker. With `--events`, one negotiated client handles combat and repeated voyages while the others patrol. Omit it for an all-walker patrol after the encounters. The shard saves every 30 seconds. After the patrol, it shuts down, restarts on the same save, reconnects all clients and verifies positions, equipment, purchases, nested inventory and movement before cleanup.

* `--groups` accepts 2–26 and defaults to 3. `--seconds` accepts 35–28,800 and defaults to 7,200 in soak mode. Choose a new `--label` per run or use the generated label.
* Progress prints every 300 one-second telemetry samples and at the end. The final JSON in `artifacts/audit/mixed-runs/<label>.json` includes the window summaries, limits and failure reasons in `soak`. Check `ok` and `checks.soak` before using a run as evidence.
* The default budgets are 100 ms for movement p95 on each transport, 512 MiB for sampled server RSS and 32 MiB for retained heap growth. Forced GC occurs after setup and after patrol with the same clients attached to the original process. The per-window heap floor is a separate, unforced observation. The load generator and restarted process are excluded from the growth calculation.
* A nonzero exit flags failed gameplay or persistence checks, budget violations, missing activity, position evictions, sustained queue growth, missed movement slots or excessive generator lag. The audit requires at least 80% telemetry coverage and checks interval save counts. Windows with 30 or more samples also check each transport's movement p95 and queue trends. See [server pressure](../architecture/server-pressure.md) for queue thresholds and the shorter capacity ladder. A short run verifies setup. Use the full duration to assess endurance.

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
