// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindCombatModes } from '../lib/jamera/combatModesBinding';
import type { GameClient } from '../lib/net/common/GameClient';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

function game(held = () => false) {
  const protocol = new GameProtocol(), chase: number[] = [], told = vi.fn();
  const client = {
    getProtocol: () => protocol,
    send: (p: { toUint8Array(): Uint8Array }) => chase.push(p.toUint8Array()[2]),
  } as unknown as GameClient;
  return { modes: bindCombatModes(client, told, held), chase, told };
}
const saved = () => JSON.parse(localStorage.getItem('otclient.combatModes')!).chase;

it('goes off once when the player walks in a fight, and stays off until the player turns it on again', () => {
  const { modes, chase, told } = game();
  modes.update({ chase: true });
  modes.manualDirection(true, false); // No fight: nothing to chase.
  modes.manualDirection(false, true);
  expect(chase).toEqual([0, 1]);
  modes.manualDirection(true, true);
  modes.manualDirection(true, true);
  modes.manualDirection(false, true);
  modes.beforeTarget(); // The next monster.
  modes.update({ fightMode: 3 });
  expect(chase).toEqual([0, 1, 0, 0]);
  expect(told).toHaveBeenCalledOnce();
  expect([modes.modes.state.chase, saved()]).toEqual([false, false]);
  modes.update({ chase: true });
  expect([chase.at(-1), saved()]).toEqual([1, true]);
});

it('goes off before the attack when a direction is held already, and with a walk to a place', () => {
  let holding = true;
  const { modes, chase } = game(() => holding);
  modes.update({ chase: true });
  modes.beforeTarget();
  expect(chase.at(-1)).toBe(0);
  holding = false;
  modes.update({ chase: true });
  modes.beforeTarget();
  expect(chase.at(-1)).toBe(1);
  modes.manualRoute();
  expect(chase.at(-1)).toBe(0);
});

it('stays on while walking when the player switched that off', () => {
  const { modes, chase, told } = game(() => true);
  modes.setOverrideEnabled(false);
  modes.update({ chase: true });
  modes.manualDirection(true, true);
  modes.beforeTarget();
  modes.manualRoute();
  expect(chase).toEqual([0, 1]);
  expect(told).not.toHaveBeenCalled();
});
