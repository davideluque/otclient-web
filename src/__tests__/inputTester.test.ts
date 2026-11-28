import { expect, it } from 'vitest';
import { describePad } from '../lib/gamepad/inputTester';

it('shows every control including resting triggers and both signed stick vectors', () => {
  const text = describePad({pressed:new Set(['l2']),left:[-.5,1],right:[0,0]});
  expect(text).toContain('l2: down');
  expect(text).toContain('r2: up');
  expect(text).toContain('Left stick: -0.50, 1.00');
  expect(text).toContain('Right stick: 0.00, 0.00');
  expect(describePad(null)).toContain('No mapped controller');
});

