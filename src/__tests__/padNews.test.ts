// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { padName } from '../lib/gamepad/buttonNames';
import { createPadNews } from '../lib/gamepad/padNews';

describe('the name of a controller', () => {
  it.each([
    ['DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', 'DualSense Wireless Controller'],
    ['054c-0ce6-DualSense Wireless Controller', 'DualSense Wireless Controller'],
    ['54c-ce6-Sony Interactive Entertainment DualSense Wireless Controller', 'Sony Interactive Entertainment DualSense Wireless Controller'],
    ['DualSense Wireless Controller Extended Gamepad', 'DualSense Wireless Controller'],
    ['Xbox 360 Controller (XInput STANDARD GAMEPAD)', 'Xbox 360 Controller'],
    ['Pad (Bluetooth) (Vendor: 2dc8 Product: 6001)', 'Pad (Bluetooth)'],
    ['', 'Controller'], ['   ', 'Controller'], ['xinput', 'Controller'], ['045e-0b13-', 'Controller'],
    ['(STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', 'Controller'],
    ['Two\nlines \u202Eturned', 'Two lines turned'],
  ])('%j is %j', (id, name) => expect(padName(id)).toBe(name));

  it('has a limited length', () => {
    expect(padName('x'.repeat(5000))).toBe('x'.repeat(69) + '…');
  });
});

describe('news about controllers', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.runAllTimers(); vi.useRealTimers(); });
  const pad = (id: string, index = 0) => ({ id, index, connected: true }) as Gamepad;
  const a = pad('Alpha'), b = pad('Beta', 1);
  /** What is said now, and forget it. */
  const said = () => { const text = document.querySelector('.gp-popup')?.textContent ?? null; vi.runAllTimers(); return text; };
  const GONE = 'Connect it again and press a button, or go on with mouse and keyboard.';

  it('says that a controller connected, once, and that it disconnected', () => {
    const news = createPadNews(false);
    news([null], null); expect(said()).toBeNull();
    news([a], a); expect(said()).toBe('Alpha connected');
    news([a], a); expect(said()).toBeNull();
    news([null], null); expect(said()).toBe('Alpha disconnected' + GONE);
    news([null], null); expect(said()).toBeNull();
    news([a], null); expect(said()).toBe('Alpha connected'); // Plugged in again: known before a press.
    news([a], a); expect(said()).toBeNull();
  });

  it('names the pressed one of several that the browser shows at once', () => {
    const news = createPadNews(false);
    news([a, b], b); expect(said()).toBe('Beta connected');
    news([a, b], null); news([a, b], a); expect(said()).toBe('Alpha connected'); // Swapped.
    news([a, b], a); expect(said()).toBeNull();
  });

  it('says it when another one takes its place, and names a second one that goes', () => {
    const news = createPadNews(false), other = pad('Beta');
    news([a], a); said();
    news([other], null); expect(said()).toBe('Beta connected');
    news([other], other); expect(said()).toBeNull();
    news([other, b], other); expect(said()).toBe('Beta connected');
    news([other, null], other); expect(said()).toBe('Beta disconnected');
  });

  it('on a TV waits for a press, and leaves a lost controller to the TV dialog', () => {
    const news = createPadNews(true);
    news([a], null); expect(said()).toBeNull();
    news([a], a); expect(said()).toBe('Alpha connected');
    news([null], null); expect(said()).toBeNull();
    news([a], a); expect(said()).toBe('Alpha connected');
  });

  it('on a TV takes "connected" away when it is no longer true', () => {
    const news = createPadNews(true);
    news([a], a);
    expect(document.querySelector('.gp-popup')).not.toBeNull();
    news([null], null);
    expect(document.querySelector('.gp-popup')).toBeNull();
  });
});
