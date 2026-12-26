/**
 * How an upright phone shares its screen (#969): the world on top, the chat
 * below it, the joystick and the hotkeys at the bottom. The server sends only
 * a wide window of the world, so an upright screen cannot be filled with it;
 * what is left belongs to the chat instead of staying black.
 *
 * A tile has the same size whether the chat is open, hidden or being written
 * in, so nothing on the map jumps to another size.
 */
import { HALF_H_BOTTOM, HALF_H_TOP } from '../render/region';

/** The joystick and the hotkeys, with the three buttons beside them (ui/phone.css). */
export const CONTROLS_PX = 212;
/** Less than one row for a finger is no place for lines of chat. */
export const SMALLEST_STRIP_PX = 44;
/** Two lines of chat stay under the world while the chat is hidden. */
const STRIP_PX = 88;
/** Tiles across: never fewer than 9, and never more than the 11 a phone always had. */
const FEWEST_TILES = 9;
const MOST_TILES = 11;
/** Rows above and below the player that have always been sent, also while the camera runs a step ahead (jamera/viewport.ts). */
const ROWS_ABOVE = HALF_H_TOP - .5;
const ROWS_BELOW = HALF_H_BOTTOM - .5;

export interface PhoneScreenInput {
  width: number;
  /** The whole screen, also while the keyboard covers a part of it. */
  height: number;
  /** What the keyboard leaves of it. */
  visible: number;
  insetTop: number;
  insetBottom: number;
  chatOpen: boolean;
}
export interface PhoneScreen {
  /** One tile in CSS pixels. */
  tile: number;
  /** The world ends here; the chat or its last lines begin. */
  worldBottom: number;
  /** The middle of the player's tile. */
  playerY: number;
  /** The chat, or the strip for its last lines, ends here. */
  chatBottom: number;
  /** There is room for lines below the world. Without it they stand on the world and fade. */
  strip: boolean;
  /** The keyboard has the place of the joystick and the hotkeys. */
  keyboard: boolean;
}

const clamp = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value));

export function sharePhoneScreen({ width, height, visible, insetTop, insetBottom, chatOpen }: PhoneScreenInput): PhoneScreen {
  const rows = ROWS_ABOVE + ROWS_BELOW;
  const room = Math.max(0, height - CONTROLS_PX - insetBottom);
  let tile = clamp((room - STRIP_PX) / rows, width / MOST_TILES, width / FEWEST_TILES);
  // A strip too low for a line would only be a black bar again: then the world has all of it.
  if (room - rows * tile < SMALLEST_STRIP_PX) tile = Math.max(tile, room / rows);
  // The address bar of a browser changes the height a little: that alone is no keyboard.
  const keyboard = chatOpen && height - visible > 120;
  const chatBottom = keyboard ? visible : room;
  const chat = !chatOpen ? 0 : keyboard ? clamp(.4 * visible, 140, 200) : clamp(.31 * height, 160, 300);
  const worldBottom = Math.round(Math.max(insetTop, Math.min(rows * tile, chatBottom - chat)));
  // In the middle of what can be seen, as far as there are rows to show above and below.
  const playerY = clamp((insetTop + worldBottom) / 2, worldBottom - ROWS_BELOW * tile, ROWS_ABOVE * tile);
  return { tile, worldBottom, playerY, chatBottom, strip: !chatOpen && chatBottom - worldBottom >= SMALLEST_STRIP_PX, keyboard };
}
