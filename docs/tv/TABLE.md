# The table of all controls

Made from `controller.json` and `keyboard.json` in `src/lib/controls/`. Change those files, not this page, and run `npx vitest run controlsTable -u`.
For playing, [All buttons on one page](BUTTONS.md) is easier to read.

**R2 attacks one monster per pull. R3 uses what is nearby or picks up a loose item, even in a fight.**

In play, a button with two jobs acts on release or when the hold completes. Releasing during the ring cancels except for Use, which still counts as a tap.

R2 counts at 25% travel and resets below 10%. On an on/off trigger, pressing counts once and releasing arms the next press.

Without a touchpad, use L1 + Create for inventory, L2 + Create for presets and Options → Map for the large map.

## Starting hotkeys

The six shared places, before any controller assignment, are exura, exura vita, utevo lux, exana pox, utamo vita, utani hur.

- L1 + ✕ · Loot nearby
- L1 + R1 · Zoom small map in
- L1 + R2 · Zoom small map out

## Panels

The same button works alone or with L1, L2 or both. A listed combination replaces the plain button. A dash in Hold means the press already did its job.

### Game menu

| Button | Press | Hold |
|---|---|---|
| ✕ | Select | – |
| ○ | Back | – |
| □ | - | – |
| △ | - | – |
| L1 | - | – |
| R1 | - | – |
| L2 | - | – |
| R2 | - | – |
| L3 | - | – |
| R3 | - | – |
| Create | - | – |
| Options | Close all | – |
| Touchpad | - | – |
| D-pad | Move | Repeat |
| Left stick | Move | Repeat |
| Right stick | - | – |

### Inventory

| Button | Press | Hold |
|---|---|---|
| ✕ | Use or put down | Pick up |
| ○ | Back | Close inventory |
| □ | Aim | – |
| △ | More | – |
| L1 | Previous section | – |
| R1 | Next section | – |
| L2 | Less | Repeat |
| R2 | More items | Repeat |
| L3 | - | – |
| R3 | - | – |
| Create | - | – |
| Options | Close all | – |
| Touchpad | Close inventory | – |
| D-pad | Move | Repeat |
| Left stick | Move | Repeat |
| Right stick | - | – |
| L1 + Create | Close inventory | – |
| L1 + L2 + Create | Close inventory | – |
| L1 + Touchpad | - | – |
| L1 + L2 + Touchpad | - | – |

### Shop

| Button | Press | Hold |
|---|---|---|
| ✕ | Trade | – |
| ○ | Close shop | – |
| □ | - | – |
| △ | - | – |
| L1 | Buy | – |
| R1 | Sell | – |
| L2 | Less | Repeat |
| R2 | More items | Repeat |
| L3 | - | – |
| R3 | - | – |
| Create | - | – |
| Options | Close all | – |
| Touchpad | - | – |
| D-pad | Choose item or amount | Repeat |
| Left stick | Choose item or amount | Repeat |
| Right stick | - | – |

### NPC conversation

| Button | Press | Hold |
|---|---|---|
| ✕ | Say | – |
| ○ | Bye | – |
| □ | - | – |
| △ | Type | – |
| L1 | - | – |
| R1 | - | – |
| L2 | - | – |
| R2 | - | – |
| L3 | - | – |
| R3 | Say with stick centred | – |
| Create | - | – |
| Options | Close all | – |
| Touchpad | - | – |
| D-pad | Move | Repeat |
| Left stick | Move | Repeat |
| Right stick | Scroll | Continue |

### Chat

| Button | Press | Hold |
|---|---|---|
| ✕ | Select | – |
| ○ | Back | – |
| □ | Private message | – |
| △ | Close tab | – |
| L1 | Previous tab | – |
| R1 | Next tab | – |
| L2 | Earlier draft | – |
| R2 | Send | – |
| L3 | - | – |
| R3 | - | – |
| Create | - | – |
| Options | Close all | – |
| Touchpad | - | – |
| D-pad | Move | Repeat |
| Left stick | Move | Repeat |
| Right stick | Scroll | Continue |

### Large map

| Button | Press | Hold |
|---|---|---|
| ✕ | Walk here | Set or edit marker |
| ○ | Close map | – |
| □ | Centre | – |
| △ | - | – |
| L1 | Floor up | – |
| R1 | Zoom in | – |
| L2 | Floor down | – |
| R2 | Zoom out | – |
| L3 | - | – |
| R3 | - | – |
| Create | - | – |
| Options | Close all | – |
| Touchpad | Close map | – |
| D-pad | Pan | Continue |
| Left stick | Pan | Continue |
| Right stick | Pan | Continue |

### Login

| Button | Press | Hold |
|---|---|---|
| ✕ | Select | – |
| ○ | Back from characters | – |
| □ | - | – |
| △ | - | – |
| L1 | - | – |
| R1 | - | – |
| L2 | - | – |
| R2 | - | – |
| L3 | - | – |
| R3 | - | – |
| Create | - | – |
| Options | - | – |
| Touchpad | - | – |
| D-pad | Move | Repeat |
| Left stick | Move | Repeat |
| Right stick | - | – |

### Aiming a rune

| Button | Press | Hold |
|---|---|---|
| ✕ | Use here | – |
| ○ | Cancel | – |
| □ | - | – |
| △ | - | – |
| L1 | Previous target | – |
| R1 | Next target | – |
| L2 | - | – |
| R2 | - | – |
| L3 | - | – |
| R3 | - | – |
| Create | - | – |
| Options | Close all | – |
| Touchpad | - | – |
| D-pad | Aim | Repeat |
| Left stick | Aim | Repeat |
| Right stick | - | – |

### After dying

| Button | Press | Hold |
|---|---|---|
| ✕ | Continue | – |
| ○ | Continue | – |
| □ | - | – |
| △ | - | – |
| L1 | - | – |
| R1 | - | – |
| L2 | - | – |
| R2 | - | – |
| L3 | - | – |
| R3 | - | – |
| Create | - | – |
| Options | Continue while connected | – |
| Touchpad | - | – |
| D-pad | - | – |
| Left stick | - | – |
| Right stick | - | – |

## What wins when several things are true

The higher one wins. A button that has nothing to do there goes on to the next one that is true.

| | Situation | Why here |
|---|---|---|
| 1 | A panel or menu is open | Nothing you press in a panel may reach the game behind it. |
| 2 | You have just opened Skills or Battle, no monster is within three tiles, and nothing hurt you for five seconds | Only the very next press can close it again; after that every button is itself. |
| 3 | The Battle list has the D-pad, after holding R3 | Who opened it wants to choose somebody. Walking with the stick, the shoulder buttons and every set with L1 or L2 go on. |
| 4 | A way up or down underfoot, including a rope spot with a rope | Use climbs even with a body or monster on the tile. |
| 5 | Bodies are open and an item is selected | A fight that begins takes the selection away at once. Only a press on the D-pad brings it back, and in a fight it goes again after 2.5 seconds. |
| 6 | Bodies are open and nothing is selected | Only the D-pad has a job here: it brings the selection back. |
| 7 | A fight: you have a target, something attacks you, or a monster stands right beside you | Loot prompts yield to combat hotkeys. |
| 8 | Your kill lies beside you | It comes after a fight, so it never takes a hotkey away in one. |
| 9 | Another monster than your target within three tiles | Only Attack considers monsters. |
| 10 | A known use or loose item nearby | Face a fixed object to prefer it over a ladder beside you. |
| 11 | A monster further away | Attack also reaches monsters further away. |
| 12 | Anybody the Battle list shows: a monster, a player or an NPC | The list needs somebody to choose. |
| 13 | Walking or standing still | What the button always does. |

## Every control

### R3 (the same with L1 or L2 held)

Climb underfoot first. Then try fixed objects, signs, NPCs or ways up and down ahead, other ways up and down, then other fixed objects, signs or NPCs around you. Bodies, loose containers and food come next, ahead, underfoot, then around you. Prefer the smallest turn, right on ties. Then greet a more distant NPC within hearing. Only when none of these applies, pick up the top item ahead, underfoot or around you, in that order. Never guess or attack.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | What the panel's own line says |
| The Battle list has the D-pad, after holding R3 |  | Close the list, or give the D-pad back |
| A way up or down underfoot, including a rope spot with a rope | Climb |  |
| A known use or loose item nearby | Use, open, read, eat, talk or pick up |  |
| Anybody the Battle list shows: a monster, a player or an NPC |  | Battle list: choose somebody with the D-pad |
| Otherwise | Nothing to use | Everything you can do on that tile |

- 2026-12-23, #713: One rule for climbing, reading, eating and talking
- 2026-12-26, #990: Attacks the nearest monster first, then each other one in turn
- 2026-12-26, #1026: Climbs first at a ladder, also in a fight
- 2026-12-26, #1013: The same in every set
- 2026-12-27, #1038: Hold for the Battle list; the menu of the tile comes with △ there, or at once when nobody is around. With the list open a press attacks nobody
- 2026-12-27, #1063: Climbs at a rope spot too, with a rope that is worn, in a hand or in an open bag
- 2026-12-30, #1279: Pick up with one press when nothing else needs it. Hold the D-pad in Move to aim across the visible map

### L3 (the same with L1 or L2 held)

Change or stop the attack in any set.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | What the panel's own line says |
| A way up or down underfoot, including a rope spot with a rope | Next target | Stop attacking, following and walking |
| Another monster than your target within three tiles | Next target | Stop attacking, following and walking |
| A monster further away | Next target | Stop attacking, following and walking |
| Otherwise | Next target | Stop attacking, following and walking |

- 2026-11-30, #559: Press for the next target, hold to stop
- 2026-12-26, #1026: Said clearly: the fight, at a ladder too
- 2026-12-26, #1013: The same in every set

### ✕

The loot button. Another one can be chosen in Hotkeys. Right after a fight it heals first if a healing spell is on it and you are hurt.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | – |
| The Battle list has the D-pad, after holding R3 | Attack the chosen one. A player who did nothing to you takes holding it for a second | – |
| Bodies are open and an item is selected | Take the selected item | – |
| A fight: you have a target, something attacks you, or a monster stands right beside you | Its hotkey | – |
| Your kill lies beside you | Open your kills around you | – |
| Otherwise | Its hotkey | – |

- 2026-12-24, #789: Loots kills with a hotkey button
- 2026-12-25, #920: Opens every kill around you, and never costs a hotkey in a fight
- 2026-12-27, #1038: Attacks who is chosen in the Battle list

### ○

Circle goes back wherever there is something to go back from.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | – |
| You have just opened Skills or Battle, no monster is within three tiles, and nothing hurt you for five seconds | Close it again | – |
| The Battle list has the D-pad, after holding R3 | Back to the game | – |
| Bodies are open and an item is selected | Close the bodies | – |
| A fight: you have a target, something attacks you, or a monster stands right beside you | Its hotkey | – |
| Otherwise | Its hotkey | – |

- 2026-12-24, #789: Closes the bodies
- 2026-12-24, #829: Closes Skills or Battle right after you opened them
- 2026-12-27, #1038: Leaves the Battle list

### □

While an item in a body is selected it goes to the floor under you, the whole pile. While you choose somebody in the Battle list it opens the menu of that one. Otherwise a hotkey, at once. With "Repeat while held" on, a spell goes on while the button is down. An empty one only shows a hint.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | – |
| The Battle list has the D-pad, after holding R3 | Everything else you can do with the chosen one | – |
| Bodies are open and an item is selected | Drop the selected item on the floor | – |
| Otherwise | Its hotkey | – |

- 2026-11-28, #427: Six hotkeys on the pad
- 2026-12-27, #1038: Opens the menu of who is chosen in the Battle list
- 2026-12-27, #1051: Drops the selected item of a body

### △

While an item in a body is selected it is used right there, without taking it first. An item without a use does nothing, so a quick second press never casts a spell. While you choose somebody in the Battle list it leads to the menu of the tile. Otherwise a hotkey, at once. With "Repeat while held" on, a spell goes on while the button is down. An empty one only shows a hint.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | – |
| The Battle list has the D-pad, after holding R3 | Everything you can do on the tile in front of you or under you | – |
| Bodies are open and an item is selected | Use the selected item where it lies, for example eat it | – |
| Otherwise | Its hotkey | – |

- 2026-11-28, #427: Six hotkeys on the pad
- 2026-12-27, #1038: Leads from the Battle list to the menu of the tile
- 2026-12-27, #1051: Uses the selected item in a body

### R2

One pull takes the next monster. The spell in slot 6 stays saved for the keyboard and phone.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | – |
| Otherwise | Attack the next monster | – |

- 2026-11-28, #427: Six hotkeys on the pad

### R1

Always a hotkey, at once. With "Repeat while held" on, a spell goes on while the button is down. An empty one only shows a hint.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | – |
| Otherwise | Its hotkey | – |

- 2026-11-28, #427: Six hotkeys on the pad

### Hold L1, or L2, or L1 and L2, then ✕ ○ □ △ R1 R2

Who holds L1 or L2 wants a hotkey: looting never takes these. Where offered, choose what L1 + ✕ takes in Settings → Gameplay → What to loot. With "Repeat while held" on, a spell goes on while the button is down. An empty one only shows a hint.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | – |
| Otherwise | Its hotkey | – |

- 2026-11-28, #427: Three more sets with L1, L2 and both
- 2026-12-27, #1055: L1 with R1 and R2 zooms the small map, until you choose something else
- 2026-12-28, #1139: L1 with ✕ starts with Loot nearby

### L1 L2

They only choose the set. A press alone does nothing.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | Goes on while held |
| Otherwise | Choose the set of hotkeys, while held | Goes on while held |

- 2026-11-28, #427: Choose the set
- 2026-12-26, #987: A tap no longer changes the target

### D-pad (the same with L1 or L2 held)

Two directions together walk diagonally. While it chooses items or names the left stick still walks.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | Goes on while held |
| The Battle list has the D-pad, after holding R3 | Choose the name above or below | Goes on while held |
| Bodies are open and an item is selected | Choose the item, or bring the selection back | Goes on while held |
| Bodies are open and nothing is selected | Choose the item, or bring the selection back | Goes on while held |
| Otherwise | Walk | Goes on while held |

- 2026-12-23, #745: Walks diagonally with two directions
- 2026-12-25, #920: Moves over the items of open bodies
- 2026-12-27, #1038: Chooses a name in the Battle list

### Left stick (the same with L1 or L2 held)

Held into a corner it walks diagonally, for whom moves the thumb there and stays, not for whom rolls it from up to right. A click of L3 changes nothing, and a diagonal of the right stick goes first.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | Goes on while held |
| Otherwise | Walk | Goes on while held |

- 2026-12-23, #712: The left stick walks, the right stick looks
- 2026-12-30, #1277: Walks diagonally too

### Right stick (the same with L1 held)

One turn for each push or new direction. While walking it remembers where to look when you stop.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | – |
| Otherwise | Turn | – |

- 2026-11-29, #551: Turns without walking
- 2026-12-23, #712: Looks while the left stick walks

### Hold L2, or L1 and L2, then Right stick

Hold L2 first. A flick is one step.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | Goes on while held |
| Otherwise | Walk diagonally | Goes on while held |

- 2026-12-24, #793: Walks diagonally

### Create

Talking.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | What the panel's own line says |
| Otherwise | Chat | Quick phrases |

- 2026-12-25, #919: Press for the chat, hold for quick phrases

### Hold L1, or L1 and L2, then Create

For controllers without a touchpad.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | – |
| Otherwise | Inventory | – |

- 2026-12-25, #919: Opens the inventory

### Hold L2, then Create

On every controller, and nothing anybody presses in a fight: a whole preset must not change by accident. With only one preset the game says so.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | – |
| Otherwise | Next preset of hotkeys | – |

- 2026-12-26, #994: Takes the next preset

### Touchpad (the same with L2 held)

The two largest screens on the largest button. With an item of a body selected, the inventory opens on that item.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | What the panel's own line says |
| Otherwise | Inventory | Large map |

- 2026-12-23, #755: Opens the inventory
- 2026-12-24, #791: Hold for the large map

### Hold L1, or L1 and L2, then Touchpad

The second way to the next preset, beside L2 + Create.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the panel's own line says | – |
| Otherwise | Next preset of hotkeys | – |

- 2026-12-26, #994: Takes the next preset

### Options (the same with L1 or L2 held)

Always the way to the menu and back to the game.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | Close it and go back to the game | – |
| Otherwise | Game menu | – |

- 2026-11-28, #427: Opens the menu, and closes everything

## The keyboard

These are the starting keys of the game. On a computer, Menu → Hotkeys → Keyboard changes them. On Mac, Ctrl and Option are unavailable for assignments, including Alt + Q. In the chat strip on a computer, letters and numbers write while the field has focus. F1 to F6 still play. While a window that takes the keys is open, like Settings, a shop, a trade, a book, the large map or a menu of a tile, no key reaches the game and nobody walks; it has some keys of its own, like the arrows, Space and Tab. The bars, the battle list, the inventory and open bags stand beside the game, and every key goes on there. The numbers and letters count by their place on the keyboard, so they are the same places on a French or a German one. Alt changes only Q, and Shift only W A S D when walking. With Ctrl no letter starts a walk, and with Cmd no key at all, so that nobody gets used to Ctrl beside W, which closes a browser tab. While a character is in the game, what the browser would do with F1 to F10, with Ctrl or Cmd and with Alt is held back where it can be (src/lib/jamera/gameKeys.ts, docs/browser-keys.md). Cmd also ends a walk, because a Mac does not tell which key is let go while it is down. With Cmd no key is a shortcut.

| Key | What it does | Why | Since |
|---|---|---|---|
| Arrows or W A S D | Walk | W A S D leave the right hand for the mouse. That is why no shortcut is on these letters. On the numpad 8, 6, 2 and 4 walk too, as in the original game. | 2026-05-14, #77: Walk<br>2026-12-11, #654: The numpad too |
| Q E Z C | Walk diagonally (numpad 7 9 1 3 too) | As in the original game: the four letters at the corners of W A S D, and the corners of the numpad. Each lies on the side it walks to. The numbers of the numpad are no hotkeys. | 2026-12-11, #654: The numpad walks diagonally<br>2026-12-27, #1086: Q E Z C too. Q was the next set of hotkeys before |
| Shift + W A S D | Turn in place (Ctrl or Cmd + arrow too) | An attack that goes forward needs the right direction. Ctrl with an arrow is as in the original game; on a Mac the system takes that, so there it is Cmd. The letters turn with Shift, because Ctrl + W closes the tab. Who walks with a letter held and then presses Shift walks on, to use the second set. | 2026-11-28, #429: Ctrl + arrow<br>2026-12-27, #1086: Shift + W A S D, and Cmd + arrow |
| 1–6 | Action bar (F1–F6 work while writing too) | The numbers lie beside W A S D, so the left hand walks and heals. F1 to F6 are further away, but everybody knows them from the original game, and they are the same six. A number in the chat is only a number: whether one types or plays is always to be seen. An empty key shows a hint. Click an empty square on the action bar or right-click any square to edit it. | 2026-11-28, #430: F1 to F3 cast the hotkeys<br>2026-12-27, #1045: F1 to F6, and 1 to 6 as well, in the order of the round buttons: healing, attack, light |
| Shift + 1–6 | The hotkeys of the second set | Six more without turning to another set. It is always the second set, whichever is on the screen, and only with the numbers, not with F1 to F6. Not with Ctrl, Cmd or Alt, because browsers change their tabs with those and a number. | 2026-12-27, #1045: The second set |
| R | Next set of hotkeys | Beside E, on the first letter there that does not walk. It goes round the first set and every other one with something in it, so for somebody who only uses the first it changes nothing. Everybody else sees at once which set is on. Whoever uses a controller in between is back on the first set. | 2026-12-27, #1045: The next set, on Q<br>2026-12-27, #1086: On R, because Q walks diagonally |
| Space | Attack the next monster | The largest key, under the thumb of the hand that walks: changing the target is the most urgent thing after a hotkey. A button that one went to with Tab is pressed instead, and in the menu and the list of friends it attacks nobody. | 2026-12-27, #1098: The next monster |
| Alt + Q | Loot nearby | Q alone walks. With Alt it loots bodies on your tile and the eight around it. Where offered, right-click the loot bag or open Settings → Gameplay → What to loot. | 2026-12-28, #1139: Loot nearby |
| I | Open and close your inventory | The first letter, as in many other games. It lies away from the keys that walk, because nobody needs it in a hurry. It does nothing in the menu and the list of friends. | 2026-12-27, #1066: The inventory |
| M | Open the large map | The first letter, as in many other games. In the map the same key sets a marker, but only when it is pressed again: held, it is still the press that opened the map. Esc closes the map. It does nothing in the menu and the list of friends. | 2026-12-27, #1066: The large map |
| Enter | Write in chat, then send and play | With an empty field you just return to play. With the focus on a button it presses that button. Only the menu button leaves it to the chat once the menu is closed, unless one went there with Tab. | 2026-11-28, #430: Opens the chat |
| Shift + Enter | Keep chatting after sending, or return to play | Clicking the sign in the strip does the same. Esc or leaving the field also gives the keys back to the game. | 2026-12-28, #1082: Keep chatting after sending |
| Esc | Keep draft, close window or stop talking, attacking, walking | In the chat strip it leaves the text for later. Otherwise it closes the top window or the last pane you opened. With nothing open it says goodbye to an NPC you talk with, and only then does it stop attacking, following and walking. A walking key that is still held goes on. | 2026-12-10, #643: Stops everything<br>2026-12-13, #663: Closing a window with it no longer stops the attack<br>2026-12-27, #1102: Closes what was opened last<br>2026-12-27, #1127: Ends a talk with an NPC |
| F10 | Show controls | F11 and F12 belong to the browser, F1 to F6 are hotkeys. Pressed again it closes the list. | 2026-11-28, #430: Shows all keys |
