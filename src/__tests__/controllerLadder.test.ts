// @vitest-environment happy-dom
// #1025: at a ladder R3 leaves and R2 fights, from the pressed stick to what is sent.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorldCreature } from '../lib/GameWorld';
import { saveLootButton } from '../lib/gamepad/bindings';
import type { OpenableThing } from '../lib/jamera/interactions';
import { door, endPlay, ladder, R2, NPC, play, R3, RAT, startClock, WOLF } from './helpers/controllerPlay';

beforeEach(startClock);
afterEach(endPlay);

describe('at a ladder with monsters around', () => {
  it('says Climb and leaves with one press', () => {
    const t = play({ '100,100': ladder() });
    expect(t.line()).toContain('Climb');
    t.tap(R3);
    expect(t.climbed).toEqual(['100,100,7']);
    expect(t.combat.targetId).toBe(0);
  });

  it('at a rope spot follows the rope, which no change of the map announces', () => {
    const t = play({ '100,100': { ropeSpot: true } });
    expect(t.line()).not.toContain('Attack');
    t.tiles['100,100'] = { ropeSpot: true, ...ladder() }; // The bag with the rope was opened.
    t.wait(150);
    expect(t.line()).toContain('Climb');
    // The line may be a moment behind, the press never is.
    t.hold(R3, true);
    t.tiles['100,100'] = { ropeSpot: true };
    t.hold(R3, false);
    expect(t.climbed).toEqual([]);
    expect(t.combat.targetId).toBe(0);
    t.tiles['100,100'] = { ropeSpot: true, ...ladder() };
    t.wait(150);
    t.tap(R3);
    expect(t.climbed).toEqual(['100,100,7']);
    t.tiles['100,100'] = { ropeSpot: true };
    t.wait(700);
    expect(t.line()).not.toContain('Climb');
    t.tap(R3);
    expect(t.climbed).toHaveLength(1);
    expect(t.combat.targetId).toBe(0);
  });

  it('does not look through what is carried in every frame at a rope spot', () => {
    const t = play({ '100,100': { ropeSpot: true } });
    const look = vi.spyOn(t.interactions, 'describeTile');
    t.wait(80); // Five frames; one look checks at most nine tiles.
    expect(look.mock.calls.length).toBeLessThanOrEqual(9);
  });

  it('fights with R2 and leaves with R3 in the middle of it', () => {
    const t = play({ '100,100': ladder() });
    t.tap(R2); expect(t.combat.targetId).toBe(RAT);
    t.tap(R2); expect(t.combat.targetId).toBe(WOLF);
    expect(t.climbed).toEqual([]);
    t.tap(R3);
    expect(t.climbed).toEqual(['100,100,7']);
  });

  it('leaves with a slow press too, up to the moment the menu opens', () => {
    const t = play({ '100,100': ladder() });
    t.tap(R3, 400);
    expect(t.climbed).toHaveLength(1);
  });

  it('a slow press counts at a door too', () => {
    const t = play({ '101,100': door });
    t.tap(R3, 400);
    expect(t.climbed).toEqual(['101,100,7']);
    expect(t.combat.targetId).toBe(0);
  });

  it('leaves when the button went down one step before the ladder', () => {
    const t = play({ '101,100': { creatureId: NPC }, '102,100': ladder() });
    expect(t.line()).not.toContain('Attack');
    t.hold(R3, true);
    t.goTo(102, 100);
    t.hold(R3, false);
    expect(t.climbed).toEqual(['102,100,7']);
    expect(t.combat.targetId).toBe(0);
  });

  it('leaves when the line on the screen is still the one from the step before', () => {
    const t = play({ '103,100': ladder() });
    expect(t.line()).not.toContain('Attack');
    t.goTo(103, 100);
    t.tap(R3);
    expect(t.climbed).toEqual(['103,100,7']);
  });

  it('leaves when blood drips on the ladder during the press', () => {
    const t = play({ '100,100': ladder() });
    t.hold(R3, true);
    t.change({ '100,100': ladder(2) });
    t.hold(R3, false);
    expect(t.climbed).toHaveLength(1);
  });

  it('leaves while the tile in front has not arrived yet', () => {
    const t = play({ '100,100': ladder(), '101,100': { loaded: false } });
    t.tap(R3);
    expect(t.climbed).toHaveLength(1);
  });

  it('takes the ladder underfoot even when facing another', () => {
    const t = play({ '100,100': ladder(), '101,100': ladder() });
    t.tap(R3);
    expect(t.climbed).toEqual(['100,100,7']);
  });

  it('leaves the ladder underfoot when a monster stands on the one in front', () => {
    const t = play({ '100,100': ladder(), '101,100': ladder() });
    t.creatures[0].x = 101; t.world.creatureRevision++;
    t.tap(R3);
    expect(t.climbed).toEqual(['100,100,7']);
  });

  it('does not come straight back with a nervous second press, but does after that', () => {
    const t = play({ '100,100': ladder() });
    t.tap(R3); t.goTo(100, 100, 6); t.tap(R3);
    expect(t.climbed).toEqual(['100,100,7']);
    t.wait(600); t.tap(R3);
    expect(t.climbed).toEqual(['100,100,7', '100,100,6']);
  });

  it('respects a custom loot button even at a ladder', () => {
    saveLootButton('r3');
    const t = play({ '101,100': door });
    t.creatures.length = 0; t.world.creatureRevision++;
    const position = { x: 100, y: 99, z: 7 };
    t.bodies['100,99'] = [{ position, thingId: 106, stackPos: 1, item: { id: 106 } } as OpenableThing];
    t.world.onCreatureDied!({ id: RAT, ...position, health: 0 } as WorldCreature);
    t.wait(1000);
    expect(t.line()).toContain('Loot');
    t.change({ '100,100': ladder() });
    t.wait(50);
    expect(t.line()).toContain('Loot');
    t.tap(R3);
    expect(t.climbed).toEqual([]);
  });

  it('can open a door immediately after climbing', () => {
    const t = play({ '100,100': ladder() });
    t.tap(R3);
    t.change({ '100,100': {}, '101,100': door });
    t.goTo(100, 100, 6);
    t.tap(R3);
    expect(t.climbed).toEqual(['100,100,7', '101,100,6']);
  });
});

describe('one attack per pull, even while walking', () => {
  it.each([
    ['slow', [0, .08, .2, .24, .25, .4, .7, 1, .6, .3, .1, 0], [4]],
    ['half', [0, .3, .5, .4, .2, .09, .25], [1, 6]],
    ['trembling', [.26, .24, .27, .11, .26, .1, .31, .09, .24, .26], [0, 9]],
    ['digital', [1, 1, 1, 0, 1, 0], [0, 4]],
  ] as const)('%s', (_, travel, at) => {
    const t = play({ '99,100': ladder() });
    const attack = vi.spyOn(t.combat, 'attackNextMonster');
    t.pad.axes[0] = 1;
    const pulled: number[] = [];
    travel.forEach((value, i) => {
      t.pad.buttons[R2] = { value, pressed: value > 0 };
      t.wait(160);
      if (attack.mock.calls.length > pulled.length) pulled.push(i);
    });
    expect(pulled).toEqual(at);
    expect(attack).toHaveBeenCalledTimes(at.length);
    expect(t.combat.targetId).toBe(at.length === 1 ? RAT : WOLF);
    expect(t.climbed).toEqual([]);
  });
});

it('keeps L2 and R2 pulled together a spell, however far each has come', () => {
  const t = play({});
  const attack = vi.spyOn(t.combat, 'attackNextMonster');
  t.pad.buttons[6] = { value: .3, pressed: true };
  t.pad.buttons[R2] = { value: .3, pressed: true };
  t.wait(50);
  expect(attack).not.toHaveBeenCalled();
});

it('leaves a door open that a second, nervous press comes to', () => {
  const t = play({ '101,100': door });
  t.creatures.length = 0; t.world.creatureRevision++;
  t.wait(400);
  t.tap(R3);
  expect(t.climbed).toEqual(['101,100,7']);
  t.change({ '101,100': { ...door, useVerb: 'Close', useTarget: { thingId: 999, stackPos: 1 } } });
  t.wait(100); t.tap(R3);
  expect(t.climbed).toEqual(['101,100,7']);
  t.wait(700); t.tap(R3);
  expect(t.climbed).toEqual(['101,100,7', '101,100,7']);
});
