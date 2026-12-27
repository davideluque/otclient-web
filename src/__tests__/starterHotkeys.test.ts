// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => { localStorage.clear(); vi.resetModules(); });
async function on(version: string) {
  vi.stubEnv('VITE_CLIENT_VERSION', version);
  return import('../lib/gamepad/bindings');
}

it('gives a beginner the two spells it can cast: ✕ heals, □ is the fire wave (#909)', async () => {
  const { starterBindings } = await on('860-canary');
  const words = starterBindings()!;
  expect(words.slice(0, 6)).toEqual(['exura dis', '', 'exevo dis flam hur', '', '', '']);
  expect(words.slice(6, 12)).toEqual(['', '', '', '', 'action:minimap-in', 'action:minimap-out']); // #956
  expect(words.slice(12).every(word => word === '')).toBe(true);
  expect(words).toHaveLength(24);
});

it('leaves every slot a player already has as it is, also the empty ones (#956)', async () => {
  const { loadBindings, saveBindings } = await on('760');
  expect(loadBindings().slice(6, 12)).toEqual(['', '', '', '', 'action:minimap-in', 'action:minimap-out']);
  const own = Array.from({ length: 24 }, (_, i) => i === 10 ? 'exura' : '');
  saveBindings(own);
  expect(loadBindings()).toEqual(own);
});

it('has nothing for a server without such spells', async () => {
  const { starterBindings } = await on('760');
  expect(starterBindings()).toBeNull();
});

it('knows whether a character has hotkeys of its own', async () => {
  const { hasOwnBindings, saveBindings } = await on('860-canary');
  localStorage.setItem('jamera.controllerSpells', '[]'); // What the device had before counts for nobody.
  expect(hasOwnBindings('own:world/Ann')).toBe(false);
  saveBindings(['exura'], 'own:world/Ann');
  expect(hasOwnBindings('own:world/Ann')).toBe(true);
});
