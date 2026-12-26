// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { showPopup } from '../lib/ui/popup';
import { observeSurfaces, topSurface } from '../lib/gamepad/focus';

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.runAllTimers(); vi.useRealTimers(); });
const popups = () => Array.from(document.querySelectorAll<HTMLElement>('.gp-popup'));

it('shows a text for a while, with a title if there is one', () => {
  showPopup('Hello');
  expect(popups().map(p => p.textContent)).toEqual(['Hello']);
  expect(popups()[0].getAttribute('role')).toBe('status');
  vi.advanceTimersByTime(3900);
  expect(popups()).toHaveLength(1);
  vi.advanceTimersByTime(200);
  expect(popups()).toHaveLength(0);
  showPopup('Text', { title: 'Title', ms: 9000 });
  expect(Array.from(popups()[0].children, part => part.textContent)).toEqual(['Title', 'Text']);
  vi.advanceTimersByTime(8900);
  expect(popups()).toHaveLength(1);
});

it('keeps one at a time: the newest, for its own time', () => {
  showPopup('Old', { title: 'Old title' });
  vi.advanceTimersByTime(3000);
  showPopup('New');
  expect(popups().map(p => p.textContent)).toEqual(['New']);
  vi.advanceTimersByTime(3000);
  expect(popups()).toHaveLength(1);
  vi.advanceTimersByTime(1100);
  expect(popups()).toHaveLength(0);
});

it('writes text, never markup', () => {
  showPopup('<b>x</b>', { title: '<img src=x>' });
  expect(popups()[0].querySelector('b,img')).toBeNull();
  expect(popups()[0].textContent).toBe('<img src=x><b>x</b>');
});

it('leaves the focus and the panel in front alone', async () => {
  const button = document.body.appendChild(document.createElement('button'));
  button.focus();
  const changed = vi.fn(), observer = observeSurfaces(changed);
  showPopup('Hello', { title: 'Title' });
  await Promise.resolve();
  expect(document.activeElement).toBe(button);
  expect(topSurface()).toBeNull();
  vi.runAllTimers();
  await Promise.resolve();
  expect(changed).not.toHaveBeenCalled();
  observer.disconnect(); button.remove();
});
