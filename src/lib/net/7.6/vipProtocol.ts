import type { InputPacket } from '../common/InputPacket';
import type { VipLoginEvent, VipLogoutEvent, VipStateEvent } from '../common/types';

/** 7.6 VIP list packets: 0xD2 state (U32 guid, name, U8 online), 0xD3/0xD4 (U32 guid). */

export function parseVipState(packet: InputPacket): VipStateEvent {
  const guid = packet.getU32();
  const name = packet.getString();
  const online = packet.getU8() === 1;
  return { guid, name, online };
}

export function parseVipLogin(packet: InputPacket): VipLoginEvent {
  return { guid: packet.getU32() };
}

export function parseVipLogout(packet: InputPacket): VipLogoutEvent {
  return { guid: packet.getU32() };
}
