import { tileCorners } from '../render/tileCorners';
import type { Container } from 'pixi.js';
import { TILE_SIZE } from '../../constants';
import { showActionSheet, type ActionSheetAction, type ActionSheetHandle } from '../actionSheet';
import { inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import type { WirePosition } from '../net/common/types';
import type { GameWorld } from '../GameWorld';
import type { FloorItem, FloorThing, InteractionsHandle, OpenableThing, TileActions } from '../jamera/interactions';
import type { CombatBindingHandle } from '../jamera/combatBinding';
import type { PartyHost } from '../partyActions';
import { buttonName } from './buttonNames';
import { creatureMenu, tileEntries, type TileMenuHost } from '../jamera/tileMenu';
import { chooseInteractionTile, choiceItem, choiceKey, facingTile, type InteractionAim, type TileChoice } from './worldAim';
import { trackLootBodies } from './lootBodies';
import { createWorldButton } from './worldButton';
import { UNDER_BAR } from '../render/nameplate';
import { hearingOf } from '../npcEarshot';
import { describesCreature } from '../net/common/damageText';
import { createNpcSettle, inCombat, nearestNpc, type NearbyNpc } from '../npcNearby';

/** Who R3 talks to: the conversation opens with this NPC. */
export interface TalkTarget { id: number; name: string }
export type Talk = (npc: TalkTarget) => void;

/** A second press of the same decision inside this window is the same press. */
const DOUBLE_PRESS_MS = 600;
/** How long the corners around the tile R3 tried take to fade. */
const MARK_MS = 500;
/** At a rope spot, how long the line may take to notice that a bag with a rope was opened or closed. */
const ROPE_CHECK_MS = 100;

export function bindControllerWorld(root: Container, world: GameWorld, interactions: InteractionsHandle,
  isMonster: (id: number) => boolean, combat: CombatBindingHandle,
  containerOpened?: (id:number, itemId:number, thing:OpenableThing | null) => void,
  selfMoving: (now: number) => boolean = () => false, party?: PartyHost, isPlayer?: (id: number) => boolean,
  itemName: (id: number) => string | null = () => null, isBody: (itemId: number) => boolean | null = () => null,
  nameplateOf: (id: number) => Container | null = () => null, lootAction?: TileMenuHost['lootAction']) {
  const pulse = tileCorners(0xffffff);
  pulse.label = 'Controller interaction flash';
  pulse.visible = false;
  root.addChild(pulse);
  let flash: WirePosition | null = null;
  let flashUntil = 0;
  let flashStrength = 1;
  let lastMovement = performance.now();
  let showAttack = false;
  let lastSteps = world.selfSteps;
  let sheet: ActionSheetHandle | null = null;
  let lastTileRevision = -1;
  let lastCreatureRevision = -1;
  let lastFacing = -1;
  let lastX = -1, lastY = -1, lastZ = -1;
  let cached: InteractionAim | null = null;
  /** The decision the prompt names right now (null while no prompt shows). */
  let shownKey: string | null = null;
  /** That decision and the button that carries it out, for the picture in the world. */
  let shownTarget: InteractionAim | null = null, shownButton = '';
  let lastAct = { key:'', verb:'', place:'', at:-Infinity };
  /** The decision captured when R3 went down; undefined when no press is pending. */
  let armed: { key: string | null; x: number; y: number; z: number } | undefined;
  /** Goes on with a body that is open already: a second Use would close it. */
  let resume: ((thing: OpenableThing) => boolean) | null = null;
  /** Somebody is in the Battle list, so holding R3 opens that one (#946). */
  let anybody: () => boolean = () => false;
  /** Asks where a thing on the floor goes (#807). */
  let mover: ((item: FloorThing) => void) | null = null;
  // Without a player test nothing counts as an NPC, so R3 never talks to a player.
  const isNpc = (id: number) => !!isPlayer && world.isNpc(id);
  /** The NPC the prompt names (#694), held briefly so a wandering NPC does not flicker. */
  const settle = createNpcSettle();
  let nearby: NearbyNpc | null = null;
  const bodies = trackLootBodies(world, interactions, isMonster, combat, isBody);
  let fighting = false;
  let lastHp = -1;
  let damagedAt = -Infinity;
  /** At a rope spot what is carried counts too, and no revision tells when that changes: look again now and then. */
  let nearRopeSpot = false, lookedAt = 0;
  function aim() {
    const self = world.getCreature(world.playerCreatureId);
    if (!self) { cached = null; return null; }
    // world.playerX/Y is the server-confirmed tile, never the walk prediction.
    if (!cached || nearRopeSpot && performance.now() - lookedAt >= ROPE_CHECK_MS || lastTileRevision !== world.tileRevision || lastCreatureRevision !== world.creatureRevision ||
      lastX !== world.playerX || lastY !== world.playerY || lastZ !== world.playerZ || lastFacing !== self.direction) {
      lastX = world.playerX; lastY = world.playerY; lastZ = world.playerZ; lastFacing = self.direction;
      lastTileRevision = world.tileRevision; lastCreatureRevision = world.creatureRevision;
      nearRopeSpot = false; lookedAt = performance.now();
      cached = chooseInteractionTile({x:lastX,y:lastY,z:lastZ}, self.direction, position => {
        const tile = interactions.describeTile(position);
        nearRopeSpot ||= !!tile.ropeSpot;
        return tile;
      }, isNpc, nearby);
    }
    return cached;
  }
  function npcName(choice: TileChoice): string {
    return choice.npcId === null ? '' : world.getCreature(choice.npcId)?.name ?? '';
  }
  /** Still on this floor and within hearing: a stale prompt never greets an NPC that left. */
  function canHear(id: number): boolean {
    const npc = world.getCreature(id);
    return !!npc && npc.z === world.playerZ &&
      Math.max(Math.abs(npc.x - world.playerX), Math.abs(npc.y - world.playerY)) <= hearingOf(world).surely;
  }
  /** Follow the NPCs and the fight once per frame. */
  function track(now: number): void {
    const self = world.getCreature(world.playerCreatureId);
    if (!self) { nearby = settle.update(null, now); fighting = false; return; }
    const position = {x:world.playerX, y:world.playerY, z:world.playerZ};
    const creatures = world.getAllCreatures();
    const faced = facingTile(position, self.direction);
    const npc = settle.update(nearestNpc(position, faced, creatures, isNpc, hearingOf(world).surely), now);
    if (npc?.id !== nearby?.id || npc?.canHear !== nearby?.canHear || npc?.distance !== nearby?.distance) cached = null;
    nearby = npc;
    fighting = inCombat(position, creatures, isMonster, combat.targetId, damagedAt, now);
  }
  /** The container on that tile with this place in the pile. */
  const containerAt = (position: WirePosition, stackPos: number | undefined) =>
    interactions.containersOn(position).find(thing => thing.stackPos === stackPos) ?? null;
  function useOrResume(position: WirePosition, tile: TileActions): boolean {
    const thing = tile.use === 'open' ? containerAt(position, tile.useTarget?.stackPos) : null;
    return !!thing && !!resume?.(thing) || interactions.useTile(position,(id,itemId) => containerOpened?.(id,itemId,thing));
  }
  function pickUp(item: FloorItem | null | undefined): boolean {
    if (item && interactions.moveFloorItem(item, inventorySlotPosition(PLAYER_BACKPACK_SLOT))) return true;
    interactions.tooLate();
    return false;
  }
  /** Carry out one tile decision; true when something was sent or opened. */
  function act(choice: TileChoice, talk?: Talk): boolean {
    const {position} = choice;
    switch (choice.method) {
      case 'talk': {
        const id = choice.npcId;
        if (!talk || id === null || !canHear(id)) return false;
        talk({id, name:npcName(choice)});
        return true;
      }
      case 'use': return useOrResume(position, choice.tile);
      case 'look': return interactions.lookAtTile(position);
      case 'pickup': return pickUp(choice.tile.pickupTarget);
      default: return false;
    }
  }
  /** Shows for a moment which tile R3 tried; faint when there was nothing to do. */
  function mark(position: WirePosition, strength: number) {
    flash = position;
    flashStrength = strength;
    flashUntil = performance.now() + MARK_MS;
    pulse.position.set(position.x * TILE_SIZE, position.y * TILE_SIZE);
    pulse.visible = true;
    pulse.alpha = strength;
    world.onChange?.();
  }
  /** What the press is about: the creature's or the thing's name, when known. */
  function subject(target: InteractionAim): string {
    if (target.method === 'talk') return npcName(target);
    const thing = choiceItem(target);
    return (thing && itemName(thing.thingId)) ?? '';
  }
  /** A stationary press must still match the prompt. After a step use the new confirmed position. */
  function press() {
    armed = {key:aim()?.key ?? null, x:world.playerX, y:world.playerY, z:world.playerZ};
  }
  function release() { armed = undefined; }
  function use(talk?: Talk): string {
    const now = performance.now(), quick = now - lastAct.at < DOUBLE_PRESS_MS;
    const start = armed;
    release();
    if (nearRopeSpot) cached = null; // The rope may have gone since the last look.
    const target = aim();
    if (!target?.verb) {
      if (nearby && !nearby.canHear) return 'Move closer to talk to ' + nearby.name;
      if (target) mark(target.position, .4);
      return 'Nothing to do here';
    }
    const expected = start ? start.key : shownKey;
    const moved = start && (start.x !== world.playerX || start.y !== world.playerY || start.z !== world.playerZ);
    if (!moved && target.verb !== 'Climb' && expected !== null && expected !== target.key) return '';
    const {x, y, z} = target.position, place = [x, y, z].join(':');
    // A second, nervous press does not shut the door the first one opened, go back down the ladder or eat twice.
    if (quick && (lastAct.key === target.key || target.verb !== 'Talk' && lastAct.place === place ||
      (target.verb === 'Eat' || target.verb === 'Climb') && lastAct.verb === target.verb)) return '';
    if (!act(target, talk)) return '';
    lastAct = {key:target.key, verb:target.verb, place, at:now};
    if (target.verb !== 'Talk') mark(target.position, 1); // The conversation itself shows who was meant.
    return '';
  }
  function options(talk?: Talk) {
    release(); // A hold is not a tap.
    interactions.cancelArmed(); // What a finger or the mouse still had to aim.
    const target = aim();
    if (!target) return;
    const {position,tile,npcId} = target.menu;
    let talkEntry: ActionSheetAction | null = null;
    if (npcId !== null && tile.inReach && talk) {
      talkEntry = {label:'Talk',onSelect:() => {
        if (interactions.describeTile(position).creatureId === npcId && canHear(npcId)) talk({id:npcId, name:npcName(target.menu)});
      }};
    } else if (talk && nearby?.canHear && !fighting) {
      const npc = nearby;
      talkEntry = {label:'Talk to ' + npc.name,onSelect:() => { if (canHear(npc.id)) talk({id:npc.id, name:npc.name}); }};
    }
    const extra: ActionSheetAction[] = [];
    // This tile already has Pick up. Turning cannot reach the diagonals or uncover something underfoot.
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const at = { x: world.playerX + dx, y: world.playerY + dy, z: world.playerZ };
      if (at.x === position.x && at.y === position.y || !interactions.describeTile(at).canPickUp) continue;
      const item = interactions.floorItem(at);
      if (!item) continue;
      const where = (dy < 0 ? 'north' : dy > 0 ? 'south' : '') + (dx < 0 ? 'west' : dx > 0 ? 'east' : '');
      extra.push({ label: 'Pick up ' + (where || 'underfoot'), onSelect: () => pickUp(item) });
    }
    // The other tile's own tap action, so a door in front never hides the ladder underfoot.
    const other = target.other;
    if (other?.verb && (other.method !== 'talk' || talk)) {
      const where = other.position.x === world.playerX && other.position.y === world.playerY ? 'underfoot' : 'ahead';
      const otherKey = choiceKey(other);
      extra.push({label:other.verb + ' ' + where,onSelect:() => {
        const now = aim();
        const current = now && [now.menu, now.other].find(choice => choice && choiceKey(choice) === otherKey);
        if (current) act(current, talk);
      }});
    }
    const entries = tileEntries({world, interactions, combat, isMonster, party, lootAction, push: mover ?? undefined}, position, tile, {
      open: body => !!resume?.(body) || interactions.openThing(body,(id,itemId) => containerOpened?.(id,itemId,body)),
      move: mover ?? undefined,
      pickupFirst: !tile.use,
      talk: talkEntry, extra,
    });
    if (!entries.length) return;
    sheet?.close();
    sheet = showActionSheet({title:'Tile actions',actions:entries});
    sheet.el.dataset.padR3 = '';
    sheet.el.querySelector('button')?.focus();
  }
  /** Everything but the attack on a player, which is made with cross in the Battle list. */
  const personMenu = (id: number, people: Pick<NonNullable<TileMenuHost['people']>, 'talk' | 'message' | 'trade'>) => creatureMenu({ world, interactions, combat, isMonster, party, push: mover ?? undefined,
    people: { ...people, isNpc, isPlayer: other => !!isPlayer?.(other), attackInList: true } }, id);
  function update(playing: boolean, bindingLabel: (binding: string) => string, walking: boolean, now: number) {
    if (!playing || walking || selfMoving(now) || lastSteps !== world.selfSteps) lastMovement = now;
    lastSteps = world.selfSteps;
    track(now);
    if (flash) {
      // Fade only during explicit use. A second press restarts the pulse.
      const remaining = world.playerZ === flash.z ? Math.max(0, flashUntil - now) : 0;
      pulse.alpha = flashStrength * Math.min(1, remaining / MARK_MS);
      pulse.visible = remaining > 0;
      if (!remaining) flash = null;
      world.onChange?.();
    }
    const still = now - lastMovement >= 300;
    showAttack = playing && still;
    const target = playing && still ? aim() : null; // Nothing is said while walking.
    shownKey = shownTarget = null;
    if (still && target?.hint) {
      const press = bindingLabel('action:use'), list = bindingLabel('action:battle'), hold = list || bindingLabel('action:tile-options');
      const lines: string[] = [];
      if (target.verb && press) {
        shownKey = target.key; shownTarget = target; shownButton = press;
        const name = subject(target);
        lines.push(press + ' · ' + target.verb + (name && ': ' + name));
      }
      if (hold) {
        const inMenu = !target.verb ? target.hint.label : null;
        const first = !!list && anybody();
        // What the player may be here for is one press further on, behind the list.
        const then = first && inMenu ? 'then ' + buttonName('triangle') + ': ' : '', what = then + (inMenu ?? (first ? 'Battle list' : 'more'));
        // Short only below the press, which names the button.
        lines.push(lines.length && hold === 'Hold ' + press ? 'Hold' + (then ? ', ' : ': ') + what : hold + ' · ' + what);
      }
      return lines.join('\n');
    }
    if (!target?.hint && target?.tile.walkOnTransition && still) return 'Walk onto ' + target.tile.walkOnTransition;
    // Never offer Talk where the NPC cannot hear it.
    if (still && playing && nearby && !nearby.canHear && !target?.verb) {
      return 'Move closer to talk to ' + nearby.name;
    }
    if (target) {
      const list = bindingLabel('action:battle');
      if (list && anybody()) return list + ' · Battle list';
    }
    return '';
  }
  const button = createWorldButton(), attackButton = createWorldButton();
  /** Combat and use have independent hints, even when both point at the same tile. */
  function showButton(said: boolean, attack = '') {
    const monster = showAttack && attack && combat.nextMonster();
    attackButton.show(monster ? nameplateOf(monster.id) : null, attack, UNDER_BAR);
    const target = said ? shownTarget : null;
    if (target?.verb && target.method !== 'talk') {
      const {x, y} = target.position;
      // Underfoot it is at your own health bar: in the middle of the tile it would cover your face.
      if (x === world.playerX && y === world.playerY) button.show(nameplateOf(world.playerCreatureId), shownButton, UNDER_BAR);
      else {
        // Leave room under the monster's health bar for Attack when it stands on the thing.
        const shared = monster && monster.x === x && monster.y === y;
        button.show(root, shownButton, {middle:(x + .5) * TILE_SIZE, y:y * TILE_SIZE + (shared ? 16 : -9)});
      }
    } else button.show(null);
  }
  /** Where the character faces once its step has finished, or null while it is still moving. */
  function settledFacing(now: number): number | null {
    const self = world.getCreature(world.playerCreatureId);
    return self && !selfMoving(now) ? self.direction : null;
  }
  /** Losing health keeps the combat HUD for a few seconds. */
  function health(hp: number) {
    if (lastHp >= 0 && hp < lastHp) damagedAt = performance.now();
    lastHp = hp;
  }
  /**
   * Is the attacker a damage message names in view? A poison tick keeps naming
   * the snake that bit the player, long after the player walked away from it.
   */
  function enemyInView(description: string): number | null {
    for (const creature of world.getAllCreatures()) {
      if (creature.id === world.playerCreatureId || creature.z !== world.playerZ || isNpc(creature.id)) continue;
      // The world also keeps the dead and those just out of view for a moment.
      if (creature.health <= 0 || !world.canSee(creature)) continue;
      if (describesCreature(description, creature.name, isMonster(creature.id))) return creature.id;
    }
    return null;
  }
  /** A target, a monster close or recent damage: as of the last update, or as of `now`. */
  const inFight = (now?: number) => { if (now !== undefined) track(now); return fighting; };
  const chosen = tileCorners(0xdcb765);
  chosen.label = 'Selected body';
  chosen.visible = false;
  root.addChild(chosen);
  /** Shows on the map which body the selected item is in. */
  function markBody(position: WirePosition | null) {
    if (!position && !chosen.visible) return;
    chosen.visible = !!position;
    if (position) chosen.position.set(position.x * TILE_SIZE, position.y * TILE_SIZE);
    world.onChange?.();
  }
  return {get prompt() { return shownTarget; },canHear,personMenu,listWith(run: () => boolean) { anybody = run; },release,resumeWith(run: (thing: OpenableThing) => boolean) { resume = run; },moveWith(run: (item: FloorThing) => void) { mover = run; },press,use,options,update,showButton,settledFacing,health,inFight,enemyInView,bodies,markBody,destroy() { bodies.destroy(); button.destroy(); attackButton.destroy(); sheet?.close(); if (!pulse.destroyed) pulse.destroy(); if (!chosen.destroyed) chosen.destroy(); }};
}
