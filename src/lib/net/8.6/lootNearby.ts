import type { InputPacket } from '../common/InputPacket';
import { OutputPacket } from '../common/OutputPacket';
import { ClientOp, ServerOp } from './opcodes';

const CHANNEL = 70;
const CAPABILITY = 'can loot-nearby';

export const lootNearby = {
  opcode: ServerOp.Extended,
  buildQuery(): OutputPacket {
    const out = new OutputPacket();
    out.addU8(ClientOp.Extended);
    out.addU8(CHANNEL);
    out.addString('get');
    return out;
  },
  parseReply(packet: InputPacket): boolean {
    const channel = packet.getU8(), length = packet.getU16();
    if (channel !== CHANNEL || length !== CAPABILITY.length) {
      packet.skip(length);
      return false;
    }
    return String.fromCharCode(...packet.getBytes(length)) === CAPABILITY;
  },
  buildLoot(): OutputPacket {
    const out = new OutputPacket();
    out.addU8(ClientOp.Loot);
    out.addU8(2);
    return out;
  },
};
