# Shard performance and mixed transport checks

Run from the repository root with the workspace dependencies installed.

| Command | What it verifies |
| --- | --- |
| `node tools/audit/server-pressure.mjs` | CPU timings for a busy and a mostly sleeping synthetic AI population, then a 120,000-serial create/remove burst with no connections and with an idle connection. |
| `node tools/audit/ai-pressure.mjs` | Two consecutive worlds with 1 and 96 players. Compare with `--sustained` for 1,000 pulses in a single 96-player world with 12,000 distant and 160 active NPCs. Both runs use virtual game time and the real CPU budget. Check `activeTicks` against `expectedTicks` as well as the single probe's response and missed ticks. |
| `node tools/audit/mixed-shard.mjs --groups 1 --rounds 4` | A real temporary shard, three transports, gameplay, durable inventories, and a fresh server process. |
| `node tools/audit/mixed-shard.mjs --groups 2 --rounds 70 --save` | Six concurrent players, plus enough movement rounds to observe at least one production interval save. |
| `node tools/audit/mixed-shard.mjs --groups 2 --rounds 2 --slow` | Real item replication to a bandwidth-limited socket alongside a healthy peer. |
| `node tools/audit/mixed-capacity.mjs --levels 2,3,6 --seconds 60 --p95 100` | Independent patrols at six, nine and eighteen clients. Stops on the first failed level. |
| `pnpm --dir apps/server exec vitest run server-pressure nodeuo-replication nodeuo-modern performance-wave3 templates-ai mount-layer native-client-login` | Targeted regressions for lifecycle, deferred delivery, AI and native login. |

## Reading the results

The AI benchmark reports time spent in a scheduler pulse and the response of the last active probe. Compare several trials under similar CPU load. A short pulse can also mean that the scheduler deferred work. Compare the number of active turns, missed probe ticks and budget yields before drawing conclusions about latency.

Guards share a list of player serials for nearby sectors until membership changes. The scheduler caches at most 256 queries with up to 256 serials each. It resolves live players on the next pulse and checks faction, range and targeting rules for each guard. Sleeping NPCs are scanned in batches of up to 32 slots with a budget check between batches. A combat target assigned directly by a script can interrupt a batch.

The mixed check starts the actual server on loopback with a fresh SQLite directory and disposable credentials. It discards inherited shard settings. Each group adds a native TCP player (fresh socket after relay), a classic WebSocket player and an enhanced WebSocket player negotiating NodeUO. The first enhanced player receives staff access solely on this temporary shard. The harness has no option for connecting to an external server. It removes its temporary directory on normal completion and handled failures.

The first group buys an item, enters PvP, teleports, spawns a crimson dragon, attacks it and returns. Each attack must produce the attacker's actual melee animation. The measurement includes the intended combat wind-up and does not require the random hit roll to succeed or the boss to die. Every client moves, pings and checks its own status and 58 skills. The harness acknowledges enhanced world updates and requires at least one delta. It checks every character serial, equipped items and the exact purchased item in its buyer's backpack across a graceful save, restart, reconnect and second shutdown. Use `tools/audit/characters-restart-e2e.mjs` separately for crash recovery.

`artifacts/audit/mixed-shard.json` contains per-transport round-trip percentiles in milliseconds. Responses are timestamped on packet receipt. The script waits between rounds, so the results measure a paced workload. One round per group runs after reconnect. The profiler section summarizes samples from `nodeuo.runtime.sample`, including startup and shutdown. Its event loop and GC percentiles are rolling server metrics. A percentile of those samples is not a percentile over individual GC events. Look at sample counts before comparing tails. For short runs, use the functional assertions and treat timings as descriptive only. Repeat longer runs on equivalent idle hardware before setting thresholds. This loopback test does not estimate WAN latency or maximum shard capacity.

## Combat delivery

Run `node tools/audit/combat-delivery.mjs` for 32 hits on distinct targets with 96 observers. It exercises damage, visibility, serialization, bandwidth decisions and socket writes in memory. It checks the decoded Classic packet stream and each NodeUO recipient's sequence, target, amount and HP. The reported median includes the final microtask. The socket records unframed bytes before WebSocket compression. On the same fixture the write counts were as follows.

| Audience | e89726e | With grouping |
| --- | ---: | ---: |
| Classic, raw or Huffman | 6,144 | 3,072 |
| NodeUO with combat timeline alone | 3,072 | 3,072 |
| NodeUO with combat timeline and batching | 3,072 | 96 |
| Equal thirds raw, Huffman and batched NodeUO | 5,120 | 2,080 |

Classic observers get damage and HP in order in one write when the pair fits. A Classic victim still receives only HP. Byte reuse ends with the hit and depends on the client-specific encoding. NodeUO admission, feature versions and sequence counters remain per connection. Only consecutive damage events on a connection that negotiated `combat.timeline` and `protocol.batch` share a JSON array. Each batch ends at 32 messages, 16 KiB, the next microtask or an intervening write, whichever comes first. The connection budget includes array delimiters. A singleton uses a normal envelope.

Run `node tools/audit/combat-websocket.mjs` for an actual loopback WebSocket, one observer and 32 hits. It checks the order, packet content, frame count and both ends' byte counters after negotiation. The measured bytes include framing and negotiated compression. They exclude setup, probes, TLS and TCP/IP headers. Compare three animation cadences. Consecutive hits compress well together. An animation after every hit requires a separate damage frame each time. Timestamps can affect compressed sizes.

The inventory index is built during world initialization. Use the item creation, movement and destruction APIs to keep it current. Changing a parent directly or replacing a map entry without changing the map size bypasses index maintenance. `apps/server/test/spell-inventory-index.test.js` covers spell damage, armour and ammunition lookups, including empty containers.

### Movement in a crowd

At 24–63 visible mobiles, Classic keeps up to 32 spectator movement packets in order within a 25 ms window. The first step after an idle period goes out immediately. Another packet, including the player's own movement ACK, drains the group first. This applies only to already visible actors and leaves the existing slow-client policy in place.

For the same crowd size, an enhanced client without a subscription gets the protocol default of 30 Hz for position-only deltas. Explicit rates still win. The server keeps the latest coordinates per serial and checks visibility again. Vitals, removals and recovery of an overloaded queue retain their separate scheduling.

Run `node tools/audit/mixed-shard.mjs --groups 16 --seconds 40 --events` to exercise 48 connections, 47 independent walkers, an event actor, a save and a restart. Check `stage.missed`, `stage.late` and per-transport movement tails even after a successful exit. The movement metric measures the actor's round trip. It does not include spectator presentation time.

### Adaptive crowd replication

The count is local to each viewer. From 64 visible mobiles, the server groups position updates for already visible bystanders beyond eight tiles. Self, nearby mobiles, the player's target, combatants, war mode, recently active fighters and the player's pets retain their normal timing. Set `UO_ADAPTIVE_CROWD=0` at startup to use the previous fixed policy.

| Signal | Classic group window | NodeUO background window |
| --- | ---: | ---: |
| Healthy | 35 ms | 60 ms |
| Degraded server, socket at half the soft limit, RTT ≥250 ms or moderate bandwidth pressure | 42 ms | 120 ms |
| Critical server, socket at 80% of the soft limit, RTT ≥500 ms or high or critical bandwidth pressure | 50 ms | 160 ms |

The strongest signal wins. Classic keeps one ordered group of at most 32 movements. A priority step shortens its deadline to 25 ms from the last write. Another packet drains it first. The existing slow-socket policy still applies above the soft limit.

NodeUO stores serials and the first pending time, then resolves the current position and checks visibility again. At ordinary activity, a normal update can carry distant movement in spare slots. More than two background changes per visible actor in a 250 ms sample trigger full grouping for 250 ms. Repeated inputs never extend the current group deadline. Once due, background work receives a share of each batch even with a one-row subscription. The two queues share the 4,096-position ceiling and one timer. Transport limits, reliable ordering and the negotiated rate can extend actual wait time. Performance lab shows waiting and combined updates for active connections.

A capped world snapshot selects the closest actors first and keeps equipment with its owner. An exceptionally small subscription still includes the player. A wearable follows its owner's area and phase. The server counts only rows accepted by the transport. With 96 characters wearing five items each, a 512-row limit delivers 85 complete outfits including the viewer, or 510 rows. A 576-row limit admits all 96.

#### Reproducing the measurements

Run `node tools/audit/adaptive-crowd.mjs` to compare nine pairs of deterministic, in-memory replays. The observer sees 100 moving actors including a distant combat target. RTT selects a policy without simulating network delay. At 5 Hz with ten nearby movers both modes delivered all 3,000 movements in 178 frames. At 20 Hz the adaptive policy reduced JSON bytes before WebSocket compression by 22–59% across the three pressure levels. Each priority update reached the transport within 34 ms. Final coordinates and revisions matched in all cases.

Use fresh labels for each pair on an idle host. Both commands start disposable loopback shards. One NodeUO observer stands 12 tiles away from 65 walkers using TCP, Classic WebSocket and NodeUO. Each walker takes a step or turns every 500 ms. The observer must receive the matching position and direction before the next request from that actor.

```sh
node tools/audit/mixed-shard.mjs --groups 22 --seconds 12 --spectator --fixed-crowd --label fixed-01
node tools/audit/mixed-shard.mjs --groups 22 --seconds 12 --spectator --label adaptive-01
```

`stage.spectator` measures movement request to decoded position at the observer on the same host. Its byte count includes all received TCP payload on that socket, including WebSocket framing and negotiated compression. `stage.movement` measures the actor's own acknowledgement. Neither metric measures first render. Inspect `stage.crowd` for eligible viewers and sampled changes in the staging and coalescing counters.

One local series of three matched pairs on Node 24.18.0 delivered all 1,560 requested movements to the spectator in each 12-second trial. Medians across trials were as follows.

| Observer measurement | Fixed | Adaptive |
| --- | ---: | ---: |
| Received bytes | 275,370 | 114,998 |
| p95 receipt time | 37.2 ms | 64.0 ms |
| p99 receipt time | 46.9 ms | 73.5 ms |

This traded 26.8 ms of p95 spectator delay for 58.2% fewer received bytes. The highest adaptive p99 in a single trial was 149.1 ms. The same comparison flagged AI mean and peak cost in two pairs with only 37–38 AI calls per run. Median mean cost went from 0.97 to 1.19 ms. Three separate sustained AI probes each completed 160,000 of 160,000 active updates, with zero missed probe ticks. These probes cannot establish the cause of the mixed-run flags. Measure longer runs before drawing a conclusion.

See the [performance checklist](../operations/optimization-scope.md) for controlled link conditions, renderer testing and the final soak.

## Crowded entry and world replication

Run `node tools/audit/entry-visibility.mjs` for 24 character selections, 72 NPCs and 240 ground objects. The fixture uses in-memory sockets, checks each client's decoded Classic stream and counts writes before WebSocket framing. On this fixture grouping reduced writes from 10,680 to 804. Uncompressed data stayed at 227,688 bytes. Huffman data fell from 154,848 to 145,856 bytes. Authentication is outside this measurement.

The initial view follows LoginComplete and finishes before login scripts. Groups hold up to 64 packets. A mobile and its HP, or a foundation and its design revision, stay together. The server falls back to individual writes near the socket limit. A teleport still yields after each 30 scenery items. A newer refresh cancels the previous stream. NodeUO removal messages respect the subscription limit and contain at most 64 entities per sequence and ACK. If a reliable world update waits for bandwidth, later introductions share its bounded queue and position updates wait for a fresh read of live coordinates.

Run `node tools/audit/world-components.mjs` to measure building and hashing component rows for 24 observers of 48 actors with five equipped items each. The fixture reports distinct objects and a digest over all deliveries. Identical full views reuse 288 rows across 6,912 deliveries. Serialization and socket writes are separate costs. Each world caches up to 2,048 rows. Reuse requires matching live data, effective detail and revision after visibility checks. Custom field and component filters bypass reuse. A replication pass can share candidate lists for up to 64 sectors while checking each viewer for each changed object.

Run `node tools/audit/mixed-shard.mjs --groups 16 --login-waves 2 --label entry-48` with a fresh label for three waves of 48 loopback connections. Check the [entry guide](../../tools/audit/mixed-entry.md) for phase timings, queue settings and first-response checks.

## Hot paths

- The verification suite consumes the interest FIFO in chunks of 2,048. Lowering its budget trims it immediately. Removal revisions expire on consumption or eviction. Live revisions stay available across drains. The mutation journal and replication subscribe at mark time, so `dropped` counts evictions from this FIFO only.
- Enhanced replication takes at most 1,024 dirty serials per event-loop turn. `diagnostics()` exposes queue depth, peak age and longest drain. Rate-limited positions are coalesced by serial, checked for visibility again, and sent in bounded batches. Changes to other fields leave a delayed position intact. Removing a serial or replacing the baseline cancels stale positions. Above the socket soft limit, positions wait in a per-viewer queue. It retains the latest position per serial up to 4,096 serials. Further arrivals evict the oldest positions and increment `_nodeUOPositionEvictions`. Reliable state and removals bypass this position queue. Classic packet framing and handshakes are unchanged.
- AI still checks wake signals and uses the existing runtime budget. A passive sleeper avoids redundant work until proximity is due. Exact expiry of the four-second sleep window triggers a fresh proximity check. `sleepSkips` counts fast-path skips, not skipped combat turns. The synthetic timing probe uses real scheduler code with stub proximity and empty behaviors. It cannot predict AI pathfinding or combat cost.

When no connections exist, the enhanced replication queue stays empty. New players receive a baseline. With connected viewers, a drain takes up to 1,024 entities. Removals, mobile motion and vitals are served first. A saturated turn reserves 256 entries for ordinary changes when both queues have a backlog. Promoting a queued mobile preserves its accumulated fields.

For a separate look at the movement phase use `node tools/audit/mixed-shard.mjs --groups 2 --rounds 60 --save`. The `walkingIntervals` section summarizes the p99 delays in individual profiler intervals after the combat sequence and before restart. The first interval overlapping setup is skipped. A count of zero means that the run was too short to collect complete intervals. Keep this measure separate from the rolling `profiler.eventLoopP99Ms` and the per-packet `byTransportMs` latencies.

## Position recovery

Open **Performance lab → Live shard → Position recovery**. Queued positions and viewers repairing are current counts. The oldest wait includes both deferred positions and outstanding repairs. Peak wait, evictions, positions resent and sweeps are totals or high-water marks for connections that are still open. These counters contain no character identities. Evictions count entries displaced locally. Resends count rows submitted for reliable delivery. The two counts can differ when a character leaves view, sends another update, or triggers a visibility sweep.

Each enhanced connection keeps at most 512 displaced serials in addition to the 4,096 deferred positions. Larger bursts switch to an incremental walk over its existing visibility sets. Once the socket drains, the server resolves current positions, rechecks visibility, facet, world layer and subscription, and resends at most 32 rows per repair batch. Each callback inspects up to 128 candidates. When a bandwidth limit defers a position frame on an empty socket, the server requeues its serials separately and retries in smaller batches. Repairs wait at least 25 ms between batches, honor slower subscription limits and share turns with live movement. A fresh snapshot cancels pending recovery. Classic clients need no changes.

The `--slow` probe requires at least two groups. Its disposable shard sets up 4,480 temporary items for two enhanced viewers. After both have received the initial scene, the probe limits one connection to 64 KiB/s using the actual token bucket and moves the items through the sector index. One item disappears, a second leaves view and returns at a new position. The healthy viewer must receive the updates while the limited one is still behind, with no healthy-side evictions. Once the normal bandwidth returns, all 4,479 surviving positions, including height and facet, must converge within five seconds. A late position cannot bring back a removed item. The report lists evictions, reliable repairs, time to convergence and the healthy peer's latency. The harness explicitly selects fixture visibility and receives real packets over loopback. This tests server congestion and ordering. It does not simulate WAN packet loss or measure browser rendering.

Run `pnpm --dir apps/server exec vitest run position-backlog mixed-regressions mixed-patrol incident-costs incident-window server-pressure performance-lab nodeuo-modern nodeuo-replication` for overflow, visibility, reset, gameplay and comparison tests. Run `node tools/audit/performance-lab-browser.mjs` to check the panel on desktop and narrow viewports with a disposable admin server.

## Reading a stutter report

Open **Performance lab → Incident timeline**. Pick a captured incident or the last minute. The live area selector displays change counts in 32 × 32 cells for the busiest regions. Each second of a clip keeps the busiest cell from that second. The heat map always shows current activity. A busy region measures simulation changes, not players or CPU time.

The other charts are shard-wide. AI and script times are sums of observed durations since the previous sample. The callback table combines the four highest totals from each sample. Individual peaks come from the bounded slow-call log. World saves show total wall time of saves completed during a sample, including worker time. The WAL chart shows the latest flush in an interval with writes. The two measurements can overlap. **Download report** exports the selected rows, trigger, summary and any selected live area to a local JSON file. Inspect adjacent samples before assigning a cause to a spike. No character names, player serials, addresses or credentials are needed.

## Stepped capacity and sustained traffic

Run the following examples separately. Each level starts a fresh process, world and group of clients. Use increasing group counts from 2 to 26. The duration applies to each level and must be 10 to 1,200 seconds. Use a fresh label per run.

```sh
node tools/audit/mixed-capacity.mjs --levels 2,3,6,9 --seconds 60 --p95 100 --label crowd
node tools/audit/mixed-capacity.mjs --levels 2 --seconds 600 --p95 100 --label steady
node tools/audit/mixed-capacity.mjs --levels 2,3 --seconds 70 --events --p95 100 --label expedition
```

Each group contributes one TCP, one classic WebSocket and one enhanced WebSocket player. All characters start in a single sector. The encounter phase checks a purchase and PvP attack per trio, one staff encounter with a dragon including Magic Arrow and several teleports, then a short boat trip. The trip uses normal Trammel water at 2000, 3000, -5 and requires the standard map assets. The timed patrol starts after these checks. Each actor has its own schedule, with two movement and ping slots per second, spread over a 500 ms interval. Every fourth slot also requests status and skills. TCP players reopen vendor stock about every 15 seconds. AI remains active throughout. Durations of 35 seconds or more require an interval save during patrol. Relog waves belong to the separate siege scenario.

With `--events`, the first enhanced client has a dedicated role. Its dragon encounter and spell take place while the other clients patrol. It then sails a two-tile leg, alternates north and south every 30 seconds in the same hull, and teleports home after each leg. The last departure needs six seconds of headroom. The initial purchases and PvP attacks still happen during setup. In this mode a six-client stage offers five independent movement streams plus one event actor. Compare only stages with matching roles.

The JSON summary in `artifacts/audit/mixed-runs/NAME.json` lists each attempted level. Its detailed sibling `NAME-gN.json` includes the encounter results, movement percentiles by transport, measured AI and memory use, save times, queuing and restart checks. `--json` prints the summary to stdout. Use `--rss-mib 512` or `--ai-ms 8` to set optional budgets for sampled resident peak or mean measured AI tick duration. The AI, eviction and backlog measurements use the one-second samples inside each patrol. Cumulative counter differences cover the first to last available samples, so they omit partial intervals at either end. Tune these limits to the target hardware.

The first failure stops the sequence with nonzero status. The movement limit is the largest of the three transport p95 values in milliseconds. A client skips a slot when a full period late or less than 410 ms after its last send. This prevents catch-up bursts. A missed slot, or over five percent of starts delayed by more than 50 ms, fails the pace check. Distinguish generator delays from rejected movement. Additional stop conditions include an incomplete scenario, too few samples, missing AI or shop activity, a required save missing, a position eviction or growing queues. Growth requires increasing means in three consecutive windows and a net increase above 4 KiB for bytes, two entries for pending acknowledgements or queued jobs, or zero for deferred positions. A passing level is evidence for that particular loopback workload. Concurrent jobs, generator limits and the available hardware all affect the result.

## Siege and version comparison

Run the first command on the reference build. Run the second with the same runtime and workload on the candidate build. Use fresh labels for repeats.

```sh
node tools/audit/mixed-shard.mjs --siege --groups 3 --rounds 12 --save --label before
node tools/audit/mixed-shard.mjs --siege --groups 3 --rounds 12 --save --label after
node tools/audit/mixed-compare.mjs before after
node tools/audit/mixed-compare.mjs before after --threshold 20 --strict --json
```

In siege mode, two or more trios share one starting sector. Each TCP player buys an item, and each classic WS player attacks the corresponding buyer. The enhanced staff player teleports out for the dragon encounter, performs a melee swing, retreats six tiles, casts Magic Arrow and returns. Retreating keeps the dragon from interrupting the cast at melee range. The report separates cast-to-cursor and target-to-hit timings. A disrupted spell, missing targeting cursor and missing damage are distinct failures. During patrol, rotating groups disconnect and rejoin on all three transports while other groups continue playing. Use `--waves` to request up to 12 waves, limited by the round count. The default is two when at least two rounds are requested. With `--save` the harness waits after the fixed round count if the first 30-second interval save has not occurred yet. Use at least 70 rounds to keep moving through that save.

The harness checks unique serials, reconnect locations, movement acknowledgements, item parentage and the exact contents of worn and nested inventory across a graceful restart. Labeled reports are written once under `artifacts/audit/mixed-runs/NAME.json`. A failed run also reserves its label. The comparison accepts labels or two local JSON paths, which can come from different worktrees. It rejects incomplete runs, differing scenarios, runtime mismatches and failed consistency checks. Release numbers may differ.

The table includes phase durations, per-transport p95 latencies, sampled median and peak resident and heap memory, and per-call mean and maximum AI and script costs. Script detail compares common labels from the twelve most expensive callbacks by cumulative time. The probe reads existing watchdog counters before each shutdown. The default regression threshold is 20 percent. A flag also requires an absolute increase above the measurement floor, which ranges from 0.025 ms for mean callback costs to 50 ms for complete phases, or 8 MiB for memory. With `--strict` any such flag sets a nonzero exit code. Consistency failures always do. Use `--json` for machine-readable results. Repeat flagged runs on idle hardware and inspect activity, sample counts and garbage collection before attributing a difference to a code change.

For repeated trials, pass an equal odd number of labels per build, up to 15. The order determines the trial pairs.

```sh
node tools/audit/mixed-compare.mjs before1,before2,before3 after1,after2,after3 --strict --json
```

All pairs must use a common workload. The comparator checks completed movement rounds, samples per issued operation, reconnect waves, purchases, inventories, interval saves and measurement setup. Avoid combining reports collected with different probes. The table shows medians by build. A majority of matched pairs must breach the thresholds to flag a regression. Script detail includes only callbacks present in every pair. Heap after forced garbage collection is collected in the disposable shard once outside each timed phase, before disconnecting clients and again on the restored server. Keep that measure separate from the sampled heap and resident peaks. For the deterministic simulation in Performance lab, pin a run before trying another version. The panel checks the workload dimensions and final state digest before showing a timing delta.
