import { getPlayArea } from './viewport';
import { debugConsole } from '../debugConsole';
import type { Application } from 'pixi.js';
import type { GameClient } from '../net/common/GameClient';
import type { MapTile, MapTileItem, WalkDirection, WirePosition } from '../net/common/types';
import type { GameWorld } from '../GameWorld';
import { DatAttr, type ThingType } from '../dat';
import { isFurniture } from '../items/furniture';
import { bindPush, grabCreature, pushPosition, sameTile, type Push } from './push';
import { findWalkRoute } from './autowalk';
import { TILE_SIZE } from '../../constants';
import { screenToWorldPoint, screenToWorldTile, toCanvasSpace, floorChangeTileAtPointer, pictureCovers } from './screenSpace';
import { ensureDragStyles, ensureHintStyles, showTapFeedback } from './tapFeedback';
import { loadTapToWalk } from './interactionPreferences';
import type { ObjectRoles } from './objectRoles';
import type { ActionSheetHandle } from '../actionSheet';
import type { TileMenuPress } from './tileMenu';
import type { CarriedThing } from './carriedThings';
import type { ItemPlace } from './itemMoves';
import type { MouseNote } from './mouseNotes';
import { afterHold, longEnough } from '../ui/holdPress';
import { onMousePress } from '../ui/mousePress';
import { classicControls, deedOf, deedOfTap, type Deed, type MousePress, type Pressed } from '../ui/mouseRules';

/**
 * World-interaction input on the game canvas:
 *
 * What a click, a click with a key and a tap do stands in one table: ui/mouseRules.ts (#1127).
 *
 *  - MENU: right click with the mouse, long-press (~500ms without moving) on
 *    touch: everything the tile offers (tileMenu.ts), through `onMenu`.
 *  - LOOK (0x8C): Shift + click or both buttons, else from the menu. The
 *    server's "You see ..." answer arrives as a 0xB4 text message, which
 *    the chat binding already routes into the default channel — signs read
 *    themselves.
 *  - USE (0x82): click / tap. Rope spots, sewer grates,
 *    doors, levers. (Stairs and holes don't need this — walking onto
 *    them floor-changes server-side already.)
 *
 * Targeting: look resolves the top thing of the tapped tile, while use
 * resolves the top item. The server resolves the thing by position+stackpos,
 * and that stackpos indexes the full wire-ordered tile.things array
 * (including creatures).
 *
 * USE WITH (0x83): armed from an action sheet (armUseWith). While armed
 * the next tap/click resolves the tapped tile's top thing as the target
 * and sends UseItemEx instead of walking/looking/using; a long-press,
 * a right-click, the hint's ✕, or cancelUseWith disarms without sending.
 * A trade offer, Move and Push wait for their target in the same way.
 */
/** Something on the ground; `item` is the same object for as long as the server leaves it alone. */
export type TileThing = ThingRef & { item: Readonly<MapTileItem> };
export type FloorItem = TileThing & { count: number; canPickUp: boolean };
export type FloorThing = FloorItem | Push;
/** A container on the ground. */
export type OpenableThing = TileThing;

type AimEnd = (cancelled: boolean) => void;

export interface InteractionsHandle {
  describeTile(position: WirePosition): TileActions;
  /** The certain result of using this item, or null when Use is unknown. */
  useVerbOf(itemId: number): UseVerb | null;
  /** Use a reachable container or tap-useable item, or a carried rope on a rope spot; never start a walk. With `only`, nothing but that very item. */
  useTile(position: WirePosition, onContainer?: (id:number,itemId:number) => void, only?: Readonly<MapTileItem>): boolean;
  useAnswered(cannotUse: boolean): boolean;
  /** Open the reachable container or body on a tile, also when Use climbs there. */
  openTile(position: WirePosition, onContainer: (id:number,itemId:number) => void): boolean;
  /** The bodies, bags and chests on a tile that Use can open, the newest first. */
  containersOn(position: WirePosition): OpenableThing[];
  /** Opens exactly this one, also under others; nothing when it is gone or out of reach. */
  openThing(thing: OpenableThing, onContainer: (id:number,itemId:number) => void, source?: 'automatic'): boolean;
  lookAtTile(position: WirePosition, only?: Readonly<MapTileItem>): boolean;
  /** Looks at this creature, wherever it stands now; false when the server would describe another one. */
  lookAtCreature(creatureId: number): boolean;
  /** Looks at the player, also with something lying on the same tile. */
  lookAtSelf(): boolean;
  /** Hands a whole route to the server, which walks it. */
  walkRoute(route: WalkDirection[]): void;
<<<<<<< HEAD
  /** The top loose item, normally only in reach. The server can walk to a field. */
  floorItem(position: WirePosition, distant?: boolean): FloorItem | null;
  browseField?(position: WirePosition): boolean;
=======
  readonly pushes: ReturnType<typeof bindPush>;
  armPush(from: Push): void;
  canThrowTo(destination: WirePosition): boolean;
  /** The top movable item, including things too large to pick up. */
  floorItem(position: WirePosition): FloorItem | null;
>>>>>>> origin/reconnect-fight-bags
  /** Moves what floorItem gave, if it is still the top item there. */
  moveFloorItem(item: FloorItem, destination: WirePosition): boolean;
  /** 0x85 — rotate the tile's top item; only when the .dat marks it Rotatable. */
  rotateTile(position: WirePosition, only?: Readonly<MapTileItem>): boolean;
  /** Consume an armed use-with, even when the target disappeared. */
  useWithTile(position: WirePosition): boolean;
  useWithCreature(creatureId: number): boolean;
  /** True while crosshair use-with is waiting for a target. */
  readonly useWithArmed: boolean;
  /** The item id that waits for a target, or null. */
  readonly useWithItem: number | null;
  /**
   * Battle list choice while use-with is armed: apply the item to that
   * creature (0x84 for monsters, the tile path for players, which the
   * server refuses on 0x84). Always disarms; callers check useWithArmed first.
   */
  useWithBattleTarget(creatureId: number): boolean;
  /** Arm crosshair mode: the next canvas tap uses `from` on the tapped thing. */
  armUseWith(from: ThingRef, end?: AimEnd): void;
  armTileUseWith(position: WirePosition, only?: Readonly<MapTileItem>): boolean;
  /** Disarm crosshair mode without sending anything. */
  cancelUseWith(): void;
  /** Arm trade mode: the next creature tap offers `from` to that player. */
  armTrade(from: ThingRef, end?: AimEnd): void;
  armDrop(from: ThingRef, put: (to: WirePosition) => void, end: AimEnd): void;
  cancelTrade(): void;
  /** The other way round: the player is chosen, and the next carried item that is picked goes to them, while `choosing` says that one can be picked. */
  armPartner(playerId: number, name: string, choosing?: () => boolean): void;
  /** Offers a carried item to the player chosen before; false when nobody is. */
  offerItem(from: ThingRef): boolean;
  /** Arm move mode: the next canvas tap says where the thing on the floor goes. */
  armMove(item: FloorItem): void;
  /** The tile in the game under the mouse, or null in the black, beside the game and over a window. */
  tileUnder(event: MouseEvent, includeEmpty?: boolean): WirePosition | null;
  /** The thing there that the mouse can drag away (itemDrag.ts); null while something waits for a target. */
  floorItemUnder(event: MouseEvent): FloorThing | null;
  /** Where such a thing lies, for as long as it is the same one and nothing lies on it. */
  placeOnFloor(item: FloorItem): ItemPlace;
  /** Marks the tile under the mouse as where something goes, or no tile. */
  markTile(event: MouseEvent | null): void;
  /** Whether something waits for a target. */
  readonly isArmed: boolean;
  /** Nothing waits for a target any more, whatever it was. */
  cancelArmed(): void;
  /** Says that what a menu or an aim was opened for is gone, covered or out of reach. */
  tooLate(): void;
  destroy(): void;
}

/** What a Use on the tile certainly does, from the object the server picks. */
export type UseVerb = 'Open' | 'Close' | 'Climb' | 'Use' | 'Read' | 'Eat';

export interface TileActions {
  inReach: boolean;
  sceneryPrompt?: boolean;
  walkOnTransition?: string;
  /** Use has a target (certain or a guess); 'open' for containers. */
  use: 'open' | 'use' | null;
  /** That container is part of the room, like a depot locker: open it, but do not empty it in one go. */
  furniture?: boolean;
  /** Whether the use target itself can move, even when other items share the tile. */
  moveableUse?: boolean;
  /** The certain result of Use, or null when Use is absent or only a guess. */
  useVerb?: UseVerb | null;
  /** The server's Use target, so a press can check it is still the same thing. */
  useTarget?: { thingId: number; stackPos: number } | null;
  /** A container or body lying on the ladder or rope spot that Use climbs. */
  body?: { thingId: number; stackPos: number } | null;
  /** The thing Look describes is a sign, blackboard or other distance-readable. */
  readable?: boolean;
  /** A rope leads up from here, whether one is carried or not. */
  ropeSpot?: boolean;
  /** That readable thing, so a press can check it is still the same sign. */
  lookTarget?: { thingId: number; stackPos: number } | null;
  /** False when the client has no copy of the tile yet (absent = loaded). */
  loaded?: boolean;
  canMove?: boolean;
  canPickUp: boolean;
  /** The top loose item can be different from the one Use lands on. */
  pickupTarget?: FloorItem | null;
  canUseWith: boolean;
  canLook: boolean;
  /** The top item is Rotatable in the .dat (absent = false). */
  canRotate?: boolean;
  /** The very objects these actions are about. One stays the same object while only its place changes, so a menu can tell it from another of its kind. */
  items?: { use?: Readonly<MapTileItem>; useWith?: Readonly<MapTileItem>; rotate?: Readonly<MapTileItem>; look?: Readonly<MapTileItem> };
  creatureId: number | null;
}

/** A thing addressed the way the wire wants: position + sprite id + stackpos. */
export interface ThingRef {
  readonly position: WirePosition;
  readonly thingId: number;
  readonly stackPos: number;
}

export interface InteractionsOptions {
  onItemUse?(itemId: number, at: WirePosition): void;
  onRope?(at: WirePosition): void;
  /**
   * Window id to put in 0x82's trailing index byte — the server opens a
   * used container under exactly this id (actions.cpp), so without it a
   * second container replaces the first window. Wired to
   * ContainerManager.nextFreeId for .dat Container items; absent (tests,
   * pre-container mounts, non-container uses) the packet uses window 0.
   */
  nextContainerId?: (target: ThingRef, exclusive: boolean) => number | null;
  /** A thing of this kind is on its way from the floor to the player. */
  onTookOffFloor?: (itemId: number, tile: WirePosition) => void;
  /**
   * Client ids of floor-changing items (from the OTB) — stairs/holes
   * flag NotWalkable in the .dat, so without this set tap-to-walk can't
   * target them and going up/down by tap silently does nothing.
   */
  floorChangeIds?: Set<number>;
  sceneryIds?: Set<number>;
  walkOnTransitions?: ReadonlyMap<number, string>;
  /** OTB Useable ids: containers/corpses, doors and levers. DAT metadata
   *  fills gaps in old OTB files for ladders, switches and fixed objects. */
  useableIds?: Set<number>;
  /** OTB Moveable ids, also used when an item has no DAT entry. */
  moveableIds?: Set<number>;
  /** Food, scripted scenery and readables (objectRoles.ts). */
  objectRoles?: ObjectRoles;
  /** Live preference adapter. Defaults to the persisted mobile setting. */
  tapToWalk?: () => boolean;
  /** A tapped or clicked tile starts a walk of its own. */
  onTapWalk?: () => void;
  /** Give a valid player-requested route priority over server chase. */
  onManualRoute?: () => void;
  /** Attacks a tapped or clicked monster, or a clicked player, through the combat binding. Never called for an NPC. */
  onCreatureTap?: (creatureId: number) => void;
  /** All carried things the client knows now, to notice when an armed one moves or goes. */
  carried?: () => CarriedThing[];
  /** Opens the menu of a player who was tapped. */
  onPerson?: (creatureId: number, press: TileMenuPress) => ActionSheetHandle | null;
  /** An NPC was tapped or clicked. */
  onTalk?: (creatureId: number) => void;
  /** With the classic controls, the left mouse button was pressed on something that only the right one uses. */
  onMouseNote?: (note: MouseNote) => boolean;
  /** A left click leads nowhere. */
  onNoWay?: () => void;
  /** The server walks the player to something they used from afar: what is left of a route of their own is void. */
  onServerWalk?: () => void;
  /** The pointer of a TV has one button only: its click does what a finger's tap does. */
  oneButton?: boolean;
  /** A thing from the floor was let go over something else than the world, perhaps a bag. */
  onDropBeside?: (item: FloorItem, event: PointerEvent) => void;
  /** Opens the menu of a tile: a finger was held on it, or the mouse asked for it (mouseRules.ts). */
  onMenu?: (position: WirePosition, press: TileMenuPress) => ActionSheetHandle | null;
  /** What was chosen in a menu, or waited for a target, is no longer possible. */
  onTooLate?: () => void;
  onCannotThrow?: () => void;
  /** An item is being used on something now. It may be the last of its pile, and then the others move up. */
  onUseWith?: () => void;
  /** Id of the creature drawn at a world point, which may be off its server tile. */
  creatureDrawnAt?: (x: number, y: number) => number | null;
  /**
   * Fires right after a 0x64 route leaves, with the route directions —
   * the pre-walk prediction chain animates the route from the send
   * instant (the server sends no per-step packets to hook instead).
   */
  onRouteSent?: (route: WalkDirection[]) => void;
  /** The tile the server has reached by now, ahead of the confirmed one while walking: a new way starts there. */
  serverTile?: () => { x: number; y: number } | null;
  /**
   * The self position the camera is currently rendering (predicted or
   * playout), when it differs from the confirmed world.playerX/Y — tap
   * hit-testing decodes against it. Null/undefined falls back to the
   * confirmed position.
   */
  getSelfRenderPos?: () => { x: number; y: number } | null;
}

/** How often what waits for a target is looked after. */
const ARMED_CHECK_MS = 100;
/** Matches the controller's double-press window (worldControls.ts). */
const EAT_COOLDOWN_MS = 600;
const MOVE_TOLERANCE_PX = 12;
/** How long after a touch tap a (legacy, pointerType-less) synthesized
 *  click is still attributed to that tap and dropped. */
const SYNTHESIZED_CLICK_MS = 500;

/** Is this creature still there to do something with? The world also keeps the dead and those out of view for a moment. */
export function inSight(world: GameWorld, id: number): boolean {
  const creature = world.getCreature(id);
  return !!creature && creature.z === world.playerZ && creature.health > 0 && world.canSee(creature);
}

export function bindInteractions(
  client: GameClient,
  world: GameWorld,
  app: Application,
  // Tap-to-walk needs the .dat walkability flags; without them taps
  // only look/use (tests and pre-asset mounts pass undefined).
  datIndex?: Map<number, ThingType>,
  opts: InteractionsOptions = {},
): InteractionsHandle {
  const canvas = app.canvas as HTMLCanvasElement;
  const protocol = client.getProtocol();

  function inPlayArea(event: MouseEvent): boolean {
    const { x, y } = toCanvasSpace(canvas, app.screen, event.clientX, event.clientY);
    const area = getPlayArea(app);
    return x >= area.x && x < area.x + area.width && y >= area.y && y < area.y + area.height;
  }

  function worldTileAtPointer(clientX: number, clientY: number, camera = opts.getSelfRenderPos?.()): WirePosition {
    const canvasPoint = toCanvasSpace(canvas, app.screen, clientX, clientY);
    return screenToWorldTile(app, world, canvasPoint.x, canvasPoint.y, camera);
  }

  function topStackThingAtTile(position: WirePosition): ThingRef | null {
    const tile = world.getTile(position.x, position.y, position.z);
    if (!tile || tile.things.length === 0) return null;

    const stackPos = tile.things.length - 1;
    const thing = tile.things[stackPos];
    // stackPos is the resolver the server actually uses for look; the
    // thingId is an advisory sprite/clientId that 7.6 LookAt ignores
    // (the server returns getTopThing()). For a creature there is no
    // sprite id, so the runtime id is sent purely as a placeholder — it
    // is never validated, and is masked to U16 since a 32-bit creature id
    // would not round-trip the field.
    return {
      position,
      thingId: thing.kind === 'item' ? thing.item.id : (thing.creature.id & 0xffff),
      stackPos,
    };
  }

  /** What an item is used on: the newest loose item, else a creature, else the last of what is fixed there. Servers go by the place. */
  function useWithTarget(position: WirePosition): ThingRef | null {
    const tile = world.getTile(position.x, position.y, position.z);
    const stackPos = tile ? world.topDownItemStackPos(tile) : null;
    const thing = stackPos === null ? undefined : tile!.things[stackPos];
    return thing?.kind === 'item' ? { position, thingId: thing.item.id, stackPos: stackPos! } : topStackThingAtTile(position);
  }

  /**
   * The item that lies on top: the newest of those lying loose, which the server lists first,
   * else the last of what is fixed there.
   */
  function topStackItemAtTile(
    position: WirePosition,
    accept?: (itemId: number) => boolean,
  ): ThingRef | null {
    const things = world.getTile(position.x, position.y, position.z)?.things ?? [];
    let fixed: ThingRef | null = null;
    for (const [stackPos, thing] of things.entries()) {
      if (thing.kind !== 'item' || accept && !accept(thing.item.id)) continue;
      const found = { position, thingId: thing.item.id, stackPos };
      if (orderOf(thing.item.id) >= 4) return found;
      fixed = found;
    }
    return fixed;
  }

  /** The newest loose thing there: servers move only that one, whatever place is sent. Null when it cannot be moved. */
  function floorItem(position: WirePosition): FloorItem | null {
    if (position.z !== world.playerZ || !world.canSee(position)) return null;
    const tile = world.getTile(position.x, position.y, position.z);
    if (!tile) return null;
    for (const [stackPos, thing] of tile.things.entries()) {
      if (thing.kind !== 'item') continue;
      const { item } = thing, attrs = datIndex?.get(item.id)?.attrs;
      if (orderOf(item.id) < 4) continue;
      if (attrs ? attrs.has(DatAttr.NotMoveable) : !opts.moveableIds?.has(item.id)) return null;
      // A vial's number says what it holds.
      const count = attrs?.has(DatAttr.FluidContainer) ? 1 : Math.max(1, item.count ?? 1);
      return { position, thingId: item.id, stackPos, count, item, canPickUp: !!attrs?.has(DatAttr.Pickupable) };
    }
    return null;
  }

  function floorThing(position: WirePosition, id = topCreatureAtTile(position)): FloorThing | null {
    const item = floorItem(position);
    if (item) return item;
    const creature = id === null ? null : grabCreature(world, id);
    return creature && sameTile(creature.position, position) ? creature : null;
  }

  function isContainerItem(id: number): boolean {
    return datIndex?.get(id)?.attrs.has(DatAttr.Container) ?? false;
  }

  function send(packet: Parameters<GameClient['send']>[0]): boolean {
    try {
      return client.send(packet) !== false;
    } catch (e) {
      debugConsole?.warn('[jamera] interaction send failed:', e instanceof Error ? e.message : e);
      return false;
    }
  }

  function itemAt(position: WirePosition, stackPos: number | null | undefined): TileThing | null {
    const thing = stackPos === null || stackPos === undefined ? undefined : world.getTile(position.x, position.y, position.z)?.things[stackPos];
    return thing?.kind === 'item' ? { position, thingId: thing.item.id, stackPos: stackPos!, item: thing.item } : null;
  }

  /** The newest item, which lies on top; else the last of what is fixed there. */
  function rotatableTopItem(position: WirePosition): TileThing | null {
    const tile = world.getTile(position.x, position.y, position.z);
    const target = itemAt(position, tile && (world.topDownItemStackPos(tile) ?? topStackItemAtTile(position)?.stackPos));
    return target && datIndex?.get(target.thingId)?.attrs.has(DatAttr.Rotatable) ? target : null;
  }

  function rotateTile(position: WirePosition, only?: Readonly<MapTileItem>): boolean {
    const target = rotatableTopItem(position);
    return !!target && (!only || target.item === only)
      && send(protocol.actions.buildRotateItem(target.position, target.thingId, target.stackPos));
  }

  function lookAtTile(position: WirePosition, only?: Readonly<MapTileItem>): boolean {
    const target = only ? itemInView(position) : topStackThingAtTile(position);
    if (!target || only && (target as TileThing).item !== only) return false;
    return send(protocol.actions.buildLookAt(target.position, target.thingId, target.stackPos));
  }

  function lookAtCreature(creatureId: number): boolean {
    const creature = world.getCreature(creatureId);
    if (!creature || creature.z !== world.playerZ) return false;
    const { x, y, z } = creature;
    const things = world.getTile(x, y, z)?.things ?? [];
    // Whatever place is asked for, the server describes the first creature of the tile.
    const stackPos = things.findIndex(thing => thing.kind === 'creature'), first = things[stackPos];
    return first?.kind === 'creature' && first.creature.id === creatureId
      && send(protocol.actions.buildLookAt({ x, y, z }, creatureId & 0xffff, stackPos));
  }

  function lookAtSelf(): boolean {
    const position = { x: world.playerX, y: world.playerY, z: world.playerZ };
    const things = world.getTile(position.x, position.y, position.z)?.things ?? [];
    const stackPos = things.findIndex(thing => thing.kind === 'creature' && thing.creature.id === world.playerCreatureId);
    return stackPos >= 0 && send(protocol.actions.buildLookAt(position, world.playerCreatureId & 0xffff, stackPos));
  }

  function useItemAtTile(position: WirePosition, accept?: (id: number) => boolean): boolean {
    const tile = world.getTile(position.x, position.y, position.z);
    if (!tile) return false;
    if (protocol.actions.usesSentStack) {
      // Leaving wins on every input. A body on the way up or down is in the menu of the tile.
      const climb = climbStackPos(tile), way = tile.things[climb];
      return sendUseItem(way?.kind === 'item' ? { position, thingId: way.item.id, stackPos: climb } : topStackItemAtTile(position, accept));
    }
    // Here the server picks the item itself, and refuses the use when another one is named.
    const picked = world.groundUseStackPos(tile, hasServerAction);
    const thing = picked === null ? undefined : tile.things[picked];
    if (thing?.kind !== 'item' || accept && !accept(thing.item.id)) return false;
    return sendUseItem({ position, thingId: thing.item.id, stackPos: picked! });
  }

  // The refusal names no object. Only the most recent press can still have an answer.
  let pendingUse: (TileThing & { at: number; action: number }) | null = null;
  function useAnswered(cannotUse: boolean): boolean {
    const used = pendingUse;
    pendingUse = null;
    if (!cannotUse || !used || used.action !== client.interactionCount || performance.now() - used.at > 2000) return false;
    const { position, thingId, stackPos, item } = used;
    if (itemAt(position, stackPos)?.item !== item || item.id !== thingId) return false;
    return send(protocol.actions.buildLookAt(position, thingId, stackPos));
  }

  function sendUseItem(target: ThingRef | null, onContainer?: (id:number,itemId:number) => void, source?: 'automatic'): boolean {
    if (!target) return false;
    // The byte is always sent, but only real containers should reserve an
    // id; doors/ladders/ropes may also use 0x82 and never answer with 0x6E.
    const container = isContainerItem(target.thingId);
    const containerId = container && opts.nextContainerId ? opts.nextContainerId(target,!!onContainer) : 0;
    if (containerId === null) return false;
    const sent = send(protocol.actions.buildUseItem(
      target.position, target.thingId, target.stackPos,
      containerId,
    ));
    const used = sent && source !== 'automatic' && itemAt({ ...target.position }, target.stackPos);
    pendingUse = used ? { ...used, at: performance.now(), action: client.interactionCount } : null;
    if (sent && container) onContainer?.(containerId,target.thingId);
    if (sent && !container) opts.onItemUse?.(target.thingId, target.position);
    return sent;
  }

  // Ladders and similar "use to travel" items flag ForceUse in the .dat
  // (the original client uses them on a single click). Their OTB entries
  // carry no Useable flag, so useableIds alone misses them.
  function itemForcesUse(itemId: number): boolean {
    return datIndex?.get(itemId)?.attrs.has(DatAttr.ForceUse) ?? false;
  }

  /**
   * Old 7.6 OTB files do not consistently mark world actions as Useable.
   * In Jamera that includes the base lever sprites and the blueberry bush.
   * The DAT still gives us the original client's interaction hints:
   * LensHelp 1103 identifies switches, while fixed blocking bottom objects
   * cover harvestable scenery such as berry bushes. A no-op use on ordinary
   * fixed scenery is harmless and preferable to treating its tap as a walk
   * target that pathfinding can never enter.
   */
  function itemLooksDirectUse(itemId: number): boolean {
    const attrs = datIndex?.get(itemId)?.attrs;
    if (!attrs) return false;
    return attrs.get(DatAttr.LensHelp) === 1103
      || (attrs.has(DatAttr.OnBottom)
        && attrs.has(DatAttr.NotWalkable)
        && attrs.has(DatAttr.NotMoveable));
  }

  function isTapUseable(itemId: number): boolean {
    return (opts.useableIds?.has(itemId) ?? false)
      || itemForcesUse(itemId)
      || itemLooksDirectUse(itemId);
  }

  // One eat per gesture: a double-click arrives as click, click, dblclick, and
  // the server queues a Use sent during its action delay, so each would eat.
  let lastEatAt = -Infinity;
  function eatFood(food: ThingRef): void {
    const now = performance.now();
    if (now - lastEatAt < EAT_COOLDOWN_MS) return;
    lastEatAt = now;
    sendUseItem(food);
  }

  /** The client's copy of Actions::hasAction for bottom objects: which ones
   *  the server's ground Use prefers over the items lying on them. */
  function hasServerAction(itemId: number): boolean {
    return itemForcesUse(itemId)
      || (opts.useableIds?.has(itemId) ?? false)
      || (opts.sceneryIds?.has(itemId) ?? false)
      || datIndex?.get(itemId)?.attrs.get(DatAttr.LensHelp) === 1103
      || (opts.objectRoles?.scripted.has(itemId) ?? false);
  }

  /** The certain result of using this item, or null when Use is unknown. */
  function useVerbOf(itemId: number): UseVerb | null {
    const attrs = datIndex?.get(itemId)?.attrs;
    const roles = opts.objectRoles;
    if (attrs?.has(DatAttr.Container)) return 'Open';
    if (opts.sceneryIds?.has(itemId)) return opts.useableIds?.has(itemId) ? 'Open' : 'Close';
    const lens = attrs?.get(DatAttr.LensHelp);
    if (lens === 1100 || lens === 1101) return 'Climb';
    if (roles?.useRead.has(itemId)) return 'Read';
    if (roles?.food.has(itemId)) return 'Eat';
    if (opts.useableIds?.has(itemId) || lens === 1103 || roles?.scripted.has(itemId)) return 'Use';
    return null;
  }

  function orderOf(itemId: number): number {
    const attrs = datIndex?.get(itemId)?.attrs;
    if (!attrs) return 4;
    if (attrs.has(DatAttr.Ground)) return 0;
    if (attrs.has(DatAttr.GroundBorder)) return 1;
    if (attrs.has(DatAttr.OnBottom)) return 2;
    if (attrs.has(DatAttr.OnTop)) return 3;
    return 4;
  }

  /** Tile::getTopThing, which 7.6 Look answers for regardless of stackpos:
   *  the top creature, else the first down item, else the last top item. */
  function lookTargetItem(position: WirePosition, pastSelf = false): { thingId: number; stackPos: number } | null {
    const tile = world.getTile(position.x, position.y, position.z);
    if (!tile) return null;
    let lastTop: { thingId: number; stackPos: number } | null = null;
    for (let i = 0; i < tile.things.length; i++) {
      const thing = tile.things[i];
      if (thing.kind === 'creature') {
        if (pastSelf && thing.creature.id === world.playerCreatureId) continue;
        return null;
      }
      const found = { thingId: thing.item.id, stackPos: i };
      if (orderOf(thing.item.id) >= 4) return found;
      lastTop = found;
    }
    return lastTop;
  }

  /** The item a menu about this tile means by Look, also with the player standing on it. */
  const itemInView = (position: WirePosition): TileThing | null => itemAt(position, lookTargetItem(position, true)?.stackPos);

  function tileHasItem(position: WirePosition, accept: (itemId: number) => boolean): boolean {
    const tile = world.getTile(position.x, position.y, position.z);
    return tile?.items.some((item) => accept(item.id)) ?? false;
  }

  // The server rejects uses beyond arm's reach ("Too far away."), so a
  // ForceUse item is only used when the player can actually reach it;
  // farther away the click/tap walks toward it instead.
  function isWithinReach(position: WirePosition): boolean {
    return Math.abs(position.x - world.playerX) <= 1
      && Math.abs(position.y - world.playerY) <= 1
      && position.z === world.playerZ;
  }

  const isDoor = (itemId: number): boolean => opts.sceneryIds?.has(itemId) ?? false;

  /** The tile of the thing one sees at this point: a door's picture reaches over the tiles above and to the left of its own. */
  function useTileAtPointer(clientX: number, clientY: number): WirePosition {
    const pointed = worldTileAtPointer(clientX, clientY);
    if (directUseItem(pointed)?.verb) return pointed;
    const at = toCanvasSpace(canvas, app.screen, clientX, clientY);
    const point = screenToWorldPoint(app, world, at.x, at.y, opts.getSelfRenderPos?.());
    // The one painted last comes first.
    for (const [dx, dy] of [[1, 1], [0, 1], [1, 0]]) {
      const x = pointed.x + dx, y = pointed.y + dy;
      for (const { id } of world.getTile(x, y, pointed.z)?.items ?? []) {
        const thing = isDoor(id) ? datIndex?.get(id) : undefined;
        if (thing && pictureCovers(thing, x, y, point.x, point.y)) return { x, y, z: pointed.z };
      }
    }
    return pointed;
  }

  function topCreatureAtTile(position: WirePosition): number | null {
    const tile = world.getTile(position.x, position.y, position.z);
    if (!tile) return null;
    for (let i = tile.things.length - 1; i >= 0; i--) {
      const thing = tile.things[i];
      if (thing.kind === 'creature' && thing.creature.id !== world.playerCreatureId) {
        return thing.creature.id;
      }
    }
    return null;
  }

  /** The creature the player sees under the pointer when its server tile is another one. */
  function displacedCreature(clientX: number, clientY: number): number | null {
    const at = toCanvasSpace(canvas, app.screen, clientX, clientY);
    const point = screenToWorldPoint(app, world, at.x, at.y, opts.getSelfRenderPos?.());
    const id = opts.creatureDrawnAt?.(point.x, point.y) ?? null;
    const creature = id === null ? undefined : world.getCreature(id);
    if (!creature || (creature.x === Math.floor(point.x) && creature.y === Math.floor(point.y))) return null;
    return id;
  }

  function creatureAtPointer(clientX: number, clientY: number): number | null {
    return displacedCreature(clientX, clientY) ?? topCreatureAtTile(worldTileAtPointer(clientX, clientY));
  }

  /** The creature that use-with aims at here, or null when an item or the ground is on top. */
  function useWithCreatureAt(clientX: number, clientY: number): number | null {
    const { x, y, z } = worldTileAtPointer(clientX, clientY);
    const things = world.getTile(x, y, z)?.things ?? [];
    const top = things[things.length - 1];
    return displacedCreature(clientX, clientY) ?? (top?.kind === 'creature' ? top.creature.id : null);
  }

  /** The tile that is meant here: that of the creature the press is for, else the one under the pointer. */
  function tileMeant(clientX: number, clientY: number): WirePosition {
    const id = creatureMeant(clientX, clientY);
    const creature = id === null ? undefined : world.getCreature(id);
    return creature ? { x: creature.x, y: creature.y, z: creature.z } : worldTileAtPointer(clientX, clientY);
  }

  let menu: ActionSheetHandle | null = null;
  function openMenu(press: TileMenuPress): void {
    menu?.close();
    const { x, y } = press;
    menu = opts.onMenu?.(creatureMeant(x, y) === null ? useTileAtPointer(x, y) : tileMeant(x, y), press) ?? null;
  }

  /** What the finger or the mouse button went down on, until its release: a creature may walk away in between. */
  let pressed: { x: number; y: number; creature: number | null; stood?: { x: number; y: number }; useWith: number | null; armed: Armed | null } | null = null;
  /** The creature this release is meant for: the one it went down on, else the one there now. */
  function creatureMeant(clientX: number, clientY: number, kind: 'creature' | 'useWith' = 'creature'): number | null {
    const near = pressed && Math.abs(clientX - pressed.x) <= MOVE_TOLERANCE_PX && Math.abs(clientY - pressed.y) <= MOVE_TOLERANCE_PX;
    const id = near ? pressed![kind] : null;
    if (id !== null && world.getCreature(id)?.z === world.playerZ) return id;
    return kind === 'creature' ? creatureAtPointer(clientX, clientY) : useWithCreatureAt(clientX, clientY);
  }

  /** The way up or down on this tile where the server lets it be used below a body, or -1. */
  function climbStackPos(tile: Readonly<MapTile>): number {
    if (!protocol.actions.usesSentStack) return -1;
    return tile.things.findIndex((thing) => thing.kind === 'item' && useVerbOf(thing.item.id) === 'Climb');
  }

  /** The body on a way up or down, where Use leads on instead of opening it. */
  function bodyOnWay(position: WirePosition, way = ropeWay(position)): ThingRef | null {
    const tile = world.getTile(position.x, position.y, position.z);
    if (!tile || climbStackPos(tile) < 0 && !way) return null;
    const body = containersOn(position)[0];
    return body ? { position, thingId: body.thingId, stackPos: body.stackPos } : null;
  }

  /** What a rope is used on here, or null when no rope leads up from this tile. */
  function ropeSpot(position: WirePosition): TileThing | null {
    const spots = opts.objectRoles?.ropeSpots;
    const things = spots?.size ? world.getTile(position.x, position.y, position.z)?.things ?? [] : [];
    const stackPos = things.findIndex((thing) => thing.kind === 'item' && spots!.has(thing.item.id));
    const thing = things[stackPos];
    return thing?.kind === 'item' ? { position, thingId: thing.item.id, stackPos, item: thing.item } : null;
  }

  /** The rope spot here and the best rope at hand; null without a rope, or with a ladder, which needs none. */
  function ropeWay(position: WirePosition): { spot: TileThing; rope: ThingRef } | null {
    const spot = ropeSpot(position);
    if (!spot || directUseItem(position)?.verb === 'Climb') return null;
    const carried = opts.carried?.() ?? [];
    for (const id of opts.objectRoles?.ropes ?? []) {
      const rope = carried.find(({ item }) => item.id === id);
      if (rope) return { spot, rope: rope.from };
    }
    return null;
  }

  function directUseItem(position: WirePosition): (TileThing & { verb: UseVerb | null }) | null {
    const tile = world.getTile(position.x, position.y, position.z);
    if (!tile) return null;
    const climb = climbStackPos(tile);
    const stackPos = climb < 0 ? world.groundUseStackPos(tile, hasServerAction) : climb;
    if (stackPos === null) return null;
    const thing = tile.things[stackPos];
    if (thing.kind !== 'item') return null;
    const verb = useVerbOf(thing.item.id);
    // A sign is read with Look, but its map action may still answer a Use (hold menu).
    if (!verb && !isTapUseable(thing.item.id) && !opts.objectRoles?.distRead.has(thing.item.id)) return null;
    return { position, thingId: thing.item.id, stackPos, item: thing.item, verb };
  }

  const tileUseWithSource = (position: WirePosition): TileThing | null => isWithinReach(position) ? tileAimItem(position) : null;

  /** A rune or a tool there, which is used on something else. */
  function tileAimItem(position: WirePosition): TileThing | null {
    const tile = world.getTile(position.x, position.y, position.z);
    const stackPos = tile ? world.groundUseStackPos(tile, hasServerAction) : null;
    if (!tile || stackPos === null) return null;
    const thing = tile.things[stackPos];
    if (thing.kind !== 'item' || !datIndex?.get(thing.item.id)?.attrs.has(DatAttr.MultiUse)) return null;
    return {position, thingId:thing.item.id, stackPos, item:thing.item};
  }

  function armTileUseWith(position: WirePosition, only?: Readonly<MapTileItem>): boolean {
    const source = tileUseWithSource(position);
    if (!source || only && source.item !== only) return false;
    armUseWith(source);
    return true;
  }

<<<<<<< HEAD
  const pickupItem = (position: WirePosition, distant = false) => distant || isWithinReach(position) ? topMoveableItemAtTile(position) : null;

=======
>>>>>>> origin/reconnect-fight-bags
  function describeTile(position: WirePosition): TileActions {
    const spot = ropeSpot(position), way = spot && ropeWay(position);
    const useable = way ? { ...way.spot, verb: 'Climb' as const } : directUseItem(position);
    const floorChanges = opts.floorChangeIds;
    let walkOnTransition: string | undefined;
    if (!useable && opts.walkOnTransitions && floorChanges) {
      for (const item of world.getTile(position.x, position.y, position.z)?.items ?? []) {
        if (floorChanges.has(item.id)) walkOnTransition = opts.walkOnTransitions.get(item.id);
        if (walkOnTransition) break;
      }
    }
    const lens = useable && datIndex?.get(useable.thingId)?.attrs.get(DatAttr.LensHelp);
    const look = lookTargetItem(position);
    const readable = look !== null && (opts.objectRoles?.distRead.has(look.thingId) ?? false);
    const useWith = tileUseWithSource(position), rotate = rotatableTopItem(position);
    const creatureId = topCreatureAtTile(position), thing = floorThing(position, creatureId);
    const movable = thing && 'item' in thing ? thing : null;
    const pickup = movable?.canPickUp && isWithinReach(position) ? movable : null;
    return {
      items: { use: useable?.item, useWith: useWith?.item, rotate: rotate?.item, look: itemInView(position)?.item },
      loaded: world.getTile(position.x, position.y, position.z) !== undefined,
      useVerb: useable?.verb ?? null,
      moveableUse: !!useable && !!opts.moveableIds?.has(useable.thingId),
      useTarget: useable ? { thingId: useable.thingId, stackPos: useable.stackPos } : null,
      body: bodyOnWay(position, way),
      readable,
      ropeSpot: !!spot && (!!way || useable?.verb !== 'Climb'),
      lookTarget: readable ? look : null,
      inReach: isWithinReach(position),
      walkOnTransition,
      sceneryPrompt: !!useable && (isContainerItem(useable.thingId) ||
        opts.sceneryIds?.has(useable.thingId) || opts.walkOnTransitions?.has(useable.thingId) ||
        lens === 1100 || lens === 1103),
      use: useable ? (isContainerItem(useable.thingId) ? 'open' : 'use') : null,
      furniture: !!useable && isFurniture(datIndex?.get(useable.thingId)?.attrs),
      canUseWith: useWith !== null,
      canMove: !!movable,
      canPickUp: pickup !== null,
      pickupTarget: pickup,
      canLook: topStackThingAtTile(position) !== null,
      canRotate: rotate !== null,
      creatureId,
    };
  }

  function useTile(position: WirePosition, onContainer?: (id:number,itemId:number) => void, only?: Readonly<MapTileItem>): boolean {
    const way = ropeWay(position), target = way?.spot ?? directUseItem(position);
    if (!isWithinReach(position) || only && target?.item !== only) return false;
    return way ? useRope(way) : sendUseItem(target,onContainer);
  }
  function useRope({ rope, spot }: { spot: TileThing; rope: ThingRef }): boolean {
    const sent = send(protocol.actions.buildUseItemWith(rope.position, rope.thingId, rope.stackPos, spot.position, spot.thingId, spot.stackPos));
    if (sent) opts.onRope?.(spot.position);
    return sent;
  }

  function openTile(position: WirePosition, onContainer: (id:number,itemId:number) => void): boolean {
    if (!isWithinReach(position)) return false;
    const body = bodyOnWay(position);
    return body ? sendUseItem(body, onContainer) : describeTile(position).use === 'open' && useTile(position, onContainer);
  }

  function containersOn(position: WirePosition): OpenableThing[] {
    const tile = world.getTile(position.x, position.y, position.z);
    const all = tile?.things.flatMap((thing, stackPos) => thing.kind === 'item' && isContainerItem(thing.item.id)
      ? [{ position, thingId: thing.item.id, stackPos, item: thing.item }] : []) ?? [];
    if (protocol.actions.usesSentStack) return all;
    // Here Use always takes the server's own choice, never one below it.
    const first = directUseItem(position)?.stackPos;
    return all.filter(thing => thing.stackPos === first);
  }

  function openThing(thing: OpenableThing, onContainer: (id:number,itemId:number) => void, source?: 'automatic'): boolean {
    if (!isWithinReach(thing.position)) return false;
    const now = containersOn(thing.position).find(other => other.item === thing.item);
    return !!now && sendUseItem(now, onContainer, source);
  }

  /** Only rule out a throw when the map tells us for sure. */
  function canThrowTo(destination: WirePosition): boolean {
    const { x, y, z } = destination;
    if (x === 0xffff || !datIndex || !world.canSee(destination)) return true;
    const tile = world.getTile(x, y, z);
    const attrs = tile?.items.map(item => datIndex.get(item.id)?.attrs) ?? [];
    const noGround = attrs.every(a => a && !a.has(DatAttr.Ground));
    const wall = attrs.some(a => a?.has(DatAttr.NotWalkable) && (a.has(DatAttr.NotMoveable) || a.has(DatAttr.BlockProjectile)));
    if (!noGround && !wall) return true;
    opts.onCannotThrow?.();
    return false;
  }

  function placeOnFloor({ item, position }: FloorItem): ItemPlace {
    const tileNow = () => world.getTile(position.x, position.y, position.z);
    const alike = (tile: MapTile | undefined) => tile?.items.filter(({ id, count }) => id === item.id && count === item.count).length ?? 0;
    let tile = tileNow(), equal = alike(tile);
    return {
      now: () => {
        const top = floorItem(position);
        tile = tileNow();
        equal = alike(tile);
        return top?.item === item ? top : null;
      },
      isThere: () => {
        const now = tileNow(), left = alike(now);
        if (!now) return true; // Only out of view.
        // Once the whole tile was described again, nobody knows which of the equal things it is: then one less is the answer.
        if (left < equal || now === tile && !now.items.includes(item)) return false;
        equal = left;
        return true;
      },
    };
  }

  function tileUnder(event: MouseEvent, includeEmpty = false): WirePosition | null {
    if (event.target !== canvas || !inPlayArea(event)) return null;
    const tile = worldTileAtPointer(event.clientX, event.clientY);
    return includeEmpty || world.getTile(tile.x, tile.y, tile.z) ? tile : null;
  }

  function moveFloorItem(item: FloorItem, destination: WirePosition): boolean {
    const now = floorItem(item.position);
    if (!now || now.item !== item.item) return false;
    if (destination.x === 0xffff && (!now.canPickUp || !isWithinReach(item.position))) return false;
    if (!canThrowTo(destination)) return true; // Already answered here.
    const sent = send(protocol.actions.buildMoveThing(now.position, now.thingId, now.stackPos, destination, now.count));
    if (sent && destination.x === 0xffff) opts.onTookOffFloor?.(item.item.id, item.position);
    return sent;
  }

  // Tap/click-to-walk: A* over the known window, sent as one 0x64
  // autowalk — the server walks the route and confirms each step like
  // manual moves. A tap that starts a double-tap still walks first
  // (one step toward a ladder before using it is what the original
  // client does too); a new tap simply replaces the route server-side.
  // `beside`: up to the thing there, not onto it.
  function walkTo(clientX: number, clientY: number, beside = false): boolean {
    if (!datIndex) return false;
    const pos = floorChangeTileAtPointer(
      world,
      datIndex,
      worldTileAtPointer(clientX, clientY),
      opts.floorChangeIds,
    );
    const route = findWalkRoute(world, datIndex, pos.x, pos.y, opts.floorChangeIds, opts.serverTile?.());
    if (!route) return false;
    if (!route.length) return true;
    opts.onTapWalk?.();
    walkRoute(beside ? route.slice(0, -1) : route);
    return true;
  }
  /** Hands a whole route to the server, which walks it. */
  function walkRoute(route: WalkDirection[]): void {
    opts.onManualRoute?.();
    send(protocol.movement.buildAutoWalk(route));
    opts.onRouteSent?.(route);
  }

  /** Stairs and holes: walking there is the way up or down. Their pictures are larger than their tile. */
  function isWayOn(position: WirePosition): boolean {
    const way = datIndex ? floorChangeTileAtPointer(world, datIndex, position, opts.floorChangeIds) : position;
    return way.x !== position.x || way.y !== position.y || tileHasItem(position, id => opts.floorChangeIds?.has(id) ?? false);
  }

  /**
   * A door is opened and closed whoever stands in it: the server pushes them out. Nobody who only wants that may attack a player,
   * so it counts for a player's picture above the doorway too. A monster seen there is still the monster.
   */
  function doorwayMeant(clientX: number, clientY: number, id: number | null): WirePosition | null {
    const pointed = worldTileAtPointer(clientX, clientY), creature = id === null ? undefined : world.getCreature(id);
    const stood = pressed?.creature === id && pressed?.stood || creature; // It may have left the doorway since the press.
    if (!creature || !stood || stood.x === pointed.x && stood.y === pointed.y) return creature && tileHasItem(pointed, isDoor) ? pointed : null;
    if (protocol.creature.isMonsterId(creature.id)) return null;
    const { x, y, z } = creature;
    return [pointed, { x, y, z }].find(at => tileHasItem(at, isDoor)) ?? null;
  }

  interface Seen { what: Pressed; id: number | null; tile: WirePosition }
  /** What a press here is for, in the words of mouseRules.ts: a creature first, then what the server would use on the tile. */
  function seenAt(clientX: number, clientY: number, press: MousePress = 'left'): Seen {
    const id = creatureMeant(clientX, clientY), { isMonsterId, isNpcId } = protocol.creature;
    const doorway = press === 'left' || press === 'right' ? doorwayMeant(clientX, clientY, id) : null;
    if (id !== null && !doorway) return { what: isMonsterId(id) ? 'monster' : isNpcId(id) ? 'npc' : 'player', id, tile: tileMeant(clientX, clientY) };
    const pointed = doorway ?? worldTileAtPointer(clientX, clientY), look = lookTargetItem(pointed, true);
    const tile = doorway ?? useTileAtPointer(clientX, clientY), door = tileHasItem(tile, isDoor);
    if (!door && isWayOn(pointed)) return { what: 'ground', id: null, tile: pointed }; // A door is painted over the stairs behind it.
    if (look && opts.objectRoles?.distRead.has(look.thingId)) return { what: 'text', id: null, tile: pointed };
    const target = clickTarget(tile);
    const what = target && isDoor(target.thingId) ? 'door' : ropeWay(tile) || target?.verb === 'Climb' ? 'climb'
      : tileAimItem(tile) ? 'aim' : target ? 'thing' : door ? 'door' : 'ground';
    return { what, id: null, tile };
  }

  /** Does it. False when it is to walk, or when no use of what is there is certain. */
  function act(deed: Deed, { what, id, tile }: Seen, press: TileMenuPress): boolean {
    if (deed === 'walk') return false;
    if (deed === 'use' && useAtOnce(tile)) return true;
    if (deed === 'use' && what !== 'door') return false;
    if (deed === 'window') {
      const bag = id === null ? clickTarget(tile) : null;
      return !!bag && isContainerItem(bag.thingId) && useThere(bag);
    }
    if (deed === 'read') lookAtTile(tile);
    else if (deed === 'look') { if (id === null || !lookAtCreature(id)) lookAtTile(tileMeant(press.x, press.y)); }
    else if (deed === 'menu' || deed === 'use') openMenu(press); // Nobody walks into a door that something keeps open.
    else if (deed === 'talk') { if (id !== null) opts.onTalk?.(id); }
    else if (id !== null && !protocol.creature.isNpcId(id)) opts.onCreatureTap?.(id);
    return true;
  }

  /**
   * Mobile's primary gesture, and the one button of a TV: what a left click does today. A finger is less exact, so it also
   * uses what no use is certain of but nobody can walk onto; and it walks on ordinary ground only while Tap to walk is enabled.
   */
  function smartTouchTap(clientX: number, clientY: number): void {
    const seen = seenAt(clientX, clientY), { what, tile, id } = seen, press = { by: 'finger', x: clientX, y: clientY } as const;
    if (what === 'player') {
      menu?.close();
      menu = opts.onPerson?.(id!, press) ?? null;
      return;
    }
    const deed = deedOfTap(what), wayOn = what === 'ground' && isWayOn(tile);
    if (act(deed, seen, press)) {
      if (deed !== 'talk') showTapFeedback(clientX, clientY, deed === 'attack' ? 'attack' : 'use');
      return;
    }
    if (!wayOn && tileHasItem(tile, isTapUseable) && (isWithinReach(tile) || tileHasItem(tile, id => opts.useableIds?.has(id) ?? false))) {
      letServerWalk(tile);
      if (useItemAtTile(tile, isTapUseable)) showTapFeedback(clientX, clientY, 'use');
      return;
    }
    if (what !== 'ground' || wayOn || tileHasItem(tile, isTapUseable) || (opts.tapToWalk ?? loadTapToWalk)()) {
      showTapFeedback(clientX, clientY, 'walk');
      walkTo(clientX, clientY, what === 'aim');
    }
  }

  // Crosshair (use-with) mode: armed from an action sheet, consumed by
  // the next tap/click. A miss (empty tile) still disarms — the tap was
  // the player's one answer to "on what?".
  type Armed = { kind: 'use' | 'trade'; from: ThingRef; end?: AimEnd }
    | { kind: 'push'; from: Push }
    | { kind: 'drop'; from: ThingRef; put(to: WirePosition): void; end: AimEnd } | { kind: 'move'; from: FloorItem } | { kind: 'partner'; playerId: number; choosing(): boolean };
  let armed: Armed | null = null;
  let lastTouchTapAt = 0;
  let hint: HTMLElement | null = null;
  let watch: ReturnType<typeof setInterval> | undefined;
  const tooLate = (): void => opts.onTooLate?.();

  /**
   * What waits for a target, at its place now: the server hears only the place, so the aim goes with the item.
   * Null when a carried item is gone or changed, and when one on the floor is gone, covered or out of reach,
   * as after a change of floor. The controller's own Move ends in the same way (moveAim.ts).
   */
  function armedThing({ kind, from }: Exclude<Armed, { kind: 'partner' | 'push' }>): ThingRef | null {
    const { item } = from as Partial<TileThing>;
    if (from.position.x === 0xffff && item) return opts.carried?.().find(thing => thing.item === item)?.from ?? null;
    if (kind === 'trade' || from.position.x === 0xffff) return from;
    const now = kind === 'move' ? floorItem(from.position) : tileUseWithSource(from.position);
    return now?.item === item ? now : null;
  }
  function checkArmed(): void {
    if (!armed) return;
    if (armed.kind === 'partner' ? armed.choosing() && inSight(world, armed.playerId)
      : armed.kind === 'push' ? pushPosition(world, armed.from) : armedThing(armed)) return;
    // Whoever closed the inventory knows that the trade is off.
    const closed = armed.kind === 'partner' && !armed.choosing();
    disarm();
    if (!closed) tooLate();
  }

  function disarm(cancelled = true): void {
    // The target packet still needs its window. Close it only after this press has sent the packet.
    const end = armed && 'end' in armed && armed.end;
    if (end) queueMicrotask(() => end(cancelled));
    if (armed?.kind === 'push') pushes.aim(null);
    armed = null;
    clearInterval(watch);
    canvas.style.cursor = '';
    hint?.remove();
    hint = null;
  }

  function arm(next: Armed, text: string, cancelLabel: string): void {
    disarm();
    if (next.kind === 'use') pendingUse = null;
    armed = next;
    watch = setInterval(checkArmed, ARMED_CHECK_MS);
    canvas.style.cursor = 'crosshair';
    ensureHintStyles();
    hint = document.createElement('div');
    hint.className = 'use-with-hint';
    if (next.kind === 'partner') hint.classList.add('choose-item');
    const label = document.createElement('span');
    label.textContent = text;
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.setAttribute('aria-label', cancelLabel);
    cancel.textContent = '✕';
    cancel.addEventListener('click', () => disarm());
    hint.append(label, cancel);
    document.body.appendChild(hint);
  }

  const cancelUseWith = (): void => { if (armed?.kind === 'use') disarm(); };
  const cancelTrade = (): void => { if (armed?.kind === 'trade') disarm(); };
  /** A carried item together with the object itself, so that the aim can go with it. */
  const known = (from: ThingRef): ThingRef & Partial<TileThing> => {
    const { x, y, z } = from.position;
    return x === 0xffff ? { ...from, item: opts.carried?.().find(({ from: { position: at } }) => at.x === x && at.y === y && at.z === z)?.item } : from;
  };
  const armUseWith = (from: ThingRef, end?: AimEnd): void => arm({ kind: 'use', from: known(from), end }, 'Tap a target…', 'Cancel use with');
  const armTrade = (from: ThingRef, end?: AimEnd): void => arm({ kind: 'trade', from: known(from), end }, 'Tap a player to trade…', 'Cancel trade');
  const armDrop: InteractionsHandle['armDrop'] = (from, put, end) =>
    arm({ kind: 'drop', from: known(from), put, end }, 'Tap where to put it…', 'Cancel move');
  const armMove = (from: FloorItem): void => arm({ kind: 'move', from }, 'Tap where to put it…', 'Cancel move');

  const pushes = bindPush(world, datIndex, placeMarker, (at, stack, to) => {
    if (!isWithinReach(at)) { opts.onTapWalk?.(); opts.onServerWalk?.(); }
    return send(protocol.actions.buildPush(at, stack, to));
  });
  const armPush = (from: Push): void => {
    arm({ kind: 'push', from }, 'Push where?', 'Cancel push');
    pushes.aim(from);
  };
  const cancelPush = (event: KeyboardEvent | MouseEvent): void => {
    if (armed?.kind !== 'push') return;
    if ('key' in event ? event.key !== 'Escape' : event.target === canvas && inPlayArea(event)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    disarm();
  };

  const armPartner = (playerId: number, name: string, choosing = () => true): void => arm({ kind: 'partner', playerId, choosing }, `Choose an item to trade with ${name}…`, 'Cancel trade');

  function offerItem(from: ThingRef): boolean {
    checkArmed();
    if (armed?.kind !== 'partner') return false;
    const { playerId } = armed;
    disarm();
    send(protocol.actions.buildRequestTrade(from.position, from.thingId, from.stackPos, playerId));
    return true;
  }

  /** Is this press for what waits for a target? Once begun like that it stays so: when the thing is gone meanwhile, it does nothing at all. */
  const aiming = (): boolean => armed !== null || !!pressed?.armed;
  /** A hotkey can arm an item while a finger is on the way up: that press was never for it, and does nothing. */
  const meantForArmed = (): boolean => !pressed || pressed.armed === armed;

  /** The tap or click that says what the armed item is for. */
  function fireArmed(clientX: number, clientY: number): void {
    if (armed?.kind === 'use') useWithAtPointer(clientX, clientY);
    else if (armed?.kind === 'trade') fireTrade(armedThing(armed), clientX, clientY);
    else if (armed?.kind === 'drop') {
      const target = armedThing(armed) && worldTileAtPointer(clientX, clientY), { put } = armed;
      disarm(false);
      if (target) put(target); else tooLate();
    } else if (armed?.kind === 'push') {
      const { from } = armed, to = worldTileAtPointer(clientX, clientY);
      disarm();
      if (pushes.targets(from).some(tile => sameTile(tile, to)) && !pushes.push(from, to)) tooLate();
    } else if (armed?.kind === 'move') {
      const { from } = armed, to = worldTileAtPointer(clientX, clientY);
      disarm();
      if ((to.x !== from.position.x || to.y !== from.position.y) && !moveFloorItem(from, to)) tooLate();
    } else disarm(); // It waits for an item, not for a place.
  }

  function fireTrade(from: ThingRef | null, clientX: number, clientY: number): void {
    const playerId = creatureMeant(clientX, clientY);
    disarm(false);
    if (!from) { tooLate(); return; }
    // Do not turn an accidental monster tap into a
    // doomed trade request (or an attack while this mode is armed).
    if (playerId === null || !protocol.creature.isPlayerId(playerId)) return;
    send(protocol.actions.buildRequestTrade(
      from.position, from.thingId, from.stackPos, playerId,
    ));
  }

  /** The item that waited for a target; it waits no longer. */
  function takeUseWith(): ThingRef | null {
    if (armed?.kind !== 'use') return null;
    const from = armedThing(armed);
    disarm(false);
    if (from) opts.onUseWith?.(); else tooLate();
    return from;
  }

  function consumeUseWith(target: ThingRef | null): boolean {
    const from = takeUseWith();
    if (!from || !target) return false;
    const sent = send(protocol.actions.buildUseItemWith(
      from.position, from.thingId, from.stackPos,
      target.position, target.thingId, target.stackPos,
    ));
    if (sent && opts.objectRoles?.ropes?.has(from.thingId) && ropeSpot(target.position)) opts.onRope?.(target.position);
    return sent;
  }

  function useWithTile(position: WirePosition): boolean {
    return consumeUseWith(useWithTarget(position));
  }

  function useWithAtPointer(clientX: number, clientY: number): void {
    const creatureId = creatureMeant(clientX, clientY, 'useWith');
    if (creatureId !== null) useWithCreature(creatureId);
    else useWithTile(worldTileAtPointer(clientX, clientY));
  }

  function useWithBattleTarget(creatureId: number): boolean {
    // The battle-window use (0x84) is for monsters; the server refuses it on
    // players, so other creatures take the tile path.
    if (!protocol.creature.isMonsterId(creatureId)) return useWithCreature(creatureId);
    const from = takeUseWith();
    if (!from || !world.getCreature(creatureId)) return false;
    return send(protocol.actions.buildUseItemOnCreature(from.position, from.thingId, from.stackPos, creatureId));
  }

  function useWithCreature(creatureId: number): boolean {
    const creature = world.getCreature(creatureId);
    if (!creature) return consumeUseWith(null);
    const { x, y, z } = creature;
    const stackPos = world.getTile(x, y, z)?.things.findIndex(
      thing => thing.kind === 'creature' && thing.creature.id === creatureId,
    ) ?? -1;
    return consumeUseWith(stackPos < 0 ? null : {
      position: { x, y, z }, thingId: creatureId & 0xffff, stackPos,
    });
  }

  // The left mouse button: mouseRules.ts says what it does. With the classic controls a double-click opens a body or a bag.
  // Touch taps walk via pointerup below; browsers also synthesize a
  // click after a tap, so non-mouse clicks are ignored here (browsers
  // old enough to omit pointerType on clicks just send a benign
  // duplicate route).
  // The first click of a double-click may start a walk that moves the view, so the
  // rest keeps to what was under the mouse at the start.
  let firstClick: { tile: WirePosition; done: boolean } | null = null;
  const onClick = (e: MouseEvent): void => { click(e); pressed = null; };
  const click = (e: MouseEvent): void => {
    if (e.button !== 0 || !inPlayArea(e)) return;
    const again = e.detail === 2 ? firstClick : null;
    if (e.detail < 2) firstClick = { tile: worldTileAtPointer(e.clientX, e.clientY), done: false };
    if (Date.now() < suppressClickUntil) return;
    // Legacy browsers synthesize a click after a touch tap WITHOUT a
    // pointerType for the guard below to catch. For plain walking that
    // duplicate was benign (same route); with use-with it would walk the
    // player toward the tile they just targeted — so any click landing
    // right after a processed tap is dropped by timestamp too.
    if (Date.now() - lastTouchTapAt < SYNTHESIZED_CLICK_MS) return;
    const pointerType = (e as PointerEvent).pointerType;
    if (pointerType && pointerType !== 'mouse') return;
    if (again?.done) return; // The first one did it: a second would close the door, stop the attack or aim a rune at itself.
    if (aiming()) {
      if (firstClick) firstClick.done = true;
      if (meantForArmed()) fireArmed(e.clientX, e.clientY);
      return;
    }
    if (opts.oneButton) {
      if (firstClick) firstClick.done = true;
      if (!again) smartTouchTap(e.clientX, e.clientY);
      return;
    }
    // A second walk would lead past the body that the double-click opens, or out of the doorway again.
    if (again && tileHasItem(again.tile, id => isContainerItem(id) || isDoor(id))) {
      if (tileHasItem(again.tile, isDoor)) opts.onMouseNote?.('door');
      return;
    }
    const seen = seenAt(e.clientX, e.clientY);
    const done = act(deedOf('left', seen.what), seen, { by: 'mouse', x: e.clientX, y: e.clientY });
    if (firstClick) firstClick.done = done;
    if (done) return;
    const note = classicControls() ? noteAt(e.clientX, e.clientY) : null;
    const walks = walkTo(e.clientX, e.clientY, seen.what === 'aim' && !classicControls());
    if (!(note && opts.onMouseNote?.(note)) && !walks) opts.onNoWay?.();
  };

  /** What the right button would do here, for somebody who tries it with the left one. */
  function noteAt(clientX: number, clientY: number): MouseNote | null {
    const id = creatureMeant(clientX, clientY);
    if (id !== null) {
      const { x, y, z } = world.getCreature(id) ?? { x: NaN, y: NaN, z: NaN };
      if (!isWithinReach({ x, y, z })) return null;
      return protocol.creature.isMonsterId(id) ? 'attack' : protocol.creature.isNpcId(id) ? 'talk' : null;
    }
    const tile = useTileAtPointer(clientX, clientY), verb = directUseItem(tile)?.verb;
    if (!isWithinReach(tile)) return null;
    if (tileHasItem(tile, isDoor)) return verb === 'Open' ? 'door' : null; // Through an open one a click just walks.
    return verb === 'Climb' ? 'climb' : verb === 'Use' ? 'use' : null;
  }

  /** What one click uses there, when that is certain. */
  function clickTarget(position: WirePosition): (TileThing & { verb: UseVerb | null }) | null {
    const target = directUseItem(position);
    if (target) return target.verb || itemForcesUse(target.thingId) ? target : null;
    const tile = world.getTile(position.x, position.y, position.z);
    const thing = itemAt(position, tile && world.groundUseStackPos(tile, hasServerAction));
    if (!thing || opts.objectRoles?.lights?.has(thing.thingId)) return thing && { ...thing, verb: 'Use' };
    // Below something without a use of its own a door can be closed too, where the server goes by the place that is sent.
    const door = protocol.actions.usesSentStack && !tileAimItem(position) ? topStackItemAtTile(position, isDoor) : null;
    const closing = itemAt(position, door?.stackPos);
    return closing && { ...closing, verb: useVerbOf(closing.thingId) };
  }

  /** The server walks there first when it is farther away, and drops the use when the player goes elsewhere. */
  function useAtOnce(position: WirePosition): boolean {
    const near = isWithinReach(position), way = ropeWay(position);
    if (way) {
      letServerWalk(position);
      return useRope(way);
    }
    if (near && armTileUseWith(position)) return true;
    const target = clickTarget(position);
    if (!target || datIndex?.get(target.thingId)?.attrs.has(DatAttr.MultiUse)) return false;
    if (target.verb === 'Eat' && near) eatFood(target); else useThere(target);
    return true;
  }
  function useThere(target: ThingRef): boolean {
    letServerWalk(target.position);
    return sendUseItem(target);
  }

  /** Before a use from afar: the server walks there, so every route of our own ends. */
  function letServerWalk(position: WirePosition): void {
    if (isWithinReach(position)) return;
    opts.onTapWalk?.();
    opts.onManualRoute?.();
    opts.onServerWalk?.();
  }

  const onMouse = (press: Exclude<MousePress, 'left'>, e: MouseEvent): void => {
    const { clientX: x, clientY: y } = e, aimed = aiming();
    firstClick = null;
    if (aimed) {
      // The right button is in it, also when both were pressed and it went up first.
      if (e.button === 2 || press === 'shift' && !e.shiftKey) disarm(); else if (meantForArmed()) fireArmed(x, y);
    } else if (inPlayArea(e)) {
      const seen = seenAt(x, y, press), at = { by: 'mouse', x, y } as const;
      if (!act(deedOf(press, seen.what), seen, at)) openMenu(at);
    }
    pressed = null;
  };
  // Before the listeners below: it keeps a click from them that has had its answer.
  const mouse = opts.oneButton ? null : onMousePress(canvas, onMouse, undefined, MOVE_TOLERANCE_PX);
  const onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
    if ((e as PointerEvent).pointerType !== 'touch' && e.ctrlKey) clearDrag(); // On a Mac it can be Ctrl and the left button.
  };
  const onDblClick = (e: MouseEvent): void => {
    if (!inPlayArea(e) || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    const first = firstClick;
    firstClick = null;
    if (first?.done) return;
    const tile = first?.tile ?? worldTileAtPointer(e.clientX, e.clientY);
    if (!tileHasItem(tile, isContainerItem)) return;
    letServerWalk(tile);
    useItemAtTile(tile);
  };

  // Touch: a press that stays (holdPress.ts) without wandering opens the menu. The press
  // is bound to one pointerId — a second finger (e.g. on the joystick)
  // must neither cancel the timer nor hijack the press position.
  let stopHold: ReturnType<typeof afterHold> | null = null;
  let pressX = 0;
  let pressY = 0;
  let activePointerId: number | null = null;
  /** The finger that was held until the menu opened, until it is lifted: that does nothing any more. */
  let held: PointerEvent | null = null;
  let dragPointerId: number | null = null;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragItem: FloorThing | null = null;
  let dragging = false;
  let suppressClickUntil = 0;
  let dragMarker: HTMLElement | null = null;
  let dropMarker: HTMLElement | null = null;

  const clearDrag = (): void => {
    if (dragging && dragItem && 'creatureId' in dragItem) pushes.aim(null);
    dragPointerId = null;
    dragItem = null;
    dragging = false;
    if (!armed) canvas.style.cursor = '';
    dragMarker?.remove();
    dropMarker?.remove();
    dragMarker = null;
    dropMarker = null;
  };

  const updateDragMarkers = (event: PointerEvent): void => {
    const { clientX, clientY } = event;
    if (dragMarker) {
      dragMarker.style.left = `${clientX}px`;
      dragMarker.style.top = `${clientY}px`;
    }
    if (inPlayArea(event)) markDropTile(clientX, clientY);
    else markTile(null);
  };
  const markDropTile = (clientX: number, clientY: number): void => {
    if (!dropMarker) {
      ensureDragStyles();
      dropMarker = document.body.appendChild(document.createElement('div'));
      dropMarker.className = 'world-item-drop';
    }
    placeMarker(dropMarker, worldTileAtPointer(clientX, clientY));
  };
  function placeMarker(marker: HTMLElement, destination: WirePosition): void {
    const camera = opts.getSelfRenderPos?.() ?? { x: world.playerX, y: world.playerY };
    const zoom = app.stage?.scale?.x || 1;
    const tilePx = TILE_SIZE * zoom;
    const area = getPlayArea(app);
    const centerX = area.x + area.width / 2 + (destination.x - camera.x) * tilePx;
    const centerY = area.y + area.height / 2 + (destination.y - camera.y) * tilePx;
    const rect = canvas.getBoundingClientRect();
    marker.style.left = `${rect.left + centerX * (rect.width / app.screen.width)}px`;
    marker.style.top = `${rect.top + centerY * (rect.height / app.screen.height)}px`;
    marker.dataset.position = `${destination.x},${destination.y},${destination.z}`;
  }
  const markTile = (event: MouseEvent | null): void => {
    if (event && tileUnder(event)) { markDropTile(event.clientX, event.clientY); return; }
    dropMarker?.remove();
    dropMarker = null;
  };
  const cancelPress = (e?: PointerEvent): void => {
    if (e && e.pointerId !== activePointerId) return;
    stopHold?.();
    stopHold = null;
    activePointerId = null;
    pressed = null;
  };
  /** On a page that stood still the menu can open before a short press is heard to be over: nobody asked for that one. */
  const endHold = (e: PointerEvent): void => {
    if (held && !longEnough(held, e)) menu?.close();
    held = null;
  };
  const onPointerDown = (e: PointerEvent): void => {
    if (e.isPrimary) held = null; // Whatever became of the last one, this is a new first finger.
    if (activePointerId === null) pressed = null; // A second finger leaves the first one alone.
    if (e.button !== 0 && !(e.button === 2 && e.pointerType === 'mouse') || !inPlayArea(e)) return;
    if (activePointerId === null) {
      const { clientX: x, clientY: y } = e;
      const creature = creatureAtPointer(x, y), at = creature === null ? undefined : world.getCreature(creature);
      pressed = { x, y, creature, stood: at && { x: at.x, y: at.y }, useWith: useWithCreatureAt(x, y), armed };
    }
    if (e.button !== 0) return;
    // A mouse with all its buttons drags in itemDrag.ts, also into bags and out of them.
    if (!armed && dragPointerId === null && (e.pointerType !== 'mouse' || opts.oneButton)) {
      dragItem = floorThing(worldTileAtPointer(e.clientX, e.clientY));
      if (dragItem) {
        dragPointerId = e.pointerId;
        dragStartX = e.clientX;
        dragStartY = e.clientY;
      }
    }
    if (e.pointerType !== 'touch' && !opts.oneButton) return;
    if (activePointerId !== null) return; // a press is already in flight
    activePointerId = e.pointerId;
    pressX = e.clientX;
    pressY = e.clientY;
    stopHold = afterHold(e, up => {
      stopHold = null;
      activePointerId = null;
      clearDrag();
      held = e;
      // While armed, holding is the touch "never mind" — no menu.
      if (aiming()) disarm();
      else openMenu({ by: 'finger', x: pressX, y: pressY, pointer: up ? undefined : e.pointerId });
      pressed = null;
    });
  };
  const onPointerMove = (e: PointerEvent): void => {
    if (e.pointerId === dragPointerId && dragItem) {
      const moved = Math.abs(e.clientX - dragStartX) > MOVE_TOLERANCE_PX
        || Math.abs(e.clientY - dragStartY) > MOVE_TOLERANCE_PX;
      if (moved && !dragging) {
        dragging = true;
        cancelPress(e);
        pressed = null;
        ensureDragStyles();
        if ('creatureId' in dragItem) {
          pushes.aim(dragItem);
          canvas.style.cursor = 'crosshair';
        } else {
          dragMarker = document.createElement('div');
          dragMarker.className = 'world-item-drag';
          document.body.append(dragMarker);
          canvas.style.cursor = 'grabbing';
        }
        try { canvas.setPointerCapture(e.pointerId); } catch { /* unsupported in test/old WebKit */ }
      }
      if (dragging) {
        e.preventDefault();
        updateDragMarkers(e);
        return;
      }
    }
    if (stopHold === null || e.pointerId !== activePointerId) return;
    if (Math.abs(e.clientX - pressX) > MOVE_TOLERANCE_PX || Math.abs(e.clientY - pressY) > MOVE_TOLERANCE_PX) {
      cancelPress(e);
    }
  };
  // A release while the long-press timer is still pending and the
  // finger hasn't wandered is a TAP → walk there. (Touch only — mouse
  // walks via the click handler, which ignores synthesized post-touch
  // clicks by pointerType.)
  const onPointerUp = (e: PointerEvent): void => {
    // A finger stays with the canvas until it is lifted, also over a button or a window: that is not the world.
    const onWorld = inPlayArea(e) && (document.elementFromPoint(e.clientX, e.clientY) ?? canvas) === canvas;
    if (e.pointerId === activePointerId && !dragging && onWorld
      && Math.abs(e.clientX - pressX) <= MOVE_TOLERANCE_PX && Math.abs(e.clientY - pressY) <= MOVE_TOLERANCE_PX) stopHold?.(e);
    if (e.pointerId === held?.pointerId) {
      endHold(e);
      if (e.pointerType === 'touch') lastTouchTapAt = Date.now();
      else suppressClickUntil = Date.now() + SYNTHESIZED_CLICK_MS;
      return;
    }
    if (!onWorld) {
      if (e.pointerId === dragPointerId) {
        if (dragging && dragItem && 'item' in dragItem) opts.onDropBeside?.(dragItem, e);
        clearDrag();
      }
      cancelPress(e);
      return;
    }
    if (e.pointerId === dragPointerId && dragItem && dragging) {
      const item = dragItem;
      const destination = worldTileAtPointer(e.clientX, e.clientY);
      if (!sameTile(destination, item.position)) {
        const sent = 'creatureId' in item ? pushes.push(item, destination) : moveFloorItem(item, destination);
        if (!sent) tooLate();
      }
      if (e.pointerType === 'touch') lastTouchTapAt = Date.now();
      else suppressClickUntil = Date.now() + SYNTHESIZED_CLICK_MS;
      clearDrag();
      cancelPress(e);
      return;
    }
    if (e.pointerId === dragPointerId) clearDrag();
    const wasTap =
      e.pointerType === 'touch' &&
      e.pointerId === activePointerId &&
      stopHold !== null &&
      Math.abs(e.clientX - pressX) <= MOVE_TOLERANCE_PX &&
      Math.abs(e.clientY - pressY) <= MOVE_TOLERANCE_PX;
    if (wasTap) {
      lastTouchTapAt = Date.now();
      if (!aiming()) smartTouchTap(e.clientX, e.clientY);
      else if (meantForArmed()) fireArmed(e.clientX, e.clientY);
    }
    const was = pressed;
    cancelPress(e); // Last: the tap still asks what it went down on, and so does the click of a TV's pointer.
    if (e.pointerType !== 'touch') pressed = was;
  };
  const onPointerCancel = (e: PointerEvent): void => {
    if (e.pointerId === held?.pointerId) endHold(e);
    cancelPress(e);
    if (activePointerId === null) pressed = null;
    if (e.pointerId === dragPointerId) clearDrag();
  };

  window.addEventListener('keydown', cancelPush, true);
  window.addEventListener('click', cancelPush, true);
  canvas.addEventListener('click', onClick);
  canvas.addEventListener('contextmenu', onContextMenu);
  canvas.addEventListener('dblclick', onDblClick);
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointercancel', onPointerCancel);

  const { browseField } = protocol;
  return {
<<<<<<< HEAD
    describeTile, useVerbOf, useTile, useAnswered, openTile, containersOn, openThing, lookAtTile, lookAtCreature, lookAtSelf, walkRoute, floorItem: pickupItem, moveFloorItem, rotateTile, useWithTile, useWithCreature, useWithBattleTarget,
    browseField: browseField && (position => {
      if (aiming() || !topMoveableItemAtTile(position)) return false;
      letServerWalk(position);
      return send(browseField(position));
    }),
=======
    describeTile, useVerbOf, useTile, useAnswered, openTile, containersOn, openThing, lookAtTile, lookAtCreature, lookAtSelf, walkRoute, floorItem, moveFloorItem, rotateTile, useWithTile, useWithCreature, useWithBattleTarget,
>>>>>>> origin/reconnect-fight-bags
    get useWithArmed() { return armed?.kind === 'use'; },
    get useWithItem() { return armed?.kind === 'use' ? armed.from.thingId : null; },
    armUseWith, armTileUseWith,
    cancelUseWith,
    armTrade,
    cancelTrade,
    armMove, armDrop, armPush, pushes, canThrowTo,
    tileUnder, placeOnFloor, markTile,
    floorItemUnder: event => {
      const tile = armed ? null : tileUnder(event);
      return tile && floorThing(tile);
    },
    get isArmed() { return armed !== null; },
    cancelArmed: disarm,
    tooLate,
    armPartner,
    offerItem,
    destroy: () => {
      disarm();
      menu?.close();
      cancelPress();
      clearDrag();
      pushes.destroy();
      window.removeEventListener('keydown', cancelPush, true);
      window.removeEventListener('click', cancelPush, true);
      mouse?.destroy();
      canvas.removeEventListener('click', onClick);
      canvas.removeEventListener('contextmenu', onContextMenu);
      canvas.removeEventListener('dblclick', onDblClick);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', onPointerCancel);
    },
  };
}
