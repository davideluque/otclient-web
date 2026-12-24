import { afterEach, expect, it, vi } from 'vitest';
import { DatAttr, type DatFile } from '../lib/dat';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

it.each([['860-canary', true], ['860', false]])('on %s the painted arrow is a pile: %s', async (profile, pile) => {
  vi.stubEnv('VITE_CLIENT_VERSION', profile);
  vi.resetModules();
  const { withServerPiles } = await import('../lib/serverPiles');
  const dat = withServerPiles({ items: [{ id: 51380, attrs: new Map() }, { id: 100, attrs: new Map() }] } as unknown as DatFile);
  expect(dat.items.map(item => item.attrs.has(DatAttr.Stackable))).toEqual([pile, false]);
});
