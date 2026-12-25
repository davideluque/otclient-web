// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { resetButtonNames, setDetectedPad } from '../lib/gamepad/buttonNames';
import { setMissingButtons } from '../lib/ui/gamePanel';
import { keyboardFrame, releaseKeyboard, textEntry } from '../lib/gamepad/textKeyboard';

let field: HTMLInputElement;
let now = 0;
const keyboard = () => document.querySelector<HTMLElement>('.pad-keyboard');
const written = () => keyboard()!.querySelector('output')!.textContent;
const rows = () => [...keyboard()!.querySelectorAll('.pad-key-row')].map(row => [...row.querySelectorAll('.pad-char')].map(key => key.textContent).join(''));
const name = (button: Element) => button.getAttribute('aria-label') ?? button.textContent;
const key = (label: string) => [...keyboard()!.querySelectorAll('button')].find(b => name(b) === label);
/** What Shift and Symbols say about themselves. */
const pressed = () => [...keyboard()!.querySelectorAll('[aria-pressed=true]')].map(name);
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

it('is laid out like a real keyboard, with Done where Enter is (#902)', () => {
  open();
  const names = [...keyboard()!.querySelectorAll('.pad-key-row')].map(row => [...row.querySelectorAll('button')].map(name).join(' '));
  expect(names).toEqual(['1 2 3 4 5 6 7 8 9 0 - = Delete', 'q w e r t y u i o p [ ] \\', "a s d f g h j k l ; ' Done", 'Shift z x c v b n m , . /', 'Symbols Space Back']);
  expect(keyboard()!.querySelector('.gp-hints')).toBeNull();
});

it('writes capitals and symbols while L1 and L2 are held, and shows them on the keys', () => {
  open();
  const type = (char: string, ...held: string[]) => { expect(frame(...held)).toBe(false); key(char)!.click(); frame(); };
  type('H', 'l1'); type('i'); type('!', 'l2'); // Cross in the same moment is still free to type.
  expect(written()).toBe('Hi!');
  tap('r1');
  for (const char of 'See') type(char, ...char === 'S' ? ['l1'] : []);
  expect(written()).toBe('Hi! See');
  frame('l1');
  expect([rows()[0], rows()[1], pressed()]).toEqual(['1234567890-=', 'QWERTYUIOP[]\\', ['Shift']]);
  frame('l2');
  expect([rows()[0], rows()[3], pressed()]).toEqual(['!@#$%^&*()_+', 'zxcvbnm<>?', ['Symbols']]);
  frame();
  expect([rows()[0], pressed()]).toEqual(['1234567890-=', []]);
});

it('keeps Shift or Symbols on only after Cross on the key itself, and no double tap does it', () => {
  open();
  tap('l1'); tap('l1');
  expect(pressed()).toEqual([]);
  key('Shift')!.click();
  tap('l1'); // Holding does not take the choice back.
  expect([rows()[1], pressed()]).toEqual(['QWERTYUIOP[]\\', ['Shift']]);
  key('Symbols')!.click();
  tap('l2'); tap('l2');
  expect([rows()[3], pressed()]).toEqual(['ZXCVBNM<>?', ['Shift', 'Symbols']]);
  key('Shift')!.click(); key('Symbols')!.click();
  expect([rows()[1], pressed()]).toEqual(['qwertyuiop[]\\', []]);
});

it('keeps the selected key where it is when the characters change', () => {
  open();
  const two = key('2')!;
  two.focus();
  frame('l2');
  expect([document.activeElement, two.textContent]).toEqual([two, '@']);
  frame();
  expect([document.activeElement, two.textContent]).toEqual([two, '2']);
});

it('names on each key the button of the pad in use', () => {
  document.documentElement.classList.add('pad-input');
  setDetectedPad('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)');
  open('text', { padSend: 'Send' });
  const drawn = () => [...keyboard()!.querySelectorAll('button')].filter(b => b.querySelector('.gp-key')).map(b => b.textContent);
  expect(drawn()).toEqual(['DeleteX', 'DoneY', 'ShiftLB', 'SymbolsLT', 'SpaceRB', 'SendRT', 'BackB']);
  setDetectedPad('DualSense (Vendor: 054c Product: 0ce6)');
  expect(drawn()).toEqual(['Delete□', 'Done△', 'ShiftL1', 'SymbolsL2', 'SpaceR1', 'SendR2', 'Back○']);
  expect(key('Space')).toBeDefined(); // Its name stays the word.
  key('Back')!.click();
  setMissingButtons(['triangle', 'l1']);
  open();
  expect(drawn().slice(0, 3)).toEqual(['Delete□', 'DoneOptions', 'SymbolsL2']);
  document.documentElement.classList.remove('pad-input');
  setMissingButtons([]);
  resetButtonNames();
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

it('deletes everything with Cross held on Delete too, for a remote or a pad without square', () => {
  open();
  for (const letter of 'abc') key(letter)!.click();
  for (let ms = 0; ms < 1200; ms += 50) frame('cross'); // On a letter it only types.
  expect(written()).toBe('abc');
  frame();
  key('Delete')!.focus();
  expect(frame('cross')).toBe(false); // The press itself deletes one character, like every key.
  for (let ms = 0; ms < 1000; ms += 50) frame('cross');
  expect(written()).toBe('');
});

it('writes a space with R1 only where spaces are allowed', () => {
  open();
  key('a')!.click(); tap('r1');
  expect(written()).toBe('a ');
  key('Back')!.click();
  expect(field.value).toBe('');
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
