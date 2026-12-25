import { Direction } from '../player';
import type { Snapshot } from './mapping';
import { arrows, buttonName, combo } from './buttonNames';
import { DEFAULT_HOLD_MS, RING_MS } from '../holdTime';

const stick = ['stickNorth','stickEast','stickSouth','stickWest'] as const;
export const turnBindings = [
  { id: 'turn:north', label: 'Face north', direction: Direction.North },
  { id: 'turn:east', label: 'Face east', direction: Direction.East },
  { id: 'turn:south', label: 'Face south', direction: Direction.South },
  { id: 'turn:west', label: 'Face west', direction: Direction.West },
] as const;
const clicks = ['l3','r3','touchpad','create'] as const;
const physical = [...clicks, ...stick] as const;
type Physical = typeof physical[number];
/** L1 and L2 pick a hotkey set while held; a short tap on its own is a hotkey too (#811). */
export const tapButtons = ['l1','l2'] as const;
export type TapButton = typeof tapButtons[number];
export type Gesture = Physical | TapButton | 'l1L3' | 'l1R3' | 'l1Create';
export const gestureNames: readonly Gesture[] = ['l1','l2','l3','r3','touchpad','create','l1L3','l1R3','l1Create','stickNorth','stickEast','stickSouth','stickWest'];
/** The drawn name of a gesture for the active pad family. */
export function gestureLabel(gesture: Gesture): string {
  switch (gesture) {
    case 'l1L3': return combo('l1','l3');
    case 'l1R3': return combo('l1','r3');
    case 'l1Create': return combo('l1','create');
    case 'stickNorth': return 'Right stick ' + arrows.up;
    case 'stickEast': return 'Right stick ' + arrows.right;
    case 'stickSouth': return 'Right stick ' + arrows.down;
    case 'stickWest': return 'Right stick ' + arrows.left;
    default: return buttonName(gesture);
  }
}
export interface GestureBinding { press: string; hold: string }
export type GestureBindings = Record<Gesture,GestureBinding>;
export function defaultGestures(classic: boolean): GestureBindings {
  const result = {} as GestureBindings;
  for (const key of gestureNames) result[key] = {press:'',hold:''};
  for (const turn of turnBindings) result[stick[turn.direction]].press = turn.id;
  result.l1R3.press = 'action:focus-pane';
  result.l1.press = 'action:previous';
  result.l2.press = 'action:next';
  result.create = {press:'action:chat', hold:'action:quick-chat'};
  result.l1Create.press = 'action:controls';
  result.touchpad = {press:'action:inventory', hold:'action:map'};
  if (classic) {
    result.r3.press = 'action:next';
    result.l3.press = result.l1L3.press = 'action:stop';
    result.l1R3.press = 'action:next';
  } else {
    result.r3 = {press:'action:interact', hold:'action:tile-options'};
    result.l3 = {press:'action:next', hold:'action:stop'};
    result.l1L3.press = 'action:inventory'; // Also on pads without a touchpad.
  }
  return result;
}

export interface GestureDown<K extends string = Gesture> {
  key: K;
  since: number;
  finished: boolean;
  /** The ring showed: letting go now does nothing. */
  ring?: boolean;
}
interface GestureFrame {
  rightDirection: Direction | null;
  down: Partial<Record<Physical,GestureDown>>;
  bindings: string[];
  /** The right stick fired something other than a turn in this frame. */
  stickFired?: boolean;
}

const idleGestures: GestureFrame = {rightDirection:null, down:{}, bindings:[]};

function gestureKey(input: Physical, l1: boolean): Gesture {
  if (input === 'r3' && l1) return 'l1R3';
  if (input === 'l3' && l1) return 'l1L3';
  if (input === 'create' && l1) return 'l1Create';
  return input;
}

const walkButtons: ReadonlySet<string> = new Set(['up','right','down','left']);
const TURN_PUSH = .6, TURN_RELEASE = .3, TURN_BIAS = 1.25;
/** Latching direction of the right stick: null in the dead band keeps `prev` armed, so a push fires once. */
export function stickDirection(stick: readonly [number, number], prev: Direction | null): Direction | null {
  const [x, y] = stick, ax = Math.abs(x), ay = Math.abs(y), size = Math.max(ax, ay);
  if (size < TURN_RELEASE) return null;
  if (size < TURN_PUSH) return prev;
  const dominant = ax > ay ? x > 0 ? Direction.East : Direction.West : y > 0 ? Direction.South : Direction.North;
  // A near-diagonal keeps the direction already aimed at instead of flickering between axes.
  const ambiguous = prev !== null && Math.max(ax, ay) < TURN_BIAS * Math.min(ax, ay);
  return ambiguous ? prev : dominant;
}
export function pollGesture<K extends string>(old: GestureDown<K> | undefined, key: K, active: boolean,
  enabled: boolean, choice: GestureBinding, now: number, holdMs = DEFAULT_HOLD_MS): {down?:GestureDown<K>; binding?:string} {
  if (!active) return enabled && old && !old.finished && !old.ring && old.key === key ? {binding:choice.press} : {};
  if (!old) return {
    down:{key,since:now,finished:!enabled || !choice.hold},
    binding:enabled && !choice.hold ? choice.press : '',
  };
  if (old.finished) return {down:old};
  if (!enabled || old.key !== key) return {down:{...old,finished:true}};
  if (now-old.since >= holdMs) return {down:{...old,finished:true},binding:choice.hold};
  return {down:now-old.since >= RING_MS ? {...old,ring:true} : old};
}

/** A tap longer than this only chose a hotkey set. */
export const TAP_MS = RING_MS;
export interface Tap { button: TapButton; since: number }
/**
 * A short tap on L1 or L2, fired on release. Any other button or the right
 * stick used before that makes it a normal hold. Walking may go on.
 */
export function tapFrame(previous: Tap | null, was: ReadonlySet<string>, pad: Snapshot, enabled: boolean, now: number): {tap: Tap | null; fired?: TapButton} {
  const alone = (button: TapButton | null) => ![...pad.pressed].some(b => b !== button && !walkButtons.has(b))
    && Math.max(Math.abs(pad.right[0]), Math.abs(pad.right[1])) < TURN_RELEASE;
  if (!enabled) return {tap: null};
  if (previous && pad.pressed.has(previous.button)) {
    return {tap: now - previous.since <= TAP_MS && alone(previous.button) ? previous : null};
  }
  // Taps in quick succession: one shoulder can go down in the very frame the other is let go.
  const button = tapButtons.find(b => pad.pressed.has(b) && !was.has(b)) ?? null;
  const clean = alone(button);
  return {
    tap: button && clean ? {button, since: now} : null,
    ...(previous && clean && now - previous.since <= TAP_MS ? {fired: previous.button} : {}),
  };
}

/** A gesture is armed by its physical edge. Suspension or a modifier
 * change consumes it through release, including when the game reopens.
 * `stickTaken` drops what the right stick was doing without firing it.
 * `createTaken`: this press of Create did its work already. */
export function gestureFrame(previous: GestureFrame | undefined, pad: Snapshot, enabled: boolean,
  layout: GestureBindings, now: number, stickTaken = false, holdMs = DEFAULT_HOLD_MS, createTaken = false): GestureFrame {
  const rightDirection = stickTaken ? null : stickDirection(pad.right, previous?.rightDirection ?? null);
  if ((!previous || previous === idleGestures) && rightDirection === null &&
    !clicks.some(button => pad.pressed.has(button))) return idleGestures;
  const down: GestureFrame['down'] = {};
  const bindings: string[] = [];
  let stickFired = false;
  const stop = layout[gestureKey('l3',pad.pressed.has('l1'))];
  const stopEdge = pad.pressed.has('l3') && !previous?.down.l3 && stop.press === 'action:stop' && !stop.hold;
  for (const input of physical) {
    const button = (clicks as readonly string[]).includes(input);
    if (stickTaken && !button) continue;
    const fired = bindings.length;
    const active = button
      ? pad.pressed.has(input as typeof clicks[number]) : rightDirection !== null && stick[rightDirection] === input;
    const old = previous?.down[input];
    if (!active && !old) continue;
    const key = gestureKey(input, pad.pressed.has('l1'));
    const choice = layout[key];
    // The original layout gave Stop priority when both sticks clicked together.
    const allow = enabled && !(input === 'create' && createTaken) && !(input === 'r3' && stopEdge && choice.press === 'action:next' && !choice.hold);
    if (active) {
      if (!old) {
        const finished = !allow || !choice.hold;
        down[input] = {key, since:now, finished};
        if (allow && !choice.hold && choice.press) bindings.push(choice.press);
      } else if (old.finished) {
        down[input] = old;
      } else if (!enabled || old.key !== key || now - old.since >= holdMs) {
        down[input] = {...old, finished:true};
        if (enabled && old.key === key && choice.hold) bindings.push(choice.hold);
      } else {
        down[input] = now - old.since >= RING_MS ? {...old, ring:true} : old;
      }
    } else if (enabled && old && !old.finished && !old.ring) {
      // A release observed after a delayed frame does not establish that the
      // button was still down at the hold deadline. Only a held sample can.
      const press = layout[old.key].press;
      if (press) bindings.push(press);
    }
    if (!button && bindings.slice(fired).some(id => !turnBindings.some(turn => turn.id === id))) stickFired = true;
  }
  if (rightDirection === null && !Object.keys(down).length && !bindings.length) return idleGestures;
  return {rightDirection, down, bindings, stickFired};
}
