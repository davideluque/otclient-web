// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import { createMouseNotes } from '../lib/jamera/mouseNotes';

beforeEach(() => localStorage.clear());

it('says each thing three times on a device, then never again', () => {
  const show = vi.fn();
  const first = createMouseNotes(show);
  expect([first('door'), first('door'), first('attack')]).toEqual([true, true, true]);
  const later = createMouseNotes(show); // The next visit.
  expect([later('door'), later('door'), later('attack')]).toEqual([true, false, true]);
  expect(show.mock.calls.map(([text]) => text)).toEqual(['Right click opens and closes doors.', 'Right click opens and closes doors.', 'Right click attacks.',
    'Right click opens and closes doors.', 'Right click attacks.']);
});

it('goes on without a place to remember, or with nonsense there', () => {
  localStorage.setItem('jamera.mouseNotes.v1', 'null');
  expect(createMouseNotes(() => {})('talk')).toBe(true);
  localStorage.setItem('jamera.mouseNotes.v1', '{oops');
  expect(createMouseNotes(() => {})('talk')).toBe(true);
});
