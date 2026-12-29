// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { createCharacterCard } from '../lib/characterView';

it.each([
  [42, 'knight', 'Level 42 · Knight'], [1, 'none', 'Level 1 · No vocation'], [8, null, 'Level 8'], [null, null, ''],
] as const)('says who one is: level %s, %s', (level, vocation, facts) => {
  const paint = vi.fn(), card = createCharacterCard({ name: 'Trinity', level, vocation, paint });
  expect(card.querySelector('b')!.textContent).toBe('Trinity');
  expect(card.querySelector('span')!.textContent).toBe(facts);
  expect(paint).toHaveBeenCalledWith(card.querySelector('canvas'));
});
