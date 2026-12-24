// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { keyboardFrame, releaseKeyboard, textEntry } from '../lib/gamepad/textKeyboard';

let field: HTMLInputElement;
let now = 0;
const keyboard = () => document.querySelector<HTMLElement>('.pad-keyboard');
const written = () => keyboard()!.querySelector('output')!.textContent;
const rows = () => [...keyboard()!.querySelectorAll('.pad-chars')].map(row => [...row.querySelectorAll('.pad-char')].map(key => key.textContent).join(''));
const key = (label: string) => [...keyboard()!.querySelectorAll('button')].find(b => b.textContent === label);
const frame = (...held: string[]) => { now += 50; return keyboardFrame(keyboard(), new Set(held), now); };
const tap = (button: string) => { frame(button); frame(); };
function open(type = 'text', data: Record<string, string> = {}) {
  field = document.createElement('input');
  field.type = type;
  Object.assign(field.dataset, data);
  document.body.appendChild(field);
  textEntry(field);
  frame();
}
beforeEach(() => { now += 5000; });
afterEach(() => { document.body.textContent = ''; releaseKeyboard(); });

it('writes capitals while L1 is held, and shows them on the keys', () => {
  open();
  expect(frame('l1', 'cross')).toBe(false); // Cross in the same moment is still free to type.
  expect(rows()[1]).toBe('QWERTYUIOP');
  key('Q')!.click();
  frame();
  expect(rows()[1]).toBe('qwertyuiop');
  key('q')!.click();
  expect(written()).toBe('Qq');
});

it('locks capitals with a double tap, and one more tap unlocks them', () => {
  open();
  tap('l1'); tap('l1');
  expect(rows()[1]).toBe('QWERTYUIOP');
  expect(key('Shift')!.getAttribute('aria-pressed')).toBe('true');
  tap('l1');
  expect(rows()[1]).toBe('qwertyuiop');
  now += 1000;
  tap('l1'); now += 1000; tap('l1'); // Two slow taps are not a double tap.
  expect(rows()[1]).toBe('qwertyuiop');
});

it('changes between letters and symbols with L2 and keeps the selection in its place', () => {
  open();
  key('s')!.focus();
  tap('l2');
  expect(rows()[0]).toBe('!"#$%&\'()*');
  expect(document.activeElement!.textContent).toBe('@');
  tap('l2');
  expect(document.activeElement).toBe(key('s'));
});

it('deletes one character with a tap of square, and everything after a second', () => {
  open();
  for (const letter of 'abcd') key(letter)!.click();
  tap('square');
  expect(written()).toBe('abc');
  for (let ms = 0; ms < 900; ms += 50) frame('square');
  expect(written()).toBe('ab');
  for (let ms = 0; ms < 200; ms += 50) frame('square');
  expect(written()).toBe('');
  key('a')!.click();
  frame('square');
  expect(written()).toBe('a'); // Still the same hold.
});

it('writes a space with R1 only where spaces are allowed', () => {
  open();
  key('a')!.click(); tap('r1');
  expect(written()).toBe('a ');
  key('Cancel')!.click();
  open('number');
  tap('r1');
  expect(written()).toBe('');
  expect(key('Space')).toBeUndefined();
});

it('shows a password only while R2 is held, and never after the controller is gone', () => {
  open('password');
  key('a')!.click(); key('b')!.click();
  expect(written()).toBe('••');
  frame('r2');
  expect(written()).toBe('ab');
  frame();
  expect(written()).toBe('••');
  frame('r2');
  keyboardFrame(null, new Set(['r2']), now); // Something else came on top.
  expect(written()).toBe('••');
  key('Show')!.click(); // With only the d-pad and cross.
  expect(written()).toBe('ab');
});

it('finishes with triangle and Options, or goes on to the next field where there is one', () => {
  open();
  key('a')!.click(); frame('triangle');
  expect(keyboard()).toBeNull();
  expect(field.value).toBe('a');
  open('text', { padNext: 'Next' });
  let went = 0;
  field.addEventListener('pad-next', () => { went++; });
  key('b')!.click(); frame('triangle');
  expect([field.value, went, keyboard()]).toEqual(['b', 1, null]);
  textEntry(field); frame(); frame('options');
  expect([went, keyboard()]).toEqual([1, null]);
});

it('ignores a button that was already down when it opened', () => {
  field = document.createElement('input');
  document.body.appendChild(field);
  textEntry(field);
  frame('triangle'); frame('triangle');
  expect(keyboard()).not.toBeNull();
  frame(); frame('triangle');
  expect(keyboard()).toBeNull();
});
