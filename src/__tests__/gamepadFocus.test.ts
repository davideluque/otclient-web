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

it('keeps pad focus off editable fields and masks the password on its focus target', () => {
  const scope = document.createElement('section');
  const field = document.createElement('input');
  field.type = 'password';
  field.setAttribute('aria-label', 'Password');
  field.value = 'private';
  field.scrollIntoView = vi.fn();
  scope.appendChild(field);
  document.body.appendChild(scope);
  const rects = vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  try {
    focusAction(scope, Direction.South);
    expect(document.activeElement).not.toBe(field);
    expect(document.activeElement?.getAttribute('role')).toBe('button');
    expect(document.activeElement?.getAttribute('aria-label')).toContain('Password');
    expect(document.activeElement?.textContent).toContain('•••••••');
    expect(document.activeElement?.textContent).not.toContain(field.value);
    focusAction(scope, 'activate');
    expect(document.activeElement?.tagName).toBe('BUTTON');
    expect(document.querySelector('output')?.textContent).toBe('•••••••');
  } finally {
    rects.mockRestore();
    document.querySelector('[data-pad-dialog]')?.remove();
    scope.remove();
  }
});

it('opens the real TV field deliberately from the grid and restores its pad highlight on dismissal', () => {
  document.documentElement.classList.add('tv-layout');
  const scope = document.createElement('section');
  const field = document.createElement('textarea');
  scope.appendChild(field);
  document.body.appendChild(scope);
  const rects = vi.spyOn(Element.prototype,'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  try {
    focusAction(scope,'activate');
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-pad-dialog] button'));
    buttons.find(b => b.textContent === 'q')!.click();
    const nativeKeyboard = buttons.find(b => b.textContent === 'TV keyboard');
    expect(nativeKeyboard).toBeDefined();
    nativeKeyboard!.click();
    expect(field.value).toBe('q');
    expect(document.activeElement).toBe(field);
    document.dispatchEvent(new CustomEvent('keyboardStateChange',{detail:{visibility:false}}));
    expect(document.activeElement).toBe(field); // Voice or USB entry can temporarily hide the keyboard.
    field.blur();
    expect(document.activeElement?.classList.contains('pad-field-target')).toBe(true);
    expect(document.querySelector('[data-pad-dialog]')).toBeNull();
  } finally {
    rects.mockRestore();
    document.querySelector('[data-pad-dialog]')?.remove();
    scope.remove();
    document.documentElement.classList.remove('tv-layout');
  }
});

it('opens the letters page with QWERTY rows and preserves every printable ASCII character across pages', () => {
  const scope = document.createElement('div');
  scope.appendChild(document.createElement('input'));
  document.body.appendChild(scope);
  const rects = vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  try {
    focusAction(scope, 'activate');
    const panel = document.querySelector<HTMLElement>('[data-pad-dialog]')!;
    const seen = new Set<string>();
    const collect = () => panel.querySelectorAll('button').forEach(button => seen.add(button.textContent === 'Space' ? ' ' : button.textContent!));
    const key = (name: string) => Array.from(panel.querySelectorAll('button')).find(b => b.textContent === name)!;
    expect(panel.querySelector('.pad-key-row:nth-child(2)')?.textContent).toBe('qwertyuiop');
    collect();
    key('Shift').click();
    collect();
    key('Symbols').click();
    collect();
    for (let code = 32; code <= 126; code++) expect(seen).toContain(String.fromCharCode(code));
  } finally {
    rects.mockRestore();
    document.querySelector('[data-pad-dialog]')?.remove();
    scope.remove();
  }
});
