// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { describePad, openInputTester } from '../lib/gamepad/inputTester';
import { familyListenerCount, resetButtonNames, setDetectedPad } from '../lib/gamepad/buttonNames';

afterEach(() => { resetButtonNames(); document.body.replaceChildren(); });

it('shows every control including resting triggers and both signed stick vectors', () => {
  const text = describePad({pressed:new Set(['l2']),left:[-.5,1],right:[0,0]});
  expect(text).toContain('L2: down');
  expect(text).toContain('R2: up');
  expect(text).toContain('Left stick: -0.50, 1.00');
  expect(text).toContain('Right stick: 0.00, 0.00');
  expect(describePad(null)).toContain('No mapped controller');
});

it('names the buttons of the pad in use, not internal ids (#717 review)', () => {
  setDetectedPad('Xbox Wireless Controller Extended Gamepad');
  const text = describePad({pressed:new Set(['cross','l1']),left:[0,0],right:[0,0]});
  expect(text).toContain('A: down');
  expect(text).toContain('LB: down');
  expect(text).toContain('D-pad up: up');
  expect(text).not.toMatch(/\b(cross|circle|l1|options)\b/);
});

it('closing the tester stops following button-name changes', () => {
  const before = familyListenerCount();
  const tester = openInputTester();
  const button = tester.el.querySelector('button')!;
  tester.close();
  expect(familyListenerCount()).toBe(before);
  setDetectedPad('xinput');
  // A listener left behind would rewrite the removed button.
  expect(button.textContent).toBe('Close · Start + Right');
});
