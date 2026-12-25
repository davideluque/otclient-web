// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { openInputTester } from '../lib/gamepad/inputTester';
import { familyListenerCount, resetButtonNames, setDetectedPad } from '../lib/gamepad/buttonNames';

afterEach(() => { holdMs = 500; resetButtonNames(); document.body.replaceChildren(); });

let holdMs = 500, clock = 0;
const hold = { get: () => holdMs, set: (ms: number) => { holdMs = ms; } };
const open = (returnTo?: HTMLElement) => openInputTester(returnTo, hold);

const down = (tester: ReturnType<typeof openInputTester>) => [...tester.el.querySelectorAll('.pad-tester-keys .down')].map(key => key.textContent);
const text = (tester: ReturnType<typeof openInputTester>) => tester.el.querySelector('output')!.textContent;

it('lights up the buttons that are down and shows both signed stick vectors', () => {
  const tester = open();
  tester.update({pressed:new Set(['l2']),left:[-.5,1],right:[0,0]}, clock);
  expect(tester.el.querySelectorAll('.pad-tester-keys .gp-key')).toHaveLength(17);
  expect(down(tester)).toEqual(['L2']);
  expect([...tester.el.querySelectorAll('.pad-tester-keys .gp-key')].map(key => key.getAttribute('aria-label')).filter(name => name?.endsWith(' pressed'))).toEqual(['L2 pressed']);
  expect(text(tester)).toBe('Left stick: -0.50, 1.00 · Right stick: 0.00, 0.00');
  tester.update({pressed:new Set(),left:[0,0],right:[0,0]}, clock);
  expect(down(tester)).toEqual([]);
  tester.update(null, clock);
  expect(text(tester)).toContain('The controller is not ready');
  tester.close();
});

it('names the buttons of the pad in use, not internal ids (#717 review)', () => {
  setDetectedPad('Xbox Wireless Controller Extended Gamepad');
  const tester = open();
  tester.update({pressed:new Set(['cross','l1']),left:[0,0],right:[0,0]}, clock);
  expect(down(tester)).toEqual(['A','LB']);
  const names = tester.el.querySelector('.pad-tester-keys')!.textContent;
  expect(names).toContain('D-pad up');
  expect(names).not.toMatch(/\b(cross|circle|l1|options)\b/);
  tester.close();
});

it('takes the focus from the settings behind it, and a click on its hint closes it', () => {
  const behind = document.body.appendChild(document.createElement('button'));
  behind.focus();
  const tester = open(behind);
  expect(tester.el.contains(document.activeElement)).toBe(true);
  tester.el.querySelector<HTMLElement>('.gp-hints span:not(.gp-key)')!.click();
  expect(tester.el.isConnected).toBe(false);
  expect(document.activeElement).toBe(behind);
});

it('closing the tester stops following button-name changes', () => {
  const before = familyListenerCount();
  const tester = open();
  const names = tester.el.querySelector('.pad-tester-keys')!;
  const hints = tester.el.querySelector('.gp-hints')!;
  tester.close();
  expect(familyListenerCount()).toBe(before);
  setDetectedPad('xinput');
  // A listener left behind would rewrite the removed names.
  expect(names.textContent).toContain('Bottom');
  expect(hints.textContent).toBe('StartRighttogether: Close');
});

it('says what a press was: a tap, a hold, or too short for one (#905)', () => {
  const tester = open(), last = () => tester.el.querySelector('.pad-tester-last')!.textContent;
  const press = (ms: number) => {
    tester.update({pressed:new Set(['cross']),left:[0,0],right:[0,0]}, clock);
    tester.update({pressed:new Set(['cross']),left:[0,0],right:[0,0]}, clock += ms);
    tester.update({pressed:new Set(),left:[0,0],right:[0,0]}, clock);
    clock += 1000;
  };
  press(100);
  expect(last()).toBe('Bottom · Tap · 0.1 s');
  press(400);
  expect(last()).toBe('Bottom · Let go too early · 0.4 s');
  press(600);
  expect(last()).toBe('Bottom · Hold · 0.6 s');
  expect(tester.el.querySelectorAll('.hold-ring')).toHaveLength(0);
  tester.close();
});

it('left and right change the hold duration, once per press', () => {
  const tester = open();
  const press = (button: 'left' | 'right') => {
    for (let i = 0; i < 3; i++) tester.update({pressed:new Set([button]),left:[0,0],right:[0,0]}, clock += 16);
    tester.update({pressed:new Set(),left:[0,0],right:[0,0]}, clock += 16);
  };
  press('left');
  expect(holdMs).toBe(300);
  press('left'); press('right'); press('right');
  expect(holdMs).toBe(700);
  expect(tester.el.textContent).toContain('0.7 s');
  tester.close();
});
