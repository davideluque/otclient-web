import type { ActionSheetAction, ActionSheetOptions } from '../actionSheet';
import { debugConsole } from '../debugConsole';
import { itemTitle, itemUses, wearSlot, type ItemKinds } from '../items/itemVerb';
import type { GameClient } from '../net/common/GameClient';
import { itemAmount } from '../items/itemAmount';
import { hotkeyAction } from '../items/hotkeyItems';
import type { MapTileItem, WirePosition } from '../net/common/types';
import { ANY_SLOT, containerSlotPosition, inventorySlotPosition, PLAYER_BACKPACK_SLOT } from '../net/common/virtualPosition';
import type { ThingRef } from './interactions';
import type { SendMove } from './itemMoves';
import type { Press } from '../ui/holdPress';
import { deedOf, type MousePress } from '../ui/mouseRules';

/** What the menu needs from the game. What is absent (tests) is not offered; without the kinds an item is just an item. */
export interface CarriedItemOptions extends Partial<ItemKinds> {
  /** Arms the canvas crosshair: the next tap in the world picks the target. */
  armUseWith?: (from: ThingRef) => void;
  useOnSelf?: (from: ThingRef) => void;
  /** Arms a trade offer; the next world creature tap chooses the partner. */
  armTrade?: (from: ThingRef) => void;
  /** Takes the tapped item for a player who was chosen for a trade before; false when nobody was: then its menu opens. */
  offerItem?: (from: ThingRef) => boolean;
  /** Whether something waits for a target: then a tap takes nothing, the target could be meant. */
  isAiming?: () => boolean;
  /** What waited for a target waits no longer. */
  cancelAim?: () => void;
  /** The pointer has one button, as on a TV: a click does what a tap does, and holding it opens the menu. */
  oneButton?: boolean;
  /** A torch or a lamp, which Use lights and puts out. */
  isLight?: (itemId: number) => boolean;
  /** Whether the .dat marks an item id Rotatable. */
  isRotatable?: (itemId: number) => boolean;
}

/** Where the item lies, which decides what else can be done with it. */
export interface CarriedPlace {
  /** The original item, including what a vial holds. */
  item?: Readonly<MapTileItem>;
  /** Sends a move when its turn comes, from where the thing lies then. Without it the move goes at once. */
  move?(send: SendMove): void;
  /** The same for a use of it, also one that then waits for a target. */
  use?(run: (from: ThingRef) => void): void;
  /** The label of the move into the worn backpack, or null where it already is. */
  toBackpack: string | null;
  /** The number of the window a bag opens in, asked for only when the player opens it. */
  windowId(): number | null;
  /** The number of a window of its own for it; absent where a bag opens in one anyway. */
  newWindowId?(): number | null;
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
/** `use`, and `window` for a bag: what one click does at once, null where that is not certain: then the menu opens. */
export interface ItemAnswers {
  menu: CarriedMenu; look(): void; use: (() => void) | null; window: (() => void) | null;
  primary(): void;
  moveTo(to: () => WirePosition | null): void;
}

/** Puts it into the worn backpack: a move to its slot goes inside. */
export function takeIntoBackpack(client: GameClient, { position, thingId, stackPos }: ThingRef, count: number): boolean {
  return sendOf(client)(client.getProtocol().actions.buildMoveThing(position, thingId, stackPos, inventorySlotPosition(PLAYER_BACKPACK_SLOT), count));
}

function sendOf(client: GameClient, fromPlayer = true): (packet: Parameters<GameClient['send']>[0]) => boolean {
  return packet => {
    try { return client.send(packet, fromPlayer) !== false; } catch (e) {
      debugConsole?.warn('[jamera] carried item send failed:', e instanceof Error ? e.message : e);
      return false;
    }
  };
}

/** Null from `windowId`: there is nothing to ask the server for. */
export function openCarried(client: GameClient, from: ThingRef, windowId: () => number | null, fromPlayer = true): boolean {
  const id = windowId();
  return id !== null && sendOf(client, fromPlayer)(client.getProtocol().actions.buildUseItem(from.position, from.thingId, from.stackPos, id));
}

/**
 * The menu of one item in a bag or on the player, for mouse and touch: what is done most often comes first.
 * `count`: how many of it there are, never the kind of fluid (itemAmount).
 */
export function carriedItemMenu(
  client: GameClient, opts: CarriedItemOptions, from: ThingRef, count: number, place: CarriedPlace,
): ItemAnswers {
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
    use: () => use(now => {
      if (openCarried(client, now, kinds.isContainer(id) ? place.windowId : () => 0)) kinds.onItemUse?.(id);
    }),
    itself: () => use(now => { send(actions.buildUseItemWith(now.position, id, now.stackPos, now.position, id, now.stackPos)); }),
    self: useOnSelf && (() => use(useOnSelf)),
    with: armUseWith && (() => use(armUseWith)),
  };
  const uses: ActionSheetAction[] = [], rare: ActionSheetAction[] = [];
  const itself = actions.useOnItself?.(id, place.item ? itemAmount(place.item) : count) ?? null;
  for (const { label, how } of itemUses(kinds, id, itself)) {
    const onSelect = run[how];
    // Everything carried can be used on something, but only for some items is that what they are for.
    if (onSelect) (how === 'with' && !kinds.needsTarget(id) ? rare : uses).push({ label, onSelect });
  }

  const hotkey = place.item && hotkeyAction(place.item);
  if (hotkey) uses.push(hotkey);
  const list = uses, { newWindowId } = place;
  const inNewWindow = kinds.isContainer(id) ? newWindowId ? () => use(now => openCarried(client, now, newWindowId)) : run.use : null;
  if (inNewWindow && newWindowId) list.push({ label: 'Open in new window', onSelect: inNewWindow, deed: 'window' });
  // Asked again when chosen: a quiver taken off meanwhile takes no arrows.
  const wornNow = () => isWorn ? wearSlot(kinds, id, isWorn) : null;
  const wear = () => moveTo(() => {
    const slot = wornNow();
    return slot === null ? null : inventorySlotPosition(slot);
  });
  if (wornNow() !== null) list.push({ label: 'Wear', onSelect: wear });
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
  const loot = opts.lootAction?.(id);
  if (loot) list.push(loot);
  // The "You see …" answer stands in the middle of the game.
  const look = () => { const now = place.now?.() ?? from; send(actions.buildLookAt(now.position, id, now.stackPos)); };
  list.push({ label: 'Look', onSelect: look, deed: 'look' });
  // A target is always asked for, for a potion too, as in Tibia. What fills a backpack with coins is only in the menu.
  const certain = itself ? itself.label && itself.plain ? run.itself : null
    : kinds.isContainer(id) ? run.use : opts.isLight?.(id) ? run.use : kinds.needsTarget(id) ? run.with : kinds.useVerb(id) ? run.use : null;
  // The inventory page has a separate Use button, like Cross on the controller.
  const primary = () => {
    if (kinds.isContainer(id)) run.use();
    else if (itself) { if (itself.plain) run.itself(); }
    else if (kinds.needsTarget(id)) run.with?.();
    else if (!isWorn) moveTo(() => inventorySlotPosition(PLAYER_BACKPACK_SLOT));
    else if (wornNow() !== null) wear();
    else run.use();
  };
  return { menu: { title: itemTitle(kinds, id), actions: list }, look, use: certain ?? null, window: inNewWindow, primary, moveTo };
}

/**
 * Whether a tap or a plain left click uses the thing at once. Otherwise it opens the menu. A tap, and a pointer with one button,
 * only opens bags: nobody shall eat, drink or aim something by accident.
 */
export const pressUses = (opts: CarriedItemOptions, { use }: ItemAnswers, itemId: number, press: Press | null): boolean =>
  use !== null && !opts.isAiming?.() && (press?.by === 'mouse' && !opts.oneButton ? deedOf('left', 'thing') === 'use' : opts.isContainer?.(itemId) === true);

/**
 * The mouse on a carried thing, as in the world (interactions.ts): what waits for a target comes first, the right button calls it off.
 * `tap`: what the plain left button does. `show`: opens the menu.
 */
export function mouseOnItem(
  press: MousePress, event: MouseEvent, opts: CarriedItemOptions, { use, look, window }: ItemAnswers, tap: () => void, show: () => void,
): void {
  const deed = deedOf(press, 'thing');
  if (deed === 'attack') return; // Creatures only.
  if (opts.isAiming?.()) {
    if (event.button === 2 || press === 'shift' && !event.shiftKey) opts.cancelAim?.(); else tap();
  } else if (deed === 'look') look();
  else if (deed === 'use' && use) use();
  else if (deed === 'window' && window) window();
  else show();
}
