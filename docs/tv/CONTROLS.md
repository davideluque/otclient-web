# Playing with a DualSense

Looking for one button? [All buttons on one page](BUTTONS.md).

These pages use PlayStation names. Any controller works: actions belong to a button's **position**, and the game draws the names of the pad in use.

## Other controllers and computers

On a computer, plug in a controller and press any button. Controller support loads then (players without one download nothing extra), and the press already connects it. No address options are needed; `?gamepad=0` turns this off and `?gamepad=1` loads it up front. Keyboard and mouse keep working. Only a new button press or a stick push past the walking dead zone switches to the controller; stick drift or a button held while you use the mouse does not. Unplugging returns to the keyboard and mouse and says so in a note (the TV asks you to reconnect); connecting it again and pressing a button resumes.

| Position | PlayStation | Xbox | Nintendo | Unknown pad |
|---|---|---|---|---|
| Bottom | ✕ | A | B | Bottom |
| Right | ○ | B | A | Right |
| Left | □ | X | Y | Left |
| Top | △ | Y | X | Top |
| Shoulders | L1 R1 | LB RB | L R | L1 R1 |
| Triggers | L2 R2 | LT RT | ZL ZR | L2 R2 |
| Stick press | L3 R3 | LS RS | LS RS | L3 R3 |
| Left centre button | Create | View | − | Select |
| Right centre button | Options | Menu | + | Start |

The family comes from the name the browser reports for the pad (its vendor: Sony, Microsoft or Nintendo). With two controllers, names follow the one pressed last. If the names look wrong, for example when Steam presents a PlayStation pad as an Xbox one, choose **Hotkeys → Fix a wrong button**: Automatic, PlayStation, Xbox or Nintendo. The manual choice wins. Xbox and Nintendo pads have no touchpad, so its binding row is hidden. Saved spell layouts carry over between families. The Xbox, PS and Home buttons belong to the system.

**Interface size.** One setting for everything on the screen: Small, Medium (the start) or Large, behind the cog on the login page or under **Settings → Display → Interface size**. It counts for the login page and the game, on a computer and on a TV, and the device remembers it. A computer has the arrangement of the TV, without its margins. The controller never changes the size: taking it shows its buttons and hides the ones for a finger, and a click, a key or a clear mouse movement brings those back. A slight touch of the mouse does not. Phones, tablets and very small windows have a view of their own, without this setting. For developers: every length is a multiple of `--gp-u` or `--px`, and both follow one factor, `--size`, in `src/lib/ui/gamePanel.css`. `scripts/e2e-one-size.mjs` fails when a part does not grow with the rest. **Full screen** on the login page and in the game menu asks the browser for full screen; browsers may refuse it from a controller button, and the game then names the keyboard shortcut (F11, or Ctrl+Cmd+F on a Mac). It stays on until **Leave full screen** in the menu. No controller button ends it: in Chrome and Edge the game also keeps Escape, which some programs send for ○ and Options, so there only holding Escape leaves. In Safari and Firefox one Escape on the keyboard ends it, and the game says so. Standby handling, the 5% margins and the LG remote keys stay TV only.

**Server button.** When two servers are configured, **Server: Live** or **Server: Local** stands small at the bottom right of the login pages. Going down past the last row reaches it; press ✕ to change server. On a small window it is below the panel. It is hidden while the page connects and in the game. With a second server in `.env.tv.local` (Canary), a new device opens on that one; `OT2_FIRST=0` changes it. The device remembers your choice. If the browser stops seeing the controller after the change, press any button once.

## On the TV

If the app offers **Live server** and **Local server**, it opens the marked one after two seconds. Move with the D-pad or left stick to stop the countdown, then press ✕ (or OK on the remote).


Press and release any button on the paired pad. On the login screen the most likely choice is already selected: the character you played last, or the first empty field. Move with the D-pad or left stick and press ✕ to select. On a field, press ✕ to open the on-screen keyboard. Clicking a field with the remote or mouse gives it native text focus. Number fields open a number pad. The keyboard is laid out like a real one, with **Done** where Enter is, and has the same buttons everywhere; each stands on its key. ✕ types, □ deletes one character and everything after one second (so does ✕ held on **Delete**), R1 is a space where spaces are allowed, and holding R2 shows the password. Capitals (L1) and symbols (L2) are there while you hold the button: the characters change on their keys and the selected key stays where it is. To keep them on, press ✕ on **Shift** or **Symbols**; the key stays lit until you press ✕ on it again. Options is done, ○ cancels. In the chat both keep the text, and R2 sends it. △ is done as well; in the login it goes to the next field, and logs in after the password. Every one of these is also a key, so the D-pad and ✕ are enough. Choose **Done** to return to the form. Select **Log in**, then your character. If the game server is full, its message and retry countdown appear. Press ✕ on **Cancel queue** to return to login, or wait to retry the same character. **Remember me on this TV** saves the account and password on the TV without encryption; anyone who uses it can play. Turning it off erases both. With a remembered login, and after every logout, the game goes straight to your characters. Below them, **Back to login** (or ○) opens an empty login page, where ○ leads back, and **Forget this login** erases what was saved. The selected character stands in the town behind the page once you have played it on this device.

After an unexpected connection loss the game goes back to the same character by itself. The last picture of the game stays, with a small **Back in a moment…**. If that takes longer than 8 seconds, **Connection lost** comes over it and shows the reason, the attempt and a countdown. It tries at once, then after 1, 2 and 4 seconds, every 8 seconds for the first half minute and then every 15, for about two minutes.

- **Try now** (selected, ✕) skips the wait. **Return to login** (or ○) stops. For the first second and a half the controller cannot choose Return to login, so a button you were pressing in the game does nothing.
- After the last attempt, after a login block, or when you had not played for 10 minutes, it waits for you to choose **Reconnect**.
- A wrong password, a ban or a similar refusal stops at the login form with the server's text. While the server is off, the login keeps trying by itself in the same way. Logging out and dying never reconnect.

**Tap and hold.** A hold takes half a second by default. Change it in **Hotkeys → Hold duration**. Releasing during the ring cancels, except that Use still works until the hold completes. A button with only one job acts at once.

| During play | What happens |
|---|---|
| D-pad | Walk north, east, south or west. Release to stop issuing steps. The D-pad wins over the left stick. |
| D-pad, two directions | Walk diagonally: hold up and right together for north-east, and so on. It takes 0.1 s, so rolling your thumb from up to right only turns. Let go of one to walk straight on. A diagonal costs two steps of time, as on the server. While an open container has the focus, the D-pad moves in that container instead. |
| Left stick | Walk. Hold it into a corner to walk diagonally: more than 25° off straight, or 28° while you already walk straight, for 0.09 s, so rolling your thumb from up to right only turns. The diagonal then stays until the stick is 15° from straight. A flick is one step. Clicking L3 does not start a walk or change its direction. |
| Walk + right stick | The left stick (or D-pad) alone decides the path: the right stick never changes it. While walking, the right stick remembers where to look. When the walk stops the character faces that way (the direction it points, or the last one it pointed while walking), and just before a spell aimed where you face (strikes, waves, beams, Wild Growth) it turns that way first. If any right-stick direction is assigned to something other than turning, the stick keeps that assignment while walking. |
| Hold L2 + right stick (LT on Xbox, ZL on Nintendo) | Walk diagonally: north-east, south-east, south-west or north-west, whichever is closest to the stick. A flick is one step; holding walks on. It wins over the left stick and the D-pad. Within 15° of straight up, down, left or right nothing is chosen, so tilt it clearly into a corner; the chosen diagonal then stays until the stick is 5° from straight, so a wobbling thumb does not interrupt the walk. While L2 is held the right stick turns nothing, and after L2 it aims again once you have let go of the stick. The L2 spells work as always and letting go of L2 does nothing. A stick already held for 0.15 s to look around does not start a walk when you press L2 for a spell. Only during play, not while a container, panel or menu has the controller. |
| ✕, ○, □, △, R1 | Use the hotkey shown. A dimmed spell is cooling down. |
| ✕ beside your kill | Loot it: ✕ opens your kills around you, ✕ again takes the selected item, the D-pad moves, ○ closes. The buttons say **Loot**, **Take** and **Close** while this works. See **Loot a corpse**. Choose another button in Hotkeys. |
| L1, L2, or both | Hold for six hotkeys each, including R2. |
| L1 + ✕ | **Loot nearby** takes items from bodies on your tile and the eight around it if the server allows it. Change the button in **Hotkeys → Actions**. |
| Settings → Gameplay → What to loot | Where offered, choose **Everything**, **All but my list** or **Only my list** with left, right or ✕. Add items through △ **More** in your inventory or the tile options. Move down to a row and press ✕ to remove it. ○ goes back. |
| Right stick | Standing still, without L2: face north, east, south or west, one turn per push. Release it, or push another way, to turn again. Each direction can be reassigned in Hotkeys. In full chat it scrolls messages instead, and closing chat with the stick held does not turn you. A stick that slips while you click R3 turns nothing until it is let go. |
| R2 or L3 | Attack the next monster once per press. Hold L3 to stop. R2 fires at a quarter pull and resets below a tenth. |
| R3 | Use ignores monsters. First climb underfoot (rope spots need a rope), then try a fixed object, sign, NPC or climb ahead, other climbs, then other fixed objects or NPCs nearby, then signs. Bodies, loose containers and food come next, ahead, underfoot, then beside you. Prefer the smallest turn, right on ties. The line names what you’ll use. |
| Hold R3 | Open the battle list, or the tile menu if nobody is around. D-pad selects a name, ✕ attacks, □ shows more, △ opens tile actions and ○ goes back. The left stick still walks. |
| ✕ on a player in the battle list | With secure mode off, or when they attacked you first, one press attacks. Otherwise hold ✕ for a second while the name fills up; a short press attacks nobody. Secure mode is then off **for this fight only**: a red fist stands in the row of conditions for as long as it is off. It comes back when the fight ends in any way: they are dead or out of sight, you stop, you choose somebody else, you die, you log out or the connection breaks. Your own choice in Settings is never changed. Members of your party and guild cannot be attacked here. |
| Talking | If there is nothing to use within reach, R3 greets a more distant NPC within hearing before picking anything up. |
| R2, R3, L3, Create, touchpad | Set a press and a hold in **Hotkeys**. **Reset** restores the button. Assign **Attack** or **Use** to any hotkey. |
| Touchpad press, or L1 + Create | Open or close **Inventory**. The game menu opens the same screen. |
| **Pick up** | When there is nothing to use and nobody to talk to, press R3 to take the marked item or pile into your backpack. It looks ahead, underfoot, then around you, including diagonals. To take food or bags, hold R3 and choose **Pick up**. If the battle list opens, press △ **This tile** first. For other tiles choose **Pick up underfoot** or the direction of the item. |
| **What lies here** in the tile menu | On servers that support it, choose this on a tile with loose items to open **On the ground**. It shows up to 30 items, starting at the top. Take some and open it again to see more. |
| **Move** in the tile menu (hold R3, then △ when somebody is around) | You can also move bodies and large objects you cannot pick up. Hold the D-pad to move the ring across the visible map on this floor. ✕ moves the item there if the server allows it, □ puts it in your backpack if you can carry it and ○ cancels. |
| **Push** in a creature’s menu | Hold R3, choose a player, monster or NPC in the battle list and press □ **More**. Choose **Push**, then use the D-pad to choose a marked tile. ✕ pushes and ○ cancels. |
| Hold the touchpad, or **Map** in the game menu | Open the **large map** of everything you have explored. Both sticks and the D-pad move it, L1 / L2 go a floor up / down, R1 / R2 zoom in / out, Square (**Center**) goes back to you, and Cross walks to the place in the middle on your own floor. Hold Cross to set a marker there: choose a picture and write a few words. Hold Cross on a marker to edit it; Triangle deletes it there. Markers are saved on this device for each character. With a mouse, right-click sets a marker; with a finger, hold; on a keyboard, M. Moving yourself stops the walk. Circle or the touchpad closes the map. With a mouse: drag, scroll and click. Controllers without a touchpad use the menu, or **Map** assigned to any button in **Hotkeys**. |
| Options | Open the game menu. Press it again from any menu, including Settings or Hotkeys, to return to the game. |
| Circle right after opening **Skills** or **Battle** | Closes that pane again. Once you walk or press anything else the pane stays open and Circle is your hotkey; in a fight it always is. The switch in the menu shows which panes are open. |
| Create | **Tap** opens the chat. **Hold** opens the quick phrases: a small panel at the bottom, so the world and the chat stay in view. ✕ says the selected phrase. When an NPC is near enough to hear you, the panel stays open after hi, trade, yes, no and bye, so you can say several in a row; any other phrase closes it. Below the phrases you can write something else: **Say** says it once, **Save** keeps it as a phrase. △ removes the selected phrase of your own. ○ closes the panel. In a container Create takes everything instead. |
| L2 + Create, or L1 + touchpad | The next **preset** of hotkeys; the line at the bottom says its name. L2 + Create is there on every controller. Both can be changed in **Hotkeys**. |
| L1 + Create | Open or close the inventory, on every controller. |

A control with only a press assignment fires immediately.

**A new character** without a vocation starts with two hotkeys that work from level 1: ✕ heals (`exura dis`) and □ is a fire wave (`exevo dis flam hur`). From level 8, when you have a vocation, the first set also gets a potion on ○ if the button is free.

### Inventory

Equipment and **Fighting style** are on the left. Up to two bags fit beside them. A body or depot counts as a bag. Opening a third closes the oldest one except your main backpack.

| Button | What it does |
|---|---|
| D-pad, L1 / R1 | Move between slots or jump to the previous or next section. |
| L2 / R2 | Choose how much of a pile to move or drop. Without both triggers, use **More** to select one, half or all. |
| Tap ✕ | **Open** a bag or **Use** the item. Eat food, put on equipment or move a worn item to the backpack. When the game files don't say where to wear it, use **More → Move** to choose a slot. In a trade, ✕ offers the item. |
| ✕ for an item that needs a target | Tap to aim on the map, starting on yourself. Press ✕ again to use it on yourself, or move the crosshair with the D-pad and press ✕. L1 / R1 cycle through targets. Hold ✕ in the inventory to use it on yourself immediately. |
| Tap □ | Drop the chosen amount under you. |
| Hold □ | Choose a place on the map with the D-pad. ✕ drops the shown amount there. ○ returns to the same item and amount. |
| △ **More** | Look, use with a target, put the item on a hotkey or move the chosen amount to a bag. **Move** lets you choose an exact slot with the D-pad and ✕. Put an item on the top row of an inner bag to move it to the outer one. |
| ○ | Cancel a move, go back to the outer bag or close the inventory. Inside a bag or during a move, hold ○ to close in one step. |
| ✕ on **Fighting style** | Choose **Full attack**, **Balanced** or **Full defense**, or switch **Chase** or **Secure mode**. A filled button is on. The gold frame shows where the cursor is. Settings uses the same choices. |

On servers with quivers, wear the quiver in the right hand. ✕ opens it. The line under the bars shows how many arrows are left.

### Item hotkeys

In the inventory, select an item and choose **More → Put on a hotkey…**, then pick a button. Or open **Hotkeys → Change… → Items** for what you wear and what's in your open bags. Each press uses one item, even with the bag closed. The button shows the number left when known and dims when you run out.

Drink a potion without losing your target, or use a rune on the one you're attacking. With **You choose the target**, move the crosshair with the D-pad, press ✕ to use the item or ○ to cancel.

In menus, ✕ selects and ○ goes back. The line at the bottom of a panel names its buttons, and only the panel in front shows one. Settings opens with its first setting selected.

| In Settings | Does |
|---|---|
| Up / Down | Moves between settings; from the last one a new press goes to the first |
| Left / Right | Changes the selected setting: previous or next choice, slider down or up, switch off or on |
| ✕ | Opens a row with an arrow, or turns a switch on or off. It never changes another value |
| △ | Puts the selected setting back to its default. Shown only when it was changed |
| L1 / R1 | Previous / next section |
| ○ | Closes Settings |

The remote's arrow keys and a keyboard work the same way; as they have no L1 and R1, Up from the first setting goes to the section tabs, where Left and Right change section and Down goes back in. One or two sentences under the list explain the selected setting. Returning from calibration, the button test or Hotkeys lands on the setting it was opened from. The right stick scrolls long text: chat messages, the changelog, a book or a sign. Where nothing else can be selected, Up and Down scroll it too. The PS button belongs to the system.

| Game menu | What you can do |
|---|---|
| Hotkeys | Pick a button to see its assignment. ✕ changes it, □ clears it and △ toggles spell repeat (not on R2 alone). Hold L1, L2 or both for other sets. Each character has up to five presets. **+ New** copies one and R1 switches. Plain R2, the sticks, Create and the touchpad are shared across presets and characters. |
| Settings → Gameplay → How are you playing? | Not on a TV. **Automatic** shows the buttons and hints of what you used last. A fixed choice stays, also when something else is touched. |
| Hotkeys → Test the buttons | Inspect every mapped button and both sticks. Hold a button: a ring fills, and the line says **Tap**, **Let go too early** or **Hold**. Left and right change the hold duration. Hold Options and press ○ to leave, or use remote Back. Automatic or recovery calibration opens this screen after saving. Calibration started in Hotkeys returns there. |
| Hotkeys → Fix a wrong button → Calibrate controller | Follow the prompts for that device. Release each control and let it settle. Use **Skip** for an unavailable control. Finish after assigning select, back, four directions and Options. |
| Inventory | Opens the inventory screen with the controller; with a pointer it shows the side pane. |
| Character | Your figure, name, level and vocation, then **Look at yourself**, **Outfit** and **Skills**. Under **How you fight** ✕ chooses **Full attack**, **Balanced** or **Full defense**, and the view stays open. ○ goes back to the menu, Options closes it. |
| Character → Skills, Battle, Close containers | Show or hide passive information panes, or close the open containers. Skills stands at the left under the bars. The battle list stands under the map, or at the left (Settings → Display → Battle list), and says how many more creatures there are. Your target is first, then the other monsters, players and NPCs, each nearest first. Walking continues. |
| Quest log | Only on a server that has one, such as Canary. The D-pad goes through your quests, ✕ opens one, ○ goes back and closes. |
| Character → Outfit | L1/R1 change the part: Outfit, Addons (if you have any), Head, Body, Legs, Feet. The D-pad or left stick moves through the names or the colours, and the large picture follows at once. ✕ wears the look, from any part. On an addon, left and right switch it on and off. □ makes a random look. L2/R2 turn the character. ○ leaves without changing anything. |
| Chat, VIP, Changelog | Open the full conversation, contact list or game updates. |
| Hotkeys | Keys 1–6 (or F1–F6) and the phone buttons keep their spells, including the sixth one shared with R2. On a phone, the red attack button sits in the middle of the six hotkeys. Shift selects the second set and R cycles sets. |
| Settings | Four sections, changed with L1 / R1: Gameplay, Display, Sound and Advanced. The D-pad moves, left / right or **L2 / R2** changes the value, on and off too, Cross turns a switch over, and Triangle restores the default. Display → **Show FPS and ping** (on from the start) has them in two rows under the minimap: **Ping** is the whole way to the game server and back. `~` marks an estimate, and `38–140 ms` means usually 38, at worst 140 in the last 5 seconds. For testers, Advanced → **Show Busy below the ping** adds the longest the device itself kept things waiting in the last seconds, and `--metrics` still shows every number. In Display, choose Follow the game to adjust Brightness at night, or Fixed to adjust Brightness. Advanced calibrates, restores or forgets the controller and forgets the explored map; each asks first and says when it is done. The selected setting is explained under the list. |
| Log out | Leave the current game. |

**Bags with the remote's pointer or a finger.** In the window of a dead body one click takes an item, the whole pile. In any other bag a click opens the menu of the item, and a press that stays opens it everywhere: one button is enough. A mouse can do more: [touch-mouse-keyboard.md](../touch-mouse-keyboard.md). The menu uses, wears, drops or trades the item, moves it to another open bag or the depot (**Move to …**), and with **Only a part…** you first choose how many. **⬆** goes back to the outer bag; a body or a bag on the floor has none, so there is only **✕**, which closes it.

The remote and a USB keyboard remain available. Use the remote's **green key** for controller recovery, including recalibration, standard mapping, forgetting the pad and continuing without one. On the host, `npm run tv:launch -- --reset-pad` clears saved controller profiles on the next launch. For deployment, connection drops and recording device observations, follow [the hardware checklist](TOMORROW.md).


On a calibrated eight-way D-pad hat, rolling across a diagonal follows the newly pressed direction in the game and in menus.

### Leave a fight

Press R2 or tap L3 for one monster. When it dies or leaves sight, press again for another.

With **Stop chasing when you walk** enabled, the left stick, D-pad, keyboard or touch joystick takes priority over chase. The chase button changes and a short message confirms it. Chase then stays off, also for the next monster, until you turn it on again. The buttons for chase (a running or a standing man) and secure mode (a hand, or a fist when you can hit players) are in the inventory; both can also go on a hotkey, under **Actions**. Hold L3 to stop attacking.

### Loot a corpse

Loot never switches the controller to another mode. You go on walking, turning, targeting and casting while bodies are open.

1. After a kill, **Loot** appears on the ✕ button at the bottom right. ✕ opens your kills on the tiles around you, side by side at the bottom centre: from west to east, and on one tile the newest first.
2. The first item is selected. ✕ takes it, the whole pile, and the next one is selected. The **D-pad** moves the selection, also from one body to the next. The left stick walks.
3. △ uses the selected item right there, for example eats the food; a bag opens in the inventory, and a rope asks where. □ drops it on the floor under you, the whole pile.
4. ○ closes all of them. An empty body closes by itself, and so does everything you walk away from.

You choose every item; there is no "take all". If something does not fit, it stays and the server's reason shows at the top.

- **A fight always comes first.** With a living target, a monster beside you or an attack in the last three seconds, ✕, ○, △ and □ are your hotkeys. An attack takes the selection away at once; the bodies stay in view, dimmed. A press on the D-pad brings the selection back, without a step.
- In a fight the selection goes again 2.5 seconds after you last used it, or at once at a hard hit (a tenth of your health).
- **Healing never waits.** If the loot button holds a healing spell or potion and you miss health, it heals for three seconds after a fight and after each heal, before it loots.
- A press keeps the job it had when the button went down. Poison and fire do not count as an attack.
- For 0.3 seconds after a kill ✕ does not loot, so a last attack cannot open the body.
- Only the plain ✕ and ○ change. With L1 or L2 held they cast that set's spells.
- With a mouse, click an item to take it.

**Another loot button:** Hotkeys → **Loot button beside a body** offers ✕, □, △, ○, R1, R2 and R3, for each character. With ○ as loot button, ✕ closes.

Your own kills can be looted for a minute. 8.60 servers mark the bodies you or your party may loot, if there is something in them, and ✕ follows that mark. 7.6 servers do not say whose a body is; there ✕ takes the bodies of monsters you had as target or that gave you experience, so it can also open an empty one.

Use opens a body in the loot row, a chest or bag in the inventory. The touchpad opens the inventory on the selected item.

## Talking to NPCs

R3 on an NPC opens the conversation and says `hi`. The words the NPC reacts to are highlighted in its answer and become buttons, with the first one selected: ✕ says it. When the NPC answers, its new words take their place. **Yes** and **No** appear when it asks a yes/no question, and **Trade** stays last until the NPC turns out to have no shop: when it greets like a captain, or opens none when you ask. A banker who names no words gets **balance**, **deposit all** and **withdraw**, and amounts when asked for one. △ opens the keyboard for anything else. ○ says `bye` and closes; the chat at the bottom left then shows both goodbyes. The panel stays open between phrases, and the chat behind it leaves the same lines out. It is as big as what it shows and grows with it. It also closes, without a word, when the NPC is more than three tiles away (four on an 8.60 server). Being hit closes the shop and the conversation at once, without saying anything, so you can walk and fight straight away. If another NPC's shop opens instead (two shopkeepers close together can both answer), the conversation ends and that shop stays open under its owner's name.

**Trade** opens the NPC's shop with the first item focused and the conversation steps aside until the shop closes. In the shop:

| Control | Action |
|---|---|
| D-pad up / down | Choose an item. |
| L1 / R1 | Switch to Buy / Sell. |
| L2 / R2, or D-pad left / right | Less / more of the selected item. Hold to go faster. One less than 1 is the most you can buy, carry or sell. |
| ✕ | Buy or sell the shown amount. |
| ○ | Close the shop and go back to the conversation, with Trade focused. |

The top line shows your gold and free capacity, the bottom line the total price and weight, or why you cannot buy it. When the last one of something is sold, the next thing you can sell is selected.

Spell buttons keep casting while the NPC prompt is shown.

## Chat

**Settings → Display → Levels in chat** is on by default. When the server sends a player's level, it appears after their name, as in **Ann [23]: Hi!** Turning it off hides levels on earlier lines too.

The latest chat lines stay at the bottom left while you play: at most seven rows, above the Use prompt. Lines that need more than four rows are shortened there; the full chat has them whole. **Settings → Display → Keep chat in view** turns this off: the lines then fade eight seconds after the last one.

**Chat** in the game menu opens the full chat. **Default** has what players say around you and private messages, **Server Log** everything the server tells you (hits, loot, levels), and **NPCs** your talk with them; it comes with their first line, and to the front when an NPC answers you, unless you are writing. The line above the message field says who will read what you write: on an 8.60 server only the NPCs near you read what is written in **NPCs**. Channels and private chats are tabs beside these. The open one is pressed in, with a yellow line; a number on a tab counts what was said there since you last looked.

| In the full chat | Does |
|---|---|
| L1 / R1 | Previous / next tab. After the last tab come **+** and **#**; it stops at both ends. Passing **+** or **#** opens nothing: ✕ does |
| ✕ | Selects: a tab, the message field (opens the keyboard), Send |
| ✕ on a line in **Server Log** | Shows the whole message. Press again to fold it back to one line |
| R2 | Sends the text in the message field, from anywhere in the chat and from the keyboard. Does nothing when the field is empty |
| ○ on the keyboard | Closes it. The text stays in the field, as with Done. Every tab keeps its own text until you send or delete it, or close the game |
| △ on the tabs | Closes that channel or private chat. Default and Server Log always stay |
| □, or ✕ on **+** | Asks for a player's name and starts a private chat with them |
| ✕ on a word above the letters | Where you say something, the keyboard starts with quick words (hi, bye, yes, no, thanks, ? …) and your saved phrases. ✕ adds one to the line |
| ✕ on **#** | Lists every channel, to open one or open a closed one again |
| Right stick | Scrolls the messages. New ones do not pull you down while you read further up |
| ○ | Goes back: from the name or the list to the chat, then to the game |
