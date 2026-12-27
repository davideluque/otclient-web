import { afterEach, expect, it, vi } from 'vitest';
import { DatAttr, type DatFile } from '../lib/dat';
import { itemPattern } from '../lib/itemPattern';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

async function itemsOn(profile: string): Promise<DatFile['items']> {
  vi.stubEnv('VITE_CLIENT_VERSION', profile);
  vi.resetModules();
  const { withServerItems } = await import('../lib/serverItems');
  return withServerItems({ items: [51380, 100, 53162].map(id => ({ id, attrs: new Map() })) } as unknown as DatFile).items;
}

it('on Canary the painted arrow is a pile, and an item the set only counts past is unknown', async () => {
  const items = await itemsOn('860-canary');
  expect(items.map(item => [item.id, item.attrs.has(DatAttr.Stackable)])).toEqual([[51380, true], [100, false]]);
});

it('other profiles take the asset set as it is', async () => {
  const items = await itemsOn('860');
  expect(items.map(item => [item.id, item.attrs.has(DatAttr.Stackable)])).toEqual([[51380, false], [100, false], [53162, false]]);
});

const NONE = 0, BLUE = 1, RED = 2, BROWN = 3, GREEN = 4, YELLOW = 5, WHITE = 6, PURPLE = 7, BLACK = 8, DARK = 9, CANDY = 10;
/** The server's own list of fluids and their colours. */
const FLUIDS = [
  ['none', NONE], ['water', BLUE], ['wine', PURPLE], ['beer', BROWN], ['mud', BROWN], ['blood', RED], ['slime', GREEN], ['oil', BROWN],
  ['urine', YELLOW], ['milk', WHITE], ['mana', PURPLE], ['life', RED], ['lemonade', YELLOW], ['rum', BROWN], ['fruit juice', YELLOW],
  ['coconut milk', WHITE], ['mead', BROWN], ['tea', BROWN], ['ink', BLACK], ['candy', CANDY], ['chocolate', DARK],
] as const;

it.each(['860', '860-canary', '760', '761'])('draws every fluid in its colour, in pools and in vials, on %s', async profile => {
  vi.stubEnv('VITE_CLIENT_VERSION', profile);
  const { withServerItems } = await import('../lib/serverItems');
  const items = [DatAttr.Splash, DatAttr.FluidContainer].map((attr, id) => ({ id, attrs: new Map([[attr, true]]) }));
  const old = profile === '760' || profile === '761'; // There the number is the colour itself.
  for (const thing of withServerItems({ items } as unknown as DatFile).items) {
    expect(FLUIDS.map(([name], number) => [name, itemPattern(thing, number)])).toEqual(FLUIDS.map(([name, colour], number) => [name, old ? number % 8 : colour]));
    expect(itemPattern(thing, 255)).toBe(old ? 7 : NONE);
    expect(itemPattern(thing)).toBeUndefined();
  }
});

it('beds can be used on Canary only, and have a name', async () => {
  const usesOn = async (profile: string) => {
    vi.stubEnv('VITE_CLIENT_VERSION', profile);
    vi.resetModules();
    const { withServerUses } = await import('../lib/serverItems');
    return withServerUses({ useableIds: new Set([5]), itemNames: new Map([[5, 'lever']]) });
  };
  const canary = await usesOn('860-canary');
  expect([5, 693, 694, 2510].map(id => canary.useableIds.has(id))).toEqual([true, false, true, true]);
  expect([canary.itemNames.get(5), canary.itemNames.get(694)]).toEqual(['lever', 'bed']);
  expect((await usesOn('860')).useableIds.has(694)).toBe(false);
});
