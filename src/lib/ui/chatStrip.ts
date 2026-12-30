import { deviceSetting } from '../deviceSettings';
import { ownJoystick } from '../playStyle';

/** Heights in units of the interface. The edge, tabs and field take 8 + 36 + 40 (chatStrip.css). */
const FRAME = 84;
const LINE = 22;
const START = FRAME + 3 * LINE;
const MIN_ROWS = 7.5;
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

export function stripHeight(height: number, unit: number, wanted = START): number {
  return Math.min(Math.floor(height * .45), Math.max(Math.ceil((FRAME + LINE) * unit), Math.round(wanted * unit)));
}

/** Only the starting height decides the tile size. The canvas itself stops at the last available column. */
export function shareComputerScreen(height: number, unit: number, choice: StripChoice) {
  const room = height - stripHeight(height, unit);
  const tile = [128, 96].find(step => room >= MIN_ROWS * step) ?? 64;
  const strip = folds(height, choice) ? Math.ceil(36 * unit) : stripHeight(height, unit, choice.height);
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
