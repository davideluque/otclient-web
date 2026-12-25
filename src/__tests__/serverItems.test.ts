import { afterEach, expect, it, vi } from 'vitest';
import { DatAttr, type DatFile } from '../lib/dat';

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
