/** A Lua NPC forgets a player who says nothing for this long (TFS npchandler `idleTime`). */
export const NPC_ANSWER_MEMORY_MS = 120_000;

/**
 * Whose shop opens (#758). Servers from 8.2 on do not say it, so the client
 * goes by who can have opened it: the only NPC near, or the only one of
 * several that answered the player while it still remembers them.
 */
export function createShopkeeperGuess(now: () => number = Date.now) {
  const answered = new Map<string, number>();
  const remembers = (name: string) => now() - (answered.get(name) ?? -Infinity) <= NPC_ANSWER_MEMORY_MS;
  return {
    /** An NPC said something to the player alone. */
    answeredBy(name: string): void { answered.set(name, now()); },
    /** The shop's NPC among those in earshot, or null when nothing on this side can tell. */
    name(inEarshot: readonly string[]): string | null {
      if (inEarshot.length === 1) return inEarshot[0];
      const talking = inEarshot.filter(remembers);
      return talking.length === 1 ? talking[0] : null;
    },
  };
}
