# 3D battle and UI measurements

## Reproduce

```sh
node tools/audit/diorama-browser.mjs --profile --cycles --label volley
node tools/audit/diorama-browser.mjs --windows --label windows
pnpm --dir apps/client exec vitest run test/diorama-effects.test.js
node apps/client/scripts/smoke-perf-budgets.mjs
```

The [browser audit](../../tools/audit/diorama-browser.mjs) starts a disposable GM Land town with Classic assets and writes reports under `artifacts/diorama/<label>/`. Use a fresh label for each comparison. The default profile includes four F8 round trips. `--cycles` extends this to ten and deliberately loses the last context to check recovery.

## Spell volleys

The [volley](../../tools/audit/diorama-volley.mjs) replays decoded graphic events at the Moonwell gate at noon. Each camera receives four waves of 32 missiles at 1.2 second intervals. A fireball from the player and a poison bolt aimed at them arrive before 30 other spells. The probe checks the two distinct projectile cores in the first WebGL point draw of every wave. This measures client rendering independently of spell admission and network timing.

The original FIFO dropped both player effects on every wave. The [effect queue](../../apps/client/src/renderer/diorama-effects.js) now retires a bystander or expired effect first. If all 22 slots already belong to active player effects, only a new player effect can replace the oldest. The 2,200 particle cap is unchanged.

Edge 158.0.4370.61 used ANGLE Direct3D 11 on an NVIDIA GeForce RTX 4080 at 1440 × 940, automatic quality. The runs used the same scene and input. Browser frame intervals include idle gaps. Draw intervals measure successive particle submissions within each wave. Uploads count renderer-tracked data over the four waves, including changing actor geometry. They vary with town activity.

| Camera and queue | Player missiles drawn | Frame p95 / p99 (ms) | Draw p95 / p99 (ms) | Uploads (MiB) | Particle uploads (MiB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| First person, FIFO | 0/8 | 16.8 / 16.9 | 22.6 / 26.1 | 174.90 | 16.34 |
| First person, priority | 8/8 | 16.8 / 16.8 | 26.4 / 29.6 | 155.00 | 16.45 |
| Orbit, FIFO | 0/8 | 16.8 / 16.9 | 24.8 / 27.0 | 331.63 | 16.34 |
| Orbit, priority | 8/8 | 16.8 / 16.8 | 32.6 / 36.1 | 361.10 | 16.28 |

Both cameras submitted all 22 cores on every opening draw. The result establishes player effect retention. Draw intervals increased on this pair of runs, with similar browser frame times. The final smoothed GPU readings rose from 1.34 to 3.42 ms in first person and from 0.84 to 2.06 ms in orbit. The sample covers one GPU and one pair of runs, so it cannot establish a throughput improvement.

Both cameras reported zero WebGL errors. The final run counted seven live textures in each view, 12 buffers in first person and 11 in orbit. Every F8 opening had seven textures and 12 buffers, with 36.16–36.38 MiB of renderer-tracked allocations. This estimate excludes driver overhead. Both camera closes and the nine normal F8 closes released all counted objects. The tenth forced loss restored 2D and input. Across ten closes, Chromium's post-GC JavaScript heap went from 98.47 to 96.79 MiB. Backing storage rose briefly to 211.08 MiB and finished at 179.08 MiB. The two local reports are `volley-baseline/profile.json` and `volley/profile.json` under the audit output directory.

## UI

The [window audit](../../tools/audit/diorama-windows.mjs) exercises the portrait, inventory, quickbar, purchase, sale and server gump. It repeats the shop 30 times and the backpack and paperdoll 20 times each. Every close must restore the same gump types, ticking windows, active subscriptions by event and overlay elements. The 8 ms budget covers the HUD and window manager updates, including individual window ticks. The covered Pixi pass renders the windows separately. Asynchronous event handlers and network time fall outside this CPU tick.

The staff HUD was expanded. The test visits Ida at the Britain bridge so the same provisioner stays in reach throughout. After each of 70 closes the client returned to two windows, one ticking window, 480 event subscriptions and zero overlay hit zones or active window hosts.

| Window | Active frames | UI tick p95 (ms) | HUD p95 (ms) | Window manager p95 (ms) | Whole tick p95 (ms) | Pixi first / subsequent render p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Shop | 156 | 1.1 | 1.1 | 0.1 | 2.6 | 7.0 / 0.8 |
| Backpack | 101 | 1.0 | 1.0 | 0.1 | 2.6 | 2.9 / 0.7 |
| Paperdoll | 116 | 1.0 | 1.0 | 0.1 | 2.6 | 14.8 / 1.3 |

No measured UI tick exceeded 8 ms across 373 active frames. The first Pixi submission for the paperdoll remains the most expensive operation. Each percentile is computed independently. See `windows/windows-classic.json` for the individual counts and render timings.
