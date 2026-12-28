# OTClient Web

OTClient Web is a client for Open Tibia servers that runs in a web browser. Tibia is an online role-playing game. Open Tibia servers are game servers for it that people run themselves.

The client is generic and custom. It is not made for one server or one device, and it is adapted for different client versions. It tries to simplify the existing Tibia client, and to make it playable in phone browsers and desktop browsers, with a touchscreen, a keyboard or a controller.

To play, you need a server, an account on it, and your own game files. None of them come with this repository. This is a hobby project and not connected with CipSoft, the makers of Tibia.

## Where you can play

| Device | You play with | What was tried |
| --- | --- | --- |
| Computer | [Mouse and keyboard](docs/touch-mouse-keyboard.md), or a [controller](docs/play-with-a-controller.md) | Real servers, in desktop browsers. Tried on a Mac. |
| Phone | [Touchscreen](docs/touch-mouse-keyboard.md) | Real servers, with a simulated phone screen. **Not yet confirmed on a real phone.** |
| LG TV | [Controller](docs/tv/CONTROLS.md) | Tried on a real LG TV. [Setup](docs/tv/README.md) needs LG's Developer Mode. |

## Versions and servers

One setting, the **profile**, chooses the version. What is special about one version or server stays in its profile.

| Profile | For | Tried on a real server |
| --- | --- | --- |
| `761` (default) | Jamera, a 7.6 server | Yes |
| `760` | Other 7.6 servers | No, only automatic tests |
| `860` | 8.60, with TFS 1.8 Downgrade | Yes |
| `860-canary` | Canary | Yes, but only an adapted copy |

The page expects a server that starts a clicked way at once. Older 7.6 servers wait one step first, so a quick second click can end one tile beside the goal there.

Canary is a server for recent Tibia versions that can also accept 8.60 clients. This client uses that 8.60 connection.

## Start it

You need [Node.js](https://nodejs.org) 24.15 or a newer 24.x, on Linux or macOS. Windows was not tried.

The shortest way needs no server and no game files: do step 1, then start the [test server with plain drawings](docs/development.md#try-it-without-a-server-or-game-files).

1. Get the code:

   ```sh
   git clone https://github.com/davideluque/otclient-web.git
   cd otclient-web
   npm ci
   ```

2. Copy your `Tibia.dat`, `Tibia.spr` and `items.otb` into `public/assets/760/`. For 8.60 and Canary, [convert your files](docs/assets-860.md) instead.

3. Start the [bridge](docs/development.md#the-bridge) to your server, with its address and ports:

   ```sh
   WS_HOST=127.0.0.1 OT_HOST=127.0.0.1 OT_LOGIN_PORT=7171 OT_GAME_PORT=7172 npm run proxy
   ```

4. In a second terminal, start the client:

   ```sh
   npm run dev
   ```

5. Open <http://localhost:5173/play.html?autologin=0> and log in.

## How it is built

With TypeScript, PixiJS and Vite.

| Folder | What is in it |
| --- | --- |
| `src/lib/` | The client: map, chat, controls, windows |
| `src/lib/net/` | The connection to the server, one folder for each version |
| `proxy/` | The bridge and the test server |
| `public/` | Music, and your 7.6 files |
| `platforms/` | LG TV app, hosting files |
| `scripts/` | Tools and browser tests |
| `docs/` | [Development](docs/development.md), [status and plans](docs/STATUS.md), [hosting](docs/hosting.md), [security](docs/security.md), [playtesting](docs/playtest.md) |

## Contributing and license

Issues and pull requests are welcome. Run `npm run lint`, `npm test` and `npm run build` first. Never add game files, passwords or server addresses.

The code has the [MIT license](LICENSE).
