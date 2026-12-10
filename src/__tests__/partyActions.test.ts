import { describe, expect, it } from 'vitest';
import { buildPartyPacket, inParty, leavePartyAction, partyActionsFor } from '../lib/partyActions';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import type { CreatureMarkers } from '../lib/net/common/types';

type Shield = CreatureMarkers['shield'];
const kinds = (target: Shield, self: Shield, player = true) =>
  partyActionsFor({ id: 0x10000002, shield: target }, self, player).map((a) => a.kind);

describe('partyActionsFor', () => {
  it('no shield: invite (alone or as leader), not as a plain member', () => {
    expect(kinds(undefined, undefined)).toEqual(['invite']);
    expect(kinds(undefined, 'Leader')).toEqual(['invite']);
    expect(kinds(undefined, 'Member')).toEqual([]);
  });
  it('they invited you: join', () => expect(kinds('Inviting you', undefined)).toEqual(['join']));
  it('you invited them: revoke', () => expect(kinds('Invited', 'Leader')).toEqual(['revoke']));
  it('leader sees a member: pass leadership', () => expect(kinds('Member', 'Leader')).toEqual(['pass']));
  it('non-leaders cannot pass leadership', () => {
    expect(kinds('Member', 'Member')).toEqual([]);
    expect(kinds('Leader', 'Member')).toEqual([]);
  });
  it('monsters and NPCs get nothing', () => {
    for (const s of [undefined, 'Inviting you', 'Invited', 'Member', 'Leader'] as Shield[]) expect(kinds(s, 'Leader', false)).toEqual([]);
  });
  it('leave only while in a party', () => {
    expect(leavePartyAction(undefined)).toEqual([]);
    expect(leavePartyAction('Member').map((a) => a.kind)).toEqual(['leave']);
    expect(inParty('Leader')).toBe(true);
    expect(inParty('Invited')).toBe(false);
  });
  it('maps each action to its opcode with the target id', () => {
    const { party } = new GameProtocol();
    const bytes = (a: ReturnType<typeof partyActionsFor>[number]) => [...buildPartyPacket(party, a).toUint8Array()];
    expect(bytes(partyActionsFor({ id: 5, shield: undefined }, undefined, true)[0])).toEqual([0xa3, 5, 0, 0, 0]);
    expect(bytes(partyActionsFor({ id: 5, shield: 'Inviting you' }, undefined, true)[0])).toEqual([0xa4, 5, 0, 0, 0]);
    expect(bytes(partyActionsFor({ id: 5, shield: 'Invited' }, 'Leader', true)[0])).toEqual([0xa5, 5, 0, 0, 0]);
    expect(bytes(partyActionsFor({ id: 5, shield: 'Member' }, 'Leader', true)[0])).toEqual([0xa6, 5, 0, 0, 0]);
    expect(bytes(leavePartyAction('Member')[0])).toEqual([0xa7]);
  });
});
