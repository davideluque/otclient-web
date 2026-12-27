import { showActionSheet, type ActionSheetAction, type ActionSheetHandle } from '../actionSheet';
import type { GameWorld } from '../GameWorld';
import type { WirePosition } from '../net/common/types';
import { inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import { partyActionsFor, partySheetActions, selfPartyActions, type PartyHost } from '../partyActions';
import type { CombatBindingHandle } from './combatBinding';
import type { FloorItem, InteractionsHandle, OpenableThing, TileActions } from './interactions';

export interface TileMenuHost {
  world: GameWorld;
  interactions: InteractionsHandle;
  combat: Pick<CombatBindingHandle, 'targetId' | 'attackTarget' | 'followTarget'>;
  isMonster(id: number): boolean;
  party?: PartyHost;
}

/** What the controller does in its own way: it goes on with bodies that are open already, and has its own aim. */
export interface TileMenuWays {
  /** False when nothing could be opened. */
  open(body: OpenableThing): boolean;
  /** Asks where a thing goes; absent while nothing can ask. */
  move?(item: FloorItem): void;
  /** Comes right after the uses of the tile. */
  talk?: ActionSheetAction | null;
}

/**
 * An entry of a menu. The menu holds the item or the creature it was opened for, never only the place:
 * `run` does something with that one alone, and returns false when it cannot. Then the player is told.
 */
const entry = ({ interactions }: TileMenuHost, label: string, run: () => boolean): ActionSheetAction =>
  ({ label, onSelect: () => { if (!run()) interactions.tooLate(); } });

/** What can be done with a creature. It may walk on while the menu is open, but not out of view or to another floor. */
function creatureEntries(host: TileMenuHost, id: number): ActionSheetAction[] {
  const { world, combat, isMonster, party } = host;
  const entries: ActionSheetAction[] = [];
  const still = (): boolean => {
    const now = world.getCreature(id);
    return !!now && now.z === world.playerZ && now.health > 0 && world.canSee(now);
  };
  if (isMonster(id)) {
    const stop = combat.targetId === id;
    entries.push(entry(host, stop ? 'Stop attack' : 'Attack', () => {
      // attackTarget toggles: read the attack state now, so Stop only stops and Attack only starts.
      if ((combat.targetId === id) !== stop) return true;
      if (!stop && !still()) return false;
      combat.attackTarget(id);
      return true;
    }));
  }
  entries.push(entry(host, 'Follow', () => still() && combat.followTarget(id)));
  const creature = world.getCreature(id);
  if (party && creature) {
    for (const { label, onSelect } of partySheetActions(party, partyActionsFor(creature, party.selfShield(), party.isPlayerId(id)))) {
      entries.push(entry(host, label, () => { if (!still()) return false; onSelect(); return true; }));
    }
  }
  return entries;
}

/** What can be done with a tile, for the controller, touch and mouse alike: what is done most often comes first, Look last. */
export function tileEntries(host: TileMenuHost, position: WirePosition, tile: TileActions, ways: TileMenuWays): ActionSheetAction[] {
  const { interactions, party } = host;
  const entries: ActionSheetAction[] = [];
  const { use, useWith, rotate, look } = tile.items ?? {};
  const containers = tile.inReach ? interactions.containersOn(position) : [];
  if (tile.inReach && tile.use) {
    const bag = tile.use === 'open' ? containers.find(thing => thing.item === use) : null;
    entries.push(entry(host, tile.useVerb ?? (tile.use === 'open' ? 'Open' : 'Use'), () =>
      bag ? ways.open(bag) : !!use && interactions.useTile(position, undefined, use)));
  }
  // The body that lies on a way up or down comes after that way.
  const body = tile.body && containers.find(thing => thing.stackPos === tile.body!.stackPos);
  if (body) entries.push(entry(host, 'Open', () => ways.open(body)));
  if (ways.talk) entries.push(ways.talk);
  if (tile.creatureId !== null) entries.push(...creatureEntries(host, tile.creatureId));
  const item = tile.canPickUp ? interactions.floorItem(position) : null;
  if (item) {
    const { move } = ways;
    entries.push(entry(host, 'Pick up', () => interactions.moveFloorItem(item, inventorySlotPosition(PLAYER_BACKPACK_SLOT))));
    if (move) entries.push(entry(host, 'Move', () => {
      if (interactions.floorItem(position)?.item !== item.item) return false;
      move(item);
      return true;
    }));
  }
  if (tile.canUseWith) entries.push(entry(host, 'Use with…', () => !!useWith && interactions.armTileUseWith(position, useWith)));
  if (tile.canRotate) entries.push(entry(host, 'Rotate', () => !!rotate && interactions.rotateTile(position, rotate)));
  if (party) entries.push(...partySheetActions(party, selfPartyActions(party)));
  if (tile.canLook) entries.push(entry(host, 'Look', () =>
    tile.creatureId !== null ? interactions.lookAtCreature(tile.creatureId) : !!look && interactions.lookAtTile(position, look)));
  return entries;
}

/** How the menu was asked for: by a finger (`pointer`) that is still down, or with the right mouse button. */
export interface TileMenuPress { by: 'finger' | 'mouse'; x: number; y: number; pointer?: number }

/** The menu for touch and mouse; null where there is nothing to do. */
export function openTileMenu(host: TileMenuHost, position: WirePosition, press: TileMenuPress, itemName: (id: number) => string | null): ActionSheetHandle | null {
  const { world, interactions } = host;
  const tile = interactions.describeTile(position);
  const actions = tileEntries(host, position, tile, {
    open: body => interactions.openThing(body, () => {}),
    move: interactions.armMove,
  });
  if (!actions.length) return null;
  // The right mouse button has always been for looking: that stays one click away.
  if (press.by === 'mouse' && tile.canLook) actions.unshift(...actions.splice(-1));
  const thing = tile.useTarget?.thingId ?? interactions.floorItem(position)?.thingId ?? tile.lookTarget?.thingId;
  const name = tile.creatureId !== null ? world.getCreature(tile.creatureId)?.name : thing === undefined ? null : itemName(thing);
  return showActionSheet({
    title: name ? name.charAt(0).toUpperCase() + name.slice(1) : 'Tile actions',
    actions, finger: press.by === 'finger' ? press : undefined,
  });
}
