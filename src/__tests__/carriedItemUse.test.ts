import { expect, it } from 'vitest';
import { carriedItemUse } from '../lib/jamera/carriedItemUse';
import type { GameClient } from '../lib/net/common/GameClient';
import { useCoins } from '../lib/net/8.6/canary/coins';

const position = { x: 0xffff, y: 64, z: 2 };

function use(id: number, count: number, useOnItself?: typeof useCoins) {
  const sent: unknown[] = [];
  const actions = { useOnItself, buildUseItem: (...args: unknown[]) => ['use', ...args], buildUseItemWith: (...args: unknown[]) => ['with', ...args] };
  const client = { send: (packet: unknown) => sent.push(packet), getProtocol: () => ({ actions }) } as unknown as GameClient;
  const action = carriedItemUse(client, { position, thingId: id, stackPos: 2 }, false, () => null, count);
  action?.onSelect();
  return { label: action?.label, sent };
}

it('changes coins by using them on themselves where the server wants that', () => {
  expect(use(3031, 100, useCoins)).toEqual({ label: 'Change to platinum', sent: [['with', position, 3031, 2, position, 3031, 2]] });
  expect(use(3035, 100, useCoins).label).toBe('Change to crystal');
  expect(use(3035, 5, useCoins).label).toBe('Change 1 to 100 gold');
  // The server refuses every use of a few gold coins: the menu offers none.
  expect(use(3031, 99, useCoins)).toEqual({ label: undefined, sent: [] });
});

it('uses every other item, and coins on every other server, the ordinary way', () => {
  expect(use(3492, 100, useCoins)).toEqual({ label: 'Use', sent: [['use', position, 3492, 2, 0]] });
  expect(use(3031, 100)).toEqual({ label: 'Use', sent: [['use', position, 3031, 2, 0]] });
});
