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
  expect(choice).toMatchObject({current:{lookType,head},first:128,last:134,canApply:true});
  expect(p.getU8()).toBe(0xaa);
});


it('marks the legacy style offered to old male characters as read-only', () => {
  const bytes = Uint8Array.from([160, 1, 2, 3, 4, 160, 160]);
  expect(parseOutfitWindow(new InputPacket(bytes.buffer)).canApply).toBe(false);
});
