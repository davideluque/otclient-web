import type { InputPacket } from '../../common/InputPacket';
import { createCreatureReaders, type Outfit860 } from '../creatureParser';

/** Look type, then the item it looks like, or colours and addons. Canary sends no mount to an 8.60 client. */
export function readOutfit(packet: InputPacket): Outfit860 {
  const lookType = packet.getU16();
  if (lookType === 0) {
    const lookTypeEx = packet.getU16();
    return { lookType, head: 0, body: 0, legs: 0, feet: 0, addons: 0, mount: 0, ...(lookTypeEx && { lookTypeEx }) };
  }
  return {
    lookType,
    head: packet.getU8(),
    body: packet.getU8(),
    legs: packet.getU8(),
    feet: packet.getU8(),
    addons: packet.getU8(),
    mount: 0,
  };
}

export const { parseCreature, parseCreatureOutfit } = createCreatureReaders(readOutfit);
