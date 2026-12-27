// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountController } from '../lib/gamepad/runtime';
import { padInput, padUsed } from '../lib/ui/gamePanel';
import { followInput } from '../lib/gamepad/inputSource';
import { fixedPad, loadPlayStyle, onPlayStyle, playStyleSetting, savePlayStyle, showsJoystick, type PlayStyle } from '../lib/playStyle';

let finger = false;
beforeEach(() => {
  finger = false;
  vi.stubGlobal('matchMedia', () => ({ get matches() { return finger; }, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { savePlayStyle('automatic'); localStorage.clear(); vi.unstubAllGlobals(); });
const click = () => new MouseEvent('pointerdown') as unknown as Event;

describe('How are you playing?', () => {
  it('starts with Automatic, and remembers a choice', () => {
    expect(loadPlayStyle()).toBe('automatic');
    savePlayStyle('phone');
    expect(loadPlayStyle()).toBe('phone');
    expect(localStorage.getItem('jamera.play.style')).toBe('phone');
  });

  it.each<[PlayStyle, boolean | null, boolean, boolean]>([
    // choice, controller look, joystick with a mouse, joystick with a finger
    ['automatic', null, false, true],
    ['controller', true, false, false],
    ['keyboard', false, false, false],
    ['phone', false, true, true],
    ['phone-controller', true, true, true],
    ['tv', true, false, false],
  ])('%s decides the controller look and the joystick', (style, pad, withMouse, withFinger) => {
    savePlayStyle(style);
    expect(fixedPad()).toBe(pad);
    finger = false; expect(showsJoystick()).toBe(withMouse);
    finger = true; expect(showsJoystick()).toBe(withFinger);
  });

  it.each<[PlayStyle, boolean]>([['controller', true], ['keyboard', false], ['phone', false], ['phone-controller', true], ['tv', true]])(
    '%s stays when something else is touched, also without a controller', (style, pad) => {
      savePlayStyle(style);
      const target = new EventTarget() as Window, changes: boolean[] = [], used: boolean[] = [];
      const input = followInput(on => changes.push(on), false, target, undefined, { fixed: fixedPad, used: on => used.push(on) });
      expect(input.pad).toBe(pad);
      input.padUsed(); expect(input.pad).toBe(pad);
      target.dispatchEvent(click()); expect(input.pad).toBe(pad);
      input.padUsed(); input.padLeft(); expect(input.pad).toBe(pad);
      expect(changes).toEqual([]);
      // Which one was really used is still known: the first press after a click only takes over.
      expect(used).toEqual([true, false, true, false]);
    });

  it('Automatic follows the last input, and a change of the choice counts at once', () => {
    const target = new EventTarget() as Window, changes: boolean[] = [];
    const input = followInput(on => changes.push(on), false, target, undefined, { fixed: fixedPad });
    const stop = onPlayStyle(() => input.refresh());
    input.padUsed();
    expect(input.pad).toBe(true);
    savePlayStyle('keyboard');
    expect(input.pad).toBe(false);
    savePlayStyle('automatic');
    expect(input.pad).toBe(true);
    target.dispatchEvent(click());
    expect(changes).toEqual([true, false, true, false]);
    stop();
  });

  it('is one setting for the game and the login page', () => {
    const setting = playStyleSetting();
    expect(setting.kind === 'choice' && setting.options.map(o => o.label)).toEqual(
      ['Automatic', 'Controller', 'Keyboard and mouse', 'Phone', 'Phone with controller', 'On a TV']);
    setting.set(2);
    expect(loadPlayStyle()).toBe('keyboard');
    expect(setting.get()).toBe(2);
  });
});

describe('what acts follows the input really used, not the chosen look', () => {
  let controller: ReturnType<typeof mountController> | undefined;
  afterEach(() => { controller?.destroy(); controller = undefined; document.body.replaceChildren(); });
  function setup(style: PlayStyle) {
    let frame: FrameRequestCallback = () => {}, now = 0;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const pad = {index:0, id:'Test', mapping:'standard', connected:true, axes:[0,0,0,0],
      buttons:Array.from({length:18}, () => ({pressed:false, value:0}))};
    vi.stubGlobal('navigator', {getGamepads: () => [pad]});
    savePlayStyle(style);
    controller = mountController(false, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
    const look = () => ({ look: padInput(), used: padUsed(), menuButtonHidden: document.documentElement.classList.contains('pad-playing') });
    const press = () => { for (const pressed of [true, false]) { pad.buttons[3] = {pressed, value:Number(pressed)}; frame(now += 20); frame(now += 20); } };
    return { look, press };
  }

  it('with a fixed controller look, the mouse still finds the menu button', () => {
    const t = setup('controller');
    expect(t.look()).toEqual({ look: true, used: false, menuButtonHidden: false });
    t.press();
    expect(t.look()).toEqual({ look: true, used: true, menuButtonHidden: true });
    window.dispatchEvent(click());
    expect(t.look()).toEqual({ look: true, used: false, menuButtonHidden: false });
  });

  it('with a fixed keyboard look, a controller still works as one', () => {
    const t = setup('keyboard');
    t.press();
    expect(t.look()).toEqual({ look: false, used: true, menuButtonHidden: true });
    expect(controller!.padUsed).toBe(true);
  });

  it('Automatic has no difference between the two', () => {
    const t = setup('automatic');
    t.press();
    expect(t.look()).toEqual({ look: true, used: true, menuButtonHidden: true });
    savePlayStyle('keyboard'); savePlayStyle('automatic');
    expect(document.documentElement.dataset.padUsed).toBeUndefined();
    window.dispatchEvent(click());
    expect(t.look()).toEqual({ look: false, used: false, menuButtonHidden: false });
  });
});
