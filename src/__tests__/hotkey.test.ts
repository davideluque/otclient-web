import { expect, it } from 'vitest';
import { askEachTime, isReady, oncePerPress, parseHotkey, sayHotkey, withName } from '../lib/hotkey';

it('recognizes spells and checks whether they are ready to cast', () => {
  expect(parseHotkey('exura')).toMatchObject({ label: 'exura', ask: false, spell: { name: 'Light Healing' } });
  expect(isReady(parseHotkey('exura'))).toBe(true);
  expect(isReady(parseHotkey('exura sio'))).toBe(false);
  expect(isReady(parseHotkey('no such spell'))).toBe(false);
});

it('knows who a spell is for', () => {
  const friend = parseHotkey(withName('exura sio', 'Best Friend'));
  expect(friend).toMatchObject({ name: 'Best Friend', tag: 'Best Friend', ask: false, spell: { words: 'exura sio' } });
  expect(isReady(friend)).toBe(true);
  expect(oncePerPress(friend)).toBe(false);
  const ask = parseHotkey(askEachTime('exura sio'));
  expect(ask).toMatchObject({ ask: true, tag: 'Ask' });
  expect(isReady(ask)).toBe(false);
  expect(oncePerPress(ask)).toBe(true);
});

it('keeps a text whole, whatever is in it', () => {
  expect(parseHotkey(sayHotkey('A|B', 'exura sio "Me" | x'))).toMatchObject({ label: 'AB', tag: 'AB', text: 'exura sio "Me" | x' });
  expect(parseHotkey(sayHotkey('', 'hello'))).toMatchObject({ label: 'hello', text: 'hello' });
  expect(parseHotkey(sayHotkey('', 'hello')).spell).toBeUndefined();
});
