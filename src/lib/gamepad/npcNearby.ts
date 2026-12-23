import type { WirePosition } from '../net/common/types';

/**
 * Where an NPC hears "hi". Jamera's XML NPCs answer within 2 tiles on each
 * axis (`talkRadius = 2`, npc.cpp Npc::onCreatureSay); its Lua NPCs within
 * 5 tiles straight-line (npchandler.lua isInRange). The client cannot tell
 * the two apart, so Talk is only offered where both hear.
 */
export const TALK_RANGE = 2;
/** The prompt appears from this far; beyond TALK_RANGE it asks to move closer. */
export const PROMPT_RANGE = 3;
/** The farthest any NPC hears: Lua NPCs, see TALK_RANGE. */
const EARSHOT = 5;
/** A change of the nearby NPC must hold this long before the prompt follows it. */
export const NPC_PROMPT_SETTLE_MS = 400;
/** Damage this recent keeps the combat HUD. */
export const RECENT_DAMAGE_MS = 5000;
/** A monster this close keeps the combat HUD. */
export const COMBAT_MONSTER_RANGE = 3;

export interface Spot { id: number; name: string; x: number; y: number; z: number }

export interface NearbyNpc {
  id: number;
  name: string;
  position: WirePosition;
  /** Steps on the larger axis. */
  distance: number;
  /** Close enough for the NPC to hear "hi". */
  canHear: boolean;
}

function steps(a: {x: number; y: number}, b: {x: number; y: number}): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

/**
 * The NPC the prompt names: the faced one wins, then the nearest. Equal
 * steps go to the straighter line (smaller sum), then the lower id, so the
 * choice never flips between two NPCs standing still.
 */
export function nearestNpc(self: WirePosition, faced: WirePosition | null, creatures: Iterable<Spot>,
  isNpc: (id: number) => boolean, range = PROMPT_RANGE): NearbyNpc | null {
  let best: Spot | null = null;
  let bestCost = Infinity;
  for (const creature of creatures) {
    if (creature.z !== self.z || !creature.name || !isNpc(creature.id)) continue;
    const distance = steps(self, creature);
    if (distance > range) continue;
    const isFaced = faced !== null && creature.x === faced.x && creature.y === faced.y;
    const cost = isFaced ? -1 : distance * 1000 + Math.abs(self.x - creature.x) + Math.abs(self.y - creature.y);
    if (cost < bestCost || cost === bestCost && best !== null && creature.id < best.id) {
      best = creature; bestCost = cost;
    }
  }
  if (!best) return null;
  const distance = steps(self, best);
  return { id:best.id, name:best.name, position:{x:best.x, y:best.y, z:best.z}, distance, canHear:distance <= TALK_RANGE };
}

/**
 * The one NPC that can have answered from here, or null when there is none
 * or more than one: then nothing on this side can tell who did.
 */
export function onlyNpcInEarshot(self: WirePosition, creatures: Iterable<Spot>, isNpc: (id: number) => boolean): string | null {
  const near = [...creatures].filter(c => c.z === self.z && c.name && isNpc(c.id) && steps(self, c) <= EARSHOT);
  return near.length === 1 ? near[0].name : null;
}

/** A target, a monster close by or recent damage: the combat HUD stays. */
export function inCombat(self: WirePosition, creatures: Iterable<Spot>, isMonster: (id: number) => boolean,
  targetId: number, damagedAt: number, now: number): boolean {
  if (targetId) return true;
  if (now - damagedAt < RECENT_DAMAGE_MS) return true;
  for (const creature of creatures) {
    if (creature.z === self.z && isMonster(creature.id) && steps(self, creature) <= COMBAT_MONSTER_RANGE) return true;
  }
  return false;
}

/**
 * Holds the shown NPC until a different answer has lasted `settleMs`, both
 * when one appears and when it leaves, so an NPC wandering on the edge of
 * the range does not make the prompt flicker.
 */
export function createNpcSettle(settleMs = NPC_PROMPT_SETTLE_MS) {
  let shown: NearbyNpc | null = null;
  let pending: { key: string; since: number } | null = null;
  const keyOf = (npc: NearbyNpc | null) => npc ? npc.id + ':' + npc.canHear : '';
  return {
    update(candidate: NearbyNpc | null, now: number): NearbyNpc | null {
      const key = keyOf(candidate);
      if (key === keyOf(shown)) {
        pending = null;
        shown = candidate; // Same NPC and tier: follow its position.
        return shown;
      }
      if (!pending || pending.key !== key) pending = { key, since:now };
      if (now - pending.since >= settleMs) { shown = candidate; pending = null; }
      return shown;
    },
    get current() { return shown; },
    reset() { shown = null; pending = null; },
  };
}
