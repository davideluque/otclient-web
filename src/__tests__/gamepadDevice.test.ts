import { expect, it, vi } from 'vitest';
import { captureSource, createDevice, normalize, standardProfile } from '../lib/gamepad/device';

it('re-reads snapshots on animation frames across user activation and disconnect', () => {
  let cb: FrameRequestCallback;
  const pad = { id: 'first', index: 0, connected: true, buttons:[{pressed:true,value:1}] } as unknown as Gamepad;
  const next = {...pad};
  const replacement = {...pad, id: 'second'};
  const read = vi.fn<() => (Gamepad | null)[]>().mockReturnValueOnce([]).mockReturnValueOnce([pad])
    .mockReturnValueOnce([next]).mockReturnValueOnce([replacement]).mockReturnValueOnce([replacement]).mockReturnValueOnce([null]);
  const output = vi.fn();
  const cancel = vi.fn();
  const device = createDevice(output, read, (fn) => { cb = fn; return 9; }, cancel);
  for (let i = 0; i < 6; i++) cb!(i);
  expect(output.mock.calls.map(([p]) => p)).toEqual([null, pad, next, null, replacement, null]);
  expect(output.mock.calls[2][0]).toBe(next);
  device.destroy();
  expect(cancel).toHaveBeenCalledWith(9);
});

it('reads fresh button levels for the selected slot between frames', () => {
  let frame: FrameRequestCallback;
  const pad = {id:'Twin',index:1,connected:true,buttons:[{pressed:true,value:1}]} as unknown as Gamepad;
  const fresh = {...pad, buttons:[{pressed:false,value:0}]} as unknown as Gamepad;
  const pads: (Gamepad | null)[] = [null,pad];
  const device = createDevice(vi.fn(), () => pads, cb => { frame = cb; return 1; }, vi.fn());
  expect(device.readSelected()).toBeNull();
  frame!(0);
  pads[0] = {...pad,index:0};
  pads[1] = fresh;
  expect(device.readSelected()).toBe(fresh);
  pads[1] = {...fresh,id:'Replacement'};
  expect(device.readSelected()).toBeNull();
  device.destroy();
  expect(device.readSelected()).toBeNull();
});

it('learns a hat, axis trigger and remapped button from neutral', () => {
  const profile = standardProfile();
  const neutral = [0, 0, -1, 3.28];
  const pad = { id: 'test', mapping: '', axes: [...neutral], buttons: Array.from({length: 16}, () => ({ pressed: false, value: 0 })) };
  for (const [name, active] of [['up', -1], ['right', -.43], ['down', .14], ['left', .71]] as const) {
    pad.axes[3] = active;
    profile[name] = captureSource(pad, neutral)!;
  }
  pad.axes[3] = neutral[3];
  pad.axes[2] = 1;
  profile.l2 = captureSource(pad, neutral)!;
  pad.buttons[7].pressed = true;
  profile.cross = captureSource(pad, neutral)!;
  pad.axes[3] = -.43;
  const pressed = normalize(pad, profile).pressed;
  expect([...pressed]).toEqual(expect.arrayContaining(['right','l2','cross']));
  expect([...pressed].filter((b) => ['up','left','down'].includes(b))).toEqual([]);
});

it('ignores silent devices and selects the newest press, including a second pad with the same id', () => {
  const make = (index: number) => ({id:'Twin',index,connected:true, buttons:[{pressed:false,value:0}]});
  const a = make(0), b = make(1);
  let frame: FrameRequestCallback;
  const output = vi.fn();
  const device = createDevice(output, () => [a,b] as unknown as Gamepad[], cb => { frame = cb; return 1; },vi.fn());
  const read = () => { frame!(0); return output.mock.lastCall![0]; };
  expect(read()).toBeNull();
  b.buttons[0].pressed = true;
  expect(read()).toBe(b);
  a.buttons[0].pressed = true;
  expect(read()).toBeNull();
  expect(read()).toBe(a);
  expect(read()).toBe(a); // A held button on b never steals ownership.
  b.buttons[0].pressed = false; read(); b.buttons[0].pressed = true;
  expect(read()).toBeNull(); expect(read()).toBe(b);
  b.connected = false;
  expect(read()).toBeNull(); expect(read()).toBe(a);
  device.destroy();
});

it('decodes all eight shared-hat sectors and leaves unsupported or resting values neutral', () => {
  const profile = standardProfile();
  const pad = { id: 'hat', mapping: '', buttons: [], axes: [1.29] };
  for (const [control, active] of [['up',-1],['right',-.43],['down',.14],['left',.71]] as const) {
    profile[control] = {axis:0,neutral:1.29,active};
  }
  for (const [raw, expected] of [
    [-1,['up']],[-.71,['up','right']],[-.43,['right']],[-.14,['right','down']],
    [.14,['down']],[.43,['down','left']],[.71,['left']],[1,['up','left']],
    [1.29,[]],[-1.28,[]],
  ] as const) {
    pad.axes[0] = raw;
    expect([...normalize(pad,profile).pressed], 'raw hat ' + raw).toEqual(expected);
  }
});

it('preserves an exact calibrated cardinal close to the neutral position', () => {
  const profile = standardProfile();
  const pad = { id: 'close-rest', mapping:'', buttons:[], axes:[-.87] };
  for (const [direction,active] of [['up',-1],['right',-.43],['down',.14],['left',.71]] as const) {
    profile[direction] = {axis:0,neutral:-.87,active};
  }
  expect([...normalize(pad,profile).pressed]).toEqual([]);
  pad.axes[0] = -1;
  expect([...normalize(pad,profile).pressed]).toEqual(['up']);
});
