// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { actionIconUrl } from '../lib/gamepad/actionIcons';
import { namedActions } from '../lib/gamepad/actions';

it('every action a button can have has a picture of its own', () => {
  const inks: string[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => {
    const at = inks.push('') - 1;
    return { set fillStyle(color: string) { inks[at] += color; }, fillRect() {} };
  }) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(() => inks.at(-1)!);
  const pictures = namedActions.map(({ id }) => actionIconUrl(id));
  expect(pictures).not.toContain('');
  expect(new Set(pictures).size).toBe(namedActions.length);
  vi.restoreAllMocks();
});
