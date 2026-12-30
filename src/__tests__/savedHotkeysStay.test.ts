// @vitest-environment happy-dom
// Press every button in every set after reloading the saved preset.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetButtonNames } from '../lib/gamepad/buttonNames';
import { characterHotkeys } from '../lib/gamepad/characterHotkeys';
import { mountController } from '../lib/gamepad/runtime';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import type { HotkeyOwner } from '../lib/gamepad/hotkeyOwner';

const ME = 'main:me', PRESETS = 'otclient.controllerPresets', GESTURES = 'otclient.controllerGestures.default';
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
function login(tv = false): void {
  controller?.destroy();
  controller = mountController(tv, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
  controller.enter({ targetId: 0, cooldownUntil: () => 0, manaCost: () => 0, cast, attackNextMonster: vi.fn(), stopAll: vi.fn() } as unknown as CombatBindingHandle,
    { id: ME, level: () => 100, people: () => null } as unknown as HotkeyOwner);
  controller.level(100);
  hold(L1, true); hold(L1, false); wait(700);
}

it('keeps playing with empty hotkeys on a computer and a TV', () => {
  save(PRESETS, { active: 0, list: [{ name: 'Empty', words: Array(24).fill('') }] });
  save(GESTURES, { r2: { press: '', hold: '' } });
  const hint = () => document.querySelector('.gp-popup')?.textContent;
  for (const tv of [false, true]) {
    login(tv);
    const focus = document.activeElement;
    vi.advanceTimersByTime(5000); // The controller connection notice has gone.
    const close = vi.fn();
    controller!.paneToggled(close);
    hold(BUTTONS.circle, true);
    hold(BUTTONS.circle, false);
    expect(close).toHaveBeenCalledOnce();
    expect(hint()).toBeUndefined();
    hold(BUTTONS.cross, true);
    expect(hint()).toBe('Nothing on this hotkey yet. Menu, then Hotkeys.');
    vi.advanceTimersByTime(3000);
    hold(BUTTONS.cross, false);
    hold(L2, true);
    hold(BUTTONS.square, true);
    expect(hint()).toBeUndefined();
    wait(10_000);
    expect(hint()).toBeUndefined();
    hold(BUTTONS.square, false);
    hold(L2, false);
    hold(BUTTONS.r2, true);
    expect(hint()).toBe('Nothing on this hotkey yet. Menu, then Hotkeys.');
    hold(BUTTONS.r2, false);
    expect(document.querySelector('.pad-editor,.controller-hud [data-pressed=true]')).toBeNull();
    expect(document.activeElement).toBe(focus);
    expect(cast).not.toHaveBeenCalled();
    wait(10_000);
  }
});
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

describe.each([['of this character', ':' + ME], ['shared on the device', '']])('hotkeys %s', (_, who) => {
  const savePreset = (repeat = Array<boolean>(24).fill(false)) =>
    save(PRESETS + who, { active: 0, list: [{ name: 'Hunting', words: words(24), repeat }] });

  it('keeps all 24 spells saved and covers only the plain trigger on the controller', () => {
    savePreset();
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
    savePreset();
    save(GESTURES, { r3: { press: 'exori r', hold: 'exori s' }, l3: { press: 'exori t', hold: 'exori u' } });
    for (let i = 0; i < 2; i++) {
      login();
      expect(everything()).toMatchObject({ ...slots(words(24)), 'alone r3 pressed': ['exori r'], 'alone r3 held': ['exori s'], 'alone l3 pressed': ['exori t'], 'alone l3 held': ['exori u'] });
    }
  });

  it('those that repeat while held still do', () => {
    savePreset(Array.from({ length: 24 }, (_, i) => i === 7));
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
