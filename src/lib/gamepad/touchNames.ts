import { slotButtons } from './buttonNames';
import type { Button } from './mapping';

/** The six round buttons as they are counted without a controller: healing is on 1, the attack on 2, light on 3. */
const order: readonly Button[] = ['cross', 'square', 'triangle', 'circle', 'r1', 'r2'];
/** The slot of the first, second… round button: the keys 1 to 6. */
export const touchSlots: readonly number[] = order.map(button => slotButtons.findIndex(one => one === button));
const finger = (): boolean => window.matchMedia?.('(pointer: coarse)').matches ?? false;
export const touchNumber = (slot: number): number => touchSlots.indexOf(slot) + 1;
/** "Key 2" on a computer, "Button 2" where a finger presses it. */
export const touchName = (slot: number): string => (finger() ? 'Button ' : 'Key ') + touchNumber(slot);
/** The same for one of all 24: "Key 2 · set 3". */
export function touchPlace(index: number): string {
  const set = Math.floor(index / slotButtons.length);
  return touchName(index % slotButtons.length) + (set ? ' · set ' + (set + 1) : '');
}
