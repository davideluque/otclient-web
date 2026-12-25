import { expect, it } from 'vitest';
import { secureModeHint } from '../lib/combat/strikeSafety';

it('says what secure mode does on this server, as it is now (#912)', () => {
  expect(secureModeHint(true, true)).toBe('You hit only players who attacked you first.');
  expect(secureModeHint(true, false)).toContain('area spells still hit them');
  for (const spares of [true, false]) expect(secureModeHint(false, spares)).toContain('except your party and guild');
});
