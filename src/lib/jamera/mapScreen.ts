import { walkingStep } from '../keyboard';
import { redrawOnReturn } from '../pageBack';
import './mapScreen.css';
import { chunkKey } from '../exploredMap';
import { minimapIndexToRgb } from '../minimap';
import { showHints, onPadChange, type Hint, type PadInputDetail, type PanelButtonName } from '../ui/gamePanel';
import type { WirePosition } from '../net/common/types';
import type { MapMemory } from './minimapBinding';
import { drawMarker } from '../map/markerIcons';
import { markerNear, type MapMarker, type MarkerStore } from '../map/markers';

const SIDE = 256;
/** Rows written at once: SIDE x STRIP stays below the 128 x 129 pixels from which Chromium 79 uses the graphics card. */
const STRIP = 64;
const UNSEEN = 255;
const GROUND_FLOOR = 7, LOWEST_FLOOR = 15;
/** Pixels a tile on a 720 high page. */
const ZOOMS = [2, 3, 4, 6, 8, 12, 18];
const FIRST_ZOOM = 3;
const tileSize = (size: number, unit: number) => Math.max(1, Math.round(size * unit));
export function pinchZoom(start: number, span: number, distance: number, unit: number) {
  const steps = ZOOMS.map(size => tileSize(size, unit));
  const tile = Math.max(steps[0], Math.min(steps[steps.length - 1], span ? start * distance / span : start));
  const zoom = steps.reduce((best, size, i) => Math.abs(size - tile) < Math.abs(steps[best] - tile) ? i : best, 0);
  return { tile, zoom };
}
/** Midpoint offsets from the middle of the canvas. Move takes pixels at the new scale. */
export function pinchShift(from: number, to: number, before: number, after: number): number {
  return from * after / before - to;
}
/** How fast a full push of the stick moves the picture, in pixels a second on a 720 high page. */
const STICK_SPEED = 620;
/** Until a held stick moves the map at full speed. */
const STICK_RAMP_MS = 600;
/** No movement for this long: the next push starts slowly again. */
const STICK_PAUSE_MS = 250;
/** An arrow key moves the picture by this many pixels. */
const KEY_STEP = 48;
/** Pictures of 256 by 256 tiles kept while the map is open. */
const MAX_PICTURES = 48;
/** A finger or mouse that moved less than this clicked. */
const CLICK_SLACK = 6;
const NOTE_MS = 2200;
/** The size of a mark, and how near to the middle it is the one meant, in pixels on a 720 high page. */
const MARK_SIZE = 26, MARK_REACH = 17;
/** From this many pixels a tile on, every mark shows its words; before that only the one in the middle. */
const WORDS_FROM = 8;
/** A finger that stays this long wants a mark. */
const LONG_TOUCH_MS = 550;

export interface MapScreenHost {
  memory: MapMemory;
  markers: MarkerStore;
  player(): WirePosition;
  /** Starts walking to a tile. Returns why not, or null when on the way. */
  walkTo(position: WirePosition): Promise<string | null>;
  buttonName(): PanelButtonName | null;
  closed(): void;
}
export interface MapScreen {
  readonly el: HTMLElement;
  close(): void;
}

function floorName(z: number): string {
  return z === GROUND_FLOOR ? 'Ground floor' : z < GROUND_FLOOR ? 'Floor +' + (GROUND_FLOOR - z) : 'Floor −' + (z - GROUND_FLOOR);
}

/**
 * Everything the player explored, on one large map (#777). It opens on the
 * player and follows them until it is moved. Both sticks and the D-pad move it
 * (through `pad-stick`), L1 and L2 go a floor up and down, R1 and R2 zoom in and out, square
 * goes back to the player, cross walks to the middle and, held, sets or edits
 * a mark there (#856). A mouse drags, turns its wheel, clicks, and marks with
 * its right button; a keyboard has arrows, + and −, Page Up, Page Down and M.
 */
export function openMapScreen(host: MapScreenHost): MapScreen {
  const { memory, markers } = host;
  const el = document.createElement('section');
  el.className = 'gp-panel map-screen';
  el.tabIndex = -1;
  el.dataset.padInput = '';
  el.dataset.padStick = '';
  el.dataset.padHolds = 'cross';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'Map');
  el.innerHTML = `
    <div class="gp-head"><h2 class="gp-title">Map</h2><span class="gp-amount" role="status"></span><button type="button" class="gp-close" aria-label="Close map">✕</button></div>
    <div class="map-view"><canvas></canvas><div class="map-aim"></div><div class="map-note" role="status" hidden></div>
      <div class="map-tools gp-touch"><button type="button" class="gp-button" data-do="in" aria-label="Zoom in">+</button><button type="button" class="gp-button" data-do="out" aria-label="Zoom out">−</button>
        <button type="button" class="gp-button" data-do="up" aria-label="Floor up">▲</button><button type="button" class="gp-button" data-do="down" aria-label="Floor down">▼</button><button type="button" class="gp-button" data-do="me">Center</button></div></div>
    <p class="gp-hints"></p>`;
  const find = <T extends HTMLElement>(selector: string) => el.querySelector(selector) as T;
  const floor = find('.gp-amount'), view = find('.map-view'), note = find('.map-note'), hints = find('.gp-hints');
  const canvas = find<HTMLCanvasElement>('canvas');
  const context = canvas.getContext('2d');
  // The first putImageData to a canvas on the graphics card makes Chrome read back from the card, and so wait
  // for all queued game frames. So pixels go to this small canvas in main memory, and from there to the card.
  const strip = document.createElement('canvas');
  strip.width = SIDE; strip.height = STRIP;
  const stripPaint = strip.getContext('2d', { willReadFrequently: true });

  /** The middle of the picture, in tiles; `following` keeps it on the player. */
  let center = { x: 0, y: 0 }, z = GROUND_FLOOR;
  let following = true;
  let open = true;
  let zoom = FIRST_ZOOM;
  /** The mark in the middle, that cross means. */
  let aimed: MapMarker | null = null;
  let editor: { close(): void } | null = null;
  let pushed = 0, pushedAt = -Infinity;
  let frame = 0;
  let drawn = '';
  /** The last picture, for clicks: its left upper corner, tile size and floor. */
  let shown = { left: 0, top: 0, tile: 1, z };
  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  const pictures = new Map<number, { canvas: HTMLCanvasElement; revision: number }>();
  const pagePixel = () => Math.max(1, window.innerHeight) / 720;
  const scale = () => pinch?.tile ?? tileSize(ZOOMS[zoom], pagePixel());

  function picture(key: number): HTMLCanvasElement | null {
    const chunk = memory.chunk(key);
    if (!chunk) return null;
    const known = pictures.get(key);
    if (known?.revision === chunk.revision) { pictures.delete(key); pictures.set(key, known); return known.canvas; }
    const target = known?.canvas ?? document.createElement('canvas');
    target.width = target.height = SIDE;
    const paint = target.getContext('2d');
    if (!paint || !stripPaint) return null;
    const image = stripPaint.createImageData(SIDE, SIDE);
    const pixels = new Uint32Array(image.data.buffer);
    for (let i = 0; i < pixels.length; i++) {
      if (chunk.cells[i] === UNSEEN) continue;
      const rgb = minimapIndexToRgb(chunk.cells[i]);
      pixels[i] = 0xff000000 | (rgb & 0xff) << 16 | rgb & 0xff00 | rgb >> 16;
    }
    for (let y = 0; y < SIDE; y += STRIP) {
      stripPaint.putImageData(image, 0, -y);
      paint.drawImage(strip, 0, y);
    }
    pictures.delete(key);
    pictures.set(key, { canvas: target, revision: chunk.revision });
    if (pictures.size > MAX_PICTURES) pictures.delete(pictures.keys().next().value as number);
    return target;
  }

  function draw(): void {
    frame = 0;
    // Ease to the closest step around the last midpoint only once both fingers are up.
    if (pinch && !drag) {
      const target = tileSize(ZOOMS[zoom], pagePixel());
      const left = Math.max(0, 1 - (performance.now() - pinch.released) / 140);
      if (!following && pinch.tile !== target) resizePinch(pinch, target + (pinch.start - target) * left * left, pinch.x, pinch.y);
      if (following || pinch.tile === target) pinch = null;
    }
    const width = view.clientWidth, height = view.clientHeight, me = host.player();
    if (following) { center = { x: me.x + .5, y: me.y + .5 }; z = me.z; }
    const before = aimed;
    aimed = markerNear(markers.list, center.x, center.y, z, reach());
    if (!before !== !aimed) drawHints();
    const tile = scale();
    floor.textContent = floorName(z);
    if (!context || !width || !height) return;
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    context.imageSmoothingEnabled = false;
    context.clearRect(0, 0, width, height);
    const left = Math.round(width / 2 - center.x * tile), top = Math.round(height / 2 - center.y * tile);
    shown = { left, top, tile, z };
    view.dataset.shows = `${Math.floor(center.x)},${Math.floor(center.y)} at ${tile}`; // What a click goes by, for tests.
    const range = (from: number, size: number) => [Math.max(0, Math.floor(-from / tile / SIDE)), Math.min(SIDE - 1, Math.floor((size - from) / tile / SIDE))];
    const [x0, x1] = range(left, width), [y0, y1] = range(top, height);
    const keys: number[] = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const key = chunkKey(x * SIDE, y * SIDE, z);
      keys.push(key);
      const part = picture(key);
      if (part) context.drawImage(part, left + x * SIDE * tile, top + y * SIDE * tile, SIDE * tile, SIDE * tile);
    }
    memory.view(new Set(keys));
    void memory.need(keys);
    // You are here: the white cross of the small map, paler on another floor.
    const u = pagePixel();
    drawMarks(context, left, top, tile, u);
    const x = left + (me.x + .5) * tile, y = top + (me.y + .5) * tile;
    context.globalAlpha = me.z === z ? 1 : .5;
    for (const [colour, long, thick] of [['#000', 24, 8], ['#fff', 20, 4]] as const) {
      context.fillStyle = colour;
      context.fillRect(x - long * u / 2, y - thick * u / 2, long * u, thick * u);
      context.fillRect(x - thick * u / 2, y - long * u / 2, thick * u, long * u);
    }
    context.globalAlpha = 1;
    drawn = state();
  }
  /** Where a mark is found from a place on the map, in tiles. */
  const reach = () => Math.max(.5, MARK_REACH * pagePixel() / scale());
  function drawMarks(context: CanvasRenderingContext2D, left: number, top: number, tile: number, u: number): void {
    context.font = '700 ' + Math.round(17 * u) + 'px ' + getComputedStyle(el).fontFamily;
    context.textAlign = 'center';
    context.textBaseline = 'top';
    context.lineJoin = 'round';
    for (const mark of markers.list) {
      if (mark.z !== z) continue;
      const x = left + (mark.x + .5) * tile, y = top + (mark.y + .5) * tile, big = mark === aimed;
      if (x < -200 * u || y < -60 * u || x > canvas.width + 200 * u || y > canvas.height + 60 * u) continue;
      drawMarker(context, mark.icon, x, y, MARK_SIZE * u * (big ? 1.25 : 1));
      if (!mark.text || !big && ZOOMS[zoom] < WORDS_FROM) continue;
      context.strokeStyle = '#000';
      context.lineWidth = 4 * u;
      context.strokeText(mark.text, x, y + 19 * u);
      context.fillStyle = '#fff';
      context.fillText(mark.text, x, y + 19 * u);
    }
  }
  const state = () => { const me = host.player(); return [me.x, me.y, me.z, memory.revision, view.clientWidth, view.clientHeight].join(); };
  function redraw(): void { frame ||= requestAnimationFrame(draw); }
  redrawOnReturn(canvas, () => { pictures.clear(); redraw(); });

  function move(dx: number, dy: number): void {
    if (following) { const me = host.player(); center = { x: me.x + .5, y: me.y + .5 }; following = false; }
    const limit = (value: number) => Math.min(65535, Math.max(0, value));
    center = { x: limit(center.x + dx / scale()), y: limit(center.y + dy / scale()) };
    redraw();
  }
  function changeZoom(by: 1 | -1): void { pinch = null; zoom = Math.min(ZOOMS.length - 1, Math.max(0, zoom + by)); redraw(); }
  function changeFloor(by: 1 | -1): void {
    if (following) { move(0, 0); z = host.player().z; }
    z = Math.min(LOWEST_FLOOR, Math.max(0, z + by));
    redraw();
  }
  function toMe(): void { following = true; redraw(); }
  function say(text: string): void {
    note.textContent = text;
    note.hidden = false;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { note.hidden = true; }, NOTE_MS);
  }
  let looking = 0;
  async function walkTo(x: number, y: number, floor = z): Promise<void> {
    const mine = ++looking;
    // Far away the way may first have to come back from storage.
    const slow = setTimeout(() => { if (open && mine === looking) say('Looking for a way…'); }, 250);
    const why = await host.walkTo({ x: Math.floor(x), y: Math.floor(y), z: floor });
    clearTimeout(slow);
    if (!open || mine !== looking) return;
    if (why) say(why); else close();
  }
  function setButtonsDisabled(active: boolean): void {
    for (const button of el.querySelectorAll('button')) button.disabled = active;
  }
  /** A new mark on a tile, or the one that is there. */
  function mark(x: number, y: number, floor = z): void {
    if (editor || Math.min(x, y) < 0 || Math.max(x, y) >= 65536) return; // Beyond the edge of the world.
    const known = markerNear(markers.list, x, y, floor, reach());
    const marker = known ?? { x: Math.floor(x), y: Math.floor(y), z: floor, icon: 'star' as const, text: '' };
    // The map stands still under the panel, also when something moves the player.
    following = false;
    looking++; // An earlier walk can finish while the editor is open.
    clearTimeout(longTouch);
    drag = null;
    pinch = null;
    setButtonsDisabled(true);
    center = { x: marker.x + .5, y: marker.y + .5 };
    z = marker.z;
    const kept = (saved: boolean) => { if (!saved) say('This device has no room to keep your markers.'); redraw(); };
    const closed = () => { editor = null; setButtonsDisabled(false); if (open) { el.focus({ preventScroll: true }); redraw(); } };
    // Loaded when it is first wanted: it brings the panels of the controller along.
    const loading = editor = { close: closed };
    void import('../map/markerEditor').then(({ openMarkerEditor }) => {
      if (editor !== loading) return; // The map was closed meanwhile.
      editor = openMarkerEditor({
        marker, known: !!known,
        save: changed => kept(markers.set(changed)),
        remove: () => kept(markers.remove(marker)),
        closed,
      });
    }, () => { if (editor === loading) { closed(); say('The marker panel did not load. Try again.'); } });
    redraw();
  }
  function markMiddle(): void {
    const { x, y, z: floor } = host.player();
    if (following) mark(x + .5, y + .5, floor); else mark(center.x, center.y);
  }
  const walkToMiddle = () => {
    // Looked up now: the picture may still show the floor or place of a moment ago.
    const target = following ? null : markerNear(markers.list, center.x, center.y, z, reach());
    if (target) void walkTo(target.x, target.y); else if (following) say('You are already here.'); else void walkTo(center.x, center.y);
  };

  el.addEventListener('pad-stick', event => {
    if (editor) return;
    const { x, y, ms } = (event as CustomEvent<{ x: number; y: number; ms: number }>).detail;
    // A small tilt and the first moment are slow, to hit one tile; held over, the map runs.
    pushed = event.timeStamp - pushedAt < STICK_PAUSE_MS ? pushed + ms : 0;
    pushedAt = event.timeStamp;
    const speed = STICK_SPEED * pagePixel() * ms / 1000 * Math.min(1, Math.hypot(x, y)) * Math.min(1, .2 + pushed / STICK_RAMP_MS);
    move(x * speed, y * speed);
  });
  el.addEventListener('pad-input', event => {
    const { input, repeat, keys } = (event as CustomEvent<PadInputDetail>).detail;
    event.preventDefault();
    if (editor) return;
    const step = KEY_STEP * pagePixel();
    switch (input) {
      // Arrow keys and a TV remote; the D-pad of a controller moves the map like its sticks.
      case 'up': if (keys) move(0, -step); break;
      case 'down': if (keys) move(0, step); break;
      case 'left': if (keys) move(-step, 0); break;
      case 'right': if (keys) move(step, 0); break;
      // One step a press: only the triggers repeat while held, and a held one would run past the floor.
      case 'l1': if (!repeat) changeFloor(-1); break;
      case 'l2': if (!repeat) changeFloor(1); break;
      case 'r1': if (!repeat) changeZoom(1); break;
      case 'r2': if (!repeat) changeZoom(-1); break;
      case 'square': toMe(); break;
      case 'activate': if (!repeat) walkToMiddle(); break;
      case 'hold-cross': markMiddle(); break;
      case 'back': close();
    }
  });
  el.addEventListener('keydown', event => {
    if (editor) return;
    const step = KEY_STEP * pagePixel(), onButton = event.target instanceof HTMLButtonElement;
    // The keys that walk move the map: the character stays while one looks at it.
    const way = event.ctrlKey || event.metaKey || event.altKey ? null : walkingStep(event.code || event.key); // A TV's remote sends no code.
    if (way) move(way.x * step, way.y * step);
    else switch (event.key) {
      case '+': case '=': changeZoom(1); break;
      case '-': changeZoom(-1); break;
      case 'PageUp': changeFloor(-1); break;
      case 'PageDown': changeFloor(1); break;
      case 'Home': toMe(); break;
      case 'm': case 'M':
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (!event.repeat) markMiddle(); // Held, it is still the M that opened the map.
        break;
      case 'Enter': if (onButton) return; if (!event.repeat) walkToMiddle(); break;
      case 'Escape': close(); break;
      default: return;
    }
    el.classList.add('keys');
    event.preventDefault();
    event.stopPropagation();
  });

  type Drag = { id: number; x: number; y: number; moved: boolean; touch: boolean };
  type Pinch = { other: Drag | null; x: number; y: number; span: number; start: number; tile: number; released: number };
  let drag: Drag | null = null, pinch: Pinch | null = null;
  function midpoint(a: Drag, b: Drag) {
    const box = canvas.getBoundingClientRect();
    return { x: (a.x + b.x - box.width) / 2 - box.left, y: (a.y + b.y - box.height) / 2 - box.top,
      span: Math.hypot(a.x - b.x, a.y - b.y) };
  }
  function resizePinch(p: Pinch, tile: number, x: number, y: number): void {
    const before = p.tile;
    p.tile = tile;
    move(pinchShift(p.x, x, before, tile), pinchShift(p.y, y, before, tile));
    p.x = x; p.y = y;
  }
  let longTouch: ReturnType<typeof setTimeout> | undefined;
  /** The place under the pointer, on the picture that was last drawn. */
  const placeAt = (event: MouseEvent) => {
    const box = view.getBoundingClientRect();
    return [(event.clientX - box.left - view.clientLeft - shown.left) / shown.tile, (event.clientY - box.top - view.clientTop - shown.top) / shown.tile, shown.z] as const;
  };
  for (const type of ['touchstart', 'touchend']) canvas.addEventListener(type, event => { if (event.cancelable) event.preventDefault(); }, { passive: false });
  view.addEventListener('contextmenu', event => {
    event.preventDefault();
    if (pinch || event.pointerType === 'touch') return;
    clearTimeout(longTouch);
    drag = null;
    if (!(event.target as Element).closest('button')) mark(...placeAt(event));
  });
  view.addEventListener('pointerdown', event => {
    if (editor) { event.preventDefault(); return; }
    if (event.button !== 0 || (event.target as Element).closest('button')) return;
    clearTimeout(longTouch);
    const point = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, touch: event.pointerType === 'touch' };
    view.setPointerCapture?.(event.pointerId);
    if (drag) {
      drag.moved = point.moved = true;
      if (drag.touch && point.touch && !pinch?.other) {
        pinch = { other: point, ...midpoint(drag, point), start: scale(), tile: scale(), released: 0 };
      }
      return;
    }
    if (event.pointerType === 'touch') longTouch = setTimeout(() => { if (!drag || drag.moved) return; drag = null; mark(...placeAt(event)); }, LONG_TOUCH_MS);
    drag = point;
    el.classList.remove('keys');
  });
  view.addEventListener('pointermove', event => {
    if (drag && pinch?.other) {
      const point = event.pointerId === drag.id ? drag : pinch.other;
      if (event.pointerId !== point.id) return;
      point.x = event.clientX; point.y = event.clientY;
      const { x, y, span } = midpoint(drag, pinch.other);
      const next = pinchZoom(pinch.start, pinch.span, span, pagePixel());
      zoom = next.zoom;
      resizePinch(pinch, next.tile, x, y);
      return;
    }
    if (event.pointerId !== drag?.id) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < CLICK_SLACK) return;
    clearTimeout(longTouch);
    drag.x = event.clientX; drag.y = event.clientY; drag.moved = true;
    if (pinch) { pinch.x += dx; pinch.y += dy; }
    move(-dx, -dy);
  });
  function release(event: PointerEvent): void {
    if (pinch?.other && (event.pointerId === drag?.id || event.pointerId === pinch.other.id)) {
      if (event.pointerId === drag?.id) drag = pinch.other;
      pinch.other = null;
      return;
    }
    if (event.pointerId !== drag?.id) return;
    clearTimeout(longTouch);
    const clicked = !drag.moved;
    drag = null;
    if (pinch) { pinch.start = pinch.tile; pinch.released = performance.now(); redraw(); }
    if (!clicked || event.type === 'pointercancel') return;
    // The player may have taken a step since the picture was drawn: what was clicked is what it showed.
    void walkTo(...placeAt(event));
  }
  view.addEventListener('pointerup', release);
  view.addEventListener('pointercancel', release);
  // By distance: a busy page gets several turns of a wheel as one event, and a trackpad sends many small ones.
  let turned = 0;
  view.addEventListener('wheel', event => {
    event.preventDefault();
    if (editor) return;
    turned += event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY / 100 : event.deltaY / 3;
    for (; Math.abs(turned) >= 1; turned -= Math.sign(turned)) changeZoom(turned < 0 ? 1 : -1);
  }, { passive: false });
  const tools: Record<string, () => void> = { in: () => changeZoom(1), out: () => changeZoom(-1), up: () => changeFloor(-1), down: () => changeFloor(1), me: toMe };
  for (const button of el.querySelectorAll<HTMLButtonElement>('[data-do]')) button.addEventListener('click', () => tools[button.dataset.do as string]());
  find('.gp-close').addEventListener('click', () => close());

  function drawHints(): void {
    const name = host.buttonName();
    const lines: readonly Hint[] = [[['cross'], 'Walk here', aimed ? 'Edit marker' : 'Marker'], [['l1', 'l2'], 'Floor up, down'], [['r1', 'r2'], 'Zoom in, out'], [['square'], 'Center'], [['circle'], 'Close']];
    el.dataset.padHoldWord = aimed ? 'Edit marker' : 'Marker';
    showHints(hints, name, lines);
  }
  drawHints();
  const stopNames = onPadChange(drawHints);
  /** The player walks, a stored part arrives or the window changes size. */
  const watch = setInterval(() => { if (state() !== drawn) redraw(); }, 150);

  function close(): void {
    if (!open) return;
    open = false;
    clearInterval(watch);
    clearTimeout(noteTimer);
    clearTimeout(longTouch);
    editor?.close();
    cancelAnimationFrame(frame);
    stopNames();
    memory.hold('map', false);
    memory.view(undefined);
    el.remove();
    host.closed();
  }
  memory.hold('map', true);
  document.body.appendChild(el);
  el.focus({ preventScroll: true });
  draw();
  return { el, close };
}
