# Shard sign-in and save latency

## Admission

The account server accepts the existing UO 0x80 and 0xCF packets. It pauses dispatch on that connection during authentication, including a pipelined 0xA0 server selection. The receive byte cap remains active. Ticket redemption in GM Land and relay keys keep their existing formats. Game and panel passwords use the same scrypt parameters and database rows as earlier versions.

The shared AccountDB limits async scrypt to two active jobs plus 64 waiting jobs by default. Two workers leave room for filesystem and DNS work in a typical four-thread libuv pool. The larger queue admits short bursts but can increase waiting time under sustained load. Set `UO_LOGIN_MAX_WAITING=32` at startup to retain the previous limit. When a game socket closes, its waiting job releases the slot immediately and increments `cancelled`. An active job retains its worker until completion. The queue checks connection liveness before hashing and again before committing. A ban, deletion, replacement or password reset invalidates work in progress. A full queue returns a normal UO login rejection or HTTP 503 with Retry-After. The panel reserves an attempt before yielding to scrypt, including reauthentication. Check the authenticated `GET /api/operations/admission` response under `authentication` for current and peak depth, completed and rejected jobs, and the last wait in milliseconds.

Creation, promotion, panel changes, deletion and login awards write one account. Explicit full registry snapshots and migration retain the bulk API. Character creation and deletion retain their multi-row transactions. Account writes are synchronous and can still wait for a competing SQLite writer. Synchronous password methods remain available for offline scripts and bootstrap.

## World persistence

A regular journal write captures at most 768 entities per worker message and checks a soft 4 ms capture budget every 64 entries. The configured batch setting still controls the amount of work scheduled on each tick. Groups coupled to metadata via `withWorldMeta` stay in one transaction even if they exceed these thresholds. Large individual records and metadata can exceed the time budget. Incremental mode uses the existing SQLite WAL worker. A disabled journal falls back to full reconciliation.

The journal snapshot reports `lastStages`. Queue wait precedes the measured flush interval. Prepare and maxPrepare measure main-thread capture, dispatch measures worker submission, and workerMs covers the round trip after submission. SQLite lock, write and commit are worker-side details included in that round trip. Avoid adding these stages twice. For an explicit full save, drain and checkpoint show the synchronous costs. Serialization failures retain dirty entries, failed writes restore their group, and coalesced requests wait for the trailing save before reporting completion.

## Reproduction

Run `node tools/audit/auth-save-budget.mjs` from the repository root. The fixture uses a disposable database, verifies persisted values and measures a 2 ms main-thread heartbeat. Each cell shows median elapsed time and the median of each run's worst heartbeat gap, in milliseconds. These are local Windows measurements under varying development load, with Node 24.18. They do not predict production throughput.

| Workload | Runs | Before | After, run A | After, run B |
| --- | ---: | ---: | ---: | ---: |
| 8 concurrent successful verifications | 5 | 371.15 / 371.15 | 278.61 / 7.18 | 206.11 / 4.39 |
| One changed profile among 5,000 | 5 | 43.31 / 43.31 | 8.53 / 8.53 | 5.50 / 5.50 |
| Dirty and flush 8,192 inventory items | 7 | 260.76 / 41.19 | 269.26 / 21.50 | 147.34 / 10.64 |

Heartbeat gaps decreased in both runs. Total save time was slightly higher in run A. More transactions trade some bulk throughput for shorter main-thread stalls. Verify the effect on a representative live shard before changing batch sizes.
