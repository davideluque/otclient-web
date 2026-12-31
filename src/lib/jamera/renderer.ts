import { Container, RenderTexture, type Sprite, type Texture } from 'pixi.js';
import type { Application } from 'pixi.js';
import {
  buildIlluminationOverlay, collectTileLights, computePlayerAmbient, createLightMaskTexture, lightContentKey,
  creatureLightSource, levelTint, roofTint, loadBrightness, loadLightMode, tibiaColorToHex, LightSpritePool, type LightSource,
} from '../lighting';
import { spriteIndex, readPixelDisplacement, refreshSprites } from '../tileRenderer';
import { PicturePages } from '../render/picturePages';
import { visibleTilesBelow } from '../render/floorOcclusion';
import { SEA_FLOOR, firstVisibleFloorForGlide } from '../render/floorVisibility';
import {
  drawnFloorsBelow, drawnFloorsAbove, dirtyFloors, dirtyFloorsWithBelowOcclusion,
  floorLayerOffset, glideEndpoints, coveringRevisionKey,
} from '../render/floorStack';
import type { NameplateHandle } from '../render/nameplate';
import { createLiveTileAnimation } from '../render/liveTileAnimation';
import { CombatTextRenderer } from './combatText';
import { SpeechBubbleRenderer } from '../chat/SpeechBubbleRenderer';
import type { ChatManager } from '../chat/ChatManager';
import type { GameWorld, WorldCreature } from '../GameWorld';
import { DatAttr } from '../dat';
import type { SpriteAtlas } from '../spriteAtlas';
import { SheetPriority } from '../webAssets/sheetStore';
import { MAGIC_EFFECT_TTL_MS } from '../GameWorld';
import { animationTotalMs, playedPhaseAt } from '../animationPhase';
import type { PlaybackSample, PlaybackState, RenderPos } from '../render/motion/types';
import {
  RENDER_DELAY_MS, STEP_GLIDE_DEFAULT_MS, appendPlaybackSample, forgetGoneCreatures, playbackStateAt, type PlaybackBuffer,
} from '../render/motion/playout';
import { appendForwardSample, expectedStepMs, forwardStateAt, serverStepMs } from '../render/motion/forward';
import {
  prewalkActiveStep, prewalkStateAt, reconcileSelfMoves, settlePrewalk, type PrewalkState,
} from '../render/motion/prewalk';
import { directionFromStepDelta } from '../player';
import { TILE_SIZE } from '../../constants';
import { HALF_W_LEFT, HALF_W_RIGHT, HALF_H_TOP, HALF_H_BOTTOM } from '../render/region';
import { EffectSprites } from '../render/effectSprites';
import { WALK_FRAME_MS, effectPhaseAt, missilePattern, shotProgressAt } from '../render/effects';
import { TileFloor, creatureDrawOrder, underRoof } from '../render/tileFloor';
import { standingAt } from '../render/standing';
import { CreatureSprites, GLIDE_PAD, creatureDisplacement, creatureDrawnAt, drawCreatures, type CreatureDisplay } from '../render/creatures';
import { getPlayArea, getVisibleTiles, setWorldView, VIEWPORT_EVENT } from './viewport';
import { bindWorldTextRestore, worldTextScale } from '../render/worldText';
import { reportMetric } from './metrics';
import { spanBegin, spanEnd } from '../frameSpans';
import type { CreatureStep, ViewCell } from '../playtest/instruments';


/**
 * Rescan drawn floors with every step and floor change: only one row is
 * spare beyond the edge, and a fast walker needs the new one before the
 * throttle would paint it (#1223). Other changes of the ground (doors,
 * dropped items) wait for the throttle. Only tiles that enter, leave or
 * change allocate or release sprites.
 */
const TILE_REVISION_THROTTLE_MS = 300;
/** Coloured 7.6 outfits kept on the GPU: about 1800 cells. */
const OUTFIT_BYTES = 8 << 20;

/**
 * Settings fires this when the brightness slider moves so the light
 * overlay rebuilds immediately (a preference change fires no
 * world.onChange).
 */
export const LIGHT_PREF_EVENT = 'jamera:light-pref';

let liveItemAnimation: ReturnType<typeof createLiveTileAnimation> | null = null;

/** Animated scenery currently on screen, for the playtest idle check. */
export function liveAnimationStats(): { animated: number; animating: boolean } {
  return { animated: liveItemAnimation?.sprites.size ?? 0, animating: liveItemAnimation?.running ?? false };
}

// Playtest probes (#451, #454); null unless playtest mode is on.
let forwardStepObserver: ((step: CreatureStep) => void) | null = null;
export function setForwardStepObserver(observer: ((step: CreatureStep) => void) | null): void {
  forwardStepObserver = observer;
}
let liveViewProbe: (() => { cells: ViewCell[]; pendingMs: number }) | null = null;
/** Visible cells around the player and how long a tile revision has waited to paint. */
export function liveViewCells(): { cells: ViewCell[]; pendingMs: number } | null {
  return liveViewProbe?.() ?? null;
}

let liveCreatureProbe: ((x: number, y: number) => number | null) | null = null;
/** Id of the other creature drawn at a world point on the player's floor, for pointer hit-testing. */
export function liveCreatureDrawnAt(x: number, y: number): number | null {
  return liveCreatureProbe?.(x, y) ?? null;
}

/**
 * Bridges `GameWorld` → PIXI: subscribes to `world.onChange` and repaints
 * the visible region around the player using the `SpriteAtlas` the cache
 * PR exposed. Returns a teardown for the caller to invoke on re-login or
 * page unload — without it, the previous session's container would leak
 * into the new session's stage.
 *
 * Only dirty floors are scanned. Tile sprites persist across scans while
 * their item stacks match, with creatures seated after their rendered row.
 */
export function bindRenderer(
  world: GameWorld,
  atlas: SpriteAtlas,
  app: Application,
  chatManager?: ChatManager,
  prewalk?: PrewalkState,
  getTargetId?: () => number,
  onWorldRoot?: (root: Container, selfMoving: (now: number) => boolean, nameplateOf: (id: number) => Container | null) => void,
  getFollowId?: () => number,
  /** Who the controller marks in the Battle list. */
  getMarkedId?: () => number,
): () => void {
  let root: Container | null = null;
  /** After a texture was let go: Pixi binds every one its old list names, also those no sprite shows any more. */
  function forgetDrawList(): void {
    for (const group of [root?.renderGroup, effectSprites.container.renderGroup]) if (group) group.structureDidChange = true;
  }
  // Deepest first, with both tiles and creatures sharing each floor's
  // perspective offset. A roof therefore covers everything below it.
  const floorsRoot = new Container();
  floorsRoot.sortableChildren = true;
  const floors = new Map<number, TileFloor>();
  const itemAnimation = createLiveTileAnimation();
  liveItemAnimation = itemAnimation;
  // Nameplates and the attack marker ride above the floor stack and the
  // light overlay, except those of creatures under a drawn upper floor
  // (see drawCreatures). The SELF nameplate is always here: it hangs a tile
  // above the player's head, which right under a stairwell opening is
  // exactly where the floor-above ground paints.
  // Always safe on top: drawnAbove is non-empty only when the roof probe
  // found the player position UNcovered, so nothing legitimately hides
  // the player (and their name) while above-floors are drawn.
  let plateLayer: Container | null = null;
  // A newly visible floor needs its creatures even when they stand still.
  let tileLayoutRev = 0;
  // Persistent like the bubble layer; tiles, creatures and light insert
  // themselves below it.
  const effectSprites = new EffectSprites();
  // Light overlay (multiply-blended) above tiles + creatures. The
  // RenderTexture, bubble pool, and mask persist across rebuilds —
  // buildIlluminationOverlay resizes/recycles them.
  let lightLayer: Sprite | null = null;
  let lightKey = '';
  // Tile lights change only with the tiles. Creature poses rebuild the
  // overlay many times a second; rescanning every drawn floor for those
  // took 56% of webOS CPU while walking through Rookgaard. The key follows
  // the live tile revision, so lights never lag a throttled tile repaint.
  let tileLights: LightSource[] = [];
  let tileLightKey = '';
  // What the current overlay texture was rendered from (see lightContentKey).
  let lightContent = '';
  const dropLightLayer = (parent: Container): void => {
    if (!lightLayer) return;
    parent.removeChild(lightLayer);
    lightLayer.destroy();
    lightLayer = null;
    lightContent = '';
  };
  let illuminationTexture: RenderTexture | undefined;
  const lightSpritePool = new LightSpritePool();
  let lightMask: ReturnType<typeof createLightMaskTexture> | undefined;
  let paintedCenterX = NaN;
  let paintedCenterY = NaN;
  let paintedCenterZ = NaN;
  let paintedTileRevision = -1;
  // Per-floor paint bookkeeping mirroring world.tileRevisionByZ, so the
  // throttled revision path repaints only the floors that changed.
  const paintedRevisionByZ = new Map<number, number>();
  // Roof-probe result (shallowest floor still drawn) and its input
  // fingerprint — recomputed only when the inputs move, not per frame.
  let firstVisible = world.playerZ;
  let lastProbeKey = '';
  let paintedFirstVisible = NaN;
  let lastTileRebuildAt = 0;
  let deferredRepaint: number | undefined;
  let creatureKey = '';
  let paintedTarget = 0, paintedFollow = 0, paintedMark = 0;
  // Nameplates persist across rebuilds (PIXI Text layout is costly);
  // keyed by creature id, evicted when the creature leaves view.
  const nameplates = new Map<number, NameplateHandle>();
  // Speech bubbles live in their own persistent layer, reparented on top
  // of each rebuilt container and updated every frame — bubble motion and
  // expiry must not depend on tiles changing.
  const bubbles = chatManager ? new SpeechBubbleRenderer() : null;
  // Floating damage/heal numbers — pooled Texts updated every frame
  // while any are live, in their own persistent layer like bubbles.
  const combatTexts = new CombatTextRenderer();
  // A creature speaking while everything stands still fires no
  // world.onChange — subscribe to the manager so a fresh bubble
  // repaints immediately and arms the rAF loop; unsubscribed on
  // teardown.
  const unsubscribeChat = chatManager ? chatManager.subscribe(() => update()) : null;

  // Center the player tile on the canvas. The 0.5 offset puts the
  // *center* of the player's tile at the canvas center instead of
  // the tile's top-left corner. Use `app.screen` (CSS pixels — what
  // the scene graph uses) rather than `app.canvas` (device pixels,
  // off by `devicePixelRatio` with autoDensity). The stage carries the
  // cover zoom (see viewport.ts), so screen px → stage units divides
  // by the stage scale.
  const recenter = (container: Container, camX = world.playerX, camY = world.playerY): void => {
    const zoom = app.stage?.scale?.x || 1;
    const area = getPlayArea(app);
    container.x = (area.x + area.width / 2) / zoom - (camX + 0.5) * TILE_SIZE;
    container.y = (area.y + area.height / 2) / zoom - (camY + 0.5) * TILE_SIZE;
  };

  /** The part of the world the play area shows, in world pixels. */
  const view = () => {
    if (!root) return undefined;
    const zoom = app.stage?.scale?.x || 1;
    const area = getPlayArea(app);
    return {
      left: area.x / zoom - root.x, right: (area.x + area.width) / zoom - root.x,
      top: area.y / zoom - root.y, bottom: (area.y + area.height) / zoom - root.y,
    };
  };

  // Per-rebuild registry of creature display nodes at their build-time
  // base positions — the per-frame glide pass nudges these (and the
  // camera) by the interpolated fraction without rebuilding anything.
  let movables: CreatureDisplay[] = [];
  // Creature bodies persist across pose ticks; drawCreatures updates them.
  const creatureSprites = new CreatureSprites();
  // Coloured outfit cells of 7.6; streamed assets keep theirs in the atlas.
  const tintedCache = new PicturePages(OUTFIT_BYTES, () => {
    const shown = new Set<Texture>();
    creatureSprites.visitTextures((texture) => shown.add(texture));
    return shown;
  }, undefined, () => forgetDrawList());

  // ── Sprites that load on demand (8.60 assets) ──
  const { stream } = atlas;
  const walkFrameMs = stream?.walkStepMs ?? WALK_FRAME_MS;
  // Counts creature pictures arriving, so the creature pass runs again.
  let poseRev = 0;
  /** How soon a tile's sprites are needed: what the player sees first, then where they are heading. */
  const tilePriority = (x: number, y: number, z: number): SheetPriority => {
    // Tiles of other floors are drawn shifted by the floor difference.
    const dx = x + (z - world.playerZ) - world.playerX;
    const dy = y + (z - world.playerZ) - world.playerY;
    if (dx >= -HALF_W_LEFT && dx <= HALF_W_RIGHT && dy >= -HALF_H_TOP && dy <= HALF_H_BOTTOM) {
      return z === world.playerZ ? SheetPriority.Visible : SheetPriority.OtherFloor;
    }
    const facing = world.getCreature(world.playerCreatureId)?.direction ?? -1;
    const ahead = facing === 0 ? dy < 0 : facing === 1 ? dx > 0 : facing === 2 ? dy > 0 : facing === 3 && dx < 0;
    return ahead ? SheetPriority.Ahead : SheetPriority.Likely;
  };
  function floorFor(z: number): TileFloor {
    let floor = floors.get(z);
    if (!floor) {
      floor = new TileFloor(
        atlas.datIndex, (id, priority) => atlas.get(id, priority), itemAnimation.sprites,
        stream && ((x, y) => tilePriority(x, y, z)),
        z <= SEA_FLOOR ? underRoof((x, y) => atlas.datIndex.get(world.getTile(x, y, z - 1)?.items[0]?.id ?? 0)?.attrs.has(DatAttr.Ground) ?? false) : undefined,
      );
      floor.container.zIndex = -z;
      floorsRoot.addChild(floor.container);
      floors.set(z, floor);
    }
    const offset = floorLayerOffset(z, world.playerZ);
    floor.container.position.set(offset.x * TILE_SIZE, offset.y * TILE_SIZE);
    return floor;
  }
  const unbindScene = stream?.bindScene({
    visit: (use: (texture: Texture, priority: SheetPriority) => void) => {
      for (const [z, floor] of floors) floor.visitTextures((texture, x, y) => use(texture, tilePriority(x, y, z)));
      creatureSprites.visitTextures((texture) => use(texture, SheetPriority.Visible));
      effectSprites.visitTextures((texture) => use(texture, SheetPriority.Visible));
    },
    posesMissing: () => creatureSprites.posesMissing(),
    texturesReady: (textures) => {
      for (const floor of floors.values()) floor.refreshTextures(textures);
      creatureSprites.refreshTextures(textures);
      refreshSprites(effectSprites.spriteParent, textures);
    },
    texturesGone: forgetDrawList,
    posesReady: () => {
      poseRev++;
      // While something moves, this frame's update is already on its way.
      if (rafId === 0) update();
    },
  });

  // Per-creature playout buffers (see playbackPosAt).
  const playback = new Map<number, PlaybackBuffer>();

  // Self position changes seen so far, for attributing new ones to the
  // pre-walk prediction chain (same counter the walk controller reads).
  let seenSelfSteps = world.selfSteps;
  let seenSelfPos = { x: world.playerX, y: world.playerY, z: world.playerZ };

  // The server's formula for the step the creature just took: ground
  // speed of the tile it ENTERED over its current speed — the server
  // holds it there that long before its next step (Creature::getStepDuration
  // reads the tile it stands on). 0x8F updates keep WorldCreature.speed
  // fresh, so hastes shorten the glide immediately.
  const groundSpeedAt = (x: number, y: number, z: number): number => {
    const groundId = world.getTile(x, y, z)?.items[0]?.id;
    const groundAttr = groundId !== undefined
      ? atlas.datIndex.get(groundId)?.attrs.get(DatAttr.Ground)
      : undefined;
    return typeof groundAttr === 'number' ? groundAttr : 0;
  };
  const stepMsFor = (c: WorldCreature, from: PlaybackSample): number => {
    const diagonal = from.x !== c.x && from.y !== c.y;
    return expectedStepMs(c.speed, groundSpeedAt(c.x, c.y, c.z), diagonal, world.diagonalStepCost(c.id), world.stepBeatMs);
  };

  const playbackFor = (c: WorldCreature): PlaybackBuffer => {
    let p = playback.get(c.id);
    if (!p) {
      // Seed in the past so a creature with no pending motion renders
      // at its tile immediately.
      p = {
        samples: [{ x: c.x, y: c.y, z: c.z, at: (c.lastMoveAt ?? 0) - RENDER_DELAY_MS }],
        cadence: STEP_GLIDE_DEFAULT_MS,
      };
      playback.set(c.id, p);
    }
    const last = p.samples[p.samples.length - 1];
    // Both append paths ignore a repeated position. Avoid looking up
    // ground speed and computing step duration again on every pose tick.
    if (last && last.x === c.x && last.y === c.y && last.z === c.z) return p;
    const stepMs = last ? stepMsFor(c, last) : 0;
    const append = c.id === world.playerCreatureId ? appendPlaybackSample : appendForwardSample;
    append(p, { x: c.x, y: c.y, z: c.z, at: c.lastMoveAt ?? performance.now() }, stepMs);
    const next = p.samples[p.samples.length - 1];
    if (forwardStepObserver && last && next !== last && next.stepMs !== undefined
      && c.id !== world.playerCreatureId && next.z === last.z
      && Math.abs(next.x - last.x) <= 1 && Math.abs(next.y - last.y) <= 1) {
      const pendingAfter = performance.now() - RENDER_DELAY_MS;
      forwardStepObserver({
        id: c.id, at: next.at, stepMs, speed: c.speed,
        groundFrom: groundSpeedAt(last.x, last.y, last.z), groundTo: groundSpeedAt(next.x, next.y, next.z),
        diagonal: next.x !== last.x && next.y !== last.y,
        queued: p.samples.filter((q) => q.at > pendingAfter).length,
      });
    }
    return p;
  };

  // Self renders the pre-walk prediction when one is live — the glide
  // starts at the send, runs the server's expected step duration, and
  // renders on the wall clock (prediction has no arrival to delay by).
  // With no prediction (server pushes, floor changes, any flush) self
  // falls back to the finish-at-confirmation playout buffer; everyone
  // else glides forward at their true speed.
  const stateAt = (c: WorldCreature, p: { samples: PlaybackSample[]; cadence: number }, t: number, now: number): PlaybackState => {
    if (c.id === world.playerCreatureId) {
      const predicted = prewalk ? prewalkStateAt(prewalk, now) : null;
      return predicted ?? playbackStateAt(p.samples, p.cadence, t);
    }
    return forwardStateAt(p.samples, t);
  };

  /** When this creature's last queued glide fully lands (rAF keep-alive). */
  const settleAt = (c: WorldCreature, p: { samples: PlaybackSample[] }): number => {
    const last = p.samples[p.samples.length - 1];
    return c.id === world.playerCreatureId ? last.at : (last.startAt ?? last.at) + (last.stepMs ?? 0);
  };

  const playbackStateFor = (c: WorldCreature, now: number): PlaybackState => {
    const p = playbackFor(c);
    return stateAt(c, p, now - RENDER_DELAY_MS, now);
  };

  const renderPosFor = (c: WorldCreature, now: number): RenderPos => {
    const { x, y } = playbackStateFor(c, now);
    return { x, y };
  };

  /** The same, on top of whatever stands there. The camera and the drawing order keep to the tiles. */
  const drawnPosFor = (c: WorldCreature, now: number): RenderPos => standingAt(world, atlas.datIndex, renderPosFor(c, now), c.z);

  const glide = (now: number, motion: ReadonlyMap<number, PlaybackState>): void => {
    if (!root) return;
    const self = world.getCreature(world.playerCreatureId);
    const cam = self ? motion.get(self.id) ?? renderPosFor(self, now) : { x: world.playerX, y: world.playerY };
    recenter(root, cam.x, cam.y);
    for (const m of movables) {
      const p = motion.get(m.c.id) ?? renderPosFor(m.c, now);
      const drawn = standingAt(world, atlas.datIndex, p, m.c.z);
      m.node.x = m.baseX + (drawn.x - m.c.x) * TILE_SIZE;
      m.node.y = m.baseY + (drawn.y - m.c.y) * TILE_SIZE;
      if (m.node.parent !== plateLayer) m.node.zIndex = creatureDrawOrder(p.y, p.x);
    }
  };

  /**
   * Repaint the effects layer for this frame: every live magic effect
   * at its current animation phase, plus the attack-target square.
   */
  const drawEffects = (now: number): void => {
    effectSprites.begin();

    for (const e of world.magicEffects) {
      if (e.z !== world.playerZ) continue;
      const thing = atlas.effectIndex.get(e.effectId);
      if (!thing) continue;
      const fg = thing.frameGroup;
      const phase = fg.animation
        ? playedPhaseAt(fg.animation, now - e.startedAt)
        : effectPhaseAt(now, e.startedAt, fg.animationPhases);
      if (phase < 0) continue;
      // Position-derived pattern variation, same rule as ground items.
      const patX = ((e.x % fg.numPatternX) + fg.numPatternX) % fg.numPatternX;
      const patY = ((e.y % fg.numPatternY) + fg.numPatternY) % fg.numPatternY;
      const displacement = readPixelDisplacement(thing), at = standingAt(world, atlas.datIndex, e, e.z);
      for (let h = fg.height - 1; h >= 0; h--) {
        for (let w = fg.width - 1; w >= 0; w--) {
          const id = fg.spriteIds[spriteIndex(fg, phase, patX, patY, 0, h, w)];
          if (!id) continue;
          const texture = atlas.get(id);
          if (!texture) continue;
          effectSprites.sprite(texture, (at.x - w) * TILE_SIZE - displacement.x, (at.y - h) * TILE_SIZE - displacement.y);
        }
      }
    }

    for (const s of world.distanceShots) {
      if (s.fromZ !== world.playerZ) continue;
      const thing = atlas.missileIndex.get(s.missileId);
      if (!thing) continue;
      const fg = thing.frameGroup;
      const { patX, patY } = missilePattern(s.toX - s.fromX, s.toY - s.fromY);
      // 7.6 missiles declare the full 3×3 grid; clamp anyway so a
      // sparse custom .dat degrades to a wrong-facing sprite, not a hole.
      const id = fg.spriteIds[spriteIndex(
        fg, 0,
        Math.min(patX, fg.numPatternX - 1), Math.min(patY, fg.numPatternY - 1),
        0, 0, 0,
      )];
      if (!id) continue;
      const texture = atlas.get(id);
      if (!texture) continue;
      const u = shotProgressAt(now, s.startedAt);
      const displacement = readPixelDisplacement(thing);
      effectSprites.sprite(
        texture,
        (s.fromX + (s.toX - s.fromX) * u) * TILE_SIZE - displacement.x,
        (s.fromY + (s.toY - s.fromY) * u) * TILE_SIZE - displacement.y,
      );
    }

    for (const [creatureId, square] of world.creatureSquares) {
      const target = world.getCreature(creatureId);
      if (!target || target.z !== world.playerZ) continue;
      // Follow the creature through its glide, not its logical tile —
      // drawnPosFor is the same place the creature sprite has.
      const p = drawnPosFor(target, now), aside = creatureDisplacement(target, atlas);
      effectSprites.square(tibiaColorToHex(square.color), p.x * TILE_SIZE - aside.x, p.y * TILE_SIZE - aside.y);
    }
    effectSprites.end();
  };

  /** Timed effects can outlast the 7.6 default. */
  const effectLifetime = stream && ((effectId: number): number => {
    const timing = atlas.effectIndex.get(effectId)?.frameGroup.animation;
    return timing ? animationTotalMs(timing) : MAGIC_EFFECT_TTL_MS;
  });

  let rafId = 0;

  const update = (): void => {
    // A sub-phase a throw leaves open closes with this span (end-by-token).
    const span = spanBegin('update');
    try {
      updateScene();
    } finally {
      spanEnd(span);
    }
  };

  const updateScene = (): void => {
    const now = performance.now();
    world.pruneEffects(now, effectLifetime);

    // ── Roof probe: how far above the player the view reaches ──
    // Cheap (≤5 positions × ≤7 floors) but not per-frame: keyed on the
    // camera endpoint tiles, the player floor, and the revisions of
    // every floor that could provide cover (a door or map edit can
    // change coverage without anyone moving). During a glide BOTH
    // endpoint tiles are probed and the more-covered one wins, so a
    // roof doesn't blink back in for the half-step where only one
    // endpoint is indoors (design-doc anti-flicker rule, PoC fabe172).
    // Runs before the rAF-keep-alive check below: the drawn-floor set
    // it feeds decides which creatures' walks keep the loop armed.
    const selfC = world.getCreature(world.playerCreatureId);
    const cam = selfC ? renderPosFor(selfC, now) : { x: world.playerX, y: world.playerY };
    const ep = glideEndpoints(cam.x, cam.y);
    const probeKey = `${ep.fromX}:${ep.fromY}:${ep.toX}:${ep.toY}:${world.playerZ}:`
      + coveringRevisionKey(world.tileRevisionByZ, world.playerZ);
    if (probeKey !== lastProbeKey) {
      firstVisible = firstVisibleFloorForGlide(
        world, atlas.datIndex, ep.fromX, ep.fromY, ep.toX, ep.toY, world.playerZ,
      );
      lastProbeKey = probeKey;
    }
    // Deepest-first, matching container stacking order; playerZ is
    // always the last entry of drawnBelow.
    const drawnBelow = drawnFloorsBelow(world.playerZ);
    const drawnAbove = drawnFloorsAbove(firstVisible, world.playerZ);

    // Effects animate frame-by-frame, so the rAF loop must stay armed
    // while any is live — a spell landing while everyone stands still
    // reaches here through world.onChange, then this keeps it playing.
    const effectsActive = world.magicEffects.length > 0
      || world.animatedTexts.length > 0
      || world.distanceShots.length > 0
      || world.creatureSquares.size > 0;
    // Synchronize samples before deciding whether the rAF loop stays armed.
    // The pose key includes the exact set of moving creatures so starting or
    // finishing a glide repaints the walk/idle frame immediately.
    const playbackT = now - RENDER_DELAY_MS;
    // Reconcile the pre-walk chain before sampling: attribute any new
    // self steps to pending predictions, expire overdue ones, and hand
    // fully-played-out chains back to the playout buffer.
    if (prewalk) {
      const delta = world.selfSteps - seenSelfSteps;
      seenSelfSteps = world.selfSteps;
      const pos = { x: world.playerX, y: world.playerY, z: world.playerZ };
      // A step nothing predicted (follow, chase) glides over the server's
      // next-step delay: the ground of the tile entered, times the cost of a
      // diagonal (otserv Creature::getSleepTicks/getStepDuration).
      reconcileSelfMoves(prewalk, seenSelfPos, pos, delta, now, (to, diagonal) =>
        serverStepMs(world.getCreature(world.playerCreatureId)?.speed ?? 0, groundSpeedAt(to.x, to.y, to.z), diagonal,
          world.diagonalStepCost(world.playerCreatureId), world.stepBeatMs));
      seenSelfPos = pos;
      settlePrewalk(prewalk, now, RENDER_DELAY_MS);
      // Face the predicted step as it happens. The server only turns
      // the creature at confirmation — a full step after the glide
      // began, which reads as moonwalking on every direction change.
      // Same value syncSelfCreature will write when the step confirms.
      const active = prewalkActiveStep(prewalk, now);
      if (active) {
        const self = world.getCreature(world.playerCreatureId);
        if (self) {
          self.direction = directionFromStepDelta(
            active.toX - active.fromX,
            active.toY - active.fromY,
            self.direction,
          );
        }
      }
    }
    forgetGoneCreatures(playback, (id) => id === world.playerCreatureId || world.getCreature(id) !== undefined, now);
    const motionStates = new Map<number, PlaybackState>();
    const movingIds: number[] = [];
    // Drawn away from their own tile. When one arrives, also by a jump, a
    // roof over the place it left no longer counts.
    const awayIds: number[] = [];
    let anyWalking = false;
    const creatures = world.getAllCreatures();
    for (const c of creatures) {
      if (!drawnBelow.includes(c.z) && !drawnAbove.includes(c.z)) continue;
      const p = playbackFor(c);
      const state = stateAt(c, p, playbackT, now);
      motionStates.set(c.id, state);
      if (state.moving) movingIds.push(c.id);
      if (state.x !== c.x || state.y !== c.y) awayIds.push(c.id);
      if (playbackT < settleAt(c, p)) anyWalking = true;
    }
    // A live prediction chain keeps the loop armed through its glides,
    // rest-while-pending waits, and the playout handoff — none of which
    // the (confirmation-based) settleAt above can see.
    if (prewalk && prewalk.steps.length > 0) anyWalking = true;
    movingIds.sort((a, b) => a - b);
    const bubblesActive = chatManager && chatManager.speechBubbles.length > 0;
    const poseKey = movingIds.length > 0
      ? `${Math.floor(now / walkFrameMs)}:${movingIds.map((id) => `${id}/${motionStates.get(id)?.facing ?? ''}`).join(',')}`
      : 'idle';
    if ((anyWalking || bubblesActive || effectsActive) && rafId === 0) {
      const tick = (): void => {
        rafId = 0;
        update();
      };
      rafId = requestAnimationFrame(tick);
    }
    if (!root) {
      // The camera moves root every frame. As its own render group that is
      // one GPU-side transform instead of re-deriving every tile and creature
      // sprite's world transform (17% of webOS CPU while walking).
      root = new Container({ isRenderGroup: true });
      app.stage.addChild(root);
      root.addChild(floorsRoot);
      plateLayer = new Container();
      root.addChild(plateLayer);
      root.addChild(effectSprites.container);
      root.addChild(combatTexts.getContainer());
      if (bubbles) root.addChild(bubbles.getContainer());
      onWorldRoot?.(root, now => {
        const self = world.getCreature(world.playerCreatureId);
        return !!self && playbackStateFor(self, now).moving;
      }, id => nameplates.get(id)?.container ?? null);
    }

    // ── Tile layers (expensive): with every step, other changes throttled ──
    const moved = world.playerX !== paintedCenterX || world.playerY !== paintedCenterY;
    const zChanged = world.playerZ !== paintedCenterZ;
    const revChanged = world.tileRevision !== paintedTileRevision;
    const fullRebuild = zChanged || moved;
    // Stepping through a door changes no tile and moves the player one
    // step — the roof-culling moment rides on the probe result alone,
    // immediate (a vanishing roof must not wait out the throttle).
    const roofStateChanged = firstVisible !== paintedFirstVisible;
    const revisionDue = revChanged && now - lastTileRebuildAt >= TILE_REVISION_THROTTLE_MS;
    if (fullRebuild || roofStateChanged || revisionDue) {
      if (deferredRepaint !== undefined) {
        window.clearTimeout(deferredRepaint);
        deferredRepaint = undefined;
      }
      // A roof change may run before the timer. Paint any pending below-floor
      // edits too before recording the whole world's revision as painted.
      const belowToRebuild = fullRebuild ? drawnBelow
        : dirtyFloorsWithBelowOcclusion(drawnBelow, paintedRevisionByZ, world.tileRevisionByZ);
      // The above set is a function of the probe, so a probe change
      // rebuilds that whole (small, sparse) stack; roof-culled means
      // drawnAbove is simply empty and the parent ends up childless.
      const rebuildAllAbove = fullRebuild || roofStateChanged;
      const aboveToRebuild = rebuildAllAbove ? drawnAbove
        : revisionDue ? dirtyFloors(drawnAbove, paintedRevisionByZ, world.tileRevisionByZ)
          : [];
      if (belowToRebuild.length > 0 || aboveToRebuild.length > 0 || rebuildAllAbove) {
        const repaintStart = performance.now();
        const repaintSpan = spanBegin('repaint');
        for (const [z, floor] of floors) {
          if (drawnBelow.includes(z) || drawnAbove.includes(z)) continue;
          floor.destroy();
          floors.delete(z);
          paintedRevisionByZ.delete(z);
        }
        if (fullRebuild) {
          paintedCenterX = world.playerX;
          paintedCenterY = world.playerY;
          paintedCenterZ = world.playerZ;
        }
        // GLIDE_PAD covers the pursuing camera trailing behind the
        // confirmed position — the trailing edge shows lingering known
        // tiles instead of black. Undescribed tiles stay black but sit
        // past the leading edge, never on screen. Partial (per-floor)
        // rebuilds reuse the painted center so every floor keeps
        // covering the exact same region.
        const x1 = paintedCenterX - HALF_W_LEFT - GLIDE_PAD;
        const y1 = paintedCenterY - HALF_H_TOP - GLIDE_PAD;
        const x2 = paintedCenterX + HALF_W_RIGHT + GLIDE_PAD;
        const y2 = paintedCenterY + HALF_H_BOTTOM + GLIDE_PAD;
        const below = visibleTilesBelow(
          world, atlas.datIndex, x1, y1, x2, y2, belowToRebuild, world.playerZ,
        );
        const frame = itemAnimation.frame();
        for (const z of [...belowToRebuild, ...aboveToRebuild]) {
          paintedRevisionByZ.set(z, world.tileRevisionByZ.get(z) ?? 0);
          const dz = z - world.playerZ;
          const tiles = dz < 0 ? world.tilesOnFloor(x1 - dz, y1 - dz, x2 - dz, y2 - dz, z) : below.get(z);
          // A newly closed floor must still drop its old sprites and animations.
          if (tiles || floors.has(z)) floorFor(z).updateLive(world, tiles ?? [], frame);
        }
        itemAnimation.sync();
        if (fullRebuild) stream?.viewMoved();
        paintedFirstVisible = firstVisible;
        lastTileRebuildAt = now;
        // A floor may have entered or left the visible stack.
        tileLayoutRev++;
        // Tile rebuild cost — the phone-CPU half of the lag decomposition.
        spanEnd(repaintSpan);
        reportMetric('repaint', performance.now() - repaintStart);
      }
      // Sync even when no drawn floor was dirty: the global counter also
      // moves for floors this renderer never draws, and chasing those
      // would re-diff (and rebuild the light overlay) every update.
      paintedTileRevision = world.tileRevision;
    } else if (revChanged && deferredRepaint === undefined) {
      // An idle scene has no animation frame to revisit a throttled revision.
      // Keep the first deadline even when later packets update more tiles.
      deferredRepaint = window.setTimeout(() => {
        deferredRepaint = undefined;
        update();
      }, Math.ceil(TILE_REVISION_THROTTLE_MS - (now - lastTileRebuildAt)));
    }

    // ── Creature layers (cheap): poses + creature state ──
    // Refresh creatures on newly visible floors as well as on pose changes.
    const ck = `${world.creatureRevision}:${poseKey}:${world.playerZ}:${world.playerX}:${world.playerY}:${tileLayoutRev}:${poseRev}:${worldTextScale()}:${awayIds.join()}`;
    const target = getTargetId?.() ?? 0, follow = getFollowId?.() ?? 0, marked = getMarkedId?.() ?? 0;
    if (ck !== creatureKey || target !== paintedTarget || follow !== paintedFollow || marked !== paintedMark) {
      const creaturesSpan = spanBegin('creatures');
      // A creature can glide into an opening on a floor with no visible tiles.
      for (const c of creatures) {
        if (drawnBelow.includes(c.z) && !floors.has(c.z)) floorFor(c.z);
      }
      const layers = new Map([...floors].map(([z, floor]) => [z, floor.container]));
      movables = drawCreatures(
        world, atlas, layers, tintedCache, nameplates,
        (c) => motionStates.get(c.id)?.moving ?? playbackStateFor(c, now).moving,
        now, plateLayer, target, creatureSprites, (c) => motionStates.get(c.id)?.facing ?? c.direction,
        (c) => motionStates.get(c.id) ?? c, follow, marked,
      );
      tintedCache.upload();
      spanEnd(creaturesSpan);
      creatureKey = ck;
      paintedTarget = target; paintedFollow = follow; paintedMark = marked;
      // Every tile repaint changes the key as well.
      stream?.sceneDrawn();
    }

    for (const [z, floor] of floors) { floor.container.tint = levelTint(z, world.playerZ); floor.shadeRoofed(roofTint()); }

    // ── Light overlay: server world light × brightness preference ──
    const ambientColor = computePlayerAmbient(world.worldLight.level, world.worldLight.color, loadLightMode(), loadBrightness());
    // Multiplying by pure white is a no-op, and additive light bubbles
    // cannot brighten it further. Skip the render-texture pass in daylight.
    const lk = ambientColor === 0xffffff ? 'off'
      : `${paintedTileRevision}:${creatureKey}:${ambientColor}`;
    if (lk !== lightKey) {
      const lightSpan = spanBegin('light');
      if (lk === 'off') {
        dropLightLayer(root);
      } else {
        // The light texture and painted tiles must keep the same bounds
        // or the trailing edge briefly shows at full brightness.
        const x1 = paintedCenterX - HALF_W_LEFT - GLIDE_PAD;
        const x2 = paintedCenterX + HALF_W_RIGHT + GLIDE_PAD;
        const y1 = paintedCenterY - HALF_H_TOP - GLIDE_PAD;
        const y2 = paintedCenterY + HALF_H_BOTTOM + GLIDE_PAD;
        // Creature-carried lights (the player's glow, torches in hand)
        // — any DRAWN floor's carriers count, matching the tile-light
        // gather below; only ones whose bubble can reach the visible
        // region (light intensity caps at 7 tiles).
        const MAX_LIGHT_REACH = 7;
        // Floor/light filters run BEFORE the position lookup: renderPosFor
        // seeds a persistent playback entry per creature, which dark-only
        // carriers on undrawn floors must not accumulate.
        const extraLights: LightSource[] = creatures
          .filter((c) => (drawnBelow.includes(c.z) || drawnAbove.includes(c.z)) && c.lightLevel > 0)
          .map((creature) => {
            // Carriers glow at their floor's screen cell — shifted like
            // its container (floorLayerOffset), so the bubble tracks the
            // sprite, not the raw world coordinate.
            const raw = drawnPosFor(creature, now);
            const dz = creature.z - world.playerZ;
            return { creature, position: { x: raw.x + dz, y: raw.y + dz } };
          })
          .filter(({ position }) =>
            position.x >= x1 - MAX_LIGHT_REACH && position.x <= x2 + MAX_LIGHT_REACH
            && position.y >= y1 - MAX_LIGHT_REACH && position.y <= y2 + MAX_LIGHT_REACH)
          .map(({ creature, position }) => creatureLightSource(creature, position));
        // Every drawn floor feeds ONE merged overlay (design doc:
        // classic behavior, no per-floor light layers) — a torch on the
        // stairs above you lights your view; the sealed cellar's does
        // not, because a culled floor is never in the drawn set.
        const litFloors = [...drawnBelow, ...drawnAbove];
        const tk = `${world.tileRevision}:${x1}:${y1}:${litFloors.join(',')}:${world.playerZ}`;
        if (tk !== tileLightKey) {
          tileLights = collectTileLights(world.lightTiles, atlas.datIndex, x1, y1, x2, y2, litFloors, world.playerZ);
          tileLightKey = tk;
        }
        // A pose tick or a region shift changes lk, but the texture depends
        // only on the ambient color, the region size and where the sources
        // sit in it. Walking at night with no light moving relative to the
        // region used to re-render the same texture several times per step.
        const content = lightContentKey(ambientColor, x1, y1, x2, y2, tileLights, extraLights);
        if (lightLayer && content === lightContent) {
          lightLayer.position.set(x1 * TILE_SIZE, y1 * TILE_SIZE);
        } else {
          dropLightLayer(root);
          lightContent = content;
          lightMask ??= createLightMaskTexture();
          illuminationTexture ??= RenderTexture.create({ width: 1, height: 1 });
          lightLayer = buildIlluminationOverlay(
            app, world, atlas.datIndex, lightMask,
            illuminationTexture, lightSpritePool,
            x1, y1, x2, y2, litFloors,
            {
              ambientColor,
              enabled: true,
              extraLights,
              tileLights,
            },
            world.playerZ,
          );
          // Above the floor stack and its creatures — roofs darken
          // with the world too — below the bubble layer.
          root.addChildAt(lightLayer, root.getChildIndex(floorsRoot) + 1);
        }
      }
      lightKey = lk;
      spanEnd(lightSpan);
    }

    const effectsSpan = spanBegin('effects');
    drawEffects(now);
    glide(now, motionStates);
    setWorldView(world, { extent: getVisibleTiles(app), positions: motionStates });
    // After the glide: the numbers keep clear of names where these are drawn now.
    const visible = view();
    combatTexts.update(world, now, nameplates.values(), visible);
    if (chatManager && bubbles) {
      bubbles.update(chatManager, world.playerZ, z => drawnBelow.includes(z) || drawnAbove.includes(z), Date.now(), visible);
    }
    spanEnd(effectsSpan);
  };

  const onLightPref = (): void => update();
  window.addEventListener(LIGHT_PREF_EVENT, onLightPref);

  // A viewport change alters `app.screen` and the stage zoom but fires
  // no world change — recenter the existing container without
  // rebuilding it. VIEWPORT_EVENT arrives *after* the app-level
  // debounce actually resized the renderer (a plain `resize` listener
  // would read pre-resize dimensions); the raw `resize` listener stays
  // as a fallback for tests / non-cover hosts.
  const onResize = (): void => {
    if (root) recenter(root);
  };
  // Names of another size can reach under a roof, or no longer.
  const onViewport = (): void => { onResize(); if (root) update(); };
  window.addEventListener('resize', onResize);
  window.addEventListener(VIEWPORT_EVENT, onViewport);

  const viewProbe = (): { cells: ViewCell[]; pendingMs: number } => {
    const drawn = [...drawnFloorsBelow(world.playerZ), ...drawnFloorsAbove(firstVisible, world.playerZ)];
    const cells: ViewCell[] = [];
    for (let dy = -HALF_H_TOP; dy <= HALF_H_BOTTOM; dy++) {
      for (let dx = -HALF_W_LEFT; dx <= HALF_W_RIGHT; dx++) {
        let painted = false;
        let known = false;
        for (const z of drawn) {
          const o = z - world.playerZ;
          const wx = world.playerX + dx - o;
          const wy = world.playerY + dy - o;
          painted ||= floors.get(z)?.has(wx, wy) ?? false;
          known ||= (world.getTile(wx, wy, z)?.items.length ?? 0) > 0;
        }
        cells.push({ dx, dy, painted, known });
      }
    }
    const pendingMs = world.tileRevision !== paintedTileRevision ? performance.now() - lastTileRebuildAt : 0;
    return { cells, pendingMs };
  };
  liveViewProbe = viewProbe;
  const creatureProbe = (x: number, y: number): number | null => {
    const now = performance.now();
    const others = movables.filter(({ c }) => c.id !== world.playerCreatureId);
    return creatureDrawnAt(others, (c) => drawnPosFor(c, now), x, y, world.playerZ)?.id ?? null;
  };
  liveCreatureProbe = creatureProbe;

  const stopTextRestore = bindWorldTextRestore(() => {
    forgetDrawList();
    lightMask?.destroy(true);
    lightMask = undefined;
    lightKey = lightContent = '';
    if (lightLayer) update();
    app.render();
  });
  world.onChange = update;
  // Render immediately in case MapDescription has already populated the
  // world before this binding ran (e.g., assets finished loading after
  // the first map frame arrived).
  update();

  return () => {
    stopTextRestore();
    if (liveItemAnimation === itemAnimation) liveItemAnimation = null;
    if (liveViewProbe === viewProbe) liveViewProbe = null;
    if (liveCreatureProbe === creatureProbe) liveCreatureProbe = null;
    itemAnimation.destroy();
    unbindScene?.();
    unsubscribeChat?.();
    if (rafId !== 0) cancelAnimationFrame(rafId);
    window.clearTimeout(deferredRepaint);
    window.removeEventListener(LIGHT_PREF_EVENT, onLightPref);
    lightSpritePool.destroy();
    illuminationTexture?.destroy(true);
    lightMask?.destroy(true);
    lightLayer = null; // destroyed with root below
    for (const plate of nameplates.values()) plate.destroy();
    nameplates.clear();
    creatureSprites.destroy();
    // The atlas textures live for the page, but these are per-binding.
    tintedCache.destroy();
    movables = [];
    playback.clear();
    combatTexts.destroy();
    effectSprites.destroy();
    bubbles?.destroy();
    window.removeEventListener('resize', onResize);
    window.removeEventListener(VIEWPORT_EVENT, onViewport);
    if (world.onChange === update) {
      world.onChange = null;
      setWorldView(world, null);
    }
    if (root) {
      app.stage.removeChild(root);
      root.destroy({ children: true });
      root = null;
      floors.clear();
      plateLayer = null;
    }
  };
}

