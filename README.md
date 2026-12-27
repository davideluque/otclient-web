# OTClient Web

A mobile-friendly Open Tibia 7.6 client that runs in the browser. The goal: grab your phone, log into Tibia, walk around, and chat — without needing a PC.

What is done, what is next and how work is merged: [docs/STATUS.md](docs/STATUS.md).

## Why

Real Tibia doesn't have a mobile client. The desktop client requires a full setup. We want to open a browser tab on our phone and be in Tibia.

## What it does

This project connects to real Open Tibia 7.6 servers using the original protocol.

## Tech stack

- **TypeScript** + **Vite** for development
- **PixiJS 8** for WebGL rendering
- **Vitest** for testing
- **Node.js** proxy for TCP-WebSocket bridging

## Getting started

```bash
# The test suite requires Node 24.15.0 or later in the 24.x series.
nvm install
npm install
npm run dev
```

Place your own `Tibia.dat`, `Tibia.spr` and `items.otb` in `public/assets/760/`. The Jamera client loads them from the URLs in that directory’s `manifest.json`.

Run `npm run assets:check:760` to parse all four files listed in the local manifest, including the full map. The command reports each file separately and returns a failure status if a file is missing or the parser rejects it. The sprite check reads the header and offsets. Individual sprite payloads are decoded later during rendering.

## Connecting to an OT server

Browsers can't open raw TCP sockets, so a small WebSocket↔TCP bridge sits
between the client and the OT server. Start it alongside `npm run dev`:

```bash
npm run proxy          # bridges ws://localhost:8090 → 127.0.0.1:7171 (login) / :7172 (game)
```

Some 7.6 servers (e.g. the jamera stack in `docker/`) serve **login and game
on the same port** 7171. For those, use:

```bash
npm run proxy:jamera   # same as `npm run proxy` but with OT_GAME_PORT=7171
```

Override the target with env vars when needed: `OT_HOST`, `OT_LOGIN_PORT`,
`OT_GAME_PORT`, `WS_PORT` (see `proxy/server.ts`).

For the container image, `OT_HOST` defaults to `host.docker.internal`. On Linux,
include `--add-host=host.docker.internal:host-gateway` in `docker run`, or set
`OT_HOST` to the OT server container/service name.

The mock server paces movement at character speed 220 and grass speed 150. Set `MOCK_GROUND_STRIP=1` with the generated test assets to alternate grass and faster road columns. Generated ground IDs 100, 101 and 105 have speed 100. Other IDs use the grass speed. The default mock uses the historical 50 ms scheduler floor. Set `MOCK_PRECISE_WALK_DEADLINES=1` for current Jamera, where a queued move runs at its deadline and stop-walk cancels it. Use `MOCK_INSTANT_STEPS=1` for an explicit instant-confirmation fixture.

`MOCK_PROTOCOL=860` switches the mock to the Tibia 8.60 wire format (RSA login with account names, XTEA + Adler-32 frames, the game-login challenge). It decrypts logins with the private JWK in `MOCK_RSA_KEY_FILE`; without one it generates a key at startup and logs its modulus. No key is committed. To try it in the browser:

```bash
MOCK_PROTOCOL=860 npx tsx proxy/mockOtServer.ts
# copy the logged modulus
VITE_RSA_MODULUS=0x... npm run dev
# open /jamera.html?version=860 (or add &rsaModulus=0x... instead of the env var)
# and log in with any account name
```

The login screen uses the Jamera profile (`761`) unless `VITE_CLIENT_VERSION` names another known profile. One profile decides the login protocol, the asset folder and the `.dat` version together (`src/lib/clientVersion.ts`):

| Profile | Login sends | Assets | Use for |
| --- | --- | --- | --- |
| `761` (default) | 761 | `assets/760` | the Jamera server |
| `760` | 760 | `assets/760` | canonical OT 7.6 servers; **Jamera rejects this login** |
| `860` | 860 | `assets/860` | TFS 1.8 Downgrade 8.60 |

`760` used to mean only "the 7.6 asset folder"; it now selects the canonical 7.6 protocol, so keep `761` (or leave the variable unset) for Jamera. Unknown values fall back to `761`. On a running dev server (`npm run dev`), a known `?version=` overrides `VITE_CLIENT_VERSION` (and `?rsaModulus=` overrides `VITE_RSA_MODULUS`). Static builds ignore both, including builds made in development mode, so a link cannot mix one profile's assets with another's protocol. Asset bundles cached offline under an older key (for example `761`) are moved to the new key on the next launch. See `.env.example`. The 8.60 asset set is private and lives outside the repository.

### 8.60 assets

A script converts the official client's files once into the set the 8.60 client loads. Point the dev and preview servers at the result with `OTCLIENT_ASSETS_860` in `.env.local`:

```bash
npm run assets:convert -- <official dir> <server>/data <out dir>
# or, without the game files, flat-colour drawings in the same format
npm run assets:placeholder -- <server>/data <out dir>
```

Both refuse to write into a git work tree or into the folders they read. `npm run assets:roles -- <server>/data <out.json>` writes only what the server does with its items (stairs, doors, food, ropes, names), under the same rules; the other two commands include it. [Asset format and details](docs/assets-860.md)

### Live and local server

Set `VITE_LIVE_SERVER=wss://game.example/ws` in the git-ignored `.env.local` and the client connects there by default. A **Server: Live / Local** button on the login screen changes to the local proxy and back. The device remembers the choice, and a controller can use the button. `?server=local` and `?server=live` do the same from the address bar. They only choose between the configured addresses.

- Without `VITE_LIVE_SERVER`, a dev server uses only the local proxy (`VITE_LOCAL_SERVER`, by default `:8090` of the page's host) and shows no button.
- A production build uses its own origin as the live server. It shows the button only on a device that has opened `?server=local` once, so other players never see it. Clearing the site's data hides it again.
- A valid `?proxy=` wins over both and hides the button.
- Automatic login and development telemetry run only against the local server.
- A page served by your dev server reaches the live proxy only if the proxy allows that page's origin (`WS_ALLOWED_ORIGINS`) and no site password blocks it. Otherwise open the hosted page itself.

## Playing from your phone (same Wi‑Fi)

In dev the client points its bridge at `:8090` of **whatever host loaded the
page**, so once you serve over the LAN there's no URL to hand-edit.

1. Start the bridge and the LAN dev server (two terminals):

   ```bash
   npm run proxy:jamera   # or `npm run proxy` for a two-port server
   npm run dev:lan        # Vite bound to 0.0.0.0 — prints a "Network:" URL
   ```

2. Find your computer's LAN IP (looks like `192.168.x.x`):

   ```bash
   ipconfig getifaddr en0   # macOS (try en1 on Ethernet)
   hostname -I              # Linux
   ```

3. On the phone's browser (same Wi‑Fi), open — replacing `<LAN-IP>`:

   ```text
   http://<LAN-IP>:5173/jamera.html
   ```

   The client derives `ws://<LAN-IP>:8090` for the bridge automatically. Make
   sure the OT server (e.g. the Docker stack) is running, and that your
   firewall permits inbound `5173` and `8090`. To point at a bridge on a
   *different* host, append `?proxy=ws://<other-host>:8090` (honoured only for
   loopback or a host matching the page).

Development builds write browser diagnostics to the console. Run
`VITE_DEBUG_LOGS=0 npm run dev` to silence them. New diagnostics can use
`debugConsole?.warn(...)` or another console method from `src/lib/debugConsole.ts`.

In Settings, **Follow game day and night** lets you choose how dark nights get. Turn it off for a fixed light level. At 100% fixed brightness the world stays in full daylight.

## Playing on an LG TV

After Developer Mode setup, `npm run tv:deploy` builds, installs and launches the hosted client and keeps its HTTP server and WebSocket proxy running. The hardware checklist covers the three asset files, local settings, pairing, diagnostics and controller-only login. [TV setup and first play session](docs/tv/TOMORROW.md)

## Playtesting

Add `&playtest=1` to the game URL, for example `http://<host>:5173/jamera.html?proxy=ws://<host>:8090&playtest=1`, or run `npm run tv:launch -- --playtest` on the TV. You get an in-game checklist of fixes to try. Report each with `/pt <check> ok` or `/pt <check> bad <what you saw>`. Restart the proxy first. It saves the results to `.local/playtest/results.jsonl`, and `npm run playtest:report` summarizes them. [Playtest guide](docs/playtest.md)

## Hosting

To put the client online next to a Canary server, so that phones and the TV can play with your computer off, run `npm run server:package` and follow the [hosting guide](docs/hosting.md). [Where to host it](docs/hosting-where.md) compares regions and free tiers for players in Denmark and Spain.

## Project structure

```
src/
  lib/
    dat.ts, spr.ts, atlas.ts        # Asset pipeline
    otb.ts, otbm.ts, nodeTree.ts    # Map file parsers
    otbmParser.ts, otbmWorker.ts    # Map parsing (Web Worker)
    tileMap.ts, tileRenderer.ts     # Map rendering
    creatureRenderer.ts             # Creature sprite pool
    GameWorld.ts                    # Live server-driven world state
    viewport.ts                     # Camera/viewport
    player.ts, input.ts             # Player entity & input
    joystick.ts, keyboard.ts        # Mobile + desktop controls
    pathfinding.ts                  # A* pathfinding
    walkAnimation.ts                # Walk animation
    regionExpansion.ts              # Dynamic map streaming
    outfitColors.ts, outfitTint.ts  # Outfit color tinting
    lighting.ts                     # Day/night ambient lighting
    devControls.ts                  # Dev toggles UI
    fileLoader.ts                   # Asset loading
    BinaryReader.ts                 # Binary parsing utility
    net/                            # Network protocol
      Connection.ts, GameClient.ts
      PacketDispatcher.ts
      InputPacket.ts, OutputPacket.ts
      xtea.ts, opcodes.ts
      loginProtocol.ts, mapParser.ts
      creatureParser.ts, chatProtocol.ts
    chat/                           # Chat UI, state, speech bubbles
      ChatManager.ts, ChatUI.ts
      SpeechBubbleRenderer.ts
  __tests__/                        # Unit tests
proxy/
  server.ts                         # TCP-WebSocket proxy
```

## Contributing

Branch protection on `main` requires the CI `check` status. It verifies that
`quality` (browser and proxy lint, browser build, proxy typecheck, unit tests, and browser E2E)
and `security` (npm audit for high or critical findings) both passed.

Contributions are welcome! This is an open project. If you're interested in Tibia, mobile gaming, or browser-based game clients, feel free to open an issue or PR.

## License

MIT

### Dependency audit

A daily audit of the lockfile on `main` opens or updates a tracking issue when it fails. Check the linked run for the affected package and dependency chain, or a registry error. Reproduce with `npm ci` and `npm run audit:ci`. Use `npm explain <package>` to find the direct dependency, then test the smallest patched upgrade.

If no patched release exists, record the upstream advisory, affected usage and any available mitigation in the issue. Investigate removing or replacing the vulnerable dependency. Keep the issue open until the audit passes. The required pull-request check continues to enforce the same high-severity threshold.

### Music tracks

Put a redistributable MP3 in `public/audio/` and list its file, credit, author, source page, licence and download date in `music.json` under town, wilderness or dungeon. The bundled tracks are CC0 1.0 pieces from OpenGameArt, two per mood, re-encoded to 128 kbps stereo MP3 at about −21 LUFS so no mood is louder than another; never add the official Tibia soundtrack. `worlds` maps the world name shown on the character list (in lower case) to its zones file; the Jamera server announces itself as `Tibia World`. Jamera zones use inclusive rectangles centered on temple coordinates from the server map at revision 4a0be91630928d4512e061491c7d62890719c5ac. The 24-tile radius is an editable approximation. Floors below ground play dungeon music unless a zone lists them: Kazordoon, and the temple floors of Ankrahmun and Edron, count as town; sewers and depot cellars under other towns stay dungeon. In Settings → Sound, turn Music off or set Music volume to 0% to stop streaming. Music starts at 12% on a TV and is off on phones until enabled.
