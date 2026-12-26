// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { followInput, MOUSE_TRAVEL_PX } from '../lib/gamepad/inputSource';
import { createDevice } from '../lib/gamepad/device';
import { hidesTouchControls, interfaceSizeSetting, loadInterfaceSize, saveInterfaceSize, type InterfaceSize } from '../lib/screenLayout';
import { showBigScreen } from '../lib/tv/bigScreen';
import { bindFullScreen, FULL_SCREEN_ENDED, FULL_SCREEN_REFUSED } from '../lib/jamera/fullScreen';
import { createGameMenu } from '../lib/gameMenu';

afterEach(() => {
  localStorage.clear();
  document.documentElement.className = '';
  document.documentElement.removeAttribute('style');
  document.body.replaceChildren();
});

function pointer(type: string, x: number, y: number, timeStamp: number) {
  const event = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true }) as unknown as PointerEvent;
  Object.defineProperty(event, 'timeStamp', { value: timeStamp });
  Object.defineProperty(event, 'type', { value: type });
  return event;
}

describe('the screen follows the input used last', () => {
  it('switches to the pad at once and back only on a click, a key or clear mouse travel', () => {
    const target = new EventTarget() as Window;
    const changes: boolean[] = [];
    const input = followInput(pad => changes.push(pad), false, target);
    expect(input.pad).toBe(false);
    input.padUsed();
    expect(input.pad).toBe(true);
    // A slight touch of the mouse keeps the controller look.
    target.dispatchEvent(pointer('pointermove', 100, 100, 1000));
    target.dispatchEvent(pointer('pointermove', 110, 105, 1050));
    expect(input.pad).toBe(true);
    // Clear movement returns to the desktop.
    target.dispatchEvent(pointer('pointermove', 110 + MOUSE_TRAVEL_PX, 105, 1100));
    expect(input.pad).toBe(false);
    input.padUsed();
    target.dispatchEvent(pointer('pointerdown', 0, 0, 2000));
    expect(input.pad).toBe(false);
    input.padUsed();
    // Synthetic keys (a script, not the player) do not count.
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    expect(input.pad).toBe(true);
    expect(changes).toEqual([true, false, true, false, true]);
    input.destroy();
  });

  it('slow drifting over many windows does not add up', () => {
    const target = new EventTarget() as Window;
    const input = followInput(() => {}, false, target);
    input.padUsed();
    for (let i = 0; i < 20; i++) target.dispatchEvent(pointer('pointermove', i * 10, 0, i * 500));
    expect(input.pad).toBe(true);
  });

  it('a TV always shows the controller look', () => {
    const target = new EventTarget() as Window;
    const input = followInput(() => { throw Error('no change on a TV'); }, true, target);
    target.dispatchEvent(pointer('pointerdown', 0, 0, 0));
    expect(input.pad).toBe(true);
  });
});

describe('controller support loads on the first press', () => {
  it('connects the pad whose press loaded it on the first frame', () => {
    const pad = { id: 'Xbox Wireless Controller', index: 2, connected: true, mapping: 'standard',
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })), axes: [0, 0, 0, 0] } as unknown as Gamepad;
    const frames: (string | null)[] = [];
    let tick: FrameRequestCallback = () => {};
    const device = createDevice(selected => frames.push(selected?.id ?? null), () => [null, null, pad],
      callback => { tick = callback; return 1; }, () => {}, 2);
    tick(16);
    expect(frames).toEqual(['Xbox Wireless Controller']);
    device.destroy();
  });

  it('still waits for a press from any other pad', () => {
    const pad = { id: 'Other', index: 0, connected: true, mapping: 'standard',
      buttons: [{ pressed: false, value: 0 }], axes: [] } as unknown as Gamepad;
    const frames: (string | null)[] = [];
    let tick: FrameRequestCallback = () => {};
    createDevice(selected => frames.push(selected?.id ?? null), () => [pad], callback => { tick = callback; return 1; }, () => {}, 3);
    tick(16);
    expect(frames).toEqual([null]);
  });
});

describe('interface size', () => {
  const root = document.documentElement;

  it('starts medium and is remembered', () => {
    expect(loadInterfaceSize()).toBe('medium');
    saveInterfaceSize('large');
    expect(loadInterfaceSize()).toBe('large');
  });

  it('starts medium whatever was saved for the older settings', () => {
    localStorage.setItem('jamera.display.layout', 'big');
    for (const old of ['textSize', 'hudSize', 'hotkeySize']) localStorage.setItem('jamera.tv.' + old, '3');
    expect(loadInterfaceSize()).toBe('medium');
  });

  it('takes the arrangement of the TV at every size, and only a TV has margins', () => {
    for (const size of ['small', 'medium', 'large'] as const) {
      showBigScreen(size);
      expect(root.className).toContain('tv-layout computer');
      expect(root.dataset.uiSize).toBe(size);
    }
    showBigScreen('medium', true);
    expect(root.classList.contains('tv-layout')).toBe(true);
    expect(root.classList.contains('computer')).toBe(false);
    showBigScreen(null);
    expect(root.classList.contains('tv-layout')).toBe(false);
    expect(root.dataset.uiSize).toBeUndefined();
  });

  it('is one setting with three choices', () => {
    let size: InterfaceSize = 'small';
    const setting = interfaceSizeSetting(() => size, next => { size = next; });
    expect(setting.options.map(option => option.label)).toEqual(['Small', 'Medium', 'Large']);
    setting.set(2);
    expect(size).toBe('large');
    expect(setting.get()).toBe(2);
  });

  it('the controller takes the place of the touch buttons at every size, not in a small window', () => {
    const view = (width: number, height: number) => (window as unknown as { happyDOM: { setViewport(size: object): void } }).happyDOM.setViewport({ width, height });
    view(1280, 720);
    expect(hidesTouchControls()).toBe(false);
    root.classList.add('pad-input');
    expect(hidesTouchControls()).toBe(true);
    view(844, 390);
    expect(hidesTouchControls()).toBe(false);
    view(1024, 768);
  });
});

describe('Full screen', () => {
  function setup(answer: () => Promise<void> = () => Promise.resolve()) {
    const doc = new EventTarget() as unknown as Document;
    const show = (on: boolean) => { Object.assign(doc, { fullscreenElement: on ? {} : null }); doc.dispatchEvent(new Event('fullscreenchange')); };
    Object.assign(doc, {
      fullscreenElement: null,
      documentElement: { requestFullscreen: () => answer().then(() => show(true)) },
      exitFullscreen: () => Promise.resolve().then(() => show(false)),
    });
    const host = { refused: vi.fn(), ended: vi.fn(), changed: vi.fn() }, lock = vi.fn(() => Promise.resolve());
    return { host, lock, show, doc, screen: bindFullScreen(host, doc, { lock }) };
  }
  const settle = () => new Promise(done => setTimeout(done));

  it('names the keyboard shortcut when the browser refuses', async () => {
    const { host, screen } = setup(() => Promise.reject(Error('no gesture')));
    screen.toggle();
    await settle();
    expect(host.refused).toHaveBeenCalledWith(FULL_SCREEN_REFUSED);
  });

  it('does not ask when the browser would refuse: a controller press is no user activation everywhere', async () => {
    const ask = vi.fn(() => Promise.resolve()), { host, show, screen, doc } = setup(ask), leave = vi.spyOn(doc, 'exitFullscreen');
    vi.stubGlobal('navigator', { userActivation: { isActive: false } });
    screen.toggle(); await settle();
    expect(ask).not.toHaveBeenCalled();
    expect(host.refused).toHaveBeenCalledTimes(1);
    // Leaving needs none.
    show(true);
    screen.toggle(); await settle();
    expect(leave).toHaveBeenCalled();
    expect(screen.on).toBe(false);
    expect(host.refused).toHaveBeenCalledTimes(1);
    // Where a press counts, as in Chrome, the controller switches it on.
    vi.stubGlobal('navigator', { userActivation: { isActive: true } });
    screen.toggle(); await settle();
    expect(screen.on).toBe(true);
    vi.unstubAllGlobals();
  });

  it('asks again without the keyboard when a browser does not give it', async () => {
    let asked = 0;
    const { host, screen } = setup(() => asked++ ? Promise.resolve() : Promise.reject(Error('no keyboard')));
    screen.toggle(); await settle();
    expect(screen.on).toBe(true);
    expect(host.refused).not.toHaveBeenCalled();
  });

  it('keeps Escape for the game, and ends quietly when the player asked for it', async () => {
    const { host, lock, screen } = setup();
    screen.toggle(); await settle();
    expect(screen.on).toBe(true);
    expect(lock).toHaveBeenCalledWith(['Escape']);
    screen.toggle(); await settle();
    expect(screen.on).toBe(false);
    expect(host.ended).not.toHaveBeenCalled();
    expect(host.changed).toHaveBeenCalledTimes(2);
  });

  it('says so when it ends on its own', async () => {
    const { host, screen, show } = setup();
    screen.toggle(); await settle();
    show(false);
    expect(host.ended).toHaveBeenCalledWith(FULL_SCREEN_ENDED);
  });
});

it('game menu entries can appear once a controller is found', () => {
  let found = false;
  const menu = createGameMenu([{ label: 'Hotkeys', onSelect: () => {}, visible: () => found }, { label: 'Settings', onSelect: () => {} }]);
  const buttons = () => Array.from(menu.el.querySelectorAll<HTMLButtonElement>('.game-menu-pane button')).filter(b => !b.hidden).map(b => b.textContent);
  expect(buttons()).toEqual(['Settings']);
  found = true;
  menu.open();
  expect(buttons()).toEqual(['Hotkeys', 'Settings']);
});

it('a light touch on an analog trigger does not count as a press', async () => {
  const { normalize, standardProfile } = await import('../lib/gamepad/device');
  const buttons = Array.from({ length: 18 }, () => ({ pressed: false, value: 0 }));
  const pad = { id: 'Xbox Wireless Controller', mapping: 'standard', buttons, axes: [0, 0, 0, 0] };
  buttons[7] = { pressed: true, value: 0.2 }; // Chrome's pressed threshold is far lower than ours.
  expect(normalize(pad, standardProfile()).pressed.has('r2')).toBe(false);
  buttons[7] = { pressed: true, value: 0.8 };
  expect(normalize(pad, standardProfile()).pressed.has('r2')).toBe(true);
  buttons[7] = { pressed: true, value: 0 }; // A digital trigger that reports no travel.
  expect(normalize(pad, standardProfile()).pressed.has('r2')).toBe(true);
});

describe('pad use is counted on new presses only (#717 review)', () => {
  it('a held shoulder or stick does not switch back after the mouse moves', async () => {
    const { padUseEdges } = await import('../lib/gamepad/inputSource');
    const { DEAD_ZONE_FRACTION } = await import('../lib/joystick');
    const edges = padUseEdges(DEAD_ZONE_FRACTION);
    const still: [number, number] = [0, 0];
    expect(edges.sample(['l1'], [still, still])).toBe(true);
    expect(edges.sample(['l1'], [still, still])).toBe(false);
    expect(edges.sample(['l1', 'cross'], [still, still])).toBe(true);
    expect(edges.sample([], [[0, 0.4], still])).toBe(true); // 0.4 walks, so it counts
    expect(edges.sample([], [[0, 0.4], still])).toBe(false);
    expect(edges.sample([], [[0, 0.3], still])).toBe(false); // inside the dead zone
    expect(edges.sample([], [still, [0.36, 0]])).toBe(true);
  });

  it('unplugging on a computer returns to keyboard and mouse', () => {
    const target = new EventTarget() as Window;
    const input = followInput(() => {}, false, target);
    input.padUsed();
    input.padLeft();
    expect(input.pad).toBe(false);
    const tv = followInput(() => {}, true, target);
    tv.padLeft();
    expect(tv.pad).toBe(true);
  });
});

it('the binding editor redraws with the new names at once, and stops when closed (#717 review)', async () => {
  const { openBindings } = await import('../lib/gamepad/editor');
  const { defaultGestures } = await import('../lib/gamepad/gestures');
  const { resetButtonNames, setDetectedPad } = await import('../lib/gamepad/buttonNames');
  setDetectedPad('054c-0ce6-DualSense Wireless Controller');
  const panel = openBindings(Array<string>(24).fill(''), () => {}, true, undefined, defaultGestures(false));
  expect(panel.el.querySelector('.pad-slots button')?.getAttribute('aria-label')).toBe('Base ✕: Empty');
  expect(panel.el.textContent).toContain('Sticks and touchpad');
  expect(panel.el.textContent).not.toContain('Taps');
  setDetectedPad('Xbox Wireless Controller Extended Gamepad');
  expect(panel.el.querySelector('.pad-slots button')?.getAttribute('aria-label')).toBe('Base A: Empty');
  expect(panel.el.querySelector('.pad-slots')?.textContent).toContain('LBLT—');
  expect(panel.el.textContent).not.toContain('touchpad');
  [...panel.el.querySelectorAll('button')].find(b => b.textContent === 'Sticks')!.click();
  expect([...panel.el.querySelectorAll('.pad-gestures strong')].map(row => row.textContent)).not.toContain('LB');
  expect(panel.el.textContent).not.toContain('Short tap');
  panel.close();
  const text = panel.el.textContent;
  setDetectedPad('Pro Controller Extended Gamepad');
  expect(panel.el.textContent).toBe(text);
  resetButtonNames();
});
