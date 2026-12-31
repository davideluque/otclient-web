// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ObjectRoles } from '../lib/jamera/objectRoles';
import { bindInteractions, type InteractionsOptions } from '../lib/jamera/interactions';
import { floorChangeTileAtPointer, screenToWorldTile } from '../lib/jamera/screenSpace';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { GameProtocol as Protocol86 } from '../lib/net/8.6/GameProtocol';
import { DatAttr } from '../lib/dat';
import { saveDeviceSetting } from '../lib/deviceSettings';
import type { GameClient } from '../lib/net/common/GameClient';
import type { Application } from 'pixi.js';
import { GameWorld } from '../lib/GameWorld';
import type { MapTile } from '../lib/net/common/types';

const app = { screen: { width: 800, height: 600 } } as Application;
const world = { playerX: 100, playerY: 200, playerZ: 7 } as GameWorld;

describe('screenToWorldTile', () => {
  it('maps the screen center to the player tile', () => {
    expect(screenToWorldTile(app, world, 400, 300)).toEqual({ x: 100, y: 200, z: 7 });
  });

  it('maps one tile east/south correctly', () => {
    expect(screenToWorldTile(app, world, 400 + 32, 300)).toEqual({ x: 101, y: 200, z: 7 });
    expect(screenToWorldTile(app, world, 400, 300 + 32)).toEqual({ x: 100, y: 201, z: 7 });
  });

  it('handles the half-tile boundary around the center', () => {
    // Player tile spans ±16px around center (the 0.5 centering offset).
    expect(screenToWorldTile(app, world, 400 + 15, 300).x).toBe(100);
    expect(screenToWorldTile(app, world, 400 + 17, 300).x).toBe(101);
  });

  it('accounts for the stage cover-zoom', () => {
    // At zoom 2 one tile is 64 canvas px; 64px east of center is +1 tile.
    const zoomed = { ...app, stage: { scale: { x: 2 } } } as unknown as Application;
    expect(screenToWorldTile(zoomed, world, 400 + 64, 300)).toEqual({ x: 101, y: 200, z: 7 });
    // Tile spans ±32px around center at zoom 2 — +31px is still the player tile.
    expect(screenToWorldTile(zoomed, world, 400 + 31, 300).x).toBe(100);
  });

  it('anchors on the rendered self position when one is supplied', () => {
    // A predicted route has the camera two tiles east of the confirmed
    // position — a center tap must decode against what the player sees.
    expect(screenToWorldTile(app, world, 400, 300, { x: 102, y: 200 }))
      .toEqual({ x: 102, y: 200, z: 7 });
    // Mid-glide the camera sits between tiles; the inversion still
    // resolves the tile under the cursor.
    expect(screenToWorldTile(app, world, 400 + 16, 300, { x: 101.5, y: 200 }))
      .toEqual({ x: 102, y: 200, z: 7 });
  });
});

describe('floorChangeTileAtPointer', () => {
  const frameGroup = {
    width: 2, height: 2, exactSize: 64, layers: 1,
    numPatternX: 1, numPatternY: 1, numPatternZ: 1,
    animationPhases: 1, spriteIds: [1, 2, 3, 4],
  };
  const datIndex = new Map([[1947, { id: 1947, attrs: new Map(), frameGroup }]]) as Map<number, never>;
  const stair = {
    x: 101, y: 201, z: 7,
    things: [{ kind: 'item', item: { id: 1947 } }],
    items: [{ id: 1947 }], creatures: [],
  } as MapTile;
  const liveWorld = {
    getTile: (x: number, y: number, z: number) => x === 101 && y === 201 && z === 7 ? stair : undefined,
  } as unknown as GameWorld;

  it('maps every visible piece of a multi-tile stair to its anchor tile', () => {
    const floorChanges = new Set([1947]);
    for (const [x, y] of [[100, 200], [101, 200], [100, 201], [101, 201]]) {
      expect(floorChangeTileAtPointer(liveWorld, datIndex, { x, y, z: 7 }, floorChanges))
        .toEqual({ x: 101, y: 201, z: 7 });
    }
  });

  it('leaves ordinary ground taps unchanged', () => {
    expect(floorChangeTileAtPointer(liveWorld, datIndex, { x: 99, y: 199, z: 7 }, new Set([1947])))
      .toEqual({ x: 99, y: 199, z: 7 });
  });
});

describe('long-press pointer tracking', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); saveDeviceSetting('classicControls', false); });
  const plain: MapTile = { x: 100, y: 200, z: 7, things: [{ kind: 'item', item: { id: 200 } }], items: [{ id: 200 }], creatures: [] };
  const classic = () => saveDeviceSetting('classicControls', true);

  let doorPictures = false;
  function mount(tile?: MapTile, opts?: {
    nextContainerId?: () => number;
    floorChangeIds?: Set<number>;
    walkOnTransitions?: ReadonlyMap<number, string>;
    useableIds?: Set<number>;
    moveableIds?: Set<number>;
    getSelfRenderPos?: () => { x: number; y: number };
    tapToWalk?: () => boolean;
    onManualRoute?: () => void;
    onCreatureTap?: (creatureId: number) => void;
    creatureDrawnAt?: (x: number, y: number) => number | null;
    objectRoles?: ObjectRoles;
    onMenu?: InteractionsOptions['onMenu'];
    onPerson?: InteractionsOptions['onPerson'];
    sceneryIds?: Set<number>;
    onTalk?: InteractionsOptions['onTalk'];
    onMouseNote?: InteractionsOptions['onMouseNote'];
    onNoWay?: () => void;
    onTapWalk?: () => void;
    onServerWalk?: () => void;
    serverTile?: InteractionsOptions['serverTile'];
    oneButton?: boolean;
    carried?: InteractionsOptions['carried'];
  }, protocol: GameProtocol | Protocol86 = new GameProtocol()) {
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
    document.body.appendChild(canvas);
    document.elementFromPoint = () => canvas; // Not in jsdom.
    const defaultTile: MapTile = {
      x: 100,
      y: 200,
      z: 7,
      things: [{ kind: 'item', item: { id: 1987 } }],
      items: [{ id: 1987 }],
      creatures: [],
    };
    const liveApp = { canvas, screen: { width: 800, height: 600 } } as unknown as Application;
    const liveWorld = Object.assign(new GameWorld(protocol), {
      playerX: 100, playerY: 200, playerZ: 7, playerCreatureId: 1,
      getTile: () => tile ?? defaultTile,
    });
    const sent: number[][] = [];
    const client = {
      getProtocol: () => protocol,
      send: (p: { toUint8Array(): Uint8Array }) => sent.push([...p.toUint8Array()]),
    } as unknown as GameClient;
    // The default target is a walkable container item (id 1987); tests
    // that need a non-container target pass id 200 explicitly.
    const datIndex = new Map([
      [1987, { id: 1987, attrs: new Map([[DatAttr.Container, true]]) }],
      [200, { id: 200, attrs: new Map([[DatAttr.Ground, 150]]) }],
      // The 7.6 ladder: ForceUse in the .dat, but NOT Useable in the OTB.
      [1948, { id: 1948, attrs: new Map([[DatAttr.OnBottom, true], [DatAttr.ForceUse, true]]) }],
      // Jamera's base lever and blueberry bush are also missing OTB Useable.
      [2772, { id: 2772, attrs: new Map<number, boolean | number>([
        [DatAttr.NotMoveable, true], [DatAttr.LensHelp, 1103],
      ]) }],
      [3699, { id: 3699, attrs: new Map<number, boolean | number>([
        [DatAttr.OnBottom, true], [DatAttr.NotWalkable, true], [DatAttr.NotMoveable, true],
      ]) }],
      [100, { id: 100, attrs: new Map([[DatAttr.Ground, 150]]) }],
      [2874, { id: 2874, attrs: new Map([[DatAttr.FluidContainer, true]]) }],
      [2268, { id: 2268, attrs: new Map([[DatAttr.MultiUse, true]]) }],
      ...doorPictures ? [1949, 1950].map(id => [id, { id, attrs: new Map([[DatAttr.OnTop, true]]), frameGroup: {
        width: 2, height: 2, layers: 1, numPatternX: 1, numPatternY: 1, numPatternZ: 1, animationPhases: 1, spriteIds: [1, 2, 3, 0], // Nothing up and left.
      } }] as const) : [],
    ] as never) as never;
    liveWorld.setDatIndex(datIndex);
    const handle = bindInteractions(client, liveWorld, liveApp, datIndex, opts);
    const touch = (type: string, pointerId: number, clientX: number, clientY: number) =>
      canvas.dispatchEvent(new PointerEvent(type, { pointerType: 'touch', pointerId, clientX, clientY, bubbles: true }));
    return { handle, canvas, sent, touch, world: liveWorld };
  }

  /** A press of the mouse as browsers send it: down, up, then the click or the menu event. `also`: the other button goes down meanwhile. */
  function mouse(canvas: HTMLElement, { x = 400, y = 300, button = 0, detail = 1, also = false, to = { x, y }, ...keys }: {
    x?: number; y?: number; button?: number; detail?: number; also?: boolean; to?: { x: number; y: number }; shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean;
  } = {}) {
    const own = button === 2 ? 2 : 1, at = { button, clientX: x, clientY: y, bubbles: true, cancelable: true, ...keys }, end = { ...at, clientX: to.x, clientY: to.y };
    canvas.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerType: 'mouse', pointerId: 1, buttons: own }));
    canvas.dispatchEvent(new MouseEvent('mousedown', { ...at, buttons: own }));
    if (also) {
      canvas.dispatchEvent(new MouseEvent('mousedown', { ...at, button: 2 - button, buttons: 3 }));
      canvas.dispatchEvent(new MouseEvent('mouseup', { ...end, button: 2 - button, buttons: own }));
    }
    if (to.x !== x || to.y !== y) canvas.dispatchEvent(new PointerEvent('pointermove', { ...end, pointerType: 'mouse', pointerId: 1, buttons: own }));
    canvas.dispatchEvent(new PointerEvent('pointerup', { ...end, pointerType: 'mouse', pointerId: 1, buttons: 0 }));
    canvas.dispatchEvent(new MouseEvent('mouseup', { ...end, buttons: 0 }));
    canvas.dispatchEvent(new MouseEvent(button === 2 ? 'contextmenu' : 'click', { ...end, detail }));
  }

  it('only describes named walk-on transitions, and leaves trapdoors and holes quiet', () => {
    for (const [id, label] of [[413, 'stairs'], [433, 'ladder'], [411, undefined], [385, undefined]] as const) {
      const tile = {x: 100, y: 200, z: 7, things:[{kind:'item', item:{id}}], items:[{id}], creatures:[]} as MapTile;
      const {handle} = mount(tile, {
        floorChangeIds: new Set([413, 433, 411, 385]),
        walkOnTransitions: new Map([[413,'stairs'],[433,'ladder']]),
      });
      const action = handle.describeTile({x:100,y:200,z:7});
      expect(action.walkOnTransition).toBe(label);
      handle.destroy();
    }
  });

  it('looks at the player, not at what was dropped on the same tile', () => {
    const self = { kind: 'creature', creature: { id: 1 } };
    const tile = { x: 100, y: 200, z: 7, things: [{ kind: 'item', item: { id: 200 } }, self, { kind: 'item', item: { id: 1987 } }],
      items: [{ id: 200 }, { id: 1987 }], creatures: [] } as unknown as MapTile;
    const { handle, sent } = mount(tile);
    expect(handle.lookAtSelf()).toBe(true);
    expect(sent[0][0]).toBe(0x8c);
    expect(sent[0].slice(-3)).toEqual([1, 0, 1]); // The creature, at its own place in the stack.
    handle.destroy();
  });

  it('a second finger neither cancels nor hijacks the press', () => {
    const onMenu = vi.fn(() => null);
    const { handle, sent, touch } = mount(undefined, { onMenu });
    touch('pointerdown', 1, 400, 300);
    // Second finger lands elsewhere, wiggles, and lifts — joystick-style.
    touch('pointerdown', 2, 50, 550);
    touch('pointermove', 2, 90, 500);
    touch('pointerup', 2, 90, 500);
    vi.advanceTimersByTime(600);
    expect(onMenu).toHaveBeenCalledExactlyOnceWith({ x: 100, y: 200, z: 7 }, { by: 'finger', x: 400, y: 300, pointer: 1 });
    expect(sent).toHaveLength(0);
    handle.destroy();
  });

  it('lifting the finger that opened the menu, or moving it, does nothing', () => {
    const close = vi.fn(), onMenu = vi.fn(() => ({ el: document.body, close }));
    const { handle, canvas, sent, touch, world } = mount(undefined, { onMenu, moveableIds: new Set([1987]) });
    touch('pointerdown', 1, 400, 300);
    vi.advanceTimersByTime(600);
    // Android sends this for the same hold.
    canvas.dispatchEvent(new MouseEvent('contextmenu', { button: 2, clientX: 400, clientY: 300, bubbles: true }));
    touch('pointermove', 1, 464, 300);
    expect(document.querySelector('.world-item-drag')).toBeNull();
    touch('pointerup', 1, 464, 300);
    canvas.dispatchEvent(new MouseEvent('click', { button: 0, clientX: 464, clientY: 300, bubbles: true }));
    expect(onMenu).toHaveBeenCalledOnce();
    expect(sent).toHaveLength(0);
    // The next tap walks as always.
    Object.assign(world, { getTile: () => plain });
    touch('pointerdown', 2, 464, 300);
    touch('pointerup', 2, 464, 300);
    expect(sent.map(packet => packet[0])).toEqual([0x64]);
    handle.destroy();
    expect(close).toHaveBeenCalledOnce();
  });

  it('opens one menu when the browser reports the hold before the timer does', () => {
    const onMenu = vi.fn(() => null), { handle, canvas, touch } = mount(undefined, { onMenu });
    touch('pointerdown', 1, 400, 300);
    vi.advanceTimersByTime(450);
    canvas.dispatchEvent(new MouseEvent('contextmenu', { button: 2, clientX: 400, clientY: 300, bubbles: true }));
    expect(onMenu).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(onMenu).toHaveBeenCalledOnce();
    handle.destroy();
  });

  it('moves a thing to the tile that is tapped next, and only while it still lies there', () => {
    const item = { id: 3031, count: 4 }, things: MapTile['things'] = [{ kind: 'item', item: { id: 100 } }, { kind: 'item', item }];
    const tile: MapTile = { x: 100, y: 200, z: 7, things, items: [{ id: 100 }, item], creatures: [] };
    const { handle, sent, touch, world } = mount(tile, { moveableIds: new Set([3031]) });
    vi.spyOn(world, 'topDownItemStackPos').mockImplementation(at => at.things.length > 1 ? 1 : null);
    const tap = (x: number) => { touch('pointerdown', 1, x, 300); touch('pointerup', 1, x, 300); };
    const found = handle.floorItem({ x: 100, y: 200, z: 7 })!;
    handle.armMove(found);
    expect(document.querySelector('.use-with-hint')?.textContent).toContain('Tap where to put it');
    expect(handle.useWithArmed).toBe(false);
    tap(432);
    expect(sent).toEqual([[0x78, 100, 0, 200, 0, 7, 0xd7, 0x0b, 1, 101, 0, 200, 0, 7, 4]]);
    expect(document.querySelector('.use-with-hint')).toBeNull();
    handle.armMove(found);
    tap(400); // Its own tile.
    handle.armMove(found);
    things.pop();
    tap(432);
    expect(sent).toHaveLength(1);
    handle.destroy();
  });

  it('a second click while walking starts from the tile the server has reached', () => {
    const { handle, sent, touch } = mount(plain, { serverTile: () => ({ x: 101, y: 200 }) });
    touch('pointerdown', 1, 400 + 64, 300);
    touch('pointerup', 1, 400 + 64, 300);
    expect(sent).toEqual([[0x64, 1, 1]]);
    handle.destroy();
  });

  it('a quick tap walks: one 0x64 autowalk with the A* route', () => {
    const { handle, sent, touch } = mount(plain);
    // Two tiles east of center (player tile center is at 400,300).
    touch('pointerdown', 1, 400 + 64, 300);
    touch('pointerup', 1, 400 + 64, 300);
    vi.advanceTimersByTime(600); // long-press must NOT also fire
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual([0x64, 2, 1, 1]); // count 2, east east
    handle.destroy();
  });

  it.each(['touch', 'mouse'])('gives a %s route priority before it goes on the wire', input => {
    const { handle, sent, touch, canvas } = mount(plain, {
      onManualRoute: () => sent.push([0xa0, 2, 0, 1]),
    });
    if (input === 'touch') {
      touch('pointerdown', 1, 464, 300);
      touch('pointerup', 1, 464, 300);
    } else {
      canvas.dispatchEvent(new MouseEvent('click', { button: 0, clientX: 464, clientY: 300, bubbles: true }));
    }
    expect(sent).toEqual([[0xa0, 2, 0, 1], [0x64, 2, 1, 1]]);
    handle.destroy();
  });

  it('a single touch tap uses a corpse/container instead of relying on iOS dblclick', () => {
    const { handle, sent, touch } = mount(undefined, { useableIds: new Set([1987]) });
    touch('pointerdown', 1, 400, 300);
    touch('pointerup', 1, 400, 300);

    expect(sent).toHaveLength(1);
    expect(sent[0][0]).toBe(0x82); // UseItem
    handle.destroy();
  });

  it('a single touch tap uses a ladder missing from the OTB useable set (.dat ForceUse)', () => {
    const ladderTile: MapTile = {
      x: 100, y: 200, z: 7,
      things: [
        { kind: 'item', item: { id: 200 } },
        { kind: 'item', item: { id: 1948 } },
      ],
      items: [{ id: 200 }, { id: 1948 }],
      creatures: [],
    };
    const { handle, sent, touch } = mount(ladderTile, { useableIds: new Set([1987]) });
    touch('pointerdown', 1, 400, 300);
    touch('pointerup', 1, 400, 300);

    expect(sent).toHaveLength(1);
    // UseItem on the ladder itself (stackpos 1), not the ground under it.
    expect(sent[0]).toEqual([0x82, 100, 0, 200, 0, 7, 0x9c, 0x07, 1, 0]);
    handle.destroy();
  });

  it('with classic controls the right mouse button climbs a ladder and pulls a lever, the left one never does (#1084)', () => {
    classic();
    for (const id of [1948, 2772]) {
      const things = [200, id].map(id => ({ kind: 'item' as const, item: { id } }));
      const { canvas, handle, sent } = mount({ x: 100, y: 200, z: 7, things, items: things.map(({ item }) => item), creatures: [] });
      mouse(canvas);
      expect(sent).toEqual([]);
      mouse(canvas, { button: 2 });
      expect(sent).toEqual([[0x82, 100, 0, 200, 0, 7, id & 0xff, id >> 8, 1, 0]]);
      handle.destroy();
      mouse(canvas, { button: 2 });
      expect(sent).toHaveLength(1);
    }
  });

  it.each([
    ['lever', 2772],
    ['blueberry bush', 3699],
  ])('a single touch tap uses a %s whose OTB entry lacks Useable', (_name, itemId) => {
    const targetTile: MapTile = {
      x: 100, y: 200, z: 7,
      things: [
        { kind: 'item', item: { id: 200 } },
        { kind: 'item', item: { id: itemId } },
      ],
      items: [{ id: 200 }, { id: itemId }],
      creatures: [],
    };
    const { handle, sent, touch } = mount(targetTile, { useableIds: new Set() });
    touch('pointerdown', 1, 400, 300);
    touch('pointerup', 1, 400, 300);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual([
      0x82, 100, 0, 200, 0, 7, itemId & 0xff, itemId >> 8, 1, 0,
    ]);
    handle.destroy();
  });

  it('with classic controls a single click on an adjacent container walks, not opens', () => {
    classic();
    // Containers/corpses lie on WALKABLE tiles: desktop click-to-walk
    // onto the loot tile must survive, use stays on double-click.
    const containerTile: MapTile = {
      x: 100, y: 200, z: 7,
      things: [{ kind: 'item', item: { id: 1987 } }],
      items: [{ id: 1987 }], creatures: [],
    };
    const { canvas, handle, sent } = mount(containerTile, { useableIds: new Set([1987]) });
    canvas.dispatchEvent(new MouseEvent('click', {
      button: 0, clientX: 400, clientY: 300, bubbles: true,
    }));

    expect(sent.some((p) => p[0] === 0x82)).toBe(false);
    handle.destroy();
  });

  it('with classic controls a double-click opens the body aimed at first, though the first click already walks and moves the view', () => {
    classic();
    const self = { x: 100, y: 200 };
    const { canvas, handle, sent, world } = mount(undefined, { getSelfRenderPos: () => self });
    const tileOf = (id: number) => (x: number, y: number): MapTile => ({
      x, y, z: 7, things: [{ kind: 'item', item: { id } }], items: [{ id }], creatures: [],
    });
    const ground = tileOf(200), body = tileOf(1987);
    Object.assign(world, { getTile: (x: number, y: number) => (x === 102 && y === 200 ? body : ground)(x, y) });
    const at = { button: 0, clientX: 400 + 64, clientY: 300, bubbles: true };
    canvas.dispatchEvent(new MouseEvent('click', { ...at, detail: 1 }));
    self.x = 101;
    canvas.dispatchEvent(new MouseEvent('click', { ...at, detail: 2 }));
    canvas.dispatchEvent(new MouseEvent('dblclick', { ...at, detail: 2 }));

    expect(sent.map(p => p[0])).toEqual([0x64, 0x82]);
    expect(sent[1].slice(1, 6)).toEqual([102, 0, 200, 0, 7]);
    handle.destroy();
  });

  it('a tap or a click on a ladder out of reach uses it: the server walks there first', () => {
    const ladderTile: MapTile = {
      x: 102, y: 200, z: 7, things: [200, 1948].map(id => ({ kind: 'item', item: { id } })), items: [{ id: 200 }, { id: 1948 }], creatures: [],
    };
    for (const press of ['finger', 'mouse']) {
      const { sent, touch, canvas, handle } = mount(ladderTile, { tapToWalk: () => false });
      if (press === 'mouse') mouse(canvas, { x: 464 });
      else { touch('pointerdown', 1, 464, 300); touch('pointerup', 1, 464, 300); }
      expect(sent).toEqual([[0x82, 102, 0, 200, 0, 7, 1948 & 0xff, 1948 >> 8, 1, 0]]);
      handle.destroy();
    }
  });

  it('keeps object taps active when tap-to-walk is disabled', () => {
    const { handle, sent, touch } = mount(undefined, {
      useableIds: new Set([1987]),
      tapToWalk: () => false,
    });
    touch('pointerdown', 1, 400, 300);
    touch('pointerup', 1, 400, 300);
    expect(sent[0][0]).toBe(0x82);
    handle.destroy();
  });

  it('does not walk ordinary ground when tap-to-walk is disabled', () => {
    const { handle, sent, touch } = mount(plain, { tapToWalk: () => false });
    touch('pointerdown', 1, 464, 300);
    touch('pointerup', 1, 464, 300);
    expect(sent).toHaveLength(0);
    handle.destroy();
  });

  it('a single touch tap attacks a monster and shows red action feedback', () => {
    const creature = {
      id: 0x40000077, name: 'Rat', x: 100, y: 200, z: 7, direction: 2, health: 100,
      outfit: { lookType: 21, head: 0, body: 0, legs: 0, feet: 0 },
      lightLevel: 0, lightColor: 0, speed: 220,
    };
    const tile: MapTile = {
      x: 100, y: 200, z: 7,
      things: [
        { kind: 'item', item: { id: 100 } },
        { kind: 'creature', creature },
      ],
      items: [{ id: 100 }], creatures: [creature],
    };
    const onCreatureTap = vi.fn();
    const { handle, sent, touch } = mount(tile, { onCreatureTap });
    touch('pointerdown', 1, 400, 300);
    touch('pointerup', 1, 400, 300);

    expect(onCreatureTap).toHaveBeenCalledWith(0x40000077);
    expect(sent).toHaveLength(0);
    expect(document.querySelector('.world-tap-feedback.attack')).not.toBeNull();
    vi.advanceTimersByTime(600);
    expect(document.querySelector('.world-tap-feedback.attack')).toBeNull();
    handle.destroy();
  });

  describe('a creature drawn away from its server tile', () => {
    // The server has the rat two tiles east of where it is still drawn.
    const rat = {
      id: 0x40000077, name: 'Rat', x: 102, y: 200, z: 7, direction: 1, health: 100,
      outfit: { lookType: 21, head: 0, body: 0, legs: 0, feet: 0 }, lightLevel: 0, lightColor: 0, speed: 134,
    };
    const mountRat = (opts: Parameters<typeof mount>[1] = {}) => {
      const m = mount(undefined, { creatureDrawnAt: (x) => (x >= 100 && x < 101 ? rat.id : null), ...opts });
      const ground = { kind: 'item' as const, item: { id: 100 } };
      const ratTile: MapTile = {
        x: 102, y: 200, z: 7, things: [ground, { kind: 'creature', creature: rat }], items: [ground.item], creatures: [rat],
      };
      const empty = (x: number, y: number): MapTile => ({ x, y, z: 7, things: [ground], items: [ground.item], creatures: [] });
      Object.assign(m.world, {
        getTile: (x: number, y: number) => (x === 102 && y === 200 ? ratTile : empty(x, y)),
        getCreature: (id: number) => (id === rat.id ? { ...rat } : undefined),
      });
      return m;
    };

    it('is attacked by a tap on its sprite and by a tap on its real tile', () => {
      const onCreatureTap = vi.fn();
      const { handle, touch } = mountRat({ onCreatureTap });
      for (const x of [400, 400 + 64]) {
        touch('pointerdown', 1, x, 300);
        touch('pointerup', 1, x, 300);
      }
      expect(onCreatureTap.mock.calls).toEqual([[rat.id], [rat.id]]);
      handle.destroy();
    });

    it('is attacked with classic controls by the right mouse button and by Alt with either one, never by a plain left click', () => {
      classic();
      const onCreatureTap = vi.fn();
      const { handle, canvas, sent } = mountRat({ onCreatureTap });
      mouse(canvas);
      expect(onCreatureTap).not.toHaveBeenCalled();
      sent.length = 0;
      mouse(canvas, { button: 2 });
      mouse(canvas, { altKey: true });
      mouse(canvas, { altKey: true, button: 2 });
      expect(onCreatureTap.mock.calls).toEqual([[rat.id], [rat.id], [rat.id]]);
      expect(sent).toEqual([]);
      handle.destroy();
    });

    it('a double-click never attacks after its first click aimed an item, nor with classic controls after it walked', () => {
      classic();
      const onCreatureTap = vi.fn();
      let drawn: number | null = rat.id;
      const { handle, canvas, sent } = mountRat({ onCreatureTap, creatureDrawnAt: () => drawn });
      const doubleClick = (between = () => {}) => {
        const at = { button: 0, clientX: 400 + 32, clientY: 300, bubbles: true };
        canvas.dispatchEvent(new MouseEvent('click', { ...at, detail: 1 }));
        between();
        canvas.dispatchEvent(new MouseEvent('click', { ...at, detail: 2 }));
        canvas.dispatchEvent(new MouseEvent('dblclick', { ...at, detail: 2 }));
      };
      handle.armUseWith({ position: { x: 0xffff, y: 0x40, z: 0 }, thingId: 2120, stackPos: 0 });
      doubleClick();
      expect(sent.map(p => p[0])).toEqual([0x83]);
      drawn = null;
      doubleClick(() => { drawn = rat.id; });
      expect(onCreatureTap).not.toHaveBeenCalled();
      handle.destroy();
    });

    describe('that walks away between press and release', () => {
      const start = () => {
        const onCreatureTap = vi.fn();
        let drawn: number | null = rat.id;
        const m = mountRat({ onCreatureTap, creatureDrawnAt: () => drawn });
        const press = (pointerType: 'touch' | 'mouse', between = () => { drawn = null; }, button = 0) => {
          const at = { button, clientX: 400, clientY: 300, bubbles: true };
          const pointer = (type: string) => m.canvas.dispatchEvent(new PointerEvent(type, { ...at, pointerType, pointerId: 1 }));
          pointer('pointerdown');
          between();
          pointer('pointerup');
          if (pointerType === 'mouse') m.canvas.dispatchEvent(new MouseEvent('mouseup', at));
          if (pointerType === 'mouse' && !button) m.canvas.dispatchEvent(new MouseEvent('click', { ...at, detail: 1 }));
        };
        return { ...m, onCreatureTap, press, draw: (id: number | null) => { drawn = id; } };
      };

      it.each(['touch', 'mouse'] as const)('is still the one meant (%s)', pointerType => {
        const { handle, sent, press, onCreatureTap } = start();
        press(pointerType);
        expect(onCreatureTap.mock.calls).toEqual([[rat.id]]);
        expect(sent).toEqual([]); // No walk to the empty tile.
        handle.destroy();
      });

      it.each(['touch', 'mouse'] as const)('is hit by a rune at the tile it has now (%s)', pointerType => {
        const { handle, sent, press } = start();
        handle.armUseWith({ position: { x: 0xffff, y: 0x40, z: 0 }, thingId: 2120, stackPos: 0 });
        press(pointerType);
        expect(sent).toHaveLength(1);
        expect(sent[0][0]).toBe(0x83);
        expect([...sent[0].slice(9, 14)]).toEqual([102, 0, 200, 0, 7]);
        handle.destroy();
      });

      it('counts only for that press, and not when it is gone', () => {
        const { handle, world, press, draw, onCreatureTap } = start();
        press('touch');
        press('touch'); // Nothing there any more.
        expect(onCreatureTap).toHaveBeenCalledTimes(1);
        draw(rat.id);
        press('touch', () => { draw(null); Object.assign(world, { getCreature: () => ({ ...rat, z: 6 }) }); }); // Up the stairs.
        draw(rat.id);
        press('touch', () => { draw(null); Object.assign(world, { getCreature: () => undefined }); });
        expect(onCreatureTap).toHaveBeenCalledTimes(1);
        handle.destroy();
      });

      it('is forgotten after the release, a long press, a cancelled touch and a drag', () => {
        const { handle, canvas, press, draw, onCreatureTap } = start();
        const click = () => mouse(canvas);
        const pointer = (type: string, clientX = 400) => canvas.dispatchEvent(new PointerEvent(type,
          { button: 0, clientX, clientY: 300, pointerType: 'touch', pointerId: 1, bubbles: true }));
        press('mouse');
        expect(onCreatureTap).toHaveBeenCalledTimes(1);
        for (const end of [() => pointer('pointerup'), () => vi.advanceTimersByTime(1000), () => pointer('pointercancel'), () => pointer('pointermove', 450)]) {
          draw(rat.id);
          pointer('pointerdown');
          draw(null);
          end();
          onCreatureTap.mockClear();
          vi.advanceTimersByTime(1000); // Past the click a browser adds after a touch.
          click();
          expect(onCreatureTap).not.toHaveBeenCalled();
          pointer('pointercancel');
        }
        handle.destroy();
      });

      it('leaves a rune or tool aimed at the item on top of it with that item', () => {
        const { handle, world, sent, press, draw } = start();
        draw(null);
        const things = [{ kind: 'item', item: { id: 100 } }, { kind: 'creature', creature: { ...rat, x: 100 } }, { kind: 'item', item: { id: 2813 } }];
        Object.assign(world, { getTile: () => ({ x: 100, y: 200, z: 7, things, items: [], creatures: [] }) });
        handle.armUseWith({ position: { x: 0xffff, y: 0x40, z: 0 }, thingId: 2120, stackPos: 0 });
        press('touch', () => { things.splice(1, 1); });
        expect([...sent[0].slice(9, 16)]).toEqual([100, 0, 200, 0, 7, 2813 & 0xff, 2813 >> 8]);
        handle.destroy();
      });
    });

    it('is the target of a use-with click on its sprite, at its real tile', () => {
      const { handle, canvas, sent } = mountRat();
      handle.armUseWith({ position: { x: 0xffff, y: 0x40, z: 0 }, thingId: 2120, stackPos: 0 });
      canvas.dispatchEvent(new MouseEvent('click', { button: 0, clientX: 400, clientY: 300, bubbles: true }));
      const aimed = new GameProtocol().actions.buildUseItemWith(
        { x: 0xffff, y: 0x40, z: 0 }, 2120, 0, { x: 102, y: 200, z: 7 }, rat.id & 0xffff, 1,
      );
      expect(sent).toEqual([[...aimed.toUint8Array()]]);
      handle.destroy();
    });
  });

  it('a wandering release does not walk', () => {
    const { handle, sent, touch } = mount();
    touch('pointerdown', 1, 400, 300);
    touch('pointerup', 1, 460, 300); // moved beyond tolerance
    expect(sent).toHaveLength(0);
    handle.destroy();
  });

  it('the pressing finger still cancels by moving or lifting', () => {
    const { handle, sent, touch } = mount(plain);
    touch('pointerdown', 1, 400, 300);
    touch('pointermove', 1, 440, 300); // beyond tolerance
    vi.advanceTimersByTime(600);
    expect(sent).toHaveLength(0);

    touch('pointerdown', 1, 400, 300);
    touch('pointerup', 1, 400, 300);
    vi.advanceTimersByTime(600);
    expect(sent).toHaveLength(0);
    handle.destroy();
  });

  it('drags an OTB-moveable floor item to another tile on touch', () => {
    const itemTile: MapTile = {
      x: 100, y: 200, z: 7,
      things: [
        { kind: 'item', item: { id: 100 } },
        { kind: 'item', item: { id: 3031, count: 4 } },
      ],
      items: [{ id: 100 }, { id: 3031, count: 4 }], creatures: [],
    };
    const { handle, sent, touch } = mount(itemTile, { moveableIds: new Set([3031]) });
    touch('pointerdown', 1, 400, 300);
    touch('pointermove', 1, 432, 300);
    expect(document.querySelector('.world-item-drag')).not.toBeNull();
    touch('pointerup', 1, 432, 300);

    expect(sent).toEqual([[
      0x78,
      100, 0, 200, 0, 7, 0xd7, 0x0b, 1,
      101, 0, 200, 0, 7, 4,
    ]]);
    expect(document.querySelector('.world-item-drag')).toBeNull();
    handle.destroy();
  });

  it('moves one vial, whatever is in it', () => {
    for (const count of [0, 7]) {
      const things: MapTile['things'] = [{ kind: 'item', item: { id: 100 } }, { kind: 'item', item: { id: 2874, count } }];
      const { handle, sent, touch } = mount({ x: 100, y: 200, z: 7, things, items: [{ id: 100 }, { id: 2874, count }], creatures: [] }, { moveableIds: new Set([2874]) });
      touch('pointerdown', 1, 400, 300);
      touch('pointermove', 1, 432, 300);
      touch('pointerup', 1, 432, 300);
      expect(sent.map(packet => packet.at(-1))).toEqual([1]);
      handle.destroy();
    }
  });

  it('centers the drop preview on the tile under a predicted camera', () => {
    const { handle, touch } = mount(undefined, {
      moveableIds: new Set([1987]),
      getSelfRenderPos: () => ({ x: 101, y: 200 }),
    });
    touch('pointerdown', 1, 400, 300);
    touch('pointermove', 1, 432, 300);
    const marker = document.querySelector<HTMLElement>('.world-item-drop');
    expect(marker?.dataset.position).toBe('102,200,7');
    expect(marker?.style.left).toBe('432px');
    handle.destroy();
  });

  it('does not turn the click after a drag with the pointer of a TV into tap-to-walk', () => {
    const itemTile: MapTile = {
      x: 100, y: 200, z: 7,
      things: [{ kind: 'item', item: { id: 3031 } }],
      items: [{ id: 3031 }], creatures: [],
    };
    const { canvas, handle, sent } = mount(itemTile, { moveableIds: new Set([3031]), oneButton: true });
    const mouse = (type: string, x: number) => canvas.dispatchEvent(new PointerEvent(type, {
      pointerType: 'mouse', pointerId: 1, button: 0, clientX: x, clientY: 300, bubbles: true,
    }));
    mouse('pointerdown', 400);
    mouse('pointermove', 432);
    mouse('pointerup', 432);
    canvas.dispatchEvent(new MouseEvent('click', {
      button: 0, clientX: 432, clientY: 300, bubbles: true,
    }));

    expect(sent).toHaveLength(1);
    expect(sent[0][0]).toBe(0x78);
    handle.destroy();
  });

  it('never drags a fixed item even if the OTB calls it moveable', () => {
    const item = { id: 2772 };
    const { handle, sent, touch } = mount({ ...plain, items: [item], things: [{ kind: 'item', item }] }, { moveableIds: new Set([item.id]) });
    touch('pointerdown', 1, 400, 300);
    touch('pointermove', 1, 432, 300);
    touch('pointerup', 1, 432, 300);

    expect(sent).toHaveLength(0);
    expect(document.querySelector('.world-item-drag')).toBeNull();
    handle.destroy();
  });

  it('uses the full wire stack position when creatures split item views', () => {
    const ground = { id: 100 };
    const corpse = { id: 1987 };
    const creature = {
      id: 77,
      name: 'Rat',
      x: 100,
      y: 200,
      z: 7,
      direction: 2,
      health: 100,
      outfit: { lookType: 21, head: 0, body: 0, legs: 0, feet: 0 },
      lightLevel: 0,
      lightColor: 0,
      speed: 220,
    };
    const tile: MapTile = {
      x: 100,
      y: 200,
      z: 7,
      things: [
        { kind: 'item', item: ground },
        { kind: 'creature', creature },
        { kind: 'item', item: corpse },
      ],
      items: [ground, corpse],
      creatures: [creature],
    };
    const { canvas, handle, sent } = mount(tile);
    canvas.dispatchEvent(new MouseEvent('dblclick', { button: 0, clientX: 400, clientY: 300, bubbles: true }));

    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual([0x82, 100, 0, 200, 0, 7, 0xc3, 0x07, 2, 0]);
    handle.destroy();
  });

  it('uses the client-chosen container window id as 0x82\'s index byte', () => {
    const { canvas, handle, sent } = mount(undefined, { nextContainerId: () => 5 });
    canvas.dispatchEvent(new MouseEvent('dblclick', { button: 0, clientX: 400, clientY: 300, bubbles: true }));

    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual([0x82, 100, 0, 200, 0, 7, 0xc3, 0x07, 0, 5]);
    handle.destroy();
  });

  it('does not reserve a container window id for non-container uses', () => {
    const nextContainerId = vi.fn(() => 5);
    const tile: MapTile = {
      x: 100,
      y: 200,
      z: 7,
      things: [{ kind: 'item', item: { id: 2772 } }],
      items: [{ id: 2772 }],
      creatures: [],
    };
    const { canvas, handle, sent } = mount(tile, { nextContainerId });
    mouse(canvas);

    expect(nextContainerId).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual([0x82, 100, 0, 200, 0, 7, 0xd4, 0x0a, 0, 0]);
    handle.destroy();
  });

  it('falls back to window 0 without a nextContainerId provider', () => {
    const { canvas, handle, sent } = mount();
    canvas.dispatchEvent(new MouseEvent('dblclick', { button: 0, clientX: 400, clientY: 300, bubbles: true }));

    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual([0x82, 100, 0, 200, 0, 7, 0xc3, 0x07, 0, 0]);
    handle.destroy();
  });

  it.each([true, false])('looks with Shift or both buttons, at a creature instead of the ground underneath it, and opens the menu with Ctrl or Cmd, classic %s', way => {
    saveDeviceSetting('classicControls', way);
    const ground = { id: 100 };
    const creature = {
      id: 77,
      name: 'Rat',
      x: 100,
      y: 200,
      z: 7,
      direction: 2,
      health: 100,
      outfit: { lookType: 21, head: 0, body: 0, legs: 0, feet: 0 },
      lightLevel: 0,
      lightColor: 0,
      speed: 220,
    };
    const tile: MapTile = {
      x: 100,
      y: 200,
      z: 7,
      things: [
        { kind: 'item', item: ground },
        { kind: 'creature', creature },
      ],
      items: [ground],
      creatures: [creature],
    };
    const onMenu = vi.fn(() => null), { canvas, handle, sent } = mount(tile, { onMenu });
    const looked = [0x8c, 100, 0, 200, 0, 7, 77, 0, 1];
    mouse(canvas, { shiftKey: true });
    canvas.dispatchEvent(new MouseEvent('dblclick', { button: 0, shiftKey: true, detail: 2, clientX: 400, clientY: 300, bubbles: true }));
    expect(sent).toEqual([looked]);
    mouse(canvas, { shiftKey: true, button: 2 });
    mouse(canvas, { also: true });
    mouse(canvas, { also: true, button: 2 });
    expect(sent).toEqual([looked, looked, looked, looked]);
    expect(onMenu).not.toHaveBeenCalled();

    for (const press of [{ ctrlKey: true }, { metaKey: true }, { ctrlKey: true, button: 2 }]) mouse(canvas, press);
    expect(onMenu.mock.calls).toEqual(Array(3).fill([{ x: 100, y: 200, z: 7 }, { by: 'mouse', x: 400, y: 300 }]));
    // While something waits for a target it only means "never mind".
    handle.armUseWith({ position: { x: 0xffff, y: 1, z: 0 }, thingId: 200, stackPos: 0 });
    mouse(canvas, { button: 2 });
    expect([handle.useWithArmed, onMenu.mock.calls.length, sent.length]).toEqual([false, 3, 4]);
    handle.destroy();
  });

  // #713 review: touch and mouse use food only where the server's ground Use lands.
  const foodRoles: ObjectRoles = {food:new Set([3588]), scripted:new Set(), doors:new Set(), closedDoors:new Set(),
    distRead:new Set(), useRead:new Set()};
  const foodTile = (...ids: number[]): MapTile => ({x:100, y:200, z:7, creatures:[],
    things:ids.map(id => ({kind:'item' as const, item:{id}})), items:ids.map(id => ({id}))});

  it('a touch tap never uses food buried under an item the server would use first', () => {
    const { handle, sent, touch } = mount(foodTile(3264, 3588), { objectRoles: foodRoles, tapToWalk: () => false });
    touch('pointerdown', 1, 400, 300);
    touch('pointerup', 1, 400, 300);
    expect(sent.filter(p => p[0] === 0x82)).toEqual([]);
    handle.destroy();
  });

  it('two clicks on food within 600 ms eat once, and so do two taps', () => {
    const click = mount(foodTile(3588), { objectRoles: foodRoles });
    for (let i = 0; i < 2; i++) mouse(click.canvas);
    expect(click.sent.filter(p => p[0] === 0x82)).toHaveLength(1);
    vi.advanceTimersByTime(700);
    mouse(click.canvas);
    expect(click.sent.filter(p => p[0] === 0x82)).toHaveLength(2);
    click.handle.destroy();
    const tap = mount(foodTile(3588), { objectRoles: foodRoles, tapToWalk: () => false });
    for (let i = 0; i < 2; i++) { tap.touch('pointerdown', 1, 400, 300); tap.touch('pointerup', 1, 400, 300); }
    expect(tap.sent.filter(p => p[0] === 0x82)).toHaveLength(1);
    tap.handle.destroy();
  });

  it('a touch tap and a click both eat food the server would use', () => {
    const tap = mount(foodTile(3588), { objectRoles: foodRoles, tapToWalk: () => false });
    tap.touch('pointerdown', 1, 400, 300);
    tap.touch('pointerup', 1, 400, 300);
    expect(tap.sent).toEqual([[0x82, 100, 0, 200, 0, 7, 3588 & 0xff, 3588 >> 8, 0, 0]]);
    tap.handle.destroy();
    const click = mount(foodTile(3588), { objectRoles: foodRoles });
    mouse(click.canvas);
    expect(click.sent).toEqual([[0x82, 100, 0, 200, 0, 7, 3588 & 0xff, 3588 >> 8, 0, 0]]);
    click.handle.destroy();
  });

  it('both buttons never fire a rune that waits for a target, whichever goes up first', () => {
    for (const button of [0, 2]) {
      const { canvas, handle, sent } = mount();
      handle.armUseWith({ position: { x: 0xffff, y: 0x40, z: 0 }, thingId: 2120, stackPos: 0 });
      mouse(canvas, { also: true, button });
      expect([handle.useWithArmed, sent.length]).toEqual([false, 0]);
      handle.destroy();
    }
  });

  it('a finger that moves elsewhere on the screen does not spoil a press of the mouse', () => {
    const { canvas, handle, sent } = mount();
    const at = { button: 0, clientX: 400, clientY: 300, shiftKey: true, bubbles: true };
    canvas.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerType: 'mouse', pointerId: 1, buttons: 1 }));
    window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'touch', pointerId: 7, buttons: 1, clientX: 40, clientY: 500 }));
    canvas.dispatchEvent(new MouseEvent('mouseup', at));
    expect(sent.map(p => p[0])).toEqual([0x8c]);
    handle.destroy();
  });

  it('a finger that moved while the page stood still opens no menu, one that stayed does', () => {
    const onMenu = vi.fn(() => null), { touch, handle } = mount(undefined, { onMenu });
    touch('pointerdown', 1, 400, 300);
    vi.advanceTimersByTime(500);
    touch('pointermove', 1, 460, 300);
    vi.advanceTimersByTime(1000);
    touch('pointerup', 1, 460, 300);
    expect(onMenu).not.toHaveBeenCalled();
    touch('pointerdown', 1, 400, 300);
    vi.advanceTimersByTime(540);
    expect(onMenu).toHaveBeenCalledOnce();
    handle.destroy();
  });

  it('a tap on a body far away ends a walk over the large map, for the server walks there itself', () => {
    const onTapWalk = vi.fn(), onServerWalk = vi.fn();
    const { handle, sent, touch } = mount(undefined, { useableIds: new Set([1987]), onTapWalk, onServerWalk });
    touch('pointerdown', 1, 400 + 96, 300);
    touch('pointerup', 1, 400 + 96, 300);
    expect(sent.map(p => p[0])).toEqual([0x82]);
    expect([onTapWalk.mock.calls.length, onServerWalk.mock.calls.length]).toEqual([1, 1]);
    handle.destroy();
  });

  describe('doors with the mouse and classic controls (#1084)', () => {
    beforeEach(classic);
    const CLOSED = 1949, OPEN = 1950;
    /** One door at x, y; everything else is ground. Its picture is two tiles wide and high, as doors are. */
    const mountDoor = (id: number, x: number, y: number, opts: Parameters<typeof mount>[1] = {}) => {
      const onMenu = vi.fn(() => null), onMouseNote = vi.fn(() => true), onNoWay = vi.fn(), onServerWalk = vi.fn();
      const m = mount(undefined, { sceneryIds: new Set([CLOSED, OPEN]), useableIds: new Set([CLOSED]), onMenu, onMouseNote, onNoWay, onServerWalk, ...opts });
      const tile = (...ids: number[]) => (tx: number, ty: number) => ({ x: tx, y: ty, z: 7, things: ids.map(id => ({ kind: 'item', item: { id } })), items: ids.map(id => ({ id })), creatures: [] }) as unknown as MapTile;
      Object.assign(m.world, { getTile: (tx: number, ty: number) => (tx === x && ty === y ? tile(200, id) : tile(200))(tx, ty) });
      return { ...m, onMenu, onMouseNote, onNoWay, onServerWalk };
    };
    beforeEach(() => { doorPictures = true; });
    afterEach(() => { doorPictures = false; });

    it.each([[1, 0], [-1, 0], [0, 1], [1, 1], [-1, -1], [0, 0]])('the right button opens and closes one %i,%i away, without a step', (dx, dy) => {
      for (const id of [CLOSED, OPEN]) {
        const { canvas, handle, sent } = mountDoor(id, 100 + dx, 200 + dy);
        mouse(canvas, { x: 400 + dx * 32, y: 300 + dy * 32, button: 2 });
        expect(sent).toEqual([[0x82, 100 + dx, 0, 200 + dy, 0, 7, id & 0xff, id >> 8, 1, 0]]);
        handle.destroy();
      }
    });

    it('also where one sees the door beside its tile, but not where its picture is empty', () => {
      const { canvas, handle, sent, onMenu } = mountDoor(OPEN, 101, 200);
      mouse(canvas, { x: 400, y: 300, button: 2 }); // One to the left of the door.
      expect(sent.map(p => [p[0], p[1]])).toEqual([[0x82, 101]]);
      mouse(canvas, { x: 400, y: 300 - 32, button: 2 }); // Up and left: nothing painted there.
      expect([sent.length, onMenu.mock.calls.length]).toEqual([1, 1]);
      handle.destroy();
    });

    it('also where the door is painted over the stairs behind it, with either way of the mouse and a finger', () => {
      const STAIRS = 411;
      for (const press of ['classic', 'today', 'finger']) {
        saveDeviceSetting('classicControls', press === 'classic');
        const { canvas, world, handle, sent, onMenu, touch } = mountDoor(CLOSED, 101, 200, { floorChangeIds: new Set([STAIRS]) });
        const before = world.getTile.bind(world), stairs = { ...before(100, 200, 7)!, items: [{ id: 200 }, { id: STAIRS }] } as unknown as MapTile;
        Object.assign(world, { getTile: (x: number, y: number, z: number) => x === 100 && y === 200 ? stairs : before(x, y, z) });
        if (press === 'finger') { touch('pointerdown', 1, 400, 300); touch('pointerup', 1, 400, 300); }
        else mouse(canvas, { x: 400, y: 300, button: press === 'classic' ? 2 : 0 }); // On the square of the stairs.
        expect([press, ...sent.map(p => [p[0], p[1]])]).toEqual([press, [0x82, 101]]);
        expect(onMenu).not.toHaveBeenCalled();
        handle.destroy();
      }
    });

    it('from afar the server is asked at once: it walks there itself', () => {
      const { canvas, handle, sent, onServerWalk } = mountDoor(CLOSED, 104, 200);
      mouse(canvas, { x: 400 + 4 * 32, button: 2 });
      expect(sent.map(p => p[0])).toEqual([0x82]);
      expect(onServerWalk).toHaveBeenCalledOnce();
      handle.destroy();
    });

    it('two left clicks on an open doorway walk into it once and tell about the right button', () => {
      const { canvas, handle, sent, onMouseNote } = mountDoor(OPEN, 101, 200);
      mouse(canvas, { x: 432 });
      expect(onMouseNote).not.toHaveBeenCalled();
      mouse(canvas, { x: 432, detail: 2 });
      canvas.dispatchEvent(new MouseEvent('dblclick', { button: 0, detail: 2, clientX: 432, clientY: 300, bubbles: true }));
      expect(sent.map(p => p[0])).toEqual([0x64]);
      expect(onMouseNote.mock.calls).toEqual([['door']]);
      handle.destroy();
    });

    it('a mouse that was dragged away uses nothing', () => {
      const { canvas, handle, sent, onMenu } = mountDoor(OPEN, 101, 200);
      mouse(canvas, { x: 432, button: 2, to: { x: 480, y: 300 } });
      expect([sent.length, onMenu.mock.calls.length]).toEqual([0, 0]);
      handle.destroy();
    });
  });

  /** Every line of the tables of #1127. `far` is what becomes of it from farther away; without it, the same. */
  describe('what a press does (#1127)', () => {
    const CLOSED = 1949, OPEN = 1950, SIGN = 1429, TORCH = 2050, FOOD = 3588, RUNE = 2268, LEVER = 2772, LADDER = 1948, HOLE = 384, SWORD = 3264;
    const RAT = 0x40000077, ANNA = 0x10000077, SAM = 0x80000077;
    const roles: ObjectRoles = { ...foodRoles, distRead: new Set([SIGN]), lights: new Set([TORCH]) };
    /** The thing, or somebody, two or one to the right of the player; ground everywhere else. */
    function at(id: number, x = 101) {
      const done: unknown[] = [], tell = (what: string) => (first: unknown) => { done.push(typeof first === 'number' ? [what, first] : what); return null; };
      const m = mount(undefined, { sceneryIds: new Set([CLOSED, OPEN]), useableIds: new Set([CLOSED, 1987]), floorChangeIds: new Set([HOLE]), objectRoles: roles,
        onMenu: tell('menu'), onPerson: tell('menu of'), onCreatureTap: tell('attack'), onTalk: tell('talk'), onNoWay: () => { tell('no way')(null); } });
      const who = { id, x, y: 200, z: 7, health: 100 }, somebody = [RAT, ANNA, SAM].includes(id);
      const tile = (tx: number, ty: number) => {
        const here = tx === x && ty === 200, items = [200, ...here && !somebody && id !== 200 ? [id] : []].map(id => ({ id }));
        return { x: tx, y: ty, z: 7, items, creatures: here && somebody ? [who] : [],
          things: [...items.map(item => ({ kind: 'item', item })), ...here && somebody ? [{ kind: 'creature', creature: who }] : []] } as unknown as MapTile;
      };
      Object.assign(m.world, { getTile: tile, getCreature: (other: number) => other === id && somebody ? who : undefined });
      const NAMES: Record<number, string> = { 0x64: 'walks', 0x82: 'uses', 0x8c: 'looks' };
      const result = () => [...done.splice(0), ...m.sent.splice(0).map(([code, steps]) => code === 0x64 ? `walks ${steps}` : NAMES[code]), ...m.handle.useWithArmed ? ['aims'] : []];
      const pointer = 400 + (x - 100) * 32;
      return { ...m, result, click: (how: Parameters<typeof mouse>[1] = {}) => { mouse(m.canvas, { x: pointer, ...how }); return result(); },
        tap: () => { m.touch('pointerdown', 1, pointer, 300); m.touch('pointerup', 1, pointer, 300); return result(); } };
    }
    const rows: { name: string; id: number; today: unknown[]; far?: unknown[]; tap?: unknown[]; right: unknown[]; rightFar?: unknown[] }[] = [
      { name: 'the ground', id: 200, today: ['walks 1'], far: ['walks 3'], right: ['menu'] },
      { name: 'a thing without a use', id: SWORD, today: ['walks 1'], far: ['walks 3'], right: ['menu'] },
      { name: 'a closed door', id: CLOSED, today: ['uses'], right: ['uses'] },
      { name: 'an open door', id: OPEN, today: ['uses'], right: ['uses'] },
      { name: 'a sign', id: SIGN, today: ['looks'], right: ['menu'] },
      { name: 'a lever', id: LEVER, today: ['uses'], right: ['uses'] },
      { name: 'a torch', id: TORCH, today: ['uses'], right: ['uses'] },
      { name: 'food', id: FOOD, today: ['uses'], right: ['uses'] },
      { name: 'a bag or a body', id: 1987, today: ['uses'], right: ['uses'] },
      { name: 'a ladder', id: LADDER, today: ['uses'], right: ['uses'] },
      { name: 'a hole', id: HOLE, today: ['walks 1'], far: ['walks 3'], right: ['menu'] },
      { name: 'a rune', id: RUNE, today: ['aims'], far: ['walks 2'], right: ['aims'], rightFar: ['menu'] },
      { name: 'a monster', id: RAT, today: [['attack', RAT]], right: [['attack', RAT]] },
      { name: 'a player', id: ANNA, today: [['attack', ANNA]], tap: [['menu of', ANNA]], right: [['attack', ANNA]] },
      { name: 'an NPC', id: SAM, today: [['talk', SAM]], right: [['talk', SAM]] },
    ];

    it.each(rows)('today, on $name', ({ id, today, far = today, tap }) => {
      expect(at(id).click()).toEqual(today);
      expect(at(id, 103).click()).toEqual(far);
      expect(at(id).tap()).toEqual(tap ?? today);
      expect(at(id, 103).tap()).toEqual(tap ?? far);
      expect(at(id).click({ button: 2 })).toEqual(['menu']);
      expect(at(id).click({ shiftKey: true })).toEqual(['looks']);
      for (const key of ['ctrlKey', 'metaKey']) expect(at(id).click({ [key]: true })).toEqual([id === 1987 ? 'uses' : 'menu']);
      expect(at(id).click({ altKey: true })).toEqual(id === RAT || id === ANNA ? [['attack', id]] : []);
    });

    it.each(rows)('classic, on $name', ({ id, today, far = today, tap, right, rightFar = right }) => {
      classic();
      expect(at(id).click()).toEqual(['walks 1']);
      expect(at(id).tap()).toEqual(tap ?? today); // A finger has only one way.
      expect(at(id, 103).tap()).toEqual(tap ?? far);
      expect(at(id).click({ button: 2 })).toEqual(right);
      expect(at(id, 103).click({ button: 2 })).toEqual(rightFar);
      expect(at(id).click({ shiftKey: true })).toEqual(['looks']);
      for (const key of ['ctrlKey', 'metaKey']) expect(at(id).click({ [key]: true })).toEqual(['menu']);
      expect(at(id).click({ altKey: true })).toEqual(id === RAT || id === ANNA ? [['attack', id]] : []);
    });

    it.each([CLOSED, OPEN, RAT, LEVER])('the second click of a double-click does nothing more: %i', id => {
      const { click, canvas, result } = at(id);
      expect(click()).toHaveLength(1);
      expect(click({ detail: 2 })).toEqual([]);
      canvas.dispatchEvent(new MouseEvent('dblclick', { button: 0, detail: 2, clientX: 432, clientY: 300, bubbles: true }));
      expect(result()).toEqual([]);
      expect(click()).toHaveLength(1); // A new one counts again.
    });

    it.each([['7.6', new GameProtocol()], ['8.6', new Protocol86()]])('closes the door one stands in, also with a thing there where the server can: %s', (_, protocol) => {
      const doorway = (...ids: number[]): MapTile => ({ x: 100, y: 200, z: 7, things: [200, OPEN, ...ids].map(id => ({ kind: 'item', item: { id } })), items: [200, OPEN, ...ids].map(id => ({ id })), creatures: [] });
      const press = (tile: MapTile) => {
        const onMenu = vi.fn(() => null);
        const { canvas, sent, handle } = mount(tile, { sceneryIds: new Set([CLOSED, OPEN]), useableIds: new Set([CLOSED, 1987]), onMenu }, protocol);
        mouse(canvas);
        handle.destroy();
        return [...sent.map(packet => [packet[0], packet[6] | packet[7] << 8, packet[8]]), ...onMenu.mock.calls.length ? ['menu'] : []];
      };
      doorPictures = true;
      expect(press(doorway())).toEqual([[0x82, OPEN, 1]]);
      // The 7.6 server would use the sword, whatever is sent; so there the menu opens, and nobody walks.
      expect(press(doorway(SWORD))).toEqual(protocol instanceof Protocol86 ? [[0x82, OPEN, 1]] : ['menu']);
      expect(press(doorway(1987))).toEqual([[0x82, 1987, 2]]); // A body in the doorway is opened.
      doorPictures = false;
    });
  });

  describe('presses that are easily taken for another (#1127)', () => {
    const OPEN = 1950, RAT = 0x40000077, ANNA = 0x10000077, SPOT = 386, ROPE = 3003, RUNE = 2268;
    /** Things at some places, with ground everywhere else, and somebody at one of them. */
    function scene(things: Record<string, number[]>, opts: Parameters<typeof mount>[1] = {}, who?: { id: number; x: number; y: number }) {
      const onMenu = vi.fn(() => null), onCreatureTap = vi.fn(), m = mount(undefined, { sceneryIds: new Set([OPEN]), onMenu, onCreatureTap, ...opts });
      const somebody = who && { ...who, z: 7, health: 100 };
      const itemsAt = new Map<string, { id: number }[]>();
      Object.assign(m.world, {
        getTile: (x: number, y: number) => {
          const key = `${x},${y}`, here = somebody?.x === x && somebody.y === y;
          const items = itemsAt.get(key) ?? [200, ...things[key] ?? []].map(id => ({ id }));
          itemsAt.set(key, items);
          return { x, y, z: 7, items, creatures: here ? [somebody] : [], things: [...items.map(item => ({ kind: 'item', item })), ...here ? [{ kind: 'creature', creature: somebody }] : []] };
        },
        getCreature: (id: number) => id === somebody?.id ? somebody : undefined,
      });
      return { ...m, onMenu, onCreatureTap };
    }
    const rope: InteractionsOptions['carried'] = () => [{ item: { id: ROPE }, from: { position: { x: 0xffff, y: 0x40, z: 2 }, thingId: ROPE, stackPos: 2, item: { id: ROPE } } }] as never;
    const roles: ObjectRoles = { ...foodRoles, ropeSpots: new Set([SPOT]), ropes: new Set([ROPE]) };

    it('drags a creature with a finger without a picture, a menu or an attack on release', () => {
      const { touch, canvas, handle, sent, onCreatureTap, onMenu } = scene({}, {}, { id: RAT, x: 101, y: 200 });
      touch('pointerdown', 1, 432, 300);
      touch('pointermove', 1, 464, 300);
      vi.advanceTimersByTime(600);
      expect(document.querySelectorAll('.push-target')).toHaveLength(8);
      expect(document.querySelector<HTMLElement>('.world-item-drop')?.dataset.position).toBe('102,200,7');
      expect(document.querySelector('.world-item-drag')).toBeNull();
      touch('pointerup', 1, 464, 300);
      canvas.dispatchEvent(new MouseEvent('click', { clientX: 464, clientY: 300, bubbles: true }));
      expect(sent).toEqual([[0x78, 101, 0, 200, 0, 7, 0x63, 0, 1, 102, 0, 200, 0, 7, 1]]);
      expect(document.querySelector('.world-item-drop,.push-target')).toBeNull();
      expect(onCreatureTap).not.toHaveBeenCalled();
      expect(onMenu).not.toHaveBeenCalled();
      handle.destroy();
    });

    /** The release, that many ms after the press as the hardware saw it. */
    const late = (canvas: HTMLElement, after: number, pointerType: string) => {
      const at = { pointerType, pointerId: 1, button: 0, isPrimary: true, clientX: 432, clientY: 300, bubbles: true }, events = ['pointerdown', 'pointerup'].map(type => new PointerEvent(type, at));
      events.forEach((event, i) => Object.defineProperty(event, 'timeStamp', { value: 1000 + i * after }));
      return { down: () => canvas.dispatchEvent(events[0]), up: () => canvas.dispatchEvent(events[1]) };
    };
    beforeEach(() => { doorPictures = true; });
    afterEach(() => { doorPictures = false; });

    it.each(['shiftKey', 'ctrlKey', 'metaKey', 'altKey'])('%s and a mouse that wandered or a key let go first is no plain click', key => {
      const { canvas, onCreatureTap, handle, sent } = scene({}, {}, { id: ANNA, x: 101, y: 200 });
      const at = { button: 0, detail: 1, clientX: 432, clientY: 300, bubbles: true, pointerType: 'mouse', pointerId: 1 }, held = { ...at, [key]: true };
      const press = (away: boolean, end: typeof at) => {
        canvas.dispatchEvent(new PointerEvent('pointerdown', { ...held, buttons: 1 }));
        canvas.dispatchEvent(new MouseEvent('mousedown', { ...held, buttons: 1 }));
        if (away) for (const clientX of [445, 432]) canvas.dispatchEvent(new PointerEvent('pointermove', { ...held, clientX, buttons: 1 }));
        canvas.dispatchEvent(new PointerEvent('pointerup', end));
        canvas.dispatchEvent(new MouseEvent('mouseup', end));
        canvas.dispatchEvent(new MouseEvent('click', end));
      };
      press(true, held); press(true, at); press(false, at);
      expect([onCreatureTap.mock.calls, sent]).toEqual([[], []]);
      handle.destroy();
    });

    it.each([['left', 0, false], ['right, classic', 2, true]] as const)('closes a door whoever stands in it, and attacks nobody: %s', (_, button, isClassic) => {
      if (isClassic) classic();
      for (const id of [ANNA, RAT]) {
        const { canvas, onCreatureTap, handle, sent } = scene({ '101,200': [OPEN] }, {}, { id, x: 101, y: 200 });
        mouse(canvas, { x: 432, button });
        expect([onCreatureTap.mock.calls, sent.map(p => [p[0], p[1], p[6] | p[7] << 8])]).toEqual([[], [[0x82, 101, OPEN]]]);
        mouse(canvas, { x: 432, altKey: true });
        expect(onCreatureTap.mock.calls).toEqual([[id]]); // That says who is meant.
        handle.destroy();
      }
    });

    it('a click on the picture above the doorway is for the door with a player in it, and for a monster', () => {
      for (const id of [ANNA, RAT]) {
        const { canvas, onCreatureTap, handle, sent } = scene({ '101,201': [OPEN] }, { creatureDrawnAt: () => id }, { id, x: 101, y: 201 });
        mouse(canvas, { x: 432 });
        expect([onCreatureTap.mock.calls, sent.map(p => [p[0], p[3]])]).toEqual(id === RAT ? [[[RAT]], []] : [[], [[0x82, 201]]]);
        handle.destroy();
      }
    });

    it('the menu is that of the door one sees, also beside its tile', () => {
      const { canvas, onMenu, handle } = scene({ '101,200': [OPEN] });
      mouse(canvas, { x: 400, button: 2 });
      expect(onMenu.mock.calls.map(([position]: unknown[]) => position)).toEqual([{ x: 101, y: 200, z: 7 }]);
      handle.destroy();
    });

    it('a finger lifted late from a hold ends the aim, and a short one on a slow page aims', () => {
      for (const [after, codes] of [[510, []], [80, [0x83]]] as const) {
        const { canvas, handle, sent, onMenu } = scene({ '101,200': [1987] });
        handle.armUseWith({ position: { x: 0xffff, y: 0x40, z: 0 }, thingId: RUNE, stackPos: 0 });
        const { down, up } = late(canvas, after, 'touch');
        down();
        vi.advanceTimersByTime(505); // The timer is over, and the pictures after it are still to come.
        up();
        expect([sent.map(p => p[0]), handle.useWithArmed, onMenu.mock.calls]).toEqual([codes, false, []]);
        handle.destroy();
      }
    });

    it('a finger lifted over a button does nothing to the tile below it', () => {
      const { canvas, handle, sent, touch } = scene({ '100,200': [1987] }, { moveableIds: new Set([1987]) }), button = document.createElement('button');
      const press = (x: number) => { touch('pointerdown', 1, 400, 300); touch('pointermove', 1, x, 300); touch('pointerup', 1, x, 300); };
      document.elementFromPoint = () => button;
      press(464); // Dragged there.
      handle.armUseWith({ position: { x: 0xffff, y: 0x40, z: 0 }, thingId: RUNE, stackPos: 0 });
      press(405);
      expect([sent, handle.useWithArmed]).toEqual([[], true]);
      document.elementFromPoint = () => canvas;
      press(405);
      expect(sent.map(p => p[0])).toEqual([0x83]);
      press(464);
      expect(sent.map(p => p[0])).toEqual([0x83, 0x78]);
      handle.destroy();
    });

    it('closes the door also when the monster leaves the doorway before the release', () => {
      const who = { id: RAT, x: 101, y: 200 }, { canvas, handle, sent, onCreatureTap, world } = scene({ '101,200': [OPEN] }, {}, who);
      const at = { button: 0, detail: 1, clientX: 432, clientY: 300, bubbles: true, pointerType: 'mouse', pointerId: 1 };
      canvas.dispatchEvent(new PointerEvent('pointerdown', at));
      Object.assign(world.getCreature(RAT)!, { x: 102 });
      canvas.dispatchEvent(new PointerEvent('pointerup', at));
      canvas.dispatchEvent(new MouseEvent('click', at));
      expect([onCreatureTap.mock.calls, sent.map(p => [p[0], p[1]])]).toEqual([[], [[0x82, 101]]]);
      handle.destroy();
    });

    it.each([['pointerup', 100, true], ['pointercancel', 100, true], ['pointerup', 700, false]] as const)('a menu that opened on a page that stood still: %s after %i ms, closed %s', (type, after, closed) => {
      const close = vi.fn(), { canvas, handle } = scene({}, { onMenu: () => ({ close }) as never }), { down } = late(canvas, 0, 'touch');
      down();
      vi.advanceTimersByTime(540);
      const end = new PointerEvent(type, { pointerType: 'touch', pointerId: 1, button: 0, isPrimary: true, clientX: 432, clientY: 300, bubbles: true });
      Object.defineProperty(end, 'timeStamp', { value: 1000 + after });
      canvas.dispatchEvent(end);
      expect(close.mock.calls.length > 0).toBe(closed);
      handle.destroy();
    });

    it('a menu opened by the release does not wait for that finger any more', () => {
      const { canvas, handle, onMenu } = scene({}, { oneButton: true }), { down, up } = late(canvas, 510, 'mouse');
      down();
      vi.advanceTimersByTime(505);
      up();
      expect(onMenu.mock.calls.map((call: unknown[]) => call[1])).toEqual([{ by: 'finger', x: 432, y: 300, pointer: undefined }]);
      handle.destroy();
    });

    it('the second click of a double-click does not aim a rune at itself', () => {
      const { canvas, handle, sent } = scene({ '101,200': [RUNE] });
      mouse(canvas, { x: 432 }); mouse(canvas, { x: 432, detail: 2 });
      expect([sent, handle.useWithArmed]).toEqual([[], true]);
      handle.destroy();
    });

    it('uses the rope from afar too: the server walks there first', () => {
      const onServerWalk = vi.fn(), { canvas, handle, sent, touch } = scene({ '103,200': [SPOT] }, { objectRoles: roles, carried: rope, onServerWalk });
      mouse(canvas, { x: 496 });
      touch('pointerdown', 1, 496, 300); touch('pointerup', 1, 496, 300);
      expect(sent.map(p => [p[0], p[9]])).toEqual([[0x83, 103], [0x83, 103]]);
      expect(onServerWalk).toHaveBeenCalledTimes(2);
      handle.destroy();
    });

    it('Ctrl + click opens a bag that lies on a rope spot, and climbs nowhere', () => {
      const { canvas, handle, sent } = scene({ '101,200': [1987, SPOT] }, { objectRoles: roles, carried: rope, useableIds: new Set([1987]), nextContainerId: () => 3 });
      mouse(canvas, { x: 432, ctrlKey: true });
      expect(sent.map(p => [p[0], p[6] | p[7] << 8, p[9]])).toEqual([[0x82, 1987, 3]]);
      handle.destroy();
    });

    it('the pointer of a TV opens the menu when it is held, and its release does nothing more', () => {
      const onTalk = vi.fn(), { canvas, handle, onMenu } = scene({}, { oneButton: true, onTalk }, { id: 0x80000077, x: 101, y: 200 });
      const { down, up } = late(canvas, 700, 'mouse'), click = () => canvas.dispatchEvent(new MouseEvent('click', { button: 0, detail: 1, clientX: 432, clientY: 300, bubbles: true }));
      down();
      vi.advanceTimersByTime(540);
      expect(onMenu).toHaveBeenCalledOnce();
      up(); click();
      expect(onTalk).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1000);
      mouse(canvas, { x: 432 });
      expect(onTalk).toHaveBeenCalledOnce();
      handle.destroy();
    });
  });

  it('the pointer of a TV, which has one button, does what a finger does', () => {
    const { canvas, handle, sent } = mount(undefined, { oneButton: true, useableIds: new Set([1987]) });
    mouse(canvas);
    mouse(canvas, { detail: 2 });
    expect(sent.map(p => p[0])).toEqual([0x82]);
    handle.destroy();
  });

  it('says that a click on a wall leads nowhere', () => {
    const onNoWay = vi.fn();
    const { canvas, handle, sent } = mount({ x: 100, y: 200, z: 7, creatures: [], things: [{ kind: 'item', item: { id: 3699 } }], items: [{ id: 3699 }] }, { onNoWay });
    mouse(canvas, { x: 432 });
    expect(onNoWay).toHaveBeenCalledOnce();
    expect(sent).toEqual([]);
    handle.destroy();
  });
});

describe('toCanvasSpace', () => {
  it('compensates canvas offset and CSS scaling', async () => {
    const { toCanvasSpace } = await import('../lib/jamera/screenSpace');
    const canvas = {
      getBoundingClientRect: () => ({ left: 100, top: 50, width: 400, height: 300 }),
    } as unknown as HTMLCanvasElement;
    // Logical screen 800×600 rendered into a 400×300 box at (100,50):
    // a click at the box center maps to the logical center.
    expect(toCanvasSpace(canvas, { width: 800, height: 600 }, 300, 200)).toEqual({ x: 400, y: 300 });
  });
});
