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
