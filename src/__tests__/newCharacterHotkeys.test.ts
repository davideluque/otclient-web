// @vitest-environment happy-dom
// The hotkeys a character begins with, and the hint when it can have better ones (#909).
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { mountController } from '../lib/gamepad/runtime';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import type { HotkeyOwner } from '../lib/gamepad/hotkeyOwner';

const PRESETS = 'jamera.controllerPresets:main:new';
let controller: ReturnType<typeof mountController> | undefined;
let frame: FrameRequestCallback;
const pad = { index: 0, id: 'DualSense (Vendor: 054c Product: 0ce6)', mapping: 'standard', connected: true, axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })) };
/** The first press connects the controller. */
function press(): void {
  for (const down of [true, false]) {
    pad.buttons[4] = { pressed: down, value: Number(down) };
    frame(performance.now());
  }
}
beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  controller?.destroy(); controller = undefined;
  vi.runAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  document.body.replaceChildren(); localStorage.clear();
});

const words = (): string[] => JSON.parse(localStorage.getItem(PRESETS)!).list[0].words;

it('gives a new character two spells and the zoom of the small map, and says at level 8 that there are better spells', async () => {
  vi.resetModules();
  vi.stubEnv('VITE_CLIENT_VERSION', '860-canary');
  const { mountController: mount } = await import('../lib/gamepad/runtime');
  const enter = (level: number) => {
    controller?.destroy();
    controller = mount(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
    controller.enter({ targetId: 0, cooldownUntil: () => 0, manaCost: () => 0, cast: vi.fn() } as unknown as CombatBindingHandle,
      { id: 'main:new', level: () => level, people: () => null } as unknown as HotkeyOwner);
    const told = controller.level(level);
    press();
    return told;
  };
  expect(enter(1)).toBeNull();
  expect(words().filter(Boolean)).toEqual(['exura dis', 'exevo dis flam hur', 'action:minimap-in', 'action:minimap-out']);
  expect(words().slice(10, 12)).toEqual(['action:minimap-in', 'action:minimap-out']);
  expect(enter(40)).toMatch(/^Your vocation has better spells/);
  // Somebody who began before the zoom hotkeys (#956) has nothing in those two places: they stay empty, and the hint comes too.
  const mine = JSON.parse(localStorage.getItem(PRESETS)!) as { list: { words: string[] }[] };
  const before = words().map(word => word.startsWith('action:') ? '' : word);
  mine.list[0].words = before;
  localStorage.setItem(PRESETS, JSON.stringify(mine));
  expect(enter(40)).toMatch(/^Your vocation has better spells/);
  expect(words()).toEqual(before);
});
