// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  vi.resetModules();
});

it('keeps only the windows left open across a reload', async () => {
  const { rememberWindow } = await import('../lib/openWindows');
  rememberWindow('battle', true);
  rememberWindow('skills', true);
  rememberWindow('battle', false);
  expect(localStorage.length).toBe(1);
  vi.resetModules();
  const { wasOpen } = await import('../lib/openWindows');
  expect(wasOpen('battle')).toBe(false);
  expect(wasOpen('skills')).toBe(true);
});

it('remembers the choice for this page even without storage', async () => {
  vi.stubGlobal('localStorage', undefined);
  const { rememberWindow, wasOpen } = await import('../lib/openWindows');
  rememberWindow('inventory', true);
  expect(wasOpen('inventory')).toBe(true);
  rememberWindow('inventory', false);
  expect(wasOpen('inventory')).toBe(false);
});

it('starts with what has a place in the side panels, and only with them', async () => {
  const { rememberWindow, wasOpen } = await import('../lib/openWindows');
  const { desktopPlan, publishPlan } = await import('../lib/ui/desktopPlan');
  expect(wasOpen('battle')).toBe(false);
  publishPlan(desktopPlan(1920, 1080, 1, {}, 96));
  expect(['battle', 'inventory', 'backpack', 'skills'].map(name => wasOpen(name as 'battle'))).toEqual([true, true, true, false]);
  rememberWindow('battle', false);
  expect(['battle', 'inventory', 'backpack'].map(name => wasOpen(name as 'battle'))).toEqual([false, true, true]);
  publishPlan(null);
  expect(['battle', 'inventory'].map(name => wasOpen(name as 'battle'))).toEqual([false, true]); // A choice holds without them, too.
});
