import { Direction } from '../player';
import type { Snapshot } from './mapping';
import { bindingLabel } from './actions';
import { arrows, buttonName, combo, hasTouchpad } from './buttonNames';
import { DEFAULT_HOLD_MS, RING_MS } from '../holdTime';

const stick = ['stickNorth','stickEast','stickSouth','stickWest'] as const;
export const turnBindings = [
  { id: 'turn:north', label: 'Face north', direction: Direction.North },
  { id: 'turn:east', label: 'Face east', direction: Direction.East },
  { id: 'turn:south', label: 'Face south', direction: Direction.South },
  { id: 'turn:west', label: 'Face west', direction: Direction.West },
] as const;
/** What a stick or hold does, in words. */
export const gestureBinding = (binding: string): string => turnBindings.find(turn => turn.id === binding)?.label ?? bindingLabel(binding);
const clicks = ['l3','r3','touchpad','create'] as const;
const physical = [...clicks, ...stick] as const;
type Physical = typeof physical[number];
/** L1 and L2 only pick a hotkey set while held. */
export type Gesture = Physical | 'l1L3' | 'l1R3' | 'l1Create' | 'l1Touchpad' | 'l2Create';
export const gestureNames: readonly Gesture[] = ['l3','r3','touchpad','create','l1L3','l1R3','l1Create','l1Touchpad','l2Create','stickNorth','stickEast','stickSouth','stickWest'];
/** The drawn name of a gesture for the active pad family. */
export function gestureLabel(gesture: Gesture): string {
  switch (gesture) {
    case 'l1L3': return combo('l1','l3');
    case 'l1R3': return combo('l1','r3');
    case 'l1Create': return combo('l1','create');
    case 'l2Create': return combo('l2','create');
    case 'l1Touchpad': return combo('l1','touchpad');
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
  result.create = {press:'action:chat', hold:'action:quick-chat'};
  result.l1Create.press = 'action:controls';
  // On every pad, and nothing anybody presses in a fight: a whole preset must not change by accident.
  result.l1Touchpad.press = result.l2Create.press = 'action:next-preset';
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

/** Whether this pad can do it now: with L1 or L2 held some buttons do something else, and not every pad has a touchpad. */
export function gestureThere(name: Gesture, l1: boolean, l2: boolean): boolean {
  if (!hasTouchpad() && (name === 'touchpad' || name === 'l1Touchpad')) return false;
  return physical.some(input => gestureKey(input, l1, l2) === name);
}
function gestureKey(input: Physical, l1: boolean, l2: boolean): Gesture {
  if (input === 'create' && l2 && !l1) return 'l2Create';
  if (input === 'r3' && l1) return 'l1R3';
  if (input === 'l3' && l1) return 'l1L3';
  if (input === 'create' && l1) return 'l1Create';
  if (input === 'touchpad' && l1) return 'l1Touchpad';
  return input;
}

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

/** A gesture is armed by its physical edge. Suspension or a modifier
 * change consumes it through release, including when the game reopens.
 * `stickTaken` drops what the right stick was doing without firing it.
 * `r3Taken`: this press of R3 did its work already.
 * `slowTap`: R3 let go before the hold is complete is still a press, not a hold called off. */
export function gestureFrame(previous: GestureFrame | undefined, pad: Snapshot, enabled: boolean,
  layout: GestureBindings, now: number, stickTaken = false, holdMs = DEFAULT_HOLD_MS, r3Taken = false, slowTap = false): GestureFrame {
  const rightDirection = stickTaken ? null : stickDirection(pad.right, previous?.rightDirection ?? null);
  if ((!previous || previous === idleGestures) && rightDirection === null &&
    !clicks.some(button => pad.pressed.has(button))) return idleGestures;
  const down: GestureFrame['down'] = {};
  const bindings: string[] = [];
  let stickFired = false;
  const l1 = pad.pressed.has('l1'), l2 = pad.pressed.has('l2');
  const stop = layout[gestureKey('l3', l1, l2)];
  const stopEdge = pad.pressed.has('l3') && !previous?.down.l3 && stop.press === 'action:stop' && !stop.hold;
  for (const input of physical) {
    const button = (clicks as readonly string[]).includes(input);
    if (stickTaken && !button) continue;
    const fired = bindings.length;
    const active = button
      ? pad.pressed.has(input as typeof clicks[number]) : rightDirection !== null && stick[rightDirection] === input;
    const old = previous?.down[input];
    if (!active && !old) continue;
    const key = gestureKey(input, l1, l2);
    const choice = layout[key];
    // The original layout gave Stop priority when both sticks clicked together.
    const allow = enabled && !(input === 'r3' && r3Taken) && !(input === 'r3' && stopEdge && choice.press === 'action:next' && !choice.hold);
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
    } else if (enabled && old && !old.finished && (!old.ring || slowTap && old.key === 'r3')) {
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
