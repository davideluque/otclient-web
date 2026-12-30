import { itemHotkey, parseHotkey, type HotkeyItem } from '../hotkey';
import type { MapTileItem, TextMessageEvent } from '../net/common/types';
import { itemAmount } from './itemAmount';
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
  /** How many bags `carried` looks into. */
  openBags(): number;
  use(item: HotkeyItem): void;
  notice(text: string): void;
  putOnHotkey(choices: string[]): void;
  assigned?(): void;
}

let host: HotkeyItemsHost | null = null;
const waiting = new Set<() => void>();
/** The files of the game are there: from now on items have names and pictures. */
export function setHotkeyItems(next: HotkeyItemsHost | null): void {
  host = next;
  if (!host) amounts = null;
  openBags = 0;
  reported.clear();
  visible.clear();
  if (!host) { waiting.clear(); return; }
  refreshHotkeyItems();
  const now = [...waiting];
  waiting.clear();
  for (const ready of now) ready();
}

/** From a server that tells what the character carries: exact, a moment after each change. */
let amounts: ReadonlyMap<number, number> | null = null;
export function setCarriedAmounts(next: ReadonlyMap<number, number> | null): void {
  amounts = next;
  refreshCounts();
}

// Other servers: a closed bag says nothing about how many remain, only the text of a use does.
const reported = new Map<string, number>();
const visible = new Map<string, number>();
let openBags = 0;
const key = (id: number, subType: number) => id + ':' + subType;
const nameOf = (id: number) => host?.kinds.nameOf(id)?.toLowerCase();

export function hotkeyItemCount({ id, subType }: HotkeyItem): number | undefined {
  const count = visible.get(key(id, subType));
  // The text cannot tell two fluids in the same kind of vial apart.
  const name = nameOf(id);
  if (!name || host?.holdsFluid(id)) return count;
  if (amounts) return amounts.get(id) ?? 0;
  // The server counts closed bags too; an open one can have got more since.
  const told = reported.get(name) ?? reported.get(name + 's');
  return told === undefined ? count : Math.max(told, count ?? 0);
}

function showCount(place: HTMLElement, item: HotkeyItem): void {
  const left = hotkeyItemCount(item);
  if (left === undefined) delete place.dataset.left;
  else place.dataset.left = String(left);
}
function refreshCounts(): void {
  document.querySelectorAll<HTMLElement>('.pad-item[data-item]').forEach(place => showCount(place, parseHotkey(place.dataset.item!).item!));
}

export function noteHotkeyUse({ name, left }: NonNullable<TextMessageEvent['itemUse']>): void {
  usedAt = performance.now();
  name = name.toLowerCase();
  // The numbered line usually uses the plural, the last one the singular.
  reported.delete(name + 's');
  if (name.endsWith('s')) reported.delete(name.slice(0, -1));
  if (left === undefined) reported.delete(name); else reported.set(name, left);
  refreshCounts();
}

/** A drunk potion leaves an empty flask: until then a fallen capacity is no news. */
const FLASK_MS = 1000;
let usedAt = -FLASK_MS;
/** The character can carry less than before: a closed bag got something, perhaps just what had run out. */
export function somethingNewCarried(): void {
  if (performance.now() - usedAt < FLASK_MS) return;
  for (const [name, left] of reported) if (!left) reported.delete(name);
  refreshCounts();
}

/** Recount on a bag or equipment change, never on a frame. */
export function refreshHotkeyItems(): void {
  if (!host) return;
  const before = new Map(visible), bags = openBags;
  openBags = host.openBags();
  visible.clear();
  for (const { item } of host.carried()) {
    const id = item.id, kind = key(id, host.holdsFluid(id) ? item.count ?? 0 : 0);
    visible.set(kind, (visible.get(kind) ?? 0) + itemAmount(item));
    const name = nameOf(id);
    if (name && reported.get(name) === 0) reported.delete(name);
    if (name && reported.get(name + 's') === 0) reported.delete(name + 's');
  }
  // Dropped, sold, traded or used from the bag: the number of the last use is no longer true. A closed window takes nothing away.
  if (openBags >= bags && performance.now() - usedAt >= FLASK_MS) for (const [kind, count] of before) {
    const name = nameOf(parseInt(kind));
    if (name && (visible.get(kind) ?? 0) < count) { reported.delete(name); reported.delete(name + 's'); }
  }
  refreshCounts();
}

export function useHotkeyItem(item: HotkeyItem): void {
  if (hotkeyItemCount(item) !== 0) { host?.use(item); return; }
  const name = nameOf(item.id)!;
  host?.notice(/\b(potion|rune)$/.test(name) ? 'No ' + name + 's left.' : 'Out of ' + name + '.');
}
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
  place.dataset.item = itemHotkey(item);
  const known = !!host;
  whenItemsKnown(() => {
    const picture = known || place.isConnected ? host!.picture(item.id, item.subType) : null;
    if (picture) place.replaceChildren(picture);
    showCount(place, item);
  });
}

export function itemAssigned(): void { host?.assigned?.(); }

export function hotkeyAction(item: Readonly<MapTileItem>) {
  const choices = itemHotkeys('', item);
  if (choices.length) return { label: 'Put on a hotkey…', onSelect: () => host?.putOnHotkey(choices) };
}

/** Weapons that are tools as well: they cut grass or wheat, or open crates. */
const WEAPON_TOOL = /\b(machete|scythe|sickle|crowbar|knife)\b/i;

/** Every hotkey that the things in the open bags can become: what helps first, then runes, then the rest. */
export function itemHotkeys(current = '', only?: Readonly<MapTileItem>): string[] {
  if (!host) return [];
  const { kinds, holdsFluid, special } = host, found = new Map<string, number>();
  for (const { id, count = 0 } of only ? [only] : host.carried().map(thing => thing.item)) {
    if (kinds.isContainer(id) || special(id, count)) continue;
    const name = kinds.nameOf(id), target = kinds.needsTarget(id), good = helpsYou(name), rune = /\brune$/i.test(name ?? '');
    const subType = holdsFluid(id) ? count : 0;
    const add = (how: HotkeyItem['how'], order: number): void => { found.set(itemHotkey({ id, how, subType }), order); };
    const verb = kinds.useVerb(id);
    if (!target || verb === 'Eat') {
      if (verb || kinds.wornIn(id) === null) add('use', verb === 'Eat' ? 4 : 6);
      continue;
    }
    if (kinds.wornIn(id) === 6 && !WEAPON_TOOL.test(name ?? '')) continue; // a weapon
    // Without a name it can be anything, so all three are there to choose from.
    if (good || holdsFluid(id) || name === null) add('self', good ? 0 : 5);
    if (rune && !good || name === null) add('target', rune ? 2 : 5);
    add('with', good ? 1 : rune ? 3 : 5);
  }
  const all = [...found].sort((a, b) => a[1] - b[1]).map(([binding]) => binding);
  return parseHotkey(current).item && !found.has(current) ? [current, ...all] : all;
}
