/** What the client knows about a kind of item. */
export interface ItemKinds {
  isContainer(itemId: number): boolean;
  /** Use needs a target: ropes, runes, potions. */
  needsTarget(itemId: number): boolean;
  /** What Use certainly does (Open, Eat, Read…), or null when unknown. */
  useVerb(itemId: number): string | null;
  /** The wire slot this item is worn in, or null when it is not worn or unknown. */
  wornIn(itemId: number): number | null;
}

/** What a tap on cross does with an item, or null for nothing: the server refuses to use what is only worn. */
export function tapVerb(kinds: ItemKinds, id: number): string | null {
  if (kinds.isContainer(id)) return 'Open';
  return kinds.needsTarget(id) ? 'Use with…' : kinds.useVerb(id) ?? (kinds.wornIn(id) === null ? 'Use' : null);
}
