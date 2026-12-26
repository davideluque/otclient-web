import { parseLoginResponse as parse860LoginResponse } from '../../7.6/loginProtocol';
import type { InputPacket } from '../../common/InputPacket';
import type { LoginError, LoginResponse } from '../../common/types';

/** Refuses an account login, for every client version (ProtocolLogin::disconnectClient). 8.60 uses 0x0A. */
const LOGIN_ERROR = 0x0b;

export function parseLoginResponse(packet: InputPacket): LoginResponse | LoginError {
  if (packet.bytesLeft === 0 || packet.peekU8() !== LOGIN_ERROR) return parse860LoginResponse(packet);
  packet.skip(1);
  return { message: packet.getString() };
}
