// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindContainers } from '../lib/jamera/containerBinding';
import { DatAttr, ThingCategory, type DatFile } from '../lib/dat';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import { InputPacket } from '../lib/net/common/InputPacket';
import { resetItemWireFlags, setItemWireFlags } from '../lib/net/common/itemFlags';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';

const BODY = 100, BAG = 200, GOLD = 302, DELAY_MS = 150;
const attrs = (id: number) => new Map(id === GOLD ? [[DatAttr.Stackable, true]] : []);

beforeEach(() => {
  vi.useFakeTimers();
  setItemWireFlags({ items: [BODY, BAG, GOLD].map(id => ({ id, category: ThingCategory.Item, attrs: attrs(id) })) } as unknown as DatFile);
});
afterEach(() => { vi.useRealTimers(); resetItemWireFlags(); document.body.replaceChildren(); });

/** Always the same "random" numbers. */
function numbers(seed: number): () => number {
  return () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
}

/**
 * Piles of the same gold, each of another size: the server knows a wrong one only by its size. It moves what lies in the place
 * that it is told, and says so in two packets, like a real one: first what left, then what came.
 */
function start(random = () => 0, eats = false, again = false) {
  const protocol = new GameProtocol(), dispatcher = new PacketDispatcher(), onLost = vi.fn(), used: number[] = [];
  const body = [40, 41, 42, 43, 44, 45], pack = [50, 51, 52], floor: number[] = [], wrong: string[] = [];
  let packets = 0, bodyOpen = true;
  const later = (run: () => void) => { setTimeout(run, DELAY_MS); };
  const tell = (...bytes: number[]) => later(() => dispatcher.dispatch(new InputPacket(new Uint8Array(bytes).buffer)));
  /** Some servers (Canary) describe both windows once more after every move, in the same message. */
  const windows = () => !again ? [] : [[1, BAG, 'Bag', pack], [0, BODY, 'Dead Rat', body]].flatMap(([id, item, name, piles]) => id === 0 && !bodyOpen ? [] : [
    0x6e, id as number, item as number & 255, item as number >> 8, (name as string).length, 0, ...Buffer.from(name as string), 20, id ? 0 : 1, (piles as number[]).length,
    ...(piles as number[]).flatMap(count => [GOLD & 255, GOLD >> 8, count])]);
  const client = {
    getProtocol: () => protocol, getDispatcher: () => dispatcher,
    send: (packet: OutputPacket) => {
      const p = [...packet.toUint8Array()];
      if (![0x78, 0x82, 0x87, 0x88].includes(p[0])) throw new Error('unknown here');
      packets++;
      later(() => {
        if (p[0] === 0x87) { bodyOpen = false; tell(0x6f, p[1]); return; }
        // Up from the body: another bag comes under its number, with one pile in it.
        if (p[0] === 0x88) { bodyOpen = false; tell(0x6e, p[1], BAG & 255, BAG >> 8, 1, 0, 65, 20, 0, 1, GOLD & 255, GOLD >> 8, 99); return; }
        if (!(p[3] & 0x0f) && !bodyOpen) { wrong.push('something from the body that is closed'); return; }
        if (p[0] === 0x82) {
          used.push((p[3] & 0x0f ? pack : body)[p[5]]);
          if (eats) { pack.splice(p[5], 1); tell(0x72, 1, p[5]); }
          return;
        }
        const window = p[3] & 0x0f, slot = p[5], list = window ? pack : body, amount = p[14], there = list[slot];
        if (there !== amount) { wrong.push(`${amount} meant, ${there} in place ${slot} of window ${window}`); return; }
        list.splice(slot, 1);
        const inBag = p[9] === 0xff;
        if (inBag) pack.unshift(amount); else floor.push(amount);
        tell(0x72, window, slot, ...inBag ? [0x70, 1, GOLD & 255, GOLD >> 8, amount] : [], ...windows());
      });
    },
  } as unknown as GameClient;
  const { manager, noteUse } = bindContainers(client, document.body, { isBody: id => id === BODY, playerPosition: () => ({ x: 1, y: 2, z: 7 }), onLost, useVerb: () => 'Use' });
  manager.open({ containerId: 0, containerItemId: BODY, name: 'Dead Rat', capacity: 20, hasParent: true, items: body.map(count => ({ id: GOLD, count })) });
  manager.open({ containerId: 1, containerItemId: BAG, name: 'Bag', capacity: 20, hasParent: false, items: pack.map(count => ({ id: GOLD, count })) });
  const at = { bubbles: true, pointerType: 'touch', pointerId: 5, isPrimary: true, clientX: 10, clientY: 10 };
  const press = (el: Element | null | undefined) => {
    if (!el) throw new Error('nothing to press');
    el.dispatchEvent(new PointerEvent('pointerdown', at));
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  };
  /** Opens the menu of the pile of this size in the bag, and chooses in it. */
  const choose = (size: number, label: string) => {
    press(document.querySelectorAll('[data-container-id="1"] .cell.filled')[manager.get(1)!.items.findIndex(item => item.count === size)]);
    press([...document.querySelectorAll('button')].find(button => button.textContent === label));
  };
  /** The right button, from the press to the release. */
  const rightClick = (window: number, size: number, ms = 60) => {
    const place = manager.get(window)!.items.findIndex(item => item.count === size), mouse = { ...at, pointerType: 'mouse', button: 2 };
    const cell = () => document.querySelectorAll(`[data-container-id="${window}"] .cell.filled`)[place];
    cell().dispatchEvent(new PointerEvent('pointerdown', { ...mouse, buttons: 2 }));
    vi.advanceTimersByTime(ms);
    cell().dispatchEvent(new MouseEvent('mouseup', mouse));
  };
  const tap = (window: number) => {
    const cells = document.querySelectorAll<HTMLElement>(`[data-container-id="${window}"] .cell.filled`);
    const place = Math.floor(random() * cells.length);
    cells[place]?.dispatchEvent(new PointerEvent('pointerdown', at));
    vi.advanceTimersByTime(30);
    // The finger lifts from what is drawn there by then.
    document.querySelectorAll(`[data-container-id="${window}"] .cell.filled`)[place]?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  };
  const menu = () => [...document.querySelectorAll('.action-sheet button')].map(button => button.textContent);
  const seen = (id: number) => manager.get(id)!.items.map(item => item.count);
  return { noteUse, wrong, body, pack, floor, used, onLost, tap, rightClick, press, choose, menu, manager, seen, packets: () => packets };
}

function play(seed: number, again: boolean) {
  const random = numbers(seed), game = start(random, false, again), { tap } = game;
  for (let i = 0; i < 40; i++) {
    if (random() < 0.7) tap(0);
    else {
      tap(1);
      [...document.querySelectorAll('button')].find(button => button.textContent === 'Drop')?.click();
    }
    vi.advanceTimersByTime(random() * 120);
  }
  vi.advanceTimersByTime(30_000);
  return { ...game, packets: game.packets() };
}

it.each([false, true])('moves what was meant, once, with quick taps and 150 ms each way (windows described again: %s)', again => {
  for (let seed = 1; seed <= 25; seed++) {
    const { wrong, packets, body, pack, floor, seen, onLost } = play(seed, again);
    expect(onLost, `seed ${seed}`).not.toHaveBeenCalled();
    expect(wrong, `seed ${seed}`).toEqual([]);
    expect(packets).toBeGreaterThan(5);
    expect([...body, ...pack, ...floor].sort()).toEqual([40, 41, 42, 43, 44, 45, 50, 51, 52]);
    expect([seen(0), seen(1)]).toEqual([body, pack]);
    document.body.replaceChildren();
  }
});

it.each(['Close', 'Up'])('drops the pile that was meant, or none, when the body goes away meanwhile (%s)', how => {
  for (const wait of [0, 100, 200, 310]) {
    const { wrong, floor, body, pack, tap, press, choose, onLost } = start();
    tap(0);
    choose(51, 'Drop');
    vi.advanceTimersByTime(wait);
    press(document.querySelector(`[data-container-id="0"] [aria-label="${how}"]`));
    vi.advanceTimersByTime(20_000);
    expect({ wait, wrong, floor, body, pack }).toEqual({ wait, wrong: [], floor: [51], body: [41, 42, 43, 44, 45], pack: [40, 50, 52] });
    expect(onLost).not.toHaveBeenCalled();
    document.body.replaceChildren();
  }
});

it('uses the pile that was meant: at once, after the move under way, or not at all when it is gone', () => {
  const { used, packets, tap, choose, onLost } = start();
  choose(51, 'Use');
  expect(packets()).toBe(1);
  vi.advanceTimersByTime(1000);
  tap(0); // It comes first in the bag, and the others move on.
  choose(51, 'Use');
  expect(packets()).toBe(2);
  vi.advanceTimersByTime(1000);
  expect(used).toEqual([51, 51]);
  choose(51, 'Drop');
  choose(51, 'Use');
  vi.advanceTimersByTime(1000);
  expect(used).toEqual([51, 51]);
  expect(onLost).toHaveBeenCalledOnce();
});

it('a move right after a use waits until the use has emptied its pile', () => {
  const game = start(undefined, true);
  game.choose(50, 'Use');
  game.choose(51, 'Drop');
  vi.advanceTimersByTime(2 * DELAY_MS + 30);
  expect(game.packets()).toBe(2); // As soon as the answer to the use is there.
  vi.advanceTimersByTime(3000);
  expect([game.used, game.wrong, game.floor, game.pack]).toEqual([[50], [], [51], [52]]);
});

it('a move after a use that changes nothing waits half a second, and a second use does not wait', () => {
  const game = start();
  game.choose(50, 'Use');
  game.choose(50, 'Use');
  expect(game.packets()).toBe(2);
  game.choose(51, 'Drop');
  vi.advanceTimersByTime(400);
  expect(game.packets()).toBe(2);
  vi.advanceTimersByTime(3000);
  expect([game.wrong, game.floor]).toEqual([[], [51]]);
});

it('a move waits in the same way after a rune or a tool was used on something', () => {
  const game = start();
  game.noteUse();
  game.choose(51, 'Drop');
  vi.advanceTimersByTime(400);
  expect(game.packets()).toBe(0);
  vi.advanceTimersByTime(3000);
  expect(game.floor).toEqual([51]);
});

it.each([false, true])('a menu stays open while something else moves, and does what it says to its own pile (%s)', again => {
  const game = start(undefined, false, again);
  game.choose(50, 'Drop');
  game.press(document.querySelectorAll('[data-container-id="1"] .cell.filled')[1]); // 51, which moves up now.
  vi.advanceTimersByTime(1000);
  expect(game.seen(1)).toEqual([51, 52]);
  expect(game.menu()).toContain('Drop');
  game.press([...document.querySelectorAll('button')].find(button => button.textContent === 'Drop'));
  vi.advanceTimersByTime(1000);
  expect([game.floor, game.wrong, game.seen(1)]).toEqual([[50, 51], [], [52]]);
});

it('a menu closes when its own pile changes or leaves, when its bag closes, or when another bag gets its name', () => {
  for (const change of [
    (game: ReturnType<typeof start>) => game.manager.updateItem(1, 1, { id: GOLD, count: 7 }),
    (game: ReturnType<typeof start>) => game.manager.removeItem(1, 1),
    (game: ReturnType<typeof start>) => game.manager.close(1),
    (game: ReturnType<typeof start>) => game.manager.open({ containerId: 2, containerItemId: BAG, name: 'Bag', capacity: 20, hasParent: false, items: [] }),
  ]) {
    const game = start();
    game.press(document.querySelectorAll('[data-container-id="1"] .cell.filled')[1]);
    expect(game.menu()).toContain('Drop');
    change(game);
    expect(game.menu()).toEqual([]);
    document.body.replaceChildren();
  }
});

it('a window has the same things only when it is described again after a change, and nothing in it is new', () => {
  const { manager } = start(), window = { containerId: 1, containerItemId: BAG, name: 'Bag', capacity: 20, hasParent: false, items: [50, 51, 52].map(count => ({ id: GOLD, count })) };
  const before = manager.get(1)!, first = before.items[0];
  manager.open(window, true);
  expect([manager.get(1) === before, manager.get(1)!.items[0] === first]).toEqual([true, true]);
  manager.open(window); // Another bag that looks the same.
  expect([manager.get(1) === before, manager.get(1)!.items[0] === first]).toEqual([false, false]);
  const again = manager.get(1)!.items[1];
  manager.open({ ...window, items: [{ id: GOLD, count: 50 }, { id: GOLD, count: 1 }, { id: GOLD, count: 52 }] }, true);
  expect(manager.get(1)!.items[1]).not.toBe(again);
});

it('another bag that was asked for is never taken for the one before, however often and whatever comes with it', () => {
  const { manager } = start(), window = { containerId: 1, containerItemId: BAG, name: 'Bag', capacity: 20, hasParent: true, items: [{ id: GOLD, count: 50 }] };
  manager.open(window);
  const isNew = (again: boolean) => { const before = manager.get(1)!.items[0]; manager.open(structuredClone(window), again); return manager.get(1)!.items[0] !== before; };
  manager.awaitOther(1); manager.awaitOther(1); // Up, twice.
  expect([isNew(true), isNew(false), isNew(true), isNew(false), isNew(true)]).toEqual([true, true, true, true, false]);
  manager.awaitOther(1); // Refused: no answer comes.
  vi.advanceTimersByTime(16_000);
  expect(isNew(true)).toBe(false);
});

it('uses with the right button what was meant, right after a quick take from the same body or into the same bag', () => {
  for (const [window, size] of [[0, 43], [1, 51]]) for (const wait of [0, 100, 200, 400]) {
    const { used, wrong, tap, rightClick, onLost } = start();
    tap(0); tap(0); // The second one is on its way already, or lies there by now.
    vi.advanceTimersByTime(wait);
    rightClick(window, size);
    vi.advanceTimersByTime(3000);
    expect({ window, wait, used, wrong }).toEqual({ window, wait, used: [size], wrong: [] });
    expect(onLost).not.toHaveBeenCalled();
    document.body.replaceChildren();
  }
});
