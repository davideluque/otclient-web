# Development

Settings and tools for working on the client. The first start is in the [README](../README.md#start-it). Tests are in [STATUS.md](STATUS.md#build-and-test) and [scripts/README.md](../scripts/README.md).

## Profiles

One profile decides the login protocol, the asset folder and the `.dat` version together (`src/lib/net/profiles.ts`, `src/lib/clientVersion.ts`). Set it with `VITE_CLIENT_VERSION` in the git-ignored `.env.local`. All settings of that file are explained in [.env.example](../.env.example).

| Profile | Login sends | Assets | Use for |
| --- | --- | --- | --- |
| `761` (default) | 761 | `assets/760` | the Jamera server |
| `760` | 760 | `assets/760` | canonical 7.6 servers; **Jamera rejects this login** |
| `860` | 860 | `assets/860` | TFS 1.8 Downgrade 8.60 |
| `860-canary` | 860 | `assets/860` | Canary, for its 8.60 clients |

- The page is `/jamera.html` for every profile.
- Unknown values fall back to `761`.
- On a running dev server, `?version=` in the address wins over `VITE_CLIENT_VERSION`, and `?rsaModulus=` over `VITE_RSA_MODULUS`. Static builds ignore both, so a link cannot mix the files of one profile with the protocol of another.
- 8.60 logins are encrypted with the public OTServ key. For a server with its own key, set `VITE_RSA_MODULUS`.

## Game files

`npm run assets:check:760` reads the four files that `public/assets/760/manifest.json` names and reports each one. The game needs only `Tibia.dat`, `Tibia.spr` and `items.otb`. The fourth, `world.otbm`, is for the map viewer (`/map.html`). Without it the check reports a failure for that file.

The set for 8.60 and Canary, and the commands `assets:convert`, `assets:placeholder` and `assets:roles`: [assets-860.md](assets-860.md).

## The bridge

A browser cannot talk to a game server directly, so this small program passes the messages on. `npm run proxy` listens on port 8090 for the browser and connects to `127.0.0.1`, port 7171 for the login and 7172 for the game. Change that with `WS_PORT`, `OT_HOST`, `OT_LOGIN_PORT` and `OT_GAME_PORT`. All settings are in `proxy/config.ts`.

- Some 7.6 servers, such as Jamera, use port 7171 for both. `npm run proxy:jamera` is the same command with `OT_GAME_PORT=7171`.
- Canary has a game port of its own for 8.60 clients. Use that one as `OT_GAME_PORT`.
- The bridge has no password, and it listens on every network address of the computer. `WS_HOST=127.0.0.1` keeps it on this computer.
- Outside production it writes measurements of dev builds to `telemetry.jsonl` in the folder it was started from. `?telemetry=0` in the page's address turns this off.

**Container.** `proxy/Dockerfile` is built from the root of the repository:

```sh
docker build -f proxy/Dockerfile -t otclient-proxy .
```

- `OT_HOST` is `host.docker.internal` there. On Linux, add `--add-host=host.docker.internal:host-gateway` to `docker run`, or set `OT_HOST` to the name of the server's container.
- The image runs in production mode, so `WS_ALLOWED_ORIGINS` is required, for example `https://game.example`.
- Behind another proxy, set `WS_TRUSTED_PROXIES` to its address. Otherwise all players count as one.

## Play from a phone in the same Wi-Fi

1. In two terminals, start the bridge without `WS_HOST`, and the dev server for the network:

   ```sh
   npm run proxy     # or: npm run proxy:jamera
   npm run dev:lan   # prints a "Network:" address
   ```

2. On the phone, open `http://<LAN-IP>:5173/jamera.html?autologin=0`. The LAN IP is in the "Network:" line. `ipconfig getifaddr en0` (macOS) or `hostname -I` (Linux) shows it too.

The page looks for the bridge on port 8090 of the host it came from, so there is nothing else to set. The firewall has to allow the ports 5173 and 8090. For another port, add `?proxy=ws://<LAN-IP>:<port>`. The page accepts only its own host or this computer there, so that a link cannot send a password elsewhere.

Everybody in the same network can open the page then, and download your game files from it. Do this only in a network you trust.

## Live and local server

Set `VITE_LIVE_SERVER=wss://game.example/ws` in `.env.local`, and the client connects there by default. A button **Server: Live / Local** on the login screen changes to the local bridge and back. The device remembers the choice. `?server=local` and `?server=live` do the same from the address bar.

- Without `VITE_LIVE_SERVER`, a dev server uses only the local bridge (`VITE_LOCAL_SERVER`, by default port 8090 of the page's host) and shows no button.
- A production build uses its own origin as the live server. It shows the button only on a device that has opened `?server=local` once. Clearing the site's data hides it again.
- A valid `?proxy=` wins over both and hides the button.
- Automatic login and telemetry run only against the local server, and never in a production build. A dev page logs in with account `1` and password `1` at each start. `?autologin=0` shows the login form instead.
- The live bridge has to allow the origin of your dev page (`WS_ALLOWED_ORIGINS`), and no site password may block it. Otherwise open the hosted page itself.

To offer a second server with another profile on the login screen, set `VITE_SECOND_SERVER="Name|profile|port"`. Its bridge runs on the page's own host.

## Try it without a server or game files

The test server (`proxy/mockOtServer.ts`) has a small world with one character. The placeholder set draws everything in plain colours.

```sh
npm run assets:placeholder -- ../otclient-placeholder                # any folder outside a git repository
MOCK_PROTOCOL=860 MOCK_GROUND_ID=100 npx tsx proxy/mockOtServer.ts   # prints an RSA modulus, 0x...
```

In a second terminal, start the bridge:

```sh
WS_HOST=127.0.0.1 npm run proxy
```

In a third one, start the client with the modulus that the test server printed:

```sh
VITE_CLIENT_VERSION=860 OTCLIENT_ASSETS_860=../otclient-placeholder VITE_RSA_MODULUS=0x... npm run dev
```

Open <http://localhost:5173/jamera.html>. It enters the world by itself.

The test server uses the ports 7171 and 7172. If a real server uses them, set `OT_LOGIN_PORT` and `OT_GAME_PORT` to other ports, for the test server and the bridge alike.

| Setting | What it does |
| --- | --- |
| `MOCK_PROTOCOL=860` | Speaks 8.60 instead of 7.6 |
| `MOCK_RSA_KEY_FILE` | A private key (JWK) to use instead of a new one at each start. Never commit one. |
| `MOCK_GROUND_ID` | The item id of the floor, by default 102. In the placeholder set, 100 is a floor and 102 is not, and the map stays black. |
| `MOCK_GROUND_STRIP=1` | Alternates grass with faster road, for the generated test assets of the browser tests. The ground ids 100, 101 and 105 have speed 100, all others 150. The character has speed 220. |
| `MOCK_PRECISE_WALK_DEADLINES=1` | A queued step runs exactly at its time and stop-walk cancels it, as on a current Jamera. Otherwise steps keep the older minimum of 50 ms. |
| `MOCK_INSTANT_STEPS=1` | Confirms each step at once |

## Diagnostics

Dev builds write diagnostics to the browser console. `VITE_DEBUG_LOGS=0 npm run dev` turns them off. In code, use `debugConsole?.warn(...)` from `src/lib/debugConsole.ts`.

To try changes on a real device with a checklist in the game: [playtest.md](playtest.md).

## Checks on a pull request

`main` requires both `check` and `smoke`.

- `check` requires the dependency audit in `same` (high and critical findings), `quality` (public files, lint, build, proxy types and unit tests) and all six browser parts.
- `smoke` checks both TV resolutions in Chromium 79. The TV workflow also runs the layout catalogue.

On a pull request, each workflow can reuse its own full pass for the same Git tree. The audit always runs. TV reuse requires both the smoke test and the layout catalogue to have passed.

On a draft with no previous pass, only the audit and `quality` run. Both required checks report failure. Mark the pull request ready for review to start the full run.

A newer run replaces the previous one for the same pull request or branch. The latest push to `main` always gets the full run.

### Dependency audit

The same audit runs every day on `main` and opens or updates an issue when it fails.

1. Open the linked run and find the package, or an error of the registry.
2. Repeat it with `npm ci` and `npm run audit:ci`. `npm explain <package>` shows which direct dependency brings it in.
3. Test the smallest upgrade that fixes it.

Without a fixed release, write the advisory, how the package is used here and any workaround into the issue. Look for a way to remove or replace the package. Keep the issue open until the audit passes.

## Music

The tracks in `public/audio/` are CC0 1.0 pieces from OpenGameArt, two for each mood, as 128 kbps stereo MP3 at about −21 LUFS, so that no mood is louder than another. To add one, put the MP3 there and list it in `music.json` under town, wilderness or dungeon, with credit, author, source, licence and download date. It must be free to redistribute. Never add the official Tibia soundtrack.

`worlds` in `music.json` maps the world name of the character list, in lower case, to a file with zones. Jamera calls itself `Tibia World`. Its zones reach 24 tiles out from each temple, which is only an approximation (server map at revision `4a0be916`). Below ground, dungeon music plays unless a zone includes that floor.

## Pictures of the spells

Where they come from and how to add one: [spell-pictures.md](spell-pictures.md).
