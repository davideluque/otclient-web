import { readPlayArea, type PlayArea } from '../safeArea';
import type { Application } from 'pixi.js';
import type { GameWorld, WorldCreature } from '../GameWorld';
import type { RenderPos } from '../render/motion/types';
import { setWorldTextCovered, setWorldTextUnit, setWorldTextZoom } from '../render/worldText';
import { HALF_W_LEFT, HALF_W_RIGHT, HALF_H_TOP, HALF_H_BOTTOM } from '../render/region';
import { TILE_SIZE } from '../../constants';
import { chatStrip, fillsWorld, shareComputerScreen, STRIP_EVENT } from '../ui/chatStrip';
import { createDesktopColumns } from '../ui/desktopColumns';
import { desktopPlan, publishPlan, sidePanels } from '../ui/desktopPlan';
import { KEYBOARD_PX, PHONE_CHAT_EVENT, isUprightPhone, phoneChatOpen, publishPhoneScreen, sharePhoneScreen } from '../ui/phoneScreen';

/**
 * Stage zoom + viewport tracking for the online client.
 *
 * Unlike the offline map browser — which has the whole map loaded and
 * can show as many tiles as fit — the server only ever describes an
 * 18×14 window around the player. The player sits off-center in it
 * (8 left / 9 right, 6 up / 7 down), so with the player tile centered
 * on screen the region guaranteed to be painted is the symmetric core:
 * 17 tiles wide, 13 tall. The camera follows the predicted step, though,
 * and runs up to a tile ahead of the position that window is centred on
 * until the server confirms and sends the next row or column (#691). Like
 * the classic client, which shows 15×11 of the 18×14 it receives,
 * landscape keeps SPARE_TILES beyond every screen edge. A tall phone cannot both fill its entire screen
 * from that landscape-shaped packet and retain a useful field of view:
 * cover-scaling 13 rows onto an iPhone left only ~6 tiles across and made
 * the game look permanently zoomed in. An upright phone therefore shows
 * the world only in the upper part of its screen, in full, and has the chat
 * and the controls below it (ui/phoneScreen.ts). Other tall windows target
 * the same 11-tile play width as the offline client.
 */
export const GUARANTEED_TILES_X = 2 * Math.min(HALF_W_LEFT, HALF_W_RIGHT) + 1;
export const GUARANTEED_TILES_Y = 2 * Math.min(HALF_H_TOP, HALF_H_BOTTOM) + 1;
export const PORTRAIT_PLAY_TILES_X = 11;
/** Sent tiles kept beyond each landscape screen edge for the predicted camera. */
export const SPARE_TILES = 1;
/** Columns across a landscape play area: 15, as in the classic client. */
export const LANDSCAPE_PLAY_TILES_X = GUARANTEED_TILES_X - 2 * SPARE_TILES;

/** Fired on window after the app-level handler resizes + rescales, and when the text of the world changed its size. */
export const VIEWPORT_EVENT = 'jamera:viewport';

// The renderer, hit tests and drag previews share the same last-applied rectangle.
type TileExtent = ReturnType<typeof visibleTileExtent>;
const playAreas = new WeakMap<Application, { area: PlayArea; extent: TileExtent }>();

export function getPlayArea(app: Application): PlayArea {
  return playAreas.get(app)?.area ?? { x: 0, y: 0, width: app.screen.width, height: app.screen.height };
}

export function getVisibleTiles(app: Application): TileExtent | undefined {
  return playAreas.get(app)?.extent;
}

/** The last frame, including the predicted position the camera follows. */
interface WorldView {
  extent: TileExtent | undefined;
  positions: ReadonlyMap<number, RenderPos>;
}
const worldViews = new WeakMap<GameWorld, WorldView>();

export function setWorldView(world: GameWorld, view: WorldView | null): void {
  if (view) worldViews.set(world, view);
  else worldViews.delete(world);
}

/** At least half the tile, including when two edges cut it at a corner. */
export function creatureOnScreen(world: GameWorld, creature: WorldCreature): boolean {
  const view = worldViews.get(world);
  if (!view?.extent) return true; // Until the first frame only the server window counts.
  const camera = view.positions.get(world.playerCreatureId);
  const position = view.positions.get(creature.id) ?? creature;
  const dx = position.x - (camera?.x ?? world.playerX);
  const dy = position.y - (camera?.y ?? world.playerY);
  const { left, right, top, bottom } = view.extent;
  const width = Math.max(0, Math.min(dx + .5, right) - Math.max(dx - .5, -left));
  const height = Math.max(0, Math.min(dy + .5, bottom) - Math.max(dy - .5, -top));
  return width * height >= .5;
}

export function computeCoverZoom(screenWidth: number, screenHeight: number): number {
  // Transient zero/negative/NaN dimensions happen during init and mid-
  // orientation; Infinity/NaN here would poison every position calc.
  // Negated > comparisons so NaN/undefined fall into the guard too.
  if (!(screenWidth > 0) || !(screenHeight > 0)) return 1;
  const tilesAcross = screenWidth <= screenHeight ? PORTRAIT_PLAY_TILES_X : LANDSCAPE_PLAY_TILES_X;
  return screenWidth / (tilesAcross * TILE_SIZE);
}

/** Tiles from the centre of the player's tile to each canvas edge. */
export function visibleTileExtent(
  screenWidth: number, screenHeight: number, area: PlayArea, zoom: number,
): { left: number; right: number; top: number; bottom: number } {
  const tile = zoom * TILE_SIZE;
  const cx = area.x + area.width / 2;
  const cy = area.y + area.height / 2;
  return { left: cx / tile, right: (screenWidth - cx) / tile, top: cy / tile, bottom: (screenHeight - cy) / tile };
}

/**
 * The cover zoom fits the play area, but the canvas is full-bleed: on the
 * TV (5% overscan insets) and beside a phone notch the margins showed a
 * column the server never sends, black until the player walked into it
 * (#454). Zoom in until every canvas edge stays SPARE_TILES inside the
 * server window, so a camera running a step ahead never reaches past it
 * (#691). Portrait keeps its wide view by design (see the header comment),
 * so only the horizontal limit applies there.
 */
export function computeViewportZoom(screenWidth: number, screenHeight: number, area: PlayArea): number {
  const atOne = visibleTileExtent(screenWidth, screenHeight, area, 1);
  // The player's tile spans ±0.5 around the camera; the window ends HALF_*
  // whole tiles beyond it.
  const reach = (half: number): number => half + 0.5 - SPARE_TILES;
  let zoom = Math.max(
    computeCoverZoom(area.width, area.height),
    atOne.left / reach(HALF_W_LEFT),
    atOne.right / reach(HALF_W_RIGHT),
  );
  if (area.width > area.height) {
    zoom = Math.max(zoom, atOne.top / reach(HALF_H_TOP), atOne.bottom / reach(HALF_H_BOTTOM));
  }
  return zoom;
}

/**
 * Size the renderer to the *visual* viewport and scale the stage to the
 * mobile play zoom — now, and again on every resize / orientation change /
 * URL-bar reveal. Listeners are debounced over two animation frames:
 * iOS Safari fires `resize` while `innerWidth/innerHeight` are still
 * mid-rotation, and one frame isn't enough on slower devices (the same
 * dance the offline client does in src/main.ts).
 *
 * After applying a change this dispatches VIEWPORT_EVENT on window so
 * consumers that cache screen-derived positions (the renderer's
 * recenter) re-read them *after* the renderer actually resized — a
 * plain `resize` listener would fire before the debounce settles.
 */
export function bindViewportCover(app: Application, pixelRatio?: () => number): () => void {
  let resizeRaf: number | null = null;
  /** The height of the page without a keyboard, for each width: upright and sideways. */
  const heights = new Map<number, number>();

  const columns = createDesktopColumns();

  const apply = (): void => {
    const viewport = window.visualViewport;
    const width = viewport?.width ?? window.innerWidth;
    const visible = viewport?.height ?? window.innerHeight;
    const offset = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    if (!(width >= 1) || !(visible >= 1)) return; // hidden tab / mid-orientation
    cover();
    const strip = chatStrip();
    const u = strip ? unit.getBoundingClientRect().width / 100 || 1 : 1;
    const computer = strip && shareComputerScreen(visible, u, strip);
    const size = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--size')) || 1;
    const plan = strip && computer && sidePanels() ? desktopPlan(width, visible, size, strip, computer.tile) : null;
    publishPlan(plan, offset, top);
    columns.arrange();
    document.documentElement.classList.toggle('low-world', !plan && !!computer && computer.worldBottom < 555 * u);
    // Use the controller's cover zoom, but leave wood on either side before losing the eighth row.
    const fill = fillsWorld();
    document.documentElement.classList.toggle('fill-world', fill);
    const limit = computer?.tile ?? (fill ? visible / 8 : Infinity);
    const w = plan?.world.width ?? Math.min(width, LANDSCAPE_PLAY_TILES_X * limit);
    const left = offset + (plan?.world.x ?? (width - w) / 2);
    const above = top + (plan?.world.y ?? 0);
    const height = plan?.world.height ?? computer?.worldBottom ?? visible;
    const free = readPlayArea(w, height);
    // Zoomed in, the visible part says nothing about a keyboard.
    let whole = viewport && viewport.scale > 1.01 ? visible : Math.max(visible, window.innerHeight);
    // Some browsers make the whole page lower for the keyboard. The world must not shrink with it.
    const known = heights.get(Math.round(w)) ?? 0, writing = document.activeElement?.matches('input, textarea') === true;
    if (writing && known - whole > KEYBOARD_PX) whole = known;
    else if (!writing) heights.set(Math.round(w), whole);
    const phone = isUprightPhone()
      ? sharePhoneScreen({ width: w, height: whole, visible, insetTop: free.y, insetBottom: visible - free.y - free.height, chatOpen: phoneChatOpen() }) : null;
    publishPhoneScreen(phone, top, free.y);
    // The canvas ends where the world does; the player stands in the middle of the play area.
    const h = phone?.worldBottom ?? height;
    const style = document.documentElement.style;
    if (phone || computer || fill) style.setProperty('--world-bottom', (above + h) + 'px');
    else style.removeProperty('--world-bottom');
    const area = phone ? { ...free, y: 2 * phone.playerY - h, height: 2 * (h - phone.playerY) } : free;
    if (area.width < 1 || area.height < 1) return;
    const shared = phone ?? computer;
    const zoom = shared ? shared.tile / TILE_SIZE : computeViewportZoom(w, h, area);
    const previous = playAreas.get(app)?.area;
    const areaChanged = previous?.x !== area.x || previous.y !== area.y
      || previous.width !== area.width || previous.height !== area.height;
    const sizeChanged = w !== app.screen.width || h !== app.screen.height;
    const currentLeft = Number.parseFloat(app.canvas.style.left);
    const currentTop = Number.parseFloat(app.canvas.style.top);
    // Browsers may serialize fractional CSS pixels at slightly different
    // precision than VisualViewport reports them. Ignore sub-hundredth-pixel
    // noise so a stable viewport cannot trigger endless layout work.
    const positionChanged = !Number.isFinite(currentLeft) || !Number.isFinite(currentTop)
      || Math.abs(left - currentLeft) > 0.01
      || Math.abs(above - currentTop) > 0.01;
    // visualViewport.resize fires liberally (URL-bar reveal, pinch) and
    // the cold-start path applies twice by design — skip the renderer
    // churn and the downstream recenters when nothing actually changed.
    // Another screen can have other pixels: a laptop's window moved to the TV.
    const ratio = pixelRatio?.() ?? app.renderer.resolution, ratioChanged = ratio !== app.renderer.resolution;
    if (!sizeChanged && !positionChanged && !areaChanged && !ratioChanged && zoom === app.stage.scale.x) return;
    playAreas.set(app, { area, extent: visibleTileExtent(w, h, area, zoom) });
    // Fixed text follows the same tile as the camera, including the phone's reduced world and keyboard offset.
    style.setProperty('--player-x', (left + area.x + area.width / 2) + 'px');
    style.setProperty('--player-y', (above + area.y + area.height / 2) + 'px');
    style.setProperty('--world-tile', (zoom * TILE_SIZE) + 'px');
    style.setProperty('--play-bottom', (above + area.y + area.height) + 'px');
    if (ratioChanged) {
      app.renderer.resize(w, h, ratio);
      // From 1920x1080 at 2 to 3840x2160 at 1 the canvas has as many pixels as before, and Pixi keeps the old size.
      if (app.screen.width !== w || app.screen.height !== h) { app.renderer.resize(w, h + 1, ratio); app.renderer.resize(w, h, ratio); }
    }
    else if (sizeChanged) app.renderer.resize(w, h);
    // Keep the HiDPI backing store (canvas.width/height) mapped onto the
    // visual viewport in CSS pixels. This is explicit because renderer.resize
    // does not restore a CSS size that a host style previously removed.
    app.canvas.style.width = `${w}px`;
    app.canvas.style.height = `${h}px`;
    // visualViewport dimensions describe the visible rectangle, but its
    // origin can be displaced from the layout viewport after Safari focuses
    // (and auto-zooms around) a login input. Keep the fixed canvas over that
    // rectangle instead of leaving it at layout (0, 0), which makes the
    // centered scene appear cropped / zoomed after the login overlay hides.
    app.canvas.style.left = `${left}px`;
    app.canvas.style.top = `${above}px`;
    app.stage.scale.set(zoom);
    setWorldTextZoom(zoom, app.renderer.resolution);
    window.dispatchEvent(new Event(VIEWPORT_EVENT));
  };

  const schedule = (): void => {
    if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = null;
        apply();
      });
    });
  };

  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', schedule);
  window.addEventListener(PHONE_CHAT_EVENT, apply);
  window.addEventListener(STRIP_EVENT, apply);
  // Switching between two overlays does not change the strip.
  const layout = () => { if (fillsWorld() !== document.documentElement.classList.contains('fill-world')) apply(); };
  document.addEventListener('pad-input-changed', layout);
  // visualViewport tracks the actually-visible area (excludes the URL
  // bar) on mobile; its resize catches URL-bar reveal/hide and pinch.
  window.visualViewport?.addEventListener('resize', schedule);
  // Pinch/focus panning can change offsetLeft/offsetTop without changing the
  // visual viewport's size, in which case only `scroll` fires.
  window.visualViewport?.addEventListener('scroll', schedule);

  // The window can keep its size on the other screen, and then no resize tells of it.
  let screenQuery: MediaQueryList | null = null;
  const screenChanged = (): void => { schedule(); watchScreen(); };
  function watchScreen(): void {
    screenQuery?.removeEventListener('change', screenChanged);
    screenQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    screenQuery.addEventListener('change', screenChanged);
  }
  if (pixelRatio) watchScreen();

  // The unit of the interface follows the window and the chosen size. The style sheets know it, so it is measured.
  const unit = document.createElement('div');
  unit.className = 'world-unit';
  // Sideways the open chat covers the world's left part, up to where the unit lies.
  // The bars move down with the world while a keyboard shifts the page.
  const cover = (): void => {
    const { height, left } = unit.getBoundingClientRect();
    setWorldTextCovered(height && Math.max(1, height - (window.visualViewport?.offsetTop ?? 0)), phoneChatOpen() && !isUprightPhone() ? left : 0);
  };
  const units = typeof ResizeObserver === 'function'
    ? new ResizeObserver(([entry]) => {
      if (chatStrip()) requestAnimationFrame(apply); // At once it would change sizes that are just being reported.
      cover();
      if (setWorldTextUnit(entry.contentRect.width / 100)) window.dispatchEvent(new Event(VIEWPORT_EVENT));
    }) : null;
  if (units) { document.body.appendChild(unit); units.observe(unit); }
  // On a very wide screen Medium and Large have the same unit, but not the same side panels.
  const sizes = new MutationObserver(() => requestAnimationFrame(apply));
  sizes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ui-size'] });

  apply();
  // Cold-start fixes: iOS (Safari and installed PWAs) can report a
  // stale viewport for a while after load — URL-bar/status-bar layout
  // settles late and does NOT always fire a resize when it does. A
  // wrong first measurement leaves the canvas larger than the screen,
  // top-anchored by inset:0 — the player renders below the visible
  // center and "only the north tiles" show. apply() no-ops when
  // nothing changed, so a few delayed remeasures are free insurance.
  schedule();
  const settleTimers = [300, 1000, 3000].map((ms) => setTimeout(schedule, ms));
  // First interaction is the strongest "layout is real now" signal.
  const onFirstTouch = (): void => schedule();
  window.addEventListener('pointerdown', onFirstTouch, { once: true });

  return () => {
    playAreas.delete(app);
    columns.destroy();
    publishPlan(null);
    document.documentElement.classList.remove('low-world', 'fill-world');
    for (const name of ['--player-x', '--player-y', '--world-tile', '--play-bottom', '--world-bottom']) document.documentElement.style.removeProperty(name);
    if (resizeRaf !== null) cancelAnimationFrame(resizeRaf);
    for (const t of settleTimers) clearTimeout(t);
    window.removeEventListener('pointerdown', onFirstTouch);
    screenQuery?.removeEventListener('change', screenChanged);
    units?.disconnect();
    sizes.disconnect();
    unit.remove();
    window.removeEventListener('resize', schedule);
    window.removeEventListener('orientationchange', schedule);
    window.removeEventListener(PHONE_CHAT_EVENT, apply);
    window.removeEventListener(STRIP_EVENT, apply);
    document.removeEventListener('pad-input-changed', layout);
    window.visualViewport?.removeEventListener('resize', schedule);
    window.visualViewport?.removeEventListener('scroll', schedule);
  };
}
