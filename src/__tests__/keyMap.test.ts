// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest';
import { keyOf } from '../lib/gamepad/bindings';
import { touchSlots } from '../lib/gamepad/touchNames';
import { createKeyMap, fixedKey, keyLabel, keyRows, keysKey, modifiers, placeOf } from '../lib/keyMap';

beforeEach(() => localStorage.clear());

function start(mac = false) {
  const words = Array<string>(24).fill(''), repeat = Array<boolean>(24).fill(false);
  const keys = createKeyMap(words, repeat, mac);
  keys.load('one');
  return { words, repeat, keys };
}
const storage = keyOf(keysKey, 'one');

it('uses the physical position and only one modifier, including on another layout', () => {
  for (let mask = 0; mask < 16; mask++) {
    const where = placeOf({ code: 'KeyF', shiftKey: !!(mask & 1), ctrlKey: !!(mask & 2), altKey: !!(mask & 4), metaKey: !!(mask & 8) });
    expect(where).toBe(new Map([[0,'KeyF'],[1,'Shift+KeyF'],[2,'Ctrl+KeyF'],[4,'Alt+KeyF']]).get(mask) ?? '');
  }
  expect(keyLabel('Shift+KeyF', new Map([['KeyF', 'é']]))).toBe('Shift + É');
  expect(keyLabel('Ctrl+KeyF')).toBe('Ctrl + F');
});

it('starts with five game actions and leaves N free', () => {
  const { keys } = start();
  expect(['KeyR','Space','KeyI','KeyM','Alt+KeyQ','KeyN'].map(place => keys.binding(place)))
    .toEqual(['action:next-set','action:attack','action:inventory','action:map','action:loot-nearby','']);
  expect(start(true).keys.binding('Alt+KeyQ')).toBe('');
  expect(localStorage.length).toBe(0);
});

it.each([false, true])('protects every fixed and browser key, including on load, Mac %s', mac => {
  const ctrl = 'N T W Q R L C X V Z'.split(' ').map(c => 'Key' + c).concat('Digit0 Minus Equal Semicolon Space Escape Tab F4 F5 F6 F11 F12'.split(' '));
  const alt = 'D E F B H S T V'.split(' ').map(c => 'Key' + c).concat('Space Tab Escape Backquote'.split(' '), Array.from({length:12}, (_,i) => 'F' + (i+1)));
  const blocked: string[] = [];
  for (const prefix of modifiers) for (const code of keyRows.flat()) {
    const place = prefix + code;
    const browser = prefix === 'Ctrl+' && (mac || ctrl.includes(code)) || prefix === 'Alt+' && (mac || alt.includes(code));
    const fixed = ['Escape','Enter','ShiftLeft','ShiftRight','AltLeft','ControlLeft','MetaLeft','Tab','CapsLock','F11','F12'].includes(code)
      || code.startsWith('Arrow') || place === 'F10' || (!prefix || prefix === 'Shift+') && /^Key[WASDQEZC]$/.test(code);
    expect(fixedKey(place, mac) === 'browser', place).toBe(browser);
    expect(!!fixedKey(place, mac), place).toBe(browser || fixed);
    if (browser || fixed) blocked.push(place);
  }
  for (const prefix of modifiers) {
    const places = blocked.filter(place => place.startsWith(prefix) && !!prefix === place.includes('+'));
    localStorage.setItem(storage, JSON.stringify({keys:Object.fromEntries(places.map(place => [place,'exura']))}));
    const { keys } = start(mac);
    for (const place of places) {
      expect(keys.binding(place), place).toBe('');
      expect(keys.assign(place, 'exura'), place).toBe(false);
    }
  }
  expect(['KeyW','Shift+KeyW','Shift+KeyQ','Shift+ArrowUp','Enter','Shift+Enter','Escape','F10'].map(place => fixedKey(place, mac)))
    .toEqual(['walk','turn','walk','walk','chat','stay','stop','help']);
  if (!mac) expect([fixedKey('Ctrl+ArrowUp', mac), fixedKey('Alt+ArrowUp', mac)]).toEqual(['turn','walk']);
});

it('the two rows share the ring, the number with Shift always reaches set two, and reset leaves both alone', () => {
  const { keys, words, repeat } = start();
  touchSlots.forEach((slot, i) => {
    const n = i + 1;
    keys.assign('F' + n, 'exura', true);
    keys.assign('Shift+Digit' + n, 'exori');
    words[12 + slot] = 'utevo lux';
    expect([words[slot], words[6 + slot], repeat[slot]]).toEqual(['exura','exori',true]);
    expect(keys.binding('Digit' + n)).toBe('exura');
    expect(keys.repeats('Digit' + n)).toBe(true);
    expect(keys.binding('F' + n, 2)).toBe('utevo lux');
    expect(keys.binding('Shift+Digit' + n, 2)).toBe('exori');
    expect(keys.binding('Shift+F' + n)).toBe('');
  });
  expect(localStorage.length).toBe(0);
  keys.reset();
  expect(keys.binding('F6')).toBe('exura');
  expect(keys.repeats('Digit6')).toBe(true);
});

it('writes only differences and repeatable spells, per character', () => {
  const { keys } = start();
  keys.assign('KeyR', '');
  keys.assign('Shift+KeyG', 'action:next-set', true);
  keys.assign('KeyN', 'exura', true);
  keys.assign('Ctrl+KeyS', 'item:self:266', true);
  keys.assign('KeyI', 'exori', true);
  keys.assign('KeyI', 'action:inventory');
  expect(JSON.parse(localStorage.getItem(storage)!)).toEqual({
    keys:{ KeyR:'', 'Shift+KeyG':'action:next-set', KeyN:'exura', 'Ctrl+KeyS':'item:self:266' }, repeat:['KeyN'],
  });
  keys.load('two');
  expect(keys.find('action:next-set')).toBe('KeyR');
  expect(keys.repeats('KeyN')).toBe(false);
  keys.load('one');
  expect(keys.find('action:next-set')).toBe('Shift+KeyG');
  expect(keys.binding('KeyR')).toBe('');
  expect(keys.repeats('KeyN')).toBe(true);
  keys.reset();
  expect(localStorage.getItem(storage)).toBeNull();
});

it('drops bad places and bindings without losing good ones or clearing a default', () => {
  for (const raw of ['{','null','false','[]','{"keys":1,"repeat":{}}']) {
    localStorage.setItem(storage, raw);
    expect(start().keys.binding('KeyI')).toBe('action:inventory');
  }
  localStorage.setItem(storage, JSON.stringify({
    keys: { KeyR:42, KeyI:'action:old', KeyM:'unknown', KeyF:'exura', KeyG:'item:use:0', KeyH:'exura sio',
      KeyJ:'say:bad', Digit1:'exori', KeyK:'say:Hi|hello', KeyL:['exori'], 'Shift+Ctrl+KeyU':'exori', constructor:'exori', Other:'exura' },
    repeat:['KeyF','KeyK','KeyJ','Digit1','Other',2,null],
  }));
  const { keys } = start();
  expect(keys.binding('KeyR')).toBe('action:next-set');
  keys.assign('KeyN', '');
  expect(JSON.parse(localStorage.getItem(storage)!)).toEqual({ keys:{KeyF:'exura', KeyK:'say:Hi|hello'}, repeat:['KeyF'] });
});

it('counts ASCII JSON bytes and refuses an overflow without changing the last good keys', () => {
  const { keys } = start();
  const text = 'say:|'+ 'é'.repeat(250);
  expect(keys.assign('KeyF', text)).toBe(true);
  expect(keys.assign('KeyG', text)).toBe(true);
  const before = localStorage.getItem(storage)!;
  expect(before.length).toBeLessThanOrEqual(3500);
  expect(before).toMatch(/^[ -~]+$/);
  expect(keys.assign('KeyR', text)).toBe(false);
  expect(localStorage.getItem(storage)).toBe(before);
  expect(keys.binding('KeyR')).toBe('action:next-set');
  expect(start().keys.binding('KeyG')).toBe(text);
});
