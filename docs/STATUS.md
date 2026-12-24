# Status

Handover of 24 December 2026. The next session starts here, then reads [CONTROLS.md](tv/CONTROLS.md), the repo's CLAUDE.md and the open issues. Each issue holds the exact wish, what is known, and how to check it on the TV.

This file is public. Private paths, addresses and accounts stay out of it.

## Done and on main

- **Playing on 8.60:** login, characters, walking, fighting, spells, looting, trading, chat, reconnecting after a drop, and the real graphics converted from a private set.
- **Look and menus:** the final HUD, shop, inventory, talk panel, settings and game menu in one style; the Ardora login page with a living town behind it; a full-screen map.
- **Controller:** one button pattern (L1 / R1 tabs, L2 / R2 value, ○ back), ✕ loots after a kill, R3 for what is in front, short taps on L1 / L2 for the previous and next target, diagonal walking without a setting.
- **From the feedback of 24 December:** stairs under a body or blood (#803, #823), hotkeys stay dark for presses in a menu (#801), new inventory buttons and bags in bags (#804 to #806), all 8.60 status icons (#820), music that fades between areas (#819).
- **Books under bookcases (#769)** had a different cause than the stairs and is fixed as well.

Waiting for a look on the real TV: the freeze with utani hur (#768), the music between a dungeon and a town (walk out, wait 10 seconds: it fades out and in), the protection zone icon, and target taps in a fight.

## First: merge what is finished

One at a time, because main requires every branch to be up to date. Squash merges. Auto-merge is on for the first three.

| Pull request | Branch | What | State |
|---|---|---|---|
| #829 | `panes-and-hotkeys` | "Hotkeys", panes on or off, ○ closes a new pane (#812, #813) | Checks running. Goes first: it repairs two browser tests that failed at random for everyone |
| #837 | `first-press` | A heal pressed just as damage takes the controls from a bag | Needs its checks |
| #831 | `fb-outfit` | New outfit screen (#818) | Needs its checks. Its browser tests pass |
| #839 | `move-things` | Hold R3 → Move (#807) | Draft, ready. After #829: `git rebase --onto origin/main b294b3b` |
| #840 | `settings-groups` | Grouped settings, hotkey size, frame rate and ping (#815 to #817) | Draft, ready. Stacked on #839 |
| #841 | `hud-skills` | Two skills and capacity under the bars (#814) | Draft, ready. Stacked on #840 |
| #844 | `fb-chat` | Chat in view, tabs, quick words, panel frames (#802, #808 to #810, #765) | Draft. Needs a Codex review and the browser tests listed in it |
| #830 | `perf-scenes` | Measuring tools (#798) | Take the draw order change out, then merge |
| #843 | `speed-check` | Warns when a change makes the game slower (#798) | Draft. After #830 |
| #842 | `sound-effects` | Quiet sound effects (#822) | Draft, ready. **Merge last of everything** |

After a parent is squash-merged, rebase the next one with `git rebase --onto origin/main <old tip of the parent>`. `docs/tv/CONTROLS.md` then conflicts often: keep the rows of both sides.

Older drafts that belong to nobody at the moment: #716, #650 and #572.

## Open issues, in order

**Bugs**

1. #800 Opening the inventory closes and opens the backpack. Reopened: #826 did not fix it on the TV. The issue names the likely cause.
2. #802 Panels that are cut off (in #844)
3. #768 The freeze with utani hur: fixed here, confirm on the TV
4. #838 7.6: blood on stairs may make them disappear
5. #741 A very short press can be missed
6. #740 A login refused for maintenance ends the reconnecting
7. #758 The shop title can name the wrong NPC
8. #759 "Loot all" on a depot locker
9. #781 Shop and inventory with a pad whose shoulder buttons are not calibrated
10. #599 The loot hint can stay on the world action at 1920×1080

**What you notice most while playing**

11. #812, #813, #818, #807, #815, #816, #817, #814, #808, #809, #765, #810: finished, see the table above
12. #798 Performance: opening panels in a fight first, then lag, memory and the login (also covers #690 and #441)
13. #832 One rule for tap and hold
14. #836 The same buttons on every on-screen keyboard
15. #835 Music on the login screen
16. #834 The Hotkeys panel with this server's own spells, per character
17. #766 The loot window in the final style
18. #737 and #736 Idle animations, and scenery that does not move in step
19. #719 A last look at the remaining panels

**Fixed or built earlier, only a check on the TV is left**

20. #454 black parts of the map, #451 creatures that move oddly, #449 a short press that walks two tiles, #472 the night look, #509 the explored map, #461 turning with the right stick, #443 LG's keyboard, #704 and #506 music, #447 the checklist

**Later**

21. #465 items on a hotkey, #466 attacking from the Battle list and #467 choosing a target without a pointer: check first what already works
22. #457 the TV's screensaver, #503 LG's keyboard on purpose, #664 battery level, #535 the name above the player, #549 following moves one tile at a time
23. #500 a cursor on the map, #508 quick chat on Create, #507 the rest of the saved settings, #756 the right equipment slot on 7.6
24. #833 hotkey presets, #783 characters in the login scene
25. #796 the macOS tests never finish, #615 and #592 playtest tools
26. #597 the players' addresses through the proxy, #738 replacing published game files, #708 hosting, #605 and #606 server features

**Last**

27. #822 Sound effects (in #842)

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

## Decisions

- **No game files in git or on the public page**, original or converted, and no pictures of them. CI checks it (`scripts/check-public-files.ts`).
- The game server belongs to another session: never restart or change it. Its data may be read.
- 7.6 keeps working as it does. Code for one version lives in its own folder and is reached through `GameProtocol`.
- In the inventory ✕ uses and □ picks up. ✕ on a kill still loots. Hotkeys never wait, whatever else a button does. The one planned exception is in #832.
- The TV plays only one track at a time, so music fades out and then in, with a pause against quick changes at a border.
- L2 / R2 turn the figure on the outfit screen, because there is no value to change there. The mount is left alone.
- Many chat tabs wrap to two rows instead of one long row.
- A fight means: a target, a monster within three tiles, or damage in the last five seconds.
- The 8.60 server never tells the client the vocation.
- Speed changes stay only when they clearly help and make no slow moment worse. Two were dropped for that (#798).

## Known problems

- A test with the simulated controller can pass while the TV shows something else, as with #800. Tests that check the messages to the server are stronger than tests that look at the layout.
- CI takes about 25 minutes. Some browser tests depend on timing; #829 repairs the two that failed most.
- The `browser` job on macOS runs into its limit and is not required (#796).
- CodeQL marks a 1024-bit key on #830. It is a throwaway key for a mock server, and the game's protocol fixes that size.
- Opening a panel during a big fight stalled for about 1.4 seconds in one measurement (#798).
