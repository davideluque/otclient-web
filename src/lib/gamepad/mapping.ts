import { defaultGestures, gestureFrame, turnBindings, type GestureBindings, type GestureDown, pollGesture } from './gestures';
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
  | 'focus-pane' | 'quick-chat' | PaneAction | {paneMove:Direction}
  | { turn: Direction } | { cast: string } | { focus: Direction };
export interface Mapping {
  panePress?: Partial<Record<'cross'|'circle',GestureDown<string>>>;
  leftBlocked?: boolean;
  actions: Action[];
  mode: Mode;
  connected: boolean;
  pressed: ReadonlySet<Button>;
  direction: Direction | null;
  /** The walk to send: a cardinal, or a diagonal while the right stick steers. */
  held: WalkDirection | null;
  /** The straight walk the D-pad or left stick holds, before steering. */
  walk?: Direction | null;
  /** The side the right stick is bending the walk to. */
  steer?: Direction | null;
  /** The right stick steered or was pushed while walking: no turns until it is let go. */
  stickConsumed?: boolean;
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
 * Right-stick steering (#504). Only the push sideways to the walk counts:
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
 * Steering takes the right stick only while every stick gesture still
 * turns (or is unbound): a player who bound the stick to something else
 * keeps that binding while walking.
 */
export function stickSteers(layout: GestureBindings): boolean {
  return (['stickNorth','stickEast','stickSouth','stickWest'] as const).every(key =>
    !layout[key].hold && (!layout[key].press || turnBindings.some(turn => turn.id === layout[key].press)));
}
const STICK_REST = .3;

const defaults = defaultGestures(false);
export function mapFrame(prev: Mapping, pad: Snapshot | null, mode: Mode, bindings: readonly string[], now: number, repeatSlots?: readonly boolean[], gestures: GestureBindings = defaults): Mapping {
  if (!pad) return idle();
  const { pressed } = pad;
  const layer = Number(pressed.has('l1')) + 2 * Number(pressed.has('l2'));
  let dpad = cardinals.findIndex(b => pressed.has(b));
  if (pad.hatDiagonal) {
    const latest = cardinals.findIndex(b => pressed.has(b) && !prev.pressed.has(b));
    if (latest >= 0) dpad = latest;
    else if (prev.direction !== null && pressed.has(cardinals[prev.direction])) dpad = prev.direction;
  }
  const left = directionFromKnob(...pad.left, 1, mode === 'pane' ? prev.walk ?? null : prev.direction);
  const direction = dpad < 0 ? mode === 'pane' ? null : left : dpad as Direction;
  const transition = !prev.connected || prev.mode !== mode;
  const blockDirection = direction !== null && (transition || prev.blockDirection);
  const walkingIntoPane = mode === 'pane' && prev.mode === 'game' && prev.held !== null &&
    !cardinals.some(button => prev.pressed.has(button));
  const leftBlocked = left !== null && !walkingIntoPane && (transition || !!prev.leftBlocked);
  const walk = mode === 'pane' && !leftBlocked ? left : mode === 'game' && !blockDirection ? direction : null;
  // While walking, the right stick bends the walk instead of turning. A
  // push made while walking turns nothing until the stick is let go.
  const steers = walk !== null && stickSteers(gestures);
  const stickAtRest = Math.max(Math.abs(pad.right[0]), Math.abs(pad.right[1])) < STICK_REST;
  const stickConsumed = !stickAtRest && (steers || (!!prev.stickConsumed && stickSteers(gestures)));
  const prevSteer = prev.steer !== undefined && prev.steer !== null && walk !== null && (prev.steer + walk) % 2 === 1
    ? prev.steer : null;
  const steer = steers ? steerSide(walk, pad.right, prevSteer) : null;
  const held: WalkDirection | null = walk !== null && steer !== null ? diagonalOf(walk, steer) : walk;
  const actions: Action[] = [];
  const edge = (b: Button) => !transition && pressed.has(b) && !prev.pressed.has(b);
  const allowGesture = !transition && mode !== 'ui' && !pressed.has('options') && !pressed.has('create');
  const gesturePad = stickConsumed ? {...pad, right: [0, 0] as const} : pad;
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
  if (mode === 'ui') {
    if (edge('options')) actions.push('menu');
    else if (edge('create')) actions.push('sheet');
    else if (edge('circle')) actions.push('back');
    else if (edge('cross')) actions.push('activate');
    else if (direction !== null && !blockDirection && (direction !== prev.direction || now >= repeatAt)) {
      actions.push({ focus: direction });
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
  const opensOverlay = actions.includes('phrases') || actions.includes('quick-chat') || actions.includes('menu') || actions.includes('sheet');
  // This limits local retries. The shared combat binding owns actual spell cooldowns.
  const retryCastAt = !repeatingSlots ? 0 : now >= prev.retryCastAt ? now + 120 : prev.retryCastAt;
  return { panePress, leftBlocked, walk, steer, stickConsumed, gestures:gestureState, repeatingSlots, retryCastAt, mode, connected: true, pressed, direction, held: opensOverlay ? null : held, blockDirection, repeatAt, layer, actions };
}
