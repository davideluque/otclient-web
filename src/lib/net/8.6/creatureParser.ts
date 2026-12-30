import type { InputPacket } from '../common/InputPacket';
import type {
  CreatureMarkerUpdate,
  CreatureMarkers,
  CreatureOutfitEvent,
  MapCreature,
} from '../common/types';

/**
 * Tibia 8.60 creature reads, verified against TFS 1.8 Downgrade 8.60
 * (protocolgame.cpp) for a plain (non-OTC) client.
 */

/** The 8.60 outfit (AddOutfit :7256-7273). */
export interface Outfit860 {
  lookType: number;
  head: number;
  body: number;
  legs: number;
  feet: number;
  addons: number;
  mount: number;
  /** Item client id when lookType is 0 (the creature looks like an item). */
  lookTypeEx?: number;
}

/**
 * AddOutfit: `U16 lookType`; then `U8 head, body, legs, feet, addons` when
 * lookType != 0, else `U16 lookTypeEx` (an item client id, addItemId);
 * then `U16 mount`, which the server writes for every version but
 * 861 (`isOTC || getVersion() != 861`).
 */
export function readOutfit(packet: InputPacket): Outfit860 {
  const lookType = packet.getU16();
  let head = 0, body = 0, legs = 0, feet = 0, addons = 0;
  let lookTypeEx: number | undefined;
  if (lookType !== 0) {
    head = packet.getU8();
    body = packet.getU8();
    legs = packet.getU8();
    feet = packet.getU8();
    addons = packet.getU8();
  } else {
    lookTypeEx = packet.getU16();
  }
  const mount = packet.getU16();
  return { lookType, head, body, legs, feet, addons, mount, ...(lookTypeEx && { lookTypeEx }) };
}

// Skulls_t (const.h:652-660).
const skulls = [undefined, 'Yellow', 'Green', 'White', 'Red', 'Black'] as const;
// PartyShields_t (const.h:662-675). Codes 5-10 keep the member/leader role
// and add the shared-experience state Player::getPartyShield (player.cpp:7134)
// picks: *_SHAREDEXP when it works, *_NOSHAREDEXP when it is on but not
// working, *_NOSHAREDEXP_BLINK when that member is one reason it is not.
type PartyShield = Pick<CreatureMarkers, 'shield' | 'sharedExp'>;
const shields: readonly PartyShield[] = [
  {},
  { shield: 'Inviting you' },
  { shield: 'Invited' },
  { shield: 'Member' },
  { shield: 'Leader' },
  { shield: 'Member', sharedExp: 'Active' },
  { shield: 'Leader', sharedExp: 'Active' },
  { shield: 'Member', sharedExp: 'Ineligible' },
  { shield: 'Leader', sharedExp: 'Ineligible' },
  { shield: 'Member', sharedExp: 'Inactive' },
  { shield: 'Leader', sharedExp: 'Inactive' },
  { shield: 'Another party' }, // Newer than 8.60; Canary sends it all the same.
];
export const skullAt = (code: number): CreatureMarkers['skull'] => skulls[code];
/**
 * Both keys are always present so a marker update (Object.assign) clears a
 * stale shared-experience state when the shield drops back to a plain one.
 */
export function partyShieldAt(code: number): { shield: CreatureMarkers['shield']; sharedExp: CreatureMarkers['sharedExp'] } {
  const { shield, sharedExp } = shields[code] ?? {};
  return { shield, sharedExp };
}

/** GUILDEMBLEM_ALLY and GUILDEMBLEM_MEMBER. Which of them means the player's own guild depends on the server and on a guild war. */
const OWN_GUILD: readonly number[] = [1, 4];

/** 0x90 sendCreatureSkull (:3561): `U32 id, U8 skull`. */
export function parseSkull(packet: InputPacket): CreatureMarkerUpdate {
  return { creatureId: packet.getU32(), markers: { skull: skullAt(packet.getU8()) } };
}

/** 0x91 sendCreatureShield (:3538): `U32 id, U8 shield`. */
export function parseShield(packet: InputPacket): CreatureMarkerUpdate {
  return { creatureId: packet.getU32(), markers: partyShieldAt(packet.getU8()) };
}

/** The creature reads, around the outfit layout of the server. */
export function createCreatureReaders(readOutfit: (packet: InputPacket) => Outfit860) {
  /**
   * One creature block after its 0x61/0x62 marker (AddCreature :7035-7137).
   *
   * - known (0x62): `U32 id`; unknown (0x61, `isNew`): `U32 removeId, U32 id,
   *   String name`
   * - `U8 health%, U8 direction`, outfit (readOutfit, mount included)
   * - `U8 light level, U8 light color, U16 step speed`
   * - `U8 skull, U8 party shield`
   * - unknown form only: `U8 guild emblem`
   * - `U8 passable`: 0 = the viewer may walk through, 1 = blocking (:7133)
   *
   * No creature icons (Astra only) and no NPC speech bubble (OTC only).
   */
  function parseCreature(packet: InputPacket, isNew: boolean): MapCreature {
    let id: number;
    let name = '';
    let forgottenId: number | undefined;
    if (isNew) {
      forgottenId = packet.getU32() || undefined;
      id = packet.getU32();
      name = packet.getString();
    } else {
      id = packet.getU32();
    }

    const health = packet.getU8();
    const direction = packet.getU8();
    const outfit = readOutfit(packet);
    const lightLevel = packet.getU8();
    const lightColor = packet.getU8();
    const speed = packet.getU16();
    const skull = skullAt(packet.getU8());
    const { shield, sharedExp } = partyShieldAt(packet.getU8());
    // A known creature comes without its emblem: it stays as it was.
    const emblem = isNew ? packet.getU8() : undefined;
    const walkthrough = packet.getU8() === 0;

    return {
      id,
      name,
      ...(forgottenId && { forgottenId }),
      skull,
      shield,
      ...(sharedExp && { sharedExp }),
      ...(emblem !== undefined && { guildmate: OWN_GUILD.includes(emblem) }),
      health,
      direction,
      outfit,
      lightLevel,
      lightColor,
      speed,
      walkthrough,
    };
  }

  /** 0x8E sendCreatureOutfit (:3269-3280): `U32 id`, then the outfit. */
  function parseCreatureOutfit(packet: InputPacket): CreatureOutfitEvent {
    const creatureId = packet.getU32();
    return { type: 'outfit', creatureId, ...readOutfit(packet) };
  }

  return { parseCreature, parseCreatureOutfit };
}

export const { parseCreature, parseCreatureOutfit } = createCreatureReaders(readOutfit);
