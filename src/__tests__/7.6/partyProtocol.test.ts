import { describe, expect, it } from 'vitest';
import { GameProtocol } from '../../lib/net/7.6/GameProtocol';

// Layouts from protocol76.cpp parseInviteToParty/JoinParty/RevokePartyInvitation/
// PassPartyLeadership (U32 creature id) and parseLeaveParty (no payload).
describe('party packets', () => {
  const { party, creature } = new GameProtocol();
  const id = [0x02, 0x00, 0x00, 0x10]; // 0x10000002 little-endian

  it('Invite 0xA3', () => expect([...party.buildInvite(0x10000002).toUint8Array()]).toEqual([0xa3, ...id]));
  it('Join 0xA4', () => expect([...party.buildJoin(0x10000002).toUint8Array()]).toEqual([0xa4, ...id]));
  it('Revoke 0xA5', () => expect([...party.buildRevokeInvitation(0x10000002).toUint8Array()]).toEqual([0xa5, ...id]));
  it('Pass leadership 0xA6', () => expect([...party.buildPassLeadership(0x10000002).toUint8Array()]).toEqual([0xa6, ...id]));
  it('Leave 0xA7 has no payload', () => expect([...party.buildLeave().toUint8Array()]).toEqual([0xa7]));

  it('recognises player ids only (monsters 0x4..., NPCs 0x8...)', () => {
    expect(creature.isPlayerId(0x10000002)).toBe(true);
    expect(creature.isPlayerId(0x40000001)).toBe(false);
    expect(creature.isPlayerId(0x80000001)).toBe(false);
  });
});
