# Movement visibility under crowd load

Run `node tools/audit/movement-visibility.mjs` from the repository root. Add `--compare` to run a reference encoder that builds a packet for each viewer. The comparison checks the individual client stream signatures, packet count and number of unique buffers for the first movement. No shard, database or art assets are needed.

The benchmark uses 128 connected players with alternating 18 and 24 tile windows. Each sample moves 64 NPCs across a sector boundary. The first scene runs AI movement broadcasts with real UO packet builders, viewer-specific notoriety and a per-viewer byte checksum. The second moves 64 players as well and exercises the exact neighbor query and range predicate used by player movement. It counts eligible recipients without measuring player packet serialization. Neither scene includes network I/O.

The AI calculates notoriety for each viewer. During one NPC step it reuses movement and entry packets for viewers with the same result and reads equipment once if someone needs an entry packet. The neutral crowd fixture creates 64 distinct buffers for each opcode (0x77 and 0x78) instead of 4,710 each on the first step. The per-viewer checks still cover 503,300 packets over the measured run.

## Results

Windows, Node 24.18.0. Five paired runs alternating execution order on a shared host. Each run uses 20 warm-up samples and 100 measured samples. The table gives medians of the five nearest-rank percentiles, in milliseconds per 64 movements.

| Scene | Revision | p50 | p95 | p99 | Viewer list rebuilds |
| --- | --- | ---: | ---: | ---: | ---: |
| NPC broadcast | 3ae1a71 | 14.622 | 29.777 | 40.879 | 12,800 |
| NPC broadcast | Revised | 9.856 | 24.146 | 29.397 | 0 |
| Moving players, neighbor lookup | 3ae1a71 | 1.574 | 5.813 | 7.543 | 6,400 |
| Moving players, neighbor lookup | Revised | 1.367 | 4.487 | 8.229 | 5,750 |

NPC broadcasts delivered 503,300 packets with the same aggregate stream checksum (247487854785, including warm-up). The player query selected 305,450 recipients in both versions. Wall-clock tails varied with concurrent work. The player p99 increased in this run, so there is no evidence for a tail-latency guarantee. The deterministic reduction is in duplicate lookups, with unchanged packet counts.

The cache tracks connected-player membership separately in blocks of four by four sectors. Sector crossings, login, logout, removal and rebuild invalidate affected lists. Each read still checks current coordinates, layer and connection. A normal one-tile NPC move looks up one window including the trailing edge. Teleports and audience changes check old and new windows separately. Entry sends full equipment and health before movement, while exit drops the viewer's known serial to allow a complete re-entry.

`apps/server/test/movement-visibility.test.js` covers cache invalidation, diagonal edges, mixed ranges, viewer-specific packet ordering, layer changes, world boundaries and teleports.
