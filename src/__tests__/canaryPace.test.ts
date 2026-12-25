import { expect, it } from 'vitest';
import { spells as listed } from '../lib/net/8.6/canary/spells';
import { spells } from '../lib/net/8.6/canary/pace';
import { spells as spells86 } from '../lib/net/8.6/spells';

const wait = (list: typeof listed, words: string) => list.find(s => s.words === words)?.cooldownMs;

it('a spell on the Canary server is ready again in half the time its script says', () => {
  expect(wait(listed, 'exura')).toBe(1000);
  expect(wait(spells, 'exura')).toBe(500);
  expect(spells).toHaveLength(listed.length);
});

it('the other servers keep their own times', () => {
  expect(wait(spells86, 'exura')).toBe(1000);
});
