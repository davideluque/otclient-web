// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHud } from '../lib/hud';
import { createStatusBar } from '../lib/statusBar';
import { createIcon } from '../lib/ui/icon';

let resized: () => void;
const drawn = vi.fn();

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { constructor(run: () => void) { resized = run; } observe() {} });
  vi.stubGlobal('Path2D', class { d: string; constructor(d: string) { this.d = d; } });
  const context = { scale: vi.fn(), fill: (p: { d: string }, rule: string) => drawn('fill', p.d, rule), stroke: (p: { d: string }) => drawn('stroke', p.d) };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); drawn.mockClear(); document.body.replaceChildren(); });

describe('createIcon', () => {
  it('draws once it has a size, and again only when the size changes', () => {
    const icon = createIcon([{ d: 'M1 1', evenOdd: true }, { d: 'M2 2', line: 3 }]);
    let size = 0;
    Object.defineProperties(icon, { clientWidth: { get: () => size }, clientHeight: { get: () => size } });
    resized();
    expect(drawn).not.toHaveBeenCalled();
    size = 20;
    resized();
    resized();
    expect(drawn.mock.calls).toEqual([['fill', 'M1 1', 'evenodd'], ['stroke', 'M2 2']]);
    expect(icon.width).toBe(20);
    size = 30;
    resized();
    expect(drawn).toHaveBeenCalledTimes(4);
  });

  it.each(['visible', 'no layout', 'detached'])('restores a wiped icon at its old size (%s on return)', state => {
    const hidden = vi.spyOn(document, 'hidden', 'get');
    const icon = document.body.appendChild(createIcon([{ d: 'M1 1' }]));
    let size = 20;
    Object.defineProperties(icon, { clientWidth: { get: () => size }, clientHeight: { get: () => size } });
    resized();
    expect(drawn).toHaveBeenCalledOnce();
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    icon.width = 20; // Erase the pixels without changing the size.
    drawn.mockClear();
    if (state === 'detached') icon.remove();
    if (state === 'no layout') size = 0;
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(drawn).toHaveBeenCalledTimes(state === 'visible' ? 1 : 0);
    if (state === 'detached') document.body.appendChild(icon);
    size = 20;
    resized();
    resized();
    expect(drawn.mock.calls).toEqual([['fill', 'M1 1', 'nonzero']]);
  });

  it('retries an unchanged icon when its context returns late', () => {
    const icon = createIcon([{ d: 'M1 1' }]);
    Object.defineProperties(icon, { clientWidth: { value: 20 }, clientHeight: { value: 20 } });
    resized();
    icon.dispatchEvent(new Event('contextrestored'));
    resized();
    expect(drawn).toHaveBeenCalledTimes(2);
  });

  it('is what the condition icons and the heart use: a first svg during play stops the picture (#768)', () => {
    const bar = createStatusBar(), hud = createHud({ health: 1, maxHealth: 9, mana: 1, maxMana: 9 } as never);
    expect(bar.el.querySelectorAll('.chip canvas')).toHaveLength(17);
    expect(document.querySelector('.hud canvas.hud-heart')).not.toBeNull();
    expect(document.querySelector('svg')).toBeNull();
    bar.destroy();
    hud.destroy();
  });
});
