import { Container, Graphics, Sprite, type Texture } from 'pixi.js';
import {
  playerSpritePieces, readPixelDisplacement, refreshSprites, renderTile, tileTextureLookup,
  type AnimatedSprite, type PixelDisplacement, type SpritePiece, type TintedTextureCache,
} from '../tileRenderer';
import { floorLayerOffset, partitionByFloor } from './floorStack';
import { tileCorners } from './tileCorners';
import { createNameplate, BAR_TOP, type NameplateHandle } from './nameplate';
import type { GameWorld, WorldCreature } from '../GameWorld';
import type { Direction } from '../player';
import type { ResolvedTile } from '../tileMap';
import type { SpriteAtlas } from '../spriteAtlas';
import { lookKey } from '../webAssets/creaturePoses';
import type { CreaturePose, SpriteStream } from '../webAssets/streamingAtlas';
import { SheetPriority } from '../webAssets/sheetStore';
import { TILE_SIZE } from '../../constants';
import { HALF_W_LEFT, HALF_W_RIGHT, HALF_H_TOP, HALF_H_BOTTOM } from './region';
import { walkPhase } from './effects';
import { creatureDrawOrder } from './tileFloor';

/**
 * Extra painted tiles beyond the server window on every side: the
 * pursuing camera trails the confirmed position by up to a tile, and
 * the trailing edge must show the (already-known, lingering) tiles
 * there instead of black.
 */
export const GLIDE_PAD = 3;

export interface CreatureDisplay {
  node: Container;
  baseX: number;
  baseY: number;
  c: WorldCreature;
  isSprite: boolean;
}

/**
 * The topmost creature whose drawn tile covers world point (x, y) on floor
 * `z`. While it glides, or walks late steps, that is not the tile the
 * server has it on.
 */
export function creatureDrawnAt(
  drawn: readonly CreatureDisplay[], posOf: (c: WorldCreature) => { x: number; y: number }, x: number, y: number, z: number,
): WorldCreature | null {
  for (let i = drawn.length - 1; i >= 0; i--) {
    const { c, isSprite } = drawn[i];
    if (!isSprite || c.z !== z) continue;
    const at = posOf(c);
    if (x >= at.x && x < at.x + 1 && y >= at.y && y < at.y + 1) return c;
  }
  return null;
}

interface CreatureSlot {
  /** Body sprites first, then the attack marker when it is not in the plate layer. */
  node: Container;
  /** What the body children show; '' when nothing is drawn. */
  bodyKey: string;
  bodyCount: number;
  /** True when the body children are outfit Sprites that can be retextured. */
  outfitBody: boolean;
  /** Outfit whose other poses were already asked for (streamed sprites). */
  preparedLook: string;
  /** The picture it should show is still loading (streamed sprites). */
  poseMissing: boolean;
  shown?: { lookId: string; pose: CreaturePose };
  marker: Graphics | null;
  markerKey: string;
  seen: number;
}

/**
 * Creature display nodes kept between drawCreatures calls, by creature id.
 * Each pose tick used to destroy and rebuild every creature sprite in
 * view. A node now lives as long as its creature stays in view; a tick
 * only reassigns the textures and positions whose inputs changed.
 */
export class CreatureSprites {
  private readonly slots = new Map<number, CreatureSlot>();
  private generation = 0;

  /** Starts a drawCreatures pass. */
  beginPass(): number {
    return ++this.generation;
  }

  slotFor(id: number): CreatureSlot {
    let slot = this.slots.get(id);
    if (!slot || slot.node.destroyed) {
      slot = {
        node: new Container(), bodyKey: '', bodyCount: 0, outfitBody: false, preparedLook: '', poseMissing: false, marker: null, markerKey: '', seen: 0,
      };
      this.slots.set(id, slot);
    }
    slot.seen = this.generation;
    return slot;
  }

  /** Destroys the nodes of creatures the pass did not draw. */
  endPass(): void {
    for (const [id, slot] of this.slots) {
      if (slot.seen === this.generation) continue;
      slot.marker?.destroy();
      slot.node.destroy({ children: true });
      this.slots.delete(id);
    }
  }

  /** Every texture the drawn creatures refer to. */
  visitTextures(use: (texture: Texture) => void): void {
    for (const { node, shown } of this.slots.values()) {
      for (const child of node.children) if (child instanceof Sprite) use(child.texture);
      if (shown) use(shown.pose.texture);
    }
  }

  /** Creatures of the last pass whose picture is still loading. */
  posesMissing(): number {
    let count = 0;
    for (const { poseMissing } of this.slots.values()) if (poseMissing) count++;
    return count;
  }

  /** Redraw creatures that look like an item whose picture has loaded. */
  refreshTextures(textures: ReadonlySet<Texture>): void {
    for (const { node } of this.slots.values()) refreshSprites(node, textures);
  }

  /** Number of creatures with a live node (tests). */
  get size(): number {
    return this.slots.size;
  }

  destroy(): void {
    for (const slot of this.slots.values()) {
      slot.marker?.destroy();
      slot.node.destroy({ children: true });
    }
    this.slots.clear();
  }
}

/**
 * Draw every creature in the visible region (the player included) into
 * its floor's container — one per drawn z, pre-seated by the caller in
 * draw-order position, so a creature on z paints between tiles(z) and
 * tiles(z−1) and roofs occlude the people under them. North-to-south
 * within each floor so southern creatures overlap the ones behind them,
 * matching the tile painter order. Nameplates and the attack marker go
 * into `plateLayer`, above the light overlay, or night makes them
 * unreadable (#762). A creature under a drawn upper floor keeps them in
 * its own floor's container: a roof that hides a creature must hide its
 * nameplate too. The PLAYER's own plate is always in the layer: standing
 * under a stairwell opening, the floor-above ground paints exactly where
 * the plate hangs, and the player's own name must never vanish while the
 * player is visible. Exported for tests.
 *
 * Creature nodes persist in `sprites` across calls. When their order in a
 * parent is not the draw order, they are all re-appended and the parent
 * re-sorted, so equal-zIndex ties (a body and its own plate, creatures
 * sharing a tile) resolve exactly as when each call built fresh sprites.
 * Otherwise the parent is left alone: touching it makes Pixi build its
 * draw list with every tile again.
 */
export function drawCreatures(
  world: GameWorld,
  atlas: SpriteAtlas,
  layersByZ: ReadonlyMap<number, Container>,
  tintedCache: TintedTextureCache,
  nameplates: Map<number, NameplateHandle>,
  isMoving: (creature: WorldCreature) => boolean,
  now: number,
  plateLayer: Container | null,
  targetId = 0,
  sprites = new CreatureSprites(),
  facingOf: (creature: WorldCreature) => number = (c) => c.direction,
  drawnAt: (creature: WorldCreature) => { x: number; y: number } = (c) => c,
  followId = 0,
  markedId = 0,
): CreatureDisplay[] {
  const movables: CreatureDisplay[] = [];
  const x1 = world.playerX - HALF_W_LEFT - GLIDE_PAD;
  const x2 = world.playerX + HALF_W_RIGHT + GLIDE_PAD;
  const y1 = world.playerY - HALF_H_TOP - GLIDE_PAD;
  const y2 = world.playerY + HALF_H_BOTTOM + GLIDE_PAD;

  const byFloor = partitionByFloor(world.getAllCreatures(), [...layersByZ.keys()]);
  sprites.beginPass();
  const drawn = new Map<Container, Container[]>();
  const append = (parent: Container, node: Container): void => {
    const nodes = drawn.get(parent);
    if (nodes) nodes.push(node);
    else drawn.set(parent, [node]);
  };

  const upperFloors = [...layersByZ.keys()].filter((z) => z < world.playerZ);
  const seen = new Set<number>();
  for (const [z, container] of layersByZ) {
    const offset = floorLayerOffset(z, world.playerZ);
    const visible = (byFloor.get(z) ?? []).filter((c) =>
      c.x >= x1 - offset.x && c.x <= x2 - offset.x &&
      c.y >= y1 - offset.y && c.y <= y2 - offset.y,
    );
    visible.sort((a, b) => (a.y - b.y) || (a.x - b.x));

    for (const c of visible) {
      const facing = facingOf(c);
      const slot = sprites.slotFor(c.id);

      // Like Tibia, only creatures on the player's own floor are named;
      // an unseen plate is destroyed below and rebuilt on return.
      let plate: NameplateHandle | undefined;
      let topLayer: Container | null = null;
      if (z === world.playerZ) {
        seen.add(c.id);
        // Skull / party-shield state is drawn as icons beside the bar; the
        // battle list keeps the textual form.
        const health = world.isNpc(c.id) ? null : c.health;
        const markers = { skull: c.skull, shield: c.shield, sharedExp: c.sharedExp };
        plate = nameplates.get(c.id);
        if (!plate) {
          plate = createNameplate(c.name, health, markers);
          nameplates.set(c.id, plate);
        } else {
          plate.update(c.name, health, markers);
        }
        plate.container.x = plateCenterX(c, atlas);
        plate.container.y = c.y * TILE_SIZE + BAR_TOP;
        if (plateLayer && (c.id === world.playerCreatureId || !underUpperFloor(world, atlas, c, upperFloors, drawnAt(c), plate))) {
          topLayer = plateLayer;
        }
      }

      // Where the glide draws it. The order of its own tile would be undone by each glide.
      const { x, y } = drawnAt(c), order = creatureDrawOrder(y, x);
      const sprite = updateCreatureNode(
        slot, facing === c.direction ? c : { ...c, direction: facing }, atlas, tintedCache, animationPhaseOf(c, atlas, isMoving(c), now),
        showsMarker(world, c, markedId) ? PICK_MARKER_COLOR : showsMarker(world, c, targetId) ? ATTACK_MARKER_COLOR : showsMarker(world, c, followId) ? FOLLOW_MARKER_COLOR : null,
        c.id === world.playerCreatureId, z === world.playerZ, topLayer,
      );
      if (sprite) {
        // The glide pass offsets the node from its build-time origin.
        sprite.position.set(0, 0);
        sprite.zIndex = order;
        append(container, sprite);
        movables.push({ node: sprite, baseX: 0, baseY: 0, c, isSprite: true });
      }
      if (slot.marker && slot.marker.parent === topLayer) {
        movables.push({ node: slot.marker, baseX: 0, baseY: 0, c, isSprite: false });
      }

      if (!plate) continue;
      const plateParent = topLayer ?? container;
      plate.container.zIndex = topLayer ? 0 : order;
      // A drawn body needs its plate immediately after it. A body-less
      // creature already in this parent keeps its sorted position.
      if (sprite || plate.container.parent !== plateParent) append(plateParent, plate.container);
      movables.push({
        node: plate.container, baseX: plate.container.x, baseY: plate.container.y, c, isSprite: false,
      });
    }
  }
  for (const [parent, nodes] of drawn) {
    if (inDrawOrder(parent, nodes)) continue;
    for (const node of nodes) parent.addChild(node);
    // Re-appending an existing child moves it to the end without marking
    // the parent for sorting; a fresh sprite used to mark it.
    if (parent.sortableChildren) parent.sortDirty = true;
  }
  sprites.endPass();
  for (const [id, plate] of nameplates) {
    if (!seen.has(id)) {
      plate.destroy();
      nameplates.delete(id);
    }
  }
  return movables;
}

/** Whether the parent already draws these nodes in the order that appending them in turn would give. */
function inDrawOrder(parent: Container, nodes: readonly Container[]): boolean {
  if (nodes.some((node) => node.parent !== parent)) return false;
  // Without sorting the nodes belong at the end.
  if (!parent.sortableChildren) return parent.children.slice(-nodes.length).every((child, i) => child === nodes[i]);
  const byOrder = (a: Container, b: Container): number => a.zIndex - b.zIndex;
  const wanted = new Set(nodes), expected = [...nodes].sort(byOrder);
  return parent.children.filter((child) => wanted.has(child)).sort(byOrder).every((child, i) => child === expected[i]);
}

/**
 * How far up and to the left of its tile a creature is drawn: the dat displacement of its outfit, or of the item it
 * looks like; a rider is drawn where the mount stands (planPose). 7.6 player outfits declare (8, 8), others none. The name and the squares around a creature follow it,
 * as in the original client.
 */
export function creatureDisplacement(c: WorldCreature, atlas: SpriteAtlas): PixelDisplacement {
  const thing = !c.outfit
    ? undefined
    : c.outfit.lookType !== 0
      ? atlas.creatureIndex?.get(c.outfit.mount || 0) ?? atlas.creatureIndex?.get(c.outfit.lookType)
      : c.outfit.lookTypeEx
        ? atlas.datIndex?.get(c.outfit.lookTypeEx)
        : undefined;
  return thing ? readPixelDisplacement(thing) : { x: 0, y: 0 };
}

/** Plate x: the middle of the drawn creature. */
export function plateCenterX(c: WorldCreature, atlas: SpriteAtlas): number {
  return (c.x + 0.5) * TILE_SIZE - creatureDisplacement(c, atlas).x;
}

interface TileRect { x1: number; y1: number; x2: number; y2: number }

/**
 * Whether something on a drawn upper floor covers the creature or its
 * nameplate, anywhere between the place it is drawn at and its own tile: the
 * body glides after the server has moved it.
 */
function underUpperFloor(
  world: GameWorld, atlas: SpriteAtlas, c: WorldCreature, upperFloors: readonly number[],
  drawnAt: { x: number; y: number }, plate: NameplateHandle,
): boolean {
  if (upperFloors.length === 0) return false;
  const body: TileRect = {
    x1: Math.min(c.x, Math.floor(drawnAt.x)), y1: Math.min(c.y, Math.floor(drawnAt.y)),
    x2: Math.max(c.x, Math.ceil(drawnAt.x)), y2: Math.max(c.y, Math.ceil(drawnAt.y)),
  };
  // The plate hangs over the row north of the body.
  const centre = plate.container.x - c.x * TILE_SIZE, half = plate.halfWidth();
  const above: TileRect = {
    x1: body.x1 + Math.floor((centre - half) / TILE_SIZE), y1: body.y1 - 1,
    x2: body.x2 + Math.ceil((centre + half) / TILE_SIZE) - 1, y2: body.y2 - 1,
  };
  return upperFloors.some((z) => floorCovers(world, atlas, z, c.z - z, body) || floorCovers(world, atlas, z, c.z - z, above));
}

/** Floor z is drawn `shift` tiles up and left, and larger things reach up and left from their tile. */
function floorCovers(world: GameWorld, atlas: SpriteAtlas, z: number, shift: number, { x1, y1, x2, y2 }: TileRect): boolean {
  for (let y = y1; y <= y2 + 1; y++) {
    for (let x = x1; x <= x2 + 1; x++) {
      const covers = world.getTile(x + shift, y + shift, z)?.items.some(({ id }) => {
        const size = atlas.datIndex.get(id)?.frameGroup;
        return x - x2 < (size?.width ?? 1) && y - y2 < (size?.height ?? 1);
      });
      if (covers) return true;
    }
  }
  return false;
}

const ATTACK_MARKER_COLOR = 0xff5144, FOLLOW_MARKER_COLOR = 0x3ddc4a, PICK_MARKER_COLOR = 0xffffff;

/**
 * The classic client outlines the player's own attack target in red for as
 * long as it is attacked, and the creature the player follows in green.
 * The one that a controller marks in the Battle list has it in white.
 * Servers only send 0x86 squares briefly, so this
 * marker comes from client combat state. A dead target or one that left the
 * player's floor or view loses it before combat polling retargets.
 */
export function showsMarker(world: GameWorld, c: WorldCreature, id: number): boolean {
  return id !== 0 && c.id === id && c.health > 0
    && c.z === world.playerZ && world.canSee(c);
}

/** Inset so a server 0x86 square on the same creature stays visible around it. */
function creatureMarker(c: WorldCreature, color: number, { x, y }: PixelDisplacement): Graphics {
  const marker = tileCorners(color, { x: c.x * TILE_SIZE - x, y: c.y * TILE_SIZE - y, inset: 3.5, width: 1.25, alpha: 1 });
  marker.label = color === ATTACK_MARKER_COLOR ? 'attack-target' : color === PICK_MARKER_COLOR ? 'marked' : 'followed';
  return marker;
}

/**
 * Bring a creature's persistent node up to date: body sprites for its
 * outfit pose (retextured in place when only the frame or tile moved)
 * and the attack marker. Returns null when nothing is drawn, after
 * taking the node off the stage.
 */
function updateCreatureNode(
  slot: CreatureSlot,
  c: WorldCreature,
  atlas: SpriteAtlas,
  tintedCache: TintedTextureCache,
  animationPhase: number,
  marked: number | null,
  isSelf: boolean,
  onPlayerFloor: boolean,
  topLayer: Container | null,
): Container | null {
  const { node } = slot;
  let bodyKey = creatureBodyKey(c, animationPhase);
  if (bodyKey !== slot.bodyKey) {
    slot.poseMissing = false;
    if (c.outfit && c.outfit.lookType !== 0) {
      let pieces: SpritePiece[];
      if (atlas.stream) {
        const streamed = streamedPieces(slot, c, atlas.stream, animationPhase, isSelf, onPlayerFloor);
        pieces = streamed.pieces;
        // Look again on the next pass while the picture is on its way.
        slot.poseMissing = !streamed.complete;
        if (slot.poseMissing) bodyKey = '';
      } else {
        pieces = outfitPieces(c, atlas, tintedCache, animationPhase) ?? [];
      }
      if (slot.outfitBody && pieces.length === slot.bodyCount) {
        for (let i = 0; i < pieces.length; i++) {
          const sprite = node.children[i] as Sprite;
          if (sprite.texture !== pieces[i].texture) sprite.texture = pieces[i].texture;
          sprite.position.set(pieces[i].x, pieces[i].y);
        }
      } else {
        replaceBody(slot, pieces.map((piece) => {
          const sprite = new Sprite(piece.texture);
          sprite.x = piece.x;
          sprite.y = piece.y;
          return sprite;
        }));
        slot.outfitBody = true;
      }
    } else {
      replaceBody(slot, c.outfit?.lookTypeEx ? itemLookSprites(c, atlas) : []);
      slot.outfitBody = false;
    }
    slot.bodyKey = bodyKey;
  }

  const aside = marked !== null ? creatureDisplacement(c, atlas) : null;
  const markerKey = aside ? `${marked}:${c.x}:${c.y}:${aside.x}:${aside.y}` : '';
  if (markerKey !== slot.markerKey) {
    slot.marker?.destroy();
    slot.marker = aside ? creatureMarker(c, marked!, aside) : null;
    slot.markerKey = markerKey;
  }
  // As a child of the body it shares the body's position and roof occlusion.
  const markerParent = topLayer ?? node;
  if (slot.marker && slot.marker.parent !== markerParent) {
    slot.marker.position.set(0, 0);
    // Behind the names in the top layer, in front of the body otherwise.
    markerParent.addChildAt(slot.marker, topLayer ? 0 : node.children.length);
  }

  if (node.children.length > 0) return node;
  node.removeFromParent();
  return null;
}

/** Everything the body sprites depend on. */
function creatureBodyKey(c: WorldCreature, animationPhase: number): string {
  const o = c.outfit;
  if (!o) return '';
  if (o.lookType === 0) return o.lookTypeEx ? `i:${o.lookTypeEx}:${c.x}:${c.y}:${c.z}` : '';
  return `o:${o.lookType}:${o.head}:${o.body}:${o.legs}:${o.feet}:${o.addons ?? 0}:${o.mount ?? 0}`
    + `:${c.direction & 3}:${animationPhase}:${c.x}:${c.y}`;
}

function animationPhaseOf(c: WorldCreature, atlas: SpriteAtlas, moving: boolean, now: number): number {
  if (!atlas.stream) return walkPhase(moving, now);
  return moving && c.outfit ? atlas.stream.walkStepAt(c.outfit.lookType, now) : 0;
}

/**
 * The one picture of a creature whose sprites load on demand. While a pose is
 * loading the creature keeps the one it shows, and is not drawn before its first.
 */
function streamedPieces(
  slot: CreatureSlot, c: WorldCreature, stream: SpriteStream, step: number, isSelf: boolean, onPlayerFloor: boolean,
): { pieces: SpritePiece[]; complete: boolean } {
  const look = c.outfit!;
  const direction = c.direction & 3;
  const at = ({ texture, displacement }: CreaturePose): SpritePiece => (
    { texture, x: c.x * TILE_SIZE - displacement.x, y: c.y * TILE_SIZE - displacement.y }
  );
  const pose = stream.pose(look, direction, step, onPlayerFloor ? SheetPriority.Visible : SheetPriority.OtherFloor);
  const lookId = lookKey(look);
  const prepared = isSelf ? lookId : `${lookId}:${direction}`;
  if (slot.preparedLook !== prepared) {
    slot.preparedLook = prepared;
    stream.preparePoses(look, isSelf ? [0, 1, 2, 3] : [direction]);
  }
  if (pose === 'empty') return { pieces: [], complete: true };
  if (pose) {
    slot.shown = { lookId, pose };
    return { pieces: [at(pose)], complete: true };
  }
  return { pieces: slot.shown?.lookId === lookId ? [at(slot.shown.pose)] : [], complete: false };
}

function replaceBody(slot: CreatureSlot, body: Container[]): void {
  // Pixi throws on an empty range while the marker is still a child.
  if (slot.bodyCount > 0) {
    for (const old of slot.node.removeChildren(0, slot.bodyCount)) old.destroy({ children: true });
  }
  body.forEach((child, i) => slot.node.addChildAt(child, i));
  slot.bodyCount = body.length;
}

function outfitPieces(
  c: WorldCreature,
  atlas: SpriteAtlas,
  tintedCache: TintedTextureCache,
  animationPhase: number,
): SpritePiece[] | null {
  const outfit = c.outfit!;
  return playerSpritePieces(
    {
      x: c.x,
      y: c.y,
      z: c.z,
      // The wire direction byte is value-compatible with Direction
      // (0 north, 1 east, 2 south, 3 west); playerSpritePieces
      // additionally clamps to the outfit's pattern count.
      direction: (c.direction & 3) as Direction,
      animationPhase,
      outfit: {
        lookType: outfit.lookType,
        headColor: outfit.head,
        bodyColor: outfit.body,
        legsColor: outfit.legs,
        feetColor: outfit.feet,
      },
    },
    atlas.creatureIndex,
    atlas.atlasTextures,
    atlas.atlasPages,
    atlas.layout,
    tintedCache,
    (id) => atlas.get(id),
  );
}

/**
 * A creature whose outfit is lookType 0 + an item client id (e.g. a
 * "mimic" chest or a monster dressed as a rock) is drawn as that item's
 * first animation frame on the creature's tile.
 */
function itemLookSprites(c: WorldCreature, atlas: SpriteAtlas): Container[] {
  const container = new Container();
  const ignored: AnimatedSprite[] = [];
  renderTile(
    { x: c.x, y: c.y, z: c.z, flags: 0, items: [{ clientId: c.outfit!.lookTypeEx! }] } satisfies ResolvedTile,
    container, ignored, atlas.datIndex,
    atlas.stream ? (id) => atlas.get(id) : tileTextureLookup(atlas.atlasTextures, atlas.layout),
  );
  const children = container.removeChildren();
  container.destroy();
  return children;
}
