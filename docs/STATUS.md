# Status

Handover of 25 December 2026, at the start of a break the owner asked for. **Nothing is running.** Go on only when the owner writes, with "What is next" below. Each session starts here, then reads [CONTROLS.md](tv/CONTROLS.md), the repo's CLAUDE.md and the open issues. Each issue holds the exact wish, what is known, and how to check it on the TV.

This file is public. Private paths, addresses and accounts stay out of it.

## Done and on main

- **Playing on 8.60:** login, characters, walking, fighting, spells, looting, trading, chat, reconnecting after a drop, and the real graphics converted from a private set.
- **Look and menus:** the final HUD, shop, inventory, talk panel, settings and game menu in one style; the Ardora login page with a living town behind it; a full-screen map.
- **Controller:** one button pattern (L1 / R1 tabs, L2 / R2 value, ○ back), ✕ loots after a kill, R3 for what is in front, short taps on L1 / L2 for the previous and next target, diagonal walking without a setting.
- **From the feedback of 24 December:** stairs under a body or blood (#803, #823), hotkeys stay dark for presses in a menu (#801), new inventory buttons and bags in bags (#804 to #806), all 8.60 status icons (#820), music that fades between areas (#819), the new outfit screen (#818), panes that turn on and off and that ○ closes right after opening (#813), and "Hotkeys" as the name (#812).
- **Books under bookcases (#769)** had a different cause than the stairs and is fixed as well.

Waiting for a look on the real TV: the eight bugs of step 1 below, the freeze with utani hur (#768), the music between a dungeon and a town (walk out, wait 10 seconds: it fades out and in), the protection zone icon, and target taps in a fight.

## The order of work

The owner's order of 24 December, evening. It replaces the earlier ones. One thing is finished completely before the next, and a serious bug the owner reports goes first.

**Step 1. Finish what was open: done**

The bugs seen on the TV (#800, #846 to #852), settings (#840), skills under the bars (#841), bags after reconnecting (#879), and one rule for tap and hold (#878, the list is [BUTTONS.md](tv/BUTTONS.md)).

**Step 2. Canary, before everything else: done, on main since 25 December (#883)**

The game moves to the real Tibia world on a Canary server. The goal: start the client on the Mac as always, choose the Canary server, and play in Thais on the TV with the controller, while the current server keeps working.

1. The profile `860-canary` with its own folder `src/lib/net/8.6/canary/`, tested with messages recorded on the server (#880)
2. Every unknown packet is noted with the one before it, and a missing picture shows a placeholder
3. A second server on the login screen (`OT2_HOST`, [QUICK_START.md](tv/QUICK_START.md))
4. The question window and the quest log with the controller
5. `tv:play` opens the SSH tunnel itself (`TV_SSH_HOST`), and starts when only one of the two servers answers (#889). Not tested on a Mac or with a Touch ID key
6. Paladins wear a quiver, with the arrows left under the bars (#885)
7. A play test of everything on the list below, and a long session: done on 24 December, see "The Canary server"

Walking, fighting, spells, looting, shop, bank, depot, boat, quest log and chat must all work.

**Step 3. The old list: under way**

Done and on main: the login music (#835) and the keyboard's own buttons (#836).

## What is next

In this order. Every merge needs a fresh run of CI, so they go one after another: bring the branch up to date with main, wait for green, squash merge, then move the next branch onto main.

1. #886 `message-spot` (#853, small): one browser test failed in CI, "a tap on L2 and L1 steps through the targets". Not looked into yet: find out whether the change or the timing of the test is at fault.
2. Canary, what is left (small): fill the quiver, shoot it empty, reconnect with it worn, and the blue and red quivers on the running server. Buy arrows first. So far only unit tests cover these. The test paladin still stands in the sewers of Thais among rats, unharmed, and holds its test account: log it out first, or use the other test account.
3. `amount-line` (#857, small): built and reviewed. Look at the picture with L2 / R2 at TV size, then open the pull request. Move it with `git rebase --onto origin/main <base>`, where the base is `6b07ae0b`, the last commit of `quiver` below it.
4. The stack on `keyboard`, each on the one before it (medium, all built): `spell-lists`, `hotkeys-panel` (#834), `character-menu` (#854), `quick-phrases` (#508, #855), `map-markers` (#856). Move the first one with the base `669a1cab`, and after each squash merge the next one with the last commit of the branch before it. Run once more before merging: `TV layout and focus` on `quick-phrases` (the panel touched the chat by 3 pixels; made narrower, not measured again), and `e2e-map` on `map-markers` (the marker editor moved).
5. `computer-play` (#858, medium), on top of that stack: written and reviewed, unit tests pass. Still to do: the browser tests `e2e-any-controller`, pictures at 1366×625, 1024×600 and 1280×720, a changelog entry, a link to `docs/play-with-a-controller.md` from the README, and a test in WebKit. Real Edge, Safari and real controllers cannot be tested here: say so.
6. The rest of #862 (large): general code out of `src/lib/jamera`, the last version checks into the profile, `net/8.6/shopProtocol.ts` without its import from 7.6, and `docs/adding-a-version.md`. A test already fails when shared code imports a version folder.
7. #842 Sound effects (small), last of everything.

**Not now**

- #798 the performance pass (with #830, #843, #690 and #441), #737 and #736 idle animations, #833 hotkey presets
- #859 Playing on a phone: the very last wish. Until then nothing that works on phones may break
- Everything under "Later" below

## Open pull requests

- #886 `message-spot`: a browser test failed, see "What is next". It does not merge by itself.
- The built branches without a pull request are listed there too.
- #842 `sound-effects`: quiet sound effects (#822). Draft, ready. **Merge last of everything.**
- #830 `perf-scenes` and #843 `speed-check`: measuring tools (#798). Not now. Take the draw order change out of #830 before merging; #843 comes after it.

Older drafts that belong to nobody at the moment: #716, #650 and #572.

## Other open issues

**Bugs outside the order**

- #768 The freeze with utani hur: fixed, confirm on the TV
- #838 7.6: blood on stairs may make them disappear

**Fixed or built earlier, only a check on the TV is left**

- #454 black parts of the map, #451 creatures that move oddly, #449 a short press that walks two tiles, #472 the night look, #509 the explored map, #461 turning with the right stick, #443 LG's keyboard, #704 and #506 music, #447 the checklist

**Later**

- #766 the loot window in the final style, #719 a last look at the remaining panels
- #465 items on a hotkey, #466 attacking from the Battle list and #467 choosing a target without a pointer: check first what already works
- #457 the TV's screensaver, #503 LG's keyboard on purpose, #664 battery level, #535 the name above the player, #549 following moves one tile at a time
- #500 a cursor on the map, #507 the rest of the saved settings, #756 the right equipment slot on 7.6
- #783 characters in the login scene
- #796 the macOS tests never finish, #615 and #592 playtest tools
- #597 the players' addresses through the proxy, #738 replacing published game files, #708 hosting, #605 and #606 server features

## Build and test

Node 24.

```sh
npm ci
npm run lint && npm test && npm run build   # the basics, as in CI
npm run test:e2e                            # browser tests, with a mock server
npm run tv:build                            # the TV build (Chromium 79)
npm run tv:play                             # on the Mac: build, serve and open it on the TV
```

- One browser test: `npx playwright test --config scripts/playwright.config.mjs e2e-controller -g "steps through the targets"`. Never run two at once: they share ports.
- The simulated controller is `scripts/controller-flow.mjs`. Test at 1280×720 and 1920×1080.
- `convertAssets` and `assetCommands` fail when the temp folder lies in a git work tree. Set `TMPDIR` to another folder then.
- The TV's Chromium 79 knows no flex `gap`, `inset`, `aspect-ratio` or `:is()`.
- Measuring: `npm run perf:build -- <folder>` and `npm run perf:scenes -- <build> [<build to compare>]` (#830). Compare in turns on the same machine, and look at the slowest frames, not the average.
- Real graphics: [assets-860.md](assets-860.md). Going live next to Canary: `npm run server:package`, then [hosting.md](hosting.md). Rehearsed in a container on 25 December, nothing is online.

## The Canary server

- Its repository is `davideluque/otserver-canary`. What a client must do differently there is in its `docs/ardora/canary-profile.md`, with recorded messages next to it. A fault of that server is an issue there, never in the original project.
- It listens only on its own machine: login on port 7571, game on 7575. From another computer, `tv:play` opens an SSH tunnel.
- On a development machine: `OT_HOST=127.0.0.1 OT_LOGIN_PORT=7571 OT_GAME_PORT=7575 WS_HOST=127.0.0.1 WS_PORT=8095 npm run proxy`, then `npm run dev` with `VITE_CLIENT_VERSION=860` and `VITE_SECOND_SERVER="Canary|860-canary|8095"`, and choose Canary on the login screen.
- On the TV: [QUICK_START.md](tv/QUICK_START.md), "Choose between two servers".
- After "hi" its NPCs hear only speech meant for them (kind 4). The talk panel speaks that way, so nobody else reads your bank business. What is typed in the chat near an NPC goes out both ways: aloud, and to the NPC.
- Bankers there name no words, so the panel offers balance, deposit all and withdraw, then amounts.
- Its window at a bed names Okay and Cancel the wrong way round. The client corrects that one window, so ○ never puts the character to sleep.
- Seen working there with the controller on 24 December: log in, stairs, ladders and doors, fight and loot, eat, spells, outfit, bags, shop (sell and buy), bank, the depot, private messages, a friend online, a trade between two players, writing and reading a book, a quest and the quest log, the boat to Carlin and back, dying and coming back, a mana potion, sleeping in a bed. A session of 32 minutes with 67 kills went through a restart of the server: the character was back after 46 seconds without a press, with no unknown packet and steady memory.
- Paladins there wear a quiver in the right hand (#885). The client keeps it open in the background, because the server only tells what is in an open container, and shows the arrows left under the bars.
- Its beds are listed in the profile (`beds`), because the converted set comes from another server. Going to bed logs the character out, and the client does not reconnect then: that would wake the character. Training counts from 10 minutes on.
- The server limits quick connections and packets. A test that is faster than a player gets cut off.

## How work gets merged

Small pull requests. CI green, a Codex review, a short summary of it as a comment, everything answered, then a squash merge. A line in `src/lib/changelog/entries/` for everything a player sees. Never skip tests or go around branch protection.

Something is only done when it looks right in a picture or recording at TV size (1920×1080 and 1280×720). What only the real TV can prove gets one short thing for the owner to try, in the issue.

A fault of the game server is written as an issue in the server's own repository, `davideluque/otserver-860`, with the evidence. Never in the original project it was forked from.

## Decisions

- The second server's connection always runs on the page's own host, so no link can send a password elsewhere. Each server keeps its own saved login, characters and explored map.
- **No game files in git or on the public page**, original or converted, and no pictures of them. CI checks it (`scripts/check-public-files.ts`).
- The game server belongs to another session: never restart or change it. Its data may be read.
- 7.6, Jamera and 8.60 all keep working. The client is not tied to one version or server (the owner's rule of 24 December, #862): version differences live in `src/lib/net/<version>/`, server differences in a folder inside it (like `7.6/jamera`), and one profile chooses them. Shared code asks "does this server support X?", never "is this 860?". New code follows this now, in small files with one job each.
- Before the game connection opens, the client loads the pictures of the place the character was last seen in, remembered on the device (#847). A character this device has never seen enters first and loads its pictures in the world: the client cannot know where it stands.
- Walking into something solid still sends the step to the server and only stops drawing it (#849): the client's picture of the map can be wrong, and a step it refused to send would lock the player out of a free tile.
- On a server that spares other players by itself (Canary, `secureSparesPlayers`) the client holds nothing back in secure mode (#912). For the others: secure mode in the client follows the server's own rule (a player whose skull you see as none is protected) and adds party members (#846). Only strike hotkeys and spell buttons are held back; typed spells and area spells are not.
- What lies flat on the floor (ground, borders and carpets, pools, bodies) is painted before everything that stands on any tile (#851). Rock that rises keeps its place and still hides who is behind it.
- In the inventory ✕ uses (what heals: on yourself), □ aims it, and holding ✕ picks up. ✕ on a kill still loots. Hotkeys never wait, whatever else a button does. The one planned exception is in #832.
- The TV plays only one track at a time, so music fades out and then in, with a pause against quick changes at a border.
- ○ on the on-screen keyboard cancels: what was typed is not taken over. △ and Options are done. Only in the chat does every way out keep the text, for each tab, and R2 sends it (#901). A quick phrase beside an NPC speaks at once.
- Hotkeys are saved for each character, under version, world and name. The server's address is left out: it changes with the network of the computer it goes through.
- Important server messages wait for each other in one spot. Refusals such as "You are exhausted" are dropped while one shows.
- Create (`quick-phrases`): a tap opens the chat, a hold the quick phrases, L1 + Create the list of controls. In a container it takes everything.
- Markers on the large map (`map-markers`) are saved on the device for each character. The marks a server sends are not shown yet.
- The ports of the SSH tunnel open on 127.0.0.1 only. The machine's name stays in `.env.tv.local`.
- L2 / R2 turn the figure on the outfit screen, because there is no value to change there. The mount is left alone.
- Many chat tabs wrap to two rows instead of one long row.
- A fight means: a target, a monster within three tiles, or damage in the last five seconds.
- The 8.60 server never tells the client the vocation.
- Speed changes stay only when they clearly help and make no slow moment worse. Two were dropped for that (#798).

## Known problems

- An empty `/tmp/.git` folder on the shared machine (not from this project) breaks three asset tests locally. Run the unit tests with `TMPDIR` set to a folder of your own. CI is not affected.
- A test with the simulated controller can pass while the TV shows something else, as with #800. Tests that check the messages to the server are stronger than tests that look at the layout.
- CI takes 30 to 37 minutes. Some browser tests depend on timing; #829 repaired the three that failed most.
- The `browser` job on macOS runs into its limit and is not required (#796).
- CodeQL marks a 1024-bit key on #830. It is a throwaway key for a mock server, and the game's protocol fixes that size.
- Opening a panel during a big fight stalled for about 1.4 seconds in one measurement (#798).
