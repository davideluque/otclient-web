import { expect, it } from 'vitest';
import { InputPacket } from '../../lib/net/common/InputPacket';
import { buildOutfitRequest, buildSetOutfit, parseOutfitWindow } from '../../lib/net/7.6/outfitProtocol';

it('encodes request and set exactly as the Jamera server reads them', () => {
  expect([...buildOutfitRequest().toUint8Array()]).toEqual([0xd2]);
  expect([...buildSetOutfit({lookType:129,head:1,body:2,legs:3,feet:4}).toUint8Array()])
    .toEqual([0xd3,129,1,2,3,4]);
});
it.each([
  [[128,1,2,3,4,128,134],128,1],
  [[0,0x34,0x12,128,134],0,0],
] as const)('consumes outfit and offered range, leaving the next opcode', (bytes,lookType,head) => {
  const p = new InputPacket(Uint8Array.from([...bytes,0xaa]).buffer);
  const choice = parseOutfitWindow(p);
  expect(choice).toMatchObject({current:{lookType,head},canApply:true});
  expect(choice.choices.map(c => c.name)).toEqual(['Citizen','Hunter','Mage','Knight','Nobleman','Summoner','Warrior']);
  expect(choice.choices.map(c => c.lookType)).toEqual([128,129,130,131,132,133,134]);
  expect(p.getU8()).toBe(0xaa);
});


it('marks the legacy style offered to old male characters as read-only', () => {
  const bytes = Uint8Array.from([160, 1, 2, 3, 4, 160, 160]);
  expect(parseOutfitWindow(new InputPacket(bytes.buffer)).canApply).toBe(false);
});

it('numbers the outfits it has no name for', () => {
  const p = new InputPacket(Uint8Array.from([142,1,2,3,4,142,144]).buffer);
  expect(parseOutfitWindow(p).choices.map(c => c.name)).toEqual(['Warrior','Outfit 2','Outfit 3']);
});
