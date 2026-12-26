# The table of all controls

Made from `src/lib/controls/controller.json`. Change that file, not this page, and run `npx vitest run controlsTable -u`.
For playing, [All buttons on one page](BUTTONS.md) is easier to read.

**What saves a life comes first, then the fight, then the rest.**

## What wins when several things are true

The higher one wins. A button that has nothing to do there goes on to the next one that is true.

| | Situation | Why here |
|---|---|---|
| 1 | A panel or menu is open | Nothing you press in a panel may reach the game behind it. |
| 2 | You have just opened Skills or Battle, and nothing fights you | Only the very next press can close it again; after that every button is itself. |
| 3 | A ladder or a sewer grate in front of you or under you | Leaving may save a life. |
| 4 | A fight: you have a target, something attacks you, or a monster stands right beside you | In a fight every hotkey is a hotkey. |
| 5 | Bodies are open and an item is selected | A fight takes the selection away at once; a press on the D-pad brings it back. |
| 6 | Your kill lies beside you | It comes after a fight, so it never takes a hotkey away in one. |
| 7 | A monster within three tiles | The fight comes before doors, bodies and talking. |
| 8 | Something to use, open, read, eat or talk to in front of you or under you | What you look at comes before a monster far away. |
| 9 | A monster further away | Better than doing nothing. |
| 10 | None of these | What the button always does. |

## Every control

### R3 (the same with L1 or L2 held)

One button for what is around you. A second press within 0.6 seconds after climbing does nothing, so it never leads straight back. A closed door beside a monster opens only through the menu, never by a nervous press.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the line at the bottom of the panel says | What the line at the bottom of the panel says |
| A ladder or a sewer grate in front of you or under you | Climb | Everything you can do on that tile |
| A monster within three tiles | Attack the nearest one, with every further press the next one | Everything you can do on that tile |
| Something to use, open, read, eat or talk to in front of you or under you | Use, open, read, eat or talk | Everything you can do on that tile |
| A monster further away | Attack the nearest one, with every further press the next one | Everything you can do on that tile |
| Otherwise | Show for a moment which tile it tried | Everything you can do on that tile |

- 2026-12-23, #713: One rule for climbing, reading, eating and talking
- 2026-12-26, #990: Attacks the nearest monster first, then each other one in turn
- 2026-12-26, #1026: Climbs first at a ladder, also in a fight
- 2026-12-26, #1013: The same in every set

### L3 (the same with L1 or L2 held)

Always the fight, so that you can stay on a ladder and fight there while R3 leaves.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the line at the bottom of the panel says | What the line at the bottom of the panel says |
| A ladder or a sewer grate in front of you or under you | Next target | Stop attacking |
| A monster within three tiles | Next target | Stop attacking |
| A monster further away | Next target | Stop attacking |
| Otherwise | Next target | Stop attacking |

- 2026-11-30, #559: Press for the next target, hold to stop
- 2026-12-26, #1026: Said clearly: the fight, at a ladder too
- 2026-12-26, #1013: The same in every set

### ✕

The loot button. Another one can be chosen in Hotkeys. Right after a fight it heals first if a healing spell is on it and you are hurt.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the line at the bottom of the panel says | – |
| A fight: you have a target, something attacks you, or a monster stands right beside you | Its hotkey | – |
| Bodies are open and an item is selected | Take the selected item | – |
| Your kill lies beside you | Open your kills around you | – |
| Otherwise | Its hotkey | – |

- 2026-12-24, #789: Loots kills with a hotkey button
- 2026-12-25, #920: Opens every kill around you, and never costs a hotkey in a fight

### ○

Circle goes back wherever there is something to go back from.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the line at the bottom of the panel says | – |
| You have just opened Skills or Battle, and nothing fights you | Close it again | – |
| A fight: you have a target, something attacks you, or a monster stands right beside you | Its hotkey | – |
| Bodies are open and an item is selected | Close the bodies | – |
| Otherwise | Its hotkey | – |

- 2026-12-24, #789: Closes the bodies
- 2026-12-24, #829: Closes Skills or Battle right after you opened them

### □ △ R1 R2

Always a hotkey, at once. With "Repeat while held" on, a spell goes on while the button is down.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the line at the bottom of the panel says | – |
| Otherwise | Its hotkey | – |

- 2026-11-28, #427: Six hotkeys on the pad

### Hold L1, or L2, or L1 and L2, then ✕ ○ □ △ R1 R2

Who holds L1 or L2 wants a hotkey: looting never takes these.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the line at the bottom of the panel says | – |
| Otherwise | Its hotkey | – |

- 2026-11-28, #427: Three more sets with L1, L2 and both

### L1 L2

They only choose the set. A press alone does nothing.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the line at the bottom of the panel says | Goes on while held |
| Otherwise | Choose the set of hotkeys, while held | Goes on while held |

- 2026-11-28, #427: Choose the set
- 2026-12-26, #987: A tap no longer changes the target

### D-pad (the same with L1 or L2 held)

Two directions together walk diagonally. While items are selected the left stick still walks.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the line at the bottom of the panel says | Goes on while held |
| Bodies are open and an item is selected | Choose the item | Goes on while held |
| Otherwise | Walk | Goes on while held |

- 2026-12-23, #745: Walks diagonally with two directions
- 2026-12-25, #920: Moves over the items of open bodies

### Left stick (the same with L1 or L2 held)

Always walks in four directions, whatever else happens.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the line at the bottom of the panel says | Goes on while held |
| Otherwise | Walk | Goes on while held |

- 2026-12-23, #712: The left stick walks, the right stick looks

### Right stick (the same with L1 held)

One turn for each push. While walking it remembers where to look when you stop.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the line at the bottom of the panel says | – |
| Otherwise | Turn | – |

- 2026-11-29, #551: Turns without walking
- 2026-12-23, #712: Looks while the left stick walks

### Hold L2, or L1 and L2, then Right stick

Hold L2 first. A flick is one step.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the line at the bottom of the panel says | Goes on while held |
| Otherwise | Walk diagonally | Goes on while held |

- 2026-12-24, #793: Walks diagonally

### Create

Talking.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the line at the bottom of the panel says | What the line at the bottom of the panel says |
| Otherwise | Chat | Quick phrases |

- 2026-12-25, #919: Press for the chat, hold for quick phrases

### Hold L1, or L1 and L2, then Create

For controllers without a touchpad.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the line at the bottom of the panel says | – |
| Otherwise | Inventory | – |

- 2026-12-25, #919: Opens the inventory

### Hold L2, then Create

On every controller, and nothing anybody presses in a fight: a whole preset must not change by accident.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the line at the bottom of the panel says | – |
| Otherwise | Next preset of hotkeys | – |

- 2026-12-26, #994: Takes the next preset

### Touchpad (the same with L2 held)

The two largest screens on the largest button. With an item of a body selected, the inventory opens on that item.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the line at the bottom of the panel says | What the line at the bottom of the panel says |
| Otherwise | Inventory | Large map |

- 2026-12-23, #755: Opens the inventory
- 2026-12-24, #791: Hold for the large map

### Hold L1, or L1 and L2, then Touchpad

The second way to the next preset, beside L2 + Create.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | What the line at the bottom of the panel says | – |
| Otherwise | Next preset of hotkeys | – |

- 2026-12-26, #994: Takes the next preset

### Options (the same with L1 or L2 held)

Always the way to the menu and back to the game.

| Situation | Press | Hold |
|---|---|---|
| A panel or menu is open | Close it and go back to the game | – |
| Otherwise | Game menu | – |

- 2026-11-28, #427: Opens the menu, and closes everything
