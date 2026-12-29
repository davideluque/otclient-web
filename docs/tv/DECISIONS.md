# TV implementation decisions

| Question | Choice and reason | How to change it |
| --- | --- | --- |
| Which hardware branch can run unattended? | Implement W3C mapping and calibration. The LG 43NANO756PR exposes the Bluetooth DualSense with `mapping: "standard"`, so the standard branch applies and calibration stays a fallback. | Follow the decision tree in TOMORROW.md for other pads. |
| Which IDs can R3 attack? | The local Jamera server checkout at `0eb87c7` declares prefixes 0x1, 0x4 and 0x8 in player.h, monster.h and npc.h. R3 only accepts 0x4. The same protection covers Battle throughout an opted-in controller session. Nothing replaces a target that is gone (#1127). | Checked again against the deployed server on 2026-11-28, including its player.h override. Confirm any other server's allocator before changing the policy. |
| How does the IPK find the host? | CLI launch parameters carry the address. The shell saves the host and proxy port in its own origin for home-screen launches. A cache-busted image probe works across file and HTTP origins. | Launch again with updated .env.tv.local. |
| How to meet a strict ES2019 gate and still load on demand? | Use Vite 8's Chromium 79 and ES2019 targets across dependencies. Convert literal lazy imports in emitted modules into static module facades loaded on demand. Acorn already comes with the locked lint toolchain. | Revisit when retiring ES2019. The regular Vite config is independent. |
| What changed for existing users? | CSS longhands preserve pane positioning. Desktop and touch casts share cooldown per incantation even after slot edits. A failed send leaves the spell available. Removed the existing development window.jameraClient global because it retained the password. GameWorld, chat and Pixi development hooks remain available to tests. An early clean close of the login socket now re-enables the form instead of leaving every login control disabled. A normal close after the list arrives preserves selection. | Adjust the cooldown policy in combatBinding. Inspect non-secret data through dedicated hooks. |
| How can login work without a trusted native keyboard event? | Provide a controller text-entry grid for activated fields, with masked password output. Physical keyboards and native field input still work. | On webOS 6, LG's keyboard still opens when D-pad focus lands on a field, despite `inputmode="none"`; ✕ opens the grid. Accepted for now. |
| How is UI mode determined? | Use the visible login screen, open menu, known pane classes and dialogs. Compare stacking order and document order. Recheck on DOM changes. Scope directional focus and Back to the top surface. | Register future pane selectors in gamepad/focus.ts or mark a new dialog with data-pad-dialog. |
| Can the remote duplicate controller keys? | Compare matching events in an 80 ms window. Remote Back uses the pane back action. On the TV the pad produced no key events at all. | Keep 80 ms unless remote duplicates are observed. |
| Which resolution and which performance changes? | Start at 1280×720 and render Pixi at resolution 1: the TV reports DPR 3, which made the GPU fill 3840×2160. Real assets use three 2048² atlas pages (48 MiB CPU). 1080p not tried while 720p misses 60 Hz when walking. | Set TV_RESOLUTION=1920x1080 and redeploy only after the per-step hitch is fixed. |
| Does this run need extra wire operations? | The existing say, attack and movement builders cover the requested play loop. No new wire operations. | Separate a future capability into a tested game-level change with protocol fixtures. |
| Where can credentials and diagnostic data go? | Unchecked storage options by default. Password option requires TV runtime and TV build mode. Opt-in logs send lifecycle labels, error messages, locations and bounded stacks. Raw key codes are collected on the separate diagnostic page only. Host records are ignored by git. | Uncheck storage or clear site data. Omit --logs, or stop the local diagnostics-enabled proxy. |
| Which assets and test tools were used? | Ignored asset files were present in this checkout. All game smoke flows intercept the three asset downloads with generated fixtures. Node 24, global LG CLI, Acorn and Playwright were available. The sandbox could not initialize its loopback namespace, so repository commands ran with reviewed escalation. | Use the documented host setup. Run the legacy browser check separately on x64. |

LG documents launch parameters on cold launch and relaunch. The shell also reads the initial system launchParams string supported by the installed CLI. [LG app lifecycle](https://webostv.developer.lge.com/develop/guides/app-lifecycle-management)

The shell requests the 720p resolution and direct Back events. Its two icon sizes follow the LG metadata specification. LG documents cloudgame_active for webOS TV 23 and later, so the 2021 device report remains essential. [LG app metadata](https://webostv.developer.lge.com/develop/references/appinfo-json)

Both 1280×720 and 1920×1080 IPKs were packaged with CLI 3.2.6 and their embedded appinfo.json files inspected. The last local package is 720p. The hosted server and proxy also answered an HTTP request and a WebSocket ping together on loopback.

### A1 · Calibration

Learn the resting axes after 160 ms of stable release. Finish becomes available once ✕, ○, Options and a complete direction source are assigned. Skip preserves an empty slot. A 15-second prompt leaves the decision to the player. Run calibration again to replace these assignments.

### A2 · Remote and keyboard fallback

Match Arrow and Enter against their individual pad events for 80 ms. Adjust with ?padKeyMs=0 through 250 after comparing diagnostics timestamps. Native Enter and gameplay arrow events otherwise keep their usual behavior.

### A3 · Controller profile recovery

Use the LG green key (404) to open recovery without using any mapped button. Continue pauses the controller for this page. Recalibrate or Restore standard controls resumes it. The shell forwards a one-shot reset on launch or deploy.

### A4 · Sleep and network recovery

The pad notice dismisses on reconnection or Continue. A lost game connection keeps the last picture of the game with a small line while it reconnects by itself, and shows the login screen's own Connection lost message over it after 8 seconds. A sleeping pad can reconnect during keyboard play.

### A5 · Startup failure evidence

Install the TV error handler before module evaluation. Display a text-only banner until the renderer is ready. With --logs and a same-host proxy, forward bounded messages and stacks. Serve source maps only in the TV build and adjust columns for the ES2019 rewrites.

### B1 · Passive game panes

Keep Battle, Skills, Inventory and containers visible while playing. Close containers sends the existing close request for each open window. Only controller direction consults modal state in the walker input expression.

### B2 · Modal measurement cost

Track mounted modal roots. Only their insertion, removal, visibility or a relevant ancestor change invalidates the cached layout. The walker reads that same cache.

### B3 · Login keyboard ownership

The first hardware session found that webOS opens its keyboard even with inputmode set to none. In #443 the pad focuses a temporary non-editable control and highlights the associated field. Selecting it opens the grid. Clicking the field or typing on a physical keyboard gives focus to the native input. The hardware checklist covers both handoffs.

### B4 · TV play layout

Place Battle below the minimap and show incantations in all HUD slots at a minimum of 21 CSS pixels on the target sizes. Expose the three combat-mode settings through the existing persisted state and packet path.

### B5 · Controller selection

Claim the controller that most recently had a rising button edge. Merely enumerating, or continuing to hold a button, does not claim a device. Clear held state at handover, including identical model IDs at different indices. Before a pad claims ownership, remote up/down can leave a login field and left/right still move the text caret.

### B6 · Parse shipped HTML with JSDOM

Use the HTML parser already present in the compatibility gate for inline classic and module scripts. Treat templates, comments and data scripts according to their DOM roles.

### C1 · Spells with arguments

Disable picker entries requiring an additional spoken argument. Metadata follows params="1" in data/spells/spells.xml of the local server checkout at 0eb87c7. Existing bindings and the touch bar retain their stored words.

### C2 · Measurements for the hardware session

Pair raw transitions with the nearest keydown within ±100 ms. Save report captures the resting axes after the operator releases the pad. Actual flex layout, module evaluation and import probes run separately from the ES2017 diagnostic entry.

### C3 · Opt-in repeat casting

Store a repeat preference for each of the 24 slots, off by default. Only a new press arms repeat on its current layer. While held, the input core retries locally at most once every 120 ms and the shared combat binding enforces the actual spell cooldown. Turning the option off restores single-press casting.

### H1 · Rendering cost measured on the TV

Two shared-renderer changes came from profiling the device. Tile light sources are cached per painted revision, region and floor set, because rebuilding the light overlay on every creature pose change spent 56% of CPU rescanning tiles. The world container is its own Pixi render group, so following the player is one transform instead of one per sprite. Neither changes the picture. The remaining per-step hitch comes from string tile keys in GameWorld and TileMap, which other work on main also touches.

## Third pass

T1 verifies the reported browser major before running either resolution. The temporary Puppeteer 2 installation is isolated from the client lockfile.

- T2 uses three persistent text sizes and a two-column Settings card. The modal footer and metrics share the existing cached surface state. Set text size to 2 for the default. Screenshots and rectangle checks cover both application resolutions on desktop SwiftShader.
- G2 deferred. Rejoining requires a change to session credentials (GameClient clears the password after joining) and to connection ownership across old callbacks. The remote system-critical-bugs-06b0 and system-critical-bugs-f4a5 branches change both lifecycles.
- T3 deferred. The tile action resolver is private to interactions.ts. The force-use-ladder-taps branch changes the same resolver and tests. Revisit after reconciling that branch.
- T4 deferred. Opening item sheets and resolving their target would change the inventory and interaction adapters under codebase-optimizations-6ca1 and force-use-ladder-taps. Pane contents stay view-only for this hardware session.
- Since 2026-12-25 (#508) a tap on Create opens the chat and a hold opens the quick phrases; the list of controls moved to L1 + Create, because it is needed far less often. Since #766 nothing takes everything at once, so Create has this one job.
- T5 used L1 + Create so that Create still showed the spell layout (until #508). Saved phrases stay on this origin. Selecting a phrase uses ordinary local speech for NPCs.
- T6 opens the tester after saving a calibration. Options + circle exits while individual buttons remain available to inspect. G3 is open independently, so there is no TV turning dependency.
- T7 profiles the production page at 720p on software WebGL. Tile traversal dominated the shared renderer under both CPU limits and overlaps the GameWorld optimisation branches. TV changes target the observed mutation observer and controller sampling costs.
- T8 allows twelve seconds for a resumed game connection to receive any server frame. The Jamera server sends idle pings at five-second intervals (Player::sendPing). No extra protocol traffic or saved credentials are needed. G2 is independent and deferred.

- The real x64 smoke passes in a read-only Ubuntu 20.04 browser container with test-only mounts. Ubuntu 22.04 started the same browser but lost the display compositor or hung before creating a page. Keep the webOS renderer and Pixi version for the device trial.
- Remote overlap exclusions were checked per item, including branches without open PRs. The ladder branch at ea82453 also has a merged PR (#286). The reconnect branches end at 2a5fbb4 and db394b5. The inventory branch at c17917c covers the source needed for G5's item lookup and T4's selections. G6 touches both mapParser (f1bf2c7) and creature overlays. G7's retry needs the same character credentials and connection ownership as G2. G9's incoming private-conversation routing changes ChatManager.handleMessage, which the chat branch 2258608 rewrites. These are remote-branch overlaps under the requested rule. None is a dependency of #427.
- The desktop layout catalogue opens server-driven panes with opt-in mock fixtures. It uses pointer input to open the inventory action sheet for a layout check. The controller-only play loop is tested separately.
