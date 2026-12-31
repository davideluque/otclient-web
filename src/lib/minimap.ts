import './ui/gamePanel.css';
import { redrawOnReturn } from './pageBack';
import type { WirePosition } from './net/common/types';

export const GROUND_FLOOR = 7, LOWEST_FLOOR = 15;
/** A finger or mouse that moved less than this clicked. */
export const CLICK_SLACK = 6;

export function floorName(z: number): string {
  return z === GROUND_FLOOR ? 'Ground floor' : z < GROUND_FLOOR ? 'Floor +' + (GROUND_FLOOR - z) : 'Floor −' + (z - GROUND_FLOOR);
}

/**
 * Minimap — a small canvas (left edge, under the HUD) painting
 * the known tiles around the player from their .dat minimap colors,
 * exactly like the original client's automap. Self-contained component
 * (joystick.ts pattern): the host supplies a color lookup and a center,
 * the component owns DOM/canvas/painting.
 */

export interface MinimapOptions {
  /** 0xRRGGBB for a tile, or null when unknown (painted black). */
  tileColor(x: number, y: number, z: number): number | null;
  /** Steps also catch a quick walk out and back between repaints. */
  getCenter(): WirePosition & { steps?: number };
  walkTo?(position: WirePosition): void;
  openMap?(): void;
  /** Called when the corner \u2715 is tapped — the owner flips its open state. */
  onClose?: () => void;
}

export interface MinimapHandle {
  readonly el: HTMLElement;
  /** Repaint from the current world state. */
  refresh(): void;
  setVisible(visible: boolean): void;
  readonly center: WirePosition;
  /** Tiles from the middle to the edge of the picture. */
  readonly radius: number;
  /** A step nearer (1) or further away (-1); it stays so on this device. */
  zoom(by: 1 | -1): void;
  destroy(): void;
}

/**
 * Tibia's automap colors are indices into the 216-color web-safe cube:
 * r = (i/36)*51, g = ((i/6)%6)*51, b = (i%6)*51.
 */
export function minimapIndexToRgb(index: number): number {
  const i = index & 0xff;
  const r = Math.floor(i / 36) % 6 * 51;
  const g = Math.floor(i / 6) % 6 * 51;
  const b = (i % 6) * 51;
  return (r << 16) | (g << 8) | b;
}

/**
 * From near to far, in tiles to each side. The widest is 127 pixels: from 128 x 129
 * on, Chromium 79 draws on the graphics card, where each repaint waits for the world.
 */
const RADII = [10, 14, 20, 28, 40, 56, 63];
const USUAL = 28;
const zoomKey = 'otclient.minimap.radius';
function savedRadius(): number {
  try { return RADII.find(radius => radius === Number(localStorage.getItem(zoomKey))) ?? USUAL; } catch { return USUAL; }
}

const STYLE_ID = 'minimap-style';

function ensureStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    /* In the top right corner, under every open panel (#693). */
    .minimap {
      position: fixed; top: var(--map-top); right: max(var(--game-inset-right, 0px), var(--edge)); z-index: 18;
      background: #000; border: 2px solid var(--gp-frame); border-radius: 3px; box-shadow: 0 0 0 1px var(--gp-outline), var(--gp-shadow);
    }
    .minimap-picture { position: relative; overflow: hidden; }
    .minimap canvas { display: block; width: var(--map); height: var(--map); image-rendering: pixelated; cursor: grab; touch-action: none; }
    .minimap canvas:active { cursor: grabbing; }
    .minimap-floor {
      position: absolute; bottom: 0; left: 0; right: 0; text-align: center; pointer-events: none;
      background: rgba(0,0,0,.8); color: var(--gp-text); font: 700 calc(var(--map)/10)/1.2 var(--gp-font);
    }
    .minimap-tools {
      position: absolute; right: calc(100% + 2px); top: -2px; bottom: -2px; width: calc(var(--map)/5);
      display: flex; flex-direction: column; background: var(--gp-outline);
    }
    .minimap-tools[hidden], .pad-playing .minimap-tools { display: none; }
    .minimap-tools .gp-button {
      flex: 1; min-height: 0; min-width: 0; margin: 1px; padding: 0; border-width: 1px; color: var(--gp-text); cursor: pointer;
      font: bold calc(var(--map)/9)/1 sans-serif;
    }
    .minimap-tools .gp-button:hover { border-color: var(--gp-selected); background: var(--gp-selected-fill); }
    .minimap-tools .gp-button:active { background: var(--gp-key-edge); }
    /* A phone switches the map off in the menu: this is too small for a finger. */
    html:not(.tv-layout) .minimap .close-btn { display: none; }
    .minimap .close-btn {
      position: absolute; top: 2px; right: 2px;
      background: rgba(22,22,22,0.7); border: none; border-radius: calc(4*var(--px));
      color: #ccc; font-size: 0.75rem; line-height: 1;
      padding: 2px calc(4*var(--px)); cursor: pointer;
    }
    /* Without a controller the menu button has the corner. Where that can change, the map stays put. */
    html.tv-layout:not(.pad-playing) .minimap, html.tv-layout.computer .minimap { right: calc(56*var(--px) + max(var(--game-inset-right, 0px), 20 * var(--gp-u))); }
    /* On a narrow page the bars need the whole width: the map goes under the menu button. */
    @media (max-width: 600px) {
      html.tv-layout .minimap, html.tv-layout:not(.pad-playing) .minimap, html.tv-layout.computer .minimap { top: calc(56*var(--px) + var(--game-inset-top, 0px)); right: max(var(--game-inset-right, 0px), 8*var(--px)); }
    }
    /* You are here: a white cross with a dark edge. */
    .minimap-cross {
      position: absolute; pointer-events: none; width: calc(24 * var(--cross-u)); height: calc(24 * var(--cross-u)); margin: calc(-12 * var(--cross-u)) 0 0 calc(-12 * var(--cross-u));
      background: linear-gradient(#fff,#fff) 50% 50%/calc(20 * var(--cross-u)) calc(4 * var(--cross-u)) no-repeat, linear-gradient(#fff,#fff) 50% 50%/calc(4 * var(--cross-u)) calc(20 * var(--cross-u)) no-repeat,
        linear-gradient(#000,#000) 50% 50%/100% calc(8 * var(--cross-u)) no-repeat, linear-gradient(#000,#000) 50% 50%/calc(8 * var(--cross-u)) 100% no-repeat;
    }
  `;
  document.head.appendChild(style);
}

export function createMinimap(opts: MinimapOptions, parent: HTMLElement = document.body): MinimapHandle {
  ensureStyles();
  let radius = savedRadius(), side = 2 * radius + 1;

  const el = document.createElement('div');
  el.className = 'minimap';
  const canvas = document.createElement('canvas');
  // Render 1px per tile, upscale via CSS (pixelated) — the ImageData
  // stays tiny regardless of the on-screen size.
  const picture = document.createElement('div'), cross = document.createElement('span'), floor = document.createElement('div');
  picture.className = 'minimap-picture';
  cross.className = 'minimap-cross';
  floor.className = 'minimap-floor';
  picture.append(canvas, cross, floor);
  el.appendChild(picture);
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'close-btn';
  closeBtn.textContent = '\u2715';
  closeBtn.setAttribute('aria-label', 'Close minimap');
  closeBtn.addEventListener('click', () => opts.onClose?.());
  el.appendChild(closeBtn);
  parent.appendChild(el);

  // Keep this small putImageData canvas in CPU memory. A GPU-backed 2D canvas
  // shares the GPU with the WebGL world, and Chrome may block the page until
  // all queued world frames finish before it accepts the next canvas frame.
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let image: ImageData | null = null;
  function measure(): void {
    side = 2 * radius + 1;
    canvas.width = canvas.height = side;
    image = ctx?.createImageData(side, side) ?? null;
  }
  measure();

  // Keep the picture a click goes by until the next repaint, even if a step has arrived.
  let player = { ...opts.getCenter() }, shown: WirePosition = player;
  let mark = '';
  function moved(from: typeof player, me = opts.getCenter()): boolean {
    return me.x !== from.x || me.y !== from.y || me.z !== from.z || me.steps !== from.steps;
  }
  function center(): WirePosition {
    const me = opts.getCenter();
    return moved(player, me) ? me : shown;
  }
  function draw(position: WirePosition): void {
    player = { ...opts.getCenter() };
    shown = { ...position };
    const { x: cx, y: cy, z } = shown;
    const dx = player.x - cx, dy = player.y - cy;
    // Walking normally changes only the canvas.
    const next = [dx, dy, side, player.z, z].join();
    if (mark !== next) {
      mark = next;
      cross.hidden = Math.abs(dx) > radius || Math.abs(dy) > radius;
      cross.style.left = (50 + 100 * dx / side) + '%';
      cross.style.top = (50 + 100 * dy / side) + '%';
      cross.style.opacity = player.z === z ? '1' : '.5';
      floor.hidden = player.z === z;
      floor.textContent = floor.hidden ? '' : floorName(z);
    }
    if (!ctx || !image) return;
    const px = image.data;
    let i = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const color = opts.tileColor(cx + dx, cy + dy, z);
        const c = color ?? 0x000000;
        px[i++] = (c >> 16) & 0xff;
        px[i++] = (c >> 8) & 0xff;
        px[i++] = c & 0xff;
        px[i++] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);
  }
  const refresh = () => draw(center());

  function zoom(by: 1 | -1): void {
    const next = RADII[RADII.indexOf(radius) - by];
    if (!next) return;
    radius = next;
    try { localStorage.setItem(zoomKey, String(radius)); } catch { /* This session only. */ }
    measure();
    refresh();
  }
  function changeFloor(by: number): void {
    const here = center();
    const z = Math.max(0, Math.min(LOWEST_FLOOR, here.z + by));
    if (z !== shown.z) draw({ ...here, z });
  }

  const tools = document.createElement('div');
  tools.className = 'minimap-tools';
  tools.hidden = true;
  function tool(label: string, sign: string, run: () => void): void {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'gp-button';
    button.tabIndex = -1;
    button.title = label;
    button.setAttribute('aria-label', label);
    button.textContent = sign;
    button.addEventListener('click', run);
    tools.appendChild(button);
  }
  tool('Zoom in', '+', () => zoom(1));
  tool('Zoom out', '−', () => zoom(-1));
  tool('Floor up', '▲', () => changeFloor(-1));
  tool('Floor down', '▼', () => changeFloor(1));
  tool('Back to me', '◎', () => draw(opts.getCenter()));
  tool('Open large map', '⛶', () => opts.openMap?.());
  tools.addEventListener('mousedown', event => event.preventDefault()); // The game keeps the keyboard.
  el.appendChild(tools);
  el.addEventListener('pointerenter', event => { tools.hidden = event.pointerType === 'touch'; });
  el.addEventListener('pointerleave', () => { tools.hidden = true; });
  el.addEventListener('contextmenu', event => event.preventDefault());

  let drag: { id: number; x: number; y: number; from: WirePosition; player: typeof player; moved: boolean } | null = null;
  for (const type of ['touchstart', 'touchend']) canvas.addEventListener(type, event => {
    if (event.cancelable) event.preventDefault();
  }, { passive: false });
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    if (drag) { drag.moved = true; return; }
    canvas.setPointerCapture?.(event.pointerId);
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, from: shown, player, moved: false };
  });
  function move(event: PointerEvent): void {
    if (!drag || drag.id !== event.pointerId) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < CLICK_SLACK) return;
    drag.moved = true;
    if (event.pointerType === 'touch' || moved(drag.player)) return;
    // Pointer capture delays pointerleave until release, even far outside the map.
    const outside = !el.contains(document.elementFromPoint(event.clientX, event.clientY));
    if (tools.hidden !== outside) tools.hidden = outside;
    // Measure from the press so small moves still add up to whole tiles.
    const box = canvas.getBoundingClientRect();
    const limit = (n: number) => Math.min(65535, Math.max(0, Math.round(n)));
    const x = limit(drag.from.x - dx * side / box.width), y = limit(drag.from.y - dy * side / box.height);
    if (x !== shown.x || y !== shown.y) draw({ x, y, z: shown.z });
  }
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', event => {
    if (!drag || drag.id !== event.pointerId) return;
    move(event);
    const clicked = !drag.moved;
    drag = null;
    if (!clicked) return;
    if (event.pointerType === 'touch') { opts.openMap?.(); return; }
    const box = canvas.getBoundingClientRect();
    opts.walkTo?.({
      x: shown.x - radius + Math.floor((event.clientX - box.left) * side / box.width),
      y: shown.y - radius + Math.floor((event.clientY - box.top) * side / box.height),
      z: shown.z,
    });
  });
  function cancel(event: PointerEvent): void { if (drag?.id === event.pointerId) drag = null; }
  canvas.addEventListener('pointercancel', cancel);
  canvas.addEventListener('lostpointercapture', cancel);

  // Keep the small turns of a trackpad pinch separate from an ordinary scroll.
  let turned = 0, floors = 0;
  el.addEventListener('wheel', event => {
    const floor = event.ctrlKey || event.metaKey;
    if (!floor && !event.deltaY) return;
    event.preventDefault();
    const delta = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY : event.deltaY * 100 / 3;
    if (floor) {
      floors += delta;
      if (Math.abs(floors) >= 100) changeFloor(Math.trunc(floors / 100));
      floors %= 100;
    } else {
      turned += delta;
      for (; Math.abs(turned) >= 100; turned -= Math.sign(turned) * 100) zoom(turned < 0 ? 1 : -1);
    }
  }, { passive: false });

  function setVisible(visible: boolean) {
    if (!visible) { tools.hidden = true; drag = null; }
    el.style.display = visible ? 'block' : 'none';
    document.documentElement.classList.toggle('no-minimap', !visible);
  }

  redrawOnReturn(canvas, refresh);
  refresh();
  setVisible(true);

  return {
    el,
    refresh,
    setVisible,
    get center() { return center(); },
    get radius() { return radius; },
    zoom,
    destroy: () => { el.remove(); },
  };
}
