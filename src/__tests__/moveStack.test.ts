// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { askHowMany, closeHowMany } from '../lib/jamera/moveStack';

const release = (held: Partial<Record<'shiftKey' | 'ctrlKey' | 'metaKey', boolean>> = {}) => ({ shiftKey: false, ctrlKey: false, metaKey: false, clientX: 30, clientY: 40, ...held });
const slider = () => document.querySelector<HTMLInputElement>('.action-sheet input')!;
const button = (name: string) => [...document.querySelectorAll<HTMLElement>('.action-sheet button')].find(one => [one.textContent, one.getAttribute('aria-label')].includes(name))!;
const press = (key: string, target: Element = document.activeElement!, init: KeyboardEventInit = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
const move = vi.fn(), chat = vi.fn();
beforeEach(() => { move.mockClear(); chat.mockClear(); document.addEventListener('keydown', chat); });
afterEach(() => { closeHowMany(); document.removeEventListener('keydown', chat); document.body.replaceChildren(); });

it('asks only for a pile, and not with a key for one or for all', () => {
  askHowMany(1, release(), move);
  askHowMany(60, release({ shiftKey: true }), move);
  askHowMany(60, release({ ctrlKey: true }), move);
  askHowMany(60, release({ metaKey: true }), move);
  expect(move.mock.calls).toEqual([[1], [1], [60], [60]]);
  expect(slider()).toBeNull();
});

it('starts with all of them, and Enter takes the number that stands there, wherever the focus is', () => {
  askHowMany(60, release(), move);
  expect(document.activeElement).toBe(slider());
  expect(slider().value).toBe('60');
  button('One less').click();
  press('Enter', button('One less'), { repeat: true });
  expect(move).not.toHaveBeenCalled();
  press('Enter', button('One less'));
  expect(move.mock.calls).toEqual([[59]]);
  expect(slider()).toBeNull();
  askHowMany(60, release(), move);
  press('Enter', document.body);
  expect(move.mock.calls).toEqual([[59], [60]]);
  expect(chat).not.toHaveBeenCalled();
  press('Enter', document.body);
  expect(chat).toHaveBeenCalledOnce(); // It is the chat's again.
});

it('moves the chosen number with the button', () => {
  askHowMany(60, release(), move);
  slider().value = '12';
  slider().dispatchEvent(new Event('input'));
  button('Move').click();
  expect(move.mock.calls).toEqual([[12]]);
});

it('moves nothing when it is closed, and asks only the newest question', () => {
  const first = vi.fn();
  askHowMany(5, release(), first);
  askHowMany(7, release(), move);
  expect(document.querySelectorAll('.action-sheet')).toHaveLength(1);
  press('Enter', button('Cancel'));
  expect(slider()).not.toBeNull(); // The browser makes a click on Cancel of it.
  button('Cancel').click();
  askHowMany(7, release(), move);
  press('Escape', document.body);
  expect(slider()).toBeNull();
  askHowMany(7, release(), move);
  closeHowMany();
  press('Enter', document.body);
  expect([first, move].map(mock => mock.mock.calls)).toEqual([[], []]);
});
