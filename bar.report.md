
## Changes and decisions

- Added `src/lib/actionBar.ts`, `actionBar.css` and `ui/fingerInUse.ts`. Updated `gamepad/hotkeySlots.ts` and `jamera/touchHotkeysBinding.ts` so both controls share the artwork, readiness checks, cooldown and press function. The ring still owns set switching. Keyboard repeats still use the existing shortcut handler.
- Updated `keyMap.ts`, `gamepad/editor.ts` and `gamepad/keyboardPage.ts`. Opening from a square edits the set the player sees, even after R. Opening from the menu still starts the number keys on set one. `jamera/gameMessageOverlay.ts` keeps messages clear of the bar.
- Updated F10 in `jamera/desktopShortcuts.ts`, `controls/keyboard.json`, `docs/tv/TABLE.md` and `docs/touch-mouse-keyboard.md`. Added `changelog/entries/2026-12-31-action-bar.ts`.

Players have nothing to set again.

## Review

- Added `actionBar.test.ts` and `fingerInUse.test.ts`. Extended `keyboardPage.test.ts` and `gameMessageOverlay.test.ts`. Related suites cover touch hotkeys, key maps, desktop shortcuts, controller HUD, controls table and changelog.
- Added `scripts/e2e-action-bar.mjs`. The reviewer can run `npm run test:e2e -- e2e-action-bar.mjs --workers=1` and inspect `test-results/final/bar-*.png`. The hybrid scenario uses real touch events with a mouse as the reported primary pointer.
- Adjusted the existing e2e scripts for chat room and strip, click-through, controller popups, field windows, fill mode, hints, interface size, keyboard hotkeys, letters, open windows, press bounce, shared hotkeys, spell hotkeys and window placement.
- Static review only. No tests, builds or browser runs, so no pictures yet. Check placement with the parallel layout change. The existing battle list height limit in `tv.css` still reserves lower-right space and was outside this change.
