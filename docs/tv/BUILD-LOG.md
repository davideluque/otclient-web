# Integration and verification log

1. Map TV implementation to the live client. [#409](https://github.com/davideluque/otclient-web/pull/409)
2. Expand game CSS inset declarations. [#410](https://github.com/davideluque/otclient-web/pull/410)
3. Add a monster-only attack cycle. [#411](https://github.com/davideluque/otclient-web/pull/411)
4. Share spell casting and cooldowns. [#412](https://github.com/davideluque/otclient-web/pull/412)
5. Build and check the ES2019 TV distribution. [#413](https://github.com/davideluque/otclient-web/pull/413)
6. Map controller frames to layered actions. [#414](https://github.com/davideluque/otclient-web/pull/414)
7. Read standard and calibrated gamepad snapshots. [#415](https://github.com/davideluque/otclient-web/pull/415)
8. Navigate game surfaces with directional focus. [#416](https://github.com/davideluque/otclient-web/pull/416)
9. Display the current controller spell layer. [#417](https://github.com/davideluque/otclient-web/pull/417)
10. Edit controller spells and calibrate raw controls. [#418](https://github.com/davideluque/otclient-web/pull/418)
11. Play the live client through controller actions. [#419](https://github.com/davideluque/otclient-web/pull/419)
12. Adapt login and game surfaces for webOS TV. [#420](https://github.com/davideluque/otclient-web/pull/420)
13. Collect webOS device observations through the proxy. [#421](https://github.com/davideluque/otclient-web/pull/421)
14. Package and launch the hosted webOS app. [#422](https://github.com/davideluque/otclient-web/pull/422)
15. Verify compatibility and flag isolation on the TV build. [#423](https://github.com/davideluque/otclient-web/pull/423)
16. Recover login after an early WebSocket close. [#424](https://github.com/davideluque/otclient-web/pull/424)
17. Show controller activation and spell readiness. [#425](https://github.com/davideluque/otclient-web/pull/425)
18. Hardware checklist, decision record and verification inventory. [#426](https://github.com/davideluque/otclient-web/pull/426)

Each integration PR received a fresh read-only review and a local run of lint, production build, proxy typecheck, Vitest and the development Playwright suite. The production smoke suite additionally exercises the TV distribution. GitHub runs the main-branch CI on the final draft PR.

## Phase reports

| Phase | Changes and local evidence | Hardware acceptance remaining |
| --- | --- | --- |
| 0 | PLAN.md reconciles the revision, manifest, combat timer, developer hooks and test harness. | Match the local server source to the installed OT service. |
| 1 | Dedicated Vite build, strict emitted syntax/API/CSS checks, plain diagnostics, opt-in proxy sink and address-free shell. LG CLI packaged the IPK. Playwright tested unreachable-host Retry and remembered cold launch. | Developer Mode install, remote launch, report capture, Gamepad API access on a LAN HTTP origin. |
| 2 | Production distribution logged in, mounted Pixi, repainted a mock map, displayed metrics and received server-confirmed steps at both resolutions. | LG WebGL driver, real asset set, real server login and sustained memory. |
| 3 | Pure frame mapping and fresh snapshot polling tested for first activation, mode changes, holds, disconnects, same-slot replacements, hats and axis triggers. Mock-server D-pad walk confirmed. | Physical stick dead zone, Bluetooth reconnection and button layout. |
| 4 | Shared cooldowns, filtered cycling/retargeting, HUD gallery and four layers. Browser asserted spell echoes and the complete mock attack ID sequence with another player nearby. | Confirm real character spell availability, target IDs and HUD legibility. |
| 5 | Top-surface focus, controller text grid, login/character selection, overscan, opt-in storage, Back and recovery. Tests exercised gamepad-only entry and retry. | Remote duplication, overscan edges, TV storage durability and Home relaunch. |
| 6 | Spell editor, picker and raw calibration. Unit tests covered duplicate capture, optional unused stick and a complete profile. Browser edited and cast from L1/L2. | Learn and reuse this particular DualSense profile. |
| 7 | TOMORROW.md has the measurements, checklist, legacy-browser driver and fallback branches. | Device tuning and the final sofa session. |

## Existing files changed

Paths below are relative to the repository root. This inventory includes every pre-existing file changed since 1dcfcbb.

| File | Reason |
| --- | --- |
| `.gitignore` | Exclude TV build, IPK staging and private reports. |
| `README.md` | Correct the online asset path and link the TV setup and deployment checklist. |
| `eslint.config.js` | Exclude the generated TV distribution. |
| `package.json` | Expose build, checks, smoke, host and LG deployment commands. Dependency versions are unchanged. |
| `proxy/mockOtServer.ts` | Provide two monsters, a closer player and acknowledgements for attack assertions. |
| `proxy/server.ts` | Route the opt-in report, logs and ping, and signal readiness to the deployment command after binding the port. |
| `scripts/playwright.config.mjs` | Share mock services between the dev and production flows, configure SwiftShader, isolate TV reports. |
| `src/__tests__/GameClient.test.ts` | Cover a clean login close before and after delivery of a character list. |
| `src/__tests__/combatBinding.test.ts` | Exercise cooldown ownership, filtered selection and automatic replacement. |
| `src/lib/actionSheet.ts` | Expand inset shorthand for Chromium 79 and use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/battleList.ts` | Use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/changelogPane.ts` | Expand inset shorthand for Chromium 79. |
| `src/lib/chat/ChatUI.ts` | Use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/chat/FullChatView.ts` | Expand inset shorthand for Chromium 79 and use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/chat/GlanceChatOverlay.ts` | Use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/chat/QuickChatView.ts` | Use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/combatModes.ts` | Use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/containerPane.ts` | Expand inset shorthand for Chromium 79 and use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/deathDialog.ts` | Expand inset shorthand for Chromium 79. |
| `src/lib/devControls.ts` | Use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/gallery/registry.ts` | Register the controller HUD after existing gallery entries. |
| `src/lib/gameMenu.ts` | Expand inset shorthand for Chromium 79 and use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/hud.ts` | Expand inset shorthand for Chromium 79 and use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/inventoryPane.ts` | Expand inset shorthand for Chromium 79 and use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/jamera/battleBinding.ts` | Extract the sorted living-candidate list. |
| `src/lib/jamera/combatBinding.ts` | Own spell readiness and enforce the monster policy for controller sessions. |
| `src/lib/jamera/gameMessageOverlay.ts` | Use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/jamera/loginScreen.html` | Expand inset shorthand for Chromium 79. |
| `src/lib/jamera/main.ts` | Flag-gated module loading, session handles, movement source, menu actions, metrics, renderer errors and credential hook removal. |
| `src/lib/jamera/metricsOverlay.ts` | Render TV heap and atlas readings and respect the safe area. |
| `src/lib/jamera/tapFeedback.ts` | Use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/joystick.ts` | Use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/minimap.ts` | Use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/net/common/GameClient.ts` | Re-enable login after an early socket close, using the existing error and state events. |
| `src/lib/settingsPane.ts` | Expand inset shorthand for Chromium 79. |
| `src/lib/shopPane.ts` | Expand inset shorthand for Chromium 79. |
| `src/lib/skillPane.ts` | Use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/spellBar.ts` | Delegate live readiness to combat, preserve standalone cooldowns and expand CSS offsets. |
| `src/lib/spellCustomizer.ts` | Expand inset shorthand for Chromium 79. |
| `src/lib/statusBar.ts` | Use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/storageNotice.ts` | Use the TV overscan variable with the existing safe-area fallback. |
| `src/lib/textWindow.ts` | Expand inset shorthand for Chromium 79. |
| `src/lib/vipList.ts` | Expand inset shorthand for Chromium 79. |

## PR 427 hardware-session fixes

Each entry updates [the draft integration PR](https://github.com/davideluque/otclient-web/pull/427).

- `e3e34c5` **A1 · Calibration** — Regression coverage for changed trigger rests, dual exposure, hat and split-axis pads, skipping and cancellation.

- `11cd702` **A2 · Remote and keyboard fallback** — Browser regression exercises server-confirmed keyboard walking, native Enter and duplicate activation with an attached pad.

- `5d045b9` **A3 · Controller profile recovery** — Shell cold-launch and hosted-game tests cover scoped reset, standard override and forgetting a profile.

- `331bd6c` **A4 · Sleep and network recovery** — Reproduced stuck native Enter. Browser tests cover no-pad Enter, pointer continuation, reconnect and network Back.

- `49d45e5` **A5 · Startup failure evidence** — Browser regression checks banner, bounded stack, rejection and omission of unrelated error properties. Diagnostics displays and saves its own errors.

- `e1d341a` **B1 · Passive game panes** — Browser regression reproduces blocked steps and checks server confirmation from both controller and keyboard with Battle visible.

- `5f6008f` **B2 · Modal measurement cost** — Production smoke instruments the actual document query, verifies a nonzero counter during navigation and permits at most one scan over 1.25 seconds of idle play with metrics.

- `df8239d` **B3 · Login keyboard ownership** — Controller login flow asserts keyboard focus belongs to the grid and does not return to an input on Done; native LG keyboard remains a device check.

- `43713a4` **B4 · TV play layout** — Browser checks both viewports, saves screenshots, checks text size and exercises the Settings controls. Sofa readability still needs David.

- `050e0b7` **B5 · Controller selection** — Device tests cover silent entries, late appearance, same-ID handover, held buttons, fresh snapshots and disconnects. Browser setup explicitly wakes the fake pad.

- `9c7b7ee` **B6 · Parse shipped HTML with JSDOM** — Gate rejected optional chaining in an inline module with a spaced closing tag. GitHub tracks this as CodeQL alert 2 on PR 427.

- `1c53439` **C1 · Spells with arguments** — Unit test checks parameterized spells and verifies that clicking a disabled choice leaves the slot intact.

- `19c03ec` **C2 · Measurements for the hardware session** — Production smoke injects axis motion and a key, captures a changed resting value, and checks features and a diagnostics exception in the saved host report.

- **C3 · Opt-in repeat casting** — Mapping and editor tests cover disarming and persistence. Browser smoke measures the interval between outgoing casts, receives multiple server echoes and verifies release stops casting.

## Third pass

T1 adds an independent x64 Chromium 79 production play test and retains screenshots and process logs from the runner.

- T1 runner follow-up. Bind preview to the IPv4 origin exercised by the browser and retain world or failure screenshots. The first runner failed its HTTP readiness check.
- T1 runner follow-up. Chromium 79.0.3945.0 started on x64, then its GPU process repeatedly crashed before a page opened. Run SwiftShader in the browser process on the disposable CI runner.
- T2. Fit login, Settings and controller dialogs to the TV safe area, expose persistent text size and add a UI control guide. Capture the reachable menu screens at both resolutions and test their geometry.
- T5. L1 + Create opens NPC phrases, saved phrases and free text. Right stick scrolls full chat.
- T1 x64 isolation. The in-process GPU run printed the browser version and timed out before gameplay. Run the downloaded Chromium and legacy driver with an Ubuntu 20.04 userspace and a four-minute deadline. The isolated browser container mounts only the test scripts, runtime and evidence directory.
- T6. Test normalised buttons and stick positions from the menu or after calibration. Stamp both TV pages and log events with the revision and UTC build time.
- T7. Generate an animated 30-creature mock scene, profile two CPU rates, skip modal discovery in chat output, and reduce repeated raw gamepad reads. See PERF.md for measured results.
- T8. The shell rechecks its host on resume. An in-game TV session waits for a host response and an inbound frame on its existing connection, returning to login if the check fails.
- T2 screenshot follow-up. Keep the guide clear of chat input and Changelog, hide the spell HUD under modal surfaces, and capture server-opened containers, item sheets, text, trade and death with test-only fixtures.
- T2 CI follow-up. The first catalogue run reached the thirtieth 1080p screenshot at the three-minute limit on x64 SwiftShader. Allow five minutes per catalogue and retain the individual geometry assertions.

### Third-pass commit index

- `7955395` test(tv): exercise the production client in Chromium 79 on x64
- `2d3633a` fix(tv): bind the legacy runner preview to its test origin
- `c3f7ff5` test(tv): run legacy SwiftShader in process on the x64 runner
- `e2e762b` feat(tv): fit menus and controller dialogs to the viewing area
- `0088a1a` feat(gamepad): speak to NPCs with saved phrases and the text grid
- `82637d8` test(tv): isolate the legacy browser in a matching Linux userspace
- `b4fe98c` feat(tv): identify the installed build and test calibrated input
- `88fbcff` perf(tv): measure a busy mock world and trim input overhead
- `095d182` fix(tv): check the host and live game session after resume
- `70611e5` fix(tv): keep modal controls visible and capture the screen catalogue
- `bb9df6e` test(tv): allow time for the full 1080p catalogue on CI
- T9. `docs(tv): publish the sofa controls and hardware checklist` adds CONTROLS.md, the hardware checklist and the real-engine verification table.
