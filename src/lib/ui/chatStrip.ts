import { deviceSetting } from '../deviceSettings';
import { ownJoystick } from '../playStyle';

/** In units of the interface, as in chatStrip.css: tabs and field, and the padding around the field and the list. */
const CONTROL = 40, PAD = 8;
/** The edge to pull at, so many lines of 17px at 1.45 with a gap between them, tabs, field and padding. */
const withLines = (lines: number, unit: number): number =>
  Math.ceil((8 + 25 * lines + 4 * (lines - 1) + 2 * CONTROL + 4 * PAD) * unit);
/** In a low window, or a very wide one with its large letters, the world needs the room more than a third line. */
const startLines = (height: number, unit: number): number => height < 800 || withLines(3, unit) > height * .3 ? 2 : 3;
/** Squares of 128 or 96 pixels, and the rows that must fit. The smaller ones fill a laptop's window, which is worth a little of a row. */
const TILES = [[128, 7], [96, 6.6]];
const KEY = 'otclient.chat.strip';

export const mouseComputer = (): boolean => document.documentElement.matches('.computer:not(.pad-input)');
export const canFillWorld = (): boolean => mouseComputer() && !ownJoystick();
export const fillsWorld = (): boolean => canFillWorld() && deviceSetting('fillWorld');
export const hasChatStrip = (): boolean => mouseComputer() && !fillsWorld();
export const stripField = (target: EventTarget | null): target is HTMLInputElement =>
  target instanceof HTMLInputElement && target.matches('.quick-chat.strip.open .quick-chat-input-row input') && hasChatStrip();

export interface StripChoice {
  height?: number;
  folded?: boolean;
}

export function loadStrip(): StripChoice {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return {
      height: Number.isFinite(saved.height) ? saved.height : undefined,
      folded: typeof saved.folded === 'boolean' ? saved.folded : undefined,
    };
  } catch { return {}; }
}

export function saveStrip(choice: StripChoice): void {
  try { localStorage.setItem(KEY, JSON.stringify(choice)); } catch { /* Session only. */ }
}

export const shortWindow = (height: number): boolean => height < 630;
export const folds = (height: number, choice: StripChoice): boolean => choice.folded ?? shortWindow(height);

/** Pulled down it keeps one line. */
export function stripHeight(height: number, unit: number, wanted?: number): number {
  const lines = wanted === undefined ? withLines(startLines(height, unit), unit) : Math.max(withLines(1, unit), Math.round(wanted * unit));
  return Math.min(Math.floor(height * .45), lines);
}

/** Only its tabs, with the last line in them. */
export const foldedHeight = (unit: number): number => Math.ceil(CONTROL * unit);

/** Only the starting height decides the tile size. The canvas itself stops at the last available column. */
export function shareComputerScreen(height: number, unit: number, choice: StripChoice) {
  const room = height - stripHeight(height, unit);
  const tile = TILES.find(([size, rows]) => room >= rows * size)?.[0] ?? 64;
  const strip = folds(height, choice) ? foldedHeight(unit) : stripHeight(height, unit, choice.height);
  return { tile, worldBottom: height - strip };
}

/** Like the phone chat, tell the viewport in the same frame, also while the edge is being pulled. */
export const STRIP_EVENT = 'jamera:chat-strip';
let shown: StripChoice | null = null;
export const chatStrip = (): StripChoice | null => shown;
export function showStrip(next: StripChoice | null): void {
  if (shown === next || shown && next && shown.height === next.height && shown.folded === next.folded) return;
  shown = next;
  window.dispatchEvent(new Event(STRIP_EVENT));
}
