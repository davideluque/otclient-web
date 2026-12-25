import type { GameWorld, WorldCreature } from '../GameWorld';
import type { InteractionsHandle, OpenableThing } from '../jamera/interactions';
import type { CombatBindingHandle } from '../jamera/combatBinding';
import type { MapTileItem, WirePosition } from '../net/common/types';

/** How long after the kill a body is offered. */
const OFFER_MS = 60_000;
/** 7.6 takes the dead away up to 1.4 s after the last hit, when they are no longer the target. */
const TARGET_MEMORY_MS = 2000;
/** The server's loot mark can come just after the body's tile. */
const MARK_MS = 250;
/** A body is known for as long as it can lie there, so that one opened late is still itself after it decays. */
const KEEP_MS = 600_000;
/** Someone who attacked this recently, and still lives, is attacking. The slowest monsters take 2 s. */
const ATTACK_MS = 3000;

/** `item`: what fell. It changes when the body decays. `done`: looted or closed, but still lying there. */
export interface Body { readonly position: WirePosition; readonly at: number; mine: boolean; item: Readonly<MapTileItem>; done?: boolean }

const same = (a: WirePosition, b: WirePosition) => a.x === b.x && a.y === b.y && a.z === b.z;

/**
 * The player's kills that can be looted, also several on one tile (#770, #766),
 * and whether somebody still fights the player. The live 8.60 server marks the
 * bodies for whoever may open them, so that is certain. Other servers tell
 * nobody whose a body is; there it counts as the player's when they had the
 * monster as target or earned experience as it fell.
 */
export function trackLootBodies(world: GameWorld, interactions: InteractionsHandle,
  isMonster: (id: number) => boolean, combat: CombatBindingHandle, isBody: (itemId: number) => boolean | null) {
  /** Newest first. */
  let bodies: Body[] = [];
  let lastKill = -Infinity;
  /** When each monster was last the player's target. */
  const targeted = new Map<number, number>();
  /** Who attacked the player, and when. */
  const attackers = new Map<number, number>();

  const near = (a: WirePosition) => a.z === world.playerZ
    && Math.max(Math.abs(a.x - world.playerX), Math.abs(a.y - world.playerY)) <= 1;

  function died({ id, x, y, z }: WorldCreature) {
    attackers.delete(id);
    if (!isMonster(id)) return;
    const now = performance.now(), position = { x, y, z };
    const attacked = now - (targeted.get(id) ?? -Infinity) < TARGET_MEMORY_MS;
    targeted.delete(id);
    const mine = world.mayLootAt(position) ?? (attacked || world.earnedExperience());
    // What fell lies on top: the first one there that is nobody's yet. An older
    // body whose tile was sent again must not claim it, so only the same object counts.
    const free = interactions.containersOn(position).filter(thing => !bodies.some(body => body.item === thing.item));
    const found = free.find(thing => isBody(thing.thingId)) ?? free.find(thing => isBody(thing.thingId) === null);
    if (mine) lastKill = now;
    if (found) bodies = [{ position, at: now, mine, item: found.item }, ...bodies];
  }
  function attackedBy(id: number) { attackers.set(id, performance.now()); }
  world.onCreatureDied = died;
  world.onAttackedBy = attackedBy;

  /**
   * Where each body on a tile lies now. The server replaces the object when a
   * body decays or the tile is sent again; then the order tells which is which.
   */
  function find(position: WirePosition): Map<Body, OpenableThing> {
    const here = bodies.filter(body => same(body.position, position));
    const free = interactions.containersOn(position), found = new Map<Body, OpenableThing>();
    const claim = (body: Body, at: number) => { if (at >= 0) found.set(body, free.splice(at, 1)[0]); };
    for (const body of here) claim(body, free.findIndex(thing => thing.item === body.item));
    for (const body of here) if (!found.has(body)) claim(body, free.findIndex(thing => thing.thingId === body.item.id));
    for (const body of here) if (!found.has(body)) claim(body, free.findIndex(thing => isBody(thing.thingId)));
    for (const [body, thing] of found) body.item = thing.item;
    return found;
  }

  return {
    /** Once per frame, before the others. */
    update(now: number) {
      if (combat.targetId) targeted.set(combat.targetId, now);
      for (const [id, seen] of targeted) if (now - seen >= TARGET_MEMORY_MS) targeted.delete(id);
      if (!bodies.length) return;
      bodies = bodies.filter(body => now - body.at < KEEP_MS);
      for (const body of bodies) {
        if (body.mine || now - body.at >= MARK_MS || !world.mayLootAt(body.position)) continue;
        body.mine = true;
        lastKill = Math.max(lastKill, body.at);
      }
    },
    attackedBy,
    /** A living target, a monster beside the player, or somebody who attacks from afar. */
    danger(now: number): boolean {
      for (const [id, at] of attackers) {
        const who = world.getCreature(id);
        if (now - at >= ATTACK_MS || !who || who.health <= 0 || !world.canSee(who)) attackers.delete(id);
      }
      if (attackers.size) return true;
      for (const creature of world.getAllCreatures()) {
        if (creature.health > 0 && (creature.id === combat.targetId || isMonster(creature.id) && near(creature))) return true;
      }
      return false;
    },
    /** The player's own bodies within reach that are still there: west to east as on the map, the newest first on one tile. */
    reachable(): Array<{ body: Body; thing: OpenableThing }> {
      const all: Array<{ body: Body; thing: OpenableThing }> = [], seen: WirePosition[] = [], now = performance.now();
      const offered = ({ mine, done, at }: Body) => mine && !done && now - at < OFFER_MS;
      for (const { position } of bodies.filter(offered)) {
        if (!near(position) || seen.some(other => same(other, position))) continue;
        seen.push(position);
        for (const [body, thing] of find(position)) if (offered(body)) all.push({ body, thing });
      }
      return all.sort((a, b) => a.body.position.x - b.body.position.x || a.body.position.y - b.body.position.y
        || a.thing.stackPos - b.thing.stackPos);
    },
    /** When the last kill of the player's fell, also one out of reach. */
    get lastKill() { return lastKill; },
    /** The body that this thing is. Somebody else's is known from now on, so that it is found again after it decayed. */
    at({ position, item }: OpenableThing): Body {
      find(position);
      let body = bodies.find(other => other.item === item);
      if (!body) bodies = [...bodies, body = { position, at: performance.now() - MARK_MS, mine: false, item }];
      return body;
    },
    /** The player is done with it. It stays known, so that no other body is taken for it. */
    forget(gone: Body) { gone.done = true; },
    destroy() {
      if (world.onCreatureDied === died) world.onCreatureDied = null;
      if (world.onAttackedBy === attackedBy) world.onAttackedBy = null;
    },
  };
}
export type LootBodies = ReturnType<typeof trackLootBodies>;
