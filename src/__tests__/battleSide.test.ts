// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { battleSideSetting } from '../lib/battleSide';

afterEach(() => { localStorage.clear(); document.documentElement.className = ''; });

it('the battle list stands at the right, moves at once, and stays where the player put it', () => {
  const setting = battleSideSetting();
  expect(setting.get()).toBe(0);
  expect(document.documentElement.classList.contains('battle-left')).toBe(false);
  setting.set(1);
  expect(document.documentElement.classList.contains('battle-left')).toBe(true);
  document.documentElement.className = '';
  expect(battleSideSetting().get()).toBe(1);
  expect(document.documentElement.classList.contains('battle-left')).toBe(true);
});
