import { Graphics, type Container } from 'pixi.js';
import { TILE_SIZE } from '../../constants';
import { showActionSheet, type ActionSheetAction, type ActionSheetHandle } from '../actionSheet';
import type { WirePosition } from '../net/common/types';
import type { GameWorld } from '../GameWorld';
import type { InteractionsHandle } from '../jamera/interactions';
import type { CombatBindingHandle } from '../jamera/combatBinding';
import { chooseInteractionTile } from './worldAim';

export function bindControllerWorld(root: Container, world: GameWorld, interactions: InteractionsHandle,
  isMonster: (id: number) => boolean, combat: CombatBindingHandle,
  containerOpened?: (id:number, position:WirePosition, all:boolean, itemId:number) => void) {
  const outline = new Graphics().rect(1,1,TILE_SIZE-2,TILE_SIZE-2).stroke({width:2,color:0xffdd66});
  outline.label = 'Controller interaction tile';
  outline.visible = false;
  root.addChild(outline);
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
    if (target.verb === 'Attack' && target.monsterId !== null) combat.attackTarget(target.monsterId);
    else if (target.tile.use) interactions.useTile(target.position,(id,itemId) => containerOpened?.(id,target.position,false,itemId));
    else return 'Nothing to use here';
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
    if (tile.canPickUp) entries.push({label:'Pick up',onSelect:() => interactions.pickUpTile(position)});
    if (monsterId !== null) entries.push({label:'Attack',onSelect:() => {
      if (interactions.describeTile(position).creatureId === monsterId && isMonster(monsterId)) combat.attackTarget(monsterId);
    }});
    if (!entries.length) return;
    sheet?.close();
    sheet = showActionSheet({title:'Tile actions',actions:entries});
    sheet.el.querySelector('button')?.focus();
  }
  function update(playing: boolean, bindingLabel: (binding: string) => string) {
    const target = playing ? aim() : null;
    const label = target?.hint ? bindingLabel(target.hint.binding) : '';
    const visible = !!label;
    const changed = outline.visible !== visible || (visible && target &&
      (outline.x !== target.position.x*TILE_SIZE || outline.y !== target.position.y*TILE_SIZE));
    outline.visible = visible;
    if (outline.visible && target) outline.position.set(target.position.x*TILE_SIZE,target.position.y*TILE_SIZE);
    if (changed) world.onChange?.();
    return target?.hint && label ? label + ' · ' + target.hint.label : '';
  }
  return {use,options,update,destroy() { sheet?.close(); if (!outline.destroyed) outline.destroy(); }};
}
