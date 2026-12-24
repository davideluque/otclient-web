// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { watchFade } from '../lib/ui/gamePanel';

it('drops the fade when deleting text makes a letter fit', () => {
  const letter = document.createElement('textarea');
  let height = 300;
  Object.defineProperties(letter, { clientHeight: { value: 100 }, scrollHeight: { get: () => height } });
  document.body.append(letter);
  const stop = watchFade(letter);
  letter.dispatchEvent(new Event('input'));
  expect(letter.classList.contains('more-below')).toBe(true);
  height = 100;
  letter.dispatchEvent(new Event('input'));
  expect(letter.classList.contains('more-below')).toBe(false);
  stop();
  letter.remove();
});
