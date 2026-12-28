// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameWorld, type WorldCreature } from '../lib/GameWorld';
import type { Application } from 'pixi.js';
import { bindInteractions } from '../lib/jamera/interactions';
import { pressHotkeyItem } from '../lib/jamera/pressHotkeyItem';
import { bindCombat } from '../lib/jamera/combatBinding';
import { bindCombatModes } from '../lib/jamera/combatModesBinding';
import { createCombatButtons } from '../lib/combatButtons';
import { SECURE_OFF_TEXT, holdText } from '../lib/combat/playerAttack';
import type { GameClient } from '../lib/net/common/GameClient';
import { InputPacket } from '../lib/net/common/InputPacket';
import type { MapCreature } from '../lib/net/common/types';
import type { OutputPacket } from '../lib/net/common/OutputPacket';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { GameProtocol as Protocol76 } from '../lib/net/7.6/GameProtocol';
import { GameProtocol as Protocol86 } from '../lib/net/8.6/GameProtocol';
import { CanaryGameProtocol } from '../lib/net/8.6/canary/CanaryGameProtocol';

/**
 * Secure mode off for one fight (#946). The server takes attacks on somebody who did nothing only while it is off,
 * and silently stops the blows when it goes on again, so it has to stay off exactly as long as the fight.
 */
const SELF = 0x10000001, ANNA = 0x10000002, BEN = 0x10000003, RAT = 0x60000001;
const SECURE_ON = [0xa0, 2, 0, 1], SECURE_OFF = [0xa0, 2, 0, 0];
type Protocol = Protocol76 | Protocol86;
let cleanup: (() => void)[] = [];

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  for (const undo of cleanup) undo();
  cleanup = [];
  vi.useRealTimers();
  localStorage.clear();
  document.body.replaceChildren();
});

function game(protocol: Protocol = new Protocol86(), pad = false) {
  const creature = (id: number, name: string, x: number, marks: Partial<WorldCreature> = {}) =>
    ({ id, name, x, y: 100, z: 7, health: 100, direction: 1, ...marks }) as WorldCreature;
  // 0x40... is a monster on 7.6 and 8.60, 0x60... on 8.60 and Canary.
  const rat = protocol instanceof Protocol76 ? 0x40000001 : RAT;
  const around = [creature(SELF, 'Me', 100), creature(ANNA, 'Anna', 101), creature(BEN, 'Ben', 102), creature(rat, 'Rat', 103)];
  const world = Object.assign(new GameWorld(protocol), { playerCreatureId: SELF, playerX: 100, playerY: 100, playerZ: 7,
    getAllCreatures: () => around, getCreature: (id: number) => around.find(other => other.id === id), canSee: (at: { x: number }) => at.x < 110 });
  const sent: number[][] = [], said: string[] = [], shown: boolean[] = [];
  const dispatcher = new PacketDispatcher(), link = { up: true };
  const client = { getProtocol: () => protocol, getDispatcher: () => dispatcher, getState: () => 'in_game',
    send: (p: OutputPacket) => { if (link.up) sent.push([...p.toUint8Array()]); return link.up; } } as unknown as GameClient;
  const modes = bindCombatModes(client, undefined, () => false, on => { shown.push(on); });
  const combat = bindCombat(client, world, pad, modes, undefined, undefined, text => { said.push(text); });
  const attack = (id: number) => [...protocol.actions.buildAttack(id).toUint8Array()];
  const leave = () => { combat.destroy(); };
  cleanup.push(leave);
  const atLogin = sent.splice(0);
  return { client, link, atLogin, combat, modes, sent, said, shown, attack, leave, rat, world,
    who: (id: number) => around.find(other => other.id === id)!,
    gone: (id: number) => { around.splice(around.findIndex(other => other.id === id), 1); },
    /** The server ends an attack: refused, dead or out of sight. */
    cancel: () => { dispatcher.dispatch(new InputPacket(Uint8Array.of(protocol.serverOpcodes.CancelTarget, 0, 0, 0, 0).buffer)); },
    saved: () => (JSON.parse(localStorage.getItem('otclient.combatModes') ?? '{}') as { secure?: boolean }).secure,
    isOff: () => !modes.modes.state.secure };
}

it('drinking sends just the use, leaves the attack and chase alone and tells the move queue', () => {
  const { client, world, modes, combat, rat, sent } = game();
  const self = { x: world.playerX, y: world.playerY, z: world.playerZ };
  const creature = { id: SELF } as MapCreature;
  vi.spyOn(world, 'getTile').mockReturnValue({ ...self, items: [], creatures: [creature], things: [{ kind: 'creature', creature }] });
  const canvas = document.createElement('canvas'), noteUse = vi.fn(), stopWalk = vi.fn();
  const interactions = bindInteractions(client, world, { canvas, screen: { width: 800, height: 600 } } as unknown as Application,
    new Map(), { onUseWith: noteUse, onManualRoute: stopWalk, onServerWalk: stopWalk });
  modes.update({ chase: true });
  combat.fight(rat);
  expect(combat.fairTargetId).toBe(rat);
  sent.length = 0;
  const { actions } = client.getProtocol();
  pressHotkeyItem({ id: 266, how: 'self', subType: 0 }, {
    actions, interactions, send: packet => client.send(packet), noteUse, selfId: SELF, targetId: combat.targetId, notice: vi.fn(),
  });
  const from = actions.hotkeySource(266, 0);
  expect(sent).toEqual([[...actions.buildUseItemWith(from.position, 266, 0, self, SELF & 0xffff, 0).toUint8Array()]]);
  expect([combat.targetId, modes.modes.state.chase]).toEqual([rat, true]);
  expect(stopWalk).not.toHaveBeenCalled();
  expect(noteUse).toHaveBeenCalledOnce();
  interactions.destroy();
});

it('a player who has just joined my party is no longer a target for a rune', () => {
  const { combat, who } = game();
  combat.fight(ANNA, true);
  expect(combat.fairTargetId).toBe(ANNA);
  who(ANNA).shield = 'Member';
  expect(combat.fairTargetId).toBe(0);
});

describe('combat buttons', () => {
  it('switches once per press, follows Settings and shows when walking turns the chase off', () => {
    const { modes, sent } = game();
    const pair = createCombatButtons(modes);
    document.body.appendChild(pair.el);
    const [chase, secure] = pair.buttons;
    expect(modes.overrideEnabled).toBe(true);
    expect(chase.title).toMatch(/^Chase: off\. /);
    expect(secure.title).toMatch(/^Secure mode: on\. /);
    const standing = chase.innerHTML;
    for (const button of pair.buttons) {
      expect(button.getAttribute('aria-label')).toBe(button.title);
      expect(button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))).toBe(false);
      button.click();
    }
    expect(sent).toEqual([[0xa0, 2, 1, 1], [0xa0, 2, 1, 0]]);
    expect(chase.innerHTML).not.toBe(standing);
    expect(chase.getAttribute('aria-pressed')).toBe('true');
    expect(secure.getAttribute('aria-pressed')).toBe('false');
    modes.manualDirection(true, true);
    expect(chase.innerHTML).toBe(standing);
    expect(chase.getAttribute('aria-pressed')).toBe('false');
    modes.manualDirection(false, true);
    expect(chase.title).toMatch(/^Chase: off\. /);
    modes.update({ chase: true });
    expect(chase.title).toMatch(/^Chase: on\. /);
    modes.update({ chase: false, secure: true });
    expect(chase.innerHTML).toBe(standing);
    expect(secure.getAttribute('aria-pressed')).toBe('true');
    pair.destroy();
    expect(pair.el.isConnected).toBe(false);
  });

  it('shows the fist only for the fight and lets one press restore protection immediately', () => {
    const { combat, modes, cancel, saved } = game();
    const pair = createCombatButtons(modes), secure = pair.buttons[1];
    const hand = secure.innerHTML;
    expect(combat.fight(ANNA)).toBe(false);
    expect(secure.innerHTML).toBe(hand);
    combat.fight(ANNA, true);
    expect(secure.title).toMatch(/^Secure mode: off\. /);
    expect(secure.querySelector('rect')).not.toBeNull();
    expect(saved()).not.toBe(false);
    cancel();
    expect(secure.innerHTML).toBe(hand);
    combat.fight(BEN, true);
    expect(secure.getAttribute('aria-pressed')).toBe('false');
    secure.click();
    expect([modes.secureLifted, modes.modes.state.secure, saved()]).toEqual([false, true, true]);
    expect(secure.innerHTML).toBe(hand);
    pair.destroy();
  });
});

describe('who can be attacked with one press, and who only by holding', () => {
  it.each([['7.6', new Protocol76()], ['8.6', new Protocol86()], ['Canary', new CanaryGameProtocol()]])('with secure mode on: %s', (_, protocol) => {
    const { combat, who, rat, sent } = game(protocol);
    expect(combat.attackNeeds(rat)).toBe('press');
    expect(combat.attackNeeds(ANNA)).toBe('hold');
    who(ANNA).skull = 'Yellow'; // Attacked me first.
    expect(combat.attackNeeds(ANNA)).toBe('press');
    who(ANNA).skull = 'Green'; // In my party.
    expect(combat.attackNeeds(ANNA)).toBe('hold');
    for (const shield of ['Member', 'Leader'] as const) {
      who(ANNA).shield = shield;
      expect(combat.attackNeeds(ANNA)).toBe('never');
      expect(combat.fight(ANNA, true)).toBe(false);
    }
    who(ANNA).shield = undefined;
    who(ANNA).guildmate = true;
    expect(combat.attackNeeds(ANNA)).toBe('never');
    expect(combat.attackNeeds(0x80000001)).toBe('never'); // Not here.
    expect(sent).toEqual([]);
  });

  it('with secure mode off everybody but friends takes one press, and nothing is said', () => {
    const { combat, modes, sent, said, attack } = game();
    modes.update({ secure: false });
    sent.length = 0;
    expect(combat.attackNeeds(ANNA)).toBe('press');
    expect(combat.fight(ANNA)).toBe(true);
    expect(sent).toEqual([attack(ANNA)]);
    expect(said).toEqual([]);
  });

  it('a short press on somebody who did nothing sends nothing', () => {
    const { combat, sent, isOff } = game();
    expect(combat.fight(ANNA)).toBe(false);
    expect([sent, isOff(), combat.targetId]).toEqual([[], false, 0]);
  });

  it('hits back with secure mode on', () => {
    const { combat, who, sent, attack, isOff } = game();
    who(ANNA).skull = 'Yellow';
    expect(combat.fight(ANNA)).toBe(true);
    expect([sent, isOff()]).toEqual([[attack(ANNA)], false]);
  });

  it('speaks of the skull until the first held attack', () => {
    const { combat } = game();
    expect(holdText()).toBe('Hold to attack. You can get a skull.');
    combat.fight(ANNA, true);
    expect(holdText()).toBe('Hold to attack');
  });
});

describe('a click on a player (#1127)', () => {
  it('never turns secure mode off, which is on for a new player: it says so and attacks nobody', () => {
    const { combat, modes, sent, said, shown, isOff } = game();
    expect(modes.modes.state.secure).toBe(true);
    for (let i = 0; i < 3; i++) combat.clickOn(ANNA);
    expect([sent, isOff(), combat.targetId, shown]).toEqual([[], false, 0, []]);
    expect(said).toEqual(Array(3).fill('Turn off Secure mode to attack a player.'));
  });

  it('attacks with secure mode off, and who attacked first, and again on the same one stops', () => {
    const { combat, who, sent, attack } = game();
    who(ANNA).skull = 'Yellow';
    combat.clickOn(ANNA);
    expect([sent.splice(0), combat.targetId]).toEqual([[attack(ANNA)], ANNA]);
    combat.clickOn(ANNA);
    expect(combat.targetId).toBe(0);
    const other = game();
    other.modes.update({ secure: false });
    other.sent.length = 0;
    other.combat.clickOn(BEN);
    expect(other.sent).toEqual([attack(BEN)]);
  });

  it('spares the own party and guild, and attacks a monster at once and stops with the next click', () => {
    const { combat, who, sent, said, attack, rat } = game();
    who(ANNA).guildmate = true;
    combat.clickOn(ANNA);
    expect([sent, said]).toEqual([[], ['You do not attack your own party or guild.']]);
    combat.clickOn(rat);
    expect(sent).toEqual([attack(rat)]);
    combat.clickOn(rat);
    expect(combat.targetId).toBe(0);
  });
});

describe('holding turns secure mode off for this fight', () => {
  it.each([['mouse or finger', false], ['controller', true]])('first off, then the attack, and says so once: %s', (_, pad) => {
    const { combat, sent, said, shown, attack, isOff, saved } = game(new Protocol86(), pad);
    expect(combat.fight(ANNA, true)).toBe(true);
    expect(sent).toEqual([SECURE_OFF, attack(ANNA)]);
    expect(said).toEqual([SECURE_OFF_TEXT]);
    expect(shown).toEqual([false]);
    expect(isOff()).toBe(true);
    expect(saved()).not.toBe(false);
    vi.advanceTimersByTime(60_000);
    expect(sent).toHaveLength(2); // It stays off, and the attack goes on.
    expect(combat.targetId).toBe(ANNA);
  });

  it('goes off again for a target whose blows the server has stopped', () => {
    const { combat, who, sent } = game();
    who(ANNA).skull = 'Yellow';
    combat.fight(ANNA);
    who(ANNA).skull = undefined;
    sent.length = 0;
    expect(combat.fight(ANNA, true)).toBe(true);
    expect(sent).toEqual([SECURE_OFF]);
    expect(combat.targetId).toBe(ANNA);
  });

  it('is for this player alone: somebody else needs a hold of their own', () => {
    const { combat, sent, isOff } = game();
    combat.fight(ANNA, true);
    sent.length = 0;
    expect(combat.attackNeeds(ANNA)).toBe('press');
    expect(combat.attackNeeds(BEN)).toBe('hold');
    expect(combat.fight(BEN)).toBe(false);
    expect([sent, combat.targetId, isOff()]).toEqual([[], ANNA, true]);
  });

  it('and a strike still spares everybody else', () => {
    const { combat, who, said } = game(new Protocol76());
    combat.fight(ANNA, true);
    who(ANNA).x = 105;
    who(BEN).x = 101; // In front of me.
    expect(combat.cast('exori vis')).toBe(false);
    expect(said).toContain('Secure mode: Ben is in the way.');
    who(ANNA).x = 101; who(BEN).x = 102;
    expect(combat.cast('exori vis')).toBe(true);
  });

  it('also where the server spares them only while secure mode is on', () => {
    // On Canary a strike follows the target, so somebody else is hit only while the attack still waits for the server.
    const { combat, who, rat, said } = game(new CanaryGameProtocol());
    combat.fight(rat);
    combat.fight(ANNA, true);
    who(ANNA).x = 105; who(BEN).x = 101;
    expect(combat.cast('exori vis')).toBe(false);
    expect(said).toContain('Secure mode: Ben is in the way.');
  });

  it('other changes of the fighting style keep it off, and save the choice of the player', () => {
    const { combat, modes, sent, saved } = game();
    combat.fight(ANNA, true);
    sent.length = 0;
    modes.update({ fightMode: 1 });
    modes.update({ chase: true });
    expect(sent).toEqual([[0xa0, 1, 0, 0], [0xa0, 1, 1, 0]]);
    expect(saved()).toBe(true);
  });
});

/** Every way a fight ends. Each starts in a fight with Anna that needed secure mode off. */
const ends: Record<string, (g: ReturnType<typeof game>) => void> = {
  'the server ends the attack (dead, out of sight, or refused)': g => g.cancel(),
  'the target is dead': g => { g.who(ANNA).health = 0; vi.advanceTimersByTime(500); },
  'the target is gone': g => { g.gone(ANNA); vi.advanceTimersByTime(500); },
  'the target is out of sight': g => { g.who(ANNA).x = 115; vi.advanceTimersByTime(500); },
  'the target is on another floor': g => { g.who(ANNA).z = 6; vi.advanceTimersByTime(500); },
  'I stop everything': g => g.combat.stopAll(),
  'I tap the target again': g => { g.combat.attackTarget(ANNA); },
  'I choose a monster': g => { g.combat.fight(g.rat); },
  'I take the next target': g => g.combat.attackNextMonster(),
  'I attack somebody who attacked me': g => { g.who(BEN).skull = 'Yellow'; g.combat.fight(BEN); },
  'I follow somebody': g => { g.combat.followTarget(BEN); },
  'I die': g => g.combat.fightOver(),
  'I log out': g => g.leave(),
};
describe.each(Object.entries(ends))('it comes back on when %s', (_, end) => {
  it.each([['7.6', new Protocol76()], ['8.6', new Protocol86()], ['Canary', new CanaryGameProtocol()]])('%s', (_name, protocol) => {
    const g = game(protocol);
    g.combat.fight(ANNA, true);
    expect(g.isOff()).toBe(true);
    g.sent.length = 0;
    end(g);
    expect(g.sent.filter(packet => packet[0] === 0xa0)).toEqual([SECURE_ON]);
    expect(g.shown).toEqual([false, true]);
    expect(g.isOff()).toBe(false);
  });

  it('and stays off for who had it off before', () => {
    const g = game();
    g.modes.update({ secure: false });
    g.combat.fight(ANNA, true);
    g.sent.length = 0;
    end(g);
    expect(g.sent.filter(packet => packet[0] === 0xa0)).toEqual([]);
    expect([g.isOff(), g.saved()]).toEqual([true, false]);
    expect(g.said).toEqual([]);
  });
});

/** The attack is chosen, but waits for the server's answer to the stop before it. It may never be sent. */
describe('it comes back on when a held attack ends before it was sent', () => {
  const waiting = (protocol?: Protocol) => {
    const g = game(protocol);
    g.combat.fight(g.rat);
    g.combat.fight(ANNA, true);
    expect(g.sent).not.toContainEqual(g.attack(ANNA));
    expect([g.isOff(), g.combat.targetId]).toEqual([true, ANNA]);
    g.sent.length = 0;
    return g;
  };
  const isOver = (g: ReturnType<typeof game>) => {
    expect(g.sent.filter(packet => packet[0] === 0xa0)).toEqual([SECURE_ON]);
    expect([g.isOff(), g.shown, g.combat.targetId]).toEqual([false, [false, true], 0]);
    // And nothing is left that attacks or changes it later.
    g.combat.confirmStop();
    vi.advanceTimersByTime(10_000);
    expect(g.sent).not.toContainEqual(g.attack(ANNA));
    expect(g.sent.filter(packet => packet[0] === 0xa0)).toEqual([SECURE_ON]);
  };
  const lost: Record<string, (g: ReturnType<typeof game>) => void> = {
    'the player goes out of sight': g => { g.who(ANNA).x = 115; },
    'the player is gone': g => { g.gone(ANNA); },
    'the player dies': g => { g.who(ANNA).health = 0; },
    'the player changes the floor': g => { g.who(ANNA).z = 6; },
    'I change the floor': g => { g.world.playerZ = 6; },
  };
  describe.each(Object.entries(lost))('%s', (_, lose) => {
    it('and the answer comes at once', () => { const g = waiting(); lose(g); g.combat.confirmStop(); isOver(g); });
    it('and the answer has not come yet', () => { const g = waiting(); lose(g); vi.advanceTimersByTime(500); isOver(g); });
  });
  it.each<[string, (g: ReturnType<typeof game>) => void]>([
    ['I stop everything', g => g.combat.stopAll()],
    ['I tap the target again', g => { g.combat.attackTarget(ANNA); }],
    ['I die', g => g.combat.fightOver()],
  ])('%s', (_, end) => { const g = waiting(); end(g); isOver(g); });
  it.each<[string, Partial<WorldCreature>]>([['joins my party', { shield: 'Member' }], ['joins my guild', { guildmate: true }], ['is somebody else with the same id', { name: 'Carl' }]])(
    'the player %s', (_, now) => {
      for (const wait of [0, 500]) {
        const g = waiting();
        expect(g.combat.fairTargetId).toBe(0); // Selected, still waiting for the attack to go out.
        Object.assign(g.who(ANNA), now);
        if (wait) vi.advanceTimersByTime(wait); else g.combat.confirmStop();
        isOver(g);
      }
    });
  it('I choose a monster instead', () => {
    const g = waiting();
    g.combat.fight(g.rat);
    expect([g.isOff(), g.shown]).toEqual([false, [false, true]]);
    g.combat.confirmStop();
    expect(g.sent).not.toContainEqual(g.attack(ANNA));
    expect(g.combat.targetId).toBe(g.rat);
  });
  it('and it stays off while the player is still there', () => {
    const g = waiting();
    vi.advanceTimersByTime(2000);
    expect(g.isOff()).toBe(true);
    g.combat.confirmStop();
    expect([g.sent.slice(-1), g.isOff()]).toEqual([[g.attack(ANNA)], true]);
  });
});

describe('a fight ends when the target is no longer who I attacked', () => {
  const changes: [string, Partial<WorldCreature>, string][] = [['joins my party', { shield: 'Member' }, 'never'], ['joins my guild', { guildmate: true }, 'never'],
    ['is somebody else with the same id', { name: 'Carl' }, 'hold']];
  it.each(changes)('the player %s', (_, now, needs) => {
    const g = game();
    g.combat.fight(ANNA, true);
    g.sent.length = 0;
    Object.assign(g.who(ANNA), now);
    expect(g.combat.attackNeeds(ANNA)).toBe(needs); // At once: what I allowed was for Anna, as she was.
    vi.advanceTimersByTime(500);
    expect(g.sent).toEqual([SECURE_ON, g.attack(0)]);
    expect([g.combat.targetId, g.isOff()]).toEqual([0, false]);
  });

  it.each(changes)('a strike right after it spares them too: the player %s', (_, now) => {
    const g = game(new Protocol76());
    g.combat.fight(ANNA, true);
    Object.assign(g.who(ANNA), now);
    expect(g.combat.cast('exori vis')).toBe(false);
    expect(g.isOff()).toBe(false);
  });

  it('somebody else with the same id takes a hold of their own, which attacks anew', () => {
    const g = game();
    g.combat.fight(ANNA, true);
    g.who(ANNA).name = 'Carl';
    g.sent.length = 0;
    expect(g.combat.fight(ANNA)).toBe(false);
    expect(g.combat.fight(ANNA, true)).toBe(true);
    g.combat.confirmStop();
    expect(g.sent.slice(-1)).toEqual([g.attack(ANNA)]);
    expect([g.combat.targetId, g.isOff()]).toEqual([ANNA, true]);
  });

  it('a monster with another name stays the target', () => {
    const g = game();
    g.combat.fight(g.rat);
    g.who(g.rat).name = 'Angry rat';
    vi.advanceTimersByTime(1000);
    expect(g.combat.targetId).toBe(g.rat);
  });
});

describe('what is remembered', () => {
  it('a new login has it on again, also when the page was closed in the middle of the fight', () => {
    const first = game();
    first.modes.update({ fightMode: 2 }); // Something is saved.
    first.combat.fight(ANNA, true);
    first.modes.update({ chase: false });
    // No goodbye: the page is just gone.
    const again = game();
    expect(again.isOff()).toBe(false);
    expect(again.saved()).toBe(true);
  });

  it.each([['on', true], ['off', false]])('the connection breaks in the middle of the fight: the next login has it %s, as the player chose', (_, chosen) => {
    const first = game();
    first.modes.update({ secure: chosen });
    first.combat.fight(ANNA, true);
    first.sent.length = 0;
    first.link.up = false; // The server hears nothing any more.
    first.leave();
    expect([first.sent, first.isOff(), first.saved()]).toEqual([[], !chosen, chosen]);
    const again = game();
    expect(again.atLogin).toEqual([chosen ? SECURE_ON : SECURE_OFF, [0x32, 70, 3, 0, 103, 101, 116]]);
    expect([again.isOff(), again.combat.attackNeeds(ANNA)]).toEqual([!chosen, chosen ? 'hold' : 'press']);
  });

  it('holding for one player after the other keeps it off until the second fight is over', () => {
    const { combat, sent, attack, cancel, isOff, shown } = game();
    combat.fight(ANNA, true);
    sent.length = 0;
    combat.fight(BEN, true);
    expect(shown).toEqual([false]); // Never on in between.
    expect(sent.filter(packet => packet[0] === 0xa0)).toEqual([]);
    combat.confirmStop();
    expect(sent).toContainEqual(attack(BEN));
    expect([combat.targetId, isOff()]).toEqual([BEN, true]);
    cancel();
    expect(isOff()).toBe(false);
  });

  it('turning it on by hand counts at once', () => {
    const { combat, modes, sent, saved, isOff } = game();
    combat.fight(ANNA, true);
    sent.length = 0;
    modes.update({ secure: true });
    expect(sent).toEqual([SECURE_ON]);
    expect([isOff(), saved()]).toEqual([false, true]);
    expect(combat.attackNeeds(ANNA)).toBe('hold');
    combat.stopAll();
    expect(sent.filter(packet => packet[0] === 0xa0)).toEqual([SECURE_ON]); // Not a second time.
  });

  it('a held attack that waits for the server is sent with a controller too', () => {
    const { combat, rat, sent, attack } = game(new Protocol86(), true);
    combat.fight(rat);
    combat.fight(ANNA, true);
    expect(sent).not.toContainEqual(attack(ANNA));
    combat.confirmStop();
    expect(sent.slice(-1)).toEqual([attack(ANNA)]);
  });
});
