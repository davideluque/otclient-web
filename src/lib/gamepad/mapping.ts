import { defaultGestures, gestureFrame, slotGesture, stickDirection, turnBindings, type GestureBindings, type GestureDown, pollGesture } from './gestures';
import { oncePerPress, parseHotkey } from '../hotkey';
import { namedAction, type NamedAction } from './actions';
import { DEFAULT_HOLD_MS, type Holding } from '../holdTime';
import { Direction } from '../player';
import { directionFromKnob } from '../joystick';
import type { WalkDirection } from '../net/common/types';

export const slots = ['cross', 'circle', 'square', 'triangle', 'r1', 'r2'] as const;
export const buttons = [...slots, 'l1', 'l2', 'options', 'create', 'l3', 'r3', 'up', 'right', 'down', 'left', 'touchpad'] as const;
export type Button = typeof buttons[number];
export interface Snapshot {
  pressed: ReadonlySet<Button>;
  hatDiagonal?: boolean;
  left: readonly [number, number];
  right: readonly [number, number];
}
export type Mode = 'game' | 'ui';
/** The six hotkey buttons and R3 can loot (#766). */
export const lootButtons = [...slots, 'r3'] as const;
export type LootButton = typeof lootButtons[number];
/** What looting asks of the pad right now. Everything it does not name keeps its job. */
export interface LootPad {
  button: LootButton;
  /** What a new press of that button does. With `take`, another button closes the bodies.
   *  `pick`: somebody is chosen in the Battle list (#946), and the four face buttons belong to it. */
  press: 'none' | 'loot' | 'take' | 'pick';
  /** Bodies or the Battle list have the D-pad: it moves over their items or names instead of walking. */
  dpad: boolean;
  /** What using the selected item right there does, or null when it has no use. Missing while no item is selected. */
  use?: string | null;
}
export const pickButtons = ['cross', 'circle', 'square', 'triangle'] as const;
export type PickButton = typeof pickButtons[number];
/** Closes the bodies: circle, unless circle is the loot button itself. */
export const lootCloseButton = (loot: LootButton): 'circle' | 'cross' => loot === 'circle' ? 'cross' : 'circle';
/** Uses the selected item where it lies, and drops it on the floor (#947): the loot button itself comes first. */
export const lootUseButton = (loot: LootButton): 'triangle' | 'cross' => loot === 'triangle' ? 'cross' : 'triangle';
export const lootDropButton = (loot: LootButton): 'square' | 'cross' => loot === 'square' ? 'cross' : 'square';
export type Action = 'activate' | 'back' | 'menu' | 'letter' | NamedAction
  | 'hold-cross' | 'hold-circle' | 'hold-square' | 'square' | 'loot' | 'loot-take' | 'loot-use' | 'loot-drop' | 'loot-close' | { lootMove: Direction; repeat?: true } | { pick: PickButton }
  | { turn: Direction } | { cast: string } | { empty: Button } | { focus: Direction; repeat?: true };
export interface Mapping {
  uiPress?: Partial<Record<'cross'|'circle'|'square',GestureDown<string>>>;
  /** Presses that looted: nothing else until they are let go. */
  lootPresses?: ReadonlySet<Button>;
  /** Options read a letter. Other buttons keep working until it is released. */
  letterPress?: boolean;
  /** The D-pad belongs to the open bodies until it is let go, also when they close meanwhile. */
  lootDpad?: boolean;
  /** The direction it moves over the items, once pressed for that. */
  lootStep?: Direction | null;
  actions: Action[];
  mode: Mode;
  connected: boolean;
  pressed: ReadonlySet<Button>;
  direction: Direction | null;
  /** The walk to send: `walk`, unless this frame opens a menu. */
  held: WalkDirection | null;
  /** The walk held by L2 + right stick, the D-pad or the left stick, in that order. The left stick has no diagonals. */
  walk?: WalkDirection | null;
  /** The left stick's own direction, latched so it turns only on a clear push. */
  stickWalk?: Direction | null;
  /** The D-pad's own walk, with the time two directions have been held together. */
  dpadWalk?: DpadWalk;
  /** What the right stick does from this push until it is let go; null at rest. */
  rightStick?: RightStick | null;
  /** The right stick was pushed while walking: no gesture turns until it is let go. */
  stickConsumed?: boolean;
  /** The right stick's latched direction, read for looking while walking. */
  aim?: Direction | null;
  /** Where the right stick asked to look while walking; applied when the walk stops. */
  look?: Direction | null;
  /** A look turned to while standing, after a walk: the runtime re-sends it if a late step overrides it. */
  faced?: Direction | null;
  blockDirection: boolean;
  repeatAt: number;
  /** Bits for the six slots armed by a fresh press on this layer. */
  repeatingSlots: number;
  retryCastAt: number;
  layer: number;
  gestures?: ReturnType<typeof gestureFrame>;
  /** The presses on their way to a hold, once their ring shows. */
  holding?: readonly Holding[];
}

export function idle(): Mapping {
  return { actions: [], mode: 'ui', connected: false, pressed: new Set(), direction: null,
    held: null, blockDirection: false, repeatAt: 0, repeatingSlots: 0, retryCastAt: 0, layer: 0 };
}

const cardinals = ['up', 'right', 'down', 'left'] as const;

/**
 * Left-stick walking: north, east, south or west, never a diagonal. The walk
 * keeps its direction until the stick clearly points another way (about 56°
 * off), so a thumb that drifts neither slips nor flickers near a corner. A
 * light push that walks keeps walking until the stick is nearly back.
 */
export const STICK_WALK_REST = .35, STICK_WALK_RELEASE = .25;
export function walkFromStick(stick: readonly [number, number], prev: Direction | null): Direction | null {
  // A quick flick to the other side of the old direction is a turn, however slanted.
  const along = prev === null ? 0 : [-stick[1], stick[0], stick[1], -stick[0]][prev];
  return directionFromKnob(...stick, 1, along > 0 ? prev : null, prev === null ? STICK_WALK_REST : STICK_WALK_RELEASE);
}

/**
 * Diagonal walking: two neighbouring D-pad directions held together. The
 * second one has to stay CORNER_HOLD ms, because a thumb rolling from up to
 * right presses both for a moment and means a turn, not a diagonal. Letting
 * go works the same way: the diagonal ends, not turns, when both directions
 * are released within CORNER_HOLD of each other. Only a change that keeps
 * part of the old walk waits: any other press turns at once.
 */
export const CORNER_HOLD = 100;
/** The straight directions a walk is made of. */
function parts(walk: WalkDirection): Direction[] {
  return walk < 4 ? [walk as Direction] : ([[0, 1], [2, 1], [2, 3], [0, 3]] as Direction[][])[walk - 4];
}
export interface DpadWalk {
  walk: WalkDirection | null;
  /** The set of directions down, and since when it has been this set. */
  down: string;
  since: number;
}
export function walkFromDpad(pressed: ReadonlySet<Button>, prev: DpadWalk | undefined, now: number): DpadWalk {
  const down = ([0, 1, 2, 3] as Direction[]).filter(direction => pressed.has(cardinals[direction]));
  const key = down.join();
  const since = prev?.down === key ? prev.since : now;
  const before = prev?.walk ?? null;
  const held = down.length === 2 ? diagonalOf(down[0], down[1]) : down.length === 1 ? down[0] : null;
  if (held === null) {
    // Opposite or three directions are no walk of their own: keep the one that was going.
    return { walk: down.length ? before ?? down[0] : null, down: key, since };
  }
  const related = before !== null && before !== held && (before < 4) !== (held < 4) && parts(before).some(part => parts(held).includes(part));
  const walk = related && now - since < CORNER_HOLD ? before : held;
  return { walk, down: key, since };
}

const DIAGONALS: Record<string, WalkDirection> = {
  [`${Direction.North}${Direction.East}`]: 4, [`${Direction.South}${Direction.East}`]: 5,
  [`${Direction.South}${Direction.West}`]: 6, [`${Direction.North}${Direction.West}`]: 7,
};
/** The diagonal between a walk and a perpendicular side, e.g. north + east = north-east. */
export function diagonalOf(walk: Direction, side: Direction): WalkDirection | null {
  const vertical = walk % 2 === 0 ? walk : side, horizontal = walk % 2 === 0 ? side : walk;
  return DIAGONALS[`${vertical}${horizontal}`] ?? null;
}
/**
 * L2 + right stick walks along the nearest diagonal (#778). Diagonals are 90°
 * apart, so a thumb that is 20° off still means one clearly; what it can
 * confuse is a diagonal with a straight push.
 * DIAGONAL_DEAD: this close (degrees) to straight up, right, down or left
 * nothing is chosen. A thumb aiming straight stays inside it, and each
 * diagonal keeps a wide 60°. The wrong diagonal takes an error of 60°.
 * DIAGONAL_KEEP: the chosen one lasts until this close to straight, so a
 * wobble of up to 10° at the border does not stop and restart the walk.
 * DIAGONAL_PUSH: how far out (of 1) a push must go to choose one, as far as
 * for turning. A thumb resting on the stick, or the stick springing back past
 * its centre, stays below. The walk ends at STICK_REST.
 */
export const DIAGONAL_DEAD = 15, DIAGONAL_KEEP = 5, DIAGONAL_PUSH = .6;
export function diagonalFromStick([x, y]: Stick, prev: WalkDirection | null): WalkDirection | null {
  const diagonal = diagonalOf(y < 0 ? Direction.North : Direction.South, x > 0 ? Direction.East : Direction.West);
  const kept = diagonal === prev;
  if (!kept && Math.hypot(x, y) < DIAGONAL_PUSH) return null;
  const ax = Math.abs(x), ay = Math.abs(y);
  const offStraight = Math.atan2(Math.min(ax, ay), Math.max(ax, ay)) * 180 / Math.PI;
  return offStraight >= (kept ? DIAGONAL_KEEP : DIAGONAL_DEAD) ? diagonal : null;
}

type Stick = Snapshot['right'];
const CENTRE: Stick = [0, 0];
export const STICK_REST = .3;
/** L2 this soon (ms) after the stick still means a diagonal: a trigger travels further than a stick. */
export const DIAGONAL_CLAIM = 150;
export interface RightStick {
  /** `spent`: this push does nothing more. */
  job: 'aim' | 'diagonal' | 'spent';
  since: number;
  /** The position that turning, looking and, while its job is `aim`, the stick's own bindings go by. */
  aimAt: Stick;
  diagonal: WalkDirection | null;
}
/**
 * One push of the right stick has one job until it is let go. So a stick held
 * to look around does not start a walk when L2 goes down for a spell, and a
 * diagonal walk does not turn the character when L2 goes up.
 */
function followRightStick(prev: RightStick | null, pad: Snapshot, playing: boolean, transition: boolean, now: number): RightStick | null {
  if (Math.max(Math.abs(pad.right[0]), Math.abs(pad.right[1])) < STICK_REST) return null;
  const l2 = playing && pad.pressed.has('l2');
  // Pushed before the screen changed: too old to start a walk here.
  const since = transition ? -Infinity : prev?.since ?? now;
  let job = prev?.job ?? 'aim';
  if (job === 'diagonal' && transition) job = 'spent';
  // A stick that slips while R3 is clicked neither turns nor walks away from the door or NPC.
  else if (pad.pressed.has('r3') && (job === 'aim' || job === 'diagonal' && (prev?.diagonal ?? null) === null)) job = 'spent';
  else if (job === 'aim' && l2) job = now - since < DIAGONAL_CLAIM ? 'diagonal' : 'spent';
  return { job, since,
    aimAt: job === 'aim' ? pad.right : job === 'diagonal' ? CENTRE : prev?.aimAt ?? CENTRE,
    diagonal: job === 'diagonal' && l2 ? diagonalFromStick(pad.right, prev?.diagonal ?? null) : null };
}
/**
 * Looking takes the right stick only while every
 * stick gesture still turns (or is unbound): a player who bound the stick
 * to something else keeps that binding while walking.
 */
export function stickTurns(layout: GestureBindings): boolean {
  return (['stickNorth','stickEast','stickSouth','stickWest'] as const).every(key =>
    !layout[key].hold && (!layout[key].press || turnBindings.some(turn => turn.id === layout[key].press)));
}

const defaults = defaultGestures();
/** Puts a turn to `look` before the first cast aimed where the character faces. */
function faceBeforeCast(actions: Action[], look: Direction): Action[] {
  const at = actions.findIndex(action => typeof action === 'object' && 'cast' in action && !!parseHotkey(action.cast).spell?.facing);
  return at < 0 ? actions : [...actions.slice(0, at), { turn: look }, ...actions.slice(at)];
}

/**
 * One controller frame. The left stick (or D-pad) walks and the right stick
 * looks: neither changes the other (#705). While walking, the right stick
 * remembers a direction instead of turning, because every step faces the
 * walk; the turn is sent when the walk stops and before a facing spell.
 * With L2 held the right stick walks diagonally instead (#778).
 * `loot`: what looting takes over right now (#766). A press keeps the job the
 * button had when it went down, until it is let go.
 * `holds`: whether a face button has a second job when held in the panel in
 * front (#832). Without one it acts on the press.
 */
export function mapFrame(prev: Mapping, pad: Snapshot | null, mode: Mode, bindings: readonly string[], now: number, repeatSlots?: readonly boolean[], gestures: GestureBindings = defaults, loot: LootPad | null = null, holdMs = DEFAULT_HOLD_MS, holds?: (button: 'cross' | 'circle' | 'square') => boolean, letter = false): Mapping {
  if (!pad) return idle();
  const { pressed } = pad;
  const layer = Number(pressed.has('l1')) + 2 * Number(pressed.has('l2'));
  let dpad = cardinals.findIndex(b => pressed.has(b));
  if (pad.hatDiagonal) {
    const latest = cardinals.findIndex(b => pressed.has(b) && !prev.pressed.has(b));
    if (latest >= 0) dpad = latest;
    else if (prev.direction !== null && pressed.has(cardinals[prev.direction])) dpad = prev.direction;
  }
  const prevWalk = prev.walk ?? null;
  const left = directionFromKnob(...pad.left, 1, prev.direction);
  // Clicking L3 must not start a walk or change its direction.
  const prevStickWalk = prev.stickWalk ?? null;
  const rawStickWalk = walkFromStick(pad.left, prevStickWalk);
  const stickWalk = pressed.has('l3') && rawStickWalk !== null ? prevStickWalk : rawStickWalk;
  const dpadWalk = walkFromDpad(pressed, prev.dpadWalk, now);
  const direction = dpad < 0 ? left : dpad as Direction;
  const transition = !prev.connected || prev.mode !== mode;
  const blockDirection = (direction !== null || mode === 'game' && rawStickWalk !== null) && (transition || prev.blockDirection);
  const lootDpad = mode === 'game' && dpad >= 0 && (!!loot?.dpad || !!prev.lootDpad);
  const rightStick = followRightStick(prev.rightStick ?? null, pad, mode === 'game', transition, now);
  const walk: WalkDirection | null = rightStick?.diagonal ?? (mode === 'game' && !blockDirection
    ? dpad >= 0 && !lootDpad ? dpadWalk.walk : stickWalk : null);
  // While walking the right stick turns nothing until it is let go: it looks.
  const turns = stickTurns(gestures);
  const right = rightStick?.aimAt ?? CENTRE;
  const stickConsumed = right !== CENTRE && turns && (walk !== null || !!prev.stickConsumed);
  // The first moment of a diagonal push, before L2 was down, looked nowhere.
  const claimed = rightStick?.job === 'diagonal' && prev.rightStick?.job === 'aim';
  // Looking: remember the right stick while walking, face it when the walk stops.
  const aim = stickDirection(right, prev.aim ?? null);
  const looks = turns && mode === 'game';
  let look: Direction | null = null;
  let lookTurn: Direction | null = null;
  if (looks) {
    const remembered = claimed ? null : prev.look ?? null;
    if (walk !== null) look = aim ?? remembered;
    else if (prevWalk !== null) {
      lookTurn = aim ?? remembered;
      look = stickConsumed ? lookTurn : null;
    } else if (stickConsumed) {
      // The walk ended with the stick held: it keeps aiming while standing.
      if (aim !== null && aim !== remembered) lookTurn = aim;
      look = aim ?? remembered;
    }
  }
  let actions: Action[] = [];
  const edge = (b: Button) => !transition && pressed.has(b) && !prev.pressed.has(b);
  const letterPress = pressed.has('options') && (!!prev.letterPress || letter && mode === 'game' && edge('options'));
  const menuPress = pressed.has('options') && !letterPress;
  const allowGesture = !transition && mode === 'game' && !menuPress;
  // Looting decides on the way down, and only without L1 and L2: their hotkeys stay hotkeys.
  const lootPresses = new Set([...prev.lootPresses ?? []].filter(b => pressed.has(b)));
  const lootActions: Action[] = [];
  if (mode === 'game' && loot && loot.press !== 'none' && layer === 0 && !menuPress) {
    // One press at a time: the item under the next one may already be another.
    const jobs: Array<[Button, Action]> = loot.press === 'pick' ? pickButtons.map(b => [b, { pick: b }])
      : loot.press === 'loot' ? [[loot.button, 'loot']]
      : [[loot.button, 'loot-take'], [lootCloseButton(loot.button), 'loot-close'],
        ...loot.use === undefined ? [] : [[lootUseButton(loot.button), 'loot-use'], [lootDropButton(loot.button), 'loot-drop']] as Array<[Button, Action]>];
    const pressedNow = jobs.filter(([b]) => edge(b));
    for (const [b] of pressedNow) lootPresses.add(b);
    if (pressedNow.length) lootActions.push(pressedNow[0][1]);
  }
  const gesturePad = {...pad, right: stickConsumed ? CENTRE : right};
  const gestureState = gestureFrame(prev.gestures, gesturePad, allowGesture, gestures, now, rightStick !== null && rightStick.job !== 'aim', holdMs, lootPresses);
  // A push that already cast something is not a diagonal as well.
  if (rightStick && gestureState.stickFired) rightStick.since = -Infinity;
  const uiPress: Mapping['uiPress'] = {};
  const holding: Holding[] = [];
  for (const down of Object.values(gestureState.down)) {
    const binding = gestures[down.key].hold;
    if (down.ring && !down.finished) holding.push({button:down.key, binding, since:down.since});
  }
  // Moving on before the button is up: the press belongs to what was selected when it went down.
  let movedOn = false;
  const uiPresses: Action[] = [];
  for (const button of mode === 'ui' ? ['circle','cross','square'] as const : []) {
    const old = prev.uiPress?.[button], down = pressed.has(button);
    if (!down && !old) continue;
    // Ordinary square presses still go straight to the panel.
    if (button === 'square' && (!holds?.(button) || !old && prev.pressed.has(button))) continue;
    const hold = holds?.(button) ? 'hold-' + button : '';
    const choice = {press:button === 'cross' ? 'activate' : button === 'circle' ? 'back' : 'square', hold}, key = 'ui:' + (hold || button);
    const moves = !!hold && !transition && !old?.finished && direction !== null && direction !== prev.direction;
    const since = old ?? {key, since:now, finished:false};
    const result = pollGesture(moves ? since : old,key,down && !moves,!transition,choice,now,holdMs);
    if (moves && down) uiPress[button] = {...since,finished:true}; else if (result.down) uiPress[button] = result.down;
    if (hold && result.down?.ring && !result.down.finished) holding.push({button, binding:hold, since:result.down.since});
    // Never turn a direction or a second face button into an accidental drop.
    if (uiPresses.length || button !== 'circle' && uiPress.circle && !uiPress.circle.finished
      || button === 'square' && (moves || uiPress.cross)) {
      if (uiPress[button]) uiPress[button] = {...uiPress[button],finished:true};
    } else if (result.binding) { uiPresses.push(result.binding as Action); movedOn = moves; }
  }
  let repeatAt = prev.repeatAt;
  let repeatingSlots = 0;
  let lootStep: Direction | null = null;
  if (lookTurn !== null) actions.push({ turn: lookTurn });
  if (mode === 'ui') {
    if (edge('options')) actions.push('menu');
    else if (edge('create')) actions.push('sheet');
    else actions.push(...uiPresses);
    const steps = direction !== null && !blockDirection && (direction !== prev.direction || now >= repeatAt);
    if (steps && (!actions.length || movedOn)) {
      // A held direction repeats; menus such as Settings treat a repeat differently from a new press.
      actions.push(direction === prev.direction ? { focus: direction, repeat: true } : { focus: direction });
      repeatAt = now + (direction !== prev.direction ? 380 : 150);
    }
  } else if (edge('options') && !letterPress) actions.push('menu');
  else {
    if (edge('options')) actions.push('letter');
    actions.push(...lootActions);
    if (lootDpad && loot?.dpad) {
      // A D-pad that was walking when the bodies opened moves nothing before a new press.
      const step = dpad as Direction, fresh = cardinals.some(edge);
      // When a fight took the selection away, only a new press brings it back.
      if (fresh || prev.lootStep === step && (loot.press === 'take' || loot.press === 'pick')) lootStep = step;
      if (fresh || lootStep !== null && now >= repeatAt) {
        actions.push(loot.press === 'pick' && !fresh ? { lootMove: step, repeat: true } : { lootMove: step });
        repeatAt = now + (fresh ? 350 : 130);
      }
    }
    for (const binding of gestureState.bindings) {
      const turn = turnBindings.find(entry => entry.id === binding);
      actions.push(turn ? { turn: turn.direction } : namedAction(binding)?.action ?? { cast: binding });
    }
    slots.forEach((button, i) => {
      if (lootPresses.has(button) || !pressed.has(button)) return;
      // Plain R2 shows its own press or hold in place of the shared sixth hotkey.
      const gesture = slotGesture(button, layer);
      if (gesture && (gestures[gesture].press || gestures[gesture].hold)) return;
      const slot = layer * slots.length + i;
      const words = gesture ? '' : bindings[slot];
      if (!words) {
        if (edge(button)) actions.push({ empty: button });
        return;
      }
      const command = namedAction(words);
      if (command) {
        if (edge(button)) actions.push(command.action);
        return;
      }
      const first = edge(button);
      const armed = !transition && prev.layer === layer && (prev.repeatingSlots & (1 << i)) !== 0;
      const repeats = repeatSlots?.[slot] && !oncePerPress(parseHotkey(words)) && (first || armed);
      if (repeats) repeatingSlots |= 1 << i;
      if (first || (repeats && now >= prev.retryCastAt)) actions.push({ cast: words });
    });
  }
  if (walk !== null && look !== null) actions = faceBeforeCast(actions, look);
  const opensOverlay = actions.some(action => typeof action === 'object' && 'cast' in action && parseHotkey(action.cast).ask)
    || actions.includes('full-chat') || actions.includes('quick-chat') || actions.includes('menu') || actions.includes('sheet') || actions.includes('inventory') || actions.includes('map');
  // This limits local retries. The shared combat binding owns actual spell cooldowns.
  const retryCastAt = !repeatingSlots ? 0 : now >= prev.retryCastAt ? now + 120 : prev.retryCastAt;
  return { uiPress, holding, lootPresses, letterPress, lootDpad, lootStep, walk, stickWalk, dpadWalk, rightStick, stickConsumed, aim, look, faced: lookTurn, gestures:gestureState, repeatingSlots, retryCastAt, mode, connected: true, pressed, direction, held: opensOverlay ? null : walk, blockDirection, repeatAt, layer, actions };
}
