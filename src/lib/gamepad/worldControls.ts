import { Graphics, type Container } from 'pixi.js';
import { TILE_SIZE } from '../../constants';
import { showActionSheet, type ActionSheetAction, type ActionSheetHandle } from '../actionSheet';
import type { WirePosition } from '../net/common/types';
import type { GameWorld } from '../GameWorld';
import type { InteractionsHandle } from '../jamera/interactions';
import type { CombatBindingHandle } from '../jamera/combatBinding';
import { partyActionsFor, leavePartyAction, partySheetActions, type PartyHost } from '../partyActions';
import { chooseInteractionTile } from './worldAim';

export function bindControllerWorld(root: Container, world: GameWorld, interactions: InteractionsHandle,
  isMonster: (id: number) => boolean, combat: CombatBindingHandle,
  containerOpened?: (id:number, position:WirePosition, all:boolean, itemId:number) => void,
  selfMoving: (now: number) => boolean = () => false, party?: PartyHost) {
  const outline = new Graphics().rect(1,1,TILE_SIZE-2,TILE_SIZE-2).stroke({width:2,color:0xffdd66});
  outline.label = 'Controller interaction tile';
  outline.visible = false;
  root.addChild(outline);
  const pulse = new Graphics().rect(2,2,TILE_SIZE-4,TILE_SIZE-4).fill({color:0xffdd66,alpha:0.35});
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
  let lastX = -1, lastY = -1, lastZ = -1;
  let cached: ReturnType<typeof chooseInteractionTile> | null = null;
  function aim() {
    const self = world.getCreature(world.playerCreatureId);
    if (!self) { cached = null; return null; }
    if (!cached || lastTileRevision !== world.tileRevision || lastCreatureRevision !== world.creatureRevision ||
      lastX !== world.playerX || lastY !== world.playerY || lastZ !== world.playerZ || lastFacing !== self.direction) {
      lastX = world.playerX; lastY = world.playerY; lastZ = world.playerZ; lastFacing = self.direction;
      lastTileRevision = world.tileRevision; lastCreatureRevision = world.creatureRevision;
      cached = chooseInteractionTile({x:lastX,y:lastY,z:lastZ}, self.direction, interactions.describeTile, isMonster);
    }
    return cached;
  }
  function use(): string {
    const target = aim();
    if (!target?.tile.inReach) return 'Out of reach';
    if (target.verb === 'Attack' && target.monsterId !== null) {
      if (!combat.attackTarget(target.monsterId)) return '';
    } else if (target.tile.use) {
      if (!interactions.useTile(target.position,(id,itemId) => containerOpened?.(id,target.position,false,itemId))) return '';
    } else return 'Nothing to use here';
    flash = target.position;
    flashUntil = performance.now() + 180;
    pulse.position.set(flash.x * TILE_SIZE, flash.y * TILE_SIZE);
    pulse.visible = true;
    pulse.alpha = 1;
    world.onChange?.();
    return '';
  }
  function options() {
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
    if (tile.use && tile.inReach) entries.push({label:tile.use === 'open' ? 'Open' : 'Use',
      onSelect:() => interactions.useTile(position,(id,itemId) => containerOpened?.(id,position,false,itemId))});
    if (tile.canUseWith) entries.push({label:'Use with…',onSelect:() => interactions.armTileUseWith(position)});
    if (tile.canLook) entries.push({label:'Look',onSelect:() => interactions.lookAtTile(position)});
    if (tile.canRotate) entries.push({label:'Rotate',onSelect:() => interactions.rotateTile(position)});
    if (tile.canPickUp) entries.push({label:'Pick up',onSelect:() => interactions.pickUpTile(position)});
    if (monsterId !== null) entries.push({label:'Attack',onSelect:() => {
      if (interactions.describeTile(position).creatureId === monsterId && isMonster(monsterId)) combat.attackTarget(monsterId);
    }});
    if (party) {
      const creature = tile.creatureId === null ? undefined : world.getCreature(tile.creatureId);
      const selfShield = party.selfShield();
      if (creature && creature.id !== world.playerCreatureId) {
        entries.push(...partySheetActions(party, partyActionsFor(creature, selfShield, party.isPlayerId(creature.id))));
      }
      entries.push(...partySheetActions(party, leavePartyAction(selfShield)));
    }
    if (tile.creatureId !== null) {
      const creatureId = tile.creatureId;
      entries.push({label:'Follow',onSelect:() => {
        if (interactions.describeTile(position).creatureId === creatureId) combat.followTarget(creatureId);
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
    const target = playing ? aim() : null;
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
    const showPrompt = target?.tile.sceneryPrompt && target.verb !== 'Attack' && now - lastMovement >= 300;
    if (showPrompt && target?.hint && label) return label + ' · ' + target.hint.label;
    if (!target?.hint && target?.tile.walkOnTransition && now - lastMovement >= 300) {
      return 'Walk onto ' + target.tile.walkOnTransition;
    }
    return '';
  }
  return {use,options,update,destroy() { sheet?.close(); if (!outline.destroyed) outline.destroy(); if (!pulse.destroyed) pulse.destroy(); }};
}
