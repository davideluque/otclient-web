// @vitest-environment happy-dom
// #946: R3 held gives the D-pad to the Battle list, from the pressed button to what is sent.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CanvasTextMetrics, Container } from 'pixi.js';
import { ContainerManager } from '../lib/containers';
import { wasOpen } from '../lib/openWindows';
import { GameWorld, type WorldCreature } from '../lib/GameWorld';
import { resetButtonNames } from '../lib/gamepad/buttonNames';
import { createPresets } from '../lib/gamepad/presets';
import { mountController } from '../lib/gamepad/runtime';
import { bindBattleList } from '../lib/jamera/battleBinding';
import { bindCombat } from '../lib/jamera/combatBinding';
import { bindCombatModes } from '../lib/jamera/combatModesBinding';
import type { InteractionsHandle, TileActions } from '../lib/jamera/interactions';
import type { GameClient } from '../lib/net/common/GameClient';
import { InputPacket } from '../lib/net/common/InputPacket';
import { OutputPacket } from '../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { GameProtocol as Protocol76 } from '../lib/net/7.6/GameProtocol';
import { GameProtocol as Protocol86 } from '../lib/net/8.6/GameProtocol';
import { CanaryGameProtocol } from '../lib/net/8.6/canary/CanaryGameProtocol';

const CROSS = 0, CIRCLE = 1, SQUARE = 2, TRIANGLE = 3, L1 = 4, R2 = 7, L3 = 10, R3 = 11, UP = 12, DOWN = 13;
const SELF = 0x10000001, ANNA = 0x10000002, BEN = 0x10000003, SAM = 0x80000001;
let cleanup: (() => void)[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'Date'] });
  // There is no canvas here to measure the letters of the small button with.
  vi.spyOn(CanvasTextMetrics, 'measureText').mockImplementation(text => ({ width: text.length * 6, height: 13 }) as CanvasTextMetrics);
});
afterEach(() => {
  for (const undo of cleanup.reverse()) undo();
  cleanup = [];
  vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  document.body.replaceChildren(); resetButtonNames(); localStorage.clear();
});

type Protocol = Protocol76 | Protocol86;
/** You at 100,100 looking east. A wolf is nearest, then a rat, then Anna and Ben, then the NPC Sam. */
function play({ protocol = new Protocol86() as Protocol, tile = {} as Partial<TileActions>, open = false, only = undefined as number[] | undefined } = {}) {
  let frame: FrameRequestCallback = () => {};
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const pad = { index: 0, id: 'DualSense (Vendor: 054c Product: 0ce6)', mapping: 'standard', connected: true, axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 18 }, () => ({ pressed: false, value: 0 })) };
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  // 0x40... is a monster on 7.6 and 8.60, 0x60... on 8.60 and Canary.
  const monster = protocol instanceof Protocol76 ? 0x40000000 : 0x60000000, WOLF = monster + 1, RAT = monster + 2;
  const creature = (id: number, name: string, x: number) => ({ id, name, x, y: 104, z: 7, health: 100, direction: 1 }) as WorldCreature;
  const creatures = [creature(WOLF, 'Wolf', 100), creature(RAT, 'Rat', 105), creature(ANNA, 'Anna', 106), creature(BEN, 'Ben', 107), creature(SAM, 'Sam', 108)]
    .filter(({ id }) => !only || only.includes(id));
  const world = Object.assign(new GameWorld(protocol), { playerCreatureId: SELF, playerX: 100, playerY: 100, playerZ: 7,
    getAllCreatures: () => creatures, canSee: () => true, mayLootAt: () => true,
    getCreature: (id: number) => id === SELF ? { id, name: 'Me', x: 100, y: 100, z: 7, direction: 1 } as WorldCreature : creatures.find(c => c.id === id) });
  const sent: number[][] = [], used: string[] = [];
  const client = { getProtocol: () => protocol, getDispatcher: () => dispatcher, getState: () => 'in_game',
    send: (p: OutputPacket) => { sent.push([...p.toUint8Array()]); return true; } } as unknown as GameClient;
  const dispatcher = new PacketDispatcher();
  const modes = bindCombatModes(client);
  const combat = bindCombat(client, world, true, modes);
  const battle = bindBattleList(world, () => combat);
  battle.setVisible(open);
  const interactions = {
    floorItem: () => null,
    describeTile: (p: { x: number; y: number }) => ({ inReach: true, use: null, creatureId: null, canLook: true, ...p.x === 101 && p.y === 100 ? tile : null }),
    useTile: () => { used.push('use'); return true; }, containersOn: () => [], lookAtCreature: vi.fn(() => true), cancelArmed() {}, tooLate: vi.fn(),
    armPartner: vi.fn(), offerItem: vi.fn(),
  };
  const fullChat = vi.fn(), openPrivate = vi.fn();
  const control = mountController(false, vi.fn(), vi.fn(), fullChat, vi.fn(), vi.fn());
  cleanup.push(() => combat.destroy(), () => battle.destroy(), () => control.destroy());
  control.enter(combat, null, modes);
  const potion = { id: 266, count: 1 }, BAG = 1988, containers = new ContainerManager();
  containers.open({ containerId: 0, containerItemId: BAG, name: 'backpack', capacity: 20, hasParent: false, items: [potion] });
  control.bindInventory({ client, containers, equipment: new Map([[3, { id: BAG }]]), subscribeEquipment: () => () => {},
    player: () => ({ x: 100, y: 100, z: 7 }), renderThumb: () => null, capacity: () => null,
    isContainer: id => id === BAG, isStackable: () => false, wornIn: () => null, nameOf: () => null, useVerb: () => null, needsTarget: () => false,
    useOnSelf: vi.fn(), armUseWith: vi.fn() }, { isBody: () => true, leaveOut: () => {} });
  control.bindWorld(new Container(), world, interactions as unknown as InteractionsHandle, protocol.creature.isMonsterId, combat, () => {}, undefined, undefined, protocol.creature.isPlayerId);
  control.bindBattle(battle, openPrivate);
  const wait = (ms: number) => { for (let left = ms; left > 0; left -= 16) { vi.advanceTimersByTime(Math.min(16, left)); frame(performance.now()); } };
  const hold = (index: number, down: boolean) => { pad.buttons[index] = { pressed: down, value: Number(down) }; wait(16); };
  const tap = (index: number, ms = 48) => { hold(index, true); wait(ms); hold(index, false); wait(32); };
  const holdR3 = () => { hold(R3, true); wait(700); hold(R3, false); wait(32); };
  hold(L1, true); hold(L1, false); wait(700);
  sent.length = 0;
  return { control, combat, modes, dispatcher, battle, creatures, sent, used, interactions, fullChat, openPrivate, potion, pad, wait, hold, tap, holdR3, WOLF, RAT,
    attack: (id: number) => [...protocol.actions.buildAttack(id).toUint8Array()],
    gone: (id: number) => { creatures.splice(creatures.findIndex(c => c.id === id), 1); },
    marked: () => document.querySelector('.battle-list .marked .name')?.textContent ?? null,
    hints: () => document.querySelector('.battle-pick .gp-hints')?.textContent ?? null,
    said: () => document.querySelector('.battle-say')?.textContent ?? null,
    menu: () => [...document.querySelectorAll('.action-sheet .gp-list button')].map(b => b.textContent),
    line: () => document.querySelector('.controller-r3')!.textContent };
}

it('L1 + cross loots once even when held with no bodies around', () => {
  const t = play();
  const reply = new OutputPacket();
  reply.addU8(0x32); reply.addU8(70); reply.addString('can loot-nearby');
  t.dispatcher.dispatch(new InputPacket(reply.toArrayBuffer()));
  t.hold(L1, true);
  t.tap(CROSS, 700);
  t.hold(L1, false);
  expect(t.sent).toEqual([[0x8f, 2]]);
});

it('goes to the next fighting style once per controller press, even when held', () => {
  const presets = createPresets();
  presets.words.fill('');
  presets.words[0] = 'action:fighting-style';
  presets.save();
  const t = play();
  t.tap(CROSS, 700);
  expect(document.querySelector('.gp-popup')?.textContent).toBe('Fighting style: Full defense');
  expect(t.modes.modes.state.fightMode).toBe(3);
  expect(t.sent).toHaveLength(1);
});

it('switches chase and secure mode once per controller press, even when held', () => {
  const presets = createPresets();
  presets.words.fill('');
  presets.words[0] = 'action:chase';
  presets.words[2] = 'action:secure';
  presets.save();
  const t = play();
  t.tap(CROSS, 700);
  expect(document.querySelector('.gp-popup')?.textContent).toBe('Chase: on');
  t.tap(SQUARE, 700);
  expect(document.querySelector('.gp-popup')?.textContent).toBe('Secure mode: off');
  expect(t.modes.modes.state).toMatchObject({ chase: true, secure: false });
  expect(t.sent).toEqual([[0xa0, 2, 1, 1], [0xa0, 2, 1, 0]]);
});

it('drops once on a tap, and waits for Cross on the map after holding Square', async () => {
  const protocol = new Protocol86(), t = play({ protocol });
  t.control.showInventory();
  await Promise.resolve();
  t.wait(32);
  const drop = (y: number) => [...protocol.actions.buildMoveThing({ x: 0xffff, y: 64, z: 0 }, t.potion.id, 0,
    { x: 100, y, z: 7 }, 1).toUint8Array()];
  t.tap(SQUARE);
  expect(t.sent).toEqual([drop(100)]);
  t.tap(SQUARE, 700);
  await Promise.resolve();
  expect(document.querySelector('.use-with-aim')).not.toBeNull();
  expect(t.sent).toEqual([drop(100)]);
  t.tap(UP);
  t.tap(CROSS);
  expect(t.sent).toEqual([drop(100), drop(99)]);
  expect(document.querySelector('.inventory-screen,.use-with-aim')).toBeNull();
});

it('reaches fighting style below the equipment, selects one style and shares the modes with Settings', () => {
  const t = play();
  t.control.showInventory();
  const screen = document.querySelector<HTMLElement>('.inventory-screen')!;
  const press = (input: string) => screen.dispatchEvent(new CustomEvent('pad-input', { detail: { input, repeat: false } }));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const index = Number(this.dataset.index);
    if (this.dataset.place === 'worn') return new DOMRect(index % 3 * 50, Math.floor(index / 3) * 50, 44, 44);
    if (this.dataset.place === 'combat') return new DOMRect(index * 50, 210, 44, 44);
    return new DOMRect(350, 0, 44, 44);
  });
  const active = () => [...screen.querySelectorAll('.fight[aria-pressed=true]')].map(b => b.getAttribute('aria-label'));
  expect(screen.querySelectorAll('.combat-buttons button')).toHaveLength(5);
  expect(active()).toEqual(['Balanced']);
  expect(screen.querySelector('.inv-style small')?.textContent).toBe('Balanced · Stand · Secure mode on');
  press('l1');
  for (let i = 0; i < 4; i++) press('down');
  press('left');
  expect(screen.querySelector('.inv-info')?.textContent).toContain('Full attackYou hit harder and block less.');
  expect(screen.querySelector('.gp-hints')?.textContent).toContain('Choose');
  expect(active()).toEqual(['Balanced']);
  for (const name of ['Full attack', 'Balanced', 'Full defense']) {
    press('activate');
    expect(active()).toEqual([name]);
    press('right');
  }
  expect(t.sent).toEqual([[0xa0, 1, 0, 1], [0xa0, 2, 0, 1], [0xa0, 3, 0, 1]]);
  t.modes.update({ fightMode: 2 });
  expect(active()).toEqual(['Balanced']);
  expect(screen.querySelector('.combat-buttons .selected')?.classList.contains('chase')).toBe(true);
  press('activate');
  expect(t.modes.modes.state.chase).toBe(true);
  press('right');
  press('activate');
  expect(t.modes.modes.state.secure).toBe(false);
  expect(screen.querySelector('.inv-style small')?.textContent).toBe('Balanced · Chase · Secure mode off');
  expect(screen.querySelector('.inv-info')?.textContent).toContain('Secure mode: off');
  t.modes.update({ secure: true });
  expect(screen.querySelector('.inv-info')?.textContent).toContain('Secure mode: on');
});

describe('R3 held', () => {
  it('opens the list with the mark on the nearest monster, and takes it away again', () => {
    const t = play();
    expect(t.line()).toContain('Hold R3 · Battle list');
    expect(t.battle.visible).toBe(false);
    t.holdR3();
    expect([t.battle.visible, t.marked(), t.control.markedId]).toEqual([true, 'Wolf', t.WOLF]);
    expect(wasOpen('battle')).toBe(false); // A reconnect here must not keep the picker.
    expect(t.sent).toEqual([]);
    t.tap(CIRCLE);
    expect([t.battle.visible, t.marked(), t.control.markedId, t.hints()]).toEqual([false, null, 0, null]);
    expect(wasOpen('battle')).toBe(false);
  });

  it('leaves a list open that was open before', () => {
    const t = play();
    t.battle.setOpen(true);
    t.holdR3();
    expect(t.marked()).toBe('Wolf');
    t.holdR3(); // Once more ends it too.
    expect([t.battle.visible, t.marked()]).toEqual([true, null]);
    expect(wasOpen('battle')).toBe(true);
    t.battle.list.el.querySelector<HTMLButtonElement>('[aria-label="Close battle list"]')!.click();
    expect(wasOpen('battle')).toBe(false);
  });

  it('starts on the target', () => {
    const t = play();
    t.tap(L3); t.tap(L3);
    expect(t.combat.targetId).toBe(t.RAT);
    t.holdR3();
    expect(t.marked()).toBe('Rat');
  });

  it('marks nobody by itself where there are only players', () => {
    const t = play({ only: [ANNA, BEN] });
    t.holdR3();
    expect([t.battle.visible, t.marked()]).toEqual([true, null]);
    t.hold(CROSS, true); t.wait(1500); t.hold(CROSS, false);
    expect(t.sent).toEqual([]);
    t.tap(DOWN);
    expect(t.marked()).toBe('Anna');
  });

  it('opens the menu of the tile where nobody is around', () => {
    const t = play({ only: [], tile: { use: 'use', useVerb: 'Climb', items: { use: { id: 9 } } } });
    expect(t.line()).toContain('Hold: more');
    t.holdR3();
    expect(t.battle.visible).toBe(false);
    expect(t.menu()[0]).toBe('Climb');
  });

  it('a press of R3 climbs as before, also while the list is open', () => {
    const t = play({ tile: { use: 'use', useVerb: 'Climb' } });
    t.tap(R3);
    expect(t.used).toHaveLength(1);
    t.wait(1000);
    t.holdR3();
    expect(t.marked()).toBe('Wolf');
    expect(t.line()).toBe('R3 · Climb');
    t.tap(R3);
    expect(t.used).toHaveLength(2);
  });

  it('while the list is open Use leaves the marked player alone', () => {
    const t = play();
    expect(t.line()).not.toContain('Attack');
    t.holdR3(); t.tap(DOWN); t.tap(DOWN);
    expect([t.marked(), t.line(), document.querySelector<HTMLElement>('.controller-r3')!.hidden]).toEqual(['Anna', '', true]);
    t.tap(R3); t.wait(500);
    expect([t.sent, t.marked()]).toEqual([[], 'Anna']);
    t.tap(CIRCLE);
    expect(t.line()).not.toContain('Attack');
    t.tap(R2);
    expect(t.sent).toEqual([t.attack(t.WOLF)]);
  });

  it('a door in front still opens with the list open, and the line says so', () => {
    const t = play({ tile: { use: 'use', useVerb: 'Open' }, only: [ANNA, BEN] });
    t.holdR3();
    expect(t.line()).toBe('R3 · Open');
    t.tap(R3);
    expect(t.used).toHaveLength(1);
  });

  it('the hotkeys of the four buttons that the list uses are dim, those with L1 are not', () => {
    const t = play();
    const dim = () => [...document.querySelectorAll<HTMLElement>('.controller-hud ul.on li')].filter(li => li.dataset.taken === 'true').map(li => li.dataset.key).sort();
    expect(dim()).toEqual([]);
    t.holdR3();
    expect(dim()).toEqual(['circle', 'cross', 'square', 'triangle']);
    t.hold(L1, true); t.wait(200);
    expect(dim()).toEqual([]);
    t.hold(L1, false); t.wait(200);
    expect(dim()).toEqual(['circle', 'cross', 'square', 'triangle']);
    t.tap(CIRCLE);
    expect(dim()).toEqual([]);
  });

  it('every sign in the line of hints stays with its word', () => {
    const t = play();
    t.holdR3(); t.tap(DOWN); t.tap(DOWN);
    const hints = [...document.querySelector('.battle-pick .gp-hints')!.children];
    expect(hints.map(hint => [hint.querySelectorAll('.gp-key').length, hint.lastElementChild!.textContent])).toEqual([[1, 'This tile'], [1, 'More'], [1, 'Back'], [1, 'Hold: Attack']]);
  });
});

describe('the mark', () => {
  it('goes up from the first name to the last with a new press; holding stops at the end', () => {
    const t = play();
    t.holdR3();
    t.tap(UP);
    expect(t.marked()).toBe('Sam');
    t.tap(DOWN);
    expect(t.marked()).toBe('Wolf');
    t.hold(DOWN, true); t.wait(3000);
    expect(t.marked()).toBe('Sam');
    t.hold(DOWN, false);
    expect(t.pad.axes).toEqual([0, 0, 0, 0]);
    expect(t.control.heldDirection).toBeNull();
  });

  it('leaves the left stick, the hotkeys with L1 and the fight alone', () => {
    const t = play();
    t.tap(L3);
    t.holdR3();
    t.pad.axes[0] = 1; t.wait(32);
    expect(t.control.heldDirection).toBe(1);
    t.pad.axes[0] = 0; t.wait(32);
    t.hold(L1, true); t.tap(CIRCLE); t.hold(L1, false);
    expect(t.marked()).toBe('Wolf');
    expect(t.combat.targetId).toBe(t.WOLF);
  });

  it('stays with the creature, while others come nearer or go', () => {
    const t = play();
    t.holdR3();
    t.tap(DOWN);
    const names = () => [...document.querySelectorAll('.battle-list .name')].map(name => name.textContent);
    expect([t.marked(), names()]).toEqual(['Rat', ['Wolf', 'Rat', 'Anna', 'Ben', 'Sam']]);
    Object.assign(t.creatures[1], { x: 101, y: 100 });
    t.wait(1000);
    expect([t.marked(), names()]).toEqual(['Rat', ['Wolf', 'Rat', 'Anna', 'Ben', 'Sam']]);
    t.gone(t.WOLF); t.wait(1000);
    expect(t.marked()).toBe('Rat');
  });

  it('goes to another monster when its own is gone, and a press meant for the old name does nothing', () => {
    const t = play();
    t.holdR3();
    t.gone(t.WOLF);
    t.tap(CROSS);
    expect([t.marked(), t.sent]).toEqual(['Rat', []]);
    t.wait(500);
    t.tap(CROSS);
    expect(t.sent).toEqual([t.attack(t.RAT)]);
  });

  it('never goes to a player by itself', () => {
    const t = play({ only: [0x60000001, ANNA] });
    t.holdR3();
    t.gone(t.WOLF); t.wait(600);
    expect(t.marked()).toBeNull();
    t.tap(CROSS); t.tap(SQUARE);
    expect([t.sent, t.menu()]).toEqual([[], []]);
  });

  it('a list that empties stays open and says so', () => {
    const t = play();
    t.holdR3();
    t.creatures.length = 0; t.wait(600);
    expect([t.battle.visible, document.querySelector('.battle-list .empty')?.textContent, t.menu()]).toEqual([true, 'No creatures', []]);
    t.tap(CROSS); t.tap(UP); t.tap(SQUARE);
    expect([t.battle.visible, t.menu(), t.sent]).toEqual([true, [], []]);
    t.tap(CIRCLE);
    expect(t.battle.visible).toBe(false);
  });
});

describe('cross', () => {
  it('attacks a monster at once and gives the D-pad back, though it is still down', () => {
    const t = play();
    t.holdR3();
    t.tap(DOWN);
    t.hold(CROSS, true);
    expect(t.sent).toEqual([t.attack(t.RAT)]);
    expect([t.battle.visible, t.marked()]).toEqual([false, null]);
    t.wait(1500); t.hold(CROSS, false);
    expect(t.sent).toHaveLength(1);
    t.hold(UP, true); t.wait(120);
    expect(t.control.heldDirection).toBe(0);
  });

  describe.each([['7.6', () => new Protocol76()], ['8.6', () => new Protocol86()], ['Canary', () => new CanaryGameProtocol()]])('on a player who did nothing: %s', (_, make) => {
    const atAnna = () => {
      const t = play({ protocol: make() });
      t.holdR3(); t.tap(DOWN); t.tap(DOWN);
      expect(t.marked()).toBe('Anna');
      return t;
    };

    it('a short press attacks nobody and says what to do', () => {
      const t = atAnna();
      expect(t.hints()).toContain('Hold: Attack');
      t.hold(CROSS, true); t.wait(900);
      expect(document.querySelector('.battle-list .marked .battle-fill')).not.toBeNull();
      t.hold(CROSS, false);
      expect(t.said()).toBe('Hold to attack. You can get a skull.');
      t.wait(1500);
      expect([t.sent, t.modes.modes.state.secure, t.marked(), document.querySelector('.battle-fill')]).toEqual([[], true, 'Anna', null]);
    });

    it('held for a second attacks, with secure mode off first', () => {
      const t = atAnna();
      t.hold(CROSS, true); t.wait(1050);
      expect(t.sent.map(([op]) => op)).toEqual([0xa0, 0xa1]);
      expect(t.sent[0].at(-1)).toBe(0);
      expect(t.sent[1]).toEqual(t.attack(ANNA));
      expect([t.combat.targetId, t.battle.visible]).toEqual([ANNA, false]);
    });
  });

  it('a hold ends when the mark goes somewhere else', () => {
    const t = play();
    t.holdR3(); t.tap(DOWN); t.tap(DOWN);
    t.hold(CROSS, true); t.wait(500);
    t.tap(DOWN); t.wait(1500);
    expect([t.marked(), t.sent]).toEqual(['Ben', []]);
  });

  /** On Anna, one frame before the hold is complete. */
  const almost = () => {
    const t = play();
    t.holdR3(); t.tap(DOWN); t.tap(DOWN);
    t.hold(CROSS, true); t.wait(992);
    expect(t.sent).toEqual([]);
    return t;
  };
  it('is complete in the very next frame', () => {
    const t = almost();
    t.wait(16);
    expect(t.combat.targetId).toBe(ANNA);
  });
  it('but circle in that frame goes back', () => {
    const t = almost();
    t.hold(CIRCLE, true); t.wait(500);
    expect([t.sent, t.battle.visible, t.modes.modes.state.secure]).toEqual([[], false, true]);
  });
  it('and the D-pad in that frame chooses somebody else', () => {
    const t = almost();
    t.hold(DOWN, true); t.wait(100); t.hold(DOWN, false); t.wait(1100);
    expect([t.sent, t.marked()]).toEqual([[], 'Ben']);
  });

  describe.each([
    ['others come nearer', (t: ReturnType<typeof play>) => { for (const c of t.creatures) if (c.id !== ANNA) Object.assign(c, { x: 101, y: 100 }); }],
    ['somebody above leaves', t => t.gone(t.WOLF)],
    ['somebody below leaves', t => t.gone(BEN)],
    ['a new monster stands beside you', t => { t.creatures.unshift({ ...t.creatures[0], id: t.RAT + 1, name: 'Orc', x: 101, y: 100 }); }],
    ['the held one goes to the far end', t => { Object.assign(t.creatures.find(c => c.id === ANNA)!, { x: 93, y: 106 }); }],
  ] as [string, (t: ReturnType<typeof play>) => void][])('while ✕ is held %s', (_, change) => {
    const midway = () => {
      const t = play();
      t.holdR3(); t.tap(DOWN); t.tap(DOWN);
      t.hold(CROSS, true); t.wait(300);
      change(t);
      t.wait(600);
      expect([t.marked(), t.sent]).toEqual(['Anna', []]);
      return t;
    };
    it('the held player is the one that gets attacked', () => {
      const t = midway();
      t.wait(200);
      expect(t.sent.slice(1)).toEqual([t.attack(ANNA)]);
      expect(t.combat.targetId).toBe(ANNA);
    });
    it('letting go early attacks nobody', () => {
      const t = midway();
      t.hold(CROSS, false); t.wait(1500);
      expect([t.sent, t.combat.targetId, t.modes.modes.state.secure]).toEqual([[], 0, true]);
    });
  });
  it('the held player leaves: nobody is attacked', () => {
    const t = play();
    t.holdR3(); t.tap(DOWN); t.tap(DOWN);
    t.hold(CROSS, true); t.wait(500);
    t.gone(ANNA); t.wait(2000);
    t.hold(CROSS, false); t.wait(500);
    expect([t.sent, t.combat.targetId, t.modes.modes.state.secure]).toEqual([[], 0, true]);
  });
  it('a tap on a player attacks nobody, however often', () => {
    const t = play();
    t.holdR3(); t.tap(DOWN); t.tap(DOWN);
    for (let i = 0; i < 15; i++) t.tap(CROSS);
    t.wait(1500);
    expect([t.sent, t.combat.targetId, t.modes.modes.state.secure]).toEqual([[], 0, true]);
  });

  it('a hold is for one player: somebody else with the same id ends it', () => {
    const t = play();
    t.holdR3(); t.tap(DOWN); t.tap(DOWN);
    t.hold(CROSS, true); t.wait(500);
    t.creatures.find(c => c.id === ANNA)!.name = 'Carl';
    t.wait(1500);
    expect([t.sent, t.modes.modes.state.secure, document.querySelector('.battle-fill')]).toEqual([[], true, null]);
  });

  it('a D-pad still held does not end the time in which a press does nothing', () => {
    const t = play({ only: [0x60000001, 0x60000002, ANNA] });
    t.holdR3();
    t.hold(DOWN, true); t.wait(1500);
    expect(t.marked()).toBe('Anna');
    t.gone(ANNA);
    while (t.marked() === 'Anna') t.wait(16);
    expect(t.marked()).toBe('Rat');
    t.wait(200);
    t.tap(CROSS);
    expect(t.sent).toEqual([]);
    t.wait(300);
    t.tap(CROSS);
    expect(t.sent).toEqual([t.attack(t.RAT)]);
  });

  it('one press is enough for a player who attacked first, and with secure mode off', () => {
    const t = play();
    t.creatures.find(c => c.id === ANNA)!.skull = 'Yellow';
    t.holdR3(); t.tap(DOWN); t.tap(DOWN); t.tap(CROSS);
    expect(t.sent).toEqual([t.attack(ANNA)]);
    const other = play();
    other.modes.update({ secure: false });
    other.sent.length = 0;
    other.holdR3(); other.tap(UP); other.tap(UP);
    expect(other.marked()).toBe('Ben');
    other.tap(CROSS);
    expect(other.sent).toEqual([other.attack(BEN)]);
  });

  it.each([['a party member', ANNA, { shield: 'Member' }, 'Your party'], ['a guild member', ANNA, { guildmate: true }, 'Your party'], ['an NPC', SAM, {}, 'Nobody']] as const)(
    'never attacks %s, and says why', (_, id, marks, why) => {
      const t = play({ only: [id] });
      Object.assign(t.creatures[0], marks);
      t.holdR3(); t.tap(DOWN);
      expect(t.hints()).not.toContain('Attack');
      t.hold(CROSS, true); t.wait(1500); t.hold(CROSS, false);
      expect([t.sent, t.said()?.startsWith(why)]).toEqual([[], true]);
    });

  it('a click on the hint of a hold only says that it takes holding', () => {
    const t = play();
    t.holdR3(); t.tap(DOWN); t.tap(DOWN);
    [...document.querySelectorAll<HTMLElement>('.battle-pick .gp-hints span')].find(text => text.textContent === 'Hold: Attack')!.click();
    expect([t.sent, t.said()]).toEqual([[], 'Hold to attack. You can get a skull.']);
  });
});

describe('the other buttons', () => {
  const choose = (t: ReturnType<typeof play>, label: string) => {
    t.holdR3(); t.tap(DOWN); t.tap(DOWN); t.tap(SQUARE);
    [...document.querySelectorAll<HTMLElement>('.action-sheet button')].find(b => b.textContent === label)!.click();
    t.wait(50);
  };

  it('square opens the menu of the creature; back leads to the list, a choice ends it', () => {
    const t = play();
    t.holdR3(); t.tap(DOWN); t.tap(DOWN); t.tap(SQUARE);
    expect(t.menu()).toEqual(['Follow', 'Push', 'Trade…', 'Message', 'Look']); // Cross attacks, not this menu.
    t.tap(CIRCLE); t.wait(100);
    expect([t.menu(), t.marked()]).toEqual([[], 'Anna']);
    t.tap(CIRCLE); t.wait(100);
    choose(t, 'Follow');
    expect([t.menu(), t.battle.visible, t.combat.followId]).toEqual([[], false, ANNA]);
    expect(t.combat.targetId).toBe(0);
  });

  it('Stop attack stops an attack on a player, and secure mode comes back on', () => {
    const t = play();
    t.holdR3(); t.tap(DOWN); t.tap(DOWN);
    t.hold(CROSS, true); t.wait(1100); t.hold(CROSS, false);
    expect([t.combat.targetId, t.modes.modes.state.secure]).toEqual([ANNA, false]);
    t.sent.length = 0;
    t.holdR3();
    expect(t.marked()).toBe('Anna');
    t.tap(SQUARE);
    [...document.querySelectorAll<HTMLElement>('.action-sheet button')].find(b => b.textContent === 'Stop attack')!.click();
    t.wait(50);
    expect([t.combat.targetId, t.modes.modes.state.secure]).toEqual([0, true]);
    expect(t.sent).toContainEqual(t.attack(0));
  });

  it('Message opens the chat with this player', () => {
    const t = play();
    choose(t, 'Message');
    expect(t.openPrivate).toHaveBeenCalledExactlyOnceWith('Anna');
    expect(t.fullChat).toHaveBeenCalledOnce();
  });

  it('Trade… opens the inventory, and cross offers the item', async () => {
    const t = play();
    choose(t, 'Trade…');
    await Promise.resolve();
    const screen = document.querySelector<HTMLElement>('.inventory-screen')!;
    expect(screen.querySelector('.gp-title')!.textContent).toBe('Trade with Anna');
    expect(screen.querySelector('.gp-hints')!.textContent).toContain('Offer');
    t.tap(CROSS);
    expect(document.querySelector('.inventory-screen')).toBeNull();
    expect(t.interactions.armPartner).toHaveBeenCalledExactlyOnceWith(ANNA, 'Anna');
    expect(t.interactions.offerItem).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ thingId: t.potion.id }));
  });

  it('triangle opens the menu of the tile, with Climb first', () => {
    const t = play({ tile: { use: 'use', useVerb: 'Climb', items: { use: { id: 9 } } } });
    t.holdR3(); t.tap(TRIANGLE);
    expect([t.battle.visible, t.menu()[0]]).toEqual([false, 'Climb']);
  });

  it('only a controller in use sees the names of its buttons', () => {
    const t = play();
    t.holdR3();
    expect(t.hints()).toContain('This tile');
    window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse' }));
    window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'mouse', movementX: 50, clientX: 50 }));
    document.documentElement.dataset.padUsed = '0';
    document.dispatchEvent(new Event('pad-input-changed'));
    expect(t.hints()).toBe('');
  });

  it('any other window takes the buttons away from the list', () => {
    const t = play();
    t.holdR3();
    const other = document.createElement('div');
    other.className = 'action-sheet-backdrop';
    other.innerHTML = '<div class="action-sheet"><button>A</button></div>';
    document.body.appendChild(other);
    return Promise.resolve().then(() => {
      t.wait(100);
      expect([t.battle.visible, t.control.markedId]).toEqual([false, 0]);
    });
  });

  describe('gives the list free again', () => {
    /** Nobody is held in place any more: the rat, now nearer, stands before the wolf. */
    const isFree = (t: ReturnType<typeof play>) => {
      t.creatures.find(c => c.id === t.RAT)!.x = 100;
      t.creatures.find(c => c.id === t.WOLF)!.x = 107;
      t.wait(600);
      return [...document.querySelectorAll('.battle-list .name')].slice(0, 2).map(name => name.textContent).join() === 'Rat,Wolf';
    };

    it.each([['the list', false], ['the menu of a creature', true]])('when the controller goes away in %s', (_, menu) => {
      const t = play({ open: true });
      t.holdR3();
      expect(isFree(t)).toBe(false);
      if (menu) t.tap(SQUARE);
      vi.stubGlobal('navigator', { getGamepads: () => [] });
      t.wait(200);
      expect(t.control.markedId).toBe(0);
      expect(document.querySelector('.battle-pick')).toBeNull();
      expect(isFree(t)).toBe(true);
      expect(t.battle.visible).toBe(true);
    });

    it('when the page is hidden; ✕ held meanwhile does not count as a hold', () => {
      const t = play({ open: true });
      t.holdR3();
      t.tap(UP); t.tap(UP); // Ben, behind Sam.
      expect(t.marked()).toBe('Ben');
      t.sent.length = 0;
      t.hold(CROSS, true);
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      t.wait(1500);
      hidden.mockReturnValue(false);
      t.wait(200);
      expect(t.sent).toEqual([]);
      expect(t.control.markedId).toBe(0);
      expect(isFree(t)).toBe(true);
    });

    it.each([['its own ✕', () => document.querySelector<HTMLElement>('[aria-label="Close battle list"]')!.click()],
      ['the game menu', (t: ReturnType<typeof play>) => t.battle.setOpen(false)]] as const)('when it is closed with %s', (_, close) => {
      const t = play({ open: true });
      t.holdR3();
      close(t);
      t.wait(32);
      expect([t.control.markedId, t.battle.visible]).toEqual([0, false]);
      t.battle.setVisible(true);
      expect(isFree(t)).toBe(true);
      t.sent.length = 0;
      t.tap(CROSS); // A hotkey again, not an attack from the list.
      expect(t.sent).not.toContainEqual(t.attack(t.RAT));
    });
  });
});
