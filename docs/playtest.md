# Playtesting merged fixes on real hardware

Playtest mode is an opt-in checklist for checking merged fixes on a phone, desktop or TV against a real server. When you enter the game, it lists what to test in a **Playtest** chat tab. The client records the measurements each check needs, and you report what you saw with a short chat command. The proxy saves everything on the host so an engineer can read the results later.

It is off by default. Without the flag nothing is recorded, and no timers or listeners are added.

## Turn it on

1. Restart the proxy so it has the `/playtest` endpoint. It prints `Playtest sink: POST /playtest → <absolute path>` when it starts.
2. Open the game with `playtest=1`:
   - Desktop or phone: `http://<host>:5173/jamera.html?proxy=ws://<host>:8090&playtest=1`
   - LG TV: `npm run tv:play -- --playtest` (works with `--metrics` too) builds, serves and opens the app in playtest mode. To change launch options, run `npm run tv:play -- --playtest` again: it closes the app first, because relaunching an open app keeps its old page and options (only the metrics readout follows each launch's `--metrics`).
3. Log in. The Default tab stays selected; open the Playtest tab for one line per check, for example:

   `[tap] Stand still. Tap a direction once, ten times, standing still between taps. Expect: each tap moves exactly one tile. When done type: /pt tap ok  (or /pt tap bad <what you saw>)`

## Report what you saw

| Type | Effect |
| --- | --- |
| `/pt tap ok` | The check passed. |
| `/pt tap bad took two steps on grass` | The check failed. The note can be up to 200 characters. |
| `/pt` | Show the checklist again. |

`/pt` lines are handled in the browser and are never sent to the game server. In the Playtest tab you can leave out `/pt` and type `tap ok` (the first word must be a check id); any other text there is sent to the game as normal speech. A green line confirms each saved verdict, for example `Saved: tap ok`.

## Where the results go

The proxy appends one JSON line per event to `.local/playtest/results.jsonl`, relative to the folder the proxy was started from (the repository root for `npm run proxy` and `tv:play`). Set `PLAYTEST_FILE` to use another file. Each line has the shape `{received, session, t, check, kind, data}`. The data contains only fixed labels, numbers, true/false values and your own verdict notes, never account names, passwords, URLs or error text.

Summarize the results:

```sh
npm run playtest:report                      # every session, newest first
npm run playtest:report -- --since 30        # the last 30 minutes
npm run playtest:report -- --since 1a2b3c4d  # this session and later ones
npm run playtest:report -- path/to/results.jsonl
```

## What each check measures

| Check | Recorded automatically |
| --- | --- |
| `walkpace` | On a phone or TV, compare ten taps and an eight-second hold on grass and road. With a controller, release the stick as you enter a chosen tile eight steps away, wait one second and check the final tile. Repeat with the D-pad. Report the input, surface, pauses and extra tiles after release. |
| `tap` | For each press: input (key, stick or pad), hold time, moves sent and steps confirmed. |
| `turn` | Every 5 s while walking: confirmations that matched the prediction, replaced a queued step or were reset. |
| `idle` | Every 10 s while you stand still: frame rate, median and 90th-percentile frame time, animated scenery count. |
| `battle` | When the Battle candidates change: entry count, largest distance from you, entries on another floor or beyond 9 by 7 tiles. |
| `blood` | Each splash or fluid drawn: item id, fluid type and the sprite pattern chosen, once per pair. |
| `night` | Each change of server light level, light setting or brightness, with the resulting ambient colour. |
| `black` | Once a second, the visible cells no floor draws: `unpainted` (the client has the tile but did not draw it) and `missing` (no tile received, or real void such as cave rock), each with its offset range from you, plus how long a tile update has waited to paint. Recorded when unpainted cells last two polls in a row, or when the missing set changes; at most every 5 s. |
| `fastwalk` | Each step of another creature whose next move arrived before 70% of the computed step time: computed step time, time between the two arrivals, creature speed, ground speed of the tile left and entered, diagonal, early moves in a row and moves queued. At most one every 2 s, with a count of the ones skipped. |
| `follow` | Each run of steps the server walked you without a move from the client (following or chasing): steps, glide time, and the longest and mean standing time between glides. |
| `items` | Your verdict only: Use on food, Open on a bag in the backpack, tapping the equipped backpack slot. |
| `hud` (TV) | Your verdict only. Add the best HUD size to the reply, for example `/pt hud ok 2`. |
| `diaglink` (TV) | Play five minutes with chat and minimap open. Count unexpected diagnostics links, then save a report in Settings → Advanced. |
| `flee` (TV) | With chase on, target a monster and walk away at least two tiles. Report successful escapes out of three and whether selecting another target restores chase. |
| `music` (TV) | With an audible licensed test track, try a pad button, then remote OK. Record which unlocks music, memory at 0 and 30 minutes, and FPS before and during a mood change. |
| `mapstore` (TV) | Explore past the login area, close the app and reopen in the same world twice. Report how many times the explored area returns. |
| `padkeys` (TV) | Type aB7@, then use Delete, Space and Done. Report missed presses from the sofa. |
| `settings-look` (TV) | From the sofa, change a choice and slider in Display, use L1/R1 and reset with △. Count clipped rows, lost focus and unreadable labels. |
| `padloot` (TV) | Open a corpse with the pad and immediately hold ✕ when its first slot is marked. Report whether Actions opened on that first hold. Count missed and duplicate takes over five stacks, then take damage while selecting a slot. Report whether combat controls returned on that hit. |
| `interact` (TV, formerly `padtile`) | Face a door and a ladder, then stand over a corpse. Try R3 on all three and hold for options. Count missed actions out of three, text prompts while walking and flashes after each press. Expect zero walking prompts and one flash per use. |
| `reconnect` (TV) | After a drop, wait: the game reconnects by itself. Report the attempt number it showed and whether you returned to the same character. |
| `padhold` (TV) | In the default layout, tap L3 to acquire a target and hold L3 for one second to clear it. Repeat five times. Report missed or doubled actions out of ten, then verify Classic R3 and L3. |
| `padaction` (TV) | Your verdict only: controller slots for Next target and Stop attacking. |
| `metrics` (TV) | At game entry: whether `metrics=1` was in the launch URL and whether the readout is showing. Relaunch without the flag once with Show metrics off and once with it on, then compare the two entries. |

The checks are listed in `src/lib/playtest/checks.ts`. Edit that file to add or retire one.

## Latency breakdown: which hop costs the lag

Every playtest session records a `[latency]` block in 10-second windows. Launch with both flags so the proxy hops are measured too: `npm run tv:play -- --playtest --metrics`. Walk around for a minute, including some single steps from standing still, then run `npm run playtest:report`.

```
[latency] Where a step's delay goes (18 × 10 s windows; docs/playtest.md)
    hop              p50 ms p90 ms     n  note
    TV ↔ proxy RTT        9     21    36  Wi-Fi + proxy host
    proxy ↔ server        4     11    18  OT server turnaround, TCP connect 1 ms
    step confirm         52     95    40  walk from rest → confirmed, jitter 14 ms
    frame time         16.7     34    18  12 frames ≥ 50 ms
    biggest contributor: server walk scheduling / client tick (step minus rtt and server) ~39 ms
```

| Row | What it measures | If it is the biggest |
|---|---|---|
| TV ↔ proxy RTT | A ping on a socket of its own, timed in a worker and answered by the proxy itself (never reaches the OT server). A busy TV does not count. Where the worker cannot measure, it is a ping on the game WebSocket, and a busy TV does count. | Wi-Fi between the TV and the Mac, or a busy Mac. Try Ethernet on the TV or move the router. |
| proxy ↔ server | Only requests the server answers at once: a step from rest (step or cancel walk), look, closing or refreshing a container, outfit and channel lists. The proxy reads the first message of each server frame, so a reply batched behind other traffic is skipped. `n` is the samples in the proxy's rolling window; under 5, or larger than step confirm, the figure is left out of the verdict. In encrypted protocols the proxy can read nothing. Where the server answers a ping (Canary), it times that instead, once every 5 to 6 seconds. Plain 8.60 is not measured. | The OT server or its host (for example an amd64 image under emulation on an Apple Silicon Mac). |
| step confirm | A walk sent from standing still until the server's confirmation is seen. That is roughly RTT, server turnaround and the server's own walk scheduling. Steps queued behind a running step are left out because they include waiting for the tile. | The remainder, after RTT and server, is the server's scheduling plus up to one client tick. |
| frame time | Every animation frame on the device, walking or not. Only the time beyond one 60 Hz vsync counts toward the verdict. | Rendering on the TV. Compare with the stress scene in [docs/tv/PERF.md](tv/PERF.md). |

Without `--metrics`, or with a proxy older than the probe, the two proxy rows show `-` and the verdict says so. With `--metrics` the on-screen readout also shows `ping`, `busy` (how long the page keeps things waiting) and the parts of the ping. `proxy busy` is how long the proxy itself keeps things waiting.

## Long frames: what ran in a frame of 50 ms or more

With `--playtest --metrics` the client also times its main subsystems with cheap nested timers (`src/lib/frameSpans.ts`) and records every frame of 50 ms or more with the time each one took since the previous frame. `npm run playtest:report` prints them as a `[longframes]` block:

```
[longframes] What ran in each frame ≥ 50 ms (exclusive ms per phase; other = GC, layout, GPU, idle)
    41 frames ≥ 50 ms (max 216.6 ms); dominant: other 39, render 2
    phase      frames  total ms    mean     max
    other          41    1845.8      45   133.4
    render         41       553    13.5    31.2
    packets         5      95.4    19.1    72.5
    update         41      43.8     1.1     6.5
    ...
```

(A minute of `scripts/perf-long-frames.mjs` at 4× CPU throttling. On this software GPU the untimed time is mostly the GPU process.)

| Phase | What it covers |
|---|---|
| packets | Server packets parsed and applied to the world, without the renderer work they trigger. |
| update, repaint, creatures, light, effects | The renderer: its own bookkeeping, tile floors rebuilt, the creature layer, the night overlay, and effects with combat text. |
| render | Pixi drawing the scene and submitting it to the GPU. |
| minimap, itemAnim, walk, upload | The minimap refresh, the 500 ms animated-scenery step, the walk-controller tick, and atlas pages uploaded outside a render. |
| other | Time no timer covers: garbage collection (`gcKB` in the event when the heap shrank), HUD layout and paint, the compositor and GPU, and waiting for vsync. |

`dominant` names the biggest phase of each long frame (`gc` when untimed time dominates right after a heap drop). To reproduce on a computer, `scripts/perf-long-frames.mjs` replays a TV session on the mock server under CPU throttling; its header has the command.
