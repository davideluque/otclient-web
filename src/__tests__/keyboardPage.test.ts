// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openBindings } from '../lib/gamepad/editor';
import { closeDialog } from '../lib/gamepad/focus';
import { createPresets } from '../lib/gamepad/presets';
import { touchSlots } from '../lib/gamepad/touchNames';
import { createKeyMap } from '../lib/keyMap';

beforeEach(() => {
  localStorage.clear();
  document.documentElement.classList.add('computer');
});
afterEach(() => {
  document.querySelectorAll('[data-pad-dialog]').forEach(closeDialog);
  document.documentElement.classList.remove('computer');
  vi.restoreAllMocks();
  localStorage.clear();
});

function open(mac = false, itemChoices?: string[]) {
  const presets = createPresets(), { words, repeat } = presets;
  presets.load('one');
  const keys = createKeyMap(words, repeat, mac);
  keys.load('one');
  const change = vi.fn(presets.save);
  const panel = openBindings(words, change, { touch:{ keys }, repeatSlots:repeat, presets, itemChoices });
  return { panel, keys, change, presets };
}
const button = (text: string) => [...document.querySelectorAll('button')].find(el => el.textContent === text)!;
const key = (label: string) => document.querySelector<HTMLButtonElement>(`.key-board button[aria-label^="${label}:"]`)!;
const status = () => document.querySelector('[role=status]')!.textContent;
const press = (code: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { bubbles:true, cancelable:true, code, ...init });
  (document.activeElement ?? document.body).dispatchEvent(e);
  return e.defaultPrevented;
};
const heal = () => {
  button('Healing').click();
  document.querySelector<HTMLButtonElement>('[data-words=exura]')!.click();
};

it('chooses by position, shows the current binding, and keeps text entry and closed pages out of it', () => {
  const { keys, panel, change } = open();
  expect(document.querySelectorAll('.key-board [tabindex="0"]')).toHaveLength(1);
  expect(press('KeyF', {key:'z', shiftKey:true})).toBe(true);
  expect(button('Shift + key').getAttribute('aria-selected')).toBe('true');
  heal();
  button('Repeat while held').click();
  expect(key('Shift + F').getAttribute('aria-label')).toBe('Shift + F: Light Healing, repeats');
  expect(keys.binding('KeyF')).toBe('');
  button('Take off').click();
  expect(keys.binding('Shift+KeyF')).toBe('');
  press('Space');
  expect(key('Space').getAttribute('aria-pressed')).toBe('true');
  button('Custom').click();
  const field = document.querySelector<HTMLInputElement>('[aria-label="Say this"]')!;
  field.focus();
  expect(press('KeyR')).toBe(false);
  field.value = 'hello';
  button('Use this text').click();
  expect(keys.binding('Space')).toBe('say:|hello');
  expect(button('Repeat while held').disabled).toBe(true);
  expect(change).not.toHaveBeenCalled();
  panel.close();
  expect(press('KeyF')).toBe(false);
});

it('edits the ring on either row, and resets other keys only after a second press', () => {
  const { keys, presets, change } = open();
  key('F2').click();
  heal();
  button('Repeat while held').click();
  expect(change).toHaveBeenCalledTimes(2);
  expect(presets.words[touchSlots[1]]).toBe('exura');
  expect(key('2').getAttribute('aria-label')).toBe('2: Light Healing, repeats');
  press('KeyR');
  heal();
  expect(status()).toBe('Next set has no key now. You find it under Actions.');
  press('KeyN');
  button('Actions').click();
  button('Next set').click();
  expect(keys.find('action:next-set')).toBe('KeyN');
  const reset = button('Keys as at the start');
  reset.click();
  expect(keys.binding('KeyR')).toBe('exura');
  reset.click();
  expect(keys.find('action:next-set')).toBe('KeyR');
  expect(keys.binding('KeyN')).toBe('');
  expect(keys.repeats('F2')).toBe(true);
});

it('explains fixed keys, shows the system list and keeps other combinations free', () => {
  const { keys } = open();
  press('KeyW');
  expect(status()).toBe('W walks. Choose another key.');
  press('KeyS', {ctrlKey:true});
  expect(key('Ctrl + T').disabled).toBe(true);
  expect(key('Ctrl + S').disabled).toBe(false);
  expect(document.querySelector('.key-note')?.textContent).toBe('Faint keys belong to the browser or the system.');
  press('KeyT', {ctrlKey:true});
  expect(status()).toContain('belongs to the browser');
  heal();
  expect(keys.binding('Ctrl+KeyS')).toBe('exura');
  expect(press('KeyF', {altKey:true, ctrlKey:true})).toBe(false);
  expect(key('Ctrl + S').getAttribute('aria-pressed')).toBe('true');
});

it('on Mac the Ctrl and Alt tabs are entirely unavailable', () => {
  open(true);
  for (const name of ['Ctrl + key','Alt + key']) {
    button(name).click();
    expect(document.querySelector('.key-board button:enabled')).toBeNull();
    expect(document.querySelector('.key-note')?.textContent).toContain('Not tried on a Mac yet');
  }
});

it('remembers Ring but opens the keyboard for an item and offers its uses after choosing a key', () => {
  const first = open();
  button('Ring').click();
  expect(document.querySelectorAll('.pad-spot')).toHaveLength(6);
  first.panel.close();
  const second = open();
  expect(document.querySelector('.pad-spot')).not.toBeNull();
  second.panel.close();
  const { panel, keys } = open(false, ['item:self:266','item:target:266']);
  press('KeyN');
  button('On yourself').click();
  expect(keys.binding('KeyN')).toBe('item:self:266');
  expect(panel.el.isConnected).toBe(false);
  const single = open(false, ['item:use:266']);
  key('G').click();
  expect(single.keys.binding('KeyG')).toBe('item:use:266');
  expect(single.panel.el.isConnected).toBe(false);
});

it('changes presets without changing the independent keys', () => {
  const { keys, presets } = open();
  press('KeyN');
  heal();
  button('Change').click();
  button('New preset').click();
  document.querySelector<HTMLInputElement>('[aria-label=Name]')!.value = 'Second';
  button('Use this name').click();
  expect(document.querySelector('.key-foot')?.textContent).toContain('Preset: Second');
  button('Change').click();
  button('Next preset').click();
  expect(presets.active).toBe(0);
  expect(keys.binding('KeyN')).toBe('exura');
});

it('leaves the phone and controller pages without the switch or Next set', () => {
  document.documentElement.classList.remove('computer');
  const phone = open();
  expect(button('Keyboard')).toBeUndefined();
  phone.panel.close();
  document.documentElement.classList.add('computer');
  const panel = openBindings(phone.presets.words, vi.fn());
  expect(button('Keyboard')).toBeUndefined();
  panel.el.querySelector<HTMLButtonElement>('[data-spot="0"]')!.click();
  button('Actions').click();
  expect(button('Next set')).toBeUndefined();
  expect(button('Next preset')).toBeDefined();
});

it('finishes an item assignment without sending the same press on to the game', () => {
  const { panel, keys } = open(false, ['item:use:266']);
  const game = vi.fn();
  window.addEventListener('keydown', game);
  try {
    expect(press('KeyS', {ctrlKey:true})).toBe(true);
    expect(panel.el.isConnected).toBe(false);
    expect(keys.binding('Ctrl+KeyS')).toBe('item:use:266');
    expect(game).not.toHaveBeenCalled();
  } finally { window.removeEventListener('keydown', game); }
});

it('leaves the name picker in charge until it closes', () => {
  const { keys } = open();
  button('Healing').click();
  document.querySelector<HTMLButtonElement>('[data-words="exura sio"]')!.click();
  expect(press('KeyG')).toBe(false);
  button('Ask me each time').click();
  expect(keys.binding('KeyF')).toBe('exura sio "?"');
  expect(button('Repeat while held').disabled).toBe(true);
});

it('updates the displayed label when the layout arrives, keeping the code', async () => {
  Object.defineProperty(navigator, 'keyboard', { configurable:true, value:{ getLayoutMap: async () => new Map([['KeyF','é']]) } });
  try {
    const { keys } = open();
    await vi.waitFor(() => expect(key('É')).not.toBeNull());
    expect(key('É').getAttribute('aria-pressed')).toBe('true');
    heal();
    expect(keys.binding('KeyF')).toBe('exura');
  } finally { Reflect.deleteProperty(navigator, 'keyboard'); }
});

it('keeps the previous hotkey and explains when the new one would not fit', () => {
  const { keys } = open();
  const text = 'say:|' + 'é'.repeat(250);
  expect(keys.assign('KeyF', text)).toBe(true);
  expect(keys.assign('KeyG', text)).toBe(true);
  press('KeyR');
  button('Custom').click();
  document.querySelector<HTMLInputElement>('[aria-label="Say this"]')!.value = 'é'.repeat(100);
  button('Use this text').click();
  expect(status()).toBe('There is no room for this hotkey.');
  expect(key('R').getAttribute('aria-label')).toBe('R: Next set');
  expect(keys.binding('KeyR')).toBe('action:next-set');
});

it('opens from the action bar on the chosen key and edits the displayed set even after using Ring', () => {
  localStorage.setItem('otclient.hotkeysPage', 'ring');
  const words = Array<string>(24).fill(''), keys = createKeyMap(words, Array(24).fill(false), false);
  keys.assign('Digit2', 'utevo lux');
  const change = vi.fn();
  const panel = openBindings(words, change, { touch:{ keys, place:'Digit2', set:2 } });
  expect(key('2').getAttribute('aria-pressed')).toBe('true');
  expect(key('2').getAttribute('aria-label')).toBe('2: Empty');
  heal();
  button('Repeat while held').click();
  expect(keys.binding('Digit2')).toBe('utevo lux');
  expect(keys.binding('Digit2',2)).toBe('exura');
  expect(keys.repeats('Digit2',2)).toBe(true);
  panel.close();
  openBindings(words, change, { touch:{ keys, place:'Shift+Digit2', set:2 } });
  expect(button('Shift + key').getAttribute('aria-selected')).toBe('true');
  expect(key('Shift + 2').getAttribute('aria-pressed')).toBe('true');
  heal();
  expect(keys.binding('Digit2',1)).toBe('exura');
});
