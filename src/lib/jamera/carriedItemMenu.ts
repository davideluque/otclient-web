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
}

/** Where the item lies, which decides what else can be done with it. */
export interface CarriedPlace {
  /** Sends a move when its turn comes, from where the thing lies then. Without it the move goes at once. */
  move?(send: SendMove): void;
  /** The same for a use of it, also one that then waits for a target. */
  use?(run: (from: ThingRef) => void): void;
  /** The label of the move into the worn backpack, or null where it already is. */
  toBackpack: string | null;
  /** The number of the window a bag opens in, asked for only when the player opens it. */
  windowId(): number | null;
  /** Whether something is worn in a slot; absent for what is worn already. */
  isWorn?(slot: number): boolean;
  /** The tile under the player, read when the thing goes: a Drop that had to wait lands where they stand then. */
  playerPosition?(): WirePosition;
  /** The open bags it can go to, asked for when the menu opens. `here`: it lies in this one. `open`: its window is still that bag's. */
  bags?(): readonly { id: number; name: string; here: boolean; open(): boolean }[];
  /** Shows a second menu in the place of this one. */
  show?(menu: CarriedMenu): void;
  /** Where it lies now, while its menu is open. */
  now?(): ThingRef | null;
}
export type CarriedMenu = Pick<ActionSheetOptions, 'title' | 'actions' | 'amount'>;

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

/**
 * The menu of one item in a bag or on the player, for mouse and touch: what is done most often comes first.
 * `count`: how many of it there are, never the kind of fluid (itemAmount).
 */
export function carriedItemMenu(
  client: GameClient, opts: CarriedItemOptions, from: ThingRef, count: number, place: CarriedPlace,
): CarriedMenu {
  const { actions } = client.getProtocol();
  const { thingId: id } = from;
  const { armUseWith, useOnSelf, armTrade } = opts;
  const { isWorn, playerPosition } = place;
  const kinds: ItemKinds = {
    isContainer: () => false, needsTarget: () => false, useVerb: () => null, wornIn: () => null, nameOf: () => null, ...opts,
  };
  const send = sendOf(client);
  const move = place.move ?? (sendNow => { sendNow(from); }), use = place.use ?? (run => { run(from); });
  /** `to` is asked when the move goes out; null: that place is gone. */
  const moveTo = (to: () => WirePosition | null, amount = count) => move(now => {
    const there = to();
    return there !== null && send(actions.buildMoveThing(now.position, now.thingId, now.stackPos, there, amount));
  });
  const intoBag = (bag: { id: number; open(): boolean }) => () => bag.open() ? containerSlotPosition(bag.id, ANY_SLOT) : null;

  const run = {
    use: () => use(now => openCarried(client, now, kinds.isContainer(id) ? place.windowId : () => 0)),
    itself: () => use(now => { send(actions.buildUseItemWith(now.position, id, now.stackPos, now.position, id, now.stackPos)); }),
    self: useOnSelf && (() => use(useOnSelf)),
    with: armUseWith && (() => use(armUseWith)),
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
  list.push(...toBackpack(() => count), ...toBags(() => count), ...rare);
  if (playerPosition) list.push({ label: 'Drop', onSelect: () => moveTo(playerPosition) });
  const { show } = place;
  if (show && count > 1) list.push({ label: 'Only a part…', onSelect: () => {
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
  if (armTrade) list.push({ label: 'Trade with…', onSelect: () => use(armTrade) });
  if (opts.isRotatable?.(id)) list.push({ label: 'Rotate', onSelect: () => use(now => { send(actions.buildRotateItem(now.position, id, now.stackPos)); }) });
  // The "You see …" answer stands in the middle of the game.
  list.push({ label: 'Look', onSelect: () => { const now = place.now?.() ?? from; send(actions.buildLookAt(now.position, id, now.stackPos)); } });
  return { title: itemTitle(kinds, id), actions: list };
}
