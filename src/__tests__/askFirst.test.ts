// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { askFirst } from '../lib/askFirst';

afterEach(() => document.body.replaceChildren());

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
