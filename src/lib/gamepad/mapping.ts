import { namedAction } from './actions';
import { Direction } from '../player';
import { directionFromKnob } from '../joystick';

export const slots = ['cross', 'circle', 'square', 'triangle', 'r1', 'r2'] as const;
export const buttons = [...slots, 'l1', 'l2', 'options', 'create', 'l3', 'r3', 'up', 'right', 'down', 'left'] as const;
export type Button = typeof buttons[number];
export interface Snapshot {
  pressed: ReadonlySet<Button>;
  hatDiagonal?: boolean;
  left: readonly [number, number];
  right: readonly [number, number];
}
export type Mode = 'game' | 'ui';
export type Action = 'activate' | 'back' | 'menu' | 'phrases' | 'sheet' | 'next' | 'stop'
  | { turn: Direction } | { cast: string } | { focus: Direction };
export interface Mapping {
  actions: Action[];
  mode: Mode;
  connected: boolean;
  pressed: ReadonlySet<Button>;
  direction: Direction | null;
  held: Direction | null;
  blockDirection: boolean;
  repeatAt: number;
  /** Bits for the six slots armed by a fresh press on this layer. */
  repeatingSlots: number;
  retryCastAt: number;
  layer: number;
  /** Direction the right stick has already turned (or was held toward when turning became possible). */
  turned: Direction | null;
}
export function idle(): Mapping {
  return { actions: [], mode: 'ui', connected: false, pressed: new Set(), direction: null,
    held: null, blockDirection: false, repeatAt: 0, repeatingSlots: 0, retryCastAt: 0, layer: 0, turned: null };
}

const TURN_PUSH = .6, TURN_RELEASE = .3, TURN_BIAS = 1.25;
/** Latching direction of the right stick: null in the dead band keeps `prev` armed, so a push fires once. */
function stickDirection(stick: readonly [number, number], prev: Direction | null): { dir: Direction | null; fire: boolean } {
  const [x, y] = stick, ax = Math.abs(x), ay = Math.abs(y), size = Math.max(ax, ay);
  if (size < TURN_RELEASE) return { dir: null, fire: false };
  if (size < TURN_PUSH) return { dir: prev, fire: false };
  const dominant = ax > ay ? x > 0 ? Direction.East : Direction.West : y > 0 ? Direction.South : Direction.North;
  // A near-diagonal keeps the direction already aimed at instead of flickering between axes.
  const ambiguous = prev !== null && Math.max(ax, ay) < TURN_BIAS * Math.min(ax, ay);
  const dir = ambiguous ? prev : dominant;
  return { dir, fire: dir !== prev };
}
export function mapFrame(prev: Mapping, pad: Snapshot | null, mode: Mode, bindings: readonly string[], now: number, repeatSlots?: readonly boolean[]): Mapping {
  if (!pad) return idle();
  const { pressed } = pad;
  const layer = Number(pressed.has('l1')) + 2 * Number(pressed.has('l2'));
  const cardinals = ['up', 'right', 'down', 'left'] as const;
  let dpad = cardinals.findIndex(b => pressed.has(b));
  if (pad.hatDiagonal) {
    const latest = cardinals.findIndex(b => pressed.has(b) && !prev.pressed.has(b));
    if (latest >= 0) dpad = latest;
    else if (prev.direction !== null && pressed.has(cardinals[prev.direction])) dpad = prev.direction;
  }
  const direction = dpad < 0 ? directionFromKnob(...pad.left, 1, prev.direction) : dpad as Direction;
  const transition = !prev.connected || prev.mode !== mode;
  const blockDirection = direction !== null && (transition || prev.blockDirection);
  const held = mode === 'game' && !blockDirection ? direction : null;
  const actions: Action[] = [];
  // Outside game mode, or on the frame mode/connection changes, the stick only arms: no stray turn.
  const stick = stickDirection(pad.right, prev.connected ? prev.turned : null);
  const turned = stick.dir;
  if (!transition && mode === 'game' && stick.fire && turned !== null && !pressed.has('options') && !pressed.has('create')) actions.push({ turn: turned });
  const edge = (b: Button) => !transition && pressed.has(b) && !prev.pressed.has(b);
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
  else if (edge('create')) actions.push(pressed.has('l1') ? 'phrases' : 'sheet');
  else {
    if (edge('l3')) actions.push('stop');
    else if (edge('r3')) actions.push('next');
    slots.forEach((button, i) => {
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
  const opensOverlay = actions.includes('phrases') || actions.includes('menu') || actions.includes('sheet');
  // This limits local retries. The shared combat binding owns actual spell cooldowns.
  const retryCastAt = !repeatingSlots ? 0 : now >= prev.retryCastAt ? now + 120 : prev.retryCastAt;
  return { repeatingSlots, retryCastAt, mode, connected: true, pressed, direction, held: opensOverlay ? null : held, blockDirection, repeatAt, layer, actions, turned };
}
