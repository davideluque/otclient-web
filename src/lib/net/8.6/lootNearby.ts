import type { InputPacket } from '../common/InputPacket';
import { OutputPacket } from '../common/OutputPacket';
import { choices, readChoices } from './discover';
import { ClientOp, ServerOp } from './opcodes';

export const lootNearby = {
  opcode: ServerOp.Extended,
  buildQuery: () => choices('get'),
  parseReply(packet: InputPacket, also?: (text: string) => void): boolean {
    const text = readChoices(packet);
    if (text !== undefined) also?.(text);
    return text === 'can loot-nearby';
  },
  buildLoot(): OutputPacket {
    const out = new OutputPacket();
    out.addU8(ClientOp.Loot);
    out.addU8(2);
    return out;
  },
};
