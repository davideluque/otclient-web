// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindCombat } from '../lib/jamera/combatBinding';
import { PacketDispatcher } from '../lib/net/common/PacketDispatcher';
import { registerWireSkips } from '../lib/net/7.6/wireSkips';
import { InputPacket } from '../lib/net/common/InputPacket';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { GameClient } from '../lib/net/common/GameClient';
import { GameWorld } from '../lib/GameWorld';
import { ChannelListRequests } from '../lib/chat/channelListRequests';

function makeWorld(creatures: Array<{ id: number; x: number; y: number; z: number; health: number }>): GameWorld {
  return Object.assign(new GameWorld(new GameProtocol()), {
    playerCreatureId: 1,
    playerX: 100, playerY: 100, playerZ: 7,
    getAllCreatures: () => creatures, getCreature: (id: number) => creatures.find(c => c.id === id),
  });
}

function makeClient() {
  const protocol = new GameProtocol();
  const sent: number[][] = [];
  const dispatcher = new PacketDispatcher();
  const client = {
    getProtocol: () => protocol,
    getDispatcher: () => dispatcher,
    getState: () => 'in_game',
    send: (p: { toUint8Array(): Uint8Array }) => { sent.push([...p.toUint8Array()]); return true; },
  } as unknown as GameClient;
  return { client, sent, dispatcher };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('bindCombat', () => {
  it('rejects a defeated monster still on the map and accepts a living neighbour', () => {
    const {client, sent} = makeClient();
    const rat = {id:0x40000001, x:101, y:100, z:7, health:0};
    const wolf = {...rat, id:0x40000002, health:100};
    const combat = bindCombat(client, makeWorld([rat, wolf]), true);
    expect(combat.attackTarget(rat.id)).toBe(false);
    expect(sent).toHaveLength(0);
    expect(combat.attackTarget(wolf.id)).toBe(true);
    expect(combat.targetId).toBe(wolf.id);
    expect(sent[0][0]).toBe(0xa1);
    combat.destroy();
  });

  it('follows a creature and releases the attack target and toggle without a separate stop', () => {
    const {client, sent} = makeClient();
    const wolf = {id:0x40000002, x:101, y:100, z:7, health:100};
    const combat = bindCombat(client, makeWorld([wolf]), true);
    expect(combat.attackTarget(wolf.id)).toBe(true);
    sent.length = 0;
    expect(combat.followTarget(wolf.id)).toBe(true);
    expect(sent).toEqual([[0xa2, 2, 0, 0, 0x40]]);
    expect(combat.targetId).toBe(0);
    expect(combat.attacking).toBe(false);
    expect(combat.followTarget(1)).toBe(false); // never yourself
    expect(combat.followTarget(0x40000009)).toBe(false); // not in sight
    expect(sent).toHaveLength(1);
    combat.destroy();
  });

  it('says whom it follows until the server, an attack, a stop or a step ends it', () => {
    const {client, sent, dispatcher} = makeClient();
    const wolf = {id:0x40000002, x:101, y:100, z:7, health:100};
    const combat = bindCombat(client, makeWorld([wolf]), true), changed = vi.fn();
    combat.onTarget!(changed);
    const cancel = () => dispatcher.dispatch(new InputPacket(Uint8Array.of(0xa3).buffer));
    combat.followTarget(wolf.id);
    expect(combat.followId).toBe(wolf.id);
    expect(changed).toHaveBeenCalledTimes(1);
    cancel();
    expect(combat.followId).toBe(0);
    combat.followTarget(wolf.id);
    combat.attackTarget(wolf.id);
    expect([combat.followId, combat.targetId]).toEqual([0, wolf.id]);
    combat.followTarget(wolf.id);
    combat.stopAll();
    expect(combat.followId).toBe(0);
    combat.followTarget(wolf.id);
    sent.length = 0;
    combat.stopFollowing();
    combat.stopFollowing(); // Each step asks for it.
    expect(combat.followId).toBe(0);
    expect(sent).toEqual([[0xa2, 0, 0, 0, 0]]);
    combat.destroy();
  });

  it('does not take the answer to an earlier stop for the end of following', () => {
    const {client, sent, dispatcher} = makeClient();
    const wolf = {id:0x40000002, x:101, y:100, z:7, health:100};
    const combat = bindCombat(client, makeWorld([wolf]), true);
    const cancel = () => dispatcher.dispatch(new InputPacket(Uint8Array.of(0xa3).buffer));
    combat.attackTarget(wolf.id);
    combat.attackTarget(wolf.id); // Again: stop.
    sent.length = 0;
    combat.followTarget(wolf.id);
    expect(sent.map(([opcode]) => opcode)).toEqual([0x97, 0xa2]);
    cancel();
    expect(combat.followId).toBe(wolf.id);
    combat.confirmStop();
    cancel(); // This one is about the following.
    expect(combat.followId).toBe(0);
    combat.destroy();
  });

  it('keeps following while an attack still waits, and ends it when they are out of sight or on another floor', () => {
    const {client, sent} = makeClient();
    const wolf = {id:0x40000002, x:101, y:100, z:7, health:100}, rat = {id:0x40000003, x:99, y:100, z:7, health:100};
    const world = makeWorld([wolf, rat]);
    const combat = bindCombat(client, world, true);
    combat.attackTarget(wolf.id);
    combat.attackTarget(wolf.id); // Stopped; its answer is still on the way.
    combat.followTarget(wolf.id);
    combat.attackTarget(rat.id);
    expect([combat.followId, combat.targetId]).toEqual([wolf.id, rat.id]); // Nothing is sent yet: the server still follows.
    rat.health = 0;
    combat.confirmStop();
    expect(combat.followId).toBe(wolf.id);
    sent.length = 0;
    combat.stopFollowing();
    expect(sent).toEqual([[0xa2, 0, 0, 0, 0]]);
    combat.followTarget(wolf.id);
    vi.advanceTimersByTime(600);
    expect(combat.followId).toBe(wolf.id);
    wolf.z = 6;
    vi.advanceTimersByTime(600);
    wolf.z = 7;
    vi.advanceTimersByTime(600);
    expect(combat.followId).toBe(0);
    combat.destroy();
  });

  it('stopAll sends 0xBE and releases auto-attack', () => {
    const {client, sent} = makeClient();
    const wolf = {id:0x40000002, x:101, y:100, z:7, health:100};
    const combat = bindCombat(client, makeWorld([wolf]), true);
    combat.setAttacking(true);
    expect(combat.targetId).toBe(wolf.id);
    sent.length = 0;
    combat.stopAll();
    expect(sent).toEqual([[0xbe]]);
    expect(combat.attacking).toBe(false);
    expect(combat.targetId).toBe(0);
    combat.destroy();
  });

  it('refuses a bare argument spell without sending or starting its cooldown', () => {
    const { client, sent } = makeClient();
    const combat = bindCombat(client, makeWorld([]));
    expect(combat.cast('exura sio')).toBe(false);
    expect(sent).toHaveLength(0);
    expect(combat.cooldownUntil('exura sio')).toBe(0);
    combat.destroy();
  });

  it('casts spells by saying the words', () => {
    const { client, sent } = makeClient();
    bindCombat(client, makeWorld([]));

    // Slots resolve through the registry: the button face is the
    // library image, the label lives in the tooltip.
    const exura = [...document.querySelectorAll<HTMLButtonElement>('.spell-bar button')]
      .find((b) => b.title.includes('Light')) as HTMLButtonElement;
    exura.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    expect(sent).toHaveLength(1);
    expect(sent[0][0]).toBe(0x96); // Say
  });

  describe('secure mode and a strike hotkey (#846)', () => {
    const ME = 1, BOT = 0x10000002, RAT = 0x40000001;
    const modes = (secure: boolean) => ({ modes: { state: { chase: false, secure } }, beforeTarget() {}, deliberateTarget() {}, stopChase() {} });
    /** I face east; `ahead` stands on the tile in front. */
    function strikeAt(ahead: { id: number; name: string; skull?: 'Green' | 'White' }, secure = true, player = {}) {
      const { client, sent } = makeClient();
      const protocol = client.getProtocol();
      client.getProtocol = () => ({ ...protocol, player: { ...protocol.player, ...player } });
      const all = [{ id: ME, x: 100, y: 100, z: 7, health: 100, direction: 1 }, { ...ahead, x: 101, y: 100, z: 7, health: 100 }];
      const world = Object.assign(makeWorld(all), { playerCreatureId: ME, getCreature: (id: number) => all.find(c => c.id === id) });
      const notice = vi.fn();
      const combat = bindCombat(client, world, false, modes(secure), undefined, undefined, notice);
      return { combat, sent, notice };
    }

    it('does not cast at a player I am not fighting, and says why', () => {
      const { combat, sent, notice } = strikeAt({ id: BOT, name: 'Bubble' });
      expect(combat.cast('exori flam')).toBe(false);
      expect(sent).toHaveLength(0);
      expect(notice).toHaveBeenCalledWith('Secure mode: Bubble is in the way.');
      // Nothing was cast, so nothing cools down: turn away and it casts at once.
      expect(combat.cooldownUntil('exori flam')).toBe(0);
      expect(combat.cast('exori flam', 0)).toBe(true);
      combat.destroy();
    });

    it('is cast on a server whose spells pass by other players in secure mode (#912)', () => {
      const { combat, sent } = strikeAt({ id: BOT, name: 'Bubble' }, true, { secureSparesPlayers: true });
      expect(combat.cast('exori flam')).toBe(true);
      expect(sent).toHaveLength(1);
      combat.destroy();
    });

    it('a party member counts as a player', () => {
      const { combat, sent } = strikeAt({ id: BOT, name: 'Friend', skull: 'Green' });
      expect(combat.cast('exori flam')).toBe(false);
      expect(sent).toHaveLength(0);
      combat.destroy();
    });

    it('casts as always at a monster, at a marked player, and with secure mode off', () => {
      for (const t of [strikeAt({ id: RAT, name: 'Rat' }), strikeAt({ id: BOT, name: 'Killer', skull: 'White' }), strikeAt({ id: BOT, name: 'Bubble' }, false)]) {
        expect(t.combat.cast('exori flam')).toBe(true);
        expect(t.sent).toHaveLength(1);
        expect(t.notice).not.toHaveBeenCalled();
        t.combat.destroy();
      }
    });

    it('other spells are not held back: healing and area spells are cast', () => {
      const { combat, sent } = strikeAt({ id: BOT, name: 'Bubble' });
      expect(combat.cast('exura')).toBe(true);
      expect(combat.cast('exevo flam hur')).toBe(true);
      expect(sent).toHaveLength(2);
      combat.destroy();
    });

    it('a newly chosen target is not the server\'s yet: until its attack is sent, the tile in front counts', () => {
      // A server whose strikes go to the attack target (8.x).
      const { client, sent } = makeClient();
      const protocol = client.getProtocol();
      const follows = Object.assign(Object.create(protocol) as typeof protocol, { player: { ...protocol.player, strikesFollowTarget: true } });
      vi.spyOn(client, 'getProtocol').mockReturnValue(follows);
      const WOLF = 0x40000002, BEAR = 0x40000003;
      const all = [{ id: ME, x: 100, y: 100, z: 7, health: 100, direction: 1 }, { id: BOT, name: 'Bubble', x: 101, y: 100, z: 7, health: 100 },
        { id: WOLF, name: 'Wolf', x: 100, y: 98, z: 7, health: 100 }, { id: BEAR, name: 'Bear', x: 100, y: 102, z: 7, health: 100 }];
      const world = Object.assign(makeWorld(all), { playerCreatureId: ME, getCreature: (id: number) => all.find(c => c.id === id) });
      const combat = bindCombat(client, world, false, modes(true), undefined, undefined, vi.fn());
      expect(combat.attackTarget(WOLF)).toBe(true);
      expect(combat.cast('exori flam')).toBe(true); // Goes to the wolf, not to the tile in front.
      vi.advanceTimersByTime(2100);
      // Another target: the old attack is stopped first, the new one waits for the server's answer.
      expect(combat.attackTarget(BEAR)).toBe(true);
      expect(combat.targetId).toBe(BEAR);
      const says = () => sent.filter(packet => packet[0] === 0x96).length;
      const before = says();
      expect(combat.cast('exori flam')).toBe(false);
      expect(says()).toBe(before);
      combat.destroy();
    });

    it('a turn sent just before the cast counts: turning towards the player holds the strike back', () => {
      const { combat, sent } = strikeAt({ id: RAT, name: 'Rat' });
      expect(combat.cast('exori flam', 1)).toBe(true);
      const south = strikeAt({ id: BOT, name: 'Bubble' });
      expect(south.combat.cast('exori flam', 2)).toBe(true);
      expect(sent).toHaveLength(1);
      combat.destroy(); south.combat.destroy();
    });
  });

  it('can retry immediately when the transport drops a cast during socket teardown', () => {
    const {client} = makeClient();
    const combat = bindCombat(client,makeWorld([]));
    vi.spyOn(client,'send').mockImplementationOnce(() => false);
    expect(combat.cast('exura')).toBe(false);
    expect(combat.cooldownUntil('exura')).toBe(0);
    expect(combat.cast('exura')).toBe(true);
    combat.destroy();
  });

  it('gives a slow first send the full cooldown before a repeat can dispatch', () => {
    const {client} = makeClient();
    const combat = bindCombat(client,makeWorld([]));
    const send = vi.spyOn(client,'send').mockImplementationOnce(() => {vi.advanceTimersByTime(8); return true;});
    expect(combat.cast('exura')).toBe(true);
    vi.advanceTimersByTime(995);
    expect(combat.cast('exura')).toBe(false);
    vi.advanceTimersByTime(5);
    expect(combat.cast('exura')).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
    combat.destroy();
  });

  it('shares a cooldown between a desktop slot and a controller cast across a bar reload', () => {
    const { client, sent } = makeClient();
    const binding = bindCombat(client, makeWorld([]));
    binding.castSlot(0);
    binding.reloadSpells();
    expect(binding.cast('exura')).toBe(false);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(10000);
    expect(binding.cast('exura')).toBe(true);
    binding.castSlot(0);
    expect(sent).toHaveLength(2);
    binding.destroy();
  });

  it('attacks the nearest living creature when toggled, stops when toggled off', () => {
    const { client, sent } = makeClient();
    const world = makeWorld([
      { id: 1, x: 100, y: 100, z: 7, health: 100 },  // self — skipped
      { id: 0x40000007, x: 103, y: 100, z: 7, health: 100 },  // 3 tiles away
      { id: 0x40000009, x: 101, y: 101, z: 7, health: 100 },  // nearest (chebyshev 1)
      { id: 0x4000000b, x: 100, y: 99, z: 7, health: 0 },    // dead — skipped
    ]);
    const binding = bindCombat(client, world);

    const toggle = [...document.querySelectorAll('.spell-bar button')]
      .find((b) => b.textContent === '⚔') as HTMLButtonElement;
    toggle.click();
    expect(binding.attacking).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0][0]).toBe(0xa1);
    expect(sent[0][1]).toBe(9); // nearest id, little-endian U32

    // Same target on later ticks → no resend spam.
    vi.advanceTimersByTime(1600);
    expect(sent).toHaveLength(1);

    toggle.click(); // off → stop packet
    expect(binding.attacking).toBe(false);
    expect(sent).toHaveLength(2);
    expect(sent[1].slice(1)).toEqual([0, 0, 0, 0]);

    binding.destroy();
  });

  it('sticks to the engaged target until it dies, then re-acquires the nearest', () => {
    const { client, sent } = makeClient();
    const creatures = [
      { id: 1, x: 100, y: 100, z: 7, health: 100 }, // self
      { id: 0x40000007, x: 102, y: 100, z: 7, health: 100 }, // nearest at engage time
    ];
    const world = makeWorld(creatures);
    const binding = bindCombat(client, world);

    const toggle = [...document.querySelectorAll('.spell-bar button')]
      .find((b) => b.textContent === '⚔') as HTMLButtonElement;
    toggle.click();
    expect(sent).toHaveLength(1);
    expect(sent[0][1]).toBe(7);

    // A closer creature walks by — the engaged target must NOT change.
    creatures.push({ id: 0x40000009, x: 101, y: 100, z: 7, health: 100 });
    vi.advanceTimersByTime(1600);
    expect(sent).toHaveLength(1);

    // The engaged target dies — re-acquire the nearest living one.
    creatures[1].health = 0;
    vi.advanceTimersByTime(600);
    expect(sent.slice(1)).toEqual([[0xa1,0,0,0,0], [0x97]]);
    binding.confirmStop();
    expect(sent[3]).toEqual([0xa1,9,0,0,64]);

    binding.destroy();
  });
  it('takes only its own channel-list reply as the stop barrier when sharing the queue', () => {
    const { client, sent } = makeClient();
    const creatures = [0x40000003, 0x40000004].map((id, i) => ({ id, x: 102 + i, y: 100, z: 7, health: 100 }));
    const lists = new ChannelListRequests();
    const picker = vi.fn();
    lists.request(() => true, picker); // the channel picker asked first
    const binding = bindCombat(client, makeWorld(creatures), false, undefined, lists);
    binding.attackNextMonster();
    binding.attackNextMonster();
    expect(sent.at(-1)).toEqual([0x97]);
    lists.deliver([]); // the picker's reply: no barrier yet
    expect(picker).toHaveBeenCalledTimes(1);
    expect(sent.at(-1)).toEqual([0x97]);
    lists.deliver([]); // combat's own reply
    expect(sent.at(-1)).toEqual([0xa1,4,0,0,64]);
    binding.destroy();
  });

  it('gives up on a lost channel-list reply instead of stalling auto-attack', () => {
    const { client, sent } = makeClient();
    const creatures = [0x40000003, 0x40000004].map((id, i) => ({ id, x: 102 + i, y: 100, z: 7, health: 100 }));
    const lists = new ChannelListRequests();
    const binding = bindCombat(client, makeWorld(creatures), false, undefined, lists);
    binding.attackNextMonster();
    binding.attackNextMonster();
    expect(sent.at(-1)).toEqual([0x97]);
    vi.advanceTimersByTime(5000);
    expect(sent.at(-1)).toEqual([0xa1,4,0,0,64]);
    // The withdrawn request no longer takes the next asker's reply.
    const picker = vi.fn();
    lists.request(() => true, picker);
    lists.deliver([]);
    expect(picker).toHaveBeenCalledTimes(1);
    binding.destroy();
  });

  it('cycles monsters by distance and waits for another choice when the target disappears', () => {
    const { client, sent } = makeClient();
    const ids = [0x10000002, 0x80000001, 0x40000003, 0x40000004];
    const creatures = ids.map((id, i) => ({ id, x: [100, 100, 103, 102][i], y: 100, z: 7, health: 100 }));
    const binding = bindCombat(client, makeWorld(creatures));
    binding.attackNextMonster();
    expect(binding.targetId).toBe(ids[3]);
    binding.attackNextMonster();
    binding.confirmStop();
    expect(sent.at(-1)).toEqual([0xa1,3,0,0,64]);
    expect(binding.targetId).toBe(ids[2]);
    creatures[2].z++;
    vi.advanceTimersByTime(500);
    expect(binding.targetId).toBe(0);
    binding.attackNextMonster();
    binding.confirmStop();
    expect(sent.at(-1)).toEqual([0xa1,4,0,0,64]);
    expect(binding.targetId).toBe(ids[3]);
    creatures[3].health = 0;
    vi.advanceTimersByTime(500);
    expect(binding.targetId).toBe(0);
    binding.destroy();
  });
  it('steps back and forth in the order of the Battle list, past players and the dead (#821)', () => {
    const { client } = makeClient();
    const at = (id: number, x: number, health = 100) => ({ id, x, y: 100, z: 7, health });
    const world = makeWorld([at(0x40000001, 101), at(0x40000002, 102, 0), at(0x10000002, 102), at(0x40000003, 103), at(0x40000004, 104)]);
    const binding = bindCombat(client, world);
    const told = vi.fn();
    binding.onTarget!(told);
    const seen = ([1, 1, 1, 1, -1, -1] as const).map(step => { binding.attackNextMonster(step); return binding.targetId & 0xff; });
    expect(seen).toEqual([1, 3, 4, 1, 4, 3]);
    expect(told).toHaveBeenCalledTimes(6);
    binding.setAttacking(false);
    binding.attackNextMonster(-1);
    expect(binding.targetId & 0xff).toBe(1); // With nothing chosen, the nearest.
    binding.destroy();
  });

  it('attacks only the selected monster after Target next unless automatic targeting was enabled', () => {
    const {client,sent} = makeClient();
    const first = {id:0x40000001,x:101,y:100,z:7,health:100};
    const second = {...first,id:0x40000002,x:102};
    const binding = bindCombat(client,makeWorld([first,second]));
    try {
      binding.attackNextMonster();
      expect(binding.targetId).toBe(first.id);
      first.health = 0;
      vi.advanceTimersByTime(600);
      expect(sent.filter(packet=>packet[0]===0xa1 && packet[1]===2)).toHaveLength(0);
      expect(binding.targetId).toBe(0);
      expect(binding.attacking).toBe(false);
      binding.setAttacking(true);
      expect(binding.targetId).toBe(second.id);
    } finally { binding.destroy(); }
  });

  it('disarms unrestricted auto-attack when a monster search is empty', () => {
    const { client, sent } = makeClient();
    const creatures = [{ id: 0x10000002, x: 101, y: 100, z: 7, health: 0 }];
    const binding = bindCombat(client, makeWorld(creatures));
    binding.setAttacking(true);
    binding.attackNextMonster();
    creatures[0].health = 100;
    vi.advanceTimersByTime(500);
    expect(sent).toHaveLength(0);
    binding.destroy();
  });
  it('shares spell readiness between touch and other inputs across slot reloads', () => {
    const { client, sent } = makeClient();
    const combat = bindCombat(client, makeWorld([]));
    expect(combat.cast('missing spell')).toBe(false);
    expect(combat.cast('exura')).toBe(true);
    combat.reloadSpells();
    document.querySelector('.spell-bar button[title*="Light"]')!
      .dispatchEvent(new PointerEvent('pointerdown'));
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(1001);
    expect(combat.cast('exura')).toBe(true);
    combat.destroy();
  });
  it('also restricts Battle and Settings attacks in a controller session', () => {
    const { client, sent } = makeClient();
    const player = { id: 0x10000002, x: 100, y: 99, z: 7, health: 100 };
    const rat = { ...player, id: 0x40000001, x: 103 };
    const binding = bindCombat(client, makeWorld([player,rat]), true);
    binding.attackTarget(player.id);
    expect(sent).toHaveLength(0);
    binding.setAttacking(true);
    expect(binding.targetId).toBe(rat.id);
    rat.health = 0;
    vi.advanceTimersByTime(500);
    expect(binding.targetId).toBe(0);
    binding.destroy();
  });
});

it('skips a refused monster temporarily and never automatically attacks a player or NPC', () => {
  const {client,sent,dispatcher} = makeClient();
  const binding = bindCombat(client,makeWorld([
    {id:0x10000004,x:100,y:100,z:7,health:100},
    {id:0x80000001,x:101,y:100,z:7,health:100},
    {id:0x40000008,x:102,y:100,z:7,health:100},
  ]));
  binding.setAttacking(true);
  expect(binding.targetId).toBe(0x40000008);
  dispatcher.dispatch(new InputPacket(Uint8Array.of(0xa3).buffer));
  expect(binding.attacking).toBe(true);
  expect(binding.targetId).toBe(0);
  vi.advanceTimersByTime(3000);
  expect(sent).toHaveLength(1);
  vi.advanceTimersByTime(3000);
  expect(binding.targetId).toBe(0x40000008);
  expect(sent).toHaveLength(2);
  binding.attackTarget(0x10000004);
  expect(binding.targetId).toBe(0x10000004);
  binding.destroy();
});

it('continues hunting after a kill and cancellation without echoing a stop packet', () => {
  const {client,sent,dispatcher} = makeClient();
  const near = {id:0x40000001, x:100, y:101, z:7, health:100};
  const next = {...near, id:0x40000002, y:102};
  const binding = bindCombat(client,makeWorld([near,next]));
  binding.setAttacking(true);
  near.health = 0;
  dispatcher.dispatch(new InputPacket(Uint8Array.of(0xa3).buffer));
  expect(binding.targetId).toBe(0);
  vi.advanceTimersByTime(500);
  expect(binding.targetId).toBe(next.id);
  expect(sent).toHaveLength(2);
  binding.destroy();
});

it('ignores an evicted Battle row on desktop while visible players remain selectable', () => {
  const {client, sent} = makeClient();
  const player = {id:0x10000002, x:100, y:99, z:7, health:100};
  const combat = bindCombat(client, makeWorld([player]));
  combat.attackTarget(0x40000009);
  expect(sent).toHaveLength(0);
  combat.attackTarget(player.id);
  expect(combat.targetId).toBe(player.id);
  combat.destroy();
});

it('refreshes the visible attack marker on selection, retarget, cancellation and stop', () => {
  const {client, dispatcher} = makeClient();
  const rat = {id:0x40000001, x:100, y:99, z:7, health:100};
  const wolf = {...rat, id:0x40000002, y:102};
  const world = makeWorld([rat, wolf]);
  const combat = bindCombat(client, world);
  const seen: number[] = [];
  world.onChange = () => seen.push(combat.targetId);
  combat.attackNextMonster();
  vi.advanceTimersByTime(1000);
  combat.attackNextMonster();
  dispatcher.dispatch(new InputPacket(Uint8Array.of(0xa3).buffer));
  vi.advanceTimersByTime(600);
  combat.setAttacking(false);
  expect(seen).toEqual([rat.id, wolf.id, 0]);
  combat.destroy();
});

it('protects a valid Battle selection after an earlier protected player is refused', () => {
  const {client, sent, dispatcher} = makeClient();
  const player = {id: 0x10000003, x: 101, y: 100, z: 7, health: 100};
  const rat = {...player, id: 0x40000001, x: 102};
  registerWireSkips(dispatcher, client.getProtocol(), () => combat.confirmStop());
  const combat = bindCombat(client, makeWorld([player, rat]));
  combat.attackTarget(player.id);
  combat.attackTarget(rat.id);
  dispatcher.dispatch(new InputPacket(Uint8Array.of(0xa3, 0xa3).buffer));
  expect(sent.map(p => p[0])).toEqual([0xa1, 0xa1, 0x97]);
  expect(sent[1]).toEqual([0xa1, 0, 0, 0, 0]);
  dispatcher.dispatch(new InputPacket(Uint8Array.of(0xab, 0).buffer));
  expect(sent.at(-1)).toEqual([0xa1, 1, 0, 0, 64]);
  expect(combat.targetId).toBe(rat.id);
  combat.destroy();
});

it.each([false, true])('rejects stale cancellation before attacking the chosen replacement (early reply %s)', early => {
  const {client, sent, dispatcher} = makeClient();
  const cancel = () => dispatcher.dispatch(new InputPacket(Uint8Array.of(0xa3).buffer));
  const rat = {id: 0x40000001, x: 101, y: 100, z: 7, health: 100};
  const wolf = {...rat, id: 0x40000002, x: 102};
  const world = makeWorld([rat, wolf]);
  registerWireSkips(dispatcher, client.getProtocol(), () => combat.confirmStop());
  const combat = bindCombat(client, world, false, {
    beforeTarget: () => sent.push([0xa0, 2, 0, 1]),
    deliberateTarget: () => sent.push([0xa0, 2, 1, 1]),
    stopChase: () => {},
  });
  combat.attackTarget(rat.id);
  combat.setAttacking(false);
  if (early) cancel(); // Rat was refused before the stop reached the server.
  combat.attackTarget(wolf.id);
  if (!early) cancel();
  cancel(); // Stop's own reply, identical to Rat's refusal.
  expect(sent.filter(p => p[0] === 0xa1 && p[1] === 2)).toHaveLength(0);
  expect(sent.at(-1)).toEqual([0x97]);
  // One available channel, then a refusal of the newly accepted Wolf in a later frame.
  dispatcher.dispatch(new InputPacket(Uint8Array.of(0xab, 1, 5, 0, 1, 0, 65).buffer));
  expect(sent.slice(-3)).toEqual([[0xa0, 2, 0, 1], [0xa1, 2, 0, 0, 64], [0xa0, 2, 1, 1]]);
  expect(combat.targetId).toBe(wolf.id);
  cancel();
  expect(combat.targetId).toBe(0);
  combat.setAttacking(false);
  expect(sent.at(-1)).toEqual([0xa1, 0, 0, 0, 0]);
  combat.destroy();
});
