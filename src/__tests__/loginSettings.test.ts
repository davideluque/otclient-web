// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createLoginSettings } from '../lib/jamera/loginSettings';

let size = 0, music = true, corner: HTMLElement, settings: ReturnType<typeof createLoginSettings>;
const set = vi.fn();
beforeEach(() => {
  size = 0; music = true; set.mockClear();
  corner = document.body.appendChild(document.createElement('div'));
  settings = createLoginSettings([
    { label: 'Interface size', entry: { kind: 'choice', section: 'Display', label: 'Interface size', defaultValue: 0,
      options: [{ value: 0, label: 'Small' }, { value: 1, label: 'Medium' }], get: () => size, set: value => { size = value; set(value); } } },
    { label: 'Music', entry: { kind: 'toggle', section: 'Sound', label: 'Play music', defaultValue: true, get: () => music, set: on => { music = on; } } },
  ], corner);
});
afterEach(() => { settings.destroy(); document.body.replaceChildren(); });
const cog = () => corner.querySelector<HTMLButtonElement>('.login-cog')!;
const panel = () => corner.querySelector<HTMLElement>('[role=dialog]')!;
const item = (text: string) => [...panel().querySelectorAll('button')].find(b => b.textContent === text)!;
const chosen = () => [...panel().querySelectorAll('[aria-pressed=true]')].map(b => b.textContent);

it('opens with the choices in use, and the first of them selected', () => {
  expect(panel().hidden).toBe(true);
  cog().click();
  expect(panel().hidden).toBe(false);
  expect(chosen()).toEqual(['Small', 'On']);
  expect(document.activeElement?.textContent).toBe('Small');
});

it('changes a setting at once', () => {
  cog().click();
  item('Medium').click();
  item('Off').click();
  expect(set).toHaveBeenCalledWith(1);
  expect(music).toBe(false);
  expect(chosen()).toEqual(['Medium', 'Off']);
});

it('follows a change made elsewhere', () => {
  cog().click();
  music = false;
  settings.draw();
  expect(chosen()).toEqual(['Small', 'Off']);
});

it('closes with Done, Escape or a click beside it, and goes back to the cog', () => {
  for (const close of [
    () => item('Done').click(),
    () => panel().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    () => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })),
  ]) {
    cog().click();
    close();
    expect(panel().hidden).toBe(true);
    expect(document.activeElement).toBe(cog());
  }
});
