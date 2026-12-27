import type { WirePosition } from './net/common/types';

/**
 * Where an NPC hears "hi". Jamera's XML NPCs answer within 2 tiles on each
 * axis (`talkRadius = 2`, npc.cpp Npc::onCreatureSay); its Lua NPCs within
 * 5 tiles straight-line (npchandler.lua isInRange). The client cannot tell
 * the two apart, so Talk only greets where both hear.
 */
export const TALK_RANGE = 2;
/** `surely`: every NPC of the server hears that far. `atMost`: beyond it none does. A server may have its own (ChatProtocol.npcHears). */
export interface NpcHearing { surely: number; atMost: number }
const JAMERA: NpcHearing = { surely: TALK_RANGE, atMost: 5 };
export const hearingOf = (world: { npcHears?: NpcHearing }): NpcHearing => world.npcHears ?? JAMERA;

type Spot = { id: number; name: string } & WirePosition;

/** The names of the NPCs that hear the player from here. */
export function npcsInEarshot(self: WirePosition, creatures: Iterable<Spot>, isNpc: (id: number) => boolean, range = JAMERA.atMost): string[] {
  return [...creatures].filter(c => c.z === self.z && c.name && isNpc(c.id)
    && Math.max(Math.abs(c.x - self.x), Math.abs(c.y - self.y)) <= range).map(c => c.name);
}

/**
 * The one NPC that can have answered from here, or null when there is none
 * or more than one: then nothing on this side can tell who did.
 */
export function onlyNpcInEarshot(self: WirePosition, creatures: Iterable<Spot>, isNpc: (id: number) => boolean): string | null {
  const near = npcsInEarshot(self, creatures, isNpc);
  return near.length === 1 ? near[0] : null;
}
