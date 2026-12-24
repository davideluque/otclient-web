import { describe, expect, it } from 'vitest';
import type { GameWorld, WorldCreature } from '../lib/GameWorld';
import { playerInTheWay, type StrikeView } from '../lib/combat/strikeSafety';
import { spellByWords } from '../lib/spells';

const ME = 0x10000001, BOT = 0x10000002, FRIEND = 0x10000003, RAT = 0x40000001;
const strike = spellByWords('exori flam')!, wave = spellByWords('exevo flam hur')!, heal = spellByWords('exura')!;
const who = (id: number, x: number, y: number, over: Partial<WorldCreature> = {}) =>
  ({ id, name: 'N' + (id & 0xff), x, y, z: 7, direction: 1, health: 100, ...over }) as WorldCreature;

/** I stand at 100,100 and face east: the tile in front is 101,100. */
function view(others: WorldCreature[], over: Partial<StrikeView> = {}, facing = 1): StrikeView {
  const all = [who(ME, 100, 100, { direction: facing }), ...others];
  const world = {
    playerCreatureId: ME, playerX: 100, playerY: 100, playerZ: 7,
    getAllCreatures: () => all, getCreature: (id: number) => all.find((c) => c.id === id),
  } as unknown as GameWorld;
  return { world, safety: true, targetId: 0, isPlayerId: (id) => (id >>> 28) === 1, strikeFollowsTarget: true, ...over };
}

describe('safety on: a strike does not hit a player by accident (#846)', () => {
  it('a player right where the strike lands is in the way, a monster is not', () => {
    expect(playerInTheWay(view([who(BOT, 101, 100)]), strike)?.id).toBe(BOT);
    expect(playerInTheWay(view([who(RAT, 101, 100)]), strike)).toBeNull();
    expect(playerInTheWay(view([]), strike)).toBeNull();
  });

  it('only the tile in front counts, on the same floor', () => {
    expect(playerInTheWay(view([who(BOT, 102, 100)]), strike)).toBeNull();
    expect(playerInTheWay(view([who(BOT, 100, 101)]), strike)).toBeNull();
    expect(playerInTheWay(view([who(BOT, 101, 100, { z: 6 })]), strike)).toBeNull();
    expect(playerInTheWay(view([who(BOT, 100, 101)], {}, 2), strike)?.id).toBe(BOT);
  });

  it('a party member counts as a player too', () => {
    expect(playerInTheWay(view([who(FRIEND, 101, 100, { skull: 'Green', shield: 'Member' })]), strike)?.id).toBe(FRIEND);
  });

  it('a player the server lets me fight is not protected: marked, or attacking me', () => {
    for (const skull of ['Yellow', 'White', 'Red', 'Black'] as const) {
      expect(playerInTheWay(view([who(BOT, 101, 100, { skull })]), strike)).toBeNull();
    }
  });

  it('with safety off nothing is held back', () => {
    expect(playerInTheWay(view([who(BOT, 101, 100)], { safety: false }), strike)).toBeNull();
  });

  it('only strikes: an area spell or a healing spell is not held back here', () => {
    expect(playerInTheWay(view([who(BOT, 101, 100)]), wave)).toBeNull();
    expect(playerInTheWay(view([who(BOT, 101, 100)]), heal)).toBeNull();
  });

  it('a strike goes to my target when the server sends it there, so the tile in front does not matter', () => {
    const others = [who(BOT, 101, 100), who(RAT, 100, 98)];
    expect(playerInTheWay(view(others, { targetId: RAT }), strike)).toBeNull();
    // A target that is dead or gone is no target.
    expect(playerInTheWay(view([who(BOT, 101, 100), who(RAT, 100, 98, { health: 0 })], { targetId: RAT }), strike)?.id).toBe(BOT);
    expect(playerInTheWay(view([who(BOT, 101, 100)], { targetId: RAT }), strike)?.id).toBe(BOT);
    // A server whose strikes always go to the tile in front (7.6).
    expect(playerInTheWay(view(others, { targetId: RAT, strikeFollowsTarget: false }), strike)?.id).toBe(BOT);
  });

  it('a protected player is never a target: secure mode makes the server refuse that attack', () => {
    // The client still shows the choice, the server has no target, the strike goes to the tile in front.
    expect(playerInTheWay(view([who(BOT, 101, 100)], { targetId: BOT }), strike)?.id).toBe(BOT);
    expect(playerInTheWay(view([who(BOT, 101, 100), who(FRIEND, 100, 98)], { targetId: FRIEND }), strike)?.id).toBe(BOT);
    // A marked player can be attacked, also with secure mode on.
    expect(playerInTheWay(view([who(BOT, 101, 100, { skull: 'White' })], { targetId: BOT }), strike)).toBeNull();
    expect(playerInTheWay(view([who(BOT, 101, 100), who(FRIEND, 100, 98, { skull: 'Red' })], { targetId: FRIEND }), strike)).toBeNull();
  });

  it('a turn that is on its way counts: the strike lands where the character will face', () => {
    const south = who(BOT, 100, 101);
    expect(playerInTheWay(view([south]), strike)).toBeNull();
    expect(playerInTheWay(view([south], { facing: 2 }), strike)?.id).toBe(BOT);
    expect(playerInTheWay(view([who(BOT, 101, 100)], { facing: 2 }), strike)).toBeNull();
  });
});
