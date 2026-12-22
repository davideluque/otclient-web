# TV mock stress scene

Reproduce with `node scripts/tv-perf.mjs` under Node 24 with the Playwright browser installed. The 720p production client renders 30 moving creatures, animated ground, speech and magic effects. Each sample measures six seconds after two seconds of warm-up. Raw CDP profiles are in test-results.

| CPU slowdown | rAF FPS | Latest repaint and average | JS heap MiB | Modal scans in 6 s | Top sampled script | Controller / TV samples |
|---|---:|---|---:|---:|---|---|
| 4× | 2.0 | 10ms (avg 10) | 22.0 | 0 | src/lib/GameWorld.ts | device.ts (6), hud.ts (2), mapping.ts (2), focus.ts (2) |
| 6× | 1.4 | 51ms (avg 51) | 26.3 | 0 | src/lib/GameWorld.ts | device.ts (10), focus.ts (10), runtime.ts (5), hud.ts (5) |

Before tuning, the same fixture measured 2.2 and 0.8 FPS at 4× and 6×. GameWorld.ts dominated both profiles. At 6×, the modal observer accounted for 16 samples and device polling/normalisation for 15. The observer now skips replacement text rows in known presentation containers, and each poll reuses its snapshot’s raw button and axis arrays. The GameWorld traversal overlaps the shared rendering optimisation branches.

CDP throttling approximates slower JavaScript on this host. SwiftShader, a tiny generated atlas and a local mock server differ from the TV GPU, real assets and network. Sample counts depend on the profiler and workload. Repeat on the same host to compare changes.

## Walking at night (#441)

`scripts/profile-tile-walk.mjs` walks 32 confirmed steps east in the paced mock (grass speed 150, character speed 220, world light 40, no carried or tile lights) at 1280×720 with 4× CDP CPU throttling and SwiftShader. It reports the repaint metric, rAF intervals, main-thread task and script time per step (CDP `Performance.getMetrics`) and long tasks. Set `PROFILE_OUT=<file>` to also save a CPU profile of the walk.

The rAF intervals barely move between revisions: on this host the software GPU process paces frames, and the main thread is idle for about 80% of the walk. Compare the main-thread columns instead.

Five interleaved rounds on a shared 4-core host (load average 8 to 14), medians:

| Revision | Main-thread task ms/step | Script ms/step | Repaint p50 / p90 ms | Long tasks over 50 ms |
|---|---:|---:|---:|---:|
| main before #441 work | 220.9 | 180.5 | 14.6 / 33.5 | 32 |
| Tiles indexed by floor and row | 138.4 | 96.7 | 4.6 / 12.1 | 3 |
| Plus light overlay reuse and minimap skip | 114.0 | 74.0 | 5.7 / 12.3 | 3 |

Inclusive CPU-profile time for the same 32-step walk, one run each:

| Function | Before | After |
|---|---:|---:|
| All main-thread work | 4,293 ms | 2,100 ms |
| `tilesInRegion` (tile key strings before) | 785 ms | 34 ms |
| `collectTileLights` | 750 ms | 34 ms |
| `buildIlluminationOverlay` | 690 ms | 0 ms |
| `minimap.refresh` | 462 ms | 36 ms |
| `TileFloor.update` | 269 ms | 75 ms |

The light overlay used to re-render on every creature pose tick and every region shift although its pixels only depend on the ambient color, the region size and where the light sources sit in it. It now keeps the texture and moves its sprite when those are unchanged. A torch carrier that moves still re-renders it. The minimap skips its 400 ms repaint when the center, the tiles and the .dat are unchanged.

To repeat locally, start the mock, proxy and a Vite dev server per revision, then pass the full URL of the local mock game to the script:

```sh
node scripts/profile-tile-walk.mjs "$MOCK_GAME_URL"
```

CDP throttling slows only the main thread, and the fixture has one floor, one creature and no light sources. Confirm on the TV with the real map as described in #447.

# Latency on the TV

To find out where "a little lag" on the LAN comes from, play with `npm run tv:play -- --playtest --metrics` and read the `[latency]` block of `npm run playtest:report`. It splits a step's delay into TV ↔ proxy round trip, proxy ↔ OT server turnaround, the rest of the step confirmation and device frame time, then names the biggest contributor. See "Latency breakdown" in [docs/playtest.md](../playtest.md) for how to read each row.
