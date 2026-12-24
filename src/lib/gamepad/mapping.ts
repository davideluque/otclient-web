import { defaultGestures, gestureFrame, stickDirection, turnBindings, type GestureBindings, type GestureDown, pollGesture } from './gestures';
import { spellByWords } from '../spells';
import { namedAction } from './actions';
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
export type Mode = 'game' | 'ui' | 'pane';
export type PaneAction = 'pane:use'|'pane:options'|'pane:close'|'pane:leave'|'pane:up'|'pane:take-all';
export type Action = 'activate' | 'back' | 'menu' | 'interact' | 'tile-options' | 'phrases' | 'sheet' | 'next' | 'stop'
  | 'loot' | 'focus-pane' | 'quick-chat' | 'inventory' | PaneAction | {paneMove:Direction}
  | { turn: Direction } | { cast: string } | { focus: Direction; repeat?: true };
export interface Mapping {
  panePress?: Partial<Record<'cross'|'circle',GestureDown<string>>>;
  leftBlocked?: boolean;
  actions: Action[];
  mode: Mode;
  connected: boolean;
  pressed: ReadonlySet<Button>;
  direction: Direction | null;
  /** The walk to send: what the D-pad or left stick holds, bent by the right stick only with "Walk diagonally with the right stick". */
  held: WalkDirection | null;
  /** The walk the D-pad or left stick holds, before any bending. Only the D-pad can hold a diagonal. */
  walk?: WalkDirection | null;
  /** The left stick's own direction, latched so it turns only on a clear push. */
  stickWalk?: Direction | null;
  /** The D-pad's own walk, with the time two directions have been held together. */
  dpadWalk?: DpadWalk;
  /** The side the right stick is bending the walk to ("Walk diagonally with the right stick" only). */
  steer?: Direction | null;
  /** The right stick was pushed while walking: no gesture turns until it is let go. */
  stickConsumed?: boolean;
  /** The right stick moved while R3 was down: it turns nothing until it is let go. */
  pressConsumed?: boolean;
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
}
export function idle(): Mapping {
  return { actions: [], mode: 'ui', connected: false, pressed: new Set(), direction: null,
    held: null, blockDirection: false, repeatAt: 0, repeatingSlots: 0, retryCastAt: 0, layer: 0 };
}

const paneButtons = ['cross','circle'] as const;
const cardinals = ['up', 'right', 'down', 'left'] as const;
const paneControls = [...paneButtons, 'create', ...cardinals] as const;

// The selected pane owns item gestures, Take all and slot navigation. Sample
// these at transfer while walking, targeting and spells continue across panes.
export function transferPaneFocus(prev: Mapping, snapshot: Snapshot, now: number): Mapping {
  const pressed = new Set(prev.pressed);
  const panePress: Mapping['panePress'] = {};
  for (const button of paneControls) {
    if (snapshot.pressed.has(button)) pressed.add(button);
    else pressed.delete(button);
  }
  for (const button of paneButtons) {
    if (pressed.has(button)) panePress[button] = {key:button, since:now, finished:true};
  }
  const blockDirection = cardinals.some(button => pressed.has(button));
  return {...prev, pressed, panePress, direction:null, blockDirection, repeatAt:0};
}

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

/**
 * Optional right-stick steering (#504, off by default since #705). Only the push sideways to the walk counts:
 * past STEER_PUSH it bends the walk to that diagonal wherever the stick is
 * on the other axis, and it lets go below STEER_RELEASE.
 */
export const STEER_PUSH = .5, STEER_RELEASE = 1 / 3;
const DIAGONALS: Record<string, WalkDirection> = {
  [`${Direction.North}${Direction.East}`]: 4, [`${Direction.South}${Direction.East}`]: 5,
  [`${Direction.South}${Direction.West}`]: 6, [`${Direction.North}${Direction.West}`]: 7,
};
/** The diagonal between a walk and a perpendicular side, e.g. north + east = north-east. */
export function diagonalOf(walk: Direction, side: Direction): WalkDirection | null {
  const vertical = walk % 2 === 0 ? walk : side, horizontal = walk % 2 === 0 ? side : walk;
  return DIAGONALS[`${vertical}${horizontal}`] ?? null;
}
/** The side the right stick steers a walk to, or null for straight. */
export function steerSide(walk: Direction, right: readonly [number, number], prev: Direction | null): Direction | null {
  const across = walk % 2 === 0 ? right[0] : right[1];
  const side: Direction = walk % 2 === 0 ? across > 0 ? Direction.East : Direction.West
    : across > 0 ? Direction.South : Direction.North;
  const push = Math.abs(across);
  if (push >= STEER_PUSH) return side;
  return prev === side && push >= STEER_RELEASE ? side : null;
}
/**
 * Looking (and optional steering) takes the right stick only while every
 * stick gesture still turns (or is unbound): a player who bound the stick
 * to something else keeps that binding while walking.
 */
export function stickTurns(layout: GestureBindings): boolean {
  return (['stickNorth','stickEast','stickSouth','stickWest'] as const).every(key =>
    !layout[key].hold && (!layout[key].press || turnBindings.some(turn => turn.id === layout[key].press)));
}
export const STICK_REST = .3;

const defaults = defaultGestures(false);
/** Puts a turn to `look` before the first cast aimed where the character faces. */
function faceBeforeCast(actions: Action[], look: Direction): Action[] {
  const at = actions.findIndex(action => typeof action === 'object' && 'cast' in action && !!spellByWords(action.cast)?.facing);
  return at < 0 ? actions : [...actions.slice(0, at), { turn: look }, ...actions.slice(at)];
}

/**
 * One controller frame. The left stick (or D-pad) walks and the right stick
 * looks: neither changes the other (#705). While walking, the right stick
 * remembers a direction instead of turning, because every step faces the
 * walk; the turn is sent when the walk stops and before a facing spell.
 * `bend` restores #504 steering, where the right stick bends the walk.
 * `loot`: a body waits, so a new press of cross loots instead of casting (#770).
 */
export function mapFrame(prev: Mapping, pad: Snapshot | null, mode: Mode, bindings: readonly string[], now: number, repeatSlots?: readonly boolean[], gestures: GestureBindings = defaults, bend = false, loot = false): Mapping {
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
  const left = directionFromKnob(...pad.left, 1, mode === 'pane' ? prevWalk !== null && prevWalk < 4 ? prevWalk as Direction : null : prev.direction);
  // Clicking L3 must not start a walk or change its direction.
  const prevStickWalk = prev.stickWalk ?? null;
  const rawStickWalk = walkFromStick(pad.left, prevStickWalk);
  const stickWalk = pressed.has('l3') && rawStickWalk !== null ? prevStickWalk : rawStickWalk;
  const dpadWalk = walkFromDpad(pressed, prev.dpadWalk, now);
  const direction = dpad < 0 ? mode === 'pane' ? null : left : dpad as Direction;
  const transition = !prev.connected || prev.mode !== mode;
  const blockDirection = (direction !== null || mode === 'game' && rawStickWalk !== null) && (transition || prev.blockDirection);
  const walkingIntoPane = mode === 'pane' && prev.mode === 'game' && prev.held !== null &&
    !cardinals.some(button => prev.pressed.has(button));
  const leftBlocked = (left !== null || rawStickWalk !== null) && !walkingIntoPane && (transition || !!prev.leftBlocked);
  const walk: WalkDirection | null = mode === 'pane' && !leftBlocked ? stickWalk
    : mode === 'game' && !blockDirection ? dpad >= 0 ? dpadWalk.walk : stickWalk : null;
  // While walking the right stick turns nothing until it is let go: it
  // looks (default) or bends the walk ("Walk diagonally with the right stick").
  const turns = stickTurns(gestures);
  const stickAtRest = Math.max(Math.abs(pad.right[0]), Math.abs(pad.right[1])) < STICK_REST;
  const stickConsumed = !stickAtRest && turns && (walk !== null || !!prev.stickConsumed);
  // A stick that slips while R3 is clicked does not turn away from the door or NPC.
  const pressConsumed = !stickAtRest && (pressed.has('r3') || !!prev.pressConsumed);
  const steers = bend && walk !== null && walk < 4 && turns;
  const straight = walk as Direction;
  const prevSteer = prev.steer !== undefined && prev.steer !== null && steers && (prev.steer + straight) % 2 === 1
    ? prev.steer : null;
  const steer = steers ? steerSide(straight, pad.right, prevSteer) : null;
  const held: WalkDirection | null = walk !== null && steer !== null ? diagonalOf(straight, steer) : walk;
  // Looking: remember the right stick while walking, face it when the walk stops.
  const aim = pressConsumed ? null : stickDirection(pad.right, prev.aim ?? null);
  const looks = turns && !bend && mode !== 'ui';
  let look: Direction | null = null;
  let lookTurn: Direction | null = null;
  if (looks) {
    const remembered = prev.look ?? null;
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
  const allowGesture = !transition && mode !== 'ui' && !pressed.has('options') && !pressed.has('create');
  const gesturePad = stickConsumed || pressConsumed ? {...pad, right: [0, 0] as const} : pad;
  const gestureState = gestureFrame(prev.gestures, gesturePad, allowGesture, gestures, now);
  const panePress: Mapping['panePress'] = {};
  if (mode === 'pane') {
    for (const button of paneButtons) {
      const old = prev.panePress?.[button];
      if (!pressed.has(button) && !old) continue;
      const key = (pressed.has('l1') ? 'l1:' : '')+button;
      const choice = button === 'cross' ? {press:'pane:use',hold:'pane:options'} :
        pressed.has('l1') ? {press:'pane:up',hold:''} : {press:'pane:leave',hold:'pane:close'};
      const result = pollGesture(old,key,pressed.has(button),allowGesture,choice,now);
      if (result.down) panePress[button] = result.down;
      if (result.binding) actions.push(result.binding as PaneAction);
    }
  }
  let repeatAt = prev.repeatAt;
  let repeatingSlots = 0;
  if (lookTurn !== null) actions.push({ turn: lookTurn });
  if (mode === 'ui') {
    if (edge('options')) actions.push('menu');
    else if (edge('create')) actions.push('sheet');
    else if (edge('circle')) actions.push('back');
    else if (edge('cross')) actions.push('activate');
    else if (direction !== null && !blockDirection && (direction !== prev.direction || now >= repeatAt)) {
      // A held direction repeats; menus such as Settings treat a repeat differently from a new press.
      actions.push(direction === prev.direction ? { focus: direction, repeat: true } : { focus: direction });
      repeatAt = now + (direction !== prev.direction ? 380 : 150);
    }
  } else if (edge('options')) actions.push('menu');
  else if (edge('create')) actions.push(pressed.has('l1') ? 'phrases' : mode === 'pane' ? 'pane:take-all' : 'sheet');
  else {
    if (mode === 'pane' && direction !== null && !blockDirection && (direction !== prev.direction || now >= repeatAt)) {
      actions.push({paneMove:direction});
      repeatAt = now + (direction !== prev.direction ? 380 : 150);
    }
    for (const binding of gestureState.bindings) {
      const turn = turnBindings.find(entry => entry.id === binding);
      actions.push(turn ? { turn: turn.direction } : namedAction(binding)?.action ?? { cast: binding });
    }
    slots.forEach((button, i) => {
      if (mode === 'pane' && (button === 'cross' || button === 'circle')) return;
      if (loot && layer === 0 && button === 'cross') {
        if (edge(button)) actions.push('loot');
        return;
      }
      const slot = layer * slots.length + i;
      const words = bindings[slot];
      if (!words || !pressed.has(button)) return;
      const first = edge(button);
      const command = namedAction(words);
      if (command) {
        if (first) actions.push(command.action);
        return;
      }
      const armed = !transition && prev.layer === layer && (prev.repeatingSlots & (1 << i)) !== 0;
      if (repeatSlots?.[slot] && (first || armed)) repeatingSlots |= 1 << i;
      if (first || (armed && repeatSlots?.[slot] && now >= prev.retryCastAt)) actions.push({ cast: words });
    });
  }
  if (walk !== null && look !== null) actions = faceBeforeCast(actions, look);
  const opensOverlay = actions.includes('phrases') || actions.includes('quick-chat') || actions.includes('menu') || actions.includes('sheet') || actions.includes('inventory');
  // This limits local retries. The shared combat binding owns actual spell cooldowns.
  const retryCastAt = !repeatingSlots ? 0 : now >= prev.retryCastAt ? now + 120 : prev.retryCastAt;
  return { panePress, leftBlocked, walk, stickWalk, dpadWalk, steer, stickConsumed, pressConsumed, aim, look, faced: lookTurn, gestures:gestureState, repeatingSlots, retryCastAt, mode, connected: true, pressed, direction, held: opensOverlay ? null : held, blockDirection, repeatAt, layer, actions };
}
