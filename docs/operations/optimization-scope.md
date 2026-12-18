# Performance cycle

The scope covers world replication, the shard, AI, extraction, both renderers and UI. These results apply to the scenarios below. They do not establish capacity at other populations or readiness for unrelated gameplay and deployment work.

All nine entries share one delivery commit on `develop`. Run `git log -1 --diff-filter=A --format=%H -- docs/operations/optimization-scope.md` to identify it. The comparison base was `b146bdb`. Linked reports include the commands, conditions and locations of the local measurements. Generated assets, account files and raw performance captures stay outside source control.

## A. Server and network

- [x] **01 · Reproduce intermittent connection stalls.** The client stopped during TCP connection handling before the HTTP request reached the panel. Dedicated per-test connections and explicit response draining passed three successive panel runs. Three 48-player login series and three slow-reader runs also passed. [Timing evidence and limits of the diagnosis](perf-server-results.md#01--opening-connections).
- [x] **02 · Check range and load transitions at the receiving client.** Adaptive replication preserves the normal cadence for nearby actors and combat. Four Classic and NodeUO passes covered both threshold crossings, pressure and recovery. All 176 movements were rendered with matching gear and all 96 priority movements met their frame deadline. [Browser measurements](perf-server-results.md#02--receiving-a-movement) and [policy and rollback](../architecture/server-pressure.md#adaptive-crowd-replication).
- [x] **03 · Verify AI fairness and cost.** Three scheduler probes accounted for 480,000/480,000 updates. The longer matched series did not reproduce the AI cost warning. Distant spectator bytes fell 54% with a 27 ms increase in p95. [Per-NPC service and matched script calls](perf-server-results.md#03--ai-fairness-and-spectator-cost).

## B. Extraction and client

- [x] **04 · Decode each Classic source page once.** Two comparisons reduced decoding from 215 page uses to 83 distinct input pages. All 5,057 output files and the decoded pixels of 4,377 PNGs matched. Reuse required zero decodes. Removing a page and repairing the output restored the same result. [Extraction measurements](perf-extractor-results.md).
- [x] **05 · Verify the first Classic combat pose without warning.** The local actor retained the outfit and started on frame zero in all eight warm and cold tests, including delayed requests. Each action sent one command on keydown. [Timing and very late frame behavior](perf-2d-results.md#05--classic-combat-without-warning).
- [x] **06 · Measure moving Originals crowds.** All 48 actors kept their gear and facing and advanced through both directions. Replays made no requests and held texture memory steady. Walk PNG traffic fell from 12.16 to 7.57 MB. Frame times varied, with a higher warm p95 in all three final runs. [March, turn, stop and replay](perf-2d-results.md).
- [x] **07 · Profile 3D battles on the GPU.** Together the two cameras kept 16/16 local projectile cores after the fix, up from 0/16. Ten F8 cycles, including a forced context loss, returned to 2D with no accumulating GL resources. [GPU profile and frame costs](perf-3d-ui-results.md#spell-volleys).
- [x] **08 · Separate UI cost from scene rendering.** The HUD and window manager peaked at 1.1 ms p95 combined against the 8 ms budget. All 70 closes returned to the original window and subscription counts. [UI timing including first Pixi draws](perf-3d-ui-results.md#ui).

## C. Integrated verification

- [x] **09 · Verify the build and endurance.** The systems audit passed all 5,150 tests and the production build succeeded. Over two hours, 18 clients completed 244,800/244,800 movements with 240 interval saves and 240 sailing legs. The run exposed a ship decay bug that was fixed before the final pass. Positions, inventory and the ship survived restart. Peak RSS reached 433.96 MiB and retained heap grew 22.82 MiB. [Endurance and recovery](perf-server-results.md#09--endurance-and-recovery).

```sh
pnpm audit:systems
pnpm build
node tools/audit/mixed-shard.mjs --soak --seconds 7200 --groups 6 --events --p95 100 --rss-mib 512 --retained-mib 32 --label end-of-cycle
```
