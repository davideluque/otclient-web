// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hasOwnBindings, loadBindings, saveBindings, starterBindings } from '../lib/gamepad/bindings';
import { characterHotkeys } from '../lib/gamepad/characterHotkeys';
import type { HotkeyOwner } from '../lib/gamepad/hotkeyOwner';
import { openBindings } from '../lib/gamepad/editor';
import { touchPlace } from '../lib/gamepad/touchNames';
import { createTouchHotkeys, type TouchHotkeysOptions } from '../lib/touchHotkeys';
import { bindTouchHotkeys } from '../lib/jamera/touchHotkeysBinding';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';

const friend: HotkeyOwner = { id: 'server/Friend', level: () => 40, people: () => ({ party: [], nearby: [], vip: [] }) };
const old = (...spells: string[]) => localStorage.setItem('jamera.spellSlots', JSON.stringify(spells));
const filled = (...at: [number, string][]) => { const words = Array<string>(24).fill(''); for (const [i, word] of at) words[i] = word; return words; };
const shown = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('ul.on li')];
const press = (el: HTMLElement) => { el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 })); window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 })); el.click(); };

beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); characterHotkeys.enter(null); });
afterEach(() => { vi.useRealTimers(); document.body.replaceChildren(); localStorage.clear(); });

const enter = () => { characterHotkeys.enter(friend); characterHotkeys.level(40, 'Menu'); return characterHotkeys.keepTouchSpells(touchPlace); };
/** What F1 to F6 do. */
const keys = () => [4, 3, 5, 2, 1, 0].map(slot => characterHotkeys.words[slot]);

it('leaves the three spells of a keyboard player on F1, F2 and F3', () => {
  old('utani hur', 'exura', 'exura gran');
  expect(enter()).toBeNull();
  expect(keys().slice(0, 3)).toEqual(['utani hur', 'exura', 'exura gran']);
  const first = [...characterHotkeys.words];
  // It stays like that, also once a controller has been used.
  localStorage.setItem('jamera.controller.attackTip', 'seen');
  expect(enter()).toBeNull();
  expect(characterHotkeys.words).toEqual(first);
});

it('leaves the spells everybody started with on F1, F2 and F3 too', () => {
  enter();
  expect(keys().slice(0, 3)).toEqual(['exura', 'exura vita', 'utevo lux']);
});

it('does not touch the buttons of somebody who plays with a controller and never changed a hotkey', () => {
  const before = loadBindings();
  localStorage.setItem('jamera.controller.attackTip', 'seen');
  expect(enter()).toBeNull();
  expect(characterHotkeys.words).toEqual(before);
});

it('puts them on F1 to F3 of a character with hotkeys where these are free, and says once where another one went', () => {
  old('utani hur', 'exura gran', 'utevo lux');
  saveBindings(filled([0, 'exura'], [3, 'exori']), friend.id); // F6 and F2.
  expect(enter()).toBe('Your spell Intense Healing is now on F4.');
  expect(characterHotkeys.words).toEqual(filled([0, 'exura'], [2, 'exura gran'], [3, 'exori'], [4, 'utani hur'], [5, 'utevo lux']));
  // Taken off by the player: it does not come back.
  characterHotkeys.words[2] = '';
  characterHotkeys.presets.save();
  expect(enter()).toBeNull();
  expect(characterHotkeys.words[2]).toBe('');
});

it('lets the others stay when the first one has to move', () => {
  old('utani hur', 'exura gran', 'utevo lux');
  saveBindings(filled([4, 'exori']), friend.id); // F1.
  expect(enter()).toBe('Your spell Haste is now on F4.');
  expect(keys().slice(0, 4)).toEqual(['exori', 'exura gran', 'utevo lux', 'utani hur']);
});

it('says that another preset changed, too', () => {
  old('utani hur', 'exura gran', 'utevo lux');
  const preset = (name: string, ...at: [number, string][]) => ({ name, words: filled(...at), repeat: Array(24).fill(false) });
  localStorage.setItem('jamera.controllerPresets:' + friend.id, JSON.stringify({ active: 0, list: [preset('Hunting', [0, 'exura']), preset('Town', [4, 'exori'])], settled: true }));
  expect(enter()).toBe('Your other presets changed too: see Hotkeys.');
  expect(keys().slice(0, 3)).toEqual(['utani hur', 'exura gran', 'utevo lux']);
  characterHotkeys.presets.next();
  expect(keys().slice(0, 4)).toEqual(['exori', 'exura gran', 'utevo lux', 'utani hur']);
});

it('says where a spell is that already has another button', () => {
  old('exura', 'exori', 'utevo lux');
  saveBindings(filled([0, 'exura'], [18, 'exori']), friend.id);
  expect(enter()).toBe('Your spell Light Healing is now on F6. Your spell Berserk is now on F6 · set 4.');
  expect(characterHotkeys.words).toEqual(filled([0, 'exura'], [5, 'utevo lux'], [18, 'exori']));
});

it('loses none of them when every button has something', () => {
  old('utani hur', 'exura', 'utevo lux');
  saveBindings(Array<string>(24).fill('exori'), friend.id);
  expect(enter()).toMatch(/^Your spell Haste has no button now\. Put it on one in Hotkeys\./);
  expect(characterHotkeys.words).toEqual(Array<string>(24).fill('exori'));
  expect(characterHotkeys.presets.without()).toEqual(['utani hur', 'exura', 'utevo lux']);
});

it('gives a beginner the hotkeys of a beginner', () => {
  if (!starterBindings()) return; // This server has no such spells.
  characterHotkeys.enter(friend);
  characterHotkeys.level(1, 'Menu');
  const starter = [...characterHotkeys.words];
  characterHotkeys.keepTouchSpells(touchPlace);
  expect(characterHotkeys.words).toEqual(starter);
});

it('changes nothing for somebody who never chose touch spells', () => {
  saveBindings(filled([5, 'exori']), friend.id);
  expect(enter()).toBeNull();
  expect(characterHotkeys.words).toEqual(filled([5, 'exori']));
  expect(hasOwnBindings(friend.id)).toBe(true);
});

function buttons(words: string[], more: Partial<TouchHotkeysOptions> = {}) {
  const options: TouchHotkeysOptions = { words, press: vi.fn(), choose: vi.fn(), repeats: () => false, attack: vi.fn(), attacking: () => false,
    cooldown: () => 0, state: { mana: 100, manaCost: () => 20 }, ...more };
  return { options, touch: createTouchHotkeys(options) };
}

it('presses the hotkey on each round button, at once and one time', () => {
  const { options, touch } = buttons(filled([0, 'exura'], [4, 'exori'], [5, 'action:map']));
  const [cross, circle, , , r1, r2] = shown(touch.el);
  cross.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
  expect(options.press).toHaveBeenCalledWith('exura', false);
  expect(cross.dataset.pressed).toBe('true');
  window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }));
  cross.click();
  expect(cross.dataset.pressed).toBe('false');
  expect(options.press).toHaveBeenCalledTimes(1);
  press(r1);
  expect(options.press).toHaveBeenLastCalledWith('exori', false);
  // What opens something waits for the click, and comes once.
  r2.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1 }));
  expect(options.press).toHaveBeenCalledTimes(2);
  r2.click();
  expect(options.press).toHaveBeenCalledTimes(3);
  press(circle);
  expect(options.choose).toHaveBeenCalledWith(1);
  touch.destroy();
});

it('turns through the sets that have hotkeys, and the keys follow', () => {
  const words = filled([0, 'exura'], [18, 'exori'], [22, 'utevo lux']);
  const { options, touch } = buttons(words);
  const turn = touch.el.querySelector<HTMLButtonElement>('.touch-set')!;
  expect(turn.textContent).toBe('Set1/4');
  touch.key(5);
  expect(options.press).toHaveBeenLastCalledWith('exura', false);
  turn.click();
  expect(turn.textContent).toBe('Set4/4');
  touch.key(5);
  expect(options.press).toHaveBeenLastCalledWith('exori', false);
  touch.key(0);
  expect(options.press).toHaveBeenLastCalledWith('utevo lux', false);
  // Another preset, without this set: the first one shows again, alone.
  words.splice(0, 24, ...filled([0, 'exura']));
  touch.update();
  expect(shown(touch.el)[0].dataset.words).toBe('exura');
  expect(turn.hidden).toBe(true);
  touch.destroy();
});

it('repeats a held hotkey only where the player wants it, and only when it is ready', () => {
  let until = 0;
  const { options, touch } = buttons(filled([0, 'exura'], [1, 'exori']), { repeats: index => index === 0, cooldown: () => until });
  const [cross, circle] = shown(touch.el);
  cross.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1 }));
  until = Infinity;
  const before = vi.mocked(options.press).mock.calls.length;
  touch.update();
  expect(options.press).toHaveBeenCalledTimes(before);
  until = 0;
  touch.update();
  expect(options.press).toHaveBeenLastCalledWith('exura', true);
  window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 }));
  circle.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 2 }));
  const calls = vi.mocked(options.press).mock.calls.length;
  touch.update();
  expect(options.press).toHaveBeenCalledTimes(calls);
  touch.destroy();
});

it('lets go of a held button when another preset has something else there, and when the fight is over', () => {
  const words = filled([0, 'exura'], [6, 'exori']);
  const { options, touch } = buttons(words, { repeats: () => true });
  const hold = () => { shown(touch.el)[0].dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1 })); vi.mocked(options.press).mockClear(); };
  hold();
  words[0] = 'exori gran';
  touch.update();
  touch.update();
  expect(options.press).not.toHaveBeenCalled();
  hold();
  touch.update();
  expect(options.press).toHaveBeenCalledWith('exori gran', true);
  touch.release(); // Death, or logging out.
  vi.mocked(options.press).mockClear();
  touch.update();
  expect(options.press).not.toHaveBeenCalled();
  hold();
  touch.el.querySelector<HTMLButtonElement>('.touch-set')!.click();
  touch.update();
  expect(options.press).not.toHaveBeenCalled();
  touch.destroy();
});

it('takes the question for a name away with the game', async () => {
  vi.useRealTimers();
  saveBindings(filled([0, 'exura sio "?"']), friend.id);
  characterHotkeys.enter(friend);
  const touch = bindTouchHotkeys({ combat: () => null, mana: () => 50, say: vi.fn(), actions: {} });
  press(shown(touch.el)[0]);
  await vi.waitFor(() => expect(document.querySelector('.pad-names')).not.toBeNull(), 5000);
  touch.destroy();
  expect(document.querySelector('[data-pad-dialog]')).toBeNull();
});

it('fights with the same hotkeys in the game', () => {
  saveBindings(filled([0, 'exura'], [1, '"hello'], [2, 'action:next']), friend.id);
  characterHotkeys.enter(friend);
  const combat = { attacking: false, cast: vi.fn(), setAttacking: vi.fn(), attackNextMonster: vi.fn(), cooldownUntil: () => 0, manaCost: () => 0 };
  const map = vi.fn();
  const touch = bindTouchHotkeys({ combat: () => combat as unknown as CombatBindingHandle, mana: () => 50, say: vi.fn(), actions: { map } });
  const [cross, , square] = shown(touch.el);
  press(cross);
  expect(combat.cast).toHaveBeenCalledWith('exura');
  press(square);
  expect(combat.attackNextMonster).toHaveBeenCalledTimes(1);
  touch.el.querySelector<HTMLButtonElement>('.touch-attack')!.click();
  expect(combat.setAttacking).toHaveBeenCalledWith(true);
  touch.destroy();
  expect(document.querySelector('.touch-hotkeys')).toBeNull();
});

it('shows the Hotkeys page without a controller: six buttons, four sets, no names of pad buttons', () => {
  const words = filled([0, 'exura'], [6, 'exori']);
  const page = openBindings(words, vi.fn(), { touch: {} });
  const names = () => [...page.el.querySelectorAll('.pad-spot')].map(spot => spot.getAttribute('aria-label'));
  expect(names()).toEqual(['F1: Empty', 'F2: Empty', 'F3: Empty', 'F4: Empty', 'F5: Empty', 'F6: Light Healing']);
  page.el.querySelector<HTMLButtonElement>('.pad-set[aria-label="Set 2"]')!.click();
  expect(names()[5]).toMatch(/^F6 · set 2: /);
  expect(page.el.textContent).not.toMatch(/L1|L2|R3|✕|Alone/);
  page.close();
});
