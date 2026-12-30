import { expect, it } from 'vitest';
import { buildFact, buildLine } from '../lib/buildStamp';

it('shows the package day and the first seven digits of the commit, or just the day without Git', () => {
  expect(buildLine('20261230-d4591b5fd347')).toBe('Version 30 December 2026 · d4591b5');
  expect(buildLine('20260102')).toBe('Version 2 January 2026');
});

it('shows the same development version in the menu and Advanced', () => {
  expect(buildLine()).toBe('Development version');
  expect(buildFact.section).toBe('Advanced');
  expect(buildFact.text()).toBe(buildLine());
});
