# Play on the TV: quick start

For a host and TV that are already set up. First-time setup (Developer Mode, pairing, `.env.tv.local`, assets) is in the [hardware checklist](TOMORROW.md) and the [TV README](README.md).

## macOS firewall (once per Node version)

With the macOS application firewall on, the TV cannot reach the host until Node may accept incoming connections. Allow the Node that the `otclient-web` checkout uses, from the folder that contains it:

```sh
NODE_BIN="$(cd otclient-web && node -p process.execPath)"
sudo /usr/libexec/ApplicationFirewall/socketfilterfw --add "$NODE_BIN"
sudo /usr/libexec/ApplicationFirewall/socketfilterfw --unblockapp "$NODE_BIN"
```

Repeat this after switching to a new Node version, and remove the old version's entry with `--remove`. The allowance applies to every Node program run with that binary, on any network. Away from a trusted home network, turn on *Block all incoming connections* in System Settings → Network → Firewall → Options.

**Or let `tv:play` handle it:** set `TV_FIREWALL_TOGGLE=1` in `otclient-web/.env.tv.local`. When `tv:play` starts the host it allows Node through the firewall, and when you stop it with Ctrl-C it blocks Node again. Both steps use `sudo` and may ask for your password. If the terminal is closed instead of stopped with Ctrl-C, Node stays allowed until a later run is stopped normally.

## One command

```sh
(cd otclient-web && npm run tv:play)
```

Run it from the folder that contains the `otclient-web` checkout, like the steps below.

This does steps 1 to 3 below and is safe to run again at any time:

- Stops with the program and process ID if another program holds the TV host ports, and tells you to close it.
- Pulls main when the checkout is a clean `main`. On another branch or with local changes it builds what you have.
- Runs `npm ci` only when `package-lock.json` changed, then builds the TV version.
- Starts the game server with `docker compose up -d` in `OT_COMPOSE_DIR` (set it in `.env.tv.local`) when the server is not answering, and asks you to start Docker Desktop if Docker is not running.
- Warns when the macOS firewall would block the TV, or with `TV_FIREWALL_TOGGLE=1` allows Node only while the host runs (see above).
- Starts the TV host and keeps running until Ctrl-C. If the host is already running, it only rebuilds.
- Opens the game on the TV once the host answers, restarting it if it was open so it loads the new build. Launch options pass through, e.g. `npm run tv:play -- --playtest --metrics`; run it again to change them, since an app that stays open keeps its old options. `--no-launch` skips this. If the TV is off or Developer Mode has expired, it warns and keeps serving.

## Play in a browser

```sh
(cd otclient-web && npm run play)
```

The same command for this computer's browser, for example with the computer on the TV by cable. It uses the same `.env.tv.local` and SSH tunnel, needs neither the TV nor `HOST_IP`, and leaves the firewall alone, because only this computer can reach the page.

- It opens **http://localhost:8180**. With a second server (`OT2_HOST`, below) that is the one you play on.
- On the login page, open the cog and choose **Interface size → Large** if you sit far away. **Full screen** is next to it. The size is remembered.
- Use Chrome or Edge: there, one press of Escape does not end full screen.
- While `tv:play` runs you can open the same address as well.
- `npm run play -- --no-launch` only prints the address.

How to play with the controller: [Play with a controller](../play-with-a-controller.md).

## Choose between two servers

`tv:play` can offer a second game server on the login screen, for example Canary next to the current one. Add its address to `otclient-web/.env.tv.local`:

```sh
OT2_HOST=127.0.0.1
```

Then run `npm run tv:play` as always. On the login screen, go down to **Server** and press ✕ to change it. The TV remembers the choice, and each server keeps its own saved login. If one of the two servers is off, `tv:play` says so and you can play on the other.

### Servers on another machine

`tv:play` opens the SSH tunnel to them itself. Name the machine the way you name it for `ssh`: a host of your `~/.ssh/config`, or `user@machine`.

```sh
TV_SSH_HOST=
```

A server behind the tunnel has the address `127.0.0.1` (`OT_HOST`, `OT2_HOST`), because the tunnel ends on this computer. One tunnel carries the ports of both servers.

- It opens right at the start, before the build, so a key with Touch ID asks while you are still at the computer.
- Ports that are open already, for example by a tunnel of your own, are used as they are.
- If the connection drops, `tv:play` opens it again. The key may then ask again on this computer.
- Ctrl-C closes the tunnel with the rest.
- The ports open on this computer only. Other devices in your network cannot use them.
- With `OT_COMPOSE_DIR` the first server runs in Docker on this computer, so the tunnel leaves its ports alone. Leave it empty when both servers are on the other machine.

Connect once with plain `ssh` first, so the machine is known and you see that your key works. Keep the name of the machine in `.env.tv.local` only; git ignores that file.

The Mac's firewall must let the TV reach port 8095 as well; `TV_FIREWALL_TOGGLE=1` does that. Other values (`OT2_NAME`, `OT2_PROFILE`, the ports) are in `.env.tv.example`.

## Step by step

Run each step from the folder that contains both the `otclient-web` and `jameraServer76` checkouts. The parentheses keep that folder as the working directory between steps.

### 1. Build the latest main

```sh
(cd otclient-web && git checkout main && git pull && npm ci && npm run tv:build)
```

Downloads the newest code, installs its dependencies and builds the TV version into `dist-tv/`. Use Node 24 as required by `package.json`.

### 2. Start the game server

```sh
(cd jameraServer76/docker && docker compose up -d)
```

Starts the Jamera OT server and its database in the background. If they are already running, nothing changes. After server code changes, use `(cd jameraServer76/docker && docker compose up -d --build)`.

### 3. Start the TV host

```sh
(cd otclient-web && npm run tv:serve)
```

Serves the TV build to the TV over HTTP and runs the WebSocket proxy that connects the TV to the game server. Keep this terminal open while you play, and press Ctrl-C to stop.

**On the TV:** press Home, open **Ardora** (named OTClient until you install the launcher again) and log in.

## If something does not work

| Symptom | Try |
| --- | --- |
| Ardora is missing from the TV | Developer Mode expired. Extend it in the Developer Mode app, then run `(cd otclient-web && npm run tv:deploy)` to rebuild, reinstall and launch. |
| The TV says it cannot reach the host | Check that step 3 is running. The host's LAN address may have changed: update `HOST_IP` in `otclient-web/.env.tv.local` and run `(cd otclient-web && npm run tv:deploy)`. If the address is right, check that the host's firewall allows the TV to connect to the HTTP and WebSocket ports. |
| The app opens but shows an old version | Close and reopen OTClient on the TV after step 1. No reinstall is needed. |
| Login fails | Check that step 2 is running (`(cd jameraServer76/docker && docker compose ps)`) and that `OT_HOST` and the OT ports in `otclient-web/.env.tv.local` point at it. |
