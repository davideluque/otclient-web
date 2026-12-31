import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { ContainerManager } from '../lib/containers';
import { createLooting, type LootView } from '../lib/gamepad/looting';
import type { Body } from '../lib/gamepad/lootBodies';
import type { MapTileItem, WirePosition } from '../lib/net/common/types';
import { Direction } from '../lib/player';
import { lootPadIn } from './helpers/lootPad';

let now = 0;
beforeEach(() => { now = 10_000; vi.spyOn(performance, 'now').mockImplementation(() => now); });
afterEach(() => vi.restoreAllMocks());

const GOLD = 3031, MEAT = 3577, SWORD = 3264, BODY = 4000;
type Fallen = Body & { loot: MapTileItem[] };

/** Fights and a server that answers when the test says so. */
function setup() {
  const containers = new ContainerManager();
  const me: WirePosition = { x: 100, y: 100, z: 7 };
  let bodies: Fallen[] = [], known: Body[] = [], lastKill = -Infinity, danger = false, nextId = 0, heal = false;
  let full = false;
  const asked: Array<{ id: number; body: Fallen }> = [], moves: Array<{ id: number; item: MapTileItem }> = [];
  const drops: Array<{ id: number; index: number; item: MapTileItem }> = [], uses: Array<{ id: number; index: number; item: MapTileItem }> = [];
  const closed: number[] = [], notices: string[] = [];
  let view: LootView = { windows: [], selected: null, taking: new Set() };
  const near = (p: WirePosition) => Math.max(Math.abs(p.x - me.x), Math.abs(p.y - me.y)) <= 1;
  const looting = createLooting({
    containers, player: () => ({ ...me }),
    bodies: {
      danger: () => danger,
      reachable: () => bodies.filter(body => near(body.position)).sort((a, b) => a.position.x - b.position.x)
        .map(body => ({ body, thing: { position: body.position, thingId: BODY, stackPos: 1, item: body.item } })),
      forget: gone => { bodies = bodies.filter(body => body !== gone); },
      at: ({ position, item }) => {
        const found = [...bodies, ...known].find(body => body.item === item);
        if (found) return found;
        known = [...known, { position, item, at: now, mine: false }];
        return known[known.length - 1];
      },
      get lastKill() { return lastKill; },
    },
    open: (thing, tell) => {
      if (full) return false;
      const id = nextId++;
      asked.push({ id, body: bodies.find(body => body.item === thing.item)! });
      tell(id, thing.thingId);
      return true;
    },
    close: id => { closed.push(id); containers.markClosing(id); },
    take: (id, _index, item) => { moves.push({ id, item }); return true; },
    drop: (id, index, item) => { drops.push({ id, index, item }); return true; },
    use: (id, index, item) => { uses.push({ id, index, item }); },
    useOf: item => item.id === SWORD ? null : 'Eat',
    buttonHeals: () => heal,
    notice: text => { notices.push(text); },
    changed: next => { view = next; },
  });
  const frame = (ms = 16) => { now += ms; return looting.update(now, 'cross'); };
  const t = {
    looting, containers, me, asked, moves, drops, uses, closed, notices, frame,
    get view() { return view; },
    get item() { return view.selected?.item.id ?? null; },
    kill(x: number, ...loot: Array<[number, number?]>) {
      const body: Fallen = { position: { x, y: 100, z: 7 }, at: now, mine: true, item: { id: BODY },
        loot: loot.map(([id, count]) => ({ id, count })) as MapTileItem[] };
      bodies = [body, ...bodies];
      lastKill = now;
      return body;
    },
    danger(on: boolean) { danger = on; },
    fight(on: boolean) { danger = on; return frame(); },
    allWindowsInUse(on: boolean) { full = on; },
    healing(on: boolean) { heal = on; },
    /** The server opens the body it was asked for. */
    answer() {
      const { id, body } = asked.shift()!;
      containers.open({ containerId: id, containerItemId: BODY, name: 'dead rat', capacity: 8, hasParent: false, items: body.loot });
      frame();
    },
    /** The server moved the pile that was sent first. */
    moved() {
      const { id, item } = moves.shift()!;
      containers.removeItem(id, containers.get(id)!.items.indexOf(item));
      frame();
    },
    /** Calm long enough for the loot button. */
    calm() { danger = false; frame(); return frame(400); },
  };
  return t;
}

describe('looting several kills', () => {
  it('leaves a field alone when it takes the number of a body with the same contents', () => {
    const t = setup();
    t.kill(101, [SWORD]);
    t.calm();
    t.looting.loot(now);
    t.answer();
    expect(t.view.windows).toHaveLength(1);
    t.containers.open({ containerId: 0, containerItemId: BODY, name: 'field', field: true, capacity: 30, hasParent: false, items: [{ id: SWORD }] });
    t.frame();
    expect(t.view.windows).toHaveLength(0);
    expect(t.moves).toEqual([]);
    expect(t.closed).toEqual([]);
  });

  it('offers Loot only when it is calm, and not in the first moment after the fight', () => {
    const t = setup();
    expect(t.calm()).toMatchObject({ press: 'none', dpad: false });
    t.fight(true);
    t.kill(101, [GOLD, 5]);
    expect(t.frame().press).toBe('none');
    expect(t.fight(false).press).toBe('none');
    expect(t.frame(100).press).toBe('none');
    expect(t.frame(300).press).toBe('loot');
  });

  it('opens all of them with one press, one after the other, from west to east', () => {
    const t = setup();
    t.kill(101, [SWORD]); t.kill(99, [GOLD, 5]); t.kill(100, [MEAT, 2]);
    t.calm();
    t.looting.loot(now);
    expect(t.asked).toHaveLength(1);
    t.answer();
    expect(t.asked).toHaveLength(1);
    t.answer(); t.answer();
    expect(t.view.windows.map(window => window.open?.items[0].id)).toEqual([GOLD, MEAT, SWORD]);
    expect(t.item).toBe(GOLD);
    expect(t.frame()).toMatchObject({ press: 'take', dpad: true });
  });

  it('takes one pile a press and goes on by itself, also into the next body', () => {
    const t = setup();
    t.kill(99, [GOLD, 5], [MEAT]); t.kill(101, [SWORD]);
    t.calm(); t.looting.loot(now); t.answer(); t.answer();
    t.looting.take(now);
    expect(t.item).toBe(MEAT);
    t.looting.take(now);
    expect(t.item).toBe(SWORD);
    // The second pile waits until the server moved the first.
    expect(t.moves.map(move => move.item.id)).toEqual([GOLD]);
    t.moved();
    expect(t.moves.map(move => move.item.id)).toEqual([MEAT]);
    t.moved();
    expect(t.view.windows).toHaveLength(1);
    expect(t.item).toBe(SWORD);
  });

  it('gives every button back at once after the last item', () => {
    const t = setup();
    t.kill(99, [GOLD, 5]);
    t.calm(); t.looting.loot(now); t.answer();
    t.looting.take(now);
    expect(t.frame().press).toBe('none');
    t.moved();
    expect(t.view.windows).toHaveLength(0);
    expect(t.frame()).toMatchObject({ press: 'none', dpad: false });
  });

  it('never takes anything the player did not press for', () => {
    const t = setup();
    t.kill(99, [GOLD, 5], [MEAT]);
    t.calm(); t.looting.loot(now); t.answer();
    t.frame(5000); t.frame(5000);
    expect(t.moves).toHaveLength(0);
  });

  it('closes everything on circle and does not offer those bodies again', () => {
    const t = setup();
    t.kill(99, [GOLD, 5]); t.kill(101, [SWORD]);
    t.calm(); t.looting.loot(now); t.answer(); t.answer();
    t.looting.closeAll();
    expect(t.closed).toHaveLength(2);
    expect(t.calm()).toMatchObject({ press: 'none', dpad: false });
  });

  it('shows an empty body for a moment and then closes it', () => {
    const t = setup();
    t.kill(99);
    t.calm(); t.looting.loot(now); t.answer();
    expect(t.view.windows).toHaveLength(1);
    t.frame(1000);
    expect(t.view.windows).toHaveLength(0);
    expect(t.closed).toHaveLength(1);
  });
});

describe('what the review found', () => {
  it('waits after the body fell, however long the monster lay dying', () => {
    const t = setup();
    t.calm(); t.kill(99, [GOLD, 5]);
    expect([t.frame().press, t.frame(250).press, t.frame(50).press]).toEqual(['none', 'none', 'loot']);
  });
  it('offers Loot again when no body could be opened', () => {
    const t = setup();
    t.kill(99, [GOLD, 5]); t.calm();
    t.allWindowsInUse(true); t.looting.loot(now);
    t.allWindowsInUse(false);
    expect(t.frame().press).toBe('loot');
  });
  it('closes a body that opens after the player walked away or closed the row', () => {
    for (const leave of [(t: ReturnType<typeof setup>) => { t.me.x = 90; t.frame(); }, (t: ReturnType<typeof setup>) => t.looting.closeAll()]) {
      const t = setup();
      t.kill(99, [GOLD, 5]); t.calm(); t.looting.loot(now);
      leave(t);
      expect(t.closed).toEqual([]);
      t.answer();
      expect(t.closed).toEqual([0]);
      expect(t.view.windows).toHaveLength(0);
    }
  });
  it('sees that a pile only partly fits, also beside a smaller pile', () => {
    const t = setup();
    t.kill(99, [GOLD, 5], [GOLD, 90], [MEAT]); t.calm(); t.looting.loot(now); t.answer();
    t.looting.move(Direction.East, now); t.looting.take(now); t.looting.take(now);
    t.containers.updateItem(0, 1, { id: GOLD, count: 40 } as MapTileItem);
    expect(t.notices).toEqual(['Not everything fits.']);
    expect(t.moves).toHaveLength(1);
    expect(t.view.selected?.item).toMatchObject({ count: 40 });
  });
  it('knows a body by itself, not by its tile', () => {
    const t = setup();
    const mine = t.kill(99, [GOLD, 5]), thing = { position: mine.position, thingId: BODY, stackPos: 1, item: { id: BODY } };
    t.calm();
    t.looting.expect(7, thing, now); // Somebody else's, on top of it.
    t.containers.open({ containerId: 7, containerItemId: BODY, name: 'dead rat', capacity: 8, hasParent: false, items: [{ id: MEAT }] });
    expect(t.looting.resume({ ...thing, item: mine.item }, now)).toBe(false);
    expect(t.looting.resume(thing, now)).toBe(true);
    t.looting.closeAll();
    expect(t.calm().press).toBe('loot'); // The player's own was not touched.
  });
  it('sends no more takes once circle closes the row, whatever was still queued', () => {
    const t = setup();
    t.kill(99, [GOLD]); t.kill(101, [SWORD]); t.calm(); t.looting.loot(now); t.answer(); t.answer();
    t.looting.take(now); t.looting.take(now);
    t.looting.closeAll();
    expect(t.moves).toHaveLength(1);
    expect(t.closed).toEqual([0, 1]);
  });
  it('is done with all bodies on circle, also with those that were not open yet', () => {
    const t = setup();
    for (const x of [99, 100, 101]) t.kill(x, [GOLD]);
    t.calm(); t.looting.loot(now); t.answer();
    t.looting.closeAll(); t.answer();
    expect(t.closed).toEqual([0, 1]);
    expect(t.calm().press).toBe('none');
  });
  it('does not take a backpack that got the same window number for a body', () => {
    const t = setup();
    t.kill(99, [GOLD]); t.calm(); t.looting.loot(now); t.answer();
    t.containers.open({ containerId: 0, containerItemId: 2854, name: 'backpack', capacity: 20, hasParent: false, items: [{ id: SWORD }] });
    expect(t.view.windows).toHaveLength(0);
    t.looting.closeAll();
    expect(t.closed).toEqual([]);
  });
  it('closes a very late answer', () => {
    const t = setup();
    t.containers.nextFreeId(true);
    t.kill(99, [GOLD]); t.calm(); t.looting.loot(now);
    t.frame(5000);
    expect([t.view.windows.length, t.containers.inUse(0)]).toEqual([0, true]);
    t.frame(5000); t.answer();
    expect(t.closed).toEqual([0]);
  });
  it('sends no take of a body it walks away from', () => {
    const t = setup();
    t.kill(99, [GOLD]); t.kill(99, [SWORD]); t.calm(); t.looting.loot(now); t.answer(); t.answer();
    t.looting.take(now); t.looting.take(now);
    t.me.x = 103;
    t.frame();
    expect(t.moves).toHaveLength(1);
    expect(t.closed).toHaveLength(2);
  });
  it('waits after a kill out of reach as well', () => {
    const t = setup();
    t.kill(99, [GOLD]); t.calm();
    t.kill(103, [GOLD]);
    expect(t.frame().press).toBe('none');
    expect(t.frame(300).press).toBe('loot');
  });
  it('counts a loss of exactly a tenth as a hard hit', () => {
    const t = setup();
    t.kill(99, [GOLD, 5]); t.calm(); t.looting.loot(now); t.answer();
    t.fight(true); t.looting.move(Direction.East, now);
    t.looting.health(.9);
    expect(t.item).toBeNull();
  });
});

describe('a fight while looting', () => {
  function open() {
    const t = setup();
    t.kill(99, [GOLD, 5], [MEAT]);
    t.calm(); t.looting.loot(now); t.answer();
    return t;
  }
  it('takes the selection away at once and leaves the bodies open', () => {
    const t = open();
    expect(t.fight(true)).toMatchObject({ press: 'none', dpad: true });
    expect(t.item).toBeNull();
    expect(t.view.windows).toHaveLength(1);
  });
  it('brings it back with the D-pad without moving, and lets go again by itself', () => {
    const t = open();
    t.fight(true);
    t.looting.move(Direction.East, now);
    expect(t.item).toBe(GOLD);
    expect(t.frame().press).toBe('take');
    t.looting.move(Direction.East, now);
    expect(t.item).toBe(MEAT);
    expect(t.frame(2000).press).toBe('take');
    expect(t.frame(600).press).toBe('none');
  });
  it('does not bring the selection back when a body opens late', () => {
    const t = setup();
    t.kill(99, [GOLD, 5]);
    t.calm(); t.looting.loot(now);
    t.fight(true);
    t.answer();
    expect(t.item).toBeNull();
    expect(t.frame().press).toBe('none');
  });
  it('offers Loot again once it is calm', () => {
    const t = open();
    t.fight(true);
    expect(t.calm().press).toBe('loot');
    t.looting.loot(now);
    expect(t.item).toBe(GOLD);
  });
  it('adds a new kill to the open row without moving the selection', () => {
    const t = open();
    t.looting.move(Direction.East, now);
    t.kill(101, [SWORD]);
    t.frame();
    expect(t.item).toBe(MEAT);
    t.looting.loot(now); t.answer();
    expect(t.view.windows).toHaveLength(2);
    expect(t.item).toBe(MEAT);
  });
});

describe('a heal on the loot button', () => {
  it('stays a heal for three seconds after the fight while health is missing', () => {
    const t = setup();
    t.kill(99, [GOLD, 5]);
    t.healing(true); t.looting.health(.9);
    t.fight(true); t.fight(false);
    expect(t.frame(2900).press).toBe('none');
    expect(t.frame(200).press).toBe('loot');
  });
  it('waits again after each heal, and not at all with full health', () => {
    const t = setup();
    t.kill(99, [GOLD, 5]);
    t.healing(true); t.looting.health(.5);
    t.fight(true); t.fight(false);
    t.frame(2000); t.looting.buttonUsed(now);
    expect(t.frame(2900).press).toBe('none');
    t.looting.health(1);
    expect(t.frame().press).toBe('loot');
  });
  it('gets the button back at a hard hit while items are selected in a fight', () => {
    const t = setup();
    t.kill(99, [GOLD, 5]);
    t.calm(); t.looting.loot(now); t.answer();
    t.fight(true); t.looting.move(Direction.East, now);
    t.looting.health(.95);
    expect(t.item).toBe(GOLD);
    t.looting.health(.6);
    expect(t.item).toBeNull();
  });
});

describe('what the server does with it', () => {
  it('stops and says so when a pile only partly fits', () => {
    const t = setup();
    t.kill(99, [GOLD, 90], [MEAT]);
    t.calm(); t.looting.loot(now); t.answer();
    t.looting.take(now); t.looting.take(now);
    t.containers.updateItem(0, 0, { id: GOLD, count: 40 } as MapTileItem);
    t.frame();
    expect(t.notices).toEqual(['Not everything fits.']);
    expect(t.moves).toHaveLength(1);
    expect(t.view.selected?.item).toMatchObject({ id: GOLD, count: 40 });
  });
  it('stops and says why when it refuses', () => {
    const t = setup();
    t.kill(99, [GOLD, 5], [MEAT]);
    t.calm(); t.looting.loot(now); t.answer();
    t.looting.take(now); t.looting.take(now);
    t.looting.refused('This object is too heavy for you to carry.');
    expect(t.notices).toEqual(['This object is too heavy for you to carry.']);
    expect(t.item).toBe(GOLD);
    t.frame();
    expect(t.moves).toHaveLength(1);
  });
  it('keeps the selection when the body decays and its window comes again', () => {
    const t = setup();
    t.kill(99, [GOLD, 5], [MEAT]);
    t.calm(); t.looting.loot(now); t.answer();
    t.looting.move(Direction.East, now);
    t.containers.open({ containerId: 0, containerItemId: BODY + 1, name: 'dead rat', capacity: 8, hasParent: false,
      items: [{ id: GOLD, count: 5 }, { id: MEAT }] as MapTileItem[] });
    t.frame();
    expect(t.item).toBe(MEAT);
  });
  it('closes only the bodies the player walked away from', () => {
    const t = setup();
    t.kill(99, [GOLD, 5]); t.kill(101, [SWORD]);
    t.calm(); t.looting.loot(now); t.answer(); t.answer();
    t.me.x = 101; t.frame();
    expect(t.view.windows).toHaveLength(1);
    expect(t.item).toBe(SWORD);
  });
  it('goes on with the next body when one never answers', () => {
    const t = setup();
    t.kill(99, [GOLD, 5]); t.kill(101, [SWORD]);
    t.calm(); t.looting.loot(now);
    t.asked.shift();
    t.frame(5100);
    t.answer();
    expect(t.item).toBe(SWORD);
  });
});

it('uses and drops in the order of the presses, each at the place the item has by then', () => {
  const t = setup();
  t.kill(101, [GOLD, 5], [GOLD, 3], [SWORD]);
  t.frame(400);
  t.looting.loot(now); t.answer();
  t.looting.take(now);
  t.looting.take(now, 'use'); // The second pile: it moves up as soon as the first is gone.
  expect(t.uses).toEqual([]);
  t.containers.removeItem(0, 0);
  expect(t.uses.map(({ index, item }) => [index, item.count])).toEqual([[0, 3]]);
  expect(t.item).toBe(GOLD); // Still there, for the next bite.
  t.looting.take(now, 'drop'); // Waits: the use may take the pile away, and then this place has the sword.
  expect(t.drops).toEqual([]);
  t.containers.updateItem(0, 0, { id: GOLD, count: 2 }); // One of the three was used.
  expect([t.drops.map(({ index, item }) => [index, item.count]), t.item]).toEqual([[[0, 2]], SWORD]);
  t.looting.take(now, 'use'); // A sword has no use.
  t.containers.removeItem(0, 0);
  expect([t.uses.length, t.moves.length, t.drops.length, t.notices]).toEqual([1, 1, 1, []]);
});

it('eats one after the other, each press after the answer to the last one', () => {
  const t = setup();
  t.kill(101, [GOLD, 3], [SWORD]);
  t.frame(400);
  t.looting.loot(now); t.answer();
  for (let i = 0; i < 3; i++) t.looting.take(now, 'use');
  expect(t.uses).toHaveLength(1);
  t.containers.updateItem(0, 0, { id: GOLD, count: 2 });
  t.containers.updateItem(0, 0, { id: GOLD, count: 1 });
  expect(t.uses.map(({ index, item }) => [index, item.count])).toEqual([[0, 3], [0, 2], [0, 1]]);
  t.containers.removeItem(0, 0);
  expect([t.item, t.notices]).toEqual([SWORD, []]);
});

it('forgets what waited behind a use that changes nothing, and takes new presses after a second', () => {
  const t = setup();
  t.kill(101, [GOLD, 1], [SWORD]);
  t.frame(400);
  t.looting.loot(now); t.answer();
  t.looting.take(now, 'use'); t.looting.take(now, 'drop');
  t.frame(1100);
  expect([t.drops.length, t.notices, t.item]).toEqual([0, [], GOLD]);
  t.looting.take(now, 'drop');
  expect(t.drops.map(({ index }) => index)).toEqual([0]);
});

it('never drops the second of two like items when the first was used on a slow connection', () => {
  const t = setup();
  t.kill(101, [GOLD, 1], [GOLD, 1], [SWORD]);
  t.frame(400);
  t.looting.loot(now); t.frame(900); t.answer(); // The server takes almost a second.
  t.looting.take(now, 'use');
  t.frame(1200); // More than the usual second, and the answer is still on its way.
  t.looting.take(now, 'drop');
  expect(t.drops).toEqual([]);
  t.containers.removeItem(0, 0); // The first one is used up: the drop was meant for it.
  expect([t.uses.length, t.drops.length, t.item]).toEqual([1, 0, GOLD]);
});

it('uses and drops nothing that still waits when a fight begins', () => {
  const t = setup();
  t.kill(101, [GOLD, 5], [GOLD, 3], [GOLD, 2]);
  t.frame(400);
  t.looting.loot(now); t.answer();
  t.looting.take(now); t.looting.take(now, 'use'); t.looting.take(now, 'drop');
  t.fight(true); t.frame();
  t.containers.removeItem(0, 0); t.frame(2000);
  expect([t.moves.length, t.uses.length, t.drops.length]).toEqual([1, 0, 0]);
});

it('drops nothing when the answer to a take comes just as a fight begins', () => {
  const t = setup();
  t.kill(101, [GOLD, 3], [MEAT, 1]);
  t.calm();
  t.looting.loot(now); t.answer();
  t.looting.take(now); t.looting.take(now, 'drop');
  t.danger(true); // No frame has seen it yet.
  t.moved();
  expect([t.moves.length, t.drops.length]).toEqual([0, 0]);
});

it('leaves the selection where the player moved it when a use changes nothing', () => {
  const t = setup();
  t.kill(101, [MEAT, 1], [SWORD]);
  t.calm();
  t.looting.loot(now); t.answer();
  t.looting.take(now, 'use');
  t.looting.move(Direction.East, now);
  expect(t.item).toBe(SWORD);
  t.frame(3000);
  expect(t.item).toBe(SWORD);
});

it('asks of the buttons what the table of all controls says, in a fight too', () => {
  const t = setup();
  const says = (...now: string[]) => expect(t.frame(), now.join(' + ')).toEqual(lootPadIn(new Set(now)));
  t.kill(101, [GOLD, 5], [SWORD]);
  t.frame(400);
  says('kill');
  t.looting.loot(now); t.answer();
  says('items', 'kill');
  t.fight(true);
  says('bodies', 'fight', 'kill'); // At once: the buttons are hotkeys again.
  t.looting.move(Direction.East, now);
  says('items', 'fight', 'kill');
  t.frame(2600);
  says('bodies', 'fight', 'kill');
});
