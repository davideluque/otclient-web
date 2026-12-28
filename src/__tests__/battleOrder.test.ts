// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameWorld } from '../lib/GameWorld';
import { battleCandidates, bindBattleList } from '../lib/jamera/battleBinding';
import { setWorldView, visibleTileExtent } from '../lib/jamera/viewport';
import { watchPress } from '../lib/pressHold';
import type { CombatBindingHandle } from '../lib/jamera/combatBinding';
import { GameProtocol as Protocol76 } from '../lib/net/7.6/GameProtocol';
import { GameProtocol as Protocol86 } from '../lib/net/8.6/GameProtocol';
import { CanaryGameProtocol } from '../lib/net/8.6/canary/CanaryGameProtocol';

type Protocol = Protocol76 | Protocol86;
const SELF = 0x10000001, PLAYER = 0x10000002, MONSTER = 0x40000000, NPC = 0x80000000;
let cleanup: (() => void)[] = [];

beforeEach(() => { vi.useFakeTimers(); down.clear(); });
afterEach(() => {
  for (const undo of cleanup) undo();
  cleanup = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function setup(creatures: { id: number; name: string; dist: number }[], protocol: Protocol = new Protocol76()) {
  const around = creatures.map(({ id, name, dist }) => ({ id, name, x: 100 + dist, y: 100, z: 7, health: 100 }));
  const world: GameWorld = Object.assign(new GameWorld(protocol), {
    playerCreatureId: SELF, playerX: 100, playerY: 100, playerZ: 7, getAllCreatures: () => around, canSee: () => true });
  const combat = { targetId: 0, followId: 0, attackTarget: vi.fn() };
  const binding = bindBattleList(world, () => combat as unknown as CombatBindingHandle);
  cleanup.push(() => binding.destroy());
  const names = () => [...document.querySelectorAll('.battle-list .name')].map(name => name.textContent);
  const row = (name: string) => [...document.querySelectorAll<HTMLElement>('.battle-list .entry')]
    .find(entry => entry.querySelector('.name')!.textContent === name)!;
  const move = (name: string, dist: number) => { around.find(creature => creature.name === name)!.x = 100 + dist; };
  const leave = (name: string) => { around.splice(around.findIndex(creature => creature.name === name), 1); };
  const join = (id: number, name: string, dist: number) => { around.push({ id, name, x: 100 + dist, y: 100, z: 7, health: 100 }); };
  const wait = (ms = 500) => { vi.advanceTimersByTime(ms); };
  wait(); // The first refresh with everybody in it.
  return { binding, combat, move, leave, join, names, row, wait, world };
}

const RAT = { id: MONSTER + 1, name: 'Rat', dist: 1 }, WOLF = { id: MONSTER + 2, name: 'Wolf', dist: 3 };
const down = new Set<number>();
const touch = (target: EventTarget, type: string, ...ids: number[]) => {
  for (const id of ids) if (type === 'touchstart') down.add(id); else down.delete(id);
  const list = (of: Iterable<number>) => Array.from(of, identifier => ({ identifier }));
  target.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { changedTouches: list(ids), touches: list(down) }));
};
const pageHidden = (hidden: boolean) => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(hidden ? 'hidden' : 'visible');
  document.dispatchEvent(new Event('visibilitychange'));
};
const mouse = (target: EventTarget, type: string, buttons = 1) =>
  target.dispatchEvent(new PointerEvent(type, { pointerType: 'mouse', buttons, bubbles: true }));

describe('the edges of the Battle list', () => {
  for (const [screen, extent] of [
    ['upright', visibleTileExtent(352, 384, { x: 0, y: -32, width: 352, height: 416 }, 1)],
    ['wide', visibleTileExtent(960, 512, { x: 0, y: 0, width: 960, height: 512 }, 2)],
  ] as const) {
    it.each([
      ['left', -1, 0, extent.left], ['right', 1, 0, extent.right],
      ['top', 0, -1, extent.top], ['bottom', 0, 1, extent.bottom],
    ] as const)(screen + ' at the %s edge counts exactly half a square', (_, x, y, edge) => {
      const { world } = setup([RAT]);
      const camera = { x: 100, y: 100 };
      const positions = new Map([[SELF, camera], [RAT.id, { x: 100 + x * edge, y: 100 + y * edge }]]);
      setWorldView(world, { extent, positions });
      for (const offset of [.01, 0, -.01]) {
        camera.x = 100 + offset * x;
        camera.y = 100 + offset * y;
        expect(battleCandidates(world)).toHaveLength(offset < 0 ? 0 : 1);
      }
    });
  }

  it('counts the area left at a corner and follows a gliding creature', () => {
    const { world } = setup([RAT]);
    const rat = { x: 105.5, y: 104 };
    setWorldView(world, { extent: { left: 5.5, right: 5.5, top: 4, bottom: 4 }, positions: new Map([[RAT.id, rat]]) });
    expect(battleCandidates(world)).toHaveLength(0);
    rat.y -= .5;
    expect(battleCandidates(world)).toHaveLength(1);
  });

  it('changes within a tenth of a second when somebody crosses the edge', () => {
    const game = setup([RAT]);
    const rat = { x: 105.6, y: 100 };
    setWorldView(game.world, { extent: { left: 5.5, right: 5.5, top: 4, bottom: 4 }, positions: new Map([[RAT.id, rat]]) });
    game.wait(100);
    expect(game.names()).toEqual([]);
    rat.x = 105.4;
    game.wait(100);
    expect(game.names()).toEqual(['Rat']);
  });

  it('keeps the target and the one followed only while the server sees them', () => {
    const game = setup([{ ...RAT, dist: 6 }, { ...WOLF, dist: 7 }]);
    setWorldView(game.world, { extent: { left: 5.5, right: 5.5, top: 4, bottom: 4 }, positions: new Map() });
    game.wait();
    expect(game.names()).toEqual([]);
    game.combat.targetId = WOLF.id;
    game.combat.followId = RAT.id;
    game.wait();
    expect(game.names()).toEqual(['Wolf', 'Rat']);
    expect(game.row('Wolf').classList.contains('targeted')).toBe(true);
    expect(game.row('Rat').classList.contains('followed')).toBe(true);
    game.world.canSee = () => false;
    game.wait();
    expect(game.names()).toEqual([]);
  });

  it('uses the server window alone before the first frame', () => {
    const game = setup([{ ...RAT, dist: 9 }, { ...WOLF, dist: 10 }]);
    game.world.canSee = c => c.x <= 109;
    expect(battleCandidates(game.world).map(c => c.name)).toEqual(['Rat']);
  });
});

describe('the order of the Battle list', () => {
  it.each([['7.6', new Protocol76(), MONSTER], ['8.6', new Protocol86(), MONSTER], ['Canary', new CanaryGameProtocol(), 0x60000000]])(
    'has the target first, then monsters, players and NPCs, each by distance: %s', (_, protocol, monster) => {
      const game = setup([
        { id: NPC, name: 'Shop', dist: 1 }, { id: PLAYER, name: 'Far friend', dist: 4 }, { id: PLAYER + 1, name: 'Friend', dist: 1 },
        { id: monster + 2, name: 'Wolf', dist: 3 }, { id: monster + 1, name: 'Rat', dist: 2 }, { id: monster + 3, name: 'Troll', dist: 5 }], protocol);
      expect(game.names()).toEqual(['Rat', 'Wolf', 'Troll', 'Friend', 'Far friend', 'Shop']);
      game.combat.targetId = monster + 3;
      game.wait();
      expect(game.names()).toEqual(['Troll', 'Rat', 'Wolf', 'Friend', 'Far friend', 'Shop']);
      game.combat.targetId = PLAYER;
      game.wait();
      expect(game.names()).toEqual(['Far friend', 'Rat', 'Wolf', 'Troll', 'Friend', 'Shop']);
    });

  it('keeps the order of the world for creatures just as far away', () => {
    expect(setup([{ ...WOLF, dist: 2 }, { ...RAT, dist: 2 }]).names()).toEqual(['Wolf', 'Rat']);
  });

  it('leaves out the farthest in a crowd, of whatever kind, but never the target', () => {
    const crowd = Array.from({ length: 30 }, (_, i) => ({ id: MONSTER + 10 + i, name: `Rat ${i}`, dist: 2 + i }));
    const game = setup([...crowd, { id: PLAYER, name: 'Friend', dist: 1 }]);
    expect(game.names()).toHaveLength(25);
    expect(game.names()[24]).toBe('Friend');
    expect(game.names()).not.toContain('Rat 24');
    game.combat.targetId = MONSTER + 39;
    game.wait();
    expect(game.names()).toHaveLength(26);
    expect(game.names()[0]).toBe('Rat 29');
  });

  it('does not change the order that attacks go by', () => {
    const game = setup([{ id: PLAYER, name: 'Friend', dist: 1 }, WOLF]);
    expect(battleCandidates(game.world).map(({ name }) => name)).toEqual(['Friend', 'Wolf']);
  });
});

describe('nobody changes places in the Battle list', () => {
  const holds: [string, (row: HTMLElement) => void, (row: HTMLElement) => void][] = [
    ['a finger', row => touch(row, 'touchstart', 1), row => touch(row, 'touchend', 1)],
    ['a finger that scrolls', row => { touch(row, 'touchstart', 1); row.dispatchEvent(new PointerEvent('pointercancel', { pointerType: 'touch', bubbles: true })); },
      row => touch(row, 'touchcancel', 1)],
    ['a mouse button', row => mouse(row, 'pointerdown'), () => mouse(window, 'pointerup', 0)],
    ['a mouse button released outside the window', row => mouse(row, 'pointerdown'), () => mouse(window, 'pointermove', 0)],
    ['a mouse button released outside, seen by the wheel', row => mouse(row, 'pointerdown'), () => window.dispatchEvent(new MouseEvent('wheel', { buttons: 0 }))],
  ];
  it.each(holds)('under %s', (_, press, release) => {
    const game = setup([RAT, WOLF]), row = game.row('Wolf');
    press(row);
    game.move('Rat', 5);
    game.combat.targetId = WOLF.id;
    game.wait(2000);
    expect(game.names()).toEqual(['Rat', 'Wolf']);
    expect(row.classList.contains('targeted')).toBe(true);
    release(row);
    game.wait(100);
    expect(game.names()).toEqual(['Rat', 'Wolf']);
    game.wait(1000);
    expect(game.names()).toEqual(['Wolf', 'Rat']);
  });

  it('and who walks out of the picture under a finger stays until it is lifted', () => {
    const game = setup([RAT, WOLF]), row = game.row('Rat'), rat = { x: 101, y: 100 };
    setWorldView(game.world, { extent: { left: 5.5, right: 5.5, top: 4, bottom: 4 }, positions: new Map([[RAT.id, rat]]) });
    touch(row, 'touchstart', 1);
    rat.x = 107;
    game.wait();
    expect(row.classList.contains('gone')).toBe(false);
    touch(row, 'touchend', 1);
    game.wait(1000);
    expect(game.names()).toEqual(['Wolf']);
  });

  it('and the controller keeps the one it marks at the edge of the picture, but nobody else', () => {
    const game = setup([RAT, WOLF]), out = { x: 107, y: 100 };
    game.binding.holdOrder(true);
    game.row('Rat').classList.add('marked');
    setWorldView(game.world, { extent: { left: 5.5, right: 5.5, top: 4, bottom: 4 }, positions: new Map([[RAT.id, out], [WOLF.id, out]]) });
    game.wait();
    expect(game.names()).toEqual(['Rat']);
  });

  it('under a second finger on the same row, after the first is gone', () => {
    const game = setup([RAT, WOLF]), row = game.row('Rat');
    touch(row, 'touchstart', 1);
    touch(row, 'touchstart', 2);
    touch(row, 'touchend', 1);
    game.move('Rat', 5);
    game.wait(2000);
    expect(game.names()).toEqual(['Rat', 'Wolf']);
    touch(row, 'touchend', 2);
    game.wait(1000);
    expect(game.names()).toEqual(['Wolf', 'Rat']);
  });

  it('while the controller has its mark there: who leaves goes, who comes joins at the end', () => {
    const game = setup([RAT, WOLF, { id: PLAYER, name: 'Friend', dist: 2 }]);
    game.binding.holdOrder(true);
    game.move('Wolf', 1);
    game.move('Rat', 6);
    game.leave('Friend');
    game.join(MONSTER + 9, 'Troll', 1);
    game.wait();
    expect(game.names()).toEqual(['Rat', 'Wolf', 'Troll']);
    game.binding.holdOrder(false);
    expect(game.names()).toEqual(['Wolf', 'Troll', 'Rat']);
  });

  it('and the held row stays in a crowd that has come nearer', () => {
    const game = setup([{ ...RAT, dist: 5 }]);
    touch(game.row('Rat'), 'touchstart', 1);
    for (let i = 0; i < 30; i++) game.join(MONSTER + 10 + i, `Wolf ${i}`, 1);
    game.wait();
    expect(game.names()[0]).toBe('Rat');
    expect(game.names()).toHaveLength(26);
  });

  it('and who dies or leaves keeps an empty place that cannot be pressed, until the finger is gone', () => {
    const game = setup([RAT, WOLF, { id: MONSTER + 3, name: 'Troll', dist: 4 }]), row = game.row('Rat');
    touch(row, 'touchstart', 1);
    game.leave('Rat');
    game.wait();
    expect(game.names()).toEqual(['Rat', 'Wolf', 'Troll']);
    expect([...document.querySelectorAll('.battle-list .entry.gone')]).toEqual([row]);
    expect(getComputedStyle(row).visibility).toBe('hidden');
    row.click();
    expect(game.combat.attackTarget).not.toHaveBeenCalled();
    game.join(RAT.id, 'Rat', 2); // It only went round a corner.
    game.wait();
    expect(row.classList.contains('gone')).toBe(false);
    game.leave('Rat');
    game.wait();
    touch(row, 'touchend', 1);
    game.move('Troll', 1);
    game.wait(1000);
    expect(game.names()).toEqual(['Troll', 'Wolf']);
  });

  const lost: [string, (game: ReturnType<typeof setup>) => void][] = [
    ['the list is hidden', game => { game.binding.setVisible(false); game.binding.setVisible(true); }],
    ['the list is closed with its own button', game => {
      document.querySelector<HTMLElement>('[aria-label="Close battle list"]')!.click();
      game.binding.setVisible(true);
    }],
    ['the page is hidden', () => { pageHidden(true); pageHidden(false); }],
  ];
  it.each(lost.flatMap(([when, end]) => [[when, 'mouse', end], [when, 'finger', end]] as const))(
    'and a release that never comes is forgotten when %s: %s', (_, by, end) => {
      const game = setup([RAT, WOLF]);
      if (by === 'mouse') mouse(game.row('Rat'), 'pointerdown'); else touch(game.row('Rat'), 'touchstart', 1);
      game.move('Rat', 5);
      game.wait();
      expect(game.names()).toEqual(['Rat', 'Wolf']);
      end(game);
      game.wait();
      expect(game.names()).toEqual(['Wolf', 'Rat']);
    });

  it('and a finger whose end was lost is forgotten with the next touch', () => {
    const game = setup([RAT, WOLF]);
    touch(game.row('Rat'), 'touchstart', 1);
    down.clear();
    touch(document.body, 'touchstart', 2);
    game.move('Rat', 5);
    game.wait(1000);
    expect(game.names()).toEqual(['Wolf', 'Rat']);
  });

  it('and nothing is held any more after the list is gone', () => {
    const el = document.body.appendChild(document.createElement('div')), press = watchPress(el);
    mouse(el, 'pointerdown');
    expect(press.held).toBe(true);
    press.destroy();
    expect(press.held).toBe(false);
    mouse(el, 'pointerdown');
    expect(press.held).toBe(false);
  });

  it('and a list that is shown again is right at once', () => {
    const game = setup([RAT, WOLF]);
    game.binding.setVisible(false);
    game.move('Rat', 5);
    game.leave('Wolf');
    game.join(MONSTER + 9, 'Troll', 1);
    game.wait(2000);
    game.binding.setVisible(true);
    expect(game.names()).toEqual(['Troll', 'Rat']);
  });

  it('and a new target comes into view after the hold', () => {
    const game = setup([RAT, WOLF]);
    const list = document.querySelector<HTMLElement>('.battle-list .entries')!, row = game.row('Wolf');
    list.getBoundingClientRect = () => ({ top: 0, height: 100, bottom: 100 }) as DOMRect;
    row.getBoundingClientRect = () => ({ top: 200, height: 30, bottom: 230 }) as DOMRect;
    game.binding.holdOrder(true);
    game.combat.targetId = WOLF.id;
    game.wait();
    expect(list.scrollTop).toBe(0);
    game.binding.holdOrder(false);
    expect(list.scrollTop).toBe(165);
  });
});
