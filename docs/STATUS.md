# Status

Handover of 24 December 2026, with the owner's new order of the same day. Each session starts here, then reads [CONTROLS.md](tv/CONTROLS.md), the repo's CLAUDE.md and the open issues. Each issue holds the exact wish, what is known, and how to check it on the TV.

This file is public. Private paths, addresses and accounts stay out of it.

## Done and on main

- **Playing on 8.60:** login, characters, walking, fighting, spells, looting, trading, chat, reconnecting after a drop, and the real graphics converted from a private set.
- **Look and menus:** the final HUD, shop, inventory, talk panel, settings and game menu in one style; the Ardora login page with a living town behind it; a full-screen map.
- **Controller:** one button pattern (L1 / R1 tabs, L2 / R2 value, ○ back), ✕ loots after a kill, R3 for what is in front, short taps on L1 / L2 for the previous and next target, diagonal walking without a setting.
- **From the feedback of 24 December:** stairs under a body or blood (#803, #823), hotkeys stay dark for presses in a menu (#801), new inventory buttons and bags in bags (#804 to #806), all 8.60 status icons (#820), music that fades between areas (#819), the new outfit screen (#818), panes that turn on and off and that ○ closes right after opening (#813), and "Hotkeys" as the name (#812).
- **Books under bookcases (#769)** had a different cause than the stairs and is fixed as well.

Waiting for a look on the real TV: the eight bugs of step 1 below, the freeze with utani hur (#768), the music between a dungeon and a town (walk out, wait 10 seconds: it fades out and in), the protection zone icon, and target taps in a fight.

## The order of work

The owner's order of 24 December. It replaces the earlier one. One thing is finished completely before the next, and a serious new bug goes first.

**Step 1. Bugs seen on the TV: done on 24 December, waiting for the owner's look on the TV**

1. #800 The backpack stays open when the inventory opens (#861)
2. #847 The pictures of the place load on the login screen before the game connection opens (#863)
3. #848 utani gran hur: measured, one press is one cast and the server refuses the rest. No change was needed
4. #849 Walking into something solid turns the character, without the small step (#864)
5. #850 Every creature keeps its own square (#865)
6. #846 Secure mode: an honest text, and a strike hotkey is held back at a player (#866)
7. #851 What lies on the floor is painted under whoever stands near it (#867)
8. #852 Login: "Press any button on your controller.", then the controller's own symbols (#868)

What to try on the TV for each is the last comment of its issue.

**Step 2. Merge what is nearly done**

9. The open pull requests, one at a time: #844 first, then #839, #840 and #841 (table below)
10. The small bugs: #741, #599, #781, #758, #759, #740

**Step 3. Controls and new wishes**

11. #832 One rule for tap and hold, then #836 the on-screen keyboard, #834 the Hotkeys panel, #835 login music
12. #853 Important server messages in one calm, fixed spot
13. #854 Game menu: one entry "Character"
14. #508 Create: a tap opens the chat, a hold the quick phrases
15. #855 Quick phrases as a small panel at the bottom
16. #856 Large map: one set of controls, and markers
17. #857 Inventory: the amount line as one tidy line

**Step 4. Play on a computer with a controller**

18. #858 The same look and controls in a browser on a computer, with a page for friends in English and Spanish

**Step 5. Last**

19. #822 Sound effects (in #842)

**Step 6. No shared code tied to one version or server**

20. #862 After the list above, as separate small pull requests with no change for the player: move the remaining version checks (`dat.ts`, `assetPipeline.ts`, `main.ts`) into the profile, move general code out of `src/lib/jamera` to a neutral place, add an automatic check that fails when shared code imports a version folder, and write `docs/adding-a-version.md`. Canary (8.60 with extended assets) may come next: do not build it yet

**Not now**

- #798 the performance pass (with #830, #843, #690 and #441), #737 and #736 idle animations, #833 hotkey presets
- #859 Playing on a phone: the very last wish. Until then nothing that works on phones may break
- Everything under "Later" below

## Pull requests that are nearly done

Squash merges, one at a time.

| Pull request | Branch | What | State |
|---|---|---|---|
| #844 | `fb-chat` | Chat in view, tabs, quick words, panel frames (#802, #808 to #810, #765) | Draft. Needs a Codex review and the browser tests listed in it |
| #839 | `move-things` | Hold R3 → Move (#807) | Draft, ready. `git rebase --onto origin/main b294b3b` |
| #840 | `settings-groups` | Grouped settings, hotkey size, frame rate and ping (#815 to #817) | Draft, ready. Stacked on #839 |
| #841 | `hud-skills` | Two skills and capacity under the bars (#814) | Draft, ready. Stacked on #840 |
| #842 | `sound-effects` | Quiet sound effects (#822) | Draft, ready. **Merge last of everything** |
| #830 | `perf-scenes` | Measuring tools (#798) | Not now. Take the draw order change out before merging |
| #843 | `speed-check` | Warns when a change makes the game slower (#798) | Not now. After #830 |

After a parent is squash-merged, rebase the next one with `git rebase --onto origin/main <old tip of the parent>`. `docs/tv/CONTROLS.md` then conflicts often: keep the rows of both sides.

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
- Real graphics: [assets-860.md](assets-860.md). Going live: [hosting.md](hosting.md).

## How work gets merged

Small pull requests. CI green, a Codex review, a short summary of it as a comment, everything answered, then a squash merge. A line in `src/lib/changelog/entries/` for everything a player sees. Never skip tests or go around branch protection.

Something is only done when it looks right in a picture or recording at TV size (1920×1080 and 1280×720). What only the real TV can prove gets one short thing for the owner to try, in the issue.

A fault of the game server is written as an issue in the server's own repository, `davideluque/otserver-860`, with the evidence. Never in the original project it was forked from.

## Decisions

- **No game files in git or on the public page**, original or converted, and no pictures of them. CI checks it (`scripts/check-public-files.ts`).
- The game server belongs to another session: never restart or change it. Its data may be read.
- 7.6, Jamera and 8.60 all keep working. The client is not tied to one version or server (the owner's rule of 24 December, #862): version differences live in `src/lib/net/<version>/`, server differences in a folder inside it (like `7.6/jamera`), and one profile chooses them. Shared code asks "does this server support X?", never "is this 860?". New code follows this now, in small files with one job each.
- Before the game connection opens, the client loads the pictures of the place the character was last seen in, remembered on the device (#847). A character this device has never seen enters first and loads its pictures in the world: the client cannot know where it stands.
- Walking into something solid still sends the step to the server and only stops drawing it (#849): the client's picture of the map can be wrong, and a step it refused to send would lock the player out of a free tile.
- Secure mode in the client follows the server's own rule (a player whose skull you see as none is protected) and adds party members (#846). Only strike hotkeys and spell buttons are held back; typed spells and area spells are not.
- What lies flat on the floor (ground, borders and carpets, pools, bodies) is painted before everything that stands on any tile (#851). Rock that rises keeps its place and still hides who is behind it.
- In the inventory ✕ uses and □ picks up. ✕ on a kill still loots. Hotkeys never wait, whatever else a button does. The one planned exception is in #832.
- The TV plays only one track at a time, so music fades out and then in, with a pause against quick changes at a border.
- L2 / R2 turn the figure on the outfit screen, because there is no value to change there. The mount is left alone.
- Many chat tabs wrap to two rows instead of one long row.
- A fight means: a target, a monster within three tiles, or damage in the last five seconds.
- The 8.60 server never tells the client the vocation.
- Speed changes stay only when they clearly help and make no slow moment worse. Two were dropped for that (#798).

## Known problems

- An empty `/tmp/.git` folder on the shared machine (not from this project) breaks three asset tests locally. Run the unit tests with `TMPDIR` set to a folder of your own. CI is not affected.
- A test with the simulated controller can pass while the TV shows something else, as with #800. Tests that check the messages to the server are stronger than tests that look at the layout.
- CI takes about 25 minutes. Some browser tests depend on timing; #829 repaired the three that failed most.
- The `browser` job on macOS runs into its limit and is not required (#796).
- CodeQL marks a 1024-bit key on #830. It is a throwaway key for a mock server, and the game's protocol fixes that size.
- Opening a panel during a big fight stalled for about 1.4 seconds in one measurement (#798).
