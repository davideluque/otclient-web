// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { createActionBar } from '../lib/actionBar';
import { createKeyMap } from '../lib/keyMap';
import { characterHotkeys } from '../lib/gamepad/characterHotkeys';
import { bindTouchHotkeys } from '../lib/jamera/touchHotkeysBinding';
import { bindDesktopShortcuts } from '../lib/jamera/desktopShortcuts';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.documentElement.className = '';
  localStorage.clear();
});

function start(places = ['Digit1','Digit2','Shift+Digit1']) {
  const keys = createKeyMap(Array(24).fill(''), Array(24).fill(false), false);
  keys.assign('Digit1', 'exura', true);
  keys.assign('Shift+Digit1', 'utevo lux');
  const press = vi.fn(), edit = vi.fn(), cooldown = vi.fn(() => 0);
  const state = { mana: 30, manaCost: () => 20, usable: (words: string) => words !== 'utevo lux' };
  let layer = 0;
  const bar = createActionBar({ places, keys, set: () => layer, press, edit, cooldown, state });
  return { bar, keys, press, edit, cooldown, state, buttons: [...bar.el.querySelectorAll('button')],
    show(set: number) { layer = set; bar.update(); } };
}

it('draws the given places in order, following the set only where the key map does', () => {
  const { bar, keys, buttons, show } = start(['KeyM','Digit1','Shift+Digit1','Ctrl+KeyS','F8']);
  expect(buttons.map(b => b.querySelector('.pad-key')!.textContent)).toEqual(['M','1','⇧1','Ctrl+S','F8']);
  expect(buttons.every(b => b.type === 'button' && b.tabIndex === 0 && b.title === b.getAttribute('aria-label'))).toBe(true);
  expect(buttons[1].title).toBe('1: Light Healing');
  expect(buttons[2].title).toBe('Shift + 1: Light');
  expect(buttons[1].querySelector('.pad-art img')).toBeTruthy();
  keys.assign('Ctrl+KeyS', 'exura');
  keys.assign('Digit1', 'exori', false, 2);
  show(2);
  expect(buttons.map(b => b.dataset.words)).toEqual(['action:map','exori','utevo lux','exura','']);
  show(1);
  expect(buttons.map(b => b.dataset.words)).toEqual(['action:map','utevo lux','utevo lux','exura','']);
  bar.destroy();
});

it('casts once, leaves the field focused and edits an empty square or the right-clicked key', () => {
  const { bar, buttons: [heal, empty, light, map], edit, press } = start(['Digit1','Digit2','Shift+Digit1','KeyM']);
  const field = document.body.appendChild(document.createElement('input'));
  field.focus();
  expect(heal.dispatchEvent(new MouseEvent('mousedown', { bubbles:true, cancelable:true }))).toBe(false);
  heal.dispatchEvent(new PointerEvent('pointerdown'));
  window.dispatchEvent(new PointerEvent('pointerup'));
  heal.dispatchEvent(new MouseEvent('click', { detail:1 }));
  expect(document.activeElement).toBe(field);
  map.click();
  empty.click();
  light.dispatchEvent(new PointerEvent('pointerdown', { button:2 }));
  expect(light.dispatchEvent(new MouseEvent('contextmenu', { cancelable:true }))).toBe(false);
  expect(edit.mock.calls).toEqual([['Digit2'],['Shift+Digit1']]);
  expect(press.mock.calls).toEqual([['exura',false],['action:map',false]]);
  bar.destroy();
});

it('shares the sweep, seconds, glow and dimming and repeats only while held and ready', () => {
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  const { bar, buttons: [heal,,light], cooldown, state, press, show } = start();
  state.mana = 10;
  cooldown.mockReturnValue(performance.now() + 700);
  heal.dispatchEvent(new PointerEvent('pointerdown'));
  bar.update(true);
  expect(heal.dataset).toMatchObject({ pressed:'true', cooling:'true', unusable:'true' });
  expect(heal.querySelectorAll('.pad-sweep i')).toHaveLength(3);
  expect(heal.querySelector('.pad-seconds')?.getAttribute('data-seconds')).toBe('1');
  expect(press).toHaveBeenCalledTimes(1);
  state.mana = 30;
  now.mockReturnValue(700);
  bar.update(true);
  expect(heal.dataset).toMatchObject({ cooling:'false', fresh:'true', unusable:'false' });
  expect(light.dataset.unusable).toBe('true');
  expect(press).toHaveBeenLastCalledWith('exura', true);
  window.dispatchEvent(new PointerEvent('pointercancel'));
  bar.update(true);
  expect(heal.dataset.pressed).toBe('false');
  light.dispatchEvent(new PointerEvent('pointerdown'));
  bar.update(true);
  window.dispatchEvent(new Event('blur'));
  expect(light.dataset.pressed).toBe('false');
  heal.dispatchEvent(new PointerEvent('pointerdown'));
  show(1);
  bar.update(true);
  expect(heal.dataset.pressed).toBe('false');
  expect(press.mock.calls).toEqual([['exura',false],['exura',true],['utevo lux',false],['exura',false]]);
  bar.destroy();
});

it('keeps keyboard casts, repeat, R and the short press on the bar with the ring hidden', () => {
  vi.useFakeTimers();
  document.documentElement.className = 'computer tv-layout';
  characterHotkeys.enter(null);
  characterHotkeys.words.fill('');
  characterHotkeys.keys.assign('Digit1','exura',true);
  characterHotkeys.keys.assign('Shift+Digit1','utevo lux');
  const combat = { cast: vi.fn(), cooldownUntil: () => 0, manaCost: () => 0 };
  const game = bindTouchHotkeys({ combat: () => combat as unknown as CombatBindingHandle, mana: () => 50, say: vi.fn(), actions: {} });
  const stop = bindDesktopShortcuts(game.key, vi.fn(), vi.fn(), { press:game.press, set:() => game.set });
  const first = document.querySelector<HTMLButtonElement>('.action-bar button')!;
  first.animate = vi.fn(() => ({ cancel() {} } as Animation));
  const down = (code: string) => window.dispatchEvent(new KeyboardEvent('keydown', { code, cancelable:true }));
  down('F1');
  expect(first.animate).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(100);
  window.dispatchEvent(new KeyboardEvent('keyup', { code:'F1' }));
  down('KeyR');
  expect(first.dataset.words).toBe('utevo lux');
  down('Digit1');
  vi.advanceTimersByTime(200);
  expect(combat.cast.mock.calls).toEqual([['exura'],['exura'],['utevo lux']]);
  stop();
  game.destroy();
  expect(document.querySelector('.action-bar')).toBeNull();
});
