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
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,');
  for (const { id } of namedActions) expect(actionIconUrl(id), id).not.toBe('');
  expect(new Set(inks).size).toBe(namedActions.length);
  vi.restoreAllMocks();
});
