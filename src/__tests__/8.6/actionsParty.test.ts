import { describe, expect, it } from 'vitest';
import { GameProtocol } from '../../lib/net/8.6/GameProtocol';
import type { OutputPacket } from '../../lib/net/common/OutputPacket';

/**
 * Client→server packets main added after the 8.60 protocol: each fixture
 * is the byte layout the TFS 1.8 Downgrade 8.60 reader expects
 * (protocolgame.cpp, parsePacketOnDispatcher switch and parse* bodies).
 * A plain client is not Mehah, so no sequence U32 follows the creature id.
 */
const { party, actions } = new GameProtocol();
const bytes = (p: OutputPacket) => [...p.toUint8Array()];
const id = [0x02, 0x00, 0x00, 0x10]; // 0x10000002 little-endian

describe('8.6 party packets', () => {
  it('Invite 0xA3 + U32 id (:1948, parseInviteToParty :3218)', () =>
    expect(bytes(party.buildInvite(0x10000002))).toEqual([0xa3, ...id]));
  it('Join 0xA4 + U32 leader id (:1952, parseJoinParty :3224)', () =>
    expect(bytes(party.buildJoin(0x10000002))).toEqual([0xa4, ...id]));
  it('Revoke 0xA5 + U32 id (:1956, parseRevokePartyInvite :3230)', () =>
    expect(bytes(party.buildRevokeInvitation(0x10000002))).toEqual([0xa5, ...id]));
  it('Pass leadership 0xA6 + U32 id (:1960, parsePassPartyLeadership :3236)', () =>
    expect(bytes(party.buildPassLeadership(0x10000002))).toEqual([0xa6, ...id]));
  it('Leave 0xA7 has no payload (:1964, playerLeaveParty inline)', () =>
    expect(bytes(party.buildLeave())).toEqual([0xa7]));
});

describe('8.6 follow / rotate / cancel / use-on-creature', () => {
  it('Follow 0xA2 + U32 id (:1944, parseFollow :3070)', () => {
    expect(bytes(actions.buildFollow(0x40000001))).toEqual([0xa2, 0x01, 0x00, 0x00, 0x40]);
    expect(bytes(actions.buildFollow(0))).toEqual([0xa2, 0, 0, 0, 0]);
  });

  it('RotateItem 0x85 + pos + U16 spriteId + U8 stackpos (:1857, parseRotateItem :3155)', () => {
    expect(bytes(actions.buildRotateItem({ x: 0x1234, y: 0x5678, z: 7 }, 1987, 2)))
      .toEqual([0x85, 0x34, 0x12, 0x78, 0x56, 0x07, 0xc3, 0x07, 0x02]);
  });

  it('CancelMove 0xBE has no payload (:1984, playerCancelAttackAndFollow)', () => {
    expect(bytes(actions.buildCancelMove())).toEqual([0xbe]);
  });

  it('UseWithCreature 0x84 + pos + U16 spriteId + U8 stackpos + U32 id (:1854, parseUseWithCreature :2761)', () => {
    expect(bytes(actions.buildUseItemOnCreature({ x: 0xffff, y: 0x40, z: 3 }, 3031, 1, 0x40000123)))
      .toEqual([0x84, 0xff, 0xff, 0x40, 0x00, 0x03, 0xd7, 0x0b, 0x01, 0x23, 0x01, 0x00, 0x40]);
  });
});
