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
function play(seed: number) {
  const protocol = new GameProtocol(), dispatcher = new PacketDispatcher(), random = numbers(seed);
  const body = [40, 41, 42, 43, 44, 45], pack = [50, 51, 52], floor: number[] = [], wrong: string[] = [];
  let packets = 0;
  const later = (run: () => void) => { setTimeout(run, DELAY_MS); };
  const tell = (...bytes: number[]) => later(() => dispatcher.dispatch(new InputPacket(new Uint8Array(bytes).buffer)));
  const client = {
    getProtocol: () => protocol, getDispatcher: () => dispatcher,
    send: (packet: OutputPacket) => {
      const p = [...packet.toUint8Array()];
      if (p[0] !== 0x78) throw new Error('only moves here');
      packets++;
      later(() => {
        const window = p[3] & 0x0f, slot = p[5], list = window ? pack : body, amount = p[14], there = list[slot];
        if (there !== amount) { wrong.push(`${amount} meant, ${there} in place ${slot} of window ${window}`); return; }
        list.splice(slot, 1);
        tell(0x72, window, slot);
        if (p[9] === 0xff) { pack.unshift(amount); tell(0x70, 1, GOLD & 255, GOLD >> 8, amount); } else floor.push(amount);
      });
    },
  } as unknown as GameClient;
  const { manager } = bindContainers(client, document.body, { isBody: id => id === BODY, playerPosition: () => ({ x: 1, y: 2, z: 7 }) });
  manager.open({ containerId: 0, containerItemId: BODY, name: 'Dead Rat', capacity: 20, hasParent: false, items: body.map(count => ({ id: GOLD, count })) });
  manager.open({ containerId: 1, containerItemId: BAG, name: 'Bag', capacity: 20, hasParent: false, items: pack.map(count => ({ id: GOLD, count })) });
  const at = { bubbles: true, pointerType: 'touch', pointerId: 5, isPrimary: true, clientX: 10, clientY: 10 };
  const tap = (window: number) => {
    const cells = document.querySelectorAll<HTMLElement>(`[data-container-id="${window}"] .cell.filled`);
    const place = Math.floor(random() * cells.length);
    cells[place]?.dispatchEvent(new PointerEvent('pointerdown', at));
    vi.advanceTimersByTime(30);
    // The finger lifts from what is drawn there by then.
    document.querySelectorAll(`[data-container-id="${window}"] .cell.filled`)[place]?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  };
  for (let i = 0; i < 40; i++) {
    if (random() < 0.7) tap(0);
    else {
      tap(1);
      [...document.querySelectorAll('button')].find(button => button.textContent === 'Drop')?.click();
    }
    vi.advanceTimersByTime(random() * 120);
  }
  vi.advanceTimersByTime(30_000);
  const seen = (id: number) => manager.get(id)!.items.map(item => item.count);
  return { wrong, packets, body, pack, floor, seen };
}

it('moves what was meant, once, with quick taps and 150 ms each way', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const { wrong, packets, body, pack, floor, seen } = play(seed);
    expect(wrong, `seed ${seed}`).toEqual([]);
    expect(packets).toBeGreaterThan(5);
    expect([...body, ...pack, ...floor].sort()).toEqual([40, 41, 42, 43, 44, 45, 50, 51, 52]);
    expect([seen(0), seen(1)]).toEqual([body, pack]);
    document.body.replaceChildren();
  }
});
