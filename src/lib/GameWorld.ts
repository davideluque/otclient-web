import type { NpcHearing } from './npcEarshot';
import type { InputPacket } from './net/common/InputPacket';
import type { PacketDispatcher } from './net/common/PacketDispatcher';
import type {
  GameProtocol, MapTile, MapCreature, CreatureMarkers, CreatureMarkerUpdate,
  MagicEffectEvent, AnimatedTextEvent, DistanceShotEvent, CreatureSquareEvent,
} from './net/common/types';
import type { ResolvedTile } from './tileMap';
import { TileIndex } from './tileIndex';
import type { ThingType } from './dat';
import { DatAttr } from './dat';
import { directionFromStepDelta } from './player';

type CardinalMove = 'north' | 'east' | 'south' | 'west';

interface TilePosition {
  x: number;
  y: number;
  z: number;
}

interface TileSliceBounds {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

const PLAYER_STEP_DELTA = {
  north: { dx: 0, dy: -1 },
  east: { dx: 1, dy: 0 },
  south: { dx: 0, dy: 1 },
  west: { dx: -1, dy: 0 },
} as const;

// The client sees an 18×14 tile window around the player: 8 west + self +
// 9 east, 6 north + self + 7 south. These offsets bound every map slice.
const VIEWPORT_WEST = 8;
const VIEWPORT_EAST = 9;
const VIEWPORT_NORTH = 6;
const VIEWPORT_SOUTH = 7;

// Transient-effect lifetimes, exported for the renderer (it prunes on
// them via pruneEffects and animates within them). Magic effects get a
// generous fixed window — the renderer drops each one earlier, when its
// own .dat animation finishes.
export const MAGIC_EFFECT_TTL_MS = 1000;
export const ANIMATED_TEXT_TTL_MS = 1000;
/** Experience, body, loot mark and removal of one death are sent together. */
const SAME_DEATH_MS = 250;
export const DISTANCE_SHOT_TTL_MS = 300;
/**
 * How long a 0x86 square stays after the server last sent it. The original client keeps it about
 * a second. A server that wants a lasting mark renews it once a second (the 8.60 server does, for
 * players who fight each other), so the margin covers a renewal that comes a little late (#850).
 */
export const CREATURE_SQUARE_TTL_MS = 1200;
/** The black square: this creature just attacked the player, also when it missed. */
const ATTACKER_SQUARE = 0;

function isAdjacentStep(from: TilePosition, to: TilePosition): boolean {
  return from.z === to.z
    && Math.abs(to.x - from.x) <= 1
    && Math.abs(to.y - from.y) <= 1;
}

export interface WorldCreature extends CreatureMarkers {
  id: number;
  name: string;
  x: number;
  y: number;
  z: number;
  direction: number;
  health: number;
  speed: number;
  outfit: MapCreature['outfit'];
  /** Light emitted by the creature (torch in hand, fire fields…); 0 = none. */
  lightLevel: number;
  /** 7.6 palette index for the creature's light tint. */
  lightColor: number;
  /** performance.now()-style stamp of the last confirmed step (for walk animation). */
  lastMoveAt?: number;
  /**
   * Tile the last confirmed step departed from (same z) — the renderer
   * interpolates screen positions from here to (x, y) over the step
   * duration. Unset (or a >1-tile delta / z change) means teleport: snap.
   */
  fromX?: number;
  fromY?: number;
}

/**
 * Maintains the live game world state: tiles, creatures, and player position.
 * Registers handlers on the PacketDispatcher to receive server updates.
 */
/** touch() key for the player's position and the map window around it. */
const SELF_POSITION = -1;

export class GameWorld {
  private tiles = new TileIndex<MapTile>();
  // Two sparse exceptions to visiting just the open ground. A picture can
  // reach out of its cell and a light can shine even from a hidden tile.
  readonly overhangs = new TileIndex<MapTile>();
  private readonly lamps = new TileIndex<ResolvedTile>();
  readonly lightTiles = { tilesInRegion: this.lamps.region.bind(this.lamps) };

  /** How far NPCs hear on this server, set by the host (npcEarshot.ts). */
  npcHears: NpcHearing | undefined;

  /** Creatures indexed by creature ID. */
  private creatures = new Map<number, WorldCreature>();

  /**
   * Names learned from UNKNOWN-form (0x61) adds, kept even after the
   * creature leaves the registry. Floor changes remove the creature from
   * its old tile (0x6C, which evicts the registry entry) and re-add it
   * in KNOWN form (0x62, no name on the wire) — without this memory the
   * name comes back empty ("my name disappears when I go down a floor").
   * The server nominates an identity to forget when its dictionary fills.
   */
  private knownCreatureNames = new Map<number, string>();
  /** Said once, like the name. */
  private knownGuildmates = new Set<number>();

  /** The local player's creature ID (set by SelfAppear). */
  playerCreatureId = 0;

  /** Player position. */
  playerX = 0;
  playerY = 0;
  playerZ = 7;

  /**
   * Count of confirmed self steps (position actually changed). The walk
   * controller uses this to attribute confirmations to its outstanding
   * sends — with one-step lookahead there can be two in flight, and
   * position snapshots alone can't tell how many landed.
   */
  selfSteps = 0;

  /**
   * Callback when map or creatures change. Fires once per server packet,
   * after all of its messages: a packet moving thirty creatures used to
   * run thirty renderer updates in one task (#690).
   */
  onChange: (() => void) | null = null;
  /** Packets being dispatched (0 or 1) and whether one changed the world. */
  private changeBatch = 0;
  private changePending = false;
  /**
   * Creatures (by id) and the player's position (SELF_POSITION) changed
   * since the last onChange inside the current packet.
   */
  private readonly touched = new Set<number>();
  /**
   * Callback when a 0x6C removes the player's own creature. Teleports and
   * surface-to-underground steps also do this and re-add the player right
   * after, so listeners must wait before treating it as the session ending.
   */
  onSelfRemoved: (() => void) | null = null;

  /** Callback when a creature without health left its tile: it died, and its body, if any, is there by now. */
  onCreatureDied: ((creature: WorldCreature) => void) | null = null;
  onAttackedBy: ((creatureId: number) => void) | null = null;
  onPlayerAttacked: (() => void) | null = null;
  /** The player changed how they look. */
  onSelfOutfit: (() => void) | null = null;
  /** The player's skull, from a marker update or a fresh description of the player. */
  onSelfSkull: ((skull: CreatureMarkers['skull']) => void) | null = null;

  /**
   * Callback when the server cancels a walk (0xB5). The movement binding
   * points this at the walk controller so it flushes its pipeline
   * immediately instead of waiting out the step timeout.
   */
  onCancelWalk: ((direction: number) => void) | null = null;

  /**
   * Bumped whenever tile contents change (not on creature-only updates).
   * Lets the renderer skip full repaints for creature moves, which fire
   * `onChange` far more often than the map actually changes.
   */
  tileRevision = 0;

  /**
   * Per-floor counterparts of tileRevision, keyed by z (absent = 0).
   * Additive — the global counter stays for whole-map consumers; these
   * let a multi-floor renderer rebuild only the floors that changed.
   */
  tileRevisionByZ = new Map<number, number>();

  /**
   * Bumped whenever creature state changes (position, direction, health,
   * outfit, speed, appear/disappear) — the creature-layer counterpart of
   * tileRevision, so the renderer can key its repaints on both.
   */
  creatureRevision = 0;

  /**
   * Ambient world light from 0x82: level 0–255 (the server's day/night
   * cycle; ~250 full day, ~40 night) and a 7.6 palette color index.
   * Defaults to full daylight until the server says otherwise — the
   * 0x82 always arrives right after login.
   */
  worldLight = { level: 250, color: 0xd7 };

  // ── Transient combat effects ───────────────────────────────────────
  // Render state, not world truth: each entry carries its
  // performance.now() birth stamp and lives until the renderer prunes
  // it (pruneEffects). Arrivals fire onChange so an idle renderer
  // wakes, exactly like speech bubbles do.

  /** Live 0x83 effects (spell hits, poofs) with their start stamps. */
  magicEffects: Array<MagicEffectEvent & { startedAt: number }> = [];

  /** Live 0x84 floating texts (damage/heal numbers, exp). */
  animatedTexts: Array<AnimatedTextEvent & { startedAt: number }> = [];

  /** Live 0x85 projectiles mid-flight. */
  distanceShots: Array<DistanceShotEvent & { startedAt: number }> = [];

  /**
   * The 0x86 squares, by creature: each creature has its own, as in the
   * original client. A server marks several at once (every monster that
   * attacks the player, both players of a fight), and one shared square
   * jumped between them (#850).
   */
  creatureSquares = new Map<number, { color: number; until: number }>();

  /**
   * While true, syncSelfCreature records no glide origin. Set by
   * handleFloorChange and cleared in a microtask: the 0x65–0x68 resync
   * slices embedded in (and trailing) a floor-change message dispatch
   * synchronously in the same task, so exactly the transition's syncs
   * snap and the first real step afterwards glides again.
   */
  private snapSelfSync = false;

  /**
   * Where self stood before a north/south slice, until the frame ends. A
   * diagonal step arrives as a row slice and then a column slice in one
   * frame (sendMoveCreature), so a column slice in the same frame
   * finishes that step instead of counting as another one.
   */
  private diagonalOrigin: TilePosition | null = null;
  /**
   * The row slice of a diagonal left its step uncounted because the
   * column slice follows in the same packet: the column slice counts it
   * and notifies, so nothing reconciles against the intermediate tile.
   */
  private diagonalUncounted = false;
  private cancelDiagonalFrame: (() => void) | null = null;
  private dispatcher: PacketDispatcher | null = null;

  /**
   * A floor-change frame contains temporary perspective corrections before
   * the trailing movement slices reach the real destination. Rendering any
   * intermediate position feeds bogus tiles into the movement playout buffer.
   */
  private floorChangeNotifyPending = false;

  private protocol: GameProtocol;

  /** Client-ID → ThingType, for stack-order classification of items. */
  private datIndex: Map<number, ThingType> | null = null;

  constructor(protocol: GameProtocol) {
    this.protocol = protocol;
  }

  /**
   * Lets the world classify items into the server's stack sections
   * (ground / top items / down items) when inserting 0x6A adds. Without
   * it, adds fall back to the down-item section — right for the common
   * runtime adds (splashes, corpses, dropped loot).
   */
  setDatIndex(index: Map<number, ThingType>): void {
    this.datIndex = index;
    // The first map description can arrive before the atlas.
    for (const tile of this.tiles.values()) this.indexTile(tile);
  }

  private indexTile({ x, y, z }: TilePosition): void {
    const tile = this.tiles.get(x, y, z);
    let overhang = false, light = false;
    if (tile) {
      for (const item of tile.items) {
        const type = this.datIndex?.get(item.id);
        if (!type) continue;
        const { attrs, frameGroup } = type;
        if (frameGroup?.width > 1 || frameGroup?.height > 1 || attrs.has(DatAttr.Displacement)
            || (tile.items.length > 1 && attrs.has(DatAttr.Elevation))) overhang = true;
        if (attrs.has(DatAttr.Light)) light = true;
      }
    }
    if (tile && overhang) this.overhangs.set(tile);
    else this.overhangs.delete(x, y, z);
    if (tile && light) this.lamps.set(this.resolveTile(tile));
    else this.lamps.delete(x, y, z);
  }

  // ── Tile stack helpers ─────────────────────────────────────────────
  // `tile.things` mirrors the server stack exactly (otserv
  // Tile::__getIndexOfThing order: ground, top items, creatures, down
  // items), so wire stack positions index it directly. The items/
  // creatures views are rebuilt after every mutation.

  private static syncTileViews(tile: MapTile): void {
    tile.items = [];
    tile.creatures = [];
    for (const t of tile.things) {
      if (t.kind === 'item') tile.items.push(t.item);
      else tile.creatures.push(t.creature);
    }
  }

  /**
   * The server's topOrder for an item: ground 0, ground border 1,
   * on-bottom 2, on-top 3; 4 = regular down item. Unknown IDs (no dat
   * yet) classify as down items.
   */
  private topOrder(clientId: number): number {
    const thing = this.datIndex?.get(clientId);
    if (!thing) return 4;
    if (thing.attrs.has(DatAttr.Ground)) return 0;
    if (thing.attrs.has(DatAttr.GroundBorder)) return 1;
    if (thing.attrs.has(DatAttr.OnBottom)) return 2;
    if (thing.attrs.has(DatAttr.OnTop)) return 3;
    return 4;
  }

  /** Index where the creature section starts (first creature, or the
   *  boundary between top items and down items). */
  private creatureSectionStart(tile: MapTile): number {
    let i = 0;
    for (const t of tile.things) {
      if (t.kind === 'creature') return i;
      if (this.topOrder(t.item.id) >= 4) return i;
      i++;
    }
    return i;
  }

  groundUseStackPos(tile: MapTile, hasScript?: (id: number) => boolean): number | null {
    return this.protocol.actions.groundUseStack(tile, id => this.topOrder(id), hasScript);
  }

  /** Index just past the last creature (where down items begin). */
  private downSectionStart(tile: MapTile): number {
    let i = this.creatureSectionStart(tile);
    while (i < tile.things.length && tile.things[i].kind === 'creature') i++;
    return i;
  }

  /**
   * A tile's items from the bottom up. The server lists down items newest
   * first, so what was put on top of a table would paint underneath it.
   */
  paintOrder(items: MapTile['items']): MapTile['items'] {
    if (items.length < 2 || !this.datIndex) return items;
    const down = items.findIndex((item) => this.topOrder(item.id) >= 4);
    // Nothing to turn around with fewer than two down items.
    if (down < 0 || down >= items.length - 1) return items;
    return [...items.slice(0, down), ...items.slice(down).reverse()];
  }

  /** Stack position selected by a ground-item move. The first down item
   * sits after ground, top items, and creatures in server order. */
  topDownItemStackPos(tile: MapTile): number | null {
    const index = this.downSectionStart(tile);
    return index < tile.things.length ? index : null;
  }

  /** Add an arriving creature where the server's stack has it. */
  private insertCreature(tile: MapTile, creature: MapCreature): void {
    const at = this.protocol.map.newCreature === 'first' ? this.creatureSectionStart(tile) : this.downSectionStart(tile);
    tile.things.splice(at, 0, { kind: 'creature', creature });
    GameWorld.syncTileViews(tile);
  }

  /** Mirror of otserv Tile::__addThing for items. */
  private insertItem(tile: MapTile, item: MapTile['items'][number]): void {
    const order = this.topOrder(item.id);
    if (order >= 4) {
      // downItems.insert(begin): newest down item right after creatures.
      tile.things.splice(this.downSectionStart(tile), 0, { kind: 'item', item });
    } else {
      // Top section: insert before the first top item with a HIGHER
      // topOrder (otserv keeps topItems sorted by it); ground replaces
      // slot 0 territory by ordering naturally.
      const boundary = this.creatureSectionStart(tile);
      let at = 0;
      while (at < boundary) {
        const t = tile.things[at];
        if (t.kind === 'item' && this.topOrder(t.item.id) > order) break;
        at++;
      }
      tile.things.splice(at, 0, { kind: 'item', item });
    }
    GameWorld.syncTileViews(tile);
  }

  /** Remove the stack entry at a wire stack position. Returns it. */
  private removeAtStackPos(tile: MapTile, stackPos: number): MapTile['things'][number] | undefined {
    // splice() treats negative starts as from-the-end — a -1 from a
    // failed findIndex would silently eat the LAST stack entry.
    if (stackPos < 0 || stackPos >= tile.things.length) return undefined;
    const [removed] = tile.things.splice(stackPos, 1);
    if (removed) GameWorld.syncTileViews(tile);
    return removed;
  }

  /** Remove a creature from a tile's stack by id (server order kept). */
  private removeCreatureFromTile(tile: MapTile, creatureId: number): MapCreature | undefined {
    const i = tile.things.findIndex((t) => t.kind === 'creature' && t.creature.id === creatureId);
    if (i === -1) return undefined;
    const removed = tile.things.splice(i, 1)[0];
    GameWorld.syncTileViews(tile);
    return removed.kind === 'creature' ? removed.creature : undefined;
  }

  /** onChange now, or at the end of the packet being dispatched. */
  private notifyChange(): void {
    if (this.changeBatch > 0) this.changePending = true;
    else this.onChange?.();
  }

  /** Deliver a deferred onChange now, mid-packet. */
  private flushChange(): void {
    this.touched.clear();
    if (!this.changePending) return;
    this.changePending = false;
    this.onChange?.();
  }

  /**
   * Called by every handler BEFORE it changes anything (revision counters
   * included) with the creatures it is about to change, and SELF_POSITION
   * when it moves the player or the map. When any of them already changed
   * earlier in this packet, that change is delivered first: the renderer
   * samples one state per onChange, so two changes of one creature folded
   * together lose a glide, a revision or a step origin. Changes to
   * different creatures still share one onChange.
   */
  private touch(...keys: number[]): void {
    if (this.changeBatch === 0) return;
    if (keys.some((k) => this.touched.has(k))) this.flushChange();
    for (const k of keys) this.touched.add(k);
  }

  /** Mark keys touched without flushing (the second half of one move). */
  private touchQuietly(...keys: number[]): void {
    if (this.changeBatch === 0) return;
    for (const k of keys) this.touched.add(k);
  }

  private static creatureIds(tiles: Iterable<MapTile>): number[] {
    const ids: number[] = [];
    for (const tile of tiles) for (const c of tile.creatures) ids.push(c.id);
    return ids;
  }

  registerHandlers(dispatcher: PacketDispatcher): void {
    this.dispatcher = dispatcher;
    dispatcher.setPacketBounds({
      begin: () => { this.changeBatch++; },
      end: () => {
        if (--this.changeBatch > 0) return;
        this.flushChange();
      },
    });
    const op = this.protocol.serverOpcodes;
    dispatcher.on(op.MapDescription, (p) => this.handleMapDescription(p));
    dispatcher.on(op.MoveNorth, (p) => this.handlePlayerMove(p, 'north'));
    dispatcher.on(op.MoveEast, (p) => this.handlePlayerMove(p, 'east'));
    dispatcher.on(op.MoveSouth, (p) => this.handlePlayerMove(p, 'south'));
    dispatcher.on(op.MoveWest, (p) => this.handlePlayerMove(p, 'west'));
    dispatcher.on(op.CreatureMove, (p) => this.handleCreatureMove(p));
    dispatcher.on(op.SelfAppear, (p) => this.handleSelfAppear(p));
    dispatcher.on(op.TileUpdate, (p) => this.handleTileUpdate(p));
    dispatcher.on(op.TileAddThing, (p) => this.handleTileAddThing(p));
    dispatcher.on(op.TileTransformThing, (p) => this.handleTileTransformThing(p));
    dispatcher.on(op.TileRemoveThing, (p) => this.handleTileRemoveThing(p));
    dispatcher.on(op.CreatureHealth, (p) => this.handleCreatureHealth(p));
    dispatcher.on(op.CreatureOutfit, (p) => this.handleCreatureOutfit(p));
    dispatcher.on(op.CreatureSkull, p => this.updateMarkers(this.protocol.creature.parseSkull(p)));
    dispatcher.on(op.CreatureShield, p => this.updateMarkers(this.protocol.creature.parseShield(p)));
    dispatcher.on(op.CreatureSpeed, (p) => this.handleCreatureSpeed(p));
    dispatcher.on(op.FloorChangeUp, (p) => this.handleFloorChange(p, -1));
    dispatcher.on(op.FloorChangeDown, (p) => this.handleFloorChange(p, +1));
    // Registered after registerWireSkips, so these override the skips
    // (PacketDispatcher.on is a Map.set) — same pattern as the chat
    // binding.
    dispatcher.on(op.WorldLight, (p) => this.handleWorldLight(p));
    dispatcher.on(op.CreatureLight, (p) => this.handleCreatureLight(p));
    dispatcher.on(op.CancelWalk, (p) => this.handleCancelWalk(p));
    dispatcher.on(op.MagicEffect, (p) => this.handleMagicEffect(p));
    dispatcher.on(op.AnimatedText, (p) => this.handleAnimatedText(p));
    dispatcher.on(op.DistanceShot, (p) => this.handleDistanceShot(p));
    dispatcher.on(op.CreatureSquare, (p) => this.handleCreatureSquare(p));
  }

  /**
   * 0xB5 — the server rejected or aborted a walk. Carries the direction
   * the player is facing server-side (a blocked step still turns the
   * character); snap to it so the client doesn't stay mid-turn.
   */
  private handleCancelWalk(packet: InputPacket): void {
    const { direction } = this.protocol.player.parseCancelWalk(packet);
    // A step confirmed earlier in this packet must reach the renderer's
    // pre-walk reconciliation before the cancel drops the prediction.
    this.touch(SELF_POSITION, this.playerCreatureId);
    const wc = this.creatures.get(this.playerCreatureId);
    if (wc) wc.direction = direction;
    const tile = this.getTile(this.playerX, this.playerY, this.playerZ);
    const tc = tile?.creatures.find((c) => c.id === this.playerCreatureId);
    if (tc) tc.direction = direction;
    this.creatureRevision++;
    this.notifyChange();
    this.onCancelWalk?.(direction);
  }

  /** The puff over my own character that a server sends for a refused cast, for one that never left. Only this player sees it. */
  puff(): void {
    this.magicEffects.push({ x: this.playerX, y: this.playerY, z: this.playerZ, effectId: this.protocol.effects.puffEffectId, startedAt: performance.now() });
    this.notifyChange();
  }

  /** 0x83 — a magic effect plays at a position. */
  private handleMagicEffect(packet: InputPacket): void {
    const ev = this.protocol.effects.parseMagicEffect(packet);
    this.magicEffects.push({ ...ev, startedAt: performance.now() });
    this.notifyChange();
  }

  /** 0x84 — floating text (damage/heal numbers) at a position. */
  private handleAnimatedText(packet: InputPacket): void {
    const ev = this.protocol.effects.parseAnimatedText(packet);
    this.animatedTexts.push({ ...ev, startedAt: performance.now() });
    this.notifyChange();
  }

  /** 0x85 — a projectile flies between two positions. */
  private handleDistanceShot(packet: InputPacket): void {
    const ev = this.protocol.effects.parseDistanceShot(packet);
    this.distanceShots.push({ ...ev, startedAt: performance.now() });
    this.notifyChange();
  }

  /** 0x86 — a square around one creature, for a moment; sent again, it stays. */
  private handleCreatureSquare(packet: InputPacket): void {
    const { creatureId, color }: CreatureSquareEvent = this.protocol.effects.parseCreatureSquare(packet);
    this.creatureSquares.set(creatureId, { color, until: performance.now() + CREATURE_SQUARE_TTL_MS });
    if (color === ATTACKER_SQUARE) {
      this.onAttackedBy?.(creatureId);
      this.onPlayerAttacked?.();
    }
    this.notifyChange();
  }

  /**
   * Drop effects whose lifetime has passed. The renderer calls this
   * every frame — expiry is render-driven (like bubble cleanup), so no
   * timers run while the world is idle. Fires no onChange: the caller
   * is already painting.
   */
  pruneEffects(now: number, effectLifetime?: (effectId: number) => number): void {
    if (this.magicEffects.length > 0) {
      this.magicEffects = this.magicEffects.filter((e) => now - e.startedAt < (effectLifetime?.(e.effectId) ?? MAGIC_EFFECT_TTL_MS));
    }
    if (this.animatedTexts.length > 0) {
      this.animatedTexts = this.animatedTexts.filter((e) => now - e.startedAt < ANIMATED_TEXT_TTL_MS);
    }
    if (this.distanceShots.length > 0) {
      this.distanceShots = this.distanceShots.filter((e) => now - e.startedAt < DISTANCE_SHOT_TTL_MS);
    }
    for (const [creatureId, square] of this.creatureSquares) {
      if (now >= square.until) this.creatureSquares.delete(creatureId);
    }
  }

  /** 0x82 — ambient light: the server's day/night cycle. */
  private handleWorldLight(packet: InputPacket): void {
    this.worldLight = this.protocol.map.parseWorldLight(packet);
    this.notifyChange();
  }

  /** 0x8D — a creature's emitted light changed (torch lit/burned out). */
  private handleCreatureLight(packet: InputPacket): void {
    const ev = this.protocol.creature.parseLight(packet);
    const wc = this.creatures.get(ev.creatureId);
    if (!wc) return; // unknown creature — nothing on screen changes
    this.touch(ev.creatureId);
    wc.lightLevel = ev.lightLevel;
    wc.lightColor = ev.lightColor;
    this.creatureRevision++;
    this.notifyChange();
  }

  private updateMarkers({creatureId, markers}: CreatureMarkerUpdate): void {
    const creature = this.creatures.get(creatureId);
    if (!creature) return;
    this.touch(creatureId);
    Object.assign(creature, markers);
    const onTile = this.getTile(creature.x, creature.y, creature.z)?.creatures.find(c => c.id === creatureId);
    if (onTile) Object.assign(onTile, markers);
    if (creatureId === this.playerCreatureId && 'skull' in markers) this.onSelfSkull?.(creature.skull);
    this.creatureRevision++;
    this.notifyChange();
  }

  /** Minimap queues changed locations. Colour resolution and storage happen on its timer.
   * `removed` is true when the server explicitly emptied the location (0x69 with no things). */
  onMapTileChanged?: (position: TilePosition, removed: boolean) => void;

  knownTiles(): Iterable<MapTile> { return this.tiles.values(); }

  private bumpTileRevision(position: TilePosition, removed = false): void {
    const z = position.z;
    if (this.datIndex) this.indexTile(position);
    this.onMapTileChanged?.(position, removed);
    this.tileRevision++;
    this.tileRevisionByZ.set(z, (this.tileRevisionByZ.get(z) ?? 0) + 1);
  }

  getTile(x: number, y: number, z: number): MapTile | undefined {
    return this.tiles.get(x, y, z);
  }

  tileRow(y: number, z: number): ReadonlyMap<number, MapTile> | undefined {
    return this.tiles.row(y, z);
  }

  tilesOnFloor(x1: number, y1: number, x2: number, y2: number, z: number): Iterable<MapTile> {
    return this.tiles.region(x1, y1, x2, y2, z);
  }

  canSee(position: TilePosition): boolean {
    return this.protocol.map.isPositionVisible(this.playerPosition(), position);
  }

  diagonalStepCost(creatureId: number): number {
    return this.protocol.creature.diagonalStepCost(creatureId);
  }

  creatureKind(id: number): 'player' | 'monster' | 'npc' {
    const { isPlayerId, isNpcId } = this.protocol.creature;
    return isPlayerId(id) ? 'player' : isNpcId(id) ? 'npc' : 'monster';
  }

  isNpc(id: number): boolean {
    return id !== this.playerCreatureId && this.creatureKind(id) === 'npc';
  }

  /** The server rounds a step's time up to a multiple of this. */
  get stepBeatMs(): number { return this.protocol.creature.stepBeatMs ?? 1; }

  getCreature(id: number): WorldCreature | undefined {
    return this.creatures.get(id);
  }

  /** Did the server mark the body that just fell here as this player's to loot? Null when it never says. */
  mayLootAt(position: TilePosition): boolean | null {
    const mark = this.protocol.effects.lootableEffectId;
    if (mark === undefined) return null;
    const since = performance.now() - SAME_DEATH_MS;
    return this.magicEffects.some((e) => e.effectId === mark && e.startedAt >= since
      && e.x === position.x && e.y === position.y && e.z === position.z);
  }

  /** Did an experience number appear over the player just now? */
  earnedExperience(): boolean {
    const color = this.protocol.effects.experienceColor;
    const since = performance.now() - SAME_DEATH_MS;
    return color !== undefined && this.animatedTexts.some((t) => t.color === color && t.startedAt >= since
      && t.x === this.playerX && t.y === this.playerY && t.z === this.playerZ);
  }

  getAllCreatures(): WorldCreature[] {
    return [...this.creatures.values()];
  }

  /**
   * Yield live tiles in the region in the shape `renderTileRegion`
   * consumes (the `TileSource` interface). Wire-side item IDs are
   * already the client-side dat IDs, so `clientId` maps 1:1 from
   * `item.id`. `flags` and `floorChange` are absent on the wire —
   * synthesised as `0` / `undefined`; `renderTile` reads neither.
   * Items come in paint order, not in the server's stack order.
   *
   * Creatures aren't yielded here — they need outfit-tint rendering
   * via `renderPlayer`, which is its own concern (separate PR).
   */
  *tilesInRegion(
    x1: number, y1: number, x2: number, y2: number, z: number,
  ): Generator<ResolvedTile> {
    // Row-major (y outer), matching TileMap.tilesInRegion: sprites stack
    // in insertion order, so southern rows must paint after northern ones
    // for 2.5D overlap (trees, wall tops) to layer correctly.
    for (const tile of this.tiles.region(x1, y1, x2, y2, z)) {
      yield this.resolveTile(tile);
    }
  }

  resolveTile(tile: MapTile): ResolvedTile {
    return {
      x: tile.x, y: tile.y, z: tile.z, flags: 0,
      items: this.paintOrder(tile.items).map(item => ({ clientId: item.id, count: item.count })),
    };
  }

  private setTile(tile: MapTile): void {
    this.tiles.set(tile);
    this.bumpTileRevision(tile);
    if (tile.creatures.length > 0) this.creatureRevision++;

    for (const creature of tile.creatures) this.rememberCreatureAt(creature, tile);
  }

  private rememberCreatureAt(creature: MapCreature, position: TilePosition): void {
    if (creature.forgottenId) {
      this.knownCreatureNames.delete(creature.forgottenId);
      this.knownGuildmates.delete(creature.forgottenId);
    }
    if (creature.guildmate) this.knownGuildmates.add(creature.id);
    else if (creature.guildmate === false) this.knownGuildmates.delete(creature.id);
    const known = this.creatures.get(creature.id);
    const name = creature.name || known?.name || this.knownCreatureNames.get(creature.id) || '';
    if (creature.name) this.knownCreatureNames.set(creature.id, creature.name);
    this.creatures.set(creature.id, {
      id: creature.id,
      // KNOWN-form creatures (0x62) omit names; keep the name learned from
      // the UNKNOWN form — surviving registry eviction (see knownCreatureNames).
      name,
      x: position.x,
      y: position.y,
      z: position.z,
      direction: creature.direction,
      health: creature.health,
      speed: creature.speed,
      skull: creature.skull,
      shield: creature.shield,
      sharedExp: creature.sharedExp,
      ...(this.knownGuildmates.has(creature.id) && { guildmate: true }),
      outfit: creature.outfit,
      lightLevel: creature.lightLevel,
      lightColor: creature.lightColor,
    });
    if (creature.id === this.playerCreatureId) this.onSelfSkull?.(creature.skull);
  }

  /**
   * 0x69 — replace one tile's full contents. An empty-marker payload
   * (high byte 0xFF) means the tile is now empty.
   */
  private handleTileUpdate(packet: InputPacket): void {
    const pos = this.protocol.map.parsePosition(packet);
    const tile = this.protocol.map.parseTileReplace(packet, pos);
    const old = this.getTile(pos.x, pos.y, pos.z);
    this.touch(...GameWorld.creatureIds(old ? [old] : []), ...GameWorld.creatureIds(tile ? [tile] : []));
    const dead = this.forgetReplacedCreatures(old, tile);
    if (!tile) {
      this.tiles.delete(pos.x, pos.y, pos.z);
      this.bumpTileRevision(pos, true);
      this.notifyChange();
      return;
    }
    this.setTile(tile);
    for (const creature of dead) this.onCreatureDied?.(creature);
    this.notifyChange();
  }

  /**
   * A creature the new tile no longer lists has died or left. An 8.60 server
   * sends the whole tile instead of 0x6C when the creature stood deeper than
   * the ten things a client can address, for example on a pile of corpses.
   */
  private forgetReplacedCreatures(old: MapTile | undefined, next: MapTile | null): WorldCreature[] {
    const dead: WorldCreature[] = [];
    for (const { id } of old?.creatures ?? []) {
      if (id === this.playerCreatureId || next?.creatures.some((c) => c.id === id)) continue;
      const known = this.creatures.get(id);
      if (!known || known.x !== old!.x || known.y !== old!.y || known.z !== old!.z) continue;
      this.creatures.delete(id);
      this.creatureRevision++;
      if (known.health <= 0) dead.push(known);
    }
    return dead;
  }

  /** 0x6A — a thing (item or creature) appeared on a tile. */
  private handleTileAddThing(packet: InputPacket): void {
    const pos = this.protocol.map.parsePosition(packet);
    const { thing, stackPos } = this.protocol.map.parseTileAdd(packet);
    if (thing.kind === 'creature') this.touch(thing.creature.id);
    // Mutate the existing tile in place rather than routing through
    // setTile: setTile re-registers every creature on the tile, which
    // would overwrite health/speed/outfit updates applied to the
    // registry since the tile was first parsed.
    let tile = this.getTile(pos.x, pos.y, pos.z);
    if (!tile) {
      tile = { x: pos.x, y: pos.y, z: pos.z, things: [], items: [], creatures: [] };
      this.tiles.set(tile);
    }

    // Later stack positions count from where the server put this. By priority
    // alone blood lands above a staircase, which then goes when the blood does.
    if (stackPos !== undefined) {
      tile.things.splice(stackPos, 0, thing);
      GameWorld.syncTileViews(tile);
    }
    if (thing.kind === 'creature') {
      const creature = thing.creature;
      if (stackPos === undefined) this.insertCreature(tile, creature);
      this.creatureRevision++;
      this.rememberCreatureAt(creature, pos);
    } else if (stackPos === undefined) {
      // Insert by the server's stack priority (top items by topOrder,
      // down items at the front of the down section) so later wire
      // stack positions resolve against the same order the server used.
      this.insertItem(tile, thing.item);
    }
    this.bumpTileRevision(pos);
    this.notifyChange();
  }

  /**
   * 0x6B — transform the thing at a stack position: either an item
   * changing type, or (marked by U16 0x63) a creature turning.
   */
  private handleTileTransformThing(packet: InputPacket): void {
    const pos = this.protocol.map.parsePosition(packet);
    const { stackPos, change } = this.protocol.map.parseTileTransform(packet);
    if (change.kind === 'turn') {
      const turn = change;
      this.touch(turn.creatureId);
      const wc = this.creatures.get(turn.creatureId);
      if (wc) wc.direction = turn.direction;
      this.creatureRevision++;
      const tile = this.getTile(pos.x, pos.y, pos.z);
      const tc = tile?.creatures.find((c) => c.id === turn.creatureId);
      if (tc) tc.direction = turn.direction;
      this.notifyChange();
      return;
    }
    if (change.kind === 'creature') {
      // 8.x re-describes a creature in place (e.g. a refreshed guild
      // emblem): swap the stack entry, keeping server order.
      const creature = change.creature;
      this.touch(creature.id);
      let tile = this.getTile(pos.x, pos.y, pos.z);
      if (!tile) {
        tile = { x: pos.x, y: pos.y, z: pos.z, things: [], items: [], creatures: [] };
        this.tiles.set(tile);
      }
      const target = tile.things[stackPos];
      if (target && target.kind === 'creature') {
        tile.things[stackPos] = { kind: 'creature', creature };
        GameWorld.syncTileViews(tile);
      } else {
        this.removeCreatureFromTile(tile, creature.id);
        this.insertCreature(tile, creature);
      }
      this.rememberCreatureAt(creature, pos);
      this.creatureRevision++;
      this.bumpTileRevision(pos);
      this.notifyChange();
      return;
    }
    const item = change.item;
    const tile = this.getTile(pos.x, pos.y, pos.z);
    if (tile) {
      const target = tile.things[stackPos];
      if (target && target.kind === 'item') {
        tile.things[stackPos] = { kind: 'item', item };
      } else {
        // Stale stack position (shouldn't happen with the exact stack
        // model) — fall back to a priority insert rather than dropping.
        this.insertItem(tile, item);
      }
      GameWorld.syncTileViews(tile);
      this.bumpTileRevision(pos);
    }
    this.notifyChange();
  }

  /**
   * 0x6C — remove the thing at a stack position (item or creature).
   * This is how creatures die on the wire: the server removes the
   * creature and adds its corpse (0x6A) — the stack position must
   * resolve exactly, or the corpse-for-creature swap removes the wrong
   * thing and the dead creature lingers at 0 hp.
   */
  private handleTileRemoveThing(packet: InputPacket): void {
    const pos = this.protocol.map.parsePosition(packet);
    const stackPos = packet.getU8();
    const tile = this.getTile(pos.x, pos.y, pos.z);
    const target = tile?.things[stackPos];
    if (target?.kind === 'creature') this.touch(target.creature.id);
    if (tile) {
      const removed = this.removeAtStackPos(tile, stackPos);
      if (removed?.kind === 'creature') {
        const known = this.creatures.get(removed.creature.id);
        this.creatures.delete(removed.creature.id);
        if (removed.creature.id === this.playerCreatureId) this.onSelfRemoved?.();
        else if (known && known.health <= 0) this.onCreatureDied?.(known);
        this.creatureRevision++;
      }
      this.bumpTileRevision(pos);
    }
    this.notifyChange();
  }

  /** 0x8C — creature health percent changed. */
  private handleCreatureHealth(packet: InputPacket): void {
    const ev = this.protocol.creature.parseHealth(packet);
    this.touch(ev.creatureId);
    const wc = this.creatures.get(ev.creatureId);
    if (wc) {
      wc.health = ev.healthPercent;
      this.creatureRevision++;
    }
    this.notifyChange();
  }

  /** 0x8E — creature outfit changed (or went invisible: lookType 0). */
  private handleCreatureOutfit(packet: InputPacket): void {
    const ev = this.protocol.creature.parseOutfit(packet);
    this.touch(ev.creatureId);
    const wc = this.creatures.get(ev.creatureId);
    if (wc) {
      wc.outfit = {
        lookType: ev.lookType, head: ev.head, body: ev.body, legs: ev.legs, feet: ev.feet,
        ...(ev.lookTypeEx && { lookTypeEx: ev.lookTypeEx }),
        ...(ev.addons && { addons: ev.addons }),
        ...(ev.mount && { mount: ev.mount }),
      };
      this.creatureRevision++;
      if (wc.id === this.playerCreatureId) this.onSelfOutfit?.();
    }
    this.notifyChange();
  }

  /** 0x8F — creature speed changed. */
  private handleCreatureSpeed(packet: InputPacket): void {
    const ev = this.protocol.creature.parseSpeed(packet);
    this.touch(ev.creatureId);
    const wc = this.creatures.get(ev.creatureId);
    if (wc) wc.speed = ev.speed;
    this.notifyChange();
  }

  private handleSelfAppear(packet: InputPacket): void {
    this.playerCreatureId = this.protocol.player.parseSelfAppear(packet).creatureId;
  }

  private forgetOutOfViewCreatures(): void {
    const viewer = this.playerPosition();
    for (const creature of this.creatures.values()) {
      if (creature.id === this.playerCreatureId || this.protocol.map.isPositionVisible(viewer, creature)) continue;
      const tile = this.getTile(creature.x, creature.y, creature.z);
      if (tile) this.removeCreatureFromTile(tile, creature.id);
      this.creatures.delete(creature.id);
      this.creatureRevision++;
    }
  }

  private handleMapDescription(packet: InputPacket): void {
    // The initial 0x64 frame is prefixed with the player's position; later
    // movement updates (0x65-0x68) are not.
    const pos = this.protocol.map.parsePosition(packet);
    // 18x14 visible area around the player, across all visible floors.
    const tiles = this.protocol.map.parseDescription(
      packet, pos.x - VIEWPORT_WEST, pos.y - VIEWPORT_NORTH, pos.x + VIEWPORT_EAST, pos.y + VIEWPORT_SOUTH, pos.z,
    );
    this.touch(SELF_POSITION, this.playerCreatureId, ...GameWorld.creatureIds(tiles));
    this.playerX = pos.x;
    this.playerY = pos.y;
    this.playerZ = pos.z;
    for (const tile of tiles) this.setTile(tile);
    this.forgetOutOfViewCreatures();
    this.notifyChange();
  }

  /**
   * Jamera never sends CreatureMove for the player's own steps — the
   * 0x65–0x68 row updates ARE the confirmation. Relocate the player's
   * creature (registry + tile lists) whenever the player position moves.
   * TFS 8.60 does send 0x6D before the row (sendMoveCreature): that has
   * already moved the creature, so the tile relocation here finds nothing
   * on the old tile and only the registry is refreshed.
   */
  private syncSelfCreature(oldX: number, oldY: number, oldZ: number, stepOrigin?: TilePosition, uncounted = false): void {
    const self = this.creatures.get(this.playerCreatureId);
    if (!self) return;
    if (
      (!stepOrigin || this.diagonalUncounted)
      && !uncounted
      && !this.snapSelfSync
      && (this.playerX !== oldX || this.playerY !== oldY || this.playerZ !== oldZ)
    ) {
      this.selfSteps++;
    }
    // The second slice of a diagonal glides and faces from the step's start.
    const from = stepOrigin ?? { x: oldX, y: oldY, z: oldZ };
    const facing = directionFromStepDelta(this.playerX - from.x, this.playerY - from.y, self.direction);
    const fromTile = this.getTile(oldX, oldY, oldZ);
    const toTile = this.getTile(this.playerX, this.playerY, this.playerZ);
    if (fromTile && toTile) {
      const mc = this.removeCreatureFromTile(fromTile, this.playerCreatureId);
      if (mc) {
        mc.direction = facing;
        this.insertCreature(toTile, mc);
      }
    }
    // Missing destination tile: leave the MapCreature where it is — the
    // registry below still tracks the true position, and dropping the
    // creature entirely would erase the player from the tile model.
    // Interpolation origin only for true single-tile steps on the same
    // floor — floor changes (including their same-z resync slices, see
    // snapSelfSync) and teleports must snap, not glide.
    const isStep = !this.snapSelfSync && isAdjacentStep(
      from,
      { x: this.playerX, y: this.playerY, z: this.playerZ },
    );
    self.fromX = isStep ? from.x : undefined;
    self.fromY = isStep ? from.y : undefined;
    self.x = this.playerX;
    self.y = this.playerY;
    self.z = this.playerZ;
    self.direction = facing;
    self.lastMoveAt = performance.now();
    this.creatureRevision++;
  }

  private handlePlayerMove(packet: InputPacket, direction: CardinalMove): void {
    // The column half of a diagonal and the resync slices after a floor
    // change complete a move already in progress: never split them.
    const continues = this.snapSelfSync || (this.diagonalOrigin !== null && (direction === 'east' || direction === 'west'));
    const previousPosition = this.playerPosition();
    const delta = PLAYER_STEP_DELTA[direction];
    const bounds = this.visibleSliceAfterPlayerMove(direction, this.playerX + delta.dx, this.playerY + delta.dy);
    const tiles = this.protocol.map.parseDescription(
      packet,
      bounds.x1, bounds.y1,
      bounds.x2, bounds.y2,
      this.playerZ,
    );
    const keys = [SELF_POSITION, this.playerCreatureId, ...GameWorld.creatureIds(tiles)];
    if (continues) this.touchQuietly(...keys);
    else this.touch(...keys);
    this.playerX += delta.dx;
    this.playerY += delta.dy;
    for (const tile of tiles) this.setTile(tile);
    const vertical = direction === 'north' || direction === 'south';
    const stepOrigin = !vertical && this.diagonalOrigin ? this.diagonalOrigin : undefined;
    this.diagonalOrigin = null;
    this.cancelDiagonalFrame?.();
    this.cancelDiagonalFrame = null;
    // A column slice right behind this row slice finishes one diagonal step.
    const op = this.protocol.serverOpcodes;
    const next = vertical && packet.bytesLeft > 0 ? packet.peekU8() : -1;
    const diagonalFollows = !this.snapSelfSync && (next === op.MoveEast || next === op.MoveWest);
    if (!stepOrigin) this.diagonalUncounted = false;
    this.syncSelfCreature(previousPosition.x, previousPosition.y, previousPosition.z, stepOrigin, diagonalFollows);
    this.diagonalUncounted = diagonalFollows;
    if (vertical && !this.snapSelfSync && this.dispatcher) {
      this.diagonalOrigin = previousPosition;
      this.cancelDiagonalFrame = this.dispatcher.nextFrame(() => {
        this.diagonalOrigin = null;
        this.cancelDiagonalFrame = null;
      });
    }
    if (!this.snapSelfSync && !diagonalFollows) {
      this.forgetOutOfViewCreatures();
      this.notifyChange();
    }
  }

  private playerPosition(): TilePosition {
    return { x: this.playerX, y: this.playerY, z: this.playerZ };
  }

  /** The slice a step reveals, around the player's position after the step. */
  private visibleSliceAfterPlayerMove(direction: CardinalMove, x: number, y: number): TileSliceBounds {
    switch (direction) {
      case 'north':
        return { x1: x - VIEWPORT_WEST, y1: y - VIEWPORT_NORTH, x2: x + VIEWPORT_EAST, y2: y - VIEWPORT_NORTH };
      case 'east':
        return { x1: x + VIEWPORT_EAST, y1: y - VIEWPORT_NORTH, x2: x + VIEWPORT_EAST, y2: y + VIEWPORT_SOUTH };
      case 'south':
        return { x1: x - VIEWPORT_WEST, y1: y + VIEWPORT_SOUTH, x2: x + VIEWPORT_EAST, y2: y + VIEWPORT_SOUTH };
      case 'west':
        return { x1: x - VIEWPORT_WEST, y1: y - VIEWPORT_NORTH, x2: x - VIEWPORT_WEST, y2: y + VIEWPORT_SOUTH };
    }
  }

  /**
   * 0xBE / 0xBF — the player moved a floor. The frame carries newly
   * visible floor blocks (verified against the server's MoveUpCreature /
   * MoveDownCreature) followed by 0x65–0x68 resync slices that the
   * regular move handlers consume.
   *
   * Position math: the same screen centre maps to a different world
   * coordinate on the new floor (perspective offset), so going up is
   * (x+1, y+1, z-1) and down (x-1, y-1, z+1) — the embedded west+north
   * (up) or east+south (down) slices then walk x/y back to the player's
   * true coordinate while topping up the shifted view edge.
   */
  private handleFloorChange(packet: InputPacket, dz: -1 | 1): void {
    const oldX = this.playerX;
    const oldY = this.playerY;
    const oldZ = this.playerZ;
    const newZ = oldZ + dz;
    const startX = oldX - 8;
    const startY = oldY - 6;

    let floors: Array<{ z: number; offset: number }> = [];
    if (dz === -1) {
      if (newZ === 7) {
        // Surfacing: floors 5..0 become visible (7 and 6 already known).
        floors = [5, 4, 3, 2, 1, 0].map((z) => ({ z, offset: 8 - z }));
      } else if (newZ > 7) {
        // Still underground: one new floor scrolls into the z-2..z+2 window.
        floors = [{ z: oldZ - 3, offset: 3 }];
      }
      // Above-ground up (e.g. 6 → 5): every floor is already known.
    } else {
      if (newZ === 8) {
        // Going underground: the surface stack is replaced by z 8..10.
        floors = [
          { z: newZ, offset: -1 },
          { z: newZ + 1, offset: -2 },
          { z: newZ + 2, offset: -3 },
        ];
      } else if (newZ > 8 && newZ < 14) {
        floors = [{ z: newZ + 2, offset: -3 }];
      }
    }

    const tiles = floors.length > 0 ? this.protocol.map.parseFloorStream(packet, startX, startY, floors, 18, 14) : [];
    this.touch(SELF_POSITION, this.playerCreatureId, ...GameWorld.creatureIds(tiles));
    for (const tile of tiles) this.setTile(tile);

    this.playerX = oldX - dz; // up: +1, down: -1 (covered offset)
    this.playerY = oldY - dz;
    this.playerZ = newZ;
    // The transition's trailing 0x65–0x68 resync slices arrive in this
    // same synchronous dispatch — none of them are steps to glide.
    this.snapSelfSync = true;
    if (!this.floorChangeNotifyPending) {
      this.floorChangeNotifyPending = true;
      queueMicrotask(() => {
        this.snapSelfSync = false;
        this.floorChangeNotifyPending = false;
        this.forgetOutOfViewCreatures();
        this.notifyChange();
      });
    }
    const selfC = this.creatures.get(this.playerCreatureId);
    if (selfC) {
      this.selfSteps++;
      selfC.fromX = undefined;
      selfC.fromY = undefined;
    }
    // A floor change shifts which floors matter rather than one tile's
    // contents — bump every floor so per-z consumers can't miss it (the
    // renderer's zChanged path rebuilds all drawn floors regardless).
    this.tileRevision++;
    for (let z = 0; z <= 15; z++) {
      this.tileRevisionByZ.set(z, (this.tileRevisionByZ.get(z) ?? 0) + 1);
    }
  }

  private handleCreatureMove(packet: InputPacket): void {
    const event = this.protocol.creature.parseMove(packet);
    const fromTile = this.getTile(event.fromX, event.fromY, event.fromZ);
    // fromStack indexes the wire-ordered stack directly. If it doesn't
    // land on a creature (a desync we shouldn't see with the exact stack
    // model), fall back to the tile's first creature rather than dropping
    // the move.
    const at = !fromTile ? -1 : fromTile.things[event.fromStack]?.kind === 'creature'
      ? event.fromStack
      : fromTile.things.findIndex((t) => t.kind === 'creature');
    const mover = fromTile?.things[at];
    if (mover?.kind === 'creature') {
      this.touch(mover.creature.id, ...(mover.creature.id === this.playerCreatureId ? [SELF_POSITION] : []));
    }
    this.creatureRevision++;
    if (fromTile && fromTile.creatures.length > 0) {
      const entry = this.removeAtStackPos(fromTile, at);
      if (!entry || entry.kind !== 'creature') {
        this.notifyChange();
        return;
      }
      const creature = entry.creature;
      creature.direction = directionFromStepDelta(
        event.toX - event.fromX, event.toY - event.fromY, creature.direction,
      );
      const wc = this.creatures.get(creature.id);
      if (wc) {
        const isStep = isAdjacentStep(
          { x: event.fromX, y: event.fromY, z: event.fromZ },
          { x: event.toX, y: event.toY, z: event.toZ },
        );
        wc.fromX = isStep ? event.fromX : undefined;
        wc.fromY = isStep ? event.fromY : undefined;
        wc.x = event.toX;
        wc.y = event.toY;
        wc.z = event.toZ;
        wc.direction = creature.direction;
        wc.lastMoveAt = performance.now();
      }
      const toTile = this.getTile(event.toX, event.toY, event.toZ);
      if (toTile) {
        this.insertCreature(toTile, creature);
      }
    }
    this.notifyChange();
  }
}
