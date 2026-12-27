// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { askHowMany, closeHowMany } from '../lib/jamera/moveStack';

const keys = (held: Partial<Record<'shiftKey' | 'ctrlKey' | 'metaKey', boolean>> = {}) => ({ shiftKey: false, ctrlKey: false, metaKey: false, ...held });
const slider = () => document.querySelector<HTMLInputElement>('.action-sheet input')!;
const enter = () => slider().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
afterEach(() => { closeHowMany(); document.body.replaceChildren(); });

it('asks only for a stack, and not with a key for one or all', () => {
  const move = vi.fn();
  askHowMany(1, keys(), move);
  askHowMany(60, keys({ shiftKey: true }), move);
  askHowMany(60, keys({ ctrlKey: true }), move);
  askHowMany(60, keys({ metaKey: true }), move);
  expect(move.mock.calls).toEqual([[1], [1], [60], [60]]);
  expect(slider()).toBeNull();
});

it('starts with all of them, and moves the chosen number once with Enter or the button', () => {
  const move = vi.fn(), chat = vi.fn();
  document.addEventListener('keydown', chat);
  askHowMany(60, keys(), move);
  expect(document.activeElement).toBe(slider());
  expect(slider().value).toBe('60');
  slider().value = '12';
  slider().dispatchEvent(new Event('input'));
  enter();
  expect(move.mock.calls).toEqual([[12]]);
  expect(chat).not.toHaveBeenCalled();
  document.removeEventListener('keydown', chat);
  askHowMany(60, keys(), move);
  document.querySelector<HTMLElement>('.action-sheet .gp-list button')!.click();
  expect(move.mock.calls).toEqual([[12], [60]]);
  expect(slider()).toBeNull();
});

it('moves nothing when it is closed, and asks only the newest question', () => {
  const first = vi.fn(), second = vi.fn();
  askHowMany(5, keys(), first);
  askHowMany(7, keys(), second);
  expect(document.querySelectorAll('.action-sheet')).toHaveLength(1);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(slider()).toBeNull();
  expect(first).not.toHaveBeenCalled();
  expect(second).not.toHaveBeenCalled();
});
