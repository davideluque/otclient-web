import type { WirePosition } from './net/common/types';

/** The farthest any NPC hears: Lua NPCs, see TALK_RANGE in gamepad/npcNearby.ts. */
const EARSHOT = 5;

/**
 * The one NPC that can have answered from here, or null when there is none
 * or more than one: then nothing on this side can tell who did.
 */
export function onlyNpcInEarshot(self: WirePosition, creatures: Iterable<{ id: number; name: string } & WirePosition>,
  isNpc: (id: number) => boolean): string | null {
  const near = [...creatures].filter(c => c.z === self.z && c.name && isNpc(c.id)
    && Math.max(Math.abs(c.x - self.x), Math.abs(c.y - self.y)) <= EARSHOT);
  return near.length === 1 ? near[0].name : null;
}
