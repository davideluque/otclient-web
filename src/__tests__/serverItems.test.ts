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
