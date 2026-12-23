import { describe, expect, it } from 'vitest';
import { damageAttacker, describesCreature } from '../lib/net/common/damageText';

describe('damageAttacker', () => {
  it('reads the attacker from the damage line of either server', () => {
    expect(damageAttacker('eventDefault', 'You lose 1 hitpoint due to an attack by a snake.')).toBe('a snake');
    expect(damageAttacker('statusDefault', 'You lose 6 hitpoints due to an attack by Mr. Smith.')).toBe('Mr. Smith');
    expect(damageAttacker('statusDefault', 'You lose 1.2K hitpoints due to an attack by a troll. (Prey Damage Reduction -10%)')).toBe('a troll');
  });
  it('names nobody for poison without an owner, your own attack, mana, or somebody else', () => {
    for (const text of ['You lose 1 hitpoint.', 'You lose 5 hitpoints due to your own attack.',
      'You lose 5 mana due to an attack by a troll.', 'Trinity loses 5 hitpoints due to an attack by a troll.']) {
      expect(damageAttacker('statusDefault', text)).toBeNull();
    }
    expect(damageAttacker('infoDescription', 'You lose 1 hitpoint due to an attack by a snake.')).toBeNull();
  });
});

it('matches a description with the creature name, article or not', () => {
  expect(describesCreature('an orc', 'Orc', true)).toBe(true);
  expect(describesCreature('The Old Widow', 'The Old Widow', true)).toBe(true);
  expect(describesCreature('Trinity', 'Trinity', false)).toBe(true);
  expect(describesCreature('an orc warlord', 'Orc', true)).toBe(false);
  expect(describesCreature('a snake', 'Snake', false)).toBe(false); // A player called Snake.
});
