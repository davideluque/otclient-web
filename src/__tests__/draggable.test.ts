// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeDraggable, movedWindows, putWindowsBack } from '../lib/draggable';

const page = document.documentElement.classList;
beforeEach(() => page.add('tv-layout'));
afterEach(() => { document.body.replaceChildren(); page.remove('tv-layout'); });

describe('makeDraggable', () => {
  it('keeps a dragged panel reachable when the notch or viewport changes', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame'] });
    const panel = document.createElement('div');
    const head = document.createElement('div');
    panel.append(head);
    document.body.append(panel);
    panel.getBoundingClientRect = () => ({ left: 8, top: 8, width: 200, height: 120 }) as DOMRect;
    const destroy = makeDraggable(panel, head, 'test');
    const css = document.documentElement.style;
    try {
      css.setProperty('--game-inset-left', '47px');
      window.dispatchEvent(new Event('resize'));
      vi.advanceTimersToNextFrame();
      expect(panel.style.left).toBe('');
      head.dispatchEvent(new PointerEvent('pointerdown', {
        pointerId: 1, isPrimary: true, button: 0, clientX: 12, clientY: 12, bubbles: true,
      }));
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }));
      window.dispatchEvent(new Event('orientationchange'));
      vi.advanceTimersToNextFrame();
      expect(panel.style.left).toBe('47px');
    } finally {
      destroy();
      css.removeProperty('--game-inset-left');
      vi.useRealTimers();
    }
  });

  it('has one place on a phone: nothing moves it, and a panel moved before goes back', () => {
    const panel = document.createElement('div'), head = panel.appendChild(document.createElement('div'));
    document.body.append(panel);
    const destroy = makeDraggable(panel, head, 'test');
    const drag = (): void => {
      head.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, isPrimary: true, button: 0, clientX: 4, clientY: 4, bubbles: true }));
      window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: 90, clientY: 80 }));
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }));
    };
    drag();
    expect(panel.style.position).toBe('fixed');
    page.remove('tv-layout');
    window.dispatchEvent(new Event('jamera:viewport'));
    expect([panel.style.position, panel.style.left]).toEqual(['', '']);
    drag();
    expect(panel.style.position).toBe('');
    destroy();
  });

  it('brings a dragged panel back when another layout makes it larger', () => {
    let resized = () => {};
    vi.stubGlobal('ResizeObserver', class { constructor(cb: () => void) { resized = cb; } observe() {} disconnect() {} });
    const panel = document.createElement('div');
    const head = document.createElement('div');
    panel.append(head);
    document.body.append(panel);
    const left = window.innerWidth - 190;
    let width = 190;
    panel.getBoundingClientRect = () => ({ left, top: 8, width, height: 120 }) as DOMRect;
    const destroy = makeDraggable(panel, head, 'test');
    head.dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: 1, isPrimary: true, button: 0, clientX: left + 4, clientY: 12, bubbles: true,
    }));
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }));
    width = 430;
    resized();
    expect(panel.style.left).toBe(`${window.innerWidth - 430}px`);
    destroy();
    vi.unstubAllGlobals();
  });

  it('moves a panel by its header and ignores header buttons', () => {
    const panel = document.createElement('div');
    const head = document.createElement('div');
    const button = document.createElement('button');
    head.appendChild(button);
    panel.appendChild(head);
    document.body.appendChild(panel);
    panel.getBoundingClientRect = () => ({
      left: 100, top: 100, width: 200, height: 150, right: 300, bottom: 250,
      x: 100, y: 100, toJSON: () => ({}),
    });
    const destroy = makeDraggable(panel, head, 'test');

    head.dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: 1, isPrimary: true, button: 0, clientX: 120, clientY: 115, bubbles: true,
    }));
    window.dispatchEvent(new PointerEvent('pointermove', {
      pointerId: 1, clientX: 220, clientY: 215,
    }));
    expect(panel.style.left).toBe('200px');
    expect(panel.style.top).toBe('200px');

    button.dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: 2, isPrimary: true, button: 0, clientX: 0, clientY: 0, bubbles: true,
    }));
    expect(panel.style.left).toBe('200px');
    destroy();
  });

  describe('with mouse and keyboard', () => {
    const root = document.documentElement;
    /** A window of 200 x 150 that stands where its style says, at first at 600, 100. */
    const open = (name: string) => {
      const panel = document.createElement('div'), head = panel.appendChild(document.createElement('div'));
      document.body.append(panel);
      panel.getBoundingClientRect = () => ({ left: parseFloat(panel.style.left || '600'), top: parseFloat(panel.style.top || '100'), width: 200, height: 150 }) as DOMRect;
      const destroy = makeDraggable(panel, head, name);
      const drag = (x: number, y: number, drop = true) => {
        const from = panel.getBoundingClientRect();
        head.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, isPrimary: true, button: 0, clientX: from.left, clientY: from.top, bubbles: true }));
        window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX: x, clientY: y }));
        if (drop) window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }));
      };
      return { panel, drag, destroy, at: () => [panel.style.left, panel.style.top] };
    };
    beforeEach(() => { root.classList.add('computer'); });
    afterEach(() => { putWindowsBack(); root.classList.remove('computer', 'pad-input'); root.style.removeProperty('--world-bottom'); });

    it('opens a moved window where it was, and every other at its first place', () => {
      const bags = open('bags');
      bags.drag(300, 200);
      bags.destroy();
      expect(JSON.parse(localStorage.getItem('otclient.windows')!)).toEqual({ bags: [300, 200] });
      const again = open('bags'), other = open('skills');
      expect(again.at()).toEqual(['300px', '200px']);
      expect(other.at()).toEqual(['', '']);
      again.destroy(); other.destroy();
    });

    it('puts all windows back, also one that is closed', () => {
      const bags = open('bags');
      bags.drag(300, 200);
      expect(movedWindows()).toBe(1);
      putWindowsBack();
      expect(movedWindows()).toBe(0);
      expect([bags.at(), bags.panel.style.transform]).toEqual([['', ''], '']);
      bags.destroy();
      const again = open('bags');
      expect(again.at()).toEqual(['', '']);
      again.destroy();
    });

    it('brings a window from a bigger screen into view and keeps its place for that screen', () => {
      const bags = open('bags');
      bags.drag(300, 500);
      root.style.setProperty('--world-bottom', '400px');
      window.dispatchEvent(new Event('jamera:viewport'));
      expect(bags.at()).toEqual(['300px', '250px']);
      root.style.setProperty('--world-bottom', '700px');
      window.dispatchEvent(new Event('jamera:viewport'));
      expect(bags.at()).toEqual(['300px', '500px']);
      bags.destroy();
    });

    it('stays where it is when a bag is drawn again in the middle of a move', () => {
      const bags = open('bags');
      bags.drag(300, 200, false);
      bags.destroy();
      const again = open('bags');
      expect(again.at()).toEqual(['300px', '200px']);
      again.destroy();
    });

    it('moves a block of bags by one title, whatever the other title hears meanwhile', () => {
      const bags = open('bags'), second = document.createElement('div');
      bags.panel.append(second);
      const stop = makeDraggable(bags.panel, second, 'bags');
      bags.drag(300, 200, false);
      window.dispatchEvent(new Event('jamera:viewport'));
      expect(bags.at()).toEqual(['300px', '200px']);
      window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }));
      window.dispatchEvent(new Event('jamera:viewport'));
      expect(bags.at()).toEqual(['300px', '200px']);
      stop(); bags.destroy();
    });

    it('gives a window its own place while the controller is used', () => {
      const bags = open('bags');
      bags.drag(300, 200);
      root.classList.add('pad-input');
      window.dispatchEvent(new Event('jamera:viewport'));
      expect(bags.at()).toEqual(['', '']);
      root.classList.remove('pad-input');
      window.dispatchEvent(new Event('jamera:viewport'));
      expect(bags.at()).toEqual(['300px', '200px']);
      bags.destroy();
    });
  });
});
