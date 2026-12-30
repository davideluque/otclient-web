// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest';
import { pressDown, pressTap, pressUp, watchPresses } from '../lib/ui/pressBounce';

interface Move { frames: Keyframe[]; options: KeyframeAnimationOptions; cancelled: boolean; onfinish: (() => void) | null; cancel(): void }
let moves: Move[] = [], reduced = false, now = 0;
const running = () => moves.filter(move => !move.cancelled);
const scales = (move: Move) => move.frames.map(frame => Number(/scale\(([\d.]+)\)/.exec(String(frame.transform))![1]));
function button(size = 60, style = ''): HTMLButtonElement {
  const el = document.body.appendChild(document.createElement('button'));
  el.style.cssText = style;
  Object.defineProperties(el, { offsetWidth: { value: size }, offsetHeight: { value: 40 } });
  el.animate = ((frames: Keyframe[], options: KeyframeAnimationOptions) => {
    const move: Move = { frames, options, cancelled: false, onfinish: null, cancel() { this.cancelled = true; } };
    moves.push(move);
    return move;
  }) as unknown as typeof el.animate;
  return el;
}
const pointer = (type: string, el: EventTarget, id = 1, buttonNumber = 0) =>
  el.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, button: buttonNumber, detail: 1 }), { pointerId: id }));

window.matchMedia = (() => ({ matches: reduced })) as unknown as typeof window.matchMedia;
watchPresses();
beforeEach(() => {
  document.body.replaceChildren();
  moves = []; reduced = false; now += 10_000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});

it('grows with a small jump, stays grown while it is held, and settles back', () => {
  const el = button();
  pointer('pointerdown', el);
  expect(scales(moves[0])).toEqual([1, 1.08, 1.04]);
  expect(moves[0].options.fill).toBe('forwards');
  moves[0].onfinish!();
  expect(moves).toHaveLength(1);
  pointer('pointerup', window);
  expect(scales(moves[1])).toEqual([1.04, 1]);
  expect(running()).toEqual([moves[1]]);
});

it('never gets smaller, and a wide row moves no more pixels than a round button', () => {
  const el = button(300);
  pressTap(el);
  moves[0].onfinish!();
  expect(Math.min(...moves.flatMap(scales))).toBe(1);
  expect(Math.max(...moves.flatMap(scales))).toBeCloseTo(1 + 6 / 300);
});

it('shows a quick tap whole before it settles', () => {
  const el = button();
  pointer('pointerdown', el); pointer('pointerup', el);
  expect(moves).toHaveLength(1);
  moves[0].onfinish!();
  expect(moves).toHaveLength(2);
});

it('stays calm when pressed again and again', () => {
  const el = button();
  for (let i = 0; i < 3; i++) { pointer('pointerdown', el); pointer('pointerup', el); now += 150; }
  expect(moves.map(move => scales(move).length)).toEqual([3, 2, 2]);
  expect(running()).toHaveLength(1);
});

it('keeps the place a button has through a transform of its own', () => {
  const el = button(60, 'transform: translateX(-50%)');
  pressDown(el);
  expect(moves[0].frames[0].transform).toBe('translateX(-50%) scale(1)');
  pressUp(el);
});

it('lights up instead of moving where the device asks for no motion', () => {
  reduced = true;
  const el = button();
  pressTap(el);
  expect(moves[0].frames.every(frame => frame.transform === undefined && /brightness/.test(String(frame.filter)))).toBe(true);
});

it('answers a key and the controller, which press without a pointer, and a click after a pointer not twice', () => {
  const el = button();
  el.click();
  expect(moves).toHaveLength(1);
  now += 10_000;
  const other = button();
  pointer('pointerdown', other); pointer('pointerup', other);
  other.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  expect(moves).toHaveLength(2);
});

it('leaves alone what cannot be pressed, the right button, and what is no button', () => {
  const off = button();
  off.disabled = true;
  pointer('pointerdown', off);
  pointer('pointerdown', button(), 1, 2);
  pointer('pointerdown', document.body);
  expect(moves).toEqual([]);
});

it('lets go of each finger by itself, and of all when the page loses them', () => {
  const [left, right] = [button(), button()];
  pointer('pointerdown', left, 1); pointer('pointerdown', right, 2);
  for (const move of moves) move.onfinish!();
  pointer('pointercancel', window, 1);
  expect(moves).toHaveLength(3);
  window.dispatchEvent(new Event('blur'));
  expect(moves).toHaveLength(4);
  pointer('pointerup', window, 2);
  expect(moves).toHaveLength(4);
});
