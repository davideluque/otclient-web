// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { openInputTester } from '../lib/gamepad/inputTester';
import { familyListenerCount, resetButtonNames, setDetectedPad } from '../lib/gamepad/buttonNames';

afterEach(() => { resetButtonNames(); document.body.replaceChildren(); });

const down = (tester: ReturnType<typeof openInputTester>) => [...tester.el.querySelectorAll('.pad-tester-keys .down')].map(key => key.textContent);
const text = (tester: ReturnType<typeof openInputTester>) => tester.el.querySelector('output')!.textContent;

it('lights up the buttons that are down and shows both signed stick vectors', () => {
  const tester = openInputTester();
  tester.update({pressed:new Set(['l2']),left:[-.5,1],right:[0,0]});
  expect(tester.el.querySelectorAll('.pad-tester-keys .gp-key')).toHaveLength(17);
  expect(down(tester)).toEqual(['L2']);
  expect([...tester.el.querySelectorAll('.pad-tester-keys .gp-key')].map(key => key.getAttribute('aria-label')).filter(name => name?.endsWith(' down') && name !== 'D-pad down up')).toEqual(['L2 down']);
  expect(text(tester)).toBe('Left stick: -0.50, 1.00 · Right stick: 0.00, 0.00');
  tester.update({pressed:new Set(),left:[0,0],right:[0,0]});
  expect(down(tester)).toEqual([]);
  tester.update(null);
  expect(text(tester)).toContain('No mapped controller');
  tester.close();
});

it('names the buttons of the pad in use, not internal ids (#717 review)', () => {
  setDetectedPad('Xbox Wireless Controller Extended Gamepad');
  const tester = openInputTester();
  tester.update({pressed:new Set(['cross','l1']),left:[0,0],right:[0,0]});
  expect(down(tester)).toEqual(['A','LB']);
  const names = tester.el.querySelector('.pad-tester-keys')!.textContent;
  expect(names).toContain('D-pad up');
  expect(names).not.toMatch(/\b(cross|circle|l1|options)\b/);
  tester.close();
});

it('takes the focus from the settings behind it, and a click on its hint closes it', () => {
  const behind = document.body.appendChild(document.createElement('button'));
  behind.focus();
  const tester = openInputTester(behind);
  expect(tester.el.contains(document.activeElement)).toBe(true);
  tester.el.querySelector<HTMLElement>('.gp-hints span:not(.gp-key)')!.click();
  expect(tester.el.isConnected).toBe(false);
  expect(document.activeElement).toBe(behind);
});

it('closing the tester stops following button-name changes', () => {
  const before = familyListenerCount();
  const tester = openInputTester();
  const names = tester.el.querySelector('.pad-tester-keys')!;
  const hints = tester.el.querySelector('.gp-hints')!;
  tester.close();
  expect(familyListenerCount()).toBe(before);
  setDetectedPad('xinput');
  // A listener left behind would rewrite the removed names.
  expect(names.textContent).toContain('Bottom');
  expect(hints.textContent).toBe('StartRighttogether: close');
});
