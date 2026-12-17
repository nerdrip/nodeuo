# World inspector and GM Land time machine

Open **Admin → World inspector** (`/#inspector`). Choose a facet and town or enter X and Y. Select a marker or type a mobile serial and choose **Follow**. Select the target to switch focus. Click empty ground to recenter, **Release** to stop following, or **Pause** to stop automatic refreshes. Hidden tabs skip refreshes.

- Mint dots show connected players, gold dots show NPCs and red marks the selected target. A dashed line shows the recorded trail when AI tracing is enabled. A solid line estimates a current route within 512 nodes. Failure to find a route within that budget does not prove a creature is stuck.
- The player and NPC layers show counts. AI pulse sums the latest tick duration for each NPC active in the preceding five seconds. Activity covers damage, death, vendor trade and resolved spell events. Vendor GP adds purchases and payouts. Hover to inspect both amounts. The event window holds at most 4,096 observations from the last five minutes.
- The server reads nearby sectors only, visits at most 1,500 candidates and draws at most 240 markers. A warning identifies partial samples. Terrain is shaded by elevation in the 16 and 31 tile views.
- NPC costs cover nearby bindings. Script callbacks and spell effects cover the shard. Totals accumulate over the observed lifetime of each binding or observer. Spell timings measure synchronous effect work, excluding cast delay and downstream skill awards. Script reloads can reset counters. Costs may overlap. Avoid summing different tables.

## Compare changes without restoring a save

On the main Admin panel open **GM Land → World & checkpoints → Time machine**. Save two checkpoints using the existing management controls. Saving stops the test world briefly. Select the two saves and choose **Compare saves**. Comparison runs separately and reads immutable GM Land snapshots. It leaves the running world untouched.

**Minoc and town ledger** expands when a value changes, even when every entity is unchanged. It shows the siege phase, remaining raiders, whether someone is carrying the ore, relief ingots needed, market shipments, dispatches, active notices and queued morning editions. Notice and levy expiry use the timestamp of each saved ledger. The export includes these totals without notice text, carrier IDs or author details. If world metadata exceeds 16 MiB or the ledger exceeds two million characters, the entity comparison remains available without the ledger.

The report counts changes by serial. Movement takes precedence over payload changes. **Updated** includes any other serialized change. Gold counts physical 0x0EED piles. The table shows up to 48 changed serials. Counts across unrelated worlds may reflect reused serials. The worker rejects incomplete WAL saves, linked files, saves over 512 MiB or 150,000 entities and payloads over two million characters. It has a 12 second deadline and a 96 MiB old-generation limit.

## Rehearse a branch

Start GM Land. Choose a creature from the comparison, or enter two combat templates and counts directly. Set the seed, team, pulse strength and second, then choose **Run A / B**. For example, try one dragon against four evil mages, seed 314. Heal team one for 50% at second six. Compare health, duration, damage, movement and targeting. **Export report** downloads a JSON copy with frames and event logs.

A and B run the test copy of the AI scripts in separate disposable workers. Only B receives the pulse. Each trial uses the same initial conditions, advances in 500 ms steps and ends at elimination or 60 seconds. The encounter models team targeting and simplified arena movement. Choosing a checkpoint creature copies its template identifier and count (up to eight). For a full world rollback, use the separate **Restore** control, which deliberately restarts GM Land.

The APIs require an Admin session. GM Land operations require fresh authentication. No user-provided SQL, paths or executable commands are accepted. Run `node tools/audit/world-inspector-browser.mjs` from the repository root for an isolated browser check with disposable saves and synthetic traffic.
