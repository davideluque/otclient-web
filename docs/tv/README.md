# Playing the hosted client on webOS

Already set up? Follow the three steps in the [quick start](QUICK_START.md).

The host serves dist-tv over HTTP and bridges game traffic to the OT server. The installed app is a small launcher. Keep the host running while playing. Use the hardware checklist for first-time Developer Mode setup, assets, pairing, diagnostics and the first login. [Hardware checklist](TOMORROW.md)

After setup, run `npm run tv:deploy` from the checkout. This builds the client, checks compatibility, packages the shell, installs it, starts both host services and launches the app. Keep that terminal open. On subsequent days, `npm run tv:serve` serves the last build with the same proxy. Open OTClient from the TV home screen. Rebuild client-only updates with `npm run tv:build` and reopen the app.

| Command | Purpose |
| --- | --- |
| `npm run tv:play` | Update, build, start the OT server if needed and serve, in one rerunnable command. See the [quick start](QUICK_START.md). |
| `npm run play` | The same, but to play in this computer's browser: nothing opens on the TV, and nothing listens outside this computer. See [Play in a browser](QUICK_START.md#play-in-a-browser). |
| `npm run tv:build` / `npm run tv:check` | Build the TV distribution, or repeat its syntax, API and CSS checks. |
| `npm run tv:package` | Make the IPK under .webos-build using the global LG CLI. It is address-free unless `TV_ORIGIN` is set (see [Live and local server](#live-and-local-server)). |
| `npm run tv:install` | Install the last IPK on the configured CLI device. |
| `npm run tv:launch -- --live` / `-- --local` | Close the app if it is open, then open the hosted server or this computer's server for this launch. Without either, it opens `TV_ORIGIN` when set, else this computer. |
| `npm run tv:launch -- --diagnostics --logs` | Launch diagnostics with the configured host and proxy. Choose Open game to continue with opt-in logs. |
| `npm run tv:launch -- --metrics` | Show the FPS and timing readout for this launch. Without the flag, the TV uses its saved Show FPS and ping choice, also when the app was still open from a `--metrics` launch. A new device starts with the readout hidden. |
| `npm run tv:launch -- --playtest` | Open the game with the playtest checklist. See [docs/playtest.md](../playtest.md). |
| `npm run tv:inspect` | Open LG's remote web inspector for the running app. |
| `npm run tv:smoke` | Rebuild and test both TV resolutions with generated mock assets, a fake controller and software WebGL. |

## Live and local server

Set these in the git-ignored `.env.tv.local`, then run `npm run tv:package && npm run tv:install` once:

| Set | OTClient on the TV |
| --- | --- |
| `TV_ORIGIN` | Opens the live server at once. |
| `TV_ORIGIN` and `HOST_IP` | Shows **Live server** and **Local server**, and opens the marked one after two seconds. The first time that is Live. |
| `HOST_IP` only | Opens this computer after the first `npm run tv:launch`, as before. |

Choose with the D-pad or left stick and any other button, or with the remote's arrows and OK. Moving, or pressing Back, stops the countdown. The app remembers the server you choose. If a server does not answer, both buttons stay on screen.

The switch is in the launcher because an https page cannot open an unencrypted connection to a computer at home. `tv:launch -- --live` or `-- --local` chooses from the computer for that launch and does not change what the TV remembers. `tv:play` and `tv:deploy` always open this computer's server, because they serve it.

**A site behind a password.** The TV cannot type into the browser's password prompt. If the site offers `https://game.example/enter/<secret>`, put the secret in `TV_ENTER_KEY` before packaging. The app opens that address for the live https site only. It never sends the key to the local server, stores it separately or shows it.

> With `TV_ENTER_KEY` set, the installed app and the `.ipk` file under `.webos-build` contain the secret. Anyone with the file, or with Developer Mode access to the TV, can read it. Do not share them. To revoke access, change the secret on the server, then package and install again.

The key opens the game page only. `tv:launch -- --live --diagnostics` opens the diagnostics page directly, so it works on such a site only after the app has opened the game once.

## Play without the Mac

The launcher also opens a game hosted on a server over HTTPS, so the computer can stay off.

1. Host the TV build and the proxy on the server behind nginx with HTTPS. The proxy must be reachable at `wss://<site>/ws`. See [hosting](../hosting.md).
2. Check the certificate from the TV first. Open `https://<site>/play.html` in the TV's web browser. If it warns about the certificate, the app cannot connect either. webOS builds on Chromium 79 may lack Let's Encrypt's ISRG Root X1. Update the TV firmware, or use a certificate from a CA the TV already trusts, for example ZeroSSL (Sectigo) through acme.sh.
3. With the TV in Developer Mode, package and install once with the site baked in:

   ```sh
   TV_ORIGIN=https://<site> npm run tv:package && npm run tv:install
   ```

From then on, open OTClient from TV Home. The app goes to `https://<site>/play.html` with `proxy=wss://<site>/ws`. Set `TV_PROXY_PATH=/other` or `TV_PROXY_PORT=8443` while packaging if the proxy is elsewhere on the same host. `TV_ORIGIN=https://<site> npm run tv:launch` launches the hosted game without repackaging. `npm run tv:launch -- --local` from the Mac opens the Mac's game for that launch only. Pad profiles and saved logins belong to the origin, so they start empty on the hosted site.


Press and release a button once to make the browser expose the pad. D-pad or left stick moves one cardinal direction. ✕ ○ □ △ R1 cast the visible incantations. Hold L1, L2 or both for the other three layers, with R2 as well. Pull R2 or tap L3 to cycle living monsters, nearest first. R3 uses what is near. Hold L3 for 450 ms to clear the attack. Options opens the game menu and closes it again from any depth. Create opens the chat, hold it for the quick phrases; L1 + Create lists the controls.

Choose **Hotkeys** to assign or clear any slot. Changes take effect immediately. **Hotkeys → Fix a wrong button → Calibrate controller** learns the raw inputs one at a time and stores the profile by device ID. Follow the neutral and release prompts. An unknown mapping opens calibration on first connection. Every game session displays the active layer and cooling spells in the controller HUD.

In a menu the D-pad moves focus, ✕ selects, and ○ or remote Back closes the top surface. Activate a login field to use the controller text-entry grid. The password grid includes printable ASCII, Shift, Delete and Done. Choose Done to return to the form. Saving the account is optional. The TV distribution separately offers plain-text password storage. Clear its checkbox to erase the saved value. Pad profiles, spells and credentials belong to the hosted origin, so changing the host address or port changes which settings are visible.

On a fresh Linux test host, install Playwright’s software-browser prerequisites with `npx playwright install --with-deps --only-shell chromium` before running the smoke suite.

## Host notes from the first hardware session

- Any Node manager works. With asdf, run commands with `ASDF_NODEJS_VERSION` set to an installed Node 24.
- Run `npx playwright install --only-shell chromium` once before `npm run tv:smoke` on a new machine.
- After standby the app asks the game connection at once: on 8.60 a dead one is found out in about 4 seconds, on 7.6 in up to 12. Then it reconnects by itself (see [CONTROLS](CONTROLS.md)). On 8.60 it also notices a silent network loss after about 15 seconds, because that server pings every five. 7.6 servers wait for the connection to close.
- On macOS with the firewall on, Node must accept incoming connections, or the TV's requests to the HTTP and WS ports are silently dropped in stealth mode. Remove the exception after the session if you do not want it permanent.
- After `npm run tv:build`, close and relaunch the app with `ares-launch -d "$TV_DEVICE" --close org.otclient.tv` and `npm run tv:launch`. If the app stays in the background, open OTClient from TV Home.
- `npm run tv:serve` already runs the proxy. Do not start `npm run proxy` or `proxy:jamera` alongside it, since both use the WS port.
- `npm run tv:inspect` opens LG's inspector. Without `--open`, `ares-inspect` prints a local DevTools endpoint that also accepts CPU profiling over the DevTools protocol.

## Desktop development

Run `npm run dev` and the proxy, connect the pad to the computer and open `/play.html?gamepad=1&autologin=0` on localhost. Use `?tv=1` for TV layout and `?tv=0` to override Web0S user-agent detection. Password storage is offered only in the TV build.

Use the [controller guide](CONTROLS.md) for the in-game controls. [TOMORROW.md](TOMORROW.md) has the hardware checklist, and [PERF.md](PERF.md) records desktop stress measurements.

## Limits

Hold Create for phrases and free text, and the right stick to scroll full chat. Inventory management, targeted runes and world interactions still require a pointer. The D-pad and the left stick walk in four directions; hold L2 and tilt the right stick, or hold two D-pad directions, to walk diagonally. Ctrl + arrow turns in place on a keyboard. Push the right stick to turn in place; while walking it chooses where you face when you stop. The binding editor lists spell incantations, including spells that conjure items. Actual availability depends on character vocation, learned spells, mana and the server. The system owns PS. A missing device report means hardware verification is still pending.

The baseline uses one mock atlas page. The real asset set, CPU/GPU memory, Bluetooth mapping and sustained frame rate require measurement on the TV before changing resolution or atlas allocation. Developer Mode expires on the TV's own countdown. Open Developer Mode and extend the session before it expires. If the app was removed, enable Dev Mode again, verify the CLI key, and run the deployment command again.

## Chromium 79 in CI

**TV Chromium 79** covers all paths. Pull requests targeting `main` reuse a result only when both the smoke test and the layout catalogue passed for the same Git tree. Without that result, **smoke** fails on drafts and TV tests wait until the pull request is ready for review. Both tests run on the latest push to `main` and on manual runs.

Open a full run in GitHub Actions and download **chromium79-evidence** for the 720p and 1080p screenshots and browser, preview and mock-server logs. **desktop-chromium-tv-layout** contains the layout screenshots from modern Chromium. Both jobs use the mock server. Physical TV and controller checks are tracked in the hardware-session issue.

Branch protection on `main` requires both **check** and **smoke**.
