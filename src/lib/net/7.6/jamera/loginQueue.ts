import type { InputPacket } from '../../common/InputPacket';
import type { LoginQueue } from '../../common/types';
import { JameraServerOp } from './opcodes';

/** Jamera Protocol76::login sends the queue on the game socket, then closes it. */
export function readQueue(packet: InputPacket): LoginQueue | null {
  if (packet.peekU8() !== JameraServerOp.LoginQueue) return null;
  packet.skip(1);
  return { message: packet.getString(), seconds: packet.getU8() };
}
