# TV mock stress scene

Reproduce with `node scripts/tv-perf.mjs` under Node 24 with the Playwright browser installed. The 720p production client renders 30 moving creatures, animated ground, speech and magic effects. Each sample measures six seconds after two seconds of warm-up. Raw CDP profiles are in test-results.

| CPU slowdown | rAF FPS | Latest repaint and average | JS heap MiB | Modal scans in 6 s | Top sampled script | Controller / TV samples |
|---|---:|---|---:|---:|---|---|
| 4× | 2.0 | 10ms (avg 10) | 22.0 | 0 | src/lib/GameWorld.ts | device.ts (6), hud.ts (2), mapping.ts (2), focus.ts (2) |
| 6× | 1.4 | 51ms (avg 51) | 26.3 | 0 | src/lib/GameWorld.ts | device.ts (10), focus.ts (10), runtime.ts (5), hud.ts (5) |

Before tuning, the same fixture measured 2.2 and 0.8 FPS at 4× and 6×. GameWorld.ts dominated both profiles. At 6×, the modal observer accounted for 16 samples and device polling/normalisation for 15. The observer now skips replacement text rows in known presentation containers, and each poll reuses its snapshot’s raw button and axis arrays. The GameWorld traversal overlaps the shared rendering optimisation branches.

CDP throttling approximates slower JavaScript on this host. SwiftShader, a tiny generated atlas and a local mock server differ from the TV GPU, real assets and network. Sample counts depend on the profiler and workload. Repeat on the same host to compare changes.

## Walking and tile lookups (#441)

The same desktop Chromium binary and mock world produced the following samples at 1280×720 with 4× CDP CPU throttling and SwiftShader. Both used the paced mock from #442, grass speed 150, character speed 220 and 32 confirmed steps east. The fixture populated floor 7 and used a single generated atlas page. The renderer's repaint metric ends before it gathers lighting. The step-frame sample counts each interval that contained a change to the confirmed step counter and the immediately following interval.

| Measurement (ms unless stated) | String tile keys | Numeric row index |
|---|---:|---:|
| Repaint median / p90 / max | 9.1 / 18.0 / 21.7 | 4.8 / 12.0 / 28.0 |
| Step-frame median / p90 / max | 83.2 / 133.3 / 1216.6 | 100.0 / 216.6 / 849.9 |
| Step intervals over 33.3 ms | 54 of 62 | 56 of 61 |

These single runs on a shared host do not establish smoother frames. Both exceed the two-frame budget. Repeat the route on the TV with its normal multi-floor map and capture a profile as described in #447.

To repeat locally, start the paced mock, proxy and Vite dev server as described in the README. Pass the full URL of the **local mock** game to the following script. The script supplies generated assets and signs in using a mock account. Keep the viewport, CPU throttle, mock pacing and asset set identical for both revisions.

```sh
node scripts/profile-tile-walk.mjs "$MOCK_GAME_URL"
```

# Latency on the TV

To find out where "a little lag" on the LAN comes from, play with `npm run tv:play -- --playtest --metrics` and read the `[latency]` block of `npm run playtest:report`. It splits a step's delay into TV ↔ proxy round trip, proxy ↔ OT server turnaround, the rest of the step confirmation and device frame time, then names the biggest contributor. See "Latency breakdown" in [docs/playtest.md](../playtest.md) for how to read each row.
