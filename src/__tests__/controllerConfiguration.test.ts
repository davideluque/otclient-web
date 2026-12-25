// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openBindings } from '../lib/gamepad/editor';
import { defaultGestures } from '../lib/gamepad/gestures';
import { loadBindings, loadLootButton, saveBindings, saveLootButton, loadRepeatSlots, saveRepeatSlots } from '../lib/gamepad/bindings';
beforeEach(() => localStorage.clear());
afterEach(() => document.body.replaceChildren());
const tab = (label: string) => Array.from(document.querySelectorAll<HTMLElement>('[role=tab]')).find(b => b.textContent === label)!.click();
const choose2 = (label: string) => Array.from(document.querySelectorAll('button')).find(b => b.textContent === label)!.click();
const choose = (title: string) => Array.from(document.querySelectorAll<HTMLElement>('.pad-choice')).find(b => b.querySelector('span:last-child')?.firstChild?.textContent === title)!.click();

it('assigns and clears one later-layer slot without changing the others', () => {
  const words = loadBindings();
  const change = vi.fn();
  const editor = openBindings(words,change);
  const pick = (label: string) => Array.from(editor.el.querySelectorAll('button')).find(b => b.textContent === label)!.click();
  editor.el.querySelectorAll('button')[23].click();
  tab('Healing');
  choose('Light Healing');
  expect(words[23]).toBe('exura');
  editor.el.querySelectorAll('button')[23].click();
  pick('Clear slot');
  expect(words[23]).toBe('');
  expect(change).toHaveBeenCalledTimes(2);
  editor.close();
});

it('clicking the picker Back hint returns to the slots without changing the hotkey', () => {
  const change = vi.fn();
  const editor = openBindings(loadBindings(), change);
  editor.el.querySelector('button')!.click();
  const back = editor.el.querySelectorAll<HTMLElement>('.gp-hints span:not(.gp-key)')[1];
  expect(back.textContent).toBe('Back');
  back.click();
  expect(editor.el.querySelector('.pad-slots')).not.toBeNull();
  expect(editor.el.querySelector('[role=tablist]')).toBeNull();
  expect(change).not.toHaveBeenCalled();
  editor.close();
});

it('asks who a spell is for, and saves the name with it', () => {
  const words = loadBindings(), change = vi.fn();
  const editor = openBindings(words,change);
  const names = () => document.querySelector<HTMLElement>('.pad-names')!;
  const press = (label: string) => Array.from(names().querySelectorAll('button')).find(b => b.textContent === label)!.click();
  editor.el.querySelector('button')!.click();
  tab('Healing'); choose('Heal Friend');
  expect(change).not.toHaveBeenCalled();
  names().querySelector('input')!.value = ' Best "Friend" ';
  press('Use this name');
  expect(words[0]).toBe('exura sio "Best Friend"');
  editor.el.querySelector('button')!.click();
  tab('Healing'); choose('Heal Friend'); press('Ask me each time');
  expect(words[0]).toBe('exura sio "?"');
  editor.el.querySelector('button')!.click();
  tab('Support'); choose('Levitate'); press('Up');
  expect(words[0]).toBe('exani hur "up"');
  editor.close();
});

it('lets another button loot, remembered for each character (#766)', () => {
  const words = loadBindings();
  const editor = openBindings(words, () => {}, false, undefined, undefined, undefined, null,
    { get: () => loadLootButton('knight'), set: button => saveLootButton(button, 'knight') });
  choose2('Loot button: Bottom');
  expect(document.activeElement?.textContent).toBe('Bottom');
  choose2('R2');
  expect(document.activeElement).toBe(editor.el.querySelector('.pad-slots button'));
  expect([loadLootButton('knight'), loadLootButton('druid')]).toEqual(['r2', 'cross']);
  choose2('Loot button: R2');
  expect(document.querySelector('[aria-pressed=true]')?.textContent).toBe('R2');
  editor.close();
});

it('keeps a text of my own with its short name, and never repeats it', () => {
  const words = loadBindings(), repeat = loadRepeatSlots().fill(true);
  const editor = openBindings(words, () => {}, false, repeat);
  editor.el.querySelector('button')!.click();
  tab('Custom');
  const [said, label] = editor.el.querySelectorAll('input');
  said.value = 'Follow me | now'; label.value = 'Come';
  choose2('Use this text');
  expect(words[0]).toBe('say:Come|Follow me | now');
  expect(repeat.slice(0, 2)).toEqual([false, true]);
  expect(editor.el.querySelector('.pad-slots button')?.textContent).toBe('Come');
  editor.el.querySelector('button')!.click();
  expect(editor.el.querySelector('input')?.value).toBe('Follow me | now');
  expect(editor.el.textContent).not.toContain('Repeat while held');
  editor.close();
});

it('persists repeat for one slot and leaves the other 23 off', () => {
  localStorage.clear();
  const repeat = loadRepeatSlots();
  expect(repeat).toEqual(Array(24).fill(false));
  const editor = openBindings(loadBindings(),() => saveRepeatSlots(repeat),false,repeat);
  editor.el.querySelectorAll('button')[12].click();
  const toggle = editor.el.querySelector<HTMLButtonElement>('button[aria-pressed]')!;
  toggle.click();
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  expect(loadRepeatSlots().map((on,i) => on ? i : -1).filter(i => i >= 0)).toEqual([12]);
  editor.close();
  localStorage.clear();
});

it('assigns a named action to one slot without losing other saved spells', () => {
  localStorage.clear();
  const bindings = loadBindings();
  bindings[23] = 'exori';
  const editor = openBindings(bindings, () => saveBindings(bindings));
  editor.el.querySelector('button')!.click();
  tab('Actions');
  choose('Next target');
  const saved = loadBindings();
  expect(saved[23]).toBe('exori');
  expect(saved[0]).toBe('action:next');
  editor.close();

  const sheet = openBindings(saved, () => {}, true);
  expect(sheet.el.querySelector('button')?.textContent).toContain('Next target');
  sheet.close();
  localStorage.clear();
});

it('offers the quick phrases in the slot and stick pickers', () => {
  const words = Array<string>(24).fill('');
  const gestures = defaultGestures(false);
  const editor = openBindings(words, () => {}, false, undefined, gestures);
  editor.el.querySelectorAll('button')[4].click();
  tab('Actions');
  choose('Quick phrases');
  expect(words[4]).toBe('action:quick-chat');
  expect(editor.el.querySelectorAll('button')[4].textContent).toBe('Quick phrases');
  Array.from(editor.el.querySelectorAll('button')).find(b => b.textContent === 'Taps, sticks and touchpad')!.click();
  Array.from(editor.el.querySelectorAll('button')).find(b => b.getAttribute('aria-label') === 'Touchpad Press · Inventory')!.click();
  tab('Actions');
  choose('Quick phrases');
  expect(gestures.touchpad.press).toBe('action:quick-chat');
  editor.close();
});
