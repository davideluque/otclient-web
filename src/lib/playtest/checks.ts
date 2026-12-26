/**
 * The playtest checklist: one entry per merged fix that needs a human
 * look on real hardware. The in-game list, the /pt command and the
 * report all read this array, so adding or retiring a check is a single
 * edit here (plus, for a measured check, its instrument in session.ts
 * and its summary in scripts/playtest-report.mjs).
 *
 * Wording is shown to the player as-is: short, imperative, and neutral
 * between phone, keyboard and TV controller.
 */
export interface PlaytestCheck {
  /** Short id the player types: `/pt <id> ok`. Lowercase letters only. */
  id: string;
  /** GitHub issue(s) the check verifies, e.g. '#449'. */
  issue: string;
  title: string;
  /** What to do, in order. */
  steps: string[];
  /** What a pass looks like. */
  verdictHint: string;
  /** Listed only on the TV (launched with tv=1). */
  tvOnly?: boolean;
}

export const PLAYTEST_CHECKS: readonly PlaytestCheck[] = [
  {
    id:'settings-look', issue:'#591', title:'Read and navigate Settings from the sofa',
    steps:['Open Display at 1280×720, change Day and night and move the slider', 'Use L1/R1 to visit each section, then reset a setting with △'],
    verdictHint:'report clipped rows, lost focus and the number of labels too small to read from the sofa', tvOnly:true,
  },
  {
    id: 'selfname',
    issue: '#535',
    title: 'Your name stays centred',
    steps: ['Open the Outfit dialog and change outfit a few times', 'After each change, look at your name and health bar standing still, then walk a few tiles'],
    verdictHint: 'your name stays centred over your character, standing and walking, for every outfit',
  },
  {
    id: 'follow',
    issue: '#549',
    title: 'Following a monster',
    steps: ['Attack or follow a monster that walks away', 'Watch your character'],
    verdictHint: 'your character walks after it smoothly, not one tile at a time with stops',
  },
  {
    id: 'tap',
    issue: '#449',
    title: 'One tap, one step',
    steps: [
      'Stand still',
      'Tap a direction once, ten times, standing still between taps',
      'Then tap quickly a few times in a row',
    ],
    verdictHint: 'each tap moves exactly one tile, even quick ones',
  },
  {
    id: 'turn',
    issue: '#450',
    title: 'Turning while walking',
    steps: ['Hold one direction', 'Switch to a perpendicular direction mid-walk', 'Repeat a few times, also with quick taps, then stop'],
    verdictHint: 'the screen never jumps or snaps back when you turn or stop',
  },
  {
    id: 'idle',
    issue: '#471',
    title: 'Animations while standing still',
    steps: ['Stand still for 30 seconds next to torches or fire'],
    verdictHint: 'flames keep moving smoothly the whole time',
  },
  {
    id: 'battle',
    issue: '#452',
    title: 'Battle list range',
    steps: ['Open Battle from the menu', 'Walk away from monsters or NPCs', 'Take stairs and come back'],
    verdictHint: 'Battle only lists creatures you can see on your floor',
  },
  {
    id: 'blood',
    issue: '#456',
    title: 'Blood and water colours',
    steps: ['Hit a creature until blood splashes', 'Find some water'],
    verdictHint: 'blood is red and water is blue',
  },
  {
    id: 'night',
    issue: '#472 #498 #499',
    title: 'Night look',
    steps: [
      'Play through dusk or night (Settings: Follow game day and night)',
      'At night, set Light to Fixed at about 25-30% and compare: it should look blue moonlight, not grey',
    ],
    verdictHint: 'nights look right: dark blue moonlight (also on Fixed 25-30%), torches glow',
  },
  {
    id: 'black',
    issue: '#454',
    title: 'No stuck black areas',
    steps: [
      'Walk around, go up to higher floors, come back',
      'Watch the left and right edges of the map',
      'If an area stays black, stand still 5 seconds, then reply',
    ],
    verdictHint: 'no part of the map stays black',
  },
  {
    id: 'fastwalk',
    issue: '#451',
    title: 'Creatures walk at their speed',
    steps: ['Follow a rabbit, deer or NPC for a minute', 'Walk next to monsters as they chase you'],
    verdictHint: 'no creature suddenly moves much faster than its normal pace',
  },
  {
    id: 'items',
    issue: '#453',
    title: 'Using and opening items',
    steps: [
      'Open your backpack',
      'Tap a food item and choose Use: it is eaten',
      'Tap a bag inside the backpack and choose Open: it opens in the same window',
      'Tap your equipped backpack slot: it opens, tap again to close',
    ],
    verdictHint: 'each action works with one tap or click',
  },
  {
    id: 'hud',
    issue: '#512',
    title: 'Interface size',
    steps: [
      'Settings → Display → Interface size: try Small, Medium and Large from where you sit',
      "Check the bars don't overlap the minimap or Battle list",
    ],
    verdictHint: 'bars are readable; add the best size to your reply, e.g. /pt hud ok medium',
    tvOnly: true,
  },
  {
    id: 'padaction',
    issue: '#460',
    title: 'Controller target and stop actions',
    steps: [
      "Hotkeys: put 'Next target' on a slot and 'Stop attacking' on another",
      'Use them near monsters',
    ],
    verdictHint: 'one press targets the next monster or stops attacking; no spell is said in chat',
    tvOnly: true,
  },
  {
    id: 'diaglink', issue: '#584', title: 'Diagnostics during normal play',
    steps: ['Play for five minutes with chat and the minimap open, then save a report from Settings → Advanced'],
    verdictHint: 'report the number of unexpected floating links and whether the report downloaded',
    tvOnly: true,
  },
  {
    id: 'flee', issue: '#585', title: 'Walk away from a fight',
    steps: ['Turn Chase opponent on, attack a monster and walk at least two tiles away. Repeat three times, then choose a target again'],
    verdictHint: 'report how many of three escapes held their ground and whether selecting a target restored chase',
    tvOnly: true,
  },
  {
    id: 'music', issue: '#506', title: 'Music unlock and memory',
    steps: ['Use an audible test track, press a pad button then remote OK. Walk across a town boundary and play for thirty minutes'],
    verdictHint: 'report the unlocking input, memory before and after thirty minutes and FPS before and during the fade',
    tvOnly: true,
  },
  {
    id: 'mapstore', issue: '#509', title: 'Remember explored map',
    steps: ['Walk beyond the login area, close the TV app, reopen it and inspect the same area on the minimap'],
    verdictHint: 'previously explored colours return; report successful restores out of two launches',
    tvOnly: true,
  },
  {
    id: 'padkeys',
    issue: '#511',
    title: 'QWERTY keyboard from the sofa',
    steps: ['In an empty text field type aB7@, then use □ to delete, △ for space and Options for Done'],
    verdictHint: 'the rows are readable and all four characters and three shortcuts work; report missed presses',
    tvOnly: true,
  },
  {
    id: 'padloot', issue: '#463', title: 'Loot a corpse with the controller',
    steps: ['Hold ✕ as soon as the first stack is marked and put it in your backpack with ✕, then take five stacks with □ and take damage while selecting a slot'],
    verdictHint: 'report whether the first hold picked the stack up, missed or duplicate takes out of five, and whether damage restored combat controls',
    tvOnly: true,
  },
  {
    id: 'walkpace',
    issue: '#486 #622',
    title: 'Held walking on road and grass',
    steps: [
      'On each surface, make ten short taps from rest, then hold a direction for eight seconds',
      'With a controller, choose a tile eight steps away. Release the stick as you enter it, wait one second and check the final tile. Repeat with the D-pad',
    ],
    verdictHint: 'ten taps give ten tiles and a hold stays smooth. Report the surface, any pauses and how many extra tiles you crossed after release',
  },
  {
    id: 'interact', issue: '#583', title: 'Check the controller interaction prompt',
    steps: ['Face a door and a ladder, then stand over a corpse. Tap R3 on each, then hold R3 to read the options'],
    verdictHint: 'report missed actions out of three, prompts during walking and flashes per successful press',
    tvOnly: true,
  },
  {
    id: 'rthree', issue: '#703', title: 'One rule for R3',
    steps: [
      'Stand on a ladder facing a wall and tap R3; repeat with an item dropped on the ladder',
      'Face a sign, a blackboard and a blueberry bush; harvest, then eat the berries one press at a time',
      'Face an NPC and tap R3, then stand on a ladder with a monster in front: tap R3 twice',
    ],
    verdictHint: 'the prompt names what each press does; the sign text is readable from the sofa. Say whether attacking first and climbing on the second press feels right in a fight',
    tvOnly: true,
  },
  {
    id: 'npctalk', issue: '#694', title: 'Talk and trade with an NPC',
    steps: [
      'Walk towards a shop NPC (for example Al Dee): at three tiles the prompt says Move closer, at two R3 · Talk',
      'Tap R3, choose Trade, buy one item and sell one item with the D-pad, L1/R1 and ✕, then ○ out of the shop and ○ to say bye',
      'Stand near an NPC with a monster close by, and cast a spell while the NPC prompt shows',
    ],
    verdictHint: 'the prompt, the conversation and the shop are readable from the sofa and fit the screen; the whole purchase needs no pointer; the prompt does not flicker when the NPC wanders',
    tvOnly: true,
  },
  {
    id: 'reconnect',
    issue: '#468',
    title: 'Return after a connection drop',
    steps: ['Unplug the network for half a minute while playing, or put the TV in standby, and wait without pressing anything'],
    verdictHint: 'you return to the same character without typing; report the attempt number it showed',
    tvOnly: true,
  },
  {
    id: 'padhold',
    issue: '#460',
    title: 'Controller tap and hold',
    steps: ['Near two monsters, tap L3 to acquire a target, then hold it for one second to clear it. Repeat five times', 'Turn on R3 picks the target in Settings and test R3 target and L3 stop'],
    verdictHint: 'each tap cycles once and holding stops without switching target; report missed or doubled actions out of ten',
    tvOnly: true,
  },
  {
    id: 'stickturn',
    issue: '#461 #705',
    title: 'Right stick turns, also while walking',
    steps: ['Push the right stick in each direction', 'Walk with the left stick in each of the four directions while rolling the right stick in circles', 'Hold the right stick to one side while walking, then let go of the left stick'],
    verdictHint: 'standing, your character faces that way without moving; walking, the path follows only the left stick and when you stop you face the right stick',
    tvOnly: true,
  },
  {
    id: 'metrics',
    issue: '#507 #521',
    title: 'FPS readout hidden by default',
    steps: ['Turn Show FPS and ping off and relaunch without --metrics. Turn it on and relaunch without the flag again'],
    verdictHint: 'the readout matches the saved choice on both launches; report mismatches out of two',
    tvOnly: true,
  },
  {
    id: 'anypad',
    issue: '#707',
    title: 'Any controller on a computer',
    steps: [
      'On a computer, open the game without address options and press a button on an Xbox controller, by cable then by Bluetooth, in Chrome and one other browser',
      'Walk, cast on every layer, talk, loot and open Settings. Move the mouse clearly, then press a button again',
    ],
    verdictHint: 'say which browsers and connections you tried; names on every screen match the pad, a light trigger touch does not cast, and the layout follows the last input',
  },
];

export function findCheck(id: string): PlaytestCheck | undefined {
  return PLAYTEST_CHECKS.find((c) => c.id === (id === 'padtile' ? 'interact' : id));
}

export function checksFor(tv: boolean): PlaytestCheck[] {
  return PLAYTEST_CHECKS.filter((c) => tv || !c.tvOnly);
}

/** One readable chat line per check, ending with the reply to type. */
export function checkLine(check: PlaytestCheck): string {
  return `[${check.id}] ${check.steps.join('. ')}. Expect: ${check.verdictHint}. `
    + `When done type: /pt ${check.id} ok  (or /pt ${check.id} bad <what you saw>)`;
}

export const PLAYTEST_RESULTS_PATH = '.local/playtest/results.jsonl';

/** The header and one line per check, as posted to the Playtest tab. */
export function checklistLines(tv: boolean): string[] {
  return [
    'Playtest mode is on. Each [check] below is one test: do it, then report what you saw.',
    `Results are saved on the host in ${PLAYTEST_RESULTS_PATH}. Type /pt to show this list again.`,
    ...checksFor(tv).map(checkLine),
  ];
}
