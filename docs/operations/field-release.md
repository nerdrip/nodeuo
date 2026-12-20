# Rehearsals, performance and local release checks

See [A year in Trammel](realm-cycle.md) for conditional events, district repairs, wildlife, seasons and the two-pack comparison gallery.

## Run a rehearsal

1. Start a **Town** instance from the **GM Land** tab and join the test world. Enter `[gmland gate` to visit Moonwell. The preset origin is Trammel, 5760, 1152, Z 0.
2. As an administrator open **Director → World events**. Select **Lantern fair** and **Use template** for a peaceful demonstration, or **Siege of the Moonwell** for sentries, a storm, a temporary barricade and an orc raid.
3. Drag a bar or click its caption to set the exact start, duration and offsets. East and south are positive tile offsets. Drift moves a front east in tiles per second. Use a negative value for west. Scrub or play the preview to see the schedule and relative positions. The diagram does not simulate pathfinding or collision.
4. **Validate** checks the score without starting it. **Save draft** keeps one score in this browser on this admin origin. **Export** downloads JSON. A template replaces the in-memory draft.
5. Keep the destination on **GM Land**, then choose **Start rehearsal**. Use **Read status** to reconnect to a running event. **Stop & clear** removes the remaining effects, sentries, raiders and barricades owned by that session. The **Open gates** cue removes its own barricades. **Clear effects** removes its own fronts and ground marks.
6. In the web client switch **Enhanced 2D** on with **Alt+Shift+2**. Choose full field weather, keep weather density above zero, and try **Cinematic** atmosphere. Press **F8** to enter or leave first person. Compare lamps, wet paving and footprints. Move inside a building to see the rain continue outside. See [regional scenes](../regional-scenes.md), [travel](../architecture/travel-camera.md) and [3D](../diorama.md).

### Live scope

A lab request never falls back to the main server. The main panel requires an Admin session, the **Main shard** target and the exact confirmation `RUN LIVE` before starting a live event. Rehearsal has no automatic publish step. Change the origin to a suitable public location before running a live event. Sentries are temporary watch NPCs. Raiders are real combat actors. Stopping cannot undo damage, deaths, purchases or other player actions. No script text or arbitrary command executes from this editor.

Each server runs one score at a time. Scores contain 1–40 cues within the first 900 seconds, with lifetimes up to 600 seconds. The server allows six pairs of actors and four barricades per score. Closed or occupied sites can interrupt placement. The score is in memory. A restart loses future cues. The normal summon, item decay and regional expiry paths also retire already spawned objects if the process exits before cleanup. Server-wide save and restore use their own lifecycle.

Classic clients receive ordinary messages, sounds, items, mobiles and movement. Negotiated NodeUO features add the local front, ambient emitters and ground traces. The global weather packet remains available to other clients and emulators. No new UO packet ID is required.

## Investigate a stall

In **Performance lab**, use the live timeline and the incident selector. Each column holds one second of peaks. The live plot shows 60 seconds. Up to eight automatically captured incidents retain the trigger second, nine preceding seconds and four following seconds. The same second can contain work from unrelated players or systems. A coincident peak is a lead for profiling.

- The rolling window records peak server work, loop drift, GC, socket backlog and round-trip time. Values can be absent, for example on a connection without RTT data.
- The client frame channel requires negotiated support and performance consent. It sends fresh long-frame samples using the synchronized clock where available. Update and draw times describe client-side work. Raw session details are dropped on revocation. Aggregate incident columns contain no account names or entity serials.
- The map shows a neighborhood of 32×32 tile sectors around the busiest sector. Weight decays with time. It measures changes, not population or CPU usage. Look at script callbacks, AI costs and system timings alongside it.
- Run the same movement scenario twice, verify the state digest, then save a labeled baseline in the same browser. Compare another build with the same profile and pulse count. Use two client diagnostic bundles for frame-time comparisons.

## Check a candidate locally

Run `pnpm release:check` from the repository root with installed dependencies, all six maps extracted and a browser available to the Playwright audits. The dependency audit requires registry access. The command checks Git whitespace, architecture limits and the Script Studio reference. It loads the XML catalogue twice and checks the NPC factories and outfits. Run `pnpm audit:xml-live` to repeat just the catalogue checks.

The remaining steps cover dependencies, launcher and bridge tests, both protocol packages, the extractor, selected server regressions, save and recovery drills, mixed sockets, five admin browser checks (catalogues, world setup, NPC outfits, Director and performance), the client test suite, the production client build and nine smoke tests. Failure stops the run. Publication and deployment are separate steps.

Use `pnpm release:check --github` to match open alerts with the candidate using the authenticated GitHub CLI. See the [production upgrade guide](production-security.md) for network settings and rollout steps.

The recovery drill terminates a disposable writer inside a transaction. It checks the recovered WAL, rolled-back edits, a detached backup, integrity and the recovered item's ownership. Admin backup rehearsals use an isolated worker and a temporary copy. Neither test replaces scheduled backups or a full restore rehearsal on the deployment hardware.

For additional load and AI scenarios, follow the [server pressure guide](../architecture/server-pressure.md). The mixed test uses local protocol clients. Throughput and latency on an actual deployment require measurements on that hardware and network.

### Wider regression checks

Run these from the repository root when a change spans multiple systems.

| Command | Coverage |
| --- | --- |
| `pnpm audit:systems` | Seven package suites, isolated shard boot, script registration, Script Studio and quest prerequisites |
| `pnpm audit:systems:full` | Adds local art, world data, Chromium, admin, classic TCP, restart and GM Land recovery checks |
| `pnpm audit:quality:full` | Additional checks for rendering, movement, packets, combat, inventory, gumps, NPCs, spawns, maps and persistence |
| `pnpm --dir apps/server exec vitest run activity-lifecycle game-systems` | Activity stages, scoped events, persistence and reward delivery |
| `node tools/audit/mixed-shard.mjs --siege --groups 2 --rounds 4` | Mixed clients, movement and reconnects under load |

Read the reports in `artifacts/nodeuo-systems-audit.json` and
`artifacts/nodeuo-quality-audit.json`. Some suites overlap. Count each
test once when comparing releases.

## Reproduce the paired views

Use a local Classic installation for the first pass. Add the optional pack in `apps/client/public/custom/nodeuo-originals` for the second. The Classic pass blocks access to private pack URLs. Both runs use a disposable GM Land process, including the standard Trammel terrain. The script checks front delivery, local particle generation, coverage, a temporary barricade and its removal. It captures the actual client in both views. The 3D geometry is shared, so the two packs can look very similar.

```sh
node tools/audit/diorama-browser.mjs --edition
node tools/audit/diorama-browser.mjs --edition --originals
node tools/audit/edition-gallery.mjs
```

Open `artifacts/edition/index.html`. The gallery and screenshots are local artifacts, outside source control.

## Review the sea trials

Use the [crossing guide](../game-systems/haunted-tide.md) for a playable rehearsal, including both endings and the two art packs. The gallery keeps the original files outside the repository. The Classic and Originals captures use the same camera routes.

Run `node tools/audit/dependency-alerts.mjs --github` in a checkout with read access to repository alerts. Add `--main` to inspect the local `origin/main` lockfile instead. The command can also read a JSON array from stdin. It compares npm advisory ranges with resolved lockfile versions and returns a failure for active or unclassified alerts. It does not dismiss an alert. Always run `pnpm audit` separately. The registry and the repository service can publish updates at different times.

For a real compatibility check, keep external binaries and game data outside version control. Use disposable accounts and loopback endpoints.

- Start NodeUO with a fresh save. Use the native ClassicUO client to connect via TCP, follow the server relay, select a character and verify that the shard logs entry into the world.
- Start ServUO with a separate save and local game data. Configure the bridge to allow only the local test endpoint. In the web client choose the bridge, create a character, enter New Haven and wait for the ground and statics around the player. Verify that NodeUO capability negotiation stays off.

Both login paths were exercised locally. These checks cover joining the world. They do not establish full gameplay interoperability on every emulator or client version. The long patrol, slow peer and restart tests use a separate NodeUO instance with scripted protocol clients.

For the server load commands and how to interpret deadlines, see [mixed transport checks](../architecture/server-pressure.md). The [journal guide](../architecture/transaction-recovery.md) explains recovery boundaries.
