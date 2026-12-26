import type { UseOnItself } from '../net/common/types';
import { PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';

/** What the client knows about a kind of item. */
export interface ItemKinds {
  isContainer(itemId: number): boolean;
  /** Use needs a target: ropes, runes, potions. */
  needsTarget(itemId: number): boolean;
  /** What Use certainly does (Open, Eat, Read…), or null when unknown. */
  useVerb(itemId: number): string | null;
  /** The wire slot this item is worn in, or null when it is not worn or unknown. */
  wornIn(itemId: number): number | null;
  nameOf(itemId: number): string | null;
}

/**
 * Certainly good for whoever gets it: one press may use it on you. Goes by the name, the only thing a client
 * knows about it, so everything else (attack runes, quest potions, vials that can hold slime, unknown names) asks for a target.
 */
export const helpsYou = (name: string | null): boolean => /\b((health|mana|spirit|antidote|berserk|bullseye|mastermind|transcendence|magic shield) potion|(healing|antidote|cure poison) rune)$/i.test(name ?? '');

/** What a tap on cross does with an item, or null for nothing: the server refuses to use what is only worn. */
export function tapVerb(kinds: ItemKinds, id: number): string | null {
  if (kinds.isContainer(id)) return 'Open';
  return kinds.needsTarget(id) ? helpsYou(kinds.nameOf(id)) ? 'Use on yourself' : 'Use with…' : kinds.useVerb(id) ?? (kinds.wornIn(id) === null ? 'Use' : null);
}

/** Its name, or what it certainly is where the files have no names. */
export function itemTitle(kinds: ItemKinds, id: number, name: string | null = kinds.nameOf(id)): string {
  if (name) return name.charAt(0).toUpperCase() + name.slice(1);
  const verb = kinds.useVerb(id);
  return kinds.isContainer(id) ? 'Bag' : verb === 'Eat' ? 'Food' : verb === 'Read' ? 'Something to read' : 'Item';
}

/** The wire slot to put an item on, or null. A second backpack would go into the worn one. */
export function wearSlot(kinds: ItemKinds, id: number, isWorn: (slot: number) => boolean): number | null {
  const slot = kinds.wornIn(id);
  return slot === PLAYER_BACKPACK_SLOT && isWorn(slot) ? null : slot;
}

/** `itself`: on its own pile, such as coins to change. `self`: on the player. `with`: on a target the player chooses. */
export interface ItemUse { label: string; how: 'use' | 'itself' | 'self' | 'with' }

/** Every use a menu offers for an item, the likeliest first. `itself` is the protocol's answer to useOnItself. */
export function itemUses(kinds: ItemKinds, id: number, itself: UseOnItself | null, carried = true): ItemUse[] {
  if (itself) return itself.label ? [{ label: itself.label, how: 'itself' }] : [];
  const container = kinds.isContainer(id), target = kinds.needsTarget(id), verb = tapVerb(kinds, id);
  const uses: ItemUse[] = [];
  if (verb && verb !== 'Use with…') uses.push({ label: verb, how: target && !container ? 'self' : 'use' });
  if (target || carried && !container) uses.push({ label: 'Use with…', how: 'with' });
  // Without a name it can be a potion: a tap never guesses that, the menu lets the player say it.
  if (target && !container && kinds.nameOf(id) === null) uses.push({ label: 'Use on yourself', how: 'self' });
  return uses;
}
