import type { InputPacket } from '../../common/InputPacket';
import type { OutfitWindow } from '../../common/types';
import { readOutfit } from './creatureParser';

/** 0xC8: the current outfit, a U8 count of outfits, a U8 count of mounts. The outfit screen leaves the mount alone. */
export function parseOutfitWindow(packet: InputPacket): OutfitWindow {
  const current = readOutfit(packet);
  const choices = [];
  for (let left = packet.getU8(); left > 0; left--) {
    choices.push({ lookType: packet.getU16(), name: packet.getString(), addons: packet.getU8() });
  }
  for (let left = packet.getU8(); left > 0; left--) {
    packet.getU16();
    packet.getString();
  }
  return { current, choices, canApply: choices.length > 0 };
}
