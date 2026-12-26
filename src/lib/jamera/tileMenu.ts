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
  use(position: WirePosition, tile: TileActions): void;
  open(body: OpenableThing): void;
  /** Asks where a thing goes; absent while nothing can ask. */
  move?(item: FloorItem): void;
  /** Comes right after the uses of the tile. */
  talk?: ActionSheetAction | null;
}

/** What can be done with a creature. It may walk on while the menu is open, but not to another floor. */
function creatureEntries({ world, combat, isMonster, party }: TileMenuHost, id: number): ActionSheetAction[] {
  const entries: ActionSheetAction[] = [];
  const still = () => world.getCreature(id)?.z === world.playerZ;
  if (isMonster(id)) {
    const stop = combat.targetId === id;
    entries.push({ label: stop ? 'Stop attack' : 'Attack', onSelect: () => {
      // attackTarget toggles: read the attack state now, so Stop only stops and Attack only starts.
      if ((combat.targetId === id) === stop && (stop || still())) combat.attackTarget(id);
    } });
  }
  entries.push({ label: 'Follow', onSelect: () => { if (still()) combat.followTarget(id); } });
  const creature = world.getCreature(id);
  if (party && creature) entries.push(...partySheetActions(party, partyActionsFor(creature, party.selfShield(), party.isPlayerId(id))));
  return entries;
}

/** What can be done with a tile, for the controller, touch and mouse alike: what is done most often comes first, Look last. */
export function tileEntries(host: TileMenuHost, position: WirePosition, tile: TileActions, ways: TileMenuWays): ActionSheetAction[] {
  const { interactions, party } = host;
  const entries: ActionSheetAction[] = [];
  if (tile.inReach && tile.use) {
    const named = tile.useTarget;
    entries.push({ label: tile.useVerb ?? (tile.use === 'open' ? 'Open' : 'Use'), onSelect: () => {
      // Only the object the menu named: a moved corpse must not turn into eating what lay under it.
      const now = interactions.describeTile(position).useTarget;
      if (named && now?.thingId === named.thingId && now.stackPos === named.stackPos) ways.use(position, tile);
    } });
  }
  // The body that lies on a way up or down comes after that way.
  const onLadder = tile.inReach ? tile.body : null;
  const body = onLadder && interactions.containersOn(position).find(thing => thing.stackPos === onLadder.stackPos);
  if (body) entries.push({ label: 'Open', onSelect: () => ways.open(body) });
  if (ways.talk) entries.push(ways.talk);
  if (tile.creatureId !== null) entries.push(...creatureEntries(host, tile.creatureId));
  const item = tile.canPickUp ? interactions.floorItem(position) : null;
  if (item) {
    const { move } = ways;
    entries.push({ label: 'Pick up', onSelect: () => { interactions.moveFloorItem(item, inventorySlotPosition(PLAYER_BACKPACK_SLOT)); } });
    if (move) entries.push({ label: 'Move', onSelect: () => move(item) });
  }
  if (tile.canUseWith) entries.push({ label: 'Use with…', onSelect: () => { interactions.armTileUseWith(position); } });
  if (tile.canRotate) entries.push({ label: 'Rotate', onSelect: () => { interactions.rotateTile(position); } });
  if (party) entries.push(...partySheetActions(party, selfPartyActions(party)));
  if (tile.canLook) entries.push({ label: 'Look', onSelect: () => { interactions.lookAtTile(position); } });
  return entries;
}

/** How the menu was asked for: by a finger that is still down, or with the right mouse button. */
export interface TileMenuPress { by: 'finger' | 'mouse'; x: number; y: number }

/** The menu for touch and mouse; null where there is nothing to do. */
export function openTileMenu(host: TileMenuHost, position: WirePosition, press: TileMenuPress, itemName: (id: number) => string | null): ActionSheetHandle | null {
  const { world, interactions } = host;
  const tile = interactions.describeTile(position);
  const actions = tileEntries(host, position, tile, {
    use: at => { interactions.useTile(at); },
    open: body => { interactions.openThing(body, () => {}); },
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
