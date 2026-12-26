import { tileCorners } from '../render/tileCorners';
import type { Container } from 'pixi.js';
import { Direction } from '../player';
import { TILE_SIZE } from '../../constants';
import { showActionSheet, type ActionSheetAction, type ActionSheetHandle } from '../actionSheet';
import type { WirePosition } from '../net/common/types';
import type { GameWorld } from '../GameWorld';
import type { FloorItem, InteractionsHandle, OpenableThing, TileActions } from '../jamera/interactions';
import type { CombatBindingHandle, NextMonster } from '../jamera/combatBinding';
import { partyActionsFor, partySheetActions, selfPartyActions, type PartyHost } from '../partyActions';
import { chooseInteractionTile, choiceKey, facingTile, Rank, type InteractionAim, type TileChoice } from './worldAim';
import { trackLootBodies } from './lootBodies';
import { createWorldButton } from './worldButton';
import { BESIDE_BAR } from '../render/nameplate';
import { describesCreature } from '../net/common/damageText';
import { COMBAT_MONSTER_RANGE, createNpcSettle, inCombat, nearestNpc, TALK_RANGE, type NearbyNpc } from './npcNearby';

/** Who R3 talks to: the conversation opens with this NPC. */
export interface TalkTarget { id: number; name: string }
export type Talk = (npc: TalkTarget) => void;

/** A second press of the same decision inside this window is the same press. */
const DOUBLE_PRESS_MS = 600;
/** The decision to attack a monster starts with this, then its id. */
const ATTACK_KEY = 'near:Attack:c';
/** How long the corners around the tile R3 tried take to fade. */
const MARK_MS = 500;

export function bindControllerWorld(root: Container, world: GameWorld, interactions: InteractionsHandle,
  isMonster: (id: number) => boolean, combat: CombatBindingHandle,
  containerOpened?: (id:number, itemId:number, thing:OpenableThing | null) => void,
  selfMoving: (now: number) => boolean = () => false, party?: PartyHost, isPlayer?: (id: number) => boolean,
  itemName: (id: number) => string | null = () => null, isBody: (itemId: number) => boolean | null = () => null,
  nameplateOf: (id: number) => Container | null = () => null) {
  const pulse = tileCorners(0xffffff);
  pulse.label = 'Controller interaction flash';
  pulse.visible = false;
  root.addChild(pulse);
  let flash: WirePosition | null = null;
  let flashUntil = 0;
  let flashStrength = 1;
  let lastMovement = performance.now();
  let lastSteps = world.selfSteps;
  let sheet: ActionSheetHandle | null = null;
  let lastTileRevision = -1;
  let lastCreatureRevision = -1;
  let lastFacing = -1;
  let lastTarget = -1;
  let lastX = -1, lastY = -1, lastZ = -1;
  let cached: InteractionAim | null = null;
  /** The decision the prompt names right now (null while no prompt shows). */
  let shownKey: string | null = null;
  let lastAct = { key:'', verb:'', at:-Infinity };
  /** The decision captured when R3 went down; undefined when no press is pending. */
  let armedKey: string | null | undefined;
  /** Goes on with a body that is open already: a second Use would close it. */
  let resume: ((thing: OpenableThing) => boolean) | null = null;
  /** Asks where a thing on the floor goes (#807). */
  let mover: ((item: FloorItem) => void) | null = null;
  // Without a player test nothing counts as an NPC, so R3 never talks to a player.
  const isNpc = (id: number) => !!isPlayer && id !== world.playerCreatureId && !isMonster(id) && !isPlayer(id);
  /** The NPC the prompt names (#694), held briefly so a wandering NPC does not flicker. */
  const settle = createNpcSettle();
  let nearby: NearbyNpc | null = null;
  const bodies = trackLootBodies(world, interactions, isMonster, combat, isBody);
  let fighting = false;
  let lastHp = -1;
  let damagedAt = -Infinity;
  let nearbyChoice: InteractionAim | null = null;
  let attackChoice: InteractionAim | null = null;
  function aim() {
    const self = world.getCreature(world.playerCreatureId);
    if (!self) { cached = null; return null; }
    // world.playerX/Y is the server-confirmed tile, never the walk prediction.
    if (!cached || lastTileRevision !== world.tileRevision || lastCreatureRevision !== world.creatureRevision ||
      lastX !== world.playerX || lastY !== world.playerY || lastZ !== world.playerZ || lastFacing !== self.direction ||
      lastTarget !== combat.targetId) {
      lastX = world.playerX; lastY = world.playerY; lastZ = world.playerZ; lastFacing = self.direction;
      lastTileRevision = world.tileRevision; lastCreatureRevision = world.creatureRevision; lastTarget = combat.targetId;
      cached = chooseInteractionTile({x:lastX,y:lastY,z:lastZ}, self.direction, interactions.describeTile,
        // On 7.6 the dead stay on their tile for a moment.
        {isMonster: id => isMonster(id) && (world.getCreature(id)?.health ?? 1) > 0, isNpc, targetId:combat.targetId});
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
      Math.max(Math.abs(npc.x - world.playerX), Math.abs(npc.y - world.playerY)) <= TALK_RANGE;
  }
  /** Talk to the nearby NPC, as one R3 decision; the key follows the NPC, not its tile. */
  function talkNearby(npc: NearbyNpc, base: InteractionAim): InteractionAim {
    if (nearbyChoice?.npcId === npc.id && nearbyChoice.other === (base.verb ? base : null)) {
      nearbyChoice.position = npc.position;
      return nearbyChoice;
    }
    nearbyChoice = { position:npc.position, tile:interactions.describeTile(npc.position), verb:'Talk', method:'talk',
      rank:Rank.NearbyTalk, monsterId:null, npcId:npc.id, hint:{binding:'action:interact',label:'Talk'},
      other:base.verb ? base : null, key:'near:Talk:c' + npc.id };
    return nearbyChoice;
  }
  /** Attack this monster, wherever it stands, as one R3 decision; the key follows the monster, not its tile. */
  function attackIt(monster: Pick<NextMonster,'id' | 'x' | 'y'>, base: InteractionAim): InteractionAim {
    const {id, x, y} = monster, other = base.verb && base.method !== 'attack' ? base : null;
    const before = attackChoice;
    if (before?.monsterId === id && before.other === other && before.position.x === x && before.position.y === y) return before;
    const position = {x, y, z:world.playerZ};
    return attackChoice = { position, tile:interactions.describeTile(position), verb:'Attack', method:'attack', rank:Rank.Attack,
      monsterId:id, npcId:null, hint:{binding:'action:interact',label:'Attack'}, other, key:ATTACK_KEY + id };
  }
  /** A ladder, a hole or a closed door here. With a monster near only holding R3 leads there, never a short press. */
  function wayOut(target: InteractionAim): TileChoice | null {
    if (target.verb === 'Climb' || target.verb === 'Open' && target.tile.use !== 'open') return target;
    // The ladder you stand on, also when you look at a monster, an NPC or a sign.
    return target.other?.verb === 'Climb' ? target.other : null;
  }
  /** While R3 is down the line and the press stay with the monster it named, also when another comes nearer. */
  function heldMonster() {
    if (!armedKey?.startsWith(ATTACK_KEY)) return null;
    const monster = world.getCreature(Number(armedKey.slice(ATTACK_KEY.length)));
    return monster && monster.id !== combat.targetId && monster.z === world.playerZ && monster.health > 0 && world.canSee(monster) ? monster : null;
  }
  /**
   * The R3 decision, prompt and press alike. A monster near you that is not
   * the target yet comes first, then the tile rule, then an NPC that hears you
   * even when it is not in front, then a monster further away.
   */
  function decide(): InteractionAim | null {
    const target = aim();
    if (!target) return null;
    // #713: before the faced tile arrives R3 waits; a nearby NPC must not pre-empt that.
    if (target.tile.loaded === false) return target;
    const held = heldMonster();
    if (held) return attackIt(held, target);
    const nothingBetter = !target.verb || target.rank > Rank.FarAttack || target.monsterId !== null && target.monsterId === combat.targetId;
    const next = combat.nextMonster();
    // One far away can be the next in turn. It never comes before a thing to use, but those near you still do.
    const near = next && next.distance > COMBAT_MONSTER_RANGE && !nothingBetter ? combat.nextMonster(COMBAT_MONSTER_RANGE) : next;
    if (near && near.distance <= COMBAT_MONSTER_RANGE) return attackIt(near, target);
    // A second, nervous press must not lead out of the fight: with only your target near, a press just keeps the attack.
    const enemy = wayOut(target) === target ? world.getCreature(combat.targetId) : undefined;
    if (enemy && isMonster(enemy.id) && enemy.health > 0 && enemy.z === world.playerZ &&
      Math.max(Math.abs(enemy.x - world.playerX), Math.abs(enemy.y - world.playerY)) <= COMBAT_MONSTER_RANGE) return attackIt(enemy, target);
    const npc = fighting ? null : nearby;
    if (npc?.canHear && target.npcId !== npc.id && !(target.verb && target.rank < Rank.NearbyTalk)) return talkNearby(npc, target);
    // Beside an NPC that does not hear you yet, the line asks you to come closer instead.
    return next && nothingBetter && !npc ? attackIt(next, target) : target;
  }
  /** Follow the NPCs and the fight once per frame. */
  function track(now: number): void {
    const self = world.getCreature(world.playerCreatureId);
    if (!self) { nearby = settle.update(null, now); fighting = false; return; }
    const position = {x:world.playerX, y:world.playerY, z:world.playerZ};
    const creatures = world.getAllCreatures();
    const facing = self.direction;
    const faced = facing === Direction.North || facing === Direction.East || facing === Direction.South ||
      facing === Direction.West ? facingTile(position, facing) : null;
    nearby = settle.update(nearestNpc(position, faced, creatures, isNpc), now);
    fighting = inCombat(position, creatures, isMonster, combat.targetId, damagedAt, now);
  }
  /** The container on that tile with this place in the pile. */
  const containerAt = (position: WirePosition, stackPos: number | undefined) =>
    interactions.containersOn(position).find(thing => thing.stackPos === stackPos) ?? null;
  function useOrResume(position: WirePosition, tile: TileActions): boolean {
    const thing = tile.use === 'open' ? containerAt(position, tile.useTarget?.stackPos) : null;
    return !!thing && !!resume?.(thing) || interactions.useTile(position,(id,itemId) => containerOpened?.(id,itemId,thing));
  }
  /** Carry out one tile decision; true when something was sent or opened. */
  function act(choice: TileChoice, talk?: Talk): boolean {
    const {position} = choice;
    switch (choice.method) {
      // Already attacking it: keep attacking. attackTarget would toggle the attack off.
      case 'attack': return choice.monsterId !== null &&
        (combat.targetId === choice.monsterId || combat.attackTarget(choice.monsterId));
      case 'talk': {
        const id = choice.npcId;
        if (!talk || id === null || !canHear(id)) return false;
        talk({id, name:npcName(choice)});
        return true;
      }
      case 'use': return useOrResume(position, choice.tile);
      case 'look': return interactions.lookAtTile(position);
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
    if (target.method === 'attack') return target.monsterId === null ? '' : world.getCreature(target.monsterId)?.name ?? '';
    const thing = target.method === 'look' ? target.tile.lookTarget : target.tile.useTarget;
    return (thing && itemName(thing.thingId)) ?? '';
  }
  /** R3 went down: remember what the prompt promised at that moment. */
  function press() {
    armedKey = shownKey ?? decide()?.key ?? null;
  }
  /** R3 is up and did its work, or something else took the press. */
  function release() { armedKey = undefined; }
  function use(talk?: Talk): string {
    const expected = armedKey === undefined ? shownKey : armedKey;
    const target = decide();
    armedKey = undefined;
    // The faced tile has not arrived: R3 waits silently (#713), whatever NPC is about.
    if (target?.tile.loaded === false) return '';
    if (!target?.verb) {
      if (nearby && !fighting) return 'Move closer to talk to ' + nearby.name;
      if (target) mark(target.position, .4);
      return 'Nothing to do here';
    }
    // The world changed since the press began or the prompt was drawn: send
    // nothing; the next frame redraws the prompt.
    if (expected !== null && expected !== target.key) return '';
    const now = performance.now();
    // One action per quick double press: never open-then-close or eat twice,
    // even when the next press would land on a different item of food.
    if (now - lastAct.at < DOUBLE_PRESS_MS &&
      (lastAct.key === target.key || lastAct.verb === 'Eat' && target.verb === 'Eat')) return '';
    if (!act(target, talk)) return '';
    lastAct = {key:target.key, verb:target.verb, at:now};
    if (target.verb !== 'Talk') mark(target.position, 1); // The conversation itself shows who was meant.
    return '';
  }
  function options(talk?: Talk) {
    armedKey = undefined; // a hold is not a tap
    const target = aim();
    if (!target) return;
    const {position,tile,monsterId} = target;
    const entries: ActionSheetAction[] = [];
    const useEntry = () => {
      if (!tile.use || !tile.inReach) return;
      const named = tile.useTarget;
      entries.push({label:tile.useVerb ?? (tile.use === 'open' ? 'Open' : 'Use'), onSelect:() => {
        // Only the object the menu named: a moved corpse must not turn into eating what lay under it.
        const now = interactions.describeTile(position).useTarget;
        if (named && now?.thingId === named.thingId && now.stackPos === named.stackPos) {
          useOrResume(position, tile);
        }
      }});
    };
    // The way up or down comes before the body that lies on it.
    if (tile.body) {
      useEntry();
      const body = tile.inReach ? containerAt(position, tile.body.stackPos) : null;
      if (body) entries.push({label:'Open',onSelect:() => {
        if (!resume?.(body)) interactions.openThing(body,(id,itemId) => containerOpened?.(id,itemId,body));
      }});
    }
    if (target.npcId !== null && tile.inReach && talk) {
      const npcId = target.npcId;
      entries.push({label:'Talk',onSelect:() => {
        if (interactions.describeTile(position).creatureId === npcId && canHear(npcId)) talk({id:npcId, name:npcName(target)});
      }});
    } else if (talk && nearby?.canHear && !fighting) {
      const npc = nearby;
      entries.push({label:'Talk to ' + npc.name,onSelect:() => { if (canHear(npc.id)) talk({id:npc.id, name:npc.name}); }});
    }
    if (!tile.body) useEntry();
    if (tile.canUseWith) entries.push({label:'Use with…',onSelect:() => interactions.armTileUseWith(position)});
    if (tile.canLook) entries.push({label:'Look',onSelect:() => interactions.lookAtTile(position)});
    if (tile.canRotate) entries.push({label:'Rotate',onSelect:() => interactions.rotateTile(position)});
    if (tile.canPickUp) entries.push({label:'Pick up',onSelect:() => interactions.pickUpTile(position)});
    const thing = tile.canPickUp && mover ? interactions.floorItem(position) : null;
    if (thing) entries.push({label:'Move',onSelect:() => mover?.(thing)});
    if (monsterId !== null) {
      const stop = combat.targetId === monsterId;
      entries.push({label:stop ? 'Stop attack' : 'Attack',onSelect:() => {
        // attackTarget toggles: read the attack state now, so Stop only stops and Attack only starts.
        if (stop) { if (combat.targetId === monsterId) combat.attackTarget(monsterId); return; }
        if (combat.targetId !== monsterId && interactions.describeTile(position).creatureId === monsterId &&
          isMonster(monsterId)) combat.attackTarget(monsterId);
      }});
    }
    if (party) {
      const creature = tile.creatureId === null ? undefined : world.getCreature(tile.creatureId);
      const selfShield = party.selfShield();
      if (creature && creature.id !== world.playerCreatureId) {
        entries.push(...partySheetActions(party, partyActionsFor(creature, selfShield, party.isPlayerId(creature.id))));
      }
      entries.push(...partySheetActions(party, selfPartyActions(party)));
    }
    if (tile.creatureId !== null) {
      const creatureId = tile.creatureId;
      entries.push({label:'Follow',onSelect:() => {
        if (interactions.describeTile(position).creatureId === creatureId) combat.followTarget(creatureId);
      }});
    }
    // The other tile's own tap action, so a door in front never hides the ladder underfoot.
    const other = target.other;
    if (other?.verb && (other.method !== 'talk' || talk)) {
      const where = other.position.x === world.playerX && other.position.y === world.playerY ? 'underfoot' : 'ahead';
      const otherKey = choiceKey(other);
      entries.push({label:other.verb + ' ' + where,onSelect:() => {
        const now = aim();
        const current = now && [now, now.other].find(choice => choice && choiceKey(choice) === otherKey);
        if (current) act(current, talk);
      }});
    }
    // Next to a monster this menu is the way to a ladder or door: it comes first, and is selected.
    const out = decide()?.method === 'attack' ? wayOut(target) : null;
    const at = out ? entries.findIndex(({label}) => label === out.verb || label === out.verb + ' underfoot') : -1;
    if (at > 0) entries.unshift(...entries.splice(at, 1));
    if (!entries.length) return;
    sheet?.close();
    sheet = showActionSheet({title:'Tile actions',actions:entries});
    sheet.el.dataset.padR3 = '';
    sheet.el.querySelector('button')?.focus();
  }
  const button = createWorldButton();
  /** The button at what a press is about: the monster it attacks next, or a body it opens. */
  function showButton(target: InteractionAim | null, name: string): boolean {
    if (target?.method === 'attack' && target.monsterId !== null && target.monsterId !== combat.targetId) {
      return button.show(nameplateOf(target.monsterId), name, BESIDE_BAR);
    }
    const {position, tile} = target ?? {};
    return target?.method === 'use' && tile?.use === 'open' && position && tile.useTarget && isBody(tile.useTarget.thingId)
      ? button.show(root, name, {x:(position.x + .5) * TILE_SIZE, y:position.y * TILE_SIZE + 4, middle:true})
      : button.show(null);
  }
  /** `onMap`: also show the button on the map. Not for a player with a mouse, and not while the button loots. */
  function update(playing: boolean, bindingLabel: (binding: string) => string, walking: boolean, now: number, onMap = true) {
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
    const target = playing && still ? decide() : null; // Nothing is said while walking.
    if (showButton(target, target && onMap ? bindingLabel('action:interact') : '')) world.onChange?.();
    shownKey = null;
    if (still && target?.hint) {
      const press = bindingLabel('action:interact'), hold = bindingLabel('action:tile-options');
      const lines: string[] = [];
      if (target.verb && target.hint.binding === 'action:interact' && press) {
        shownKey = target.key;
        const name = subject(target);
        lines.push(press + ' · ' + target.verb + (name && ': ' + name));
      }
      if (hold) {
        const here = target.method === 'attack' ? aim() : null;
        const what = !target.verb ? target.hint.label : here && wayOut(here)?.verb || 'more';
        // Short only below the press, which names the button.
        lines.push(lines.length && hold === 'Hold ' + press ? 'Hold: ' + what : hold + ' · ' + what);
      }
      return lines.join('\n');
    }
    if (!target?.hint && target?.tile.walkOnTransition && still) return 'Walk onto ' + target.tile.walkOnTransition;
    // Never offer Talk where the NPC cannot hear it.
    if (still && playing && nearby && !nearby.canHear && !fighting && !target?.verb && target?.tile.loaded !== false) {
      return 'Move closer to talk to ' + nearby.name;
    }
    return '';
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
  const monsterInView = () => world.getAllCreatures().some(creature => isMonster(creature.id) && creature.z === world.playerZ && creature.health > 0 && world.canSee(creature));
  /** What a press does now is an attack on a new target. */
  const offersAttack = () => { const next = decide(); return next?.method === 'attack' && next.monsterId !== combat.targetId; };
  return {monsterInView,offersAttack,release,resumeWith(run: (thing: OpenableThing) => boolean) { resume = run; },moveWith(run: (item: FloorItem) => void) { mover = run; },press,use,options,update,settledFacing,health,inFight,enemyInView,bodies,markBody,destroy() { bodies.destroy(); button.destroy(); sheet?.close(); if (!pulse.destroyed) pulse.destroy(); if (!chosen.destroyed) chosen.destroy(); }};
}
