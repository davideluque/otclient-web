// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { savePlayStyle } from '../lib/playStyle';
import { LAYOUT_EVENT } from '../lib/screenLayout';
import { fingerInUse } from '../lib/ui/fingerInUse';

const root = document.documentElement;
const touch = () => root.classList.contains('touch-input');
const pointer = (pointerType: string, type = 'pointerdown') => window.dispatchEvent(new PointerEvent(type, { pointerType }));
let stop: () => void;
beforeEach(() => {
  root.className = 'computer tv-layout';
  stop = fingerInUse();
});
afterEach(() => {
  stop();
  savePlayStyle('automatic');
  root.className = '';
  document.body.replaceChildren();
  localStorage.clear();
});

it('follows a finger or pen until the mouse moves or presses, ignoring compatibility mouse events', () => {
  pointer('touch','pointermove');
  expect(touch()).toBe(false);
  pointer('touch');
  window.dispatchEvent(new MouseEvent('mousedown'));
  window.dispatchEvent(new MouseEvent('mousemove'));
  expect(touch()).toBe(true);
  pointer('mouse','pointermove');
  expect(touch()).toBe(false);
  pointer('pen');
  expect(touch()).toBe(true);
  pointer('mouse');
  expect(touch()).toBe(false);
});

it('keeps touch while writing and switches back on a key outside the field', () => {
  pointer('touch');
  const field = document.body.appendChild(document.createElement('input'));
  field.dispatchEvent(new KeyboardEvent('keydown', { bubbles:true, code:'Digit1' }));
  expect(touch()).toBe(true);
  document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles:true, code:'Digit1' }));
  expect(touch()).toBe(false);
});

it('respects a fixed choice and leaves phone, tablet and TV alone', () => {
  savePlayStyle('keyboard');
  pointer('touch');
  expect(touch()).toBe(false);
  savePlayStyle('phone');
  pointer('mouse');
  expect(touch()).toBe(true);
  for (const layout of ['', 'tv-layout']) {
    root.className = layout;
    window.dispatchEvent(new Event(LAYOUT_EVENT));
    pointer('pen');
    expect(touch()).toBe(false);
  }
  root.className = 'computer tv-layout';
  window.dispatchEvent(new Event(LAYOUT_EVENT));
  expect(touch()).toBe(true);
  stop();
  pointer('touch');
  expect(touch()).toBe(false);
});
