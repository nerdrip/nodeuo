# Frontier field guide

The server runs the simulation. The field guide, merchants, prices, AI movement and loot work with standard UO clients. The optional web renderer uses the same server positions and results.

## Try it

* Open `[frontier` and choose **Field reports**. The first page shows the iron road, Yew and five dungeons. **More camps** shows the other four. Opening the book never creates a market or spawns an encounter.
* In Trammel, visit Yew's forest south of town. Hunting at least two more predators than game favours great harts on later natural spawns. Hunting more game instead brings wolves to the southern woodline around 635, 975. The last twelve kills count for at most fifteen minutes. Taming a pet does not count as a kill.
* In Wrong or Despise, watch a group of orcs approach. Look for an orc mage healing a wounded ally or a scout circling a defender. A visible ally can call reinforcements. Archers can step sideways for a clear shot. Killing the local leader can briefly break the formation. A peaceful or provoked creature, a pet or an actor on another layer cannot join.
* Defeat ordinary dungeon spawns in quick succession. Two fresh, uncarved monster bodies can draw a lich at the next available spawn, at most once per camp in twelve minutes. Three losses in eight minutes trigger ten minutes of rebuilding. If one defender or fewer remain, up to two rival spawns can contest the site. Others rally around surviving defenders. Normal timers, population caps, map checks and quest encounter rules still apply. The report lists bodies that still qualify and captains who are alive.
* An ordinary camp monster that defeats two different player characters earns a captain's title. Defeat it to recover a commemorative statuette on its own corpse. No player equipment is moved by this system. Player remains never attract a lich. Normal corpse ownership and decay rules apply.

## The iron road

On a live shard, purchases at a Minoc smithing merchant that take town stock from above 24 to 24 or below trigger a single supply order. The order can start at most once in 90 minutes. Set `UO_MINOC_SUPPLY=0` before startup to disable this automatic trigger. The GM Land siege has its own explicit trigger, isolated from the live shard.

The order raises the shortage levy on new purchases at iron trades by up to 20 percentage points in Minoc, Britain and the local Green Acres market. The combined stock and supply levy is capped at 30 points before the usual district and relationship adjustments. The initial restock rate is halved. Sellback prices are unchanged.

To help, put at least five plain iron ingots together at the top of your backpack. Stand in sight within three tiles of a blacksmith. Use `[townlife` and **Donate 5 iron ingots**. On the regular shard, the `[caravan` route also accepts iron from Vesper to Minoc. Only cargo actually unloaded at the destination counts. The ordinary escort rules apply. Walk with the driver for at least 60% of the journey to earn the escort wage.

Each ingot reduces the outstanding levy by one point. Twenty ingots or a thirty-minute timeout end the order. Reopening the road keeps the stock that players delivered. Open the field reports to check progress.

On decorated Trammel, watch the town forges at **2561, 501, 0**, **2535, 571, 0** or the pair at **2468, 555 and 557, Z 5**. During a shortage the coals go dark. Filling the order starts a twenty-second sequence of firelight, sparks and hammer blows. Both views use the same server clock, so a late arrival sees the current part of the shift. Player-owned forges are unaffected. Minoc smiths return to the forge for up to ninety seconds when their schedules allow it.

The next in-game dawn edition of `[herald` credits up to four distinct suppliers by character name. Expiry or an administrative reset restores ordinary trade without staging a delivery or crediting players.

## Rendering

At Minoc's mine on Trammel, 2564, 486, Z 0, the summit can be over sixty UO height units above the cave floor. The 3D view cuts only the render mesh at the level of the visible static floor. Rock panels close the ceiling and timber supports mark level spans. Neither changes navigation. Climbing onto the summit restores its original terrain.

In first person, look for a short return motion after a confirmed block. The held hand and contact particles follow one timeline. An ordinary miss never invents a parry. Exterior precipitation, gusts, lightning and ambient brightness use the same presentation state as the 2D view. Interior lamp reflections on wood and damp stone reuse the existing light and occlusion buffers. The lowest rendering tier omits this extra reflection.

## Operator notes

* On indexed shards, NPCs with no player in their layer within 48 tiles back off their proximity probes from 4 to 8, 16 and 32 seconds, with a small stagger. Login, player sector crossings, attacks, pets and active combat bypass the delay. Markets recover by elapsed 90-second windows in one bounded adjustment per stock row. Time spent at equilibrium cannot instantly undo the next purchase.
* When both AI queues have work, up to three urgent turns alternate with one nearby turn. The rotating scan still checks sleepers and direct script assignments. Use `node tools/audit/ai-pressure.mjs` to check missed turns under load and the [mixed-client exercise](operations/shard-readiness.md) to check save and recovery over a longer session.
* Inspect `api.systems.livingWorld.frontierReport(now)` for a detached view of `economy`, `reserves` and `camps`. `minocStatus(now)` reads the current order. Trusted scripts can call `setMinocShortage(true, now)` to start one or `setMinocShortage(false, now)` to clear it. Repeating an active start does not extend its deadline. Times are Unix milliseconds. The town ledger persists with existing world snapshots and clears with a world reset.
* Inspect AI binding state for `tactic` and `leaderSerial`. Squad searches look at up to 32 nearby candidates, retain at most seven allies and refresh after 1.5 seconds or a target change. Actor identities are checked on use. The formation cache is disposable.
* Regression suites include `apps/server/test/living-frontier.test.js`, `ai-pressure.test.js`, `enemy-behaviors.test.js` and `apps/client/test/diorama-live-frontier.test.js`.
