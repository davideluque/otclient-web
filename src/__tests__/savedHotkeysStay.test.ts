// @vitest-environment happy-dom
// #966: what somebody could cast before an update, they can cast after it. Every button is pressed in every set.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetButtonNames } from '../lib/gamepad/buttonNames';
import { characterHotkeys } from '../lib/gamepad/characterHotkeys';
import { mountController } from '../lib/gamepad/runtime';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import type { HotkeyOwner } from '../lib/gamepad/hotkeyOwner';

const ME = 'main:me', SPELLS = 'jamera.controllerSpells', REPEAT = 'jamera.controllerRepeat', GESTURES = 'jamera.controllerGestures.default';
const L1 = 4, L2 = 6, BUTTONS = { cross: 0, circle: 1, square: 2, triangle: 3, r1: 5, r2: 7, create: 8, l3: 10, r3: 11, touchpad: 17 };
const SETS = { alone: [], L1: [L1], L2: [L2], both: [L1, L2] };
const pad = { index: 0, id: 'DualSense (Vendor: 054c Product: 0ce6)', mapping: 'standard', connected: true, axes: [0, 0, 0, 0],
  buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })) };
let controller: ReturnType<typeof mountController> | undefined;
let frame: FrameRequestCallback, now = 0;
const cast = vi.fn();

beforeEach(() => {
  now = 0; cast.mockClear();
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  controller?.destroy(); controller = undefined;
  for (const button of pad.buttons) button.pressed = false;
  vi.runAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  document.body.replaceChildren(); resetButtonNames(); localStorage.clear();
});

const save = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
const wait = (ms: number) => { now += ms; frame(now); };
const hold = (button: number, down: boolean) => { pad.buttons[button] = { pressed: down, value: Number(down) }; wait(16); };
function login(): void {
  controller?.destroy();
  controller = mountController(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
  controller.enter({ targetId: 0, cooldownUntil: () => 0, manaCost: () => 0, cast, attackNextMonster: vi.fn(), stopAll: vi.fn() } as unknown as CombatBindingHandle,
    { id: ME, level: () => 100, people: () => null } as unknown as HotkeyOwner);
  controller.level(100);
  hold(L1, true); hold(L1, false); wait(700);
}
/** What each button casts, pressed and held, in each set. Whatever a button opens instead is closed again. */
function everything(): Record<string, string[]> {
  const found: Record<string, string[]> = {};
  for (const [set, modifiers] of Object.entries(SETS)) for (const [name, button] of Object.entries(BUTTONS)) for (const ms of [50, 700]) {
    for (const modifier of modifiers) hold(modifier, true);
    cast.mockClear();
    hold(button, true); wait(ms); hold(button, false);
    if (cast.mock.calls.length) found[`${set} ${name} ${ms > 500 ? 'held' : 'pressed'}`] = [...new Set(cast.mock.calls.map(([word]) => String(word)))];
    for (const modifier of modifiers) hold(modifier, false);
    document.querySelectorAll('[data-pad-dialog],.action-sheet-backdrop,.game-menu-pane').forEach(el => el.remove());
    wait(700);
  }
  return found;
}
const words = (count: number) => Array.from({ length: count }, (_, i) => 'exura ' + 'abcdefghijklmnopqrstuvwx'[i]);
const slots = (list: readonly string[]) => {
  const buttons = ['cross', 'circle', 'square', 'triangle', 'r1', 'r2'];
  return Object.fromEntries(list.flatMap((word, i) => word && i !== 5 ? [[`${Object.keys(SETS)[Math.floor(i / 6)]} ${buttons[i % 6]} pressed`, [word]]] : []));
};

describe.each([['of this character', ':' + ME], ['from before characters had their own', '']])('hotkeys saved by an older version, %s', (_, who) => {
  it('keeps all 24 spells saved and covers only the plain trigger on the controller', () => {
    save(SPELLS + who, words(24));
    for (let i = 0; i < 2; i++) {
      login();
      const casts = everything();
      expect(casts).toMatchObject(slots(words(24)));
      expect(casts['alone r2 pressed']).toBeUndefined();
      expect(casts['alone r2 held']).toBeUndefined();
      expect(characterHotkeys.words).toEqual(words(24));
      expect(document.querySelector('.controller-hud ul.on [data-key=r2]')?.textContent).toBe('R2 Attack');
    }
  });

  it('what was on R3 and L3 stays there, pressed and held', () => {
    save(SPELLS + who, words(24));
    save(GESTURES, { r3: { press: 'exori r', hold: 'exori s' }, l3: { press: 'exori t', hold: 'exori u' } });
    for (let i = 0; i < 2; i++) {
      login();
      expect(everything()).toMatchObject({ ...slots(words(24)), 'alone r3 pressed': ['exori r'], 'alone r3 held': ['exori s'], 'alone l3 pressed': ['exori t'], 'alone l3 held': ['exori u'] });
    }
  });

  it('nothing that could be cast is gone when it was on a button that has no hotkey now', () => {
    const some = words(24).map((word, i) => i % 6 > 3 ? '' : word);
    save(SPELLS + who, some);
    save(GESTURES, { l1R3: { press: 'exori r', hold: 'exori s' }, l1L3: { press: 'exori t' }, l1: { press: 'exori u' }, l2: { press: 'exori v' } });
    for (let i = 0; i < 2; i++) {
      login();
      const all = everything();
      expect(all).toMatchObject(slots(some));
      const castable = new Set([...Object.values(all).flat()]);
      hold(L1, true); hold(L1, false); wait(700); cast.mock.calls.forEach(([word]) => castable.add(String(word)));
      hold(L2, true); hold(L2, false); wait(700); cast.mock.calls.forEach(([word]) => castable.add(String(word)));
      expect(['exori r', 'exori s', 'exori t', 'exori u', 'exori v'].filter(word => !castable.has(word))).toEqual([]);
    }
  });

  it('those that repeat while held still do', () => {
    save(SPELLS + who, words(24)); save(REPEAT + who, Array.from({ length: 24 }, (_, i) => i === 7));
    login();
    const casts = (button: number, modifiers: number[]) => {
      for (const modifier of modifiers) hold(modifier, true);
      cast.mockClear(); hold(button, true); for (let i = 0; i < 40; i++) wait(100); hold(button, false);
      for (const modifier of modifiers) hold(modifier, false);
      return cast.mock.calls.length;
    };
    expect(casts(BUTTONS.circle, [L1])).toBeGreaterThan(1);
    expect(casts(BUTTONS.cross, [L1])).toBe(1);
  });
});
