# First hardware session

1. **Prepare the host.** Run the commands below. Install Node 24 using the repository's .nvmrc. The CLI must expose ares-package, ares-setup-device, ares-novacom, ares-install, ares-launch and ares-inspect. If a command is missing, save its name and the output of node -v and npm -v.

   ```sh
   git clone --branch feature/tv-gamepad https://github.com/davideluque/otclient-web.git
   cd otclient-web
   nvm install
   npm ci
   npm install --global @webos-tools/cli@3.2.6
   cp .env.tv.example .env.tv.local
   ```

2. **Supply the game assets and network settings.** Place your own Tibia.dat, Tibia.spr and items.otb in public/assets/760/. Run `ls -lh public/assets/760/{Tibia.dat,Tibia.spr,items.otb}`. Expect three nonempty files. Edit .env.tv.local and fill in TV_IP, HOST_IP and OT_HOST. Keep TV_PORT and WS_PORT unless those ports are in use. Set both OT ports to 7171 for a single-port Jamera deployment. Otherwise use the server's actual login and game ports. Start that server. Allow the TV to reach the HTTP and WS ports over your trusted LAN.

3. **Enable the TV developer session.** On the TV install Developer Mode from LG's app store, sign in with your LG developer account, enable Dev Mode, follow the restart prompt, reopen Developer Mode, and enable Key Server. Keep the passphrase on the TV screen. If Dev Mode is off after restarting, complete that step before proceeding.

4. **Pair the CLI.** In the repository terminal run the commands below. Enter the displayed passphrase only at the CLI prompt. The final listing should include the CLI device alias. For a pre-existing alias with a changed address, use `--modify` in place of `--add`. If SSH fails, verify the screen's address, Key Server, session time and TCP 9922. Send the CLI error with the passphrase and addresses removed.

   ```sh
   . ./.env.tv.local
   ares-setup-device --add "$TV_DEVICE" --info "host=$TV_IP" --info "port=9922" --info "username=prisoner"
   ares-novacom --device "$TV_DEVICE" --getkey
   ares-setup-device --list
   ```

5. **Build, install and run diagnostics.** Run `npm run tv:deploy -- --diagnostics --logs`. Leave the terminal running. The TV should show Device diagnostics. If it says it cannot reach the host, open `http://<HOST_IP>:<TV_PORT>/jamera.html` on another device on the same LAN, check HOST_IP, the HTTP port and firewall, then select Retry. If the home screen opens an already-running game instead, open a second terminal in the checkout, run `. ./.env.tv.local`, then `ares-launch -d "$TV_DEVICE" -c org.otclient.tv` and `npm run tv:launch -- --diagnostics --logs`.

6. **Exercise the hardware.** Press and release each face and shoulder button, both stick clicks, Options and Create. Move the D-pad in all four directions. Push both sticks to every extreme. Press remote Back once. Release both sticks and triggers, wait half a second, then use remote OK on Save report to capture their resting values. Wait at least five seconds. Expect a live pad ID and changing values plus “Report saved on host.” Run `cat docs/tv/device-report.json` on the host. Verify dimensions, WebGL renderer and maximum texture size, round-trip milliseconds, five-second rAF reading, input extrema and key codes. The diagnostic rAF reading measures an idle page. Save the report for comparison. If saving fails, check the WS port, exact origin and host console.

7. **Choose the observed branch.** A standard pad goes straight to play. A pad with an empty mapping goes through calibration. If Bluetooth produces no pad entry after a button press, connect via USB-C and repeat step 6. If only keys appear, stop before step 8. Save the file and identify the codes for each physical control, including controls that emit nothing. This build implements standard mapping and calibration through the Gamepad API. A key-only mapping requires those observations. If neither API nor keys produce input, stop here and share the report. In diagnostics, padChanges entries are [milliseconds, pad index, button or axis, control index, value, nearest key]. A null key means no keydown within 100 ms. deltaMs is key time minus pad sample time. Use ?padKeyMs=80 as the starting window. Compare controls[index].axisSamples first and resting values, and check features for performanceMemory, flexGap, moduleScript and dynamicImport. A possible later fallback is a phone or laptop input relay. It has not been built.

8. **Log in and render.** Choose Open game in diagnostics. On a first launch, press and release a button. If the browser first exposed the pad after release, press again. With multiple pads present the most recently pressed one takes control. If prompted, leave sticks neutral for two seconds, press each requested control fully, then release it. Watch the step count and raw input readout. Choose Skip for an unavailable control. After 15 seconds the wizard offers Skip again. Finish can save a partial profile once ✕, ○, Options and all four directions on either input are assigned. Highlight Account and Password with the D-pad before selecting either. Check that LG’s native keyboard stays closed while the ring moves. Press ✕ to open the grid and try Done and Cancel. Click a highlighted field with the Magic Remote and check that native typing works. Enter characters on the grid and choose Done. If LG opens a second keyboard, record exactly which step raised it. Account and password storage are independent opt-ins. Select Log in, then your character. Expect a visible world, health HUD and controller HUD. For the FPS and timing readout, relaunch with `npm run tv:launch -- --metrics` or turn on Settings → Show metrics. A startup exception or rejected promise should show a rust-coloured banner with the error message, even when logs are off. With --logs, collect the message, stack and generated file location from docs/tv/device-events.jsonl. Keep dist-tv and its .map files from that build. If Pixi fails, stop and collect the exact error and stack via `npm run tv:inspect`, the device report and any docs/tv/device-events.jsonl. Record whether WebGL1 and WebGL2 were available. A missing API can warrant a compatibility patch. An unsupported GL driver or shader requires a separate rendering decision.

   If a profile gives wrong inputs, press the remote’s green colour key to open Controller recovery. Use arrows and OK to choose Recalibrate, Use standard mapping, Forget this controller, or Continue without controller. For a launch-time reset run `npm run tv:launch -- --reset-pad` with the host serving, or `npm run tv:deploy -- --reset-pad` from a stopped host. The game consumes the flag once, clearing only controller profiles.

   Let the pad sleep once in game. Choose Continue without controller using OK, or wake the pad and press a button. The notice should close. After a dropped game connection, Retry or remote Back should return to login even if the pad is asleep.

   Battle, Skills, Inventory and open containers are view-only with the controller. Walking and casting continue with these panes visible. Select Battle, Skills or Inventory again to hide it, or choose Close containers.

   Open Settings for Fight stance, Chase opponent and Secure mode. With Battle visible, check the whole first row and read all six HUD incantations from the sofa at 720p.

9. **Test play and recovery.** Walk with D-pad and left stick. Open Options → Controller spells, assign an incantation your character knows (spells needing an additional spoken argument are disabled), close with ○, and cast. Repeat while held is off for every slot initially. To try it, select one slot in Controller spells, toggle Repeat while held, then cast and release. Expect repeat casts only as its cooldown allows. Hold L1, L2 and both to check all layers. Before targeting a monster, run `rg -n 'idRange\(' '<deployed Jamera source>/source 7.6/'{player,monster,npc}.h` against the source of the running server. Expect 0x10000000, 0x40000000 and 0x80000000 respectively. For an unknown build, obtain the allocator from its operator before testing targeting. Once verified, tap L3 near known monsters, then hold L3 to stop. Turn on R3 picks the target in Settings → Controller to try the R3 select / L3 stop layout. Check all four edges from the sofa. Open and close a pane using remote Back, disconnect the controller during a walk, then wake it and press a button. The disconnect notice should disappear automatically. Press Ctrl-C in the deployment terminal, run `npm run tv:serve`, select Retry on the TV, and log in again. If an input fires twice, record the physical button, page, action and diagnostic key code.

   In Settings, adjust **TV text size** (1 through 3). Press ✕ on a slider, adjust with left/right, then press ✕ again to resume navigation. Check it at your normal seating distance and after relaunch. Open Settings with metrics enabled, check that its first row is visible, and check that recent speech clears the minimap. The footer identifies navigation, select and Back while a modal is open.

   Try **L1 + Create** near an NPC. Select **hi**, compose a phrase in the grid, or select **Full chat** and scroll history with the right stick.

   Open **Controller input tester** from Settings → Controller, or after recovery calibration. Inspect every button and both sticks. Hold Options and press ○ to close, or use the remote. Compare the revision and UTC build time at the foot of the game menu with diagnostics and forwarded events before reporting a discrepancy.

10. **Resume and restart.** While in game, put the TV into standby and wake it. Expect **Checking game connection…** to clear when the host and live socket answer. Restart the host while the TV sleeps, resume, and allow twelve seconds for an idle connection. Use **Retry** to return to login. If the TV OS killed the app, the launcher probes the host again. Record which screen appeared and how long it took.

11. **Record the baseline and reopen from Home.** Note resolution, scene, FPS, repaint, step latency, JS heap and atlas page count/bytes after one minute of movement with the real assets. A missing performance.memory reading is reported as unavailable. Close the app, launch it from TV Home, log in and repeat a walk and a cast without another device. Keep the host serving. To compare 1080p, stop the host, set `TV_RESOLUTION=1920x1080` in .env.tv.local, run `npm run tv:deploy` again and repeat the same route with metrics on. Restore `TV_RESOLUTION=1280x720` and redeploy to return to the default. For routine deployment use `npm run tv:deploy`. After a Developer Mode expiry enable it again and reinstall using the same command.

The [controller guide](CONTROLS.md) lists every game binding, menu and recovery shortcut. For repeatable 4× and 6× desktop CPU samples, see [the stress measurements](PERF.md).

## Verification status

| Capability | Verified by tests here | Verified in real Chromium 79 on x64 CI | On the TV, 2026-11-28 ([session notes](HARDWARE-SESSION.md)) |
| --- | --- | --- | --- |
| Production bundle | ES2019 parse of emitted JS and inline scripts, ES2017 diagnostic script, real replacement APIs removed in smoke, CSS declaration gate | Parsed and booted the production page and rendered the mock world with SwiftShader at both resolutions | **Verified:** Chrome/79.0.3945.79 loaded the modules, WebGL 1 and 2 on Mali-G31. Needed resolution 1 because the TV reports DPR 3. |
| Input | Mapping, nonstandard profile, raw hats/triggers, neutral/release, repeated focus, disconnect and layer transitions in Vitest | Simulated standard pad with fresh per-frame snapshots. No physical device or nonstandard calibration | **Verified:** Bluetooth DualSense with standard mapping, all positions standard, no pad-originated key events. USB-C not tried. |
| Play loop | Headless desktop Chromium 159.0.8154.6 with SwiftShader, controller-only account/password entry, character select, mock-server walk, cast, monster cycle, binding editor and retry | Controller text entry, character selection, server-confirmed walk, cast, monster-only cycling, menu Back and return to login | **Verified:** controller login, walk, cast, R3/L3, menus on the mock and the real Jamera server with real assets. Walking hitches on each step remain. |
| TV layout and isolation | In-game computed insets measured 64 × 36 px at 720p and 96 × 54 px at 1080p. The touch joystick, touch spell bar and chat launcher were hidden at both sizes. Both flags off exercised through login and game in dev and built output. Password-saving prompt absent from default dist. | In-world screenshots at both sizes and absence of development globals. Full geometry catalogue runs separately in modern Chromium | **Verified:** text size 2 legible from the sofa. Pending: all four overscan edges, stored options after a cold launch. |
| Calibration and recovery | Simulated changed trigger rests, hat and split axes, skipped controls, late input from a second pad. Browser tests exercise green-key recovery, scoped launch reset, keyboard walk, Enter, Back and sleeping-pad notices. | Closed-game retry via simulated pad. Calibration, profile reset and green-key recovery still use desktop tests | **Verified:** pad ID, resting values, warm relaunch and launch from Home. Calibration not needed. Pending: green key, cold launch after standby. |
| Startup errors | Browser tests inject an exception and a rejection, inspect the banner, forwarded message and truncated stack. The TV build emits source maps. | Outside the legacy smoke flow | Pending. No startup failure occurred. The remote inspector connected and profiled the running page. |
| Controller layout and input | Passive-pane walking, duplicate activation, idle modal scan counter, input focus and combat Settings exercised with a simulated controller. Computed HUD size and battle/minimap rectangles checked at both resolutions. | Base, L1 and L2 HUD updates, idle modal scan counter and menu Back | **Verified:** HUD readable. The first hardware session saw LG's keyboard open on field focus. Recheck the new D-pad focus target on this build; ✕ opens the controller grid. Options now toggles the menu. |
| Spell choices and held buttons | Server spell definitions checked against the local checkout. Editor tests cover unavailable arguments and opt-in persistence. Mapping tests cover release, layer changes and reconnect. Browser checks multiple mock echoes with repeat enabled. | Outside the legacy smoke flow | **Verified:** editor assignment and L1 cast. Pending: real character spell availability, repeat while held. |
| Duplicate-key measurements | The saved mock report includes a matched key, first and resting axis readings, real flex-gap layout, heap availability and module load results. | Outside the legacy smoke flow | **Verified:** LG engine features and Bluetooth axis values. Pending: USB, remote and pad duplicate timing (no duplicates seen). |
| Phrases, input tester and lifecycle | Mock speech echoes, saved phrases, live normalised controls, build stamp, healthy and silent resume checks | Outside the legacy smoke flow | **Verified:** phrases (said hi on the mock) and input tester. Pending: NPC conversation, standby, host restart. |
| Diagnostics and deployment | Report POST, round trip, timestamped controls, opt-in log, unreachable-host Retry, cold launch in desktop Chromium, both IPK resolutions packaged with CLI 3.2.6 | Outside the legacy smoke flow | **Verified:** key exchange, IPK install and launch, report saving. Pending: remote Back, Developer Mode renewal. |

The local gates passed 1,009 unit cases, 16 development browser cases and 18 production TV cases. Each TV commit also passed lint, the default build and proxy typecheck.

The first successful x64 run used HeadlessChrome/79.0.3945.0. Both sizes completed the production play loop on SwiftShader. The artifact includes the world screenshots and browser, proxy, mock and preview logs. The ARM64 host runs the current desktop Chromium suite. The first session on the physical TV with real assets is recorded in [HARDWARE-SESSION.md](HARDWARE-SESSION.md). [Chromium 79 evidence](https://github.com/davideluque/otclient-web/actions/runs/46156786424)

The layout workflow saves 32 desktop screenshots at each resolution, including server-opened windows, a sleeping pad, loss of the game connection and a startup exception. Run `gh run list --workflow tv-chromium79.yml --branch feature/tv-gamepad`, then `gh run download <run-id> -n desktop-chromium-tv-layout` for the catalogue or use `-n chromium79-evidence` for the real legacy run. [Screen catalogue runs](https://github.com/davideluque/otclient-web/actions/workflows/tv-chromium79.yml?query=branch%3Afeature%2Ftv-gamepad)

### Mock memory floor in real Chromium 79

| Viewport | JS heap bytes | Retained CPU atlas | Sampled FPS / last repaint |
| --- | ---: | --- | --- |
| 1280 × 720 | 29,400,000 | 1 × 2048² RGBA (16 MiB) | fps 31 / repaint 3ms |
| 1920 × 1080 | 27,600,000 | 1 × 2048² RGBA (16 MiB) | fps 12 / repaint 2ms |

These readings come from the first successful x64 run, after a confirmed step and a world repaint using generated fixtures. JS heap is the browser's reported value. GPU textures and driver allocations are additional. Software WebGL and an unthrottled cloud CPU produced these FPS samples. They cannot predict the K7LP frame rate. On the TV compare the Settings metrics with the real atlas loaded.

## Optional Chromium 79 check on x64 or Rosetta

Use a separate directory for Puppeteer 2 and an actual Chromium 79 executable. Run Node 24 for this repository and the driver. In three terminals in the checkout run `npm exec -- tsx proxy/mockOtServer.ts`, `WS_ALLOWED_ORIGINS=http://127.0.0.1:8180 npm run proxy`, and `npm run tv:build && npm exec -- vite preview --config vite.tv.config.ts --host 127.0.0.1 --port 8180 --strictPort`. Stop the normal TV host first and use the default mock ports in these terminals. Then run the driver below. It intercepts assets, provides a fake pad, runs both resolutions and prints MOCK_BASELINE. CI uses a pinned Ubuntu 20.04 userspace on x64. The first Ubuntu 22.04 host run crashed in the display compositor before opening the play page. If a local run fails, save its stderr, screenshot and exception, then compare the CI artifact for the same revision.

```sh
# In the separate tools directory, install the driver once if needed:
# PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true npm install --prefix "<tools directory>" puppeteer@2.0.0
PUPPETEER_2_DIR="<directory containing node_modules/puppeteer>" \
  node scripts/chromium79-smoke.mjs "<path to Chromium 79 executable>" \
  'http://127.0.0.1:8180/jamera.html?tv=1&metrics=1&proxy=ws://127.0.0.1:8090'
```
