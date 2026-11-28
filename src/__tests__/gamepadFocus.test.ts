// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { focusAction, neighbour } from '../lib/gamepad/focus';
import { Direction } from '../lib/player';
it('moves around a two-dimensional grid and stays on its edge', () => {
  const rects = [[0,0],[100,0],[0,50],[100,50]].map(([left, top]) => ({left, top, width:80, height:40} as DOMRect));
  expect(neighbour(rects,0,Direction.East)).toBe(1);
  expect(neighbour(rects,1,Direction.South)).toBe(3);
  expect(neighbour(rects,3,Direction.South)).toBe(3);
  expect(neighbour(rects,-1,Direction.West)).toBe(0);
});

it('does not search rendered chat history for navigation surfaces', async () => {
  const { observeSurfaces } = await import('../lib/gamepad/focus');
  const history = document.createElement('div');
  history.className = 'full-chat-messages';
  document.body.appendChild(history);
  const entries = document.createElement('div');
  entries.appendChild(document.createElement('span'));
  const search = vi.spyOn(entries,'querySelectorAll');
  const observer = observeSurfaces(() => {});
  try {
    history.appendChild(entries);
    await Promise.resolve();
    expect(search).not.toHaveBeenCalled();
  } finally { observer.disconnect(); history.remove(); }
});

it('stops the controller text grid at the field maxLength', () => {
  const scope = document.createElement('div');
  const field = document.createElement('input');
  field.type = 'text';
  field.maxLength = 2;
  scope.appendChild(field);
  document.body.appendChild(scope);
  const rects = vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  focusAction(scope, 'activate');
  rects.mockRestore();
  const key = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent === label)!;
  for (let i = 0; i < 3; i++) key('a').click();
  key('Done').click();
  expect(field.value).toBe('aa');
  scope.remove();
});
