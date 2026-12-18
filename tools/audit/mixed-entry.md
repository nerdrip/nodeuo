# Login waves and first response

From the repository root, use a fresh label per run.

```sh
node tools/audit/mixed-shard.mjs --groups 9 --login-waves 4 --label entry-a
pnpm --dir apps/server exec vitest run async-login login-phases native-client-login performance-lab
node tools/audit/performance-lab-browser.mjs
```

The default listener uses IPv4 loopback. Add `--ipv6` to bind the disposable TCP, WebSocket and shutdown traffic to `::1` on hosts with IPv6. This also applies to patrol and slow-client scenarios. The option does not change deployed listeners or permit a remote address. The comparator rejects mixed address families in one series.

Each group contributes one native TCP client, one classic WebSocket client and one WebSocket client negotiating NodeUO. The command creates characters once, then reconnects every participant four times on the same disposable loopback shard. This produces five waves of 27 entries. Each previous wave must disconnect on the server before the next starts. The harness checks the character and serial, sends a first ping and verifies the number of active transports and negotiated game sessions on the server. It never connects to a configured player shard. Do not mix this mode with movement, siege or save flags.

## Choosing the authentication queue size

The shard reads `UO_LOGIN_MAX_WAITING` once at startup. The default is 64 waiting jobs in addition to two active workers. Use a decimal integer from 0 to 128. Zero admits only jobs that can start immediately. Invalid values stop initialization. Changing the environment on a running shard does not resize its queue. No game client changes are required.

To keep the previous limit, set `UO_LOGIN_MAX_WAITING=32` in the launch environment and restart the intended shard. The queue is shared with panel logins. A disconnected game client releases its waiting slot immediately. A larger queue can absorb a short burst at the cost of longer waits under sustained load. It does not speed up credential verification. Compare wait and service p95 before deciding whether to keep the change. Remove the variable and restart to restore the default.

For an isolated test, the harness discards inherited shard settings. Use `--max-waiting` to configure just its child process. The report records explicit changes in `scenario.maxWaiting`. The wave check verifies the effective limit and both workers on the running shard.

```sh
node tools/audit/mixed-shard.mjs --groups 12 --login-waves 1 --max-waiting 48 --label entry-36-custom
```

## Reading the result

Open `artifacts/audit/mixed-runs/entry-a.json`. For each wave `entries[].transports` contains attempt counts, errors and per-phase percentiles in milliseconds. Errors contain the affected phase, a fixed category, elapsed time and a numeric WebSocket close code when available. They omit player names, credentials, addresses, payloads and server-provided close reasons.

- `launch` measures synchronous setup of the first connection in the driver. It is included in `open`, which also covers waiting for the socket to open. An enhanced client falling back to Classic fails the probe immediately with `upgrade-missing`. `account0xA8` runs from sending the login seed and account request to receiving the server list. `relay0x8C` covers selecting the server. TCP then opens a second connection, recorded as `gameSocket`.
- `roster0xA9` covers game login. `character0x1B` ends at character confirmation. `world0x55` measures the time from confirmation to the end of startup packets. `negotiationWait` is additional time after 0x55 until the enhanced client accepts the world offer. The earlier, empty character selection offer does not count.
- `firstPing` verifies a usable game connection. `total` includes polling and scheduling on the generator. Each percentile describes its own set of replies. With nine clients per transport, p95 is that wave's largest observation.
- `driver.maxLagMs` records the worst delay of a 20 ms timer in the client process. When the delay exceeds 100 ms, `driver.worst` records the wall time of that interval, process CPU time across threads, and active and idle time of the driver event loop. These clocks are independent of authentication and cannot identify an OS component. A stalled driver can miss a packet deadline even if the server admitted and authenticated every connection. Check socket opening times and the server's own `server.phases`, `server.auth` and `server.admission` counters before attributing a timeout to the shard. A closed socket, an explicit refusal and a missed packet deadline are distinct. Packet deadlines remain 15 seconds.

## Administrator view

Open **Performance lab → Live shard → World entry**. The first rows show the number of pending sessions by phase and the oldest wait. Server selection and character choice may be voluntary player pauses. Expand **Server phases** for TCP, WebSocket and NodeUO durations. A normal TCP disconnect after receiving the relay is counted separately from abandonment. Raw TCP and classic WebSocket clients never need enhanced negotiation.

Queue and service time describe the shared authentication workers, including panel logins. Queue time ends when a worker starts the job. Service time includes credential work and account persistence. The panel distinguishes refused admission, rejected login and expired offers. Server timings stop when handing the response to the transport. World negotiation runs from the offer to its acceptance. Each p95 uses at most 256 recent observations. Counts are cumulative for the process.

## Local check

A local run with nine groups and four reconnects completed 135 entries, including 45 accepted NodeUO world offers. The shared queue peaked at 25 waiting jobs with two workers and no rejected jobs. Its p95 wait was 1,019 ms and p95 service was 140 ms. The longest generator timer drift was 68 ms. These measurements describe one development machine.

With 36 simultaneous clients, a burst against the previous 32-slot queue admitted 34 and rejected two busy requests. A separate run with `--max-waiting 48` completed all 36 initial entries and 36 reconnects, including 24 accepted world negotiations. Its observed peak was 34 jobs waiting and two active. Queue p95 was 1,162 ms and service p95 was 140 ms. The queue size does not guarantee a particular outcome when arrivals are spread out.

With `--groups 16 --login-waves 2` and the current 64-slot default, three waves completed 144 entries, including 48 NodeUO world negotiations. The shared queue peaked at 44 waiting and two active jobs with no rejections. In one isolated run, p95 wait was 885 ms and p95 service was 53 ms. Both times varied with other work on the host.

A separate 36-client diagnostic run saw eight TCP server-list timeouts and socket opening times of up to 100 seconds, despite all 36 account checks completing and no admission or worker refusals. The old 27-client failure did not retain enough evidence to establish its cause. Reproduce it with the phase counters enabled before changing production limits.
