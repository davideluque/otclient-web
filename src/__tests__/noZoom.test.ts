/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stopSafariZoom } from '../lib/noZoom';

/** A touch of one finger on `el`; true when the browser may still answer it by itself. */
function touch(type: string, el: Element, at: number, x = 100, y = 100, identifier = 1): boolean {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(e, { timeStamp: { value: at }, changedTouches: { value: [{ identifier, clientX: x, clientY: y }] } });
  return el.dispatchEvent(e);
}
const tap = (el: Element, at: number, x?: number, y?: number): boolean => { touch('touchstart', el, at, x, y); return touch('touchend', el, at + 60, x, y); };

describe('stopSafariZoom', () => {
  let stop = (): void => {}, clicks = 0, button: HTMLButtonElement;
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).ongesturestart = null;
    document.body.innerHTML = '<div class="joystick"><i></i></div><button><b></b></button><input>';
    button = document.querySelector('button')!;
    clicks = 0;
    button.addEventListener('click', () => clicks++);
    stop = stopSafariZoom();
  });
  afterEach(() => { stop(); delete (window as unknown as Record<string, unknown>).ongesturestart; });

  it('lets no tap on the joystick become a zoom', () => {
    const knob = document.querySelector('.joystick i')!;
    expect([tap(knob, 1000), tap(knob, 1200)]).toEqual([false, false]);
  });

  it('presses nothing that is switched off, and nothing after a drag that came back', () => {
    touch('touchstart', button, 1000); touch('touchend', button, 1050);
    touch('touchstart', button, 1150); touch('touchmove', button, 1170, 180); touch('touchmove', button, 1190); touch('touchend', button, 1210);
    button.disabled = true;
    touch('touchstart', button, 1300); touch('touchend', button, 1350);
    expect(clicks).toBe(0);
  });

  it('gives every tap back while the other thumb holds the joystick', () => {
    const knob = document.querySelector('.joystick i')!, spell = (at: number): boolean => {
      touch('touchstart', button, at, 300, 100, 2);
      return touch('touchend', button, at + 60, 300, 100, 2);
    };
    touch('touchstart', knob, 900);
    expect([spell(1000), spell(1200), spell(1400)]).toEqual([true, false, false]);
    expect(clicks).toBe(2);
    expect(touch('touchend', knob, 1500, 150, 100)).toBe(false);
    expect(clicks).toBe(2);
  });

  it('stops the second of two quick taps and presses the button itself', () => {
    expect([tap(button.firstElementChild!, 1000), tap(button.firstElementChild!, 1200)]).toEqual([true, false]);
    expect(clicks).toBe(1); // The first click is the browser's own.
  });

  it('leaves slow taps, taps on two buttons and text fields alone', () => {
    expect([tap(button, 1000), tap(button, 1700), tap(button, 1900, 200, 100)]).toEqual([true, true, true]);
    const field = document.querySelector('input')!;
    expect([tap(field, 3000), tap(field, 3200)]).toEqual([true, true]);
    expect(clicks).toBe(0);
  });

  it('presses nothing after a long press or a drag', () => {
    tap(button, 1000);
    touch('touchstart', button, 1100); touch('touchmove', button, 1130, 130, 100);
    expect(touch('touchend', button, 1140, 130, 100)).toBe(false);
    expect(clicks).toBe(0);
  });

  it('forbids zooming with two fingers', () => {
    expect(document.body.dispatchEvent(new Event('gesturestart', { bubbles: true, cancelable: true }))).toBe(false);
    expect(document.body.dispatchEvent(new Event('gesturechange', { bubbles: true, cancelable: true }))).toBe(false);
  });

  it('does nothing in other browsers', () => {
    stop();
    delete (window as unknown as Record<string, unknown>).ongesturestart;
    stop = stopSafariZoom();
    expect([tap(button, 1000), tap(button, 1200)]).toEqual([true, true]);
  });
});
