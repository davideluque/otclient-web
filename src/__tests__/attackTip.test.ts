// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { attackTip } from '../lib/controllerHints';
import { ATTACK_TIP_READ_MS, createAttackTip } from '../lib/gamepad/attackTip';

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());
const frame = (now: number, more: { calm?: boolean; seen?: boolean; target?: boolean } = {}) =>
  ({ calm: more.calm ?? true, monster: () => more.seen ?? true, target: more.target ?? false, now });

it('shows while a monster is in view, until the first target', () => {
  const tip = createAttackTip();
  expect(tip.update(frame(0, { seen: false }))).toBe(false);
  expect(tip.update(frame(10))).toBe(true);
  expect(tip.update(frame(20, { calm: false }))).toBe(false);
  expect(tip.update(frame(30))).toBe(true);
  expect(tip.update(frame(40, { target: true }))).toBe(false);
  expect(tip.update(frame(50))).toBe(false);
  expect(createAttackTip().update(frame(0))).toBe(false);
});

it('never shows to a player who already attacks', () => {
  createAttackTip().update(frame(0, { target: true, seen: false }));
  expect(createAttackTip().seen).toBe(true);
});

it('counts as read after a while in view, and Settings can show it again', () => {
  const tip = createAttackTip();
  tip.update(frame(0));
  expect(tip.update(frame(ATTACK_TIP_READ_MS - 1))).toBe(true);
  expect(tip.update(frame(ATTACK_TIP_READ_MS))).toBe(false);
  tip.showAgain();
  expect(tip.update(frame(ATTACK_TIP_READ_MS + 10))).toBe(true);
});

it('names the button the player has for it', () => {
  expect(attackTip('L3')).toBe('Press L3 to attack the nearest monster.');
  expect(attackTip('Hold R3')).toBe('Hold R3 to attack the nearest monster.');
  expect(attackTip(undefined)).toBeNull();
});
