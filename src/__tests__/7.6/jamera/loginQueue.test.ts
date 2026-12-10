import { expect, it } from 'vitest';
import { JameraGameProtocol as GameProtocol } from '../../../lib/net/7.6/jamera/JameraGameProtocol';
import { InputPacket } from '../../../lib/net/common/InputPacket';

it('recognises only the game-login queue response and consumes the string and U8 wait', () => {
  const { login } = new GameProtocol();
  const queued = new InputPacket(Uint8Array.of(0x16, 3, 0, 65, 98, 99, 180).buffer);
  expect(login.readQueue(queued)).toEqual({ message: 'Abc', seconds: 180 });
  expect(queued.bytesLeft).toBe(0);
  const accepted = new InputPacket(Uint8Array.of(0x0a, 1, 2).buffer);
  expect(login.readQueue(accepted)).toBeNull();
  expect(accepted.position).toBe(0);
});
