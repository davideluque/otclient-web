# Status

State of 31 December 2026. **`main` can be played at any moment.** What is built but not finished waits in open pull requests; each says what is missing. A new session starts here, then reads [CONTROLS.md](tv/CONTROLS.md), the repo's CLAUDE.md and the open issues. Each issue holds the wish, what is known, and how to check it on the TV.

This file is public. Private paths, addresses and accounts stay out of it.

## Where it stands

- The game is played on a **Canary** server with today's Tibia world: in a browser on a computer, on a phone, and on an LG TV with a controller. The TFS 8.60 server is parked. 7.6 and 8.60 keep working through their automatic tests.
- When 8.60 and today's Tibia differ, today's Tibia counts.
- Everything a player can see is in the changelog, one file for each change in `src/lib/changelog/entries/`.
- **Looting:** ✕ opens the kills around you in one row and takes one item with each press (#766). A fight gives the button back to its hotkey at once. **Loot nearby** takes from all bodies around you, and a list says what it takes, on servers that allow it (#1139, #1285).
- **Speed** (#798): walking past roofs (#918), spell effects (#930) and the first opening of the map (#932). Measured on a computer. The TV has not confirmed it yet.
- **In a browser:** `npm run play` on a computer. The login page has full screen and a cog for the interface size and the music. How to play: [play-with-a-controller.md](play-with-a-controller.md) and [touch-mouse-keyboard.md](touch-mouse-keyboard.md).
- **One interface size** (#940): Small, Medium (the start) and Large change everything on the screen together, on a computer and on the TV. A computer has the arrangement of the TV. The controller never changes the size and moves nothing. How it works: [CONTROLS.md](tv/CONTROLS.md), "Interface size".
- **Keyboard and mouse:** the table of all keys is in [touch-mouse-keyboard.md](touch-mouse-keyboard.md), and **F10** shows it in the game. The mouse has two ways, today's Tibia and **Classic controls** in the Settings, both in one table: `src/lib/ui/mouseRules.ts` (#1127). Every key can carry a spell, an item or an action, also with Shift, Ctrl or Alt (#1239, #1081). Which keys belong to the browser: [browser-keys.md](browser-keys.md).
- **The screen of a computer:** the world comes first. An action bar and the chat stand below it (#1131, #1337). Where a wide window leaves room, the windows stand in two side panels, otherwise they float over the world (`src/lib/ui/desktopPlan.ts`, #1338). A line of the chat opens its chat or a menu (#1087, #1313).
- **On a phone** the joystick and the round hotkeys stay, with the attack button in their middle (#1222). Held sideways, the chat makes room for the joystick. The bags open in small windows (#1237).
- **Light** as in Tibia: darker levels below the ground and a shade inside houses, each with its own slider (`src/lib/lighting.ts`, #1138).
- **Discover** shows places and quests by city, with opening times and trails that open step by step, on servers that send them (`src/lib/discover/`, #1257, #1290, #1346).
- **After a lost connection** the game comes back by itself, with the fight and the open bags (#1221, #1296).
- **A dead body on a phone** is one low row that covers no button (`src/lib/bodyRow.ts`, #969). With a mouse it keeps its window, and the controller has its own row.
- **NPCs** answer again after a refreshed page or a lost connection (#1097). The rules of such a talk are in #1093.
- **Small messages** (`src/lib/ui/popup.ts`): the popup that says which controller connected or disconnected. Use it for other short tips as well.
- **Login refusals** (#941): a wrong password is shown and not tried again. A limit says how long to wait.
- **Going online next to Canary:** a package and one script, `platforms/server/otclient.sh`, for install, update, going back and removing. It is in use. Steps: [hosting.md](hosting.md). The LG TV has its own part there, "The LG TV".

## What is next

The order of work is in the pinned issue #971. The owner's list for the TV is in #447. What only a real phone, Mac or controller can show is in #1352, small known faults in #1353.

Every action needs its own way on a computer, a controller and a phone, each one tried, before it counts as done.

Old problems that are still open: the TV's screensaver (#457, a try for the TV in the closed #650), a second click while walking that ends one tile beside its goal (#1130), and scenery and standing creatures without their full animation (#736, #737).

## Build and test

Node 24.

```sh
npm ci
npm run lint && npm test && npm run build   # the basics, as in CI
npm run test:e2e                            # browser tests, with a mock server
npm run tv:build                            # the TV build (Chromium 79)
npm run tv:play                             # on the Mac: build, serve and open it on the TV
npm run play                                # the same for the browser of this computer
```

- One browser test: `npx playwright test --config scripts/playwright.config.mjs e2e-controller -g "steps through the targets"`. Never run two at once: they share ports.
- The simulated controller is `scripts/controller-flow.mjs`. Test at 1280×720 and 1920×1080.
- `convertAssets` and `assetCommands` fail when the temp folder lies in a git work tree. Set `TMPDIR` to another folder then.
- The TV's Chromium 79 knows no flex `gap`, `inset`, `aspect-ratio` or `:is()`.
- Measuring: `npm run perf:build -- <folder>` and `npm run perf:scenes -- <build> [<build to compare>]` (#917). Compare in turns on the same machine, and look at the slowest frames, not the average.
- Real graphics: [assets-860.md](assets-860.md). Going live next to Canary: `npm run server:package`, then [hosting.md](hosting.md).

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
- In the inventory ✕ uses (what heals: on yourself), □ aims it, and holding ✕ picks up. ✕ beside a kill loots (#766). Hotkeys never wait, whatever else a button does.
- The TV plays only one track at a time, so music fades out and then in, with a pause against quick changes at a border.
- ○ on the on-screen keyboard cancels: what was typed is not taken over. △ and Options are done. Only in the chat does every way out keep the text, for each tab, and R2 sends it (#901). A quick phrase beside an NPC speaks at once.
- "Remember me" stays, with the password unencrypted on the player's own device (`src/lib/jamera/loginMemory.ts`): this is a hobby game, and it is the player's own choice. The CodeQL alert is dismissed with that reason, and the guide for friends warns about shared computers.
- Hotkey presets (`otclient.controllerPresets`) are saved for each character by server, profile, world and name. The server's address is left out: it changes with the network of the computer it goes through.
- Game messages use outlined letters (#1100). What you look at or read appears in green on your character, loot in green above, news in white below, warnings in red a little lower and short answers in white at the lower edge of the world. Important messages wait their turn. During one, refusals stay in the Server Log. A timed restart warning counts down in place, in seconds for the last minute. The log keeps the server's words and the time they arrived.
- Create (`otclient.pad.phrases`): a tap opens the chat, a hold the quick phrases, L1 + Create the inventory, L2 + Create the next preset of hotkeys.
- Markers on the large map (`otclient.map.markers`) are saved on the device for each character. The marks a server sends are not shown yet.
- The ports of the SSH tunnel open on 127.0.0.1 only. The machine's name stays in `.env.tv.local`.
- L2 / R2 turn the figure on the outfit screen, because there is no value to change there. The mount is left alone.
- Many chat tabs wrap to more rows in the large chat instead of one long row.
- A fight means: a target, a monster within three tiles, or damage in the last five seconds.
- The 8.60 server never tells the client the vocation, except in the answer to a look at yourself. The game looks once by itself.
- Speed changes stay only when they clearly help and make no slow moment worse. Two were dropped for that (#798).

## Known problems

- Three asset tests fail when the temporary folder lies inside a git folder. Set `TMPDIR` to a folder of your own. CI is not affected.
- A test with the simulated controller can pass while the TV shows something else, as with #800. Tests that check the messages to the server are stronger than tests that look at the layout.
- CI takes about 11 minutes: the browser tests run on eight machines at once. Some of them depend on timing: `e2e-tile-menu` (touch), and "arriving at a place" in `e2e-discover`. If one fails that has nothing to do with the change, run it again first (#1297).
- The `browser` job on macOS runs only the tests it is there for, and is not required (#796).
- Opening the shop during a big fight is still the slowest moment (#798).
