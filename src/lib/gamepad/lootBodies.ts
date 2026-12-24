import type { GameWorld, WorldCreature } from '../GameWorld';
import type { InteractionsHandle } from '../jamera/interactions';
import type { CombatBindingHandle } from '../jamera/combatBinding';
import type { WirePosition } from '../net/common/types';

/** How long after the kill the attack button offers a body. */
const OFFER_MS = 10_000;
/** Presses this soon after a kill were meant for the monster. */
const CALM_MS = 300;
/** 7.6 takes the dead away up to 1.4 s after the last hit, when they are no longer the target. */
const TARGET_MEMORY_MS = 2000;
/** The server's loot mark can come just after the body's tile. */
const MARK_MS = 250;
/** After a hit that interrupted looting, the attack button fights for this long. */
const HIT_MS = 3000;

/** `item`: what fell. Anything else that opens on that tile later is not this body. */
export interface Body extends WirePosition { readonly at: number; mine: boolean; readonly item: number }

/**
 * The bodies the player may loot with the attack button (#770). 8.60 marks
 * them for whoever may open them, so that is certain. 7.6 lets anybody open
 * any body and tells nobody whose it is; there a body counts as the player's
 * when they had the monster as target or earned experience as it fell.
 */
export function trackLootBodies(world: GameWorld, interactions: InteractionsHandle,
  isMonster: (id: number) => boolean, combat: CombatBindingHandle) {
  /** Newest first, one per tile: Use only reaches the top body of a pile. */
  let bodies: Body[] = [];
  let killedAt = -Infinity;
  let hitAt = -Infinity;
  /** When each monster was last the player's target. */
  const targeted = new Map<number, number>();

  const at = (a: WirePosition, b: WirePosition) => a.x === b.x && a.y === b.y && a.z === b.z;
  const near = (a: WirePosition) => a.z === world.playerZ
    && Math.max(Math.abs(a.x - world.playerX), Math.abs(a.y - world.playerY)) <= 1;

  function died({ id, x, y, z }: WorldCreature) {
    if (!isMonster(id)) return;
    const now = performance.now();
    const attacked = now - (targeted.get(id) ?? -Infinity) < TARGET_MEMORY_MS;
    targeted.delete(id);
    const mine = world.mayLootAt({ x, y, z }) ?? (attacked || world.earnedExperience());
    if (mine || attacked) killedAt = now;
    const found = openable({ x, y, z });
    if (!found) return; // It left no body.
    bodies = [{ x, y, z, at: now, mine, item: found.thingId }, ...bodies.filter(body => !at(body, { x, y, z }))];
  }
  world.onCreatureDied = died;

  /** A living target, or any monster beside the player, keeps the attack button. */
  function monsterFirst(): boolean {
    for (const creature of world.getAllCreatures()) {
      if (creature.id === combat.targetId && creature.health > 0 || isMonster(creature.id) && near(creature)) return true;
    }
    return false;
  }

  function openable(position: WirePosition) {
    const { use, useTarget, body } = interactions.describeTile(position);
    return use === 'open' ? useTarget : body;
  }

  function there(body: Body): boolean {
    return openable(body)?.thingId === body.item;
  }

  /** Once per frame, before `next`. */
  function update(now: number) {
    if (combat.targetId) targeted.set(combat.targetId, now);
    for (const [id, seen] of targeted) if (now - seen >= TARGET_MEMORY_MS) targeted.delete(id);
    if (!bodies.length) return;
    bodies = bodies.filter(body => now - body.at < OFFER_MS);
    for (const body of bodies) if (!body.mine && now - body.at < MARK_MS && world.mayLootAt(body)) { body.mine = true; killedAt = body.at; }
  }

  return {
    update,
    monsterFirst,
    /** The body the attack button would loot, or null when it attacks. */
    next(): Body | null {
      if (!bodies.length || performance.now() - hitAt < HIT_MS || monsterFirst()) return null;
      return bodies.find(body => body.mine && near(body) && there(body)) ?? null;
    },
    /** Right after a kill the press is ignored, whatever body it would open. */
    calm: (now: number) => now - killedAt >= CALM_MS,
    /** A hit gave the button back to fighting. */
    interrupt() { hitAt = performance.now(); },
    /** The player is done with what they opened here at `since`; a body that fell there later stays. */
    forget(position: WirePosition, since: number) { bodies = bodies.filter(body => !at(body, position) || body.at > since); },
    destroy() { if (world.onCreatureDied === died) world.onCreatureDied = null; },
  };
}
