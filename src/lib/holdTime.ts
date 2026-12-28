import type { Gesture } from './gamepad/gestures';

/**
 * One rule for tap and hold (#832): a tap does the main thing, a hold the
 * bigger version of it. After RING_MS a ring fills around the button's hint.
 * From then on letting go early cancels: it never does the tap any more.
 */
export const RING_MS = 200;
/** Where a hold could lose something. Not a setting. */
export const LOSING_HOLD_MS = 1000;
export const HOLD_CHOICES = [300, 500, 700, 1000] as const;
export const DEFAULT_HOLD_MS = 500;
const KEY = 'otclient.pad.holdMs';

export function loadHoldMs(): number {
  try {
    const saved = Number(localStorage.getItem(KEY));
    return HOLD_CHOICES.find(ms => ms === saved) ?? DEFAULT_HOLD_MS;
  } catch { return DEFAULT_HOLD_MS; }
}
export function saveHoldMs(ms: number): void {
  try { localStorage.setItem(KEY, String(ms)); } catch { /* This session only. */ }
}

/** A hold on its way: the ring shows, and letting go does nothing. */
export interface Holding { button: Gesture | 'cross' | 'circle' | 'square'; binding: string; since: number }
