import { slotButtons } from './buttonNames';
import type { Button } from './mapping';

/** The six round buttons as they are counted without a controller: row by row, from the left. */
const order: readonly Button[] = ['r1', 'triangle', 'r2', 'square', 'circle', 'cross'];
/** The slot of the first, second… round button. */
export const touchSlots: readonly number[] = order.map(button => slotButtons.findIndex(one => one === button));
const finger = (): boolean => window.matchMedia?.('(pointer: coarse)').matches ?? false;
/** "F2", the key on a computer; "Button 2" where a finger presses it. */
export const touchName = (slot: number): string => (finger() ? 'Button ' : 'F') + (touchSlots.indexOf(slot) + 1);
/** The same for one of all 24: "F2 · set 3". */
export function touchPlace(index: number): string {
  const set = Math.floor(index / slotButtons.length);
  return touchName(index % slotButtons.length) + (set ? ' · set ' + (set + 1) : '');
}
