// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { showActionSheet } from '../lib/actionSheet';

afterEach(() => {
  document.body.replaceChildren();
});

function sheetButton(label: string): HTMLButtonElement {
  const button = [...document.querySelectorAll<HTMLButtonElement>('.action-sheet button')]
    .find((b) => b.textContent === label);
  expect(button).toBeDefined();
  return button!;
}

describe('showActionSheet', () => {
  it('renders title + one button per action and fires the tapped action, closing itself', () => {
    const loot = vi.fn();
    const look = vi.fn();
    showActionSheet({ title: '#2853', actions: [
      { label: 'Loot', onSelect: loot },
      { label: 'Look', onSelect: look },
    ] });

    expect(document.querySelector('.action-sheet .title')?.textContent).toBe('#2853');
    sheetButton('Loot').click();
    expect(loot).toHaveBeenCalledTimes(1);
    expect(look).not.toHaveBeenCalled();
    expect(document.querySelector('.action-sheet-backdrop')).toBeNull();
  });

  it('Cancel closes without selecting', () => {
    const onSelect = vi.fn();
    showActionSheet({ actions: [{ label: 'Drop', onSelect }] });
    sheetButton('Cancel').click();
    expect(onSelect).not.toHaveBeenCalled();
    expect(document.querySelector('.action-sheet-backdrop')).toBeNull();
  });

  it('a backdrop tap closes; a tap inside the sheet body does not', () => {
    const handle = showActionSheet({ title: 'stay', actions: [{ label: 'A', onSelect: () => {} }] });
    (document.querySelector('.action-sheet .title') as HTMLElement).click();
    expect(document.querySelector('.action-sheet-backdrop')).not.toBeNull();
    (handle.el as HTMLElement).click();
    expect(document.querySelector('.action-sheet-backdrop')).toBeNull();
  });

  it('close() removes it programmatically', () => {
    const handle = showActionSheet({ actions: [] });
    handle.close();
    expect(document.querySelector('.action-sheet-backdrop')).toBeNull();
  });
});

describe('a sheet opened by a finger that is still down', () => {
  const box = (top: number) => vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockReturnValue({ left: 0, right: innerWidth, top, bottom: innerHeight } as DOMRect);
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  const lift = () => new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });

  it('takes no choice from lifting it, on an entry or beside the sheet, but does from the next press', () => {
    const onSelect = vi.fn();
    const sheet = showActionSheet({ actions: [{ label: 'Pick up', onSelect }], finger: { x: 5, y: 5 } });
    sheetButton('Pick up').dispatchEvent(lift());
    sheet.el.dispatchEvent(lift());
    expect(onSelect).not.toHaveBeenCalled();
    expect(sheet.el.isConnected).toBe(true);
    window.dispatchEvent(new Event('pointerdown'));
    sheetButton('Pick up').dispatchEvent(lift());
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('is not fooled by a second finger while the one that opened it is still down', () => {
    const onSelect = vi.fn();
    showActionSheet({ actions: [{ label: 'Attack', onSelect }], finger: { x: 5, y: 5, pointer: 1 } });
    const pointer = (type: string, pointerId: number, isPrimary: boolean) =>
      window.dispatchEvent(new PointerEvent(type, { pointerId, isPrimary, pointerType: 'touch' }));
    pointer('pointerdown', 2, false);
    pointer('pointerup', 2, false);
    pointer('pointerup', 1, true);
    sheetButton('Attack').dispatchEvent(lift());
    expect(onSelect).not.toHaveBeenCalled();
    // Now also a finger that is not the first one, as with a thumb on the joystick.
    pointer('pointerdown', 3, false);
    sheetButton('Attack').dispatchEvent(lift());
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('leaves nothing listening behind when it closes', () => {
    const added = vi.spyOn(window, 'addEventListener'), removed = vi.spyOn(window, 'removeEventListener');
    box(100);
    showActionSheet({ actions: [], finger: { x: 5, y: 500, pointer: 1 } }).close();
    const left = added.mock.calls.filter(([type, run]) => !removed.mock.calls.some(([gone, same]) => gone === type && same === run));
    expect(added.mock.calls.map(([type]) => type)).toContain('resize');
    expect(left.map(([type]) => type)).toEqual([]);
  });

  it.each([
    ['upright, low', 390, 844, { x: 200, y: 600 }, { bottom: '272px', maxHeight: '572px' }],
    ['upright, high', 390, 844, { x: 200, y: 400 }, { bottom: '0px', maxHeight: '416px' }],
    ['sideways, right', 844, 390, { x: 700, y: 200 }, { left: '0px', right: '172px' }],
    ['sideways, left', 844, 390, { x: 200, y: 200 }, { left: '228px', right: '0px' }],
  ])('stays clear of the finger %s, and goes back to the bottom when the phone turns', (_, width, height, finger, at) => {
    vi.stubGlobal('innerWidth', width);
    vi.stubGlobal('innerHeight', height);
    box(100);
    const { style } = showActionSheet({ actions: [], finger }).el.querySelector<HTMLElement>('.action-sheet')!;
    expect(style).toMatchObject(at);
    window.dispatchEvent(new Event('resize'));
    expect([style.left, style.right, style.bottom, style.maxHeight]).toEqual(['', '', '', '']);
  });

  it('stays at the bottom where the finger is far from it', () => {
    vi.stubGlobal('innerHeight', 844);
    box(500);
    expect(showActionSheet({ actions: [], finger: { x: 100, y: 300 } }).el.querySelector<HTMLElement>('.action-sheet')!.style.bottom).toBe('');
  });
});
