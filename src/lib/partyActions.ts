import type { ActionSheetAction } from './actionSheet';
import type { CreatureMarkers, PartyProtocol } from './net/common/types';

export type PartyActionKind = 'invite' | 'join' | 'revoke' | 'pass' | 'leave';

export interface PartyAction {
  kind: PartyActionKind;
  label: string;
  /** The other player's creature id; absent for Leave. */
  creatureId?: number;
}

type Shield = CreatureMarkers['shield'];

/**
 * Which party actions the real client offers for `target`, from the shield
 * the server shows us for them (Player::getPartyShield, our viewpoint) and
 * the shield on our own character. Only other players qualify.
 */
export function partyActionsFor(
  target: { id: number; shield?: Shield },
  selfShield: Shield,
  isPlayer: boolean,
): PartyAction[] {
  if (!isPlayer) return [];
  const id = target.id;
  switch (target.shield) {
    case 'Inviting you': return [{ kind: 'join', label: 'Join party', creatureId: id }];
    case 'Invited': return [{ kind: 'revoke', label: 'Revoke invitation', creatureId: id }];
    case 'Member':
    case 'Leader':
      return selfShield === 'Leader' && target.shield === 'Member'
        ? [{ kind: 'pass', label: 'Pass leadership', creatureId: id }] : [];
    default:
      // Members cannot invite; only a leader or someone without a party can.
      return selfShield === 'Member' ? [] : [{ kind: 'invite', label: 'Invite to party', creatureId: id }];
  }
}

export const inParty = (selfShield: Shield): boolean => selfShield === 'Member' || selfShield === 'Leader';

export function leavePartyAction(selfShield: Shield): PartyAction[] {
  return inParty(selfShield) ? [{ kind: 'leave', label: 'Leave party' }] : [];
}

export function buildPartyPacket(party: PartyProtocol, action: PartyAction) {
  const id = action.creatureId ?? 0;
  switch (action.kind) {
    case 'invite': return party.buildInvite(id);
    case 'join': return party.buildJoin(id);
    case 'revoke': return party.buildRevokeInvitation(id);
    case 'pass': return party.buildPassLeadership(id);
    case 'leave': return party.buildLeave();
  }
}

/** What the UI needs to offer and send party actions. */
export interface PartyHost {
  readonly party: PartyProtocol;
  isPlayerId(id: number): boolean;
  selfShield(): Shield;
  send(packet: { toUint8Array(): Uint8Array }): boolean;
}

export function partySheetActions(host: PartyHost, actions: PartyAction[]): ActionSheetAction[] {
  return actions.map((action) => ({
    label: action.label,
    onSelect: () => { host.send(buildPartyPacket(host.party, action)); },
  }));
}
