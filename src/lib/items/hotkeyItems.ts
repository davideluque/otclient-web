import { itemHotkey, parseHotkey, type HotkeyItem } from '../hotkey';
import type { CarriedThing } from '../jamera/carriedThings';
import { helpsYou, itemTitle, type ItemKinds } from './itemVerb';

/** What items on hotkeys (#465) need from the game. */
export interface HotkeyItemsHost {
  kinds: ItemKinds;
  picture(id: number, subType: number): HTMLCanvasElement | null;
  /** What it holds decides what it is: a vial. */
  holdsFluid(id: number): boolean;
  /** Things that this server uses in its own way, such as coins: no hotkey for them. */
  special(id: number, count: number): boolean;
  carried(): readonly CarriedThing[];
  use(item: HotkeyItem): void;
}

let host: HotkeyItemsHost | null = null;
const waiting = new Set<() => void>();
/** The files of the game are there: from now on items have names and pictures. */
export function setHotkeyItems(next: HotkeyItemsHost): void {
  host = next;
  const now = [...waiting];
  waiting.clear();
  for (const ready of now) ready();
}

export const useHotkeyItem = (item: HotkeyItem): void => host?.use(item);
export const itemsKnown = (): boolean => !!host;
/** Runs once the items have names and pictures; at once when they already have. */
export function whenItemsKnown(ready: () => void): void { if (host) ready(); else waiting.add(ready); }
/** Two vials look different by what they hold; in words only the number tells. */
export const hotkeyItemName = ({ id, subType }: HotkeyItem): string => host ? itemTitle(host.kinds, id) + (subType ? ` (kind ${subType})` : '') : 'Item';
/** Whether a press gives health back, as far as the name tells. */
export const hotkeyItemHeals = ({ id, how }: HotkeyItem): boolean => how === 'self' && /\b((health|spirit) potion|healing rune)$/i.test(host?.kinds.nameOf(id) ?? '');
/** What a press does with it. */
export function hotkeyItemUse({ id, how }: HotkeyItem): string {
  return how === 'self' ? 'On yourself' : how === 'target' ? 'On your target' : how === 'with' ? 'You choose the target' : host?.kinds.useVerb(id) ?? 'Use';
}

/** Draws the item now, or as soon as the files are there, unless something else has the place by then. */
export function drawHotkeyItem(art: HTMLElement, item: HotkeyItem): void {
  const place = art.appendChild(document.createElement('span'));
  place.className = 'pad-item';
  const known = !!host;
  whenItemsKnown(() => {
    const picture = known || place.isConnected ? host!.picture(item.id, item.subType) : null;
    if (picture) place.replaceChildren(picture);
  });
}

/** Every hotkey that the things in the open bags can become: what helps first, then runes, then the rest. */
export function itemHotkeys(current = ''): string[] {
  if (!host) return [];
  const { kinds, holdsFluid, special } = host, found = new Map<string, number>();
  for (const { item: { id, count = 0 } } of host.carried()) {
    if (kinds.isContainer(id) || special(id, count)) continue;
    const name = kinds.nameOf(id), target = kinds.needsTarget(id), good = helpsYou(name), rune = /\brune$/i.test(name ?? '');
    const subType = holdsFluid(id) ? count : 0;
    const add = (how: HotkeyItem['how'], order: number): void => { found.set(itemHotkey({ id, how, subType }), order); };
    if (!target) {
      const verb = kinds.useVerb(id);
      if (verb || kinds.wornIn(id) === null) add('use', verb === 'Eat' ? 4 : 6);
      continue;
    }
    // Without a name it can be anything, so all three are there to choose from.
    if (good || holdsFluid(id) || name === null) add('self', good ? 0 : 5);
    if (rune && !good || name === null) add('target', rune ? 2 : 5);
    add('with', good ? 1 : rune ? 3 : 5);
  }
  const all = [...found].sort((a, b) => a[1] - b[1]).map(([binding]) => binding);
  return parseHotkey(current).item && !found.has(current) ? [current, ...all] : all;
}
