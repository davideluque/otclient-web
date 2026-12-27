// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

describe('an entry that takes holding', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const setup = () => {
    const onSelect = vi.fn();
    showActionSheet({ actions: [{ label: 'Attack', onSelect, hold: { ms: 1000, text: () => 'Hold to attack' } }] });
    return { onSelect, button: sheetButton('Attack') };
  };
  const key = (type: string, repeat = false) => new KeyboardEvent(type, { key: 'Enter', repeat, bubbles: true, cancelable: true });

  it.each(['pointerup', 'pointercancel', 'pointerleave', 'blur'])('is called off by %s', end => {
    const { onSelect, button } = setup();
    button.dispatchEvent(new PointerEvent('pointerdown'));
    vi.advanceTimersByTime(999);
    expect(button.classList.contains('holding')).toBe(true);
    button.dispatchEvent(new PointerEvent(end));
    vi.advanceTimersByTime(3000);
    expect(onSelect).not.toHaveBeenCalled();
    expect([button.classList.contains('holding'), button.textContent]).toEqual([false, 'Hold to attack']);
  });

  it('waits until the finger that opened the sheet is up', () => {
    const onSelect = vi.fn();
    showActionSheet({ actions: [{ label: 'Attack', onSelect, hold: { ms: 1000, text: () => 'Hold to attack' } }], finger: { x: 5, y: 5, pointer: 1 } });
    const button = sheetButton('Attack');
    const pointer = (type: string, pointerId: number, isPrimary: boolean) =>
      button.dispatchEvent(new PointerEvent(type, { pointerId, isPrimary, pointerType: 'touch', bubbles: true }));
    pointer('pointerdown', 2, false);
    vi.advanceTimersByTime(3000);
    expect([onSelect.mock.calls.length, button.classList.contains('holding')]).toEqual([0, false]);
    pointer('pointerup', 2, false);
    pointer('pointerup', 1, true);
    pointer('pointerdown', 3, true);
    vi.advanceTimersByTime(1000);
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('takes a key at once, also where the mouse opened the sheet', () => {
    const onSelect = vi.fn();
    showActionSheet({ actions: [{ label: 'Attack', onSelect, hold: { ms: 1000, text: () => 'Hold to attack' } }], finger: { x: 5, y: 5 } });
    sheetButton('Attack').dispatchEvent(key('keydown'));
    vi.advanceTimersByTime(1000);
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('counts only the finger that started it', () => {
    const { onSelect, button } = setup();
    const pointer = (type: string, pointerId: number) => button.dispatchEvent(new PointerEvent(type, { pointerId, pointerType: 'touch' }));
    pointer('pointerdown', 1);
    vi.advanceTimersByTime(600);
    pointer('pointerdown', 2); // Does not begin it anew,
    pointer('pointerup', 1); // nor go on for the first.
    vi.advanceTimersByTime(3000);
    expect(onSelect).not.toHaveBeenCalled();
    pointer('pointerup', 2);
    pointer('pointerdown', 3);
    vi.advanceTimersByTime(600);
    pointer('pointerdown', 4);
    pointer('pointerup', 4); // Another finger calls nothing off either.
    vi.advanceTimersByTime(400);
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('counts a key held down once, not its repeats', () => {
    const { onSelect, button } = setup();
    for (let i = 0; i < 5; i++) {
      const press = key('keydown', i > 0);
      button.dispatchEvent(press);
      expect(press.defaultPrevented).toBe(true);
      vi.advanceTimersByTime(150);
    }
    expect(onSelect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(250);
    expect(onSelect).toHaveBeenCalledOnce();
    expect(document.querySelector('.action-sheet')).toBeNull();
  });

  it('does nothing after the sheet closed', () => {
    const { onSelect, button } = setup();
    button.dispatchEvent(new PointerEvent('pointerdown'));
    sheetButton('Cancel').click();
    vi.advanceTimersByTime(3000);
    expect(onSelect).not.toHaveBeenCalled();
  });
});

it('a menu of the mouse stands beside it, and goes when the window changes; a TV keeps its box', () => {
  const show = () => showActionSheet({ actions: [{ label: 'Look', onSelect: () => {} }], mouse: { x: 40, y: 50 } });
  const menu = show();
  expect(menu.el.className).toBe('action-sheet-backdrop at-mouse');
  expect(menu.el.querySelector<HTMLElement>('.action-sheet')!.style.left).toBe('40px');
  window.dispatchEvent(new Event('resize'));
  expect(menu.el.isConnected).toBe(false);
  document.documentElement.classList.add('tv-layout');
  const box = show();
  expect(box.el.className).toBe('action-sheet-backdrop');
  box.close();
  document.documentElement.classList.remove('tv-layout');
});
