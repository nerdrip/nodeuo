# 2D browser checks

The [browser audit](../../tools/audit/enhanced-2d-browser.mjs) uses a disposable GM Land client. Add a fresh `--label=<name>` to preserve each local report under `artifacts/audit/2d-runs/<name>/<pack>/report.json`. The two checks below use actual renderer updates and real asset loads. Timings are individual observations on this host.

## 05 · Classic combat without warning

Run `node tools/audit/enhanced-2d-browser.mjs --combat-prediction`. After the walk, hover and Tab checks, two fresh sessions exercise Heal and Attack Closest through keyboard bindings. The harness intercepts the outgoing command at `WebSocket.send` and injects one local 0x6E immediately. This isolates client presentation from server combat rules and latency. Each delayed JSON or image request pays 175 ms separately.

The Classic reports are `cycle05-before-a` and `cycle05-after-a`. Each cell lists the first fully dressed frame and the time since the incoming packet.

| Action | Asset delay | Cold before | Cold after | Warm after |
|---|---:|---:|---:|---:|
| Heal | 0 ms | 0 / 92.5 ms | 0 / 250.2 ms | 0 / 22.1 ms |
| Attack | 0 ms | 0 / 75.3 ms | 0 / 75.3 ms | 0 / 22.7 ms |
| Heal | 175 ms | 3 / 447.4 ms | 0 / 480.3 ms | 0 / 12.3 ms |
| Attack | 175 ms | 3 / 423.3 ms | 0 / 425.9 ms | 0 / 17.4 ms |

Late openings fell from 2/8 to 0/8. All eight final actions showed frames 0–6, kept body and gear together, sent exactly one command during keydown and ended in 875.1–893.6 ms. Loading time still varies. The renderer keeps the previous outfit intact and fits the unseen local swing or cast into the remaining time. If fewer than 40 ms per frame remain, it joins the current frame or expires the action. Remote actors, scripted delays and repeated poses keep their original timing. The [continuity tests](../../apps/client/test/mobile-continuity.test.js) cover the deadline, interruption and stalled-tab cases.

## 06 · Originals march

Run `node tools/audit/enhanced-2d-browser.mjs --crowd --originals`. The [march](../../tools/audit/mobile-crowd-march.mjs) sends local 0x77 packets to 48 dressed actors at a 400 ms walk cadence. Each pass moves four tiles east, reverses for four tiles west and stops. It measures the interval between renderer updates separately from the work inside the mobile renderer. Traffic includes remaining mobile downloads after the stop. Entry and the initial stationary crowd are separate.

On the first pass of `cycle06-before-b`, no actor showed a fully dressed westward walk. The client loaded both ordinary and fitted wardrobes. During a turn, a body could arrive before its equipment. With fitted art available, the renderer now requests the current outfit together, gives the opposite footfall priority over other future frames and keeps the latest complete phase of the same gait and facing until the exact phase is ready. The actor clock keeps running. A different outfit invalidates that choice. Missing or failed fits fall back to ordinary layers.

In `cycle06-after-c` all 48 actors changed poses in both directions on every pass and returned to their starting tiles. No body or clothing gaps, wrong facings or repeated requests were observed. On the first pass some actors held the prior pose for up to 710 ms going east and 262 ms on the turn. Both repeats used exact phases throughout. Mobile texture residency stayed at 96,809,088 bytes across all three passes, including 58,980,096 bytes of walk art. These figures cover decoded textures only. The browser heap fluctuated.

| Report and pass | Mobile manifest GETs / bytes | All mobile GETs / bytes | Frame p95 / p99, ms | Mobile update p95 / p99, ms |
|---|---:|---:|---:|---:|
| Before, first | 195 / 178,165,992 | 1,108 / 194,252,200 | 27.1 / 35.7 | 6.5 / 8.6 |
| Before, warm | 5 / 3,670,624 | 14 / 3,782,361 | 20.5 / 21.3 | 5.0 / 5.5 |
| Before, replay | 0 / 0 | 0 / 0 | 20.7 / 22.0 | 5.1 / 6.3 |
| After C, first | 0 / 0 | 420 / 7,570,416 | 48.3 / 125.4 | 7.8 / 9.8 |
| After C, warm | 0 / 0 | 0 / 0 | 61.7 / 128.1 | 7.7 / 9.1 |
| After C, replay | 0 / 0 | 0 / 0 | 40.3 / 58.5 | 7.8 / 8.6 |
| After F, first | 2 / 2,096,188 | 467 / 10,129,550 | 22.1 / 25.3 | 5.3 / 7.8 |
| After F, warm | 0 / 0 | 0 / 0 | 21.1 / 21.9 | 4.2 / 5.1 |
| After F, replay | 0 / 0 | 0 / 0 | 20.9 / 22.0 | 3.8 / 4.8 |
| After G, first | 6 / 3,306,854 | 479 / 11,460,980 | 23.6 / 26.7 | 6.5 / 8.9 |
| After G, warm | 0 / 0 | 0 / 0 | 22.1 / 23.0 | 5.5 / 6.3 |
| After G, replay | 0 / 0 | 0 / 0 | 22.8 / 28.7 | 6.3 / 7.3 |
| After H, first | 15 / 12,959,970 | 542 / 22,072,514 | 25.4 / 31.2 | 6.4 / 8.7 |
| After H, warm | 0 / 0 | 0 / 0 | 23.5 / 26.8 | 6.7 / 8.8 |
| After H, replay | 0 / 0 | 0 / 0 | 24.7 / 30.2 | 6.9 / 8.1 |

The original cold queue took 13,563 ms to finish after the stop, versus 80 ms in C and 1 ms in F. The longer wait also captured incidental idle animations and manifest churn. Comparing only group 01 walk PNGs gives 656 requests and 12,157,326 bytes before, 420 requests and 7,570,416 bytes in both C and F. No movement manifest grouping was needed.

Frame times **worsened** in C, including the warm passes. Host responsiveness and GM Land startup also deteriorated during that run. In `cycle06-after-f` frame times returned to near baseline. The longest cold holds were 178 ms and 162 ms. Walk textures occupied 57,070,336 bytes and total mobile texture residency stayed at 91,933,184 bytes throughout. These runs do not establish a general frame rate improvement.

`cycle06-after-d` ran with the test runner restricted to logical processors 0–15. All 48 actors progressed in each direction without a gear gap. Initial holds were at most 155 ms east and 43 ms west. The first pass requested 429 resources (9,714,828 bytes), including two manifests (2,096,188 bytes). Both repeats made zero requests. The mobile texture counter stayed at 91,933,184 bytes throughout. Frame p95/p99 was 68.3/138.7, 39.0/50.8 and 46.2/105.9 ms. Mobile update p95/p99 was 6.7/7.7, 4.2/5.4 and 5.6/7.1 ms. The transfer and continuity improvements were repeatable. Whole-frame timings remained worse than in the original sample, including after the queue drained.

### Manifest residency

`cycle06-after-e` exposed a stale measurement. A snapshot taken at the beginning of a pass cannot establish residency later in that pass. All 74 warm requests were distinct and the only PNGs were 58 group 05 fidget frames. The remaining 16 requests were manifests. Other actors and animations also use the shared 32-entry cache.

The audit now samples the cache at each ordinary manifest fetch. Fetching a file from the starting snapshot requires evidence of eviction from the same full cache. A second GET in one pass, a request while cached or in flight, and an unexplained reload still fail. The [regression tests](../../apps/client/test/mobile-crowd-audit.test.js) evict a walk manifest through the actual replacement loader and exercise the failure cases.

Three consecutive runs, `cycle06-after-f`, `cycle06-after-g` and `cycle06-after-h`, passed with fidgets enabled and zero warm or replay requests. H reproduced the eviction during 58 group 05 fidget downloads. At the GET for `mobiles-070-01`, the same full cache held 12 new entries. The old manifest was absent and no request for it was in flight. All three runs transferred the same 420 walk PNGs and held 57,070,336 bytes of walk art through replay.
