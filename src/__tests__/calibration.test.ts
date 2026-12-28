// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { calibrate } from '../lib/gamepad/calibration';
import { loadProfile, normalize, saveProfile, standardProfile } from '../lib/gamepad/device';

afterEach(() => { document.body.replaceChildren(); localStorage.clear(); });

function setup(hat = false, start = true) {
  const complete = vi.fn(), cancel = vi.fn();
  const wizard = calibrate(complete, cancel);
  const pad = { id:'test', mapping:'', axes:Array<number>(8).fill(0),
    buttons:Array.from({length:13}, () => ({pressed:false,value:0})) };
  let now = 500_000; // A page that has been open for a while.
  const frame = (advance = 20) => wizard.sample(pad, now += advance);
  const click = (label: string) => Array.from(document.querySelectorAll('button')).find(b => b.textContent === label)!.click();
  const release = () => { frame(); frame(250); };
  const button = (i: number) => { pad.buttons[i].pressed = true; frame(); pad.buttons[i].pressed = false; release(); };
  if (hat) pad.axes[7] = 3;
  if (start) { click('Start'); frame(); frame(2000); }
  return {complete, cancel, wizard, pad, frame, release, button, click};
}

it.each(['hat','axes'])('learns %s directions and rebases a trigger resting at -1 after first use', (kind) => {
  const s = setup(kind === 'hat');
  s.button(0); s.button(1);
  for (const [i, value] of [-1,1,-1,1].entries()) {
    const axis = kind === 'hat' ? 7 : i < 2 ? 6 : 7;
    s.pad.axes[axis] = kind === 'hat' ? [-1,.14,.71,-.43][i] : value;
    s.frame();
    s.pad.axes[axis] = kind === 'hat' ? 3 : 0;
    s.release();
  }
  s.button(9); // Options
  s.button(2); s.button(3); s.button(4);
  s.pad.axes[5] = -.8; s.frame();
  s.pad.axes[5] = 1; s.frame(); s.frame(250); s.pad.axes[5] = -1; s.release();
  expect(document.body.textContent).toContain('L1, then release');
  s.pad.axes[4] = 1; s.pad.buttons[5].pressed = true; s.frame();
  s.pad.buttons[5].pressed = false; s.pad.axes[4] = -1; s.release();
  s.click('Skip'); s.click('Finish');
  const profile = s.complete.mock.calls[0][0];
  expect(profile.l2).toBeNull();
  expect(profile.l1).toEqual({button:5});
  expect(profile.r2).toEqual({axis:5,active:1,neutral:-1});
  saveProfile(s.pad.id,profile);
  expect(loadProfile(s.pad)).toEqual(profile);
  expect(normalize(s.pad,profile).pressed.size).toBe(0);
  s.pad.axes[5] = 1;
  expect(normalize(s.pad,profile).pressed.has('r2')).toBe(true);
});

describe('the way out', () => {
  it('asks first: any new press starts it, not the one that opened it', () => {
    const s = setup(false, false);
    s.pad.buttons[0].pressed = true; s.frame(); s.frame(300);
    s.pad.buttons[0].pressed = false; s.frame();
    expect(document.body.textContent).toContain('Press any button to start');
    expect(document.body.textContent).not.toContain('1 of');
    s.button(3); s.frame(400);
    expect(document.body.textContent).toContain('1 of 25 · Press or fully move');
    expect(s.complete).not.toHaveBeenCalled();
  });

  it.each([['before it starts', false], ['in the middle', true]])('holding any button for 3 seconds cancels, %s', (_name, started) => {
    const s = setup(false, started);
    if (started) s.button(0);
    else s.frame();
    s.pad.buttons[7].pressed = true;
    s.frame(); s.frame(2900);
    expect(document.body.textContent).toContain('Keep holding to cancel: 1 s');
    expect(s.cancel).not.toHaveBeenCalled();
    s.frame(150);
    expect(s.cancel).toHaveBeenCalledOnce();
    s.frame(); s.pad.buttons[7].pressed = false; s.frame(300); s.frame(20_000);
    expect(s.cancel).toHaveBeenCalledOnce();
    expect(s.complete).not.toHaveBeenCalled();
  });

  it.each([['before it starts', false], ['in the middle', true]])('ends by itself after 15 seconds without a press, %s', (_name, started) => {
    const s = setup(false, started);
    if (started) s.button(0);
    s.frame(); s.frame(10_000);
    expect(document.body.textContent).toMatch(/Ends by itself in [45] s/);
    if (started) { s.button(1); s.frame(14_000); }
    else s.frame(4_500);
    expect(s.cancel).not.toHaveBeenCalled();
    s.frame(1_500);
    expect(s.cancel).toHaveBeenCalledOnce();
    expect(s.complete).not.toHaveBeenCalled();
  });

  it('a second button does not start the 3 seconds again, and a light touch of a trigger does not count', () => {
    const s = setup();
    s.pad.buttons[7] = {pressed:true, value:.1}; s.frame(); s.frame(4000);
    expect(s.cancel).not.toHaveBeenCalled();
    s.pad.buttons[7] = {pressed:false, value:0}; s.frame();
    s.pad.buttons[5].pressed = true; s.frame();
    for (let i = 0; i < 5; i++) { s.pad.buttons[6].pressed = i % 2 === 0; s.frame(500); }
    expect(s.cancel).not.toHaveBeenCalled();
    s.frame(550);
    expect(s.cancel).toHaveBeenCalledOnce();
  });

  it('time away from the page counts as neither holding nor being gone', () => {
    const s = setup();
    s.pad.buttons[5].pressed = true; s.frame();
    s.wizard.pause();
    s.frame(20_000); s.frame(2000);
    expect(s.cancel).not.toHaveBeenCalled();
    s.pad.buttons[5].pressed = false; s.frame();
    s.wizard.pause();
    s.frame(20_000);
    expect(s.cancel).not.toHaveBeenCalled();
  });

  it('starts on a controller without sticks, and while the button that opened it is still down', () => {
    const s = setup(false, false);
    s.pad.axes = [];
    s.pad.buttons[0].pressed = true; s.frame(); s.frame();
    s.pad.buttons[3].pressed = true; s.frame();
    s.pad.buttons[0].pressed = s.pad.buttons[3].pressed = false; s.frame();
    expect(document.body.textContent).toContain('1 of 25');
  });

  it('a click on Skip counts as somebody being there', () => {
    const s = setup();
    s.frame(12_000); s.click('Skip'); s.frame(12_000);
    expect(s.cancel).not.toHaveBeenCalled();
  });
});

it('allows cancellation without saving', () => {
  const s = setup();
  s.click('Skip'); s.click('Cancel');
  expect(s.cancel).toHaveBeenCalledOnce();
  expect(s.complete).not.toHaveBeenCalled();
});

it('advances past R2 when an untouched zero axis settles permanently at minus one', () => {
  const s = setup();
  // No pad family is known here, so prompts use position names (buttonNames.ts).
  const labels = ['Bottom','Right','Left','Top','R1','D-pad up','D-pad down','D-pad left','D-pad right','Start'];
  let attempts = 0;
  while (!document.body.textContent?.includes('move R2,') && attempts++ < 24) {
    const index = labels.findIndex(label => document.body.textContent?.includes('move ' + label + ','));
    expect(index).toBeGreaterThanOrEqual(0);
    s.button(index);
  }
  s.pad.axes[5] = 1; s.frame(); s.pad.axes[5] = -1; s.release();
  expect(document.body.textContent).toContain('move L1,');
});

it('rejects duplicate controls without advancing', () => {
  const s = setup();
  s.button(0); s.button(0);
  expect(document.body.textContent).toContain('Already assigned');
  expect(document.body.textContent).toContain('2 of 25');
});

it('reads old profiles without a touchpad and leaves the system button unbound', () => {
  const {pad} = setup();
  const raw = {...pad, axes:[0,0,0,0], buttons:Array.from({length:18}, () => ({pressed:false,value:0}))};
  const {touchpad: standardTouch, ...old} = standardProfile();
  expect(standardTouch).toEqual({button:17});
  localStorage.setItem('jamera.pad.' + raw.id,JSON.stringify(old));
  const saved = loadProfile(raw);
  expect(saved?.touchpad).toBeNull();
  raw.buttons[16].pressed = true;
  expect(normalize(raw,standardProfile()).pressed.size).toBe(0);
  raw.buttons[17].pressed = true;
  expect(normalize(raw,standardProfile()).pressed).toEqual(new Set(['touchpad']));
  expect(normalize(raw,saved!).pressed.size).toBe(0);
});

it('takes a trigger that was never moved for let go, also where it rests at -1', () => {
  const profile = { ...standardProfile(), l2: { axis: 2, neutral: -1, active: 1 }, r2: { axis: 5, neutral: -1, active: 1 } };
  const pad = { id: 'test', mapping: '', axes: Array<number>(8).fill(0), buttons: [] };
  expect([...normalize(pad, profile).pressed]).toEqual([]);
  pad.axes[5] = -.4; // 30 %
  expect([...normalize(pad, profile).pressed]).toEqual(['r2']);
});
