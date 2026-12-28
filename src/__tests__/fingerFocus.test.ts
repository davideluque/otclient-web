/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { noFocusAfterFinger } from '../lib/ui/fingerFocus';

let stop = (): void => {};
const one = (selector: string): HTMLElement => document.querySelector<HTMLElement>(selector)!;
const press = (pointerType: string): void => {
  const e = new Event('pointerdown', { bubbles: true });
  Object.defineProperty(e, 'pointerType', { value: pointerType });
  one('button').dispatchEvent(e);
};
beforeEach(() => { document.body.innerHTML = '<button></button><input>'; stop = noFocusAfterFinger(); });
afterEach(() => { stop(); document.documentElement.className = ''; });

it('leaves no focus on a button after a finger, also when a closed window gives it back', () => {
  press('touch');
  one('button').focus();
  expect(document.activeElement).toBe(document.body);
  one('input').focus();
  expect(document.activeElement).toBe(one('input'));
});

it('keeps it for a mouse, a keyboard and a controller', () => {
  press('mouse');
  one('button').focus();
  expect(document.activeElement).toBe(one('button'));
  one('button').blur();
  press('touch');
  document.dispatchEvent(new Event('keydown'));
  one('button').focus();
  expect(document.activeElement).toBe(one('button'));
  one('button').blur();
  press('touch');
  document.documentElement.classList.add('pad-input');
  one('button').focus();
  expect(document.activeElement).toBe(one('button'));
});
