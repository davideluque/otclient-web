// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { buildFact, buildLine } from '../lib/buildStamp';

afterEach(() => { document.head.replaceChildren(); });

it('says when the build was made, in the time of the player, and the short commit (#908)', () => {
  const at = new Date('2026-12-25T12:34:56.789Z');
  const clock = String(at.getHours()).padStart(2, '0') + ':' + String(at.getMinutes()).padStart(2, '0');
  const line = buildLine('0123456789ab · 2026-12-25T12:34:56.789Z');
  expect(line).toContain('December 2026');
  expect(line).toContain(clock);
  expect(line.endsWith(' · 01234567')).toBe(true);
});

it('is the last line of Advanced, only in a build with a stamp', () => {
  expect(buildFact()).toEqual([]);
  const meta = document.head.appendChild(document.createElement('meta'));
  meta.name = 'tv-build';
  meta.content = '0123456789ab · 2026-12-25T12:34:56.789Z';
  expect(buildFact()).toMatchObject([{ section: 'Advanced', last: true }]);
});
