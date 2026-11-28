# First hardware session — 2026-11-28

The first run of the TV branch on a physical device: an LG 43NANO756PR (webOS TV 6, SDK 6.5.3, firmware 03.53.46, board K7LP) with a DualSense paired over Bluetooth. The host was a macOS laptop on the same LAN. The session started at `7dd3506` and ended at the commits listed under [Changes made](#changes-made).

## Device facts from the diagnostics report

| Item | Observed |
| --- | --- |
| Browser | `Chrome/79.0.3945.79` in the webOS WebAppManager. Confirms Chromium 79. |
| Viewport | 1280 × 720 CSS pixels at **devicePixelRatio 3** |
| WebGL | WebGL 1 and WebGL 2 both available. Renderer `Mali-G31`, maximum texture size 8192. |
| Features | `performance.memory`, module scripts, dynamic import and IndexedDB present. No `flex` gap, `replaceChildren`, `Array.prototype.at` or CSS `inset`. Not a secure context. |
| Idle diagnostics page | 55.6 fps. WebSocket round trip to the host 10.4 ms. |

## Controller

- Visible to the app over Bluetooth after the first press. USB-C was not needed.
- Id `DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)`, `mapping: "standard"`, 18 buttons, 4 axes.
- Buttons 0–15 at their W3C standard positions. The D-pad is buttons 12–15, not a hat axis. Triggers are analog buttons 6 and 7, resting at 0. Button 16 (PS) stays with the system; 17 (touchpad) was not pressed.
- All four stick axes read 0 before first use and settled at 0 after use. No axis rests at a new value.
- **No controller input produced a key event.** No pad transition had a keydown within 100 ms, so the pad cannot double-fire through synthesized keys. No input was observed firing twice.
- Decision branch: standard pad. The game went straight to play; calibration was not needed.

## Remote

- The Magic Remote pointer appeared (keyCode 1536) and its click activated **Save report** on the diagnostics page. Arrow keys also arrived as normal key events.
- Remote Back, the green recovery key and pointer clicks on the game page were not exercised.

## Login and text entry

- The controller grid works for account and password.
- When D-pad focus **lands** on a login text field, LG's own on-screen keyboard opens. `inputmode="none"` does not stop it on webOS. Pressing ✕ opens our controller grid. The LG keyboard closed on its own once focus moved. The player found this acceptable.

## Mock world with real assets

Mock OT server on the host, real `Tibia.dat`, `Tibia.spr` and `items.otb`.

- The world rendered correctly. All six base-layer spells cast, an L1-layer slot assigned in the editor cast, and speech appeared.
- R3 cycled 0x40000001 (Rat) and 0x40000002 (Wolf) and never chose "Other player" (0x10000002). L3 cleared the target. The mock acknowledges attacks with a text message and sends no creature square (0x86), so no target square appeared. That is expected for the mock.
- Settings, TV text size (2, Medium, read best from the sofa), the controller spell editor, quick phrases (L1 + Create, said "hi") and the input tester all worked.
- Walking fast left black tiles behind the player, stopped late, and placed speech ahead of the drawn character. Cause: the mock confirms every step instantly and never applies the character's speed, while the walker relies on the server to pace steps. The drawn position fell several tiles behind the confirmed one. Not a client defect; see [Open](#open).

## Real server

Local Jamera server at `0eb87c7`, single port for login and game. The creature id allocator was checked before targeting: `player.h` 0x10000000 (also in the deployed `overrides/source/player.h`), `monster.h` 0x40000000, `npc.h` 0x80000000.

- Login, character selection and the world worked with a real account. Tiles, items, creatures and NPCs rendered correctly.
- Step metric 205–232 ms. This is send-to-confirmation time under server pacing with one queued step, not network latency.
- Idle 47–50 fps. Walking in central Rookgaard started at 6–8 fps; see [Performance](#performance).
- Launching from TV Home worked and reconnected to the host.

## Performance

Measured with the remote inspector: a 25-second CPU profile while walking continuously in central Rookgaard at night, plus frame intervals from `requestAnimationFrame`.

| Build | Mean fps | Frames > 100 ms | Light overlay CPU | Pixi transform CPU |
| --- | ---: | ---: | ---: | ---: |
| `7dd3506`, DPR 3 | 22 standing still on the mock | — | — | — |
| `644045c`, resolution 1 | 26 | 113 | 16.0 s of 28.3 s | 1.4 s |
| `af96b9a`, cached tile lights | 31 | 16 | 2.4 s | 4.6 s |
| `f0a288e`, render-group camera | 32 | 12 | 3.1 s | 0.27 s |

Mock world idle after the resolution fix: 60 fps, repaint 6 ms, JS heap 57.5 MiB, atlas 3 pages, 48 MiB CPU. Real assets need three 2048² atlas pages against one page for the generated fixtures.

The remaining hitch is a single 40–50 ms spike on each step: the tile repaint and the per-step collection of tile lights. Both spend most of their time building `"x:y:z"` string keys for tile lookups (`TileMap.key`).

1920 × 1080 was not tried, because 720p does not hold 60 Hz while walking.

## Changes made

| Commit | Change |
| --- | --- |
| `644045c` | TV mode renders Pixi at resolution 1. DPR 3 had made the Mali-G31 fill 3840 × 2160 (22 fps in game, a black strip at the left edge). |
| `dca82fb` | Options closes the game menu from any depth, requested during the session. |
| `af96b9a` | The renderer reuses tile light sources until the painted tiles change, instead of rescanning on every creature pose change. |
| `f0a288e` | The camera moves the world as its own Pixi render group. |

Each has a unit or browser test. Phones and desktop keep `devicePixelRatio`; the two render changes have no visual effect.

## Open

1. Per-step hitch from string tile keys in `GameWorld` and `TileMap` (tile repaint and tile light collection). This is shared game state, so it is better done on main than on this branch.
2. The mock server should pace steps by the character's speed, so mock walking matches a real server.
3. The LG keyboard opens when D-pad focus lands on a text field.
4. Not yet exercised on the TV: remote Back, green key, pointer use in the game (doors, ladders, levers, chests, corpses), all four overscan edges, text sizes 1 and 3 at a cold launch, standby and resume, host restart while asleep, screen dimming or screensaver during controller-only play, pad sleep and disconnect, repeat-while-held, full chat scrolling, an NPC conversation, the target square on the real server, Developer Mode renewal and 1080p.
