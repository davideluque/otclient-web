// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Graphics, type Container } from 'pixi.js';
import { GameProtocol } from '../../lib/net/8.6/GameProtocol';
import { GameProtocol as GameProtocol76 } from '../../lib/net/7.6/GameProtocol';
import { GameWorld } from '../../lib/GameWorld';
import { PacketDispatcher } from '../../lib/net/common/PacketDispatcher';
import { InputPacket } from '../../lib/net/common/InputPacket';
import { OutputPacket } from '../../lib/net/common/OutputPacket';
import type { CreatureMarkers } from '../../lib/net/common/types';
import { buildPartyPacket, selfPartyActions, sharedExpAction, type PartyHost } from '../../lib/partyActions';
import { creatureMarkerLabel } from '../../lib/creatureLabel';
import { createNameplate } from '../../lib/render/nameplate';
import { bindBattleList } from '../../lib/jamera/battleBinding';
import { addCreature, packet } from './fixtures';

/**
 * 8.60 shared party experience against TFS 1.8 Downgrade 8.60:
 * parseEnableSharedPartyExperience 0xA8 (protocolgame.cpp:3242) and the
 * PartyShields_t codes 5-10 (const.h:662-675) Player::getPartyShield sends.
 */
type Shield = CreatureMarkers['shield'];
type SharedExp = CreatureMarkers['sharedExp'];
const protocol = new GameProtocol();
const bytes = (p: { toUint8Array(): Uint8Array }) => [...p.toUint8Array()];
const shieldPacket = (id: number, code: number) => packet((o) => { o.addU32(id); o.addU8(code); });

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('0xA8 enable/disable shared experience', () => {
  it('writes 0xA8 + U8 (1 = on), as parseEnableSharedPartyExperience reads it', () => {
    expect(bytes(protocol.party.buildSetSharedExperience!(true))).toEqual([0xa8, 1]);
    expect(bytes(protocol.party.buildSetSharedExperience!(false))).toEqual([0xa8, 0]);
  });

  it('7.6 does not offer it', () => {
    expect(new GameProtocol76().party.buildSetSharedExperience).toBeUndefined();
  });
});

describe('8.6 shared-experience shields', () => {
  it.each([
    [3, 'Member', undefined],
    [4, 'Leader', undefined],
    [5, 'Member', 'Active'], // SHIELD_BLUE_SHAREDEXP
    [6, 'Leader', 'Active'], // SHIELD_YELLOW_SHAREDEXP
    [7, 'Member', 'Ineligible'], // SHIELD_BLUE_NOSHAREDEXP_BLINK
    [8, 'Leader', 'Ineligible'], // SHIELD_YELLOW_NOSHAREDEXP_BLINK
    [9, 'Member', 'Inactive'], // SHIELD_BLUE_NOSHAREDEXP
    [10, 'Leader', 'Inactive'], // SHIELD_YELLOW_NOSHAREDEXP
    [11, 'Another party', undefined], // SHIELD_GRAY
  ] as const)('0x91 code %i is %s / %s', (code, shield, sharedExp) => {
    expect(protocol.creature.parseShield(shieldPacket(5, code)).markers).toEqual({ shield, sharedExp });
  });

  it('always carries the sharedExp key so a plain shield clears a stale state', () => {
    const { markers } = protocol.creature.parseShield(shieldPacket(5, 4));
    expect(Object.keys(markers)).toContain('sharedExp');
    expect(protocol.creature.parseShield(shieldPacket(5, 0)).markers).toEqual({ shield: undefined, sharedExp: undefined });
  });

  it('reads the state from the creature block', () => {
    const p = packet((o) => addCreature(o, { known: true, id: 0x10000002, shield: 7 }));
    p.skip(2);
    expect(protocol.map.parseCreature(p, false)).toMatchObject({ shield: 'Member', sharedExp: 'Ineligible' });
  });

  it('GameWorld applies and clears it on 0x91 updates', () => {
    const world = new GameWorld(protocol);
    const dispatcher = new PacketDispatcher();
    world.registerHandlers(dispatcher);
    const seed = new OutputPacket();
    seed.addU8(0x6a); seed.addU16(100); seed.addU16(100); seed.addU8(7); seed.addU8(1); // 0x6A pos + stackpos
    addCreature(seed, { id: 0x10000002, name: 'Friend', shield: 6 });
    dispatcher.dispatch(new InputPacket(seed.toArrayBuffer()));
    const sharedOf = () => world.getCreature(0x10000002)?.sharedExp;
    expect(sharedOf()).toBe('Active');
    const update = (code: number) => {
      const out = new OutputPacket();
      out.addU8(0x91); out.addU32(0x10000002); out.addU8(code);
      dispatcher.dispatch(new InputPacket(out.toArrayBuffer()));
    };
    update(10);
    expect(sharedOf()).toBe('Inactive');
    update(4);
    expect(world.getCreature(0x10000002)?.shield).toBe('Leader');
    expect(sharedOf()).toBeUndefined();
  });

  it('labels the state in the battle list text', () => {
    expect(creatureMarkerLabel({ shield: 'Member', sharedExp: 'Active' })).toBe('⛨ Member (shared exp)');
    expect(creatureMarkerLabel({ shield: 'Leader', sharedExp: 'Ineligible' })).toBe('⛨ Leader (shared exp inactive)');
    expect(creatureMarkerLabel({ shield: 'Leader' })).toBe('⛨ Leader');
  });
});

describe('nameplate shared-experience shields', () => {
  const shieldIcon = (c: Container) => c.children.find((child) => child.label === 'shield-icon') as Graphics | undefined;

  it('redraws the shield when only the shared state changes', () => {
    const plate = createNameplate('Friend', 100, { shield: 'Member' });
    const plain = shieldIcon(plate.container);
    plate.update('Friend', 100, { shield: 'Member', sharedExp: 'Active' });
    const shared = shieldIcon(plate.container);
    expect(shared).toBeDefined();
    expect(shared).not.toBe(plain);
    plate.update('Friend', 100, { shield: 'Member', sharedExp: undefined });
    expect(shieldIcon(plate.container)).not.toBe(shared);
    plate.destroy();
  });

  it('blinks only the ineligible shield, and stops on change and destroy', () => {
    vi.useFakeTimers();
    const plate = createNameplate('Friend', 100, { shield: 'Member', sharedExp: 'Ineligible' });
    const icon = shieldIcon(plate.container)!;
    expect(icon.visible).toBe(true);
    vi.advanceTimersByTime(500);
    expect(icon.visible).toBe(false);
    vi.advanceTimersByTime(500);
    expect(icon.visible).toBe(true);

    plate.update('Friend', 100, { shield: 'Member', sharedExp: 'Inactive' });
    expect(vi.getTimerCount()).toBe(0);
    const steady = shieldIcon(plate.container)!;
    vi.advanceTimersByTime(1500);
    expect(steady.visible).toBe(true);

    plate.update('Friend', 100, { shield: 'Member', sharedExp: 'Ineligible' });
    expect(vi.getTimerCount()).toBe(1);
    plate.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('shared-experience party action', () => {

  it('is offered only to the leader, and only by a protocol that has it', () => {
    expect(sharedExpAction(protocol.party, 'Leader', undefined)).toEqual([
      { kind: 'sharedExp', label: 'Enable shared experience', enable: true },
    ]);
    expect(sharedExpAction(protocol.party, 'Leader', 'Inactive')).toEqual([
      { kind: 'sharedExp', label: 'Disable shared experience', enable: false },
    ]);
    for (const self of [undefined, 'Member', 'Invited', 'Inviting you'] as Shield[]) {
      expect(sharedExpAction(protocol.party, self, undefined)).toEqual([]);
    }
    expect(sharedExpAction(new GameProtocol76().party, 'Leader', undefined)).toEqual([]);
  });

  it('builds the 0xA8 packet for the chosen state', () => {
    const [enable] = sharedExpAction(protocol.party, 'Leader', undefined);
    expect(bytes(buildPartyPacket(protocol.party, enable))).toEqual([0xa8, 1]);
    const [disable] = sharedExpAction(protocol.party, 'Leader', 'Active');
    expect(bytes(buildPartyPacket(protocol.party, disable))).toEqual([0xa8, 0]);
  });

  it('sits before Leave party in the self actions', () => {
    const host = (party: PartyHost['party'], self: Shield, shared: SharedExp): PartyHost => ({
      party, isPlayerId: () => true, selfShield: () => self, selfSharedExp: () => shared, send: () => true,
    });
    expect(selfPartyActions(host(protocol.party, 'Leader', 'Active')).map((a) => a.label))
      .toEqual(['Disable shared experience', 'Leave party']);
    expect(selfPartyActions(host(protocol.party, 'Member', 'Active')).map((a) => a.label)).toEqual(['Leave party']);
    expect(selfPartyActions(host(new GameProtocol76().party, 'Leader', undefined)).map((a) => a.label)).toEqual(['Leave party']);
  });
});

describe('battle list shared-experience switch', () => {
  const setup = (party: PartyHost['party'], selfShield: Shield, sharedExp?: SharedExp) => {
    const creatures = [
      { id: 1, name: 'me', x: 100, y: 100, z: 7, health: 100, shield: selfShield, sharedExp },
      { id: 0x10000002, name: 'Friend', x: 101, y: 100, z: 7, health: 100, shield: 'Member' as Shield },
    ];
    const world = Object.assign(new GameWorld(protocol), {
      playerCreatureId: 1, playerX: 100, playerY: 100, playerZ: 7,
      getAllCreatures: () => creatures,
      getCreature: (id: number) => creatures.find((c) => c.id === id),
    });
    const sent: number[][] = [];
    const host: PartyHost = {
      party, isPlayerId: protocol.creature.isPlayerId, selfShield: () => selfShield, selfSharedExp: () => sharedExp,
      send: (p) => { sent.push(bytes(p)); return true; },
    };
    const binding = bindBattleList(world, () => null, () => null, document.body, host);
    const button = document.querySelector('.battle-list .shared-exp') as HTMLButtonElement;
    return { binding, sent, button };
  };

  it('8.60 leader: shows the switch for the current state and sends 0xA8', () => {
    const off = setup(protocol.party, 'Leader');
    expect(off.button.style.display).toBe('');
    expect(off.button.textContent).toBe('Enable shared experience');
    off.button.click();
    expect(off.sent).toEqual([[0xa8, 1]]);
    off.binding.destroy();

    const on = setup(protocol.party, 'Leader', 'Active');
    expect(on.button.textContent).toBe('Disable shared experience');
    on.button.click();
    expect(on.sent).toEqual([[0xa8, 0]]);
    on.binding.destroy();
  });

  it('hidden for members and on 7.6', () => {
    const member = setup(protocol.party, 'Member', 'Active');
    expect(member.button.style.display).toBe('none');
    member.binding.destroy();
    const old = setup(new GameProtocol76().party, 'Leader');
    expect(old.button.style.display).toBe('none');
    old.button.click();
    expect(old.sent).toEqual([]);
    old.binding.destroy();
  });
});
