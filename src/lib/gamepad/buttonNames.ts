/**
 * The one place that names controller buttons (#707). Actions stay bound to
 * a button's POSITION (the standard-mapping slot); only the drawn name
 * changes with the pad family. No other screen writes a button name by hand
 * (buttonNames.test.ts enforces it), so a new family or badge lands here.
 */
import type { Button } from './mapping';

export type PadFamily = 'playstation' | 'xbox' | 'nintendo' | 'unknown';
/** The Settings → Controller choice: follow the pad, or force one family. */
export type FamilyChoice = 'auto' | Exclude<PadFamily, 'unknown'>;
export const familyChoices: readonly FamilyChoice[] = ['auto', 'playstation', 'xbox', 'nintendo'];
export const familyChoiceLabels: Record<FamilyChoice, string> = {
  auto: 'Automatic', playstation: 'PlayStation', xbox: 'Xbox', nintendo: 'Nintendo',
};

type Named = Exclude<Button, 'up' | 'right' | 'down' | 'left'>;
// Rows follow the issue's table: bottom, right, left, top face buttons, then
// shoulders, triggers, stick presses and the two centre buttons.
const names: Record<PadFamily, Record<Named, string>> = {
  playstation: {
    cross: '✕', circle: '○', square: '□', triangle: '△', l1: 'L1', r1: 'R1', l2: 'L2', r2: 'R2',
    l3: 'L3', r3: 'R3', create: 'Create', options: 'Options', touchpad: 'Touchpad',
  },
  xbox: {
    cross: 'A', circle: 'B', square: 'X', triangle: 'Y', l1: 'LB', r1: 'RB', l2: 'LT', r2: 'RT',
    l3: 'LS', r3: 'RS', create: 'View', options: 'Menu', touchpad: 'Touchpad',
  },
  nintendo: {
    cross: 'B', circle: 'A', square: 'Y', triangle: 'X', l1: 'L', r1: 'R', l2: 'ZL', r2: 'ZR',
    l3: 'LS', r3: 'RS', create: '−', options: '+', touchpad: 'Touchpad',
  },
  unknown: {
    cross: 'Bottom', circle: 'Right', square: 'Left', triangle: 'Top', l1: 'L1', r1: 'R1', l2: 'L2', r2: 'R2',
    l3: 'L3', r3: 'R3', create: 'Select', options: 'Start', touchpad: 'Touchpad',
  },
};
const dpad: Record<'up' | 'right' | 'down' | 'left', string> = {
  up: 'D-pad up', right: 'D-pad right', down: 'D-pad down', left: 'D-pad left',
};
/** Arrows for compact legends, where "D-pad up" would not fit. */
export const arrows: Record<'up' | 'right' | 'down' | 'left', string> = { up: '↑', right: '→', down: '↓', left: '←' };

const VENDORS: Record<number, PadFamily> = { 0x054c: 'playstation', 0x045e: 'xbox', 0x057e: 'nintendo' };

/**
 * The family from Gamepad.id. Chrome and webOS write "Name (STANDARD GAMEPAD
 * Vendor: 054c Product: 0ce6)", Firefox "54c-ce6-Name" (leading zeros
 * dropped on some systems), Safari the product name plus "Extended Gamepad",
 * and Windows XInput pads carry no vendor at all. Unknown names still work:
 * they get position names.
 */
export function detectFamily(id: string): PadFamily {
  const vendor = /vendor:\s*([0-9a-f]{1,4})\b/i.exec(id)?.[1] ?? /^([0-9a-f]{1,4})-[0-9a-f]{1,4}-/i.exec(id)?.[1];
  if (vendor !== undefined) {
    const family = VENDORS[parseInt(vendor, 16)];
    if (family) return family;
  }
  if (/dualsense|dualshock|playstation|\bps[345]\b|sony/i.test(id)) return 'playstation';
  if (/x-?box|xinput|microsoft/i.test(id)) return 'xbox';
  if (/pro controller|joy-?con|nintendo|switch/i.test(id)) return 'nintendo';
  return 'unknown';
}

/** What a player calls it: Gamepad.id without the browser's additions. It comes from the device, so its length is limited. */
export function padName(id: string): string {
  const name = id.replace(/[\s\p{C}]+/gu, ' ')
    .replace(/^ ?[0-9a-f]{1,4}-[0-9a-f]{1,4}-/i, '')
    .replace(/\([^()]*(?:standard gamepad|vendor:)[^()]*\) ?$/i, '')
    .replace(/extended gamepad ?$/i, '').trim();
  if (!name || /^xinput$/i.test(name)) return 'Controller'; // Firefox on Windows tells no more than that.
  const letters = [...name];
  return letters.length > 70 ? letters.slice(0, 69).join('') + '…' : name;
}

const choiceKey = 'jamera.controller.buttonNames';
function loadChoice(): FamilyChoice {
  try {
    const saved = localStorage.getItem(choiceKey);
    if (familyChoices.includes(saved as FamilyChoice)) return saved as FamilyChoice;
  } catch { /* Storage may be unavailable. */ }
  return 'auto';
}

let choice: FamilyChoice | null = null;
let detected: PadFamily = 'unknown';
const listeners = new Set<() => void>();
function notify() { for (const listener of [...listeners]) listener(); }

export function familyChoice(): FamilyChoice { return choice ??= loadChoice(); }
/** The family whose names are drawn now: the manual choice wins over detection. */
export function activeFamily(): PadFamily {
  const chosen = familyChoice();
  return chosen === 'auto' ? detected : chosen;
}
export function setFamilyChoice(next: FamilyChoice): void {
  const before = activeFamily();
  choice = next;
  try { localStorage.setItem(choiceKey, next); } catch { /* Session only. */ }
  if (activeFamily() !== before) notify();
}
/** The last pressed pad's id. Two families connected: names follow the last one used. */
export function setDetectedPad(id: string | null): void {
  if (id === null) return; // Unplugging keeps the last names until another pad is used.
  const before = activeFamily();
  detected = detectFamily(id);
  if (activeFamily() !== before) notify();
}
export function onFamilyChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
/** Test hook: how many screens follow name changes now. */
export function familyListenerCount(): number { return listeners.size; }
/** Test hook: forget the saved choice and the detected pad. */
export function resetButtonNames(): void { choice = null; detected = 'unknown'; listeners.clear(); }

const RIGHT_STICK = 'Right stick';
/** The right stick itself: pushed, not pressed (that is r3). */
export function buttonName(button: Button | 'rstick', family: PadFamily = activeFamily()): string {
  if (button === 'rstick') return RIGHT_STICK;
  return button === 'up' || button === 'right' || button === 'down' || button === 'left'
    ? dpad[button] : names[family][button];
}
/** Buttons pressed together, e.g. "L1 + R3" or "LB + RS". */
export function combo(...buttons: Button[]): string {
  return buttons.map(button => buttonName(button)).join(' + ');
}
export function hasTouchpad(family: PadFamily = activeFamily()): boolean {
  return family === 'playstation' || family === 'unknown';
}

/** The six spell slots' buttons, in HUD order. */
export const slotButtons = ['cross', 'circle', 'square', 'triangle', 'r1', 'r2'] as const;
/** The buttons held for each of the four spell layers: none, L1, L2, L1 + L2. */
export const layerButtons: readonly (readonly Button[])[] = [[], ['l1'], ['l2'], ['l1', 'l2']];
/** The six spell slots, in HUD order. */
export function slotNames(): string[] {
  return slotButtons.map(button => buttonName(button));
}
/** The four spell layers chosen with the left shoulder and trigger. */
export function layerNames(): string[] {
  return ['Base', ...layerButtons.slice(1).map(held => combo(...held))];
}
/** Everything pressed to cast one slot of one layer, e.g. "L1 + ✕" or "LB + LT + RB". */
export function slotCombo(layer: number, slot: number): string {
  return combo(...(layerButtons[layer] ?? []), slotButtons[slot]);
}

/**
 * Keep an element's text in step with the family: written now, and again
 * whenever the names change while the element is in the document.
 */
export function liveText(el: HTMLElement, render: () => string): () => void {
  el.textContent = render();
  // Callers unsubscribe on close; an element removed some other way drops out at the next change.
  const stop = onFamilyChange(() => {
    if (!el.isConnected) { stop(); return; }
    el.textContent = render();
  });
  return stop;
}
