import type { ActionSheetAction, ActionSheetOptions } from '../actionSheet';
import { debugConsole } from '../debugConsole';
import { itemTitle, itemUses, wearSlot, type ItemKinds } from '../items/itemVerb';
import type { GameClient } from '../net/common/GameClient';
import type { WirePosition } from '../net/common/types';
import { ANY_SLOT, containerSlotPosition, inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import type { ThingRef } from './interactions';
import type { SendMove } from './itemMoves';

/** What the menu needs from the game. What is absent (tests) is not offered; without the kinds an item is just an item. */
export interface CarriedItemOptions extends Partial<ItemKinds> {
  /** Arms the canvas crosshair: the next tap in the world picks the target. */
  armUseWith?: (from: ThingRef) => void;
  useOnSelf?: (from: ThingRef) => void;
  /** Arms a trade offer; the next world creature tap chooses the partner. */
  armTrade?: (from: ThingRef) => void;
  /** Takes the tapped item for a player who was chosen for a trade before; false when nobody was: then its menu opens. */
  offerItem?: (from: ThingRef) => boolean;
  /** Whether the .dat marks an item id Rotatable. */
  isRotatable?: (itemId: number) => boolean;
  /** Whether several lie on one pile. */
  isStackable?: (itemId: number) => boolean;
}

/** Where the item lies, which decides what else can be done with it. */
export interface CarriedPlace {
  /** Sends a move when its turn comes, from where the thing lies then. Without it the move goes at once. */
  move?(send: SendMove): void;
  /** The label of the move into the worn backpack, or null where it already is. */
  toBackpack: string | null;
  /** The number of the window a bag opens in, asked for only when the player opens it. */
  windowId(): number | null;
  /** Whether something is worn in a slot; absent for what is worn already. */
  isWorn?(slot: number): boolean;
  /** The tile under the player, read when Drop is selected. */
  playerPosition?(): WirePosition;
  /** The open bags it can go to, asked for when the menu opens. `here`: it lies in this one. `open`: its window is still that bag's. */
  bags?(): readonly { id: number; name: string; here: boolean; open(): boolean }[];
  /** Shows a second menu in the place of this one. */
  show?(menu: CarriedMenu): void;
}
export type CarriedMenu = Pick<ActionSheetOptions, 'title' | 'actions' | 'amount'>;

/** How many pieces a move takes: a vial has a number too, for what it holds. */
export const piecesOf = ({ isStackable }: Pick<CarriedItemOptions, 'isStackable'>, id: number, count: number | undefined): number =>
  isStackable?.(id) === false ? 1 : Math.max(1, count ?? 1);

/** Puts it into the worn backpack: a move to its slot goes inside. */
export function takeIntoBackpack(client: GameClient, { position, thingId, stackPos }: ThingRef, count: number): boolean {
  return sendOf(client)(client.getProtocol().actions.buildMoveThing(position, thingId, stackPos, inventorySlotPosition(PLAYER_BACKPACK_SLOT), count));
}

function sendOf(client: GameClient): (packet: Parameters<GameClient['send']>[0]) => boolean {
  return packet => {
    try { return client.send(packet) !== false; } catch (e) {
      debugConsole?.warn('[jamera] carried item send failed:', e instanceof Error ? e.message : e);
      return false;
    }
  };
}

/** Null from `windowId`: there is nothing to ask the server for. */
export function openCarried(client: GameClient, from: ThingRef, windowId: () => number | null): void {
  const id = windowId();
  if (id !== null) sendOf(client)(client.getProtocol().actions.buildUseItem(from.position, from.thingId, from.stackPos, id));
}

/** What the right mouse button does, as in Tibia: a bag opens, and what needs a target asks for one, a potion too. */
export function useCarried(client: GameClient, opts: CarriedItemOptions, from: ThingRef, count: number, windowId: () => number | null): void {
  const { actions } = client.getProtocol(), { position, thingId: id, stackPos } = from;
  if (opts.isContainer?.(id)) openCarried(client, from, windowId);
  else if (actions.useOnItself?.(id, count)) sendOf(client)(actions.buildUseItemWith(position, id, stackPos, position, id, stackPos));
  else if (opts.needsTarget?.(id) && opts.armUseWith) opts.armUseWith(from);
  else openCarried(client, from, () => 0);
}

export function lookAtCarried(client: GameClient, { position, thingId, stackPos }: ThingRef): void {
  sendOf(client)(client.getProtocol().actions.buildLookAt(position, thingId, stackPos));
}

/** The menu of one item in a bag or on the player, for mouse and touch: what is done most often comes first. */
export function carriedItemMenu(
  client: GameClient, opts: CarriedItemOptions, from: ThingRef, count: number, place: CarriedPlace,
): CarriedMenu {
  const { actions } = client.getProtocol();
  const { position, thingId: id, stackPos } = from;
  const { armUseWith, useOnSelf, armTrade } = opts;
  const { isWorn, playerPosition } = place;
  const kinds: ItemKinds = {
    isContainer: () => false, needsTarget: () => false, useVerb: () => null, wornIn: () => null, nameOf: () => null, ...opts,
  };
  const send = sendOf(client);
  const pieces = piecesOf(opts, id, count);
  const move = place.move ?? (sendNow => { sendNow(from); });
  /** `to` is asked when the move goes out; null: that place is gone. */
  const moveTo = (to: () => WirePosition | null, amount = pieces) => move(now => {
    const there = to();
    return there !== null && send(actions.buildMoveThing(now.position, now.thingId, now.stackPos, there, amount));
  });
  const intoBag = (bag: { id: number; open(): boolean }) => () => bag.open() ? containerSlotPosition(bag.id, ANY_SLOT) : null;

  const run = {
    use: () => openCarried(client, from, kinds.isContainer(id) ? place.windowId : () => 0),
    itself: () => send(actions.buildUseItemWith(position, id, stackPos, position, id, stackPos)),
    self: useOnSelf && (() => useOnSelf(from)),
    with: armUseWith && (() => armUseWith(from)),
  };
  const uses: ActionSheetAction[] = [], rare: ActionSheetAction[] = [];
  for (const { label, how } of itemUses(kinds, id, actions.useOnItself?.(id, count) ?? null)) {
    const onSelect = run[how];
    // Everything carried can be used on something, but only for some items is that what they are for.
    if (onSelect) (how === 'with' && !kinds.needsTarget(id) ? rare : uses).push({ label, onSelect });
  }

  const list = uses;
  // Asked again when chosen: a quiver taken off meanwhile takes no arrows.
  const wornNow = () => isWorn ? wearSlot(kinds, id, isWorn) : null;
  if (wornNow() !== null) list.push({ label: 'Wear', onSelect: () => {
    moveTo(() => {
      const slot = wornNow();
      return slot === null ? null : inventorySlotPosition(slot);
    });
  } });
  const bags = place.bags?.() ?? [];
  const toBags = (amount: () => number): ActionSheetAction[] => bags.filter(bag => !bag.here).map(bag =>
    ({ label: 'Move to ' + bag.name, onSelect: () => moveTo(intoBag(bag), amount()) }));
  const toBackpack = (amount: () => number): ActionSheetAction[] =>
    place.toBackpack === null ? [] : [{ label: place.toBackpack, onSelect: () => moveTo(() => inventorySlotPosition(PLAYER_BACKPACK_SLOT), amount()) }];
  list.push(...toBackpack(() => pieces), ...toBags(() => pieces), ...rare);
  if (playerPosition) list.push({ label: 'Drop', onSelect: () => moveTo(playerPosition) });
  const { show } = place;
  if (show && count > 1 && opts.isStackable?.(id)) list.push({ label: 'Only a part…', onSelect: () => {
    let amount = Math.floor(count / 2);
    const here = bags.find(bag => bag.here);
    show({
      title: itemTitle(kinds, id), amount: { value: amount, max: count - 1, changed: value => { amount = value; } },
      actions: [
        ...toBackpack(() => amount), ...toBags(() => amount),
        ...here ? [{ label: 'A pile of its own, here', onSelect: () => moveTo(intoBag(here), amount) }] : [],
        ...playerPosition ? [{ label: 'Drop', onSelect: () => moveTo(playerPosition, amount) }] : [],
      ],
    });
  } });
  if (armTrade) list.push({ label: 'Trade with…', onSelect: () => armTrade(from) });
  if (opts.isRotatable?.(id)) list.push({ label: 'Rotate', onSelect: () => send(actions.buildRotateItem(position, id, stackPos)) });
  // The "You see …" answer stands in the middle of the game.
  list.push({ label: 'Look', onSelect: () => send(actions.buildLookAt(position, id, stackPos)) });
  return { title: itemTitle(kinds, id), actions: list };
}
