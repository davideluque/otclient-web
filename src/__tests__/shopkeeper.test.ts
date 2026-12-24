import { describe, expect, it } from 'vitest';
import { createShopkeeperGuess, NPC_ANSWER_MEMORY_MS } from '../lib/shopkeeper';
import { npcsInEarshot } from '../lib/npcEarshot';

describe('whose shop opens (#758)', () => {
  it('is the only NPC near, also when it never spoke', () => {
    const guess = createShopkeeperGuess(() => 0);
    expect(guess.name(['Sam'])).toBe('Sam');
    expect(guess.name([])).toBeNull();
  });

  it('is the one of several that answered the player', () => {
    let now = 1000;
    const guess = createShopkeeperGuess(() => now);
    expect(guess.name(['Sam', 'Lea'])).toBeNull();
    guess.answeredBy('Lea');
    now += 5000;
    expect(guess.name(['Sam', 'Lea'])).toBe('Lea');
  });

  it('stays unknown when two of them answered, or when the one who did is not near', () => {
    let now = 1000;
    const guess = createShopkeeperGuess(() => now);
    guess.answeredBy('Lea');
    guess.answeredBy('Sam');
    now += 1000;
    expect(guess.name(['Sam', 'Lea'])).toBeNull();
    expect(guess.name(['Tom', 'Ann'])).toBeNull();
  });

  it('forgets an answer when the NPC itself has forgotten the player', () => {
    let now = 1000;
    const guess = createShopkeeperGuess(() => now);
    guess.answeredBy('Sam');
    now += NPC_ANSWER_MEMORY_MS - 1;
    guess.answeredBy('Lea');
    expect(guess.name(['Sam', 'Lea'])).toBeNull();
    now += 2;
    expect(guess.name(['Sam', 'Lea'])).toBe('Lea');
  });

  it('does not choose between two NPCs of the same name', () => {
    const guess = createShopkeeperGuess(() => 0);
    guess.answeredBy('Guard');
    expect(guess.name(['Guard', 'Guard'])).toBeNull();
  });
});

describe('npcsInEarshot', () => {
  it('lists the NPCs on the player\'s floor within five tiles', () => {
    const isNpc = (id: number) => id >= 70;
    const spot = (id: number, x: number, y: number, z = 7) => ({ id, name: 'N' + id, x, y, z });
    expect(npcsInEarshot({ x: 100, y: 100, z: 7 },
      [spot(70, 104, 100), spot(71, 95, 105), spot(72, 106, 100), spot(73, 100, 100, 6), spot(5, 101, 100)], isNpc)).toEqual(['N70', 'N71']);
  });
});
