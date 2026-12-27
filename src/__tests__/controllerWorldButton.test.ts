// @vitest-environment happy-dom
// #1117: the picture of R3 at a monster, a body or a door says what the line at the bottom left says, and nothing else.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Container, Graphics } from 'pixi.js';
import type { WorldCreature } from '../lib/GameWorld';
import { saveLootButton } from '../lib/gamepad/bindings';
import { setFamilyChoice } from '../lib/gamepad/buttonNames';
import { loadGestures, saveGestures } from '../lib/gamepad/gesturePreferences';
import type { OpenableThing, TileActions } from '../lib/jamera/interactions';
import { savePlayStyle } from '../lib/playStyle';
import { setWorldTextUnit, setWorldTextZoom } from '../lib/render/worldText';
import { ANNA, door, endPlay, L1, L2, ladder, NPC, play, R3, RAT, SELF, startClock, WOLF } from './helpers/controllerPlay';

const RIGHT = 15, CIRCLE = 1;
const body: Partial<TileActions> = { use: 'open', useVerb: 'Open', useTarget: { thingId: 9, stackPos: 1 } };
beforeEach(startClock);
afterEach(() => { endPlay(); savePlayStyle('automatic'); });

/** Only you and what is on the tiles. */
function alone(tiles: Record<string, Partial<TileActions>>) {
  const t = play(tiles);
  t.creatures.length = 0; t.world.creatureRevision++;
  t.wait(6000); // No fight any more.
  return t;
}

describe('the button at a monster', () => {
  it('is at the one the line names, and at the next one after each press', () => {
    const t = play({});
    expect([t.line(), t.picture()]).toEqual([expect.stringContaining('R3 · Attack: Rat'), 'R3 at ' + RAT]);
    t.tap(R3); t.wait(50);
    expect([t.line(), t.picture()]).toEqual([expect.stringContaining('R3 · Attack: Wolf'), 'R3 at ' + WOLF]);
  });

  it('is gone where a press only goes on with the fight', () => {
    const t = play({});
    t.creatures.length = 1; t.world.creatureRevision++;
    t.tap(R3); t.wait(50);
    expect(t.combat.targetId).toBe(RAT);
    expect(t.picture()).toBeNull();
    t.change({ '101,100': door }); t.wait(50); // The door is for a hold.
    expect(t.picture()).toBeNull();
  });

  it('is there only while you stand, like the line', () => {
    const t = play({});
    t.hold(RIGHT, true);
    expect([t.line(), t.picture()]).toEqual(['', null]);
    t.hold(RIGHT, false);
    expect([t.line(), t.picture()]).toEqual(['', null]);
    t.wait(400);
    expect(t.picture()).toBe('R3 at ' + RAT);
  });

  it('stays with the one that was named while the button is down', () => {
    const t = play({});
    t.hold(R3, true);
    Object.assign(t.creatures[0], { x: 97 }); Object.assign(t.creatures[1], { y: 101 }); t.world.creatureRevision++;
    t.wait(50);
    expect([t.line(), t.picture()]).toEqual([expect.stringContaining('Attack: Rat'), 'R3 at ' + RAT]);
  });

  it('goes to one of two at the same distance, the one of the line', () => {
    const t = play({});
    Object.assign(t.creatures[1], { x: 100, y: 101 }); t.world.creatureRevision++;
    t.wait(50);
    const name = t.picture() === 'R3 at ' + RAT ? 'Rat' : 'Wolf';
    expect(t.picture()).not.toBeNull();
    expect(t.line()).toContain('Attack: ' + name);
  });

  it('leaves one that dies, changes floor or is gone, and comes back with a new name plate', () => {
    const t = play({});
    t.creatures[0].health = 0; t.world.creatureRevision++; t.wait(50);
    expect(t.picture()).toBe('R3 at ' + WOLF);
    t.creatures[1].z = 6; t.world.creatureRevision++; t.wait(50);
    expect(t.picture()).toBeNull();
    t.creatures[1].z = 7; t.world.creatureRevision++;
    t.plates.get(WOLF)!.destroy({ children: true });
    t.plates.delete(WOLF); t.wait(50);
    expect(t.picture()).toBeNull();
    t.plates.set(WOLF, new Container()); t.wait(50);
    expect(t.picture()).toBe('R3 at ' + WOLF);
    t.creatures.length = 0; t.world.creatureRevision++; t.wait(50);
    expect(t.picture()).toBeNull();
  });
});

describe('the button at a thing', () => {
  it.each([['a body', body], ['a closed door', door], ['an open door', { ...door, useVerb: 'Close' as const }]])('is at %s in front of you', (_, tile) => {
    const t = alone({ '101,100': tile });
    expect([t.line(), t.picture()]).toEqual([expect.stringContaining('R3 · ' + tile.useVerb), 'R3 at 101,100']);
  });

  it('is at your own health bar for a body underfoot', () => {
    const t = alone({ '100,100': body });
    expect([t.line(), t.picture()]).toEqual([expect.stringContaining('R3 · Open'), 'R3 at ' + SELF]);
  });

  it('is not at a ladder, a lever or an NPC, which only the line names', () => {
    const t = alone({ '101,100': ladder() });
    expect([t.line(), t.picture()]).toEqual([expect.stringContaining('Climb'), null]);
    t.change({ '101,100': { ...door, useVerb: 'Use' } }); t.wait(50);
    expect([t.line(), t.picture()]).toEqual([expect.stringContaining('R3 · Use'), null]);
    t.change({ '101,100': {} });
    t.creatures.push({ id: NPC, name: 'Sam', x: 101, y: 100, z: 7, health: 100 } as WorldCreature); t.world.creatureRevision++; t.wait(50);
    expect([t.line(), t.picture()]).toEqual([expect.stringContaining('Talk: Sam'), null]);
  });

  it('is never at a player, whom R3 does not attack', () => {
    const t = alone({});
    t.plates.set(ANNA, new Container());
    t.creatures.push({ id: ANNA, name: 'Anna', x: 101, y: 100, z: 7, health: 100 } as WorldCreature); t.world.creatureRevision++; t.wait(50);
    expect(t.line()).not.toContain('Attack');
    expect(t.picture()).toBeNull();
  });

  it('leaves a body to the line when R3 loots it', () => {
    saveLootButton('r3');
    const t = alone({ '101,100': door });
    expect(t.picture()).toBe('R3 at 101,100');
    const position = { x: 100, y: 99, z: 7 };
    t.bodies['100,99'] = [{ position, thingId: 106, stackPos: 1, item: { id: 106 } } as OpenableThing];
    t.world.onCreatureDied!({ id: RAT, ...position, health: 0 } as WorldCreature);
    t.wait(1000);
    expect([t.line(), t.picture()]).toEqual([expect.stringContaining('Loot'), null]);
  });
});

describe('the button itself', () => {
  it('has the name that the line gives it, on every controller', () => {
    const t = play({});
    setFamilyChoice('xbox'); t.wait(50);
    expect([t.line(), t.picture()]).toEqual([expect.stringContaining('RS · Attack: Rat'), 'RS at ' + RAT]);
    setFamilyChoice('auto');
  });

  it('is the one that attacks when R3 has another job, and none when no button does', () => {
    const gestures = loadGestures();
    gestures.r3.press = 'action:next'; gestures.touchpad.press = 'action:interact';
    saveGestures(gestures);
    const t = play({});
    expect([t.line(), t.picture()]).toEqual([expect.stringContaining('Touchpad · Attack: Rat'), 'Touchpad at ' + RAT]);
    endPlay(); startClock();
    gestures.touchpad.press = '';
    saveGestures(gestures);
    const none = play({});
    expect(none.line()).not.toContain('Attack');
    expect(none.picture()).toBeNull();
  });

  it('stays with L1 or L2 held, as the line does', () => {
    const t = play({});
    for (const button of [L1, L2]) {
      t.hold(button, true);
      expect([t.line(), t.picture()]).toEqual([expect.stringContaining('R3 · Attack: Rat'), 'R3 at ' + RAT]);
      t.hold(button, false);
    }
  });

  it('is gone while the battle list has the attack', () => {
    const t = play({});
    t.hold(R3, true); t.wait(700); t.hold(R3, false); t.wait(50);
    expect([t.line(), t.picture()]).toEqual([expect.not.stringContaining('Attack'), null]);
    t.tap(CIRCLE); t.wait(100);
    expect(t.picture()).toBe('R3 at ' + RAT);
  });

  it('is gone while the menu of a door is open', async () => {
    const t = alone({ '101,100': door });
    expect(t.picture()).toBe('R3 at 101,100');
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    t.hold(R3, true); t.wait(700); t.hold(R3, false);
    expect(document.querySelector('.action-sheet')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(20); // The page tells about the new menu.
    t.wait(50);
    expect([t.line(), t.picture()]).toEqual(['', null]);
  });

  it.each(['automatic', 'controller'] as const)('is gone at once with the mouse, a finger or a key, also with the look: %s', style => {
    savePlayStyle(style);
    const t = play({});
    for (const pointerType of ['mouse', 'touch']) {
      expect(t.picture()).toBe('R3 at ' + RAT);
      window.dispatchEvent(new PointerEvent('pointerdown', { pointerType }));
      expect(t.picture()).toBeNull();
      t.wait(500);
      expect(t.picture()).toBeNull();
      t.tap(L1); t.wait(400);
    }
    expect(t.picture()).toBe('R3 at ' + RAT);
    t.pad.connected = false; t.wait(50);
    expect(t.picture()).toBeNull();
  });

  it('does not stay behind when the window loses the focus', () => {
    const t = alone({ '101,100': door });
    expect(t.picture()).toBe('R3 at 101,100');
    const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    window.dispatchEvent(new Event('blur'));
    t.wait(100);
    expect(t.picture()).toBeNull();
    focus.mockRestore();
    window.dispatchEvent(new Event('focus'));
    t.wait(400);
    expect(t.picture()).toBe('R3 at 101,100');
  });

  it('is drawn again only when its name or size changes, and hiding it leaves the map alone', () => {
    const t = play({});
    const draws = vi.spyOn(Graphics.prototype, 'clear'), hangs = vi.spyOn(Container.prototype, 'addChild'), leaves = vi.spyOn(Container.prototype, 'removeChild');
    t.wait(1000);
    t.hold(RIGHT, true); t.hold(RIGHT, false); t.wait(400);
    expect(t.picture()).toBe('R3 at ' + RAT);
    t.tap(R3); t.wait(50);
    expect(t.picture()).toBe('R3 at ' + WOLF);
    expect(draws).not.toHaveBeenCalled();
    expect(hangs).toHaveBeenCalledTimes(1); // To the wolf.
    setWorldTextZoom(4); setWorldTextUnit(1.4); t.wait(100);
    expect(draws).toHaveBeenCalledTimes(1);
    expect(leaves.mock.calls.length).toBeLessThanOrEqual(1);
  });
});
