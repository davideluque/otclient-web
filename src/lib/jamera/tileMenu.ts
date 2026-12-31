import { showActionSheet, type ActionSheetAction, type ActionSheetHandle } from '../actionSheet';
import { holdText } from '../combat/playerAttack';
import { LOSING_HOLD_MS } from '../holdTime';
import type { GameWorld } from '../GameWorld';
import type { WirePosition } from '../net/common/types';
import { inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import { partyActionsFor, partySheetActions, selfPartyActions, type PartyHost } from '../partyActions';
import { withShortWays } from '../ui/mouseRules';
import type { CombatBindingHandle } from './combatBinding';
import { grabCreature, pushPosition, type Push } from './push';
import { inSight, type FloorItem, type InteractionsHandle, type OpenableThing, type TileActions } from './interactions';

export interface TileMenuHost {
  lootAction?(id: number): ActionSheetAction | undefined;
  push?(from: Push): void;
  world: GameWorld;
  interactions: InteractionsHandle;
  combat: Pick<CombatBindingHandle, 'targetId' | 'attackTarget' | 'followTarget' | 'attackNeeds' | 'fight'>;
  isMonster(id: number): boolean;
  party?: PartyHost;
  /** For touch and mouse; a controller talks in its own window. */
  people?: {
    isNpc(id: number): boolean;
    isPlayer(id: number): boolean;
    talk(npc: { id: number; name: string }): void;
    message(name: string): void;
    trade(playerId: number, name: string): void;
    /** The controller attacks a player with cross in the Battle list, not from here. */
    attackInList?: boolean;
  };
}

const capital = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);

/** What the controller does in its own way: it goes on with bodies that are open already, and has its own aim. */
export interface TileMenuWays {
  lookFirst?: boolean;
  /** Other nearby tiles the controller can reach from this menu. */
  extra?: ActionSheetAction[];
  /** False when nothing could be opened. */
  open(body: OpenableThing): boolean;
  /** Asks where a thing goes; absent while nothing can ask. */
  move?(item: FloorItem): void;
  /** On the controller a loose item without a use comes before creature actions. */
  pickupFirst?: boolean;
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
  const { world, combat, isMonster, party, people } = host;
  const entries: ActionSheetAction[] = [];
  const creature = world.getCreature(id), name = creature?.name;
  // An id can go to another player: only the one the menu names is meant.
  const still = (): boolean => inSight(world, id) && (!people?.isPlayer(id) || world.getCreature(id)?.name === name);
  const person = (label: string, run: () => void) => entries.push(entry(host, label, () => { if (!still()) return false; run(); return true; }));
  const stop = combat.targetId === id;
  if (isMonster(id) || stop && people?.isPlayer(id)) {
    entries.push({ deed: 'attack', ...entry(host, stop ? 'Stop attack' : 'Attack', () => {
      // attackTarget toggles: read the attack state now, so Stop only stops and Attack only starts.
      if ((combat.targetId === id) !== stop) return true;
      if (!stop && !still()) return false;
      combat.attackTarget(id);
      return true;
    }) });
  }
  if (creature && people?.isNpc(id)) person('Talk', () => people.talk({ id, name: creature.name }));
  entries.push(entry(host, 'Follow', () => still() && combat.followTarget(id)));
  const from = grabCreature(world, id);
  // With a loose thing under them, the server takes that instead.
  if (from && !host.interactions.floorItem(from.position)) entries.push(entry(host, 'Push', () => {
    if (!pushPosition(world, from)) return false;
    (host.push ?? host.interactions.armPush)(from);
    return true;
  }));
  if (party && creature) {
    for (const { label, onSelect } of partySheetActions(party, partyActionsFor(creature, party.selfShield(), party.isPlayerId(id)))) {
      person(label, onSelect);
    }
  }
  if (creature && people?.isPlayer(id)) {
    person('Trade…', () => people.trade(id, creature.name));
    // A message also reaches somebody who has left.
    entries.push({ label: 'Message', onSelect: () => people.message(creature.name) });
    // Never first, and never for friends (#946).
    const needs = stop || people.attackInList ? 'never' : combat.attackNeeds(id);
    if (needs !== 'never') {
      const held = needs === 'hold';
      entries.push({ ...entry(host, 'Attack', () => still() && combat.fight(id, held)), ...(held ? { hold: { ms: LOSING_HOLD_MS, text: holdText } } : { deed: 'attack' as const }) });
    }
  }
  return entries;
}

/** The menu of a creature, wherever it is opened from (the map, a list); null once it is gone. */
export function creatureMenu(host: TileMenuHost, id: number, lookFirst = false): { title: string; actions: ActionSheetAction[] } | null {
  const { world, interactions } = host;
  const name = world.getCreature(id)?.name;
  if (name === undefined) return null;
  const look: ActionSheetAction = { ...entry(host, 'Look', () => interactions.lookAtCreature(id)), deed: 'look' }, rest = creatureEntries(host, id);
  return { title: capital(name), actions: lookFirst ? [look, ...rest] : [...rest, look] };
}

/** For a tap or a click on a player or an NPC, and for a name in the Battle list. A menu asked for with the mouse has Look first. */
export function openCreatureMenu(host: TileMenuHost, id: number, press: TileMenuPress, lookFirst = false): ActionSheetHandle | null {
  const menu = creatureMenu(host, id, lookFirst);
  // Without the keys: they are for the world, and the mouse opens this one in the Battle list.
  return menu && showActionSheet({ ...menu, [press.by]: press });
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
  const people = tile.creatureId !== null ? creatureEntries(host, tile.creatureId) : [];
  if (ways.talk) people.unshift(ways.talk);
  if (!ways.pickupFirst) entries.push(...people);
  const item = tile.canMove || tile.canPickUp ? interactions.floorItem(position) : null;
  if (item) {
    const { move } = ways;
    if (tile.canPickUp) entries.push(entry(host, 'Pick up', () => interactions.moveFloorItem(item, inventorySlotPosition(PLAYER_BACKPACK_SLOT))));
    if (move) entries.push(entry(host, 'Move', () => {
      if (interactions.floorItem(position)?.item !== item.item) return false;
      move(item);
      return true;
    }));
  }
  if (ways.pickupFirst) entries.push(...people);
  if (tile.canUseWith) entries.push(entry(host, 'Use with…', () => !!useWith && interactions.armTileUseWith(position, useWith)));
  if (tile.canRotate) entries.push(entry(host, 'Rotate', () => !!rotate && interactions.rotateTile(position, rotate)));
  if (party) entries.push(...partySheetActions(party, selfPartyActions(party)));
  const loot = tile.canPickUp && item && tile.creatureId === null && host.lootAction?.(item.thingId);
  if (loot) entries.push(...(ways.extra ?? []), loot);
  const { browseField } = interactions;
  if (browseField && !interactions.isArmed && (item || interactions.floorItem(position, true))) {
    entries.push(entry(host, 'What lies here', () => browseField(position)));
  }
  if (tile.canLook) {
    const inspect: ActionSheetAction = { deed: 'look', ...entry(host, 'Look', () =>
      tile.creatureId !== null ? interactions.lookAtCreature(tile.creatureId) : !!look && interactions.lookAtTile(position, look)) };
    if (ways.lookFirst && !loot) entries.unshift(inspect); else entries.push(inspect);
  }
  if (!loot && ways.extra) entries.push(...ways.extra);
  return entries;
}

/** How the menu was asked for: by a finger, whose release can still count as a click (`pointer` while it is down), or with the mouse. */
export interface TileMenuPress { by: 'finger' | 'mouse'; x: number; y: number; pointer?: number }

/** The menu for touch and mouse; null where there is nothing to do. */
export function openTileMenu(host: TileMenuHost, position: WirePosition, press: TileMenuPress, itemName: (id: number) => string | null): ActionSheetHandle | null {
  const { world, interactions } = host;
  const tile = interactions.describeTile(position);
  const actions = tileEntries(host, position, tile, {
    open: body => interactions.openThing(body, () => {}),
    move: interactions.armMove,
    lookFirst: press.by === 'mouse',
  });
  if (!actions.length) return null;
  const thing = tile.useTarget?.thingId ?? interactions.floorItem(position)?.thingId ?? tile.lookTarget?.thingId;
  const name = tile.creatureId !== null ? world.getCreature(tile.creatureId)?.name : thing === undefined ? null : itemName(thing);
  return showActionSheet({
    title: name ? capital(name) : 'Tile actions',
    ...press.by === 'mouse' ? { mouse: press, actions: withShortWays(actions) } : { finger: press, actions },
  });
}
