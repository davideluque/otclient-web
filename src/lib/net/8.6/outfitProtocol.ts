import type { InputPacket } from '../common/InputPacket';
import { OutputPacket } from '../common/OutputPacket';
import type { OutfitWindow, PlayerOutfit } from '../common/types';
import { ClientOp } from './opcodes';
import { readOutfit } from './creatureParser';

/**
 * 0xC8 sendOutfitWindow (:5750-5884), plain client: the current outfit
 * (AddOutfit, mount included), `U16 n`, n × (`U16 lookType, String name,
 * U8 addons`), `U8 m`, m × (`U16 mountClientId, String name`).
 * The mounts are read past: the outfit window does not change the mount.
 */
export function parseOutfitWindow(p: InputPacket): OutfitWindow {
  const current = readOutfit(p);
  const count = p.getU16();
  const choices = [];
  for (let i = 0; i < count; i++) choices.push({ lookType: p.getU16(), name: p.getString(), addons: p.getU8() });
  const mounts = p.getU8();
  for (let i = 0; i < mounts; i++) {
    p.getU16();
    p.getString();
  }
  return { current, choices, canApply: count > 0 };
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
