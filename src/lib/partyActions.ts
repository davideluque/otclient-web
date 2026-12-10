import type { ActionSheetAction } from './actionSheet';
import type { CreatureMarkers, PartyProtocol } from './net/common/types';

export type PartyActionKind = 'invite' | 'join' | 'revoke' | 'pass' | 'leave' | 'sharedExp';

export interface PartyAction {
  kind: PartyActionKind;
  label: string;
  /** The other player's creature id; absent for Leave and shared experience. */
  creatureId?: number;
  /** For 'sharedExp': the state to switch to. */
  enable?: boolean;
}

type Shield = CreatureMarkers['shield'];
type SharedExp = CreatureMarkers['sharedExp'];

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

/**
 * The leader's shared-experience switch, offered only by protocols that
 * have one (8.x). The leader's own shield carries a shared-experience state
 * exactly while it is switched on (Player::getPartyShield).
 */
export function sharedExpAction(party: PartyProtocol, selfShield: Shield, selfSharedExp: SharedExp): PartyAction[] {
  if (!party.buildSetSharedExperience || selfShield !== 'Leader') return [];
  return selfSharedExp
    ? [{ kind: 'sharedExp', label: 'Disable shared experience', enable: false }]
    : [{ kind: 'sharedExp', label: 'Enable shared experience', enable: true }];
}

/** Actions about our own party membership: the shared-exp switch and Leave. */
export function selfPartyActions(host: PartyHost): PartyAction[] {
  const selfShield = host.selfShield();
  return [...sharedExpAction(host.party, selfShield, host.selfSharedExp?.()), ...leavePartyAction(selfShield)];
}

export function buildPartyPacket(party: PartyProtocol, action: PartyAction) {
  const id = action.creatureId ?? 0;
  switch (action.kind) {
    case 'invite': return party.buildInvite(id);
    case 'join': return party.buildJoin(id);
    case 'revoke': return party.buildRevokeInvitation(id);
    case 'pass': return party.buildPassLeadership(id);
    case 'leave': return party.buildLeave();
    case 'sharedExp': {
      // sharedExpAction only offers this where the builder exists.
      if (!party.buildSetSharedExperience) throw new Error('shared experience is not supported by this protocol');
      return party.buildSetSharedExperience(action.enable ?? false);
    }
  }
}

/** What the UI needs to offer and send party actions. */
export interface PartyHost {
  readonly party: PartyProtocol;
  isPlayerId(id: number): boolean;
  selfShield(): Shield;
  /** Our own shield's shared-experience state (8.x); absent means off. */
  selfSharedExp?(): SharedExp;
  send(packet: { toUint8Array(): Uint8Array }): boolean;
}

export function partySheetActions(host: PartyHost, actions: PartyAction[]): ActionSheetAction[] {
  return actions.map((action) => ({
    label: action.label,
    onSelect: () => { host.send(buildPartyPacket(host.party, action)); },
  }));
}
