// @vitest-environment happy-dom

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLUSH_MS, bindMinimap } from '../lib/jamera/minimapBinding';
import { DatAttr, type ThingType } from '../lib/dat';
import { ExploredMap, bindMapStorage, chunkKey } from '../lib/exploredMap';
import type { GameWorld } from '../lib/GameWorld';

const ground = { id: 1, attrs: new Map([[DatAttr.MinimapColor, 24]]) } as unknown as ThingType;
const datIndex = new Map([[1, ground]]);

function makeWorld() {
  const tile = { items: [{ id: 1 }] };
  const world = {
    playerX: 10, playerY: 20, playerZ: 7, playerCreatureId: 1,
    knownTiles: () => [], getTile: () => tile,
  } as unknown as GameWorld;
  return world;
}

/** A database where every request succeeds empty and every transaction completes; counts write transactions. */
function stubIndexedDb() {
  const writes = vi.fn();
  const db = {
    transaction: (_store: string, mode?: string) => {
      if (mode === 'readwrite') writes();
      const tx: Record<string, unknown> = { error: null };
      const request = () => {
        const req: Record<string, unknown> = { result: 0 };
        queueMicrotask(() => (req.onsuccess as (() => void) | undefined)?.());
        return req;
      };
      tx.objectStore = () => ({ get: request, count: request, put: request, delete: request });
      setTimeout(() => (tx.oncomplete as (() => void) | undefined)?.(), 0);
      return tx;
    },
    close: vi.fn(),
  };
  const open = vi.fn(() => {
    const req: Record<string, unknown> = { result: { ...db, createObjectStore: vi.fn() } };
    queueMicrotask(() => (req.onsuccess as () => void)?.());
    return req;
  });
  vi.stubGlobal('indexedDB', { open });
  return { open, writes };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

describe('explored map storage', () => {
  it('never touches IndexedDB without a world key', async () => {
    const { open } = stubIndexedDb();
    const binding = bindMinimap(makeWorld(), () => datIndex);
    await vi.advanceTimersByTimeAsync(5000);
    binding.destroy();
    expect(open).not.toHaveBeenCalled();
  });

  it('keeps working when IndexedDB is missing or refuses to open', async () => {
    vi.stubGlobal('indexedDB', undefined);
    let binding = bindMinimap(makeWorld(), () => datIndex, document.body, 'w');
    await vi.advanceTimersByTimeAsync(2000);
    expect(() => binding.destroy()).not.toThrow();
    vi.stubGlobal('indexedDB', { open: () => { throw new Error('SecurityError'); } });
    binding = bindMinimap(makeWorld(), () => datIndex, document.body, 'w');
    await vi.advanceTimersByTimeAsync(2000);
    expect(() => binding.destroy()).not.toThrow();
  });

  it('writes at most once per flush interval while playing', async () => {
    const { writes } = stubIndexedDb();
    const world = makeWorld();
    const binding = bindMinimap(world, () => datIndex, document.body, 'w');
    for (let t = 0; t < 3 * FLUSH_MS; t += 400) {
      (world as unknown as { playerX: number }).playerX += 1; // new tiles every tick
      await vi.advanceTimersByTimeAsync(400);
    }
    expect(writes.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(writes.mock.calls.length).toBeLessThanOrEqual(8); // Colours and walkability each at most once an interval.
    binding.destroy();
  });

  // A reload right after "Clear map" drops anything still waiting on a promise.
  it('hands the delete to IndexedDB before forget() returns', async () => {
    const { writes } = stubIndexedDb();
    const binding = bindMinimap(makeWorld(), () => datIndex, document.body, 'w');
    await vi.advanceTimersByTimeAsync(400);
    const before = writes.mock.calls.length;
    binding.forget();
    expect(writes.mock.calls.length).toBe(before + 2); // Colours and walkability.
    binding.destroy();
  });
});

describe('explored map storage round trip', () => {
  it('repaints colours loaded from storage although no tile or position changed', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    const settle = () => new Promise(resolve => setTimeout(resolve, 20));

    const first = bindMinimap(makeWorld(), () => datIndex, document.body, 'w');
    await vi.advanceTimersByTimeAsync(400);
    await settle();
    first.destroy(); // flushes the captured viewport
    await settle();

    // Back in the same world: the server has not sent these tiles yet, and the player stands still.
    const world = { ...makeWorld(), getTile: () => undefined } as unknown as GameWorld;
    const second = bindMinimap(world, () => datIndex, document.body, 'w');
    const refresh = vi.spyOn(second.minimap, 'refresh');
    await vi.advanceTimersByTimeAsync(400);
    expect(refresh).toHaveBeenCalledTimes(1);
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(400);
      await settle();
      expect(refresh).toHaveBeenCalledTimes(2);
    });
    second.destroy();
  });

  it('keeps tiles recorded after a forget that overtakes a write in flight', async () => {
    vi.useRealTimers();
    const factory = new IDBFactory();
    vi.stubGlobal('indexedDB', factory);
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    const map = new ExploredMap();
    const storage = bindMapStorage('w', map);
    await storage.flush(); // waits for the database to open
    await new Promise<void>(resolve => {
      map.set(1, 1, 7, 5);
      const open = factory.open('otclient-explored-map');
      open.onsuccess = () => {
        const prototype = Object.getPrototypeOf(open.result) as IDBDatabase;
        open.result.close();
        const transaction = prototype.transaction;
        const spy = vi.spyOn(prototype, 'transaction').mockImplementation(function (this: IDBDatabase, ...args) {
          spy.mockRestore();
          queueMicrotask(() => {
            void storage.forget();
            map.set(2, 2, 7, 9);
            resolve();
          });
          return transaction.apply(this, args);
        });
        void storage.flush();
      };
    });
    await storage.flush();
    expect(map.get(2, 2, 7)).toBe(9);
    const reloaded = new ExploredMap();
    await bindMapStorage('w', reloaded).load(chunkKey(2, 2, 7));
    await vi.waitFor(() => expect(reloaded.get(2, 2, 7)).toBe(9));
    expect(reloaded.get(1, 1, 7)).toBeNull();
  });
});
