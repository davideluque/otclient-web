import { OutputPacket } from '../common/OutputPacket';
import { ClientOp } from './opcodes';

/**
 * 7.6 party packets, layouts verified against the server's
 * parseInviteToParty .. parseLeaveParty (protocol76.cpp):
 *   Invite 0xA3, Join 0xA4, Revoke 0xA5, PassLeadership 0xA6: U32 creature id
 *   Leave  0xA7: no payload
 * Join carries the id of the player who invited us (the party leader).
 */
function withId(op: number, id: number): OutputPacket {
  const out = new OutputPacket();
  out.addU8(op);
  out.addU32(id);
  return out;
}

export const buildInvitePacket = (playerId: number): OutputPacket => withId(ClientOp.InviteToParty, playerId);
export const buildJoinPacket = (leaderId: number): OutputPacket => withId(ClientOp.JoinParty, leaderId);
export const buildRevokeInvitationPacket = (playerId: number): OutputPacket => withId(ClientOp.RevokePartyInvitation, playerId);
export const buildPassLeadershipPacket = (playerId: number): OutputPacket => withId(ClientOp.PassPartyLeadership, playerId);

export function buildLeavePacket(): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.LeaveParty);
  return out;
}
