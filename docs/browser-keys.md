# The keys of the browser

While a character is in the game, the game keeps the browser's own keys away: F5 is a hotkey and loads nothing again. The code is `src/lib/jamera/gameKeys.ts`. On the login page every key is the browser's as usual.

## What each browser gives to the game

| Key | Chrome, in a tab | Chrome, installed as an app or in full screen | Firefox, in a tab | Safari |
|---|---|---|---|---|
| F1 to F10, also F5 | Yes | Yes | Yes | Not tried yet |
| Ctrl or Cmd with 1 to 9 | Yes | Yes | Yes | Not tried yet |
| Ctrl or Cmd + R | Yes | Yes | Yes | Not tried yet |
| Ctrl or Cmd + S, F, P, D | Yes | Yes | Yes | Not tried yet |
| Alt with an arrow (one page back) | Yes | Yes | Yes | Not tried yet |
| Ctrl with an arrow on Windows and Linux | Yes | Yes | Yes | – |
| Ctrl with an arrow on a Mac | **No**, the Mac takes it | **No**, the Mac takes it | **No** | **No** |
| Ctrl or Cmd + W, T, N | **No** | Yes | **No** | Not tried yet |
| Ctrl + Tab, Ctrl + Page Up or Down | **No** | Yes | **No** | Not tried yet |
| Cmd + Q | **No** | **No** in full screen. As an app: not tried | **No** | Not tried yet |

- **Chrome on Linux** was tried with real key presses in a real window, in a tab, as an app window and in full screen (30 December 2026, version 161). Chrome on Windows and on a Mac was read in its source code. Edge is made from the same code as Chrome.
- **Firefox on Linux** was tried the same way in a tab (31 December 2026, version 162), Firefox on Windows and on a Mac was read in its source code.
- **Safari** does not publish which keys it keeps. Only a try on a Mac can fill that column.
- On a Mac the F keys reach the browser only with **Fn**, unless *Use F1, F2, etc. keys as standard function keys* is on in the keyboard settings of the Mac. The numbers 1 to 6 are the same hotkeys.
- Firefox gives W, T, N and Tab to a page in full screen from version 151 on. In Safari and Firefox the way out of full screen is in [play-with-a-controller.md](play-with-a-controller.md).

## Hotkeys with Ctrl and Alt

A player can put a hotkey on almost any key with Ctrl or Alt. What the browser or the system keeps is faint on the Hotkeys page and cannot be chosen. There is one list for all browsers, because the hotkeys belong to the character: what works in Chrome must work in Firefox tomorrow. A key is on offer only when both of these are true:

- With real key presses it reached the game in Chromium **and** Firefox, and nothing else happened. On 31 December 2026 every letter, number, sign, arrow and F key was tried with Ctrl and with Alt, on Linux, in a tab.
- It is not one of the keys that are worth more than a hotkey: see the next table.

| Faint on Windows and Linux | Why |
|---|---|
| Ctrl + N, T, W, Tab, F4 | Neither browser gives them to a page: new window, new tab, close, next tab |
| Ctrl + Q | Firefox on Linux closes at once |
| Ctrl + ; | Firefox on Linux takes the focus away from the game |
| Ctrl + R, F5, L, F6 | Load again, and the address. The page could have them, but whoever presses them means them |
| Ctrl + C, X, V, Z, and 0, -, = | Copy, cut, paste, undo, and the size of the page |
| Ctrl + Space, Ctrl + Esc | The language of the keyboard and the start menu of Windows |
| Alt + D, E, F | The address and the menu, in the lists of Chrome and Edge |
| Alt + B, H, S, T, V | The menus of Firefox on Windows. On Linux the page gets them, Windows is not tried |
| Alt with F keys, Space, Tab, Esc and the key left of 1 | Windows and Linux desktops close, move or change windows with them |

**On a Mac every key with Ctrl or Option is faint**, in every browser: none has been tried there yet. Whoever tries them can take keys out of the list, which is a table in the code beside the hotkeys.

The browsers' own lists: [Chrome](https://support.google.com/chrome/answer/157179), [Edge](https://support.microsoft.com/en-us/microsoft-edge/keyboard-shortcuts-in-microsoft-edge-50d3edab-30d9-c7e4-21ce-37fe2713cfad), [Firefox](https://support.mozilla.org/en-US/kb/keyboard-shortcuts-perform-firefox-tasks-quickly), [Safari](https://support.apple.com/guide/safari/keyboard-shortcuts-and-gestures-cpsh003/mac), [macOS](https://support.apple.com/en-us/102650).

## The ways around

1. **Install the game as an app** (Chrome and Edge): the sign with the arrow at the right of the address, or menu → **Cast, save and share** → **Install page as app**. It gets its own window without tabs, and all the keys above that say Yes.
2. **Full screen** from the login page or the menu does the same in Chrome and Edge. The game asks for each of these keys by name there (`KEPT` in `src/lib/jamera/fullScreen.ts`): without that Ctrl + W still closes the page. Full screen with F11 does not count.
3. **To turn without walking on a Mac:** **Cmd** with an arrow or **Shift** with W A S D. Ctrl with an arrow moves between the desktops there, until it is switched off in the keyboard settings of the Mac (Keyboard shortcuts → Mission Control).

## What stays with the browser on purpose

Copy, cut, paste and undo, zoom, the address (Ctrl or Cmd + L), F11, F12, Alt + F4, and everything with Ctrl and Shift. So **Ctrl + Shift + R** still loads the page again for whoever means it. While you write, the keys that move and mark text work as everywhere.

## Leaving by accident

Whoever reloads or closes the page while a character is in the game is asked first. The browser chooses the words, and asks only after a click or a key in the page. After a reload the login page has the button **Back to** with the name of the last character. The game does not keep the password; the browser can fill it in.
