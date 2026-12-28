/**
 * How an upright phone shares its screen (#969): the world on top, the chat
 * below it, the joystick and the hotkeys at the bottom. The server sends only
 * a wide window of the world, so an upright screen cannot be filled with it;
 * what is left belongs to the chat instead of staying black.
 *
 * A tile has the same size whether the chat is open, hidden or being written
 * in, so nothing on the map jumps to another size.
 */
import { isLandscapeLayout } from '../chat/viewportChat';
import { HALF_H_BOTTOM, HALF_H_TOP } from '../render/region';

/** The joystick and the hotkeys, with the three buttons beside them (ui/phone.css). */
export const CONTROLS_PX = 212;
/** Less than one row for a finger is no place for lines of chat. */
export const SMALLEST_STRIP_PX = 44;
/** Two lines of chat stay under the world while the chat is hidden. */
const STRIP_PX = 56;
/** The address bar of a browser changes the height a little: only more than this is a keyboard. */
export const KEYBOARD_PX = 120;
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
  const keyboard = chatOpen && height - visible > KEYBOARD_PX;
  const chatBottom = keyboard ? visible : room;
  const chat = !chatOpen ? 0 : keyboard ? clamp(.4 * visible, 140, 200) : clamp(.31 * height, 160, 300);
  const worldBottom = Math.round(Math.max(insetTop, Math.min(rows * tile, chatBottom - chat)));
  // In the middle of what can be seen, as far as there are rows to show above and below.
  const playerY = clamp((insetTop + worldBottom) / 2, worldBottom - ROWS_BELOW * tile, ROWS_ABOVE * tile);
  return { tile, worldBottom, playerY, chatBottom, strip: !chatOpen && chatBottom - worldBottom >= SMALLEST_STRIP_PX, keyboard };
}

/** Fired on window when the chat below the world opens or closes, so that the world makes room in the same frame. */
export const PHONE_CHAT_EVENT = 'jamera:phone-chat';
let chatOpen = false;
export const phoneChatOpen = (): boolean => chatOpen;
export function setPhoneChatOpen(open: boolean): void {
  if (chatOpen === open) return;
  chatOpen = open;
  window.dispatchEvent(new Event(PHONE_CHAT_EVENT));
}

/** A phone or a small window held upright. A TV and a computer with room have an arrangement of their own. */
export const isUprightPhone = (): boolean => !document.documentElement.classList.contains('tv-layout') && !isLandscapeLayout();

const ABOVE_BATTLE_PX = 8 + 88 + 12;
const FRAME_PX = 2;
/** The button for more creatures takes a row. Only the controller and mouse still have a line below the rows. */
const ROW_PX = 44;
const REST_PX = 14;
/** A world lower than this is on a small phone. */
const SMALL_WORLD_PX = 470;
/**
 * Whole rows of the battle list between the map and the lower end of the world. Four at most, so that the
 * world stays in view, and three where it is small. A row has 44 px for a finger.
 */
export const battleRows = (worldBottom: number, insetTop: number, chatOpen: boolean): number =>
  clamp(Math.floor((worldBottom - insetTop - ABOVE_BATTLE_PX - REST_PX - FRAME_PX - 8) / ROW_PX), 1, chatOpen || worldBottom < SMALL_WORLD_PX ? 3 : 4);

/** On <html>: the battle list needs the place of the two switches of the fight (ui/phone.css). */
export const SWITCHES_LEFT = 'switches-left';
/** What it gains by that: --switches there. */
export const SWITCHES_PX = 50;

/** Is there place for one row below what stands above the rows (`above`)? `room` as for rowsLost. */
export const rowFits = (room: number, above: number, moreButton = false): boolean =>
  !(room - above - (moreButton ? 0 : REST_PX) - FRAME_PX < ROW_PX);

/**
 * How many of its `most` rows the battle list gives up for what stands above them (`above`), so that it covers nothing
 * below it. One always stays. `room`: the height for all of it with its frame, or NaN where it may only not get higher than without that.
 */
export function rowsLost(most: number, room: number, above: number, moreButton = false): number {
  const space = Number.isNaN(room) ? most * ROW_PX : room - (moreButton ? 0 : REST_PX) - FRAME_PX;
  return clamp(most - Math.floor((space - above) / ROW_PX), 0, Math.max(0, most - 1));
}

let published = '';
/** Tells the style sheets (ui/phone.css) where the parts begin and end. `top`: a phone can move the page up for its keyboard. */
export function publishPhoneScreen(screen: PhoneScreen | null, top: number, insetTop: number): void {
  const key = screen ? [screen.worldBottom, screen.chatBottom, screen.strip, screen.keyboard, chatOpen, top, insetTop].join() : '';
  if (key === published) return;
  published = key;
  const root = document.documentElement;
  root.classList.toggle('phone-upright', !!screen);
  root.classList.toggle('phone-strip', !!screen?.strip);
  root.classList.toggle('phone-typing', !!screen?.keyboard);
  root.classList.toggle('phone-chat', !!screen && chatOpen);
  const set = (name: string, value: string | null): void => { if (value === null) root.style.removeProperty(name); else root.style.setProperty(name, value); };
  set('--page-top', screen && `${top}px`);
  set('--chat-bottom', screen && `${top + screen.chatBottom}px`);
  set('--rows', screen && String(battleRows(screen.worldBottom, insetTop, chatOpen)));
}
