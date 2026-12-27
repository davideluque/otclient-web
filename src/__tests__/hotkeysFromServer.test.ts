// @vitest-environment happy-dom
// A character's hotkeys come from the server to a device that never saw it (#965).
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

async function character() {
  vi.resetModules();
  vi.stubEnv('VITE_CLIENT_VERSION', '860-canary');
  const { mountController: mount } = await import('../lib/gamepad/runtime');
  const { characterHotkeys } = await import('../lib/gamepad/characterHotkeys');
  return (level: number) => {
    controller?.destroy();
    controller = mount(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
    controller.enter({ targetId: 0, cooldownUntil: () => 0, manaCost: () => 0, cast: vi.fn() } as unknown as CombatBindingHandle,
      { id: 'main:new', level: () => level, people: () => null } as unknown as HotkeyOwner);
    characterHotkeys.level(level);
    press();
  };
}
/** The hotkeys as the page saved them, with these words now. */
function change(words: string[]): void {
  const mine = JSON.parse(localStorage.getItem(PRESETS)!) as { list: { words: string[] }[] };
  mine.list[0].words = words;
  localStorage.setItem(PRESETS, JSON.stringify(mine));
}

it('shows the hotkeys and buttons that the server has, also on a device that never saw the character (#965)', async () => {
  const enter = await character();
  enter(1);
  const { bindCharacterStore } = await import('../lib/jamera/characterStoreBinding');
  const { keptHotkeys } = await import('../lib/gamepad/keptHotkeys');
  const { resolveProtocolProfile } = await import('../lib/net/createProtocol');
  const { InputPacket } = await import('../lib/net/common/InputPacket');
  const { characterHotkeys } = await import('../lib/gamepad/characterHotkeys');
  const { loadVocation, saveVocation, vocationTold } = await import('../lib/gamepad/hotkeyOwner');
  // What another device gave the server.
  change(['utevo gran lux', ...Array<string>(23).fill('')]);
  const texts = keptHotkeys('main:new', () => {}).read();
  localStorage.clear();
  enter(20);

  vi.useFakeTimers();
  let answer: (packet: InstanceType<typeof InputPacket>) => void = () => {};
  const say = (text: string) => answer(new InputPacket(new Uint8Array([70, text.length & 255, text.length >> 8, ...[...text].map(c => c.charCodeAt(0))]).buffer));
  const send = vi.fn(), vocation = vi.fn(), owner = { id: 'main:new', level: () => 20, people: () => null } as unknown as HotkeyOwner;
  const client = { getState: () => 'in_game', send, getProtocol: () => resolveProtocolProfile('860-canary').createGameProtocol(),
    getDispatcher: () => ({ on: (_op: number, run: typeof answer) => { answer = run; }, off: vi.fn() }) };
  const store = bindCharacterStore(client as never, { playerCreatureId: 7 }, owner, {
    changed() { characterHotkeys.changed(); controller!.choicesChanged(); }, vocation, food: vi.fn(),
  })!;
  const shown = () => document.querySelector('.controller-hud')!.textContent;
  press();
  expect(shown()).not.toContain('utevo gran lux');
  vi.advanceTimersByTime(1000);
  expect(send).toHaveBeenCalledOnce();
  for (const [name, text] of Object.entries(texts)) if (text) say(`part ${name} 1790000000000 ${text}`);
  say('end 2');
  press();
  expect(words()[0]).toBe('utevo gran lux');
  expect(shown()).toContain('utevo gran lux');
  expect([loadVocation(owner), vocationTold(owner)]).toEqual(['druid', true]);
  expect(vocation).toHaveBeenCalledOnce();
  // The question was still open somewhere: the server knows better.
  saveVocation(owner, 'knight');
  expect(loadVocation(owner)).toBe('druid');
  say('vocation 4');
  expect(loadVocation(owner)).toBe('knight');
  store.destroy();
});
