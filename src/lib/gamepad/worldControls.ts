import { Graphics, type Container } from 'pixi.js';
import { Direction } from '../player';
import { TILE_SIZE } from '../../constants';
import { showActionSheet, type ActionSheetAction, type ActionSheetHandle } from '../actionSheet';
import type { WirePosition } from '../net/common/types';
import type { GameWorld } from '../GameWorld';
import type { InteractionsHandle } from '../jamera/interactions';
import type { CombatBindingHandle } from '../jamera/combatBinding';
import { partyActionsFor, partySheetActions, selfPartyActions, type PartyHost } from '../partyActions';
import { isBigScreen } from '../screenLayout';
import { chooseInteractionTile, choiceKey, facingTile, Rank, type InteractionAim, type TileChoice } from './worldAim';
import { describesCreature } from '../net/common/damageText';
import { createNpcSettle, inCombat, nearestNpc, TALK_RANGE, type NearbyNpc } from './npcNearby';

/** Who R3 talks to: the conversation opens with this NPC. */
export interface TalkTarget { id: number; name: string }
export type Talk = (npc: TalkTarget) => void;

/** A second press of the same decision inside this window is the same press. */
const DOUBLE_PRESS_MS = 600;

/**
 * Four corner brackets around a tile: they show which tile is meant and leave
 * what stands on it free. The dark edge keeps them visible on snow and sand.
 */
function tileCorners(): Graphics {
  const marks = new Graphics();
  const near = 1.5, far = TILE_SIZE - 1.5, arm = 6;
  for (const {width,color,alpha} of [{width:2.5,color:0x000000,alpha:0.35},{width:1,color:0xffffff,alpha:0.8}]) {
    for (const [x, dx] of [[near, arm], [far, -arm]]) for (const [y, dy] of [[near, arm], [far, -arm]]) {
      marks.moveTo(x + dx, y).lineTo(x, y).lineTo(x, y + dy);
    }
    marks.stroke({width,color,alpha});
  }
  return marks;
}

export function bindControllerWorld(root: Container, world: GameWorld, interactions: InteractionsHandle,
  isMonster: (id: number) => boolean, combat: CombatBindingHandle,
  containerOpened?: (id:number, position:WirePosition, all:boolean, itemId:number) => void,
  selfMoving: (now: number) => boolean = () => false, party?: PartyHost, isPlayer?: (id: number) => boolean) {
  const outline = tileCorners();
  outline.label = 'Controller interaction tile';
  outline.visible = false;
  root.addChild(outline);
  const pulse = new Graphics().rect(2,2,TILE_SIZE-4,TILE_SIZE-4).fill({color:0xffffff,alpha:0.18});
  pulse.label = 'Controller interaction flash';
  pulse.visible = false;
  root.addChild(pulse);
  let flash: WirePosition | null = null;
  let flashUntil = 0;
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
  // Without a player test nothing counts as an NPC, so R3 never talks to a player.
  const isNpc = (id: number) => !!isPlayer && id !== world.playerCreatureId && !isMonster(id) && !isPlayer(id);
  /** The NPC the prompt names (#694), held briefly so a wandering NPC does not flicker. */
  const settle = createNpcSettle();
  let nearby: NearbyNpc | null = null;
  let fighting = false;
  let lastHp = -1;
  let damagedAt = -Infinity;
  let nearbyChoice: InteractionAim | null = null;
  /** The tile the prompt of the last update is about, if it is about one. */
  let promptTile: WirePosition | null = null;
  let promptOnCreature = false;
  let page = { width:innerWidth, height:innerHeight };
  const resized = () => { page = { width:innerWidth, height:innerHeight }; };
  window.addEventListener('resize', resized);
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
        {isMonster, isNpc, targetId:combat.targetId});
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
  /**
   * The R3 decision, prompt and press alike: the tile rule, then an NPC that
   * hears you even when it is not in front. During a fight it stays combat.
   */
  function decide(): InteractionAim | null {
    const target = aim();
    if (!target) return null;
    // #713: before the faced tile arrives R3 waits; a nearby NPC must not pre-empt that.
    if (target.tile.loaded === false) return target;
    const npc = fighting ? null : nearby;
    if (!npc?.canHear || target.npcId === npc.id) return target;
    if (target.verb && target.rank < Rank.NearbyTalk) return target;
    return talkNearby(npc, target);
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
      case 'use': return interactions.useTile(position,(id,itemId) => containerOpened?.(id,position,false,itemId));
      case 'look': return interactions.lookAtTile(position);
      default: return false;
    }
  }
  /** R3 went down: remember what the prompt promised at that moment. */
  function press() {
    armedKey = shownKey ?? decide()?.key ?? null;
  }
  function use(talk?: Talk): string {
    const expected = armedKey === undefined ? shownKey : armedKey;
    armedKey = undefined;
    const target = decide();
    // The faced tile has not arrived: R3 waits silently (#713), whatever NPC is about.
    if (target?.tile.loaded === false) return '';
    if (!target?.verb) return nearby && !fighting ? 'Move closer to talk to ' + nearby.name : 'Nothing to do here';
    // The world changed since the press began or the prompt was drawn: send
    // nothing; the next frame redraws the prompt.
    if (expected !== null && expected !== target.key) return '';
    const now = performance.now();
    // One action per quick double press: never open-then-close or eat twice,
    // even when the next press would land on a different item of food.
    if (now - lastAct.at < DOUBLE_PRESS_MS &&
      (lastAct.key === target.key || lastAct.verb === 'Eat' && target.verb === 'Eat')) return '';
    if (!act(target, talk)) return '';
    lastAct = { key:target.key, verb:target.verb, at:now };
    flash = target.position;
    flashUntil = now + 180;
    pulse.position.set(flash.x * TILE_SIZE, flash.y * TILE_SIZE);
    pulse.visible = true;
    pulse.alpha = 1;
    world.onChange?.();
    return '';
  }
  function options(talk?: Talk) {
    armedKey = undefined; // a hold is not a tap
    const target = aim();
    if (!target) return;
    const {position,tile,monsterId} = target;
    const entries: ActionSheetAction[] = [];
    if (tile.use === 'open' && tile.inReach && containerOpened) {
      const snapshot = world.getTile(position.x,position.y,position.z)?.items.slice();
      entries.push({label:'Loot all',onSelect:() => {
        const current = world.getTile(position.x,position.y,position.z)?.items;
        if (snapshot && current && current.length === snapshot.length && current.every((item,i) => item === snapshot[i])) {
          interactions.useTile(position,(id,itemId) => containerOpened(id,position,true,itemId));
        }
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
    if (tile.use && tile.inReach) {
      const named = tile.useTarget;
      entries.push({label:tile.useVerb ?? (tile.use === 'open' ? 'Open' : 'Use'), onSelect:() => {
        // Only the object the menu named: a moved corpse must not turn into eating what lay under it.
        const now = interactions.describeTile(position).useTarget;
        if (named && now?.thingId === named.thingId && now.stackPos === named.stackPos) {
          interactions.useTile(position,(id,itemId) => containerOpened?.(id,position,false,itemId));
        }
      }});
    }
    if (tile.canUseWith) entries.push({label:'Use with…',onSelect:() => interactions.armTileUseWith(position)});
    if (tile.canLook) entries.push({label:'Look',onSelect:() => interactions.lookAtTile(position)});
    if (tile.canRotate) entries.push({label:'Rotate',onSelect:() => interactions.rotateTile(position)});
    if (tile.canPickUp) entries.push({label:'Pick up',onSelect:() => interactions.pickUpTile(position)});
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
    if (!entries.length) return;
    sheet?.close();
    sheet = showActionSheet({title:'Tile actions',actions:entries});
    sheet.el.querySelector('button')?.focus();
  }
  function update(playing: boolean, bindingLabel: (binding: string) => string, walking: boolean, highlight: boolean, now: number) {
    if (!playing || walking || selfMoving(now) || lastSteps !== world.selfSteps) lastMovement = now;
    lastSteps = world.selfSteps;
    track(now);
    const target = playing ? decide() : null;
    const label = target?.hint ? bindingLabel(target.hint.binding) : '';
    if (flash) {
      // Fade only during explicit use. A second press restarts the pulse.
      const remaining = world.playerZ === flash.z ? Math.max(0, flashUntil - now) : 0;
      pulse.alpha = Math.min(1, remaining / 180);
      pulse.visible = remaining > 0;
      if (!remaining) flash = null;
      world.onChange?.();
    }
    const marked = highlight && label && target ? target.position : null;
    const changed = outline.visible !== !!marked || (marked &&
      (outline.x !== marked.x * TILE_SIZE || outline.y !== marked.y * TILE_SIZE));
    if (changed) {
      outline.visible = !!marked;
      if (marked) outline.position.set(marked.x * TILE_SIZE, marked.y * TILE_SIZE);
      world.onChange?.();
    }
    const still = now - lastMovement >= 300;
    shownKey = null;
    promptTile = null;
    promptOnCreature = !!target && target.tile.creatureId !== null && target.tile.creatureId !== undefined;
    if (still && target?.verb && target.hint?.binding === 'action:interact' && label) {
      shownKey = target.key;
      promptTile = target.position;
      const name = target.verb === 'Talk' ? npcName(target) : '';
      const line = label + ' · ' + (target.verb === 'Talk' ? name ? 'Talk to ' + name : 'Talk' : target.verb);
      // A corpse or chest also names the hold that empties it (#699): the same entry the hold menu lists first.
      const hold = target.verb === 'Open' && target.tile.use === 'open' && target.tile.inReach && containerOpened ? bindingLabel('action:tile-options') : '';
      return hold ? line + '\n' + hold + ' · Loot all' : line;
    }
    if (!target?.hint && target?.tile.walkOnTransition && still) {
      promptTile = target.position;
      return 'Walk onto ' + target.tile.walkOnTransition;
    }
    // Never offer Talk where the NPC cannot hear it.
    if (still && playing && nearby && !nearby.canHear && !fighting && !target?.verb && target?.tile.loaded !== false) {
      return 'Move closer to talk to ' + nearby.name;
    }
    return '';
  }
  /**
   * Screen point under the tile the prompt is about, or above it. Null when it is about none,
   * or when it would leave the page or cover the player on either side: it then goes to the notes.
   */
  function promptAt(): { x: number; y: number; above: boolean } | null {
    if (!promptTile) return null;
    const { x, y } = promptTile;
    const self = root.toGlobal({ x:world.playerX * TILE_SIZE, y:world.playerY * TILE_SIZE });
    const selfEnd = root.toGlobal({ x:(world.playerX + 1) * TILE_SIZE, y:(world.playerY + 1) * TILE_SIZE });
    // Room for two lines at the large text size; measuring the real one would cost a layout.
    const unit = isBigScreen() ? Math.max(.6, page.width / 1160) : 1;
    const half = 120 * unit, height = 68 * unit;
    for (const above of [false, true]) {
      // A creature carries its name and health above its tile.
      const point = root.toGlobal({ x:(x + .5) * TILE_SIZE, y:(above ? y - (promptOnCreature ? .9 : .1) : y + 1.1) * TILE_SIZE });
      const top = above ? point.y - height : point.y;
      const fits = point.x >= half && point.x + half <= page.width && top >= 0 && top + height <= page.height;
      const coversSelf = point.x - half < selfEnd.x && point.x + half > self.x && top < selfEnd.y && top + height > self.y;
      if (fits && !coversSelf) return { x:point.x, y:point.y, above };
    }
    return null;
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
  function enemyInView(description: string): boolean {
    for (const creature of world.getAllCreatures()) {
      if (creature.id === world.playerCreatureId || creature.z !== world.playerZ || isNpc(creature.id)) continue;
      // The world also keeps the dead and those just out of view for a moment.
      if (creature.health <= 0 || !world.canSee(creature)) continue;
      if (describesCreature(description, creature.name, isMonster(creature.id))) return true;
    }
    return false;
  }
  /** A target, a monster close or recent damage, as of the last update. */
  const inFight = () => fighting;
  return {press,use,options,update,promptAt,settledFacing,health,inFight,enemyInView,destroy() { window.removeEventListener('resize', resized); sheet?.close(); if (!outline.destroyed) outline.destroy(); if (!pulse.destroyed) pulse.destroy(); }};
}
