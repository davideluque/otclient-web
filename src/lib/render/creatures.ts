import { Container, Graphics } from 'pixi.js';
import {
  readPixelDisplacement, renderPlayer, renderTile, tileTextureLookup, type AnimatedSprite, type TintedTextureCache,
} from '../tileRenderer';
import { partitionByFloor } from './floorStack';
import { createNameplate, type NameplateHandle } from './nameplate';
import type { GameWorld, WorldCreature } from '../GameWorld';
import type { Direction } from '../player';
import type { ResolvedTile } from '../tileMap';
import type { SpriteAtlas } from '../spriteAtlas';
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
 * Draw every creature in the visible region (the player included) into
 * its floor's container — one per drawn z, pre-seated by the caller in
 * draw-order position, so a creature on z paints between tiles(z) and
 * tiles(z−1) and roofs occlude the people under them. North-to-south
 * within each floor so southern creatures overlap the ones behind them,
 * matching the tile painter order. Nameplates go into the SAME per-floor
 * container as their creature — a roof that hides a creature must hide
 * its nameplate too. The one exception is the PLAYER's own plate, which
 * goes into `selfPlateLayer` (above both tile parents): standing under a
 * stairwell opening, the floor-above ground paints exactly where the
 * plate hangs, and the player's own name must never vanish while the
 * player is visible. Exported for tests.
 */
export function drawCreatures(
  world: GameWorld,
  atlas: SpriteAtlas,
  layersByZ: ReadonlyMap<number, Container>,
  tintedCache: TintedTextureCache,
  nameplates: Map<number, NameplateHandle>,
  isMoving: (creature: WorldCreature) => boolean,
  now: number,
  selfPlateLayer: Container | null,
  targetId = 0,
): CreatureDisplay[] {
  const movables: CreatureDisplay[] = [];
  const x1 = world.playerX - HALF_W_LEFT - GLIDE_PAD;
  const x2 = world.playerX + HALF_W_RIGHT + GLIDE_PAD;
  const y1 = world.playerY - HALF_H_TOP - GLIDE_PAD;
  const y2 = world.playerY + HALF_H_BOTTOM + GLIDE_PAD;

  const byFloor = partitionByFloor(world.getAllCreatures(), [...layersByZ.keys()]);

  const seen = new Set<number>();
  for (const [z, container] of layersByZ) {
    const visible = (byFloor.get(z) ?? []).filter((c) =>
      c.x >= x1 && c.x <= x2 && c.y >= y1 && c.y <= y2,
    );
    visible.sort((a, b) => (a.y - b.y) || (a.x - b.x));

    for (const c of visible) {
      let sprite = renderCreature(c, atlas, tintedCache, walkPhase(isMoving(c), now));
      if (showsAttackMarker(world, c, targetId)) {
        // Children share the outfit's interpolated position and roof occlusion.
        sprite ??= new Container();
        sprite.addChild(attackMarker(c));
      }
      if (sprite) {
        sprite.zIndex = creatureDrawOrder(c.y, c.x);
        container.addChild(sprite);
        movables.push({ node: sprite, baseX: sprite.x, baseY: sprite.y, c, isSprite: true });
      }

      // Nameplate (name + six-band health bar) above the creature's tile.
      // Like Tibia, only creatures on the player's own floor are named;
      // an unseen plate is destroyed below and rebuilt on return.
      if (c.z !== world.playerZ) continue;
      seen.add(c.id);
      // Skull / party-shield state is drawn as icons beside the bar; the
      // battle list keeps the textual form.
      const markers = { skull: c.skull, shield: c.shield, sharedExp: c.sharedExp };
      let plate = nameplates.get(c.id);
      if (!plate) {
        plate = createNameplate(c.name, c.health, markers);
        nameplates.set(c.id, plate);
      } else {
        plate.update(c.name, c.health, markers);
      }
      plate.container.x = plateCenterX(c, atlas);
      plate.container.y = c.y * TILE_SIZE - 14;
      const plateParent = c.id === world.playerCreatureId && selfPlateLayer
        ? selfPlateLayer
        : container;
      plate.container.zIndex = plateParent === selfPlateLayer ? 0 : creatureDrawOrder(c.y, c.x);
      // A new sprite needs its plate immediately after it. A sprite-less
      // creature already in this parent keeps its sorted position: Pixi
      // appends an existing child without dirtying the sort order.
      if (sprite || plate.container.parent !== plateParent) plateParent.addChild(plate.container);
      movables.push({
        node: plate.container, baseX: plate.container.x, baseY: plate.container.y, c, isSprite: false,
      });
    }
  }
  for (const [id, plate] of nameplates) {
    if (!seen.has(id)) {
      plate.destroy();
      nameplates.delete(id);
    }
  }
  return movables;
}

/**
 * Plate x: the tile centre, shifted by the outfit's dat displacement just
 * like its sprite (renderPlayer draws at tile − displacement). 7.6 player
 * outfits declare (8, 8) while others declare none, so a plate fixed on
 * the tile centre sat 8 px right of the body for those outfits only.
 * Item looks follow the item's displacement the same way.
 */
export function plateCenterX(c: WorldCreature, atlas: SpriteAtlas): number {
  // An item-look creature (lookType 0 + lookTypeEx, e.g. a mimic chest) is
  // drawn by renderTile, which also subtracts the item's dat displacement.
  const thing = !c.outfit
    ? undefined
    : c.outfit.lookType !== 0
      ? atlas.creatureIndex?.get(c.outfit.lookType)
      : c.outfit.lookTypeEx
        ? atlas.datIndex?.get(c.outfit.lookTypeEx)
        : undefined;
  return (c.x + 0.5) * TILE_SIZE - (thing ? readPixelDisplacement(thing).x : 0);
}

const ATTACK_MARKER_COLOR = 0xff0000;

/**
 * The classic client outlines the player's own attack target in red for as
 * long as it is attacked. Servers only send 0x86 squares briefly, so this
 * marker comes from client combat state. A dead target or one that left the
 * player's floor or view loses it before combat polling retargets.
 */
export function showsAttackMarker(world: GameWorld, c: WorldCreature, targetId: number): boolean {
  return targetId !== 0 && c.id === targetId && c.health > 0
    && c.z === world.playerZ && world.canSee(c);
}

/** Inset so a server 0x86 square on the same creature stays visible around it. */
function attackMarker(c: WorldCreature): Graphics {
  const marker = new Graphics()
    .rect(c.x * TILE_SIZE + 4, c.y * TILE_SIZE + 4, TILE_SIZE - 8, TILE_SIZE - 8)
    .stroke({ color: ATTACK_MARKER_COLOR, width: 2 });
  marker.label = 'attack-target';
  return marker;
}

function renderCreature(
  c: WorldCreature,
  atlas: SpriteAtlas,
  tintedCache: TintedTextureCache,
  animationPhase: number,
): Container | null {
  if (!c.outfit) return null;
  if (c.outfit.lookType === 0) return c.outfit.lookTypeEx ? renderItemLook(c, atlas) : null; // else invisible
  return renderPlayer(
    {
      x: c.x,
      y: c.y,
      z: c.z,
      // The wire direction byte is value-compatible with Direction
      // (0 north, 1 east, 2 south, 3 west); renderPlayer additionally
      // clamps to the outfit's pattern count.
      direction: (c.direction & 3) as Direction,
      animationPhase,
      outfit: {
        lookType: c.outfit.lookType,
        headColor: c.outfit.head,
        bodyColor: c.outfit.body,
        legsColor: c.outfit.legs,
        feetColor: c.outfit.feet,
      },
    },
    atlas.creatureIndex,
    atlas.atlasTextures,
    atlas.atlasPages,
    atlas.layout,
    tintedCache,
  );
}

/**
 * A creature whose outfit is lookType 0 + an item client id (e.g. a
 * "mimic" chest or a monster dressed as a rock) is drawn as that item's
 * first animation frame on the creature's tile.
 */
function renderItemLook(c: WorldCreature, atlas: SpriteAtlas): Container | null {
  const container = new Container();
  const ignored: AnimatedSprite[] = [];
  renderTile(
    { x: c.x, y: c.y, z: c.z, flags: 0, items: [{ clientId: c.outfit.lookTypeEx! }] } satisfies ResolvedTile,
    container, ignored, atlas.datIndex, tileTextureLookup(atlas.atlasTextures, atlas.layout),
  );
  return container.children.length > 0 ? container : null;
}
