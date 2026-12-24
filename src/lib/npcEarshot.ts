import type { WirePosition } from './net/common/types';

/** The farthest any NPC hears: Lua NPCs, see TALK_RANGE in gamepad/npcNearby.ts. */
const EARSHOT = 5;

type Spot = { id: number; name: string } & WirePosition;

/** The names of the NPCs that hear the player from here. */
export function npcsInEarshot(self: WirePosition, creatures: Iterable<Spot>, isNpc: (id: number) => boolean): string[] {
  return [...creatures].filter(c => c.z === self.z && c.name && isNpc(c.id)
    && Math.max(Math.abs(c.x - self.x), Math.abs(c.y - self.y)) <= EARSHOT).map(c => c.name);
}

/**
 * The one NPC that can have answered from here, or null when there is none
 * or more than one: then nothing on this side can tell who did.
 */
export function onlyNpcInEarshot(self: WirePosition, creatures: Iterable<Spot>, isNpc: (id: number) => boolean): string | null {
  const near = npcsInEarshot(self, creatures, isNpc);
  return near.length === 1 ? near[0] : null;
}
