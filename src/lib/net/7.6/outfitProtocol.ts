import type { OutfitWindow, PlayerOutfit } from '../common/types';
import type { InputPacket } from '../common/InputPacket';
import { OutputPacket } from '../common/OutputPacket';
import { ClientOp } from './opcodes';

// Protocol76::sendOutfitWindow sends AddCreatureOutfit followed by two inclusive lookType bounds.
export function parseOutfitWindow(p: InputPacket): OutfitWindow {
  const lookType = p.getU8();
  const current = {lookType,head:0,body:0,legs:0,feet:0};
  if (lookType) {
    current.head = p.getU8(); current.body = p.getU8();
    current.legs = p.getU8(); current.feet = p.getU8();
  } else p.getU16(); // Item appearance
  const first = p.getU8();
  const last = p.getU8();
  // Jamera offers [160,160] for PLAYERSEX_OLDMALE, but parseSetOutfit
  // passes a zero-initialised outfit to the game for that character type.
  return { current, first, last, canApply: first !== 160 || last !== 160 };
}

export function buildOutfitRequest() {
  const out = new OutputPacket();
  out.addU8(ClientOp.RequestOutfit);
  return out;
}

export function buildSetOutfit(choice: PlayerOutfit) {
  const out = new OutputPacket();
  out.addU8(ClientOp.SetOutfit);
  for (const byte of [choice.lookType,choice.head,choice.body,choice.legs,choice.feet]) out.addU8(byte);
  return out;
}

