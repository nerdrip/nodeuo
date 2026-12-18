# Replication and shard measurements

The disposable servers and the load driver ran on the same Windows x64 host with Node v24.18.0. All labelled shard reports below are local JSON files in `artifacts/audit/mixed-runs/`. Use fresh labels to repeat the checks. The audit never needs credentials for a deployed shard.

## 01 · Opening connections

The preserved `replication-1797591484658-before48` and `replication-1797591484658-slow` reports show 30,201 and 10,059 ms of driver lag. The first server recorded zero queue rejections, with 595 ms p95 wait and 175 ms p95 service. The second also recorded zero rejections. An independent async-hooks trace reproduced a 10,004 ms stop inside the TCP connect callback on the loopback HTTP client, after connection and before the panel received the request. This isolates a client-side opening stall. It does not establish which OS component was responsible for the original resets. A bare echo test completed 20 bursts of 48 sockets without reproducing it.

The isolated panel test now uses one keep-alive connection for each ephemeral listener, drains every response and disposes its own agent. Creating a fresh socket for every request had reproduced the failure. The [entry audit](../../tools/audit/mixed-entry.md) separates synchronous launch, event-loop and process clocks. A lost NodeUO upgrade now fails during opening without logging in on a fallback Classic socket and timing out later on negotiation. No changes to authentication concurrency, deadlines or live panel traffic were needed.

Three consecutive passes for each scenario used the following commands. In each login run all 48 clients created a character and reconnected twice. Across the nine waves 432/432 sessions reached the first ping. Worst driver lag was 117 ms. All three slow-client runs recovered in 1.29–1.32 s with no opening failures. All three panel runs passed 9/9 with the default test timeout.

```sh
node tools/audit/mixed-shard.mjs --groups 16 --login-waves 2 --label login-1
node tools/audit/mixed-shard.mjs --groups 2 --rounds 2 --slow --label slow-1
pnpm --dir apps/server exec vitest run client-gump-catalog
```

Local labels were `cycle-1797594036956-login1` through `-login3` and `cycle-1797594036956-slow1` through `-slow3`. The two unsuccessful diagnostic panel runs preceded the dedicated keep-alive agent.

On the larger 66-client workload there were still intermittent connection failures on this host. One IPv4 opening (`cycle-1797594036956-adaptive1`) recorded 110,636 ms wall and 312 ms of process CPU in one driver interval, with synchronous launches under 4 ms. A second timed out on a TCP roster despite 66 completed logins and zero queue rejections. An additional four 48-player waves and the slow-reader probe passed on IPv6. IPv6 loopback is now a separate, reproducible diagnostic option. It did not eliminate intermittent stalls. The failure captures were retained and no automatic retries or higher timeouts were added.

## 02 · Receiving a movement

```sh
node tools/audit/enhanced-2d-browser.mjs --transitions --label transitions
```

The [transition patrol](../../tools/audit/mixed-spectator.mjs) uses a live 2D meadow in GM Land. A separate local WebSocket carries the mover's 0x02 commands and 0x22 acknowledgements and the spectator's Classic or NodeUO updates. The controlled world uses the server movement handler, actual map and spatial index, and an established viewer. The browser uses its packet handlers and Pixi renderer. The fixture isolates sequence state from the lab connection. It complements the full login and negotiation exercised in the mixed run.

Each pass moves in both directions across tiles eight and nine, with a turn at each end. The visible counts cross 23/24 and 63/64 in both directions. Additional passes at 64 promote an already pending bystander to a combat target, apply 85% socket pressure, hold an outgoing step over the soft limit for 100 ms and restore the link. Checks cover every final coordinate and facing, both clothing layers and their serials, items and hues, and disappearance of every actor and sprite after the patrol.

All timings start on the browser clock before sending. ACK is the mover's reply. Receipt is the first matching decoded spectator state. Frame is the first rendered dressed pose after the renderer consumes the move. An independent marker goes out after the normal movement window (25 ms Classic or 34 ms NodeUO). Its first rendered frame is the priority deadline. Each command and its responses use an ordered link with either no added delay or deterministic jitter from 18 to 30 ms per direction. The marker shares the response delay. This avoids comparing different jitter samples and accounts for timer and display scheduling. The deliberately blocked step is distant and contributes to the latency tail.

Report `artifacts/audit/2d-runs/cycle-1797594036956-transition2/classic/report.json` contains 44 samples per row, including 24 priority movements each. All 176 were acknowledged, received and rendered. None of the 96 priority movements cost an extra frame. One turn at 24 visible actors arrived 4.9 ms after the marker on the delayed NodeUO link, within the same 17.3 ms frame. All four links drained and no actor or sprite survived removal.

| Observer | Added link | ACK p95 / p99 ms | Receipt p95 / p99 ms | Frame p95 / p99 ms |
| --- | --- | ---: | ---: | ---: |
| Classic | none | 7.5 / 13.4 | 44.5 / 114.4 | 69.4 / 151.1 |
| NodeUO | none | 8.1 / 22.1 | 66.5 / 164.3 | 89.9 / 185.7 |
| Classic | jitter | 74.8 / 82.3 | 118.1 / 157.1 | 135.9 / 184.7 |
| NodeUO | jitter | 84.9 / 95.5 | 199.4 / 239.7 | 226.4 / 260.8 |

A preliminary `-transition1` run compared ACKs and positions with different jitter draws and waited for a changed pixel even when the first stride rendered at t=0. It is not comparable to the independent marker measurement. With 44 observations p99 is the slowest sample. These figures are controlled browser observations, not internet service levels.

## 03 · AI fairness and spectator cost

```sh
node tools/audit/ai-pressure.mjs --sustained
node tools/audit/mixed-shard.mjs --ipv6 --groups 22 --seconds 30 --spectator --fixed-crowd --label fixed1
node tools/audit/mixed-shard.mjs --ipv6 --groups 22 --seconds 30 --spectator --label adaptive1
# Repeat both commands using suffixes 2 and 3, then compare the saved labels.
node tools/audit/mixed-compare.mjs fixed1,fixed2,fixed3 adaptive1,adaptive2,adaptive3 --json
```

The scheduler probe uses virtual 500 ms deadlines with the real CPU budget. It checks each of 160 active NPCs after every measured pulse, outside the scheduler timer. A second tick cannot cover a missed one. The spectator comparison keeps full-process measurements and also compares an equal number of calls within the patrol for each shared script callback and AI. It takes the first common count per callback across all six runs to avoid mixing in extra timer firings at a boundary.

All three isolated probes (`cycle-1797594036956-fair1` through `-fair3`) served 160/160 active NPCs exactly 1,000 times each alongside 96 players and 12,000 distant NPCs. No scheduling misses, repeats, invalid targets, probe misses, budget yields or behavior errors were recorded. Pulse p95 was 2.406, 2.078 and 1.987 ms. The corresponding probe response p95 was 0.405, 0.392 and 0.374 ms.

### Comparison

The first 60-second attempts were sensitive to simultaneous host load. In several attempts a later step overtook the expected observer update. A 66-client pair that did complete (`v6-fixed3`, `v6-adaptive3`) delivered 7,800/7,800 steps each with two saves. Bytes fell from 1,230,984 to 547,645 and spectator p95 rose from 39.479 to 88.572 ms. Incomplete runs were retained separately. The driver now records affected rounds and can use the existing 50 ms on-time margin if the prior step's cooldown overlaps the start of the next slot. It still checks the original deadlines and counts missed slots.

To isolate patrol costs from autosave, the matched series used 30 seconds per run, up from 12 seconds in the initial check. All six IPv6 runs used the same Windows process affinity (logical processors 0–15) for driver and shard. Each had 65 walkers and one distant observer, 3,900/3,900 received movements, zero late or missed slots, verified inventory and a successful restart. Local labels share the prefix `cycle-1797594036956-mid-`. Compare `fixed1,fixed4,fixed3` with `adaptive1,adaptive2,adaptive3`, prefixing each label. The extra `fixed2` timed out during the second HTTP shutdown and `adaptive4` during opening. Neither contributes to the result.

| Median across three runs | Fixed | Adaptive |
| --- | ---: | ---: |
| AI, first 60 calls per run (ms/call) | 0.309 | 0.260 |
| Scripts, 138 calls per run matched by callback (ms/call) | 0.206 | 0.155 |
| Whole-process AI (ms/call) | 0.813 | 0.692 |
| Whole-process scripts (ms/call) | 0.790 | 0.635 |
| Spectator bytes | 653,166 | 301,076 |
| Distant spectator receipt p95 (ms) | 36.716 | 63.750 |

The comparator flagged spectator p95 and p99. The observer received 54% fewer bytes at a cost of 27 ms on p95 for background movement. The previous AI cost warning did not repeat. These measurements do not justify a scheduler change.

## 09 · Endurance and recovery

The 18-client scenario uses 17 independent walkers, one event character, real trade replies and a voyage every 30 seconds. The driver and its disposable shard used Windows logical processors 0–15. No server settings outside the benchmark were changed. The [command and limits](optimization-scope.md#c-integrated-verification) apply only to this population.

Two interrupted attempts exposed different failure modes. Both reports were preserved. The full clock was restarted after each correction.

- `cycle-1797594036956-final` stopped after 514 seconds with 17 saves, waiting for the shop list. A provisioner can wander beyond the three-tile trade range. The initial capture lacked coordinates at failure. The endurance fixture now identifies the merchant used in the opening purchases, keeps just that NPC at the counter by suppressing its next walking step and verifies its position at shutdown. The production range, AI ticks, greetings, stock and trade handling remain active.
- `cycle-1797594036956-final2` completed 121 voyages and 12 measurement windows before boarding failed. The ground cleanup removed a working ship after one hour. Reproduced with a small ship and a Britannian hull carrying six cannons. The [decay sweep](../../apps/server/src/world/decay.js) now excludes intact vessels and attached fittings while retaining the ordinary rules for wrecks, loose cargo and detached parts. [Regression tests](../../apps/server/test/boats.test.js) cover an expired timer in an old save and a stale mount reference. The endurance scenario additionally checks the hull identity, anchor, coordinates, facing and planks across restart. The 35-second `-hull` check passed before the new two-hour run.

A third attempt (`cycle-1797594036956-final3`) failed during WebSocket opening at 10,046 ms, before the first movement. This is another instance of the intermittent opening failures described in [01](#01--opening-connections). The successful run used a fresh shard and the same limits.

### Completed run

`pnpm audit:systems` passed all 5,150 tests and the integration checks. `pnpm build` succeeded. The subsequent `cycle-1797594036956-final4` run covered 7,200 seconds with 18 clients, 24 five-minute windows and 7,200 samples. All 244,800 scheduled steps completed with no missed or late slots. The driver also completed 2,880 shop queries and 240 sailing legs. All 240 interval saves succeeded, with save p95 of 1.99 ms.

| Measurement | Observed | Limit |
| --- | ---: | ---: |
| TCP movement p95, 86,400 steps | 2.509 ms | 100 ms |
| Classic WebSocket movement p95, 86,400 steps | 1.481 ms | 100 ms |
| NodeUO movement p95, 72,000 steps | 1.450 ms | 100 ms |
| Highest single-transport p95 in any window | 3.347 ms | 100 ms |
| Peak process RSS | 433.96 MiB | 512 MiB |
| Heap growth after collection with peers connected | 22.82 MiB | 32 MiB |

No window showed a growing queue. Restart and reconnection took 14.59 seconds. All 18 clients returned to the saved coordinates and moved again. Worn items, 240 nested inventory entries and the ship with its fittings matched the saved state. These figures describe the local endurance workload. The separate crowd comparison in [03](#03--ai-fairness-and-spectator-cost) measures spectator traffic at a different population.
