// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { buttonName } from '../lib/gamepad/buttonNames';
import type { OutfitWindow } from '../lib/net/common/types';
import { openOutfitPane } from '../lib/outfitPane';
import type { PadInput } from '../lib/ui/gamePanel';

const root = document.documentElement;
const offered: OutfitWindow = {
  canApply: true,
  current: { lookType: 129, head: 20, body: 2, legs: 3, feet: 4, addons: 0, mount: 9 },
  choices: [{ lookType: 128, name: 'Citizen', addons: 3 }, { lookType: 129, name: 'Hunter', addons: 0 }],
};
function open(over: Partial<OutfitWindow> = {}) {
  root.classList.add('pad-input');
  const paint = vi.fn(() => true), onWear = vi.fn(), onClose = vi.fn();
  openOutfitPane({ ...offered, ...over }, { paint, onWear, onClose, buttonName: () => buttonName });
  const el = document.querySelector<HTMLElement>('.outfit-dialog')!;
  const press = (...inputs: PadInput[]) => {
    for (const input of inputs) el.dispatchEvent(new CustomEvent('pad-input', { cancelable: true, detail: { input, repeat: false } }));
  };
  const text = (selector: string) => el.querySelector(selector)?.textContent;
  const key = (name: string) => el.querySelector('.gp-list')!.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  return { el, paint, onWear, onClose, press, text, key, tab: () => text('.gp-tabs [aria-pressed=true]') };
}
afterEach(() => { document.body.replaceChildren(); root.className = ''; });

it('starts on the outfit worn and shows every move at once', () => {
  const t = open();
  expect(t.text('[aria-selected=true]')).toBe('Hunter');
  t.press('up');
  expect(t.paint).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ lookType: 128 }), 2);
  t.press('l1', 'l1', 'l1', 'l1', 'down');
  expect(t.tab()).toBe('Head');
  expect(t.paint).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ head: 39 }), 2);
  t.press('r2');
  expect(t.paint).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), 1);
  expect(t.onWear).not.toHaveBeenCalled();
});
it('the select button wears the look from every part, and the line names three buttons', () => {
  const t = open();
  for (let i = 0; i < 6; i++) { t.press('activate', 'r1'); }
  expect(t.onWear).toHaveBeenCalledTimes(6);
  expect(t.onWear).toHaveBeenLastCalledWith(offered.current);
  expect(t.text('.gp-hints')).toBe(buttonName('square') + 'Random' + buttonName('circle') + 'Back' + buttonName('cross') + 'OK');
});
it('puts on only addons the player has, and keeps the mount', () => {
  const t = open();
  t.press('up', 'r1');
  expect(t.tab()).toBe('Addons');
  t.press('right', 'down', 'right', 'left', 'activate');
  expect(t.onWear).toHaveBeenLastCalledWith({ ...offered.current, lookType: 128, addons: 1 });
  t.press('l1', 'down', 'activate');
  expect(t.onWear).toHaveBeenLastCalledWith({ ...offered.current, addons: 0 });
});
it('changing addons of one outfit leaves those of another', () => {
  const t = open({ current: { ...offered.current, lookType: 128, addons: 3 }, choices: [offered.choices[0], { lookType: 129, name: 'Hunter', addons: 1 }] });
  t.press('down', 'r1', 'left', 'activate');
  expect(t.onWear).toHaveBeenLastCalledWith({ ...offered.current, addons: 0 });
  t.press('l1', 'up', 'activate');
  expect(t.onWear).toHaveBeenLastCalledWith({ ...offered.current, lookType: 128, addons: 2 });
});
it('has no addons tab where no outfit has any', () => {
  expect(open({ choices: [{ lookType: 128, name: 'Citizen', addons: 0 }] }).text('.gp-tabs')).not.toContain('Addons');
});
it('arrow keys reach the tabs from the first row', () => {
  const t = open();
  t.key('ArrowUp'); t.key('ArrowUp');
  expect(document.activeElement?.textContent).toBe('Outfit');
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
  expect(document.activeElement?.textContent).toBe('Addons');
});
it('arrow keys on the OK button do not change the look', () => {
  const t = open();
  const wear = [...t.el.querySelectorAll('button')].find(b => b.textContent === 'OK')!;
  wear.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
  wear.click();
  expect(t.onWear).toHaveBeenCalledWith(offered.current);
});
it('back leaves without wearing anything', () => {
  const t = open();
  t.press('square', 'back');
  expect(t.onClose).toHaveBeenCalledOnce();
  expect(t.onWear).not.toHaveBeenCalled();
});
it('shows an outfit the server does not let the player change, and nothing to wear', () => {
  const t = open({ canApply: false });
  t.press('triangle', 'activate', 'square');
  expect(t.onWear).not.toHaveBeenCalled();
  expect(t.text('.gp-hints')).toBe(buttonName('circle') + 'Back');
  expect(t.text('.gp-list')).toContain('does not let you change');
  expect([...t.el.querySelectorAll('button')].map(b => b.textContent)).not.toContain('OK'); // Nor for a mouse.
});
