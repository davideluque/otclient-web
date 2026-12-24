// @vitest-environment happy-dom
// #852: until the browser reports the controller, the login asks for a button press.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetButtonNames } from '../lib/gamepad/buttonNames';
import { mountController } from '../lib/gamepad/runtime';

let controller: ReturnType<typeof mountController> | undefined;
beforeEach(() => vi.useFakeTimers({toFake:['setTimeout','setInterval','clearTimeout','clearInterval']}));
afterEach(() => {
  controller?.destroy(); controller = undefined;
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  document.body.replaceChildren(); resetButtonNames(); localStorage.clear();
});

it('asks for any button until a controller is reported, and names its buttons only then', () => {
  let frame: FrameRequestCallback = () => {};
  let now = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.spyOn(performance,'now').mockImplementation(() => now);
  const pad = {index:0, id:'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)', mapping:'standard', connected:true,
    axes:[0,0,0,0], buttons:Array.from({length:18}, () => ({pressed:false,value:0}))};
  // A browser hides the controller until its first button press.
  let reported: typeof pad | null = null;
  vi.stubGlobal('navigator',{getGamepads:() => [reported]});
  const login = document.body.appendChild(document.createElement('div'));
  login.className = 'jamera-login';
  const control = controller = mountController(true, vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn());
  const tick = () => { now += 16; frame(now); };
  tick(); tick();

  const ask = [...login.querySelectorAll('p')].find(p => p.textContent === 'Press any button on your controller.');
  expect(ask?.hidden).toBe(false);
  expect(control.hasDevice).toBe(false);

  pad.buttons[0] = {pressed:true,value:1}; reported = pad; tick();
  pad.buttons[0] = {pressed:false,value:0}; tick();
  expect(ask?.hidden).toBe(true);
  expect(control.hasDevice).toBe(true);
  expect(control.buttonName('cross')).toBe('✕');

  // Unplugged: the login asks again.
  reported = null; tick(); tick();
  expect(ask?.hidden).toBe(false);
});
