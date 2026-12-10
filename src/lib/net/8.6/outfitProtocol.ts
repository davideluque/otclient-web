import type { InputPacket } from '../common/InputPacket';
import { OutputPacket } from '../common/OutputPacket';
import type { OutfitWindow, PlayerOutfit } from '../common/types';
import { ClientOp } from './opcodes';
import { readOutfit } from './creatureParser';

/**
 * 0xC8 sendOutfitWindow (:5750-5884), plain client: the current outfit
 * (AddOutfit, mount included), `U16 n`, n × (`U16 lookType, String name,
 * U8 addons`), `U8 m`, m × (`U16 mountClientId, String name`).
 *
 * OutfitWindow models a contiguous lookType range (7.6); 8.60 sends a list
 * of owned outfits. Until the window can show a list, the range spans the
 * smallest to largest offered lookType, which may include gaps the server
 * refuses.
 */
export function parseOutfitWindow(p: InputPacket): OutfitWindow {
  const current = readOutfit(p);
  const count = p.getU16();
  let first = 0;
  let last = 0;
  for (let i = 0; i < count; i++) {
    const lookType = p.getU16();
    p.getString(); // name
    p.getU8(); // addons
    first = i === 0 ? lookType : Math.min(first, lookType);
    last = i === 0 ? lookType : Math.max(last, lookType);
  }
  const mounts = p.getU8();
  for (let i = 0; i < mounts; i++) {
    p.getU16();
    p.getString();
  }
  return { current, first, last, canApply: count > 0 };
}

export function buildOutfitRequest(): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.RequestOutfit);
  return out;
}

/**
 * 0xD3 parseSetOutfit (:2592-2624): `U16 lookType, U8 head, body, legs,
 * feet, addons, U16 mount` (the mount is read for every version but 861).
 */
export function buildSetOutfit(choice: PlayerOutfit): OutputPacket {
  const out = new OutputPacket();
  out.addU8(ClientOp.SetOutfit);
  out.addU16(choice.lookType);
  out.addU8(choice.head);
  out.addU8(choice.body);
  out.addU8(choice.legs);
  out.addU8(choice.feet);
  out.addU8(choice.addons ?? 0);
  out.addU16(choice.mount ?? 0);
  return out;
}
