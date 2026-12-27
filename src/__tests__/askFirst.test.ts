// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { askFirst } from '../lib/askFirst';
import { focusAction } from '../lib/gamepad/focus';

const yes = () => [...document.querySelectorAll('button')].find(button => button.textContent === 'Forget it')!;

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); });

it('does nothing before the yes, and says afterwards that it is done', () => {
  const run = vi.fn();
  askFirst({ title: 'Forget it?', yes: 'Forget it', run, done: 'It is forgotten.' });
  expect(document.activeElement?.classList.contains('cancel')).toBe(true);
  expect(run).not.toHaveBeenCalled();
  expect(document.querySelector('[role=status]')).toBeNull();
  [...document.querySelectorAll('button')].find(button => button.textContent === 'Forget it')!.click();
  expect(run).toHaveBeenCalledOnce();
  expect(document.querySelector('[role=status]')?.textContent).toBe('It is forgotten.');
});

it('changes nothing on Cancel', () => {
  const run = vi.fn();
  askFirst({ title: 'Forget it?', yes: 'Forget it', run });
  document.querySelector<HTMLElement>('.cancel')!.click();
  expect(run).not.toHaveBeenCalled();
});

it('says when it did not work', async () => {
  askFirst({ title: 'Forget it?', yes: 'Forget it', run: () => Promise.resolve(false), done: 'It is forgotten.', failed: 'It is still there.' });
  yes().click();
  await Promise.resolve(); await Promise.resolve();
  expect(document.querySelector('[role=status]')?.textContent).toBe('It is still there.');
});

it('changes nothing when what it asked about is gone', () => {
  const run = vi.fn();
  let there = true;
  askFirst({ title: 'Forget it?', yes: 'Forget it', run, done: 'It is forgotten.', still: () => there });
  there = false;
  yes().click();
  expect(run).not.toHaveBeenCalled();
  expect(document.querySelector('[role=status]')?.textContent).toContain('Nothing was changed');
});

it('keeps Tab inside, and gives the selection back to what asked', () => {
  document.body.innerHTML = '<button id="asks">Forget…</button>';
  const asks = document.getElementById('asks')!;
  asks.focus();
  askFirst({ title: 'Forget it?', yes: 'Forget it', run: vi.fn() });
  const tab = () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
  tab();
  expect(document.activeElement).toBe(yes());
  tab();
  expect(document.activeElement?.classList.contains('cancel')).toBe(true);
  document.querySelector<HTMLElement>('.cancel')!.click();
  expect(document.activeElement).toBe(asks);
});

it('takes Cancel for a press of the controller when nothing is selected', () => {
  const run = vi.fn();
  askFirst({ title: 'Forget it?', yes: 'Forget it', run });
  const sheet = document.querySelector<HTMLElement>('.action-sheet')!;
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  for (const button of sheet.querySelectorAll('button')) button.setAttribute('tabindex', '0'); // happy-dom knows no `:enabled`.
  (document.activeElement as HTMLElement).blur();
  focusAction(sheet, 'activate');
  expect(run).not.toHaveBeenCalled();
  expect(document.querySelector('.action-sheet')).toBeNull();
});
