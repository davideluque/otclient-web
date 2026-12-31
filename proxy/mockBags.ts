import type { FrameWriter } from './mockWorld';

interface Item { id: number; count: number; inside?: Item[] }
type Send = (frame: FrameWriter) => void;

const BAG = 106, FOOD = 107, LOOSE = 113, STACK = 114;
/** The server ignores a use that follows another one sooner than this (TFS `timeBetweenActions`). */
const USE_COOLDOWN_MS = 200;

/**
 * What the player wears, carries and has on the floor, for the inventory
 * screen's browser test. Moves follow the server's rules: a new item goes to
 * the front of a container, equal stacks merge, a bag takes what is put on it.
 * Using a bag that is open closes its window instead (TFS `Actions::internalUseItem`),
 * and a use inside the cooldown of the one before gets no answer at all.
 * `sendsStack`: the server names the stack position of a thing it adds to a tile (8.60).
 */
export function mockBags(send: Send, frame: () => FrameWriter, player: () => { x: number; y: number; z: number }, sendsStack = false, fixture: 'inventory' | 'sorting' | 'field' = 'inventory') {
  const nested: Item[] = [{ id: LOOSE, count: 1 }];
  const inner: Item[] = [];
  const body: Item[] = [];
  const floor: Item[] = [], under: Item[] = [];
  const field = (list: Item[]) => list === floor || list === under;
  const capacity = (list: Item[]) => field(list) || list === body || list === nested && fixture !== 'sorting' ? 30 : fixture === 'inventory' ? 8 : 20;
  const pack: Item[] = [{ id: STACK, count: 40 }, { id: FOOD, count: 1 }, { id: BAG, count: 1, inside: nested }];
  if (fixture === 'field') {
    for (const list of [nested, body]) while (list.length < 29) list.push({ id: LOOSE, count: 1 });
    pack.push({ id: 118, count: 1, inside: body });
  } else if (fixture === 'sorting') {
    pack[0].count = 87;
    nested.push({ id: BAG, count: 1, inside: inner });
  }
  const worn = new Map<number, Item>([[3, { id: BAG, count: 1, inside: pack }]]);
  const windows = new Map<number, Item[]>();
  let usedAt = -Infinity;
  const start = { ...player() };
  // The field fixture lies straight ahead of the player.
  const tile = fixture === 'field' ? { ...start, y: start.y + 1 } : { ...start, x: start.x + 1 };
  const write = (w: FrameWriter, item: Item) => { w.u16(item.id); if (item.id === STACK) w.u8(item.count); return w; };
  const each = (list: Item[], run: (id: number) => void) => { for (const [id, open] of windows) if (open === list) run(id); };

  function show(id: number, list: Item[], name: string): void {
    windows.set(id, list);
    const items = field(list) ? list.slice(0, 30) : list;
    const w = frame().u8(0x6e).u8(id).u16(list === body ? 118 : BAG).str(name).u8(capacity(list)).u8(Number(list !== pack && !field(list))).u8(items.length);
    for (const item of items) write(w, item);
    send(w);
  }
  const nameOf = (list: Item[]) => field(list) ? 'Browse Field' : list === pack ? 'backpack' : list === body ? 'Dead rat'
    : list === inner ? 'inner bag' : fixture === 'field' ? 'Depot' : 'bag';
  function insert(list: Item[], item: Item): void {
    list.unshift(item);
    each(list, id => send(write(frame().u8(0x70).u8(id), item)));
  }
  function wear(slot: number): void {
    const item = worn.get(slot);
    send(item ? write(frame().u8(0x78).u8(slot), item) : frame().u8(0x79).u8(slot));
  }
  function dropOn(item: Item, list = floor): void {
    insert(list, item);
    const at = list === under ? start : tile;
    const w = frame().u8(0x6a).pos(at.x, at.y, at.z);
    send(write(sendsStack ? w.u8(list === under ? 2 : 1) : w, item));
  }
  /** The list and index (or worn slot) an address names. */
  function find(x: number, y: number, z: number, stack: number) {
    if (x === start.x && y === start.y) return { list: under, index: stack - 2 }; // The player stands above the pile.
    if (x !== 0xffff) return x === tile.x && y === tile.y ? { list: floor, index: stack - 1 } : null;
    if (y & 0x40) { const list = windows.get(y & 0x0f); return list ? { list, index: z } : null; }
    return { slot: y };
  }
  wear(3);
  dropOn({ id: LOOSE, count: 1 });

  return {
    /** The character stayed in the game while the connection was gone: a new one hears what is worn and still open (8.60 with openPlayerContainers). */
    again(to: Send): void {
      send = to;
      for (const slot of worn.keys()) wear(slot);
      for (const item of [...floor].reverse()) send(write(frame().u8(0x6a).pos(tile.x, tile.y, tile.z), item));
      for (const [id, list] of windows) show(id, list, nameOf(list));
    },
    browse(x: number, y: number, z: number): void {
      const list = x === tile.x && y === tile.y ? floor : x === start.x && y === start.y ? under : null;
      if (!list || z !== start.z) return;
      const id = 7 + (x % 3) * 3 + y % 3;
      if (windows.get(id) === list) this.close(id);
      else show(id, list, nameOf(list));
    },
    use(p: Buffer): void {
      const at = find(p.readUInt16LE(1), p.readUInt16LE(3), p[5], p[8]);
      const item = at && ('slot' in at ? worn.get(at.slot!) : at.list![at.index!]);
      if (!item || item.id !== p.readUInt16LE(6)) return;
      if (performance.now() - usedAt < USE_COOLDOWN_MS) return;
      usedAt = performance.now();
      const openIn = item.inside && [...windows].find(([, list]) => list === item.inside)?.[0];
      if (openIn !== undefined) this.close(openIn);
      else if (item.inside) show(p[9], item.inside, nameOf(item.inside));
      else if (item.id === FOOD && at && 'list' in at) {
        at.list!.splice(at.index!, 1);
        each(at.list!, id => send(frame().u8(0x72).u8(id).u8(at.index!)));
      }
    },
    up(id: number): void {
      if (windows.get(id) === inner) show(id, nested, 'bag');
      else if (windows.get(id) === nested || windows.get(id) === body) show(id, pack, 'backpack');
    },
    close(id: number): void { windows.delete(id); send(frame().u8(0x6f).u8(id)); },
    move(p: Buffer): void {
      const from = find(p.readUInt16LE(1), p.readUInt16LE(3), p[5], p[8]);
      const to = find(p.readUInt16LE(9), p.readUInt16LE(11), p[13], 1);
      const count = p[14];
      const item = from && ('slot' in from ? worn.get(from.slot!) : from.list![from.index!]);
      if (!from || !to || !item || item.id !== p.readUInt16LE(6) || count < 1 || count > item.count) return;
      const target = 'slot' in to ? worn.get(to.slot!) : to.list![to.index!];
      const into = target?.inside ?? ('list' in to ? to.list! : null);
      const merge = into !== floor && into !== under && target && target !== item && target.id === STACK && item.id === STACK && target.count + count <= 100 ? target : null;
      if (target === item || item.inside && into === item.inside || into && into.length >= capacity(into) && !merge || !into && target && !merge) {
        send(frame().u8(0xb4).u8(0x17).str('There is not enough room.'));
        return;
      }
      // Take it away.
      const moved: Item = count < item.count ? { ...item, count } : item;
      if (count < item.count) item.count -= count;
      if ('slot' in from) { if (moved === item) worn.delete(from.slot!); wear(from.slot!); }
      else if (from.list === floor || from.list === under) {
        const here = from.list === under ? start : tile, at = from.index! + (from.list === under ? 2 : 1);
        if (moved === item) from.list.splice(from.index!, 1);
        each(from.list, id => send(moved === item ? frame().u8(0x72).u8(id).u8(from.index!) : write(frame().u8(0x71).u8(id).u8(from.index!), item)));
        send(moved === item ? frame().u8(0x6c).pos(here.x, here.y, here.z).u8(at) : write(frame().u8(0x6b).pos(here.x, here.y, here.z).u8(at), item));
      } else {
        const { list, index } = from as { list: Item[]; index: number };
        if (moved === item) list.splice(index, 1);
        each(list, id => send(moved === item ? frame().u8(0x72).u8(id).u8(index) : write(frame().u8(0x71).u8(id).u8(index), item)));
      }
      // Put it down.
      if (merge && 'list' in to) {
        merge.count += count;
        const list = to.list!;
        each(list, id => send(write(frame().u8(0x71).u8(id).u8(list.indexOf(merge)), merge)));
      } else if (into === floor || into === under) dropOn(moved, into);
      else if (into) insert(into, moved);
      else if ('slot' in to) { worn.set(to.slot!, moved); wear(to.slot!); }
    },
  };
}
