import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatAttr, type DatFile } from '../../lib/dat';
import { resetItemWireFlags, setItemWireFlags } from '../../lib/net/common/itemFlags';
import { InputPacket } from '../../lib/net/common/InputPacket';
import { OutputPacket } from '../../lib/net/common/OutputPacket';
import { GameProtocol } from '../../lib/net/7.6/GameProtocol';

const protocol = new GameProtocol();

// Item parsing needs the .dat-derived count-byte flags: 2148 is stackable.
beforeAll(() => setItemWireFlags({
  items: [{ id: 2148, attrs: new Map([[DatAttr.Stackable, true]]) }],
} as unknown as DatFile));
afterAll(() => resetItemWireFlags());
const read = (out: OutputPacket): InputPacket => new InputPacket(out.toArrayBuffer());

describe('7.6 binding parsers', () => {
  it('parses text messages (U8 class + string)', () => {
    const out = new OutputPacket();
    out.addU8(0x17);
    out.addString('There is no way.');
    expect(protocol.chat.parseTextMessage(read(out))).toEqual({ messageClass: 'statusSmall', text: 'There is no way.' });
  });

  it('parses icons as a single U8 bitmask', () => {
    const out = new OutputPacket();
    out.addU8(0x81);
    const p = read(out);
    expect(protocol.player.parseIcons(p)).toBe(0x81);
    expect(p.position).toBe(1);
  });

  it('parses VIP state, login and logout', () => {
    const state = new OutputPacket();
    state.addU32(77);
    state.addString('Gurz');
    state.addU8(1);
    expect(protocol.vip.parseState(read(state))).toEqual({ guid: 77, name: 'Gurz', online: true });

    const off = new OutputPacket();
    off.addU32(5);
    off.addString('Bob');
    off.addU8(0);
    expect(protocol.vip.parseState(read(off)).online).toBe(false);

    const guid = new OutputPacket();
    guid.addU32(0x01020304);
    expect(protocol.vip.parseLogin(read(guid))).toEqual({ guid: 0x01020304 });
    expect(protocol.vip.parseLogout(read(guid))).toEqual({ guid: 0x01020304 });
  });

  it('parses text and house windows', () => {
    const out = new OutputPacket();
    out.addU32(9);
    out.addU16(1950);
    out.addU16(255);
    out.addString('hello');
    out.addString('Author');
    expect(protocol.textWindows.parseTextWindow(read(out))).toEqual({
      windowId: 9, itemId: 1950, maxLength: 255, text: 'hello', writer: 'Author',
    });

    const house = new OutputPacket();
    house.addU8(3);
    house.addU32(11);
    house.addString('guest list');
    expect(protocol.textWindows.parseHouseWindow(read(house))).toEqual({ listId: 3, windowId: 11, text: 'guest list' });
  });

  it('parses inventory set and clear slots', () => {
    const set = new OutputPacket();
    set.addU8(6);
    set.addU16(2120); // rope: no count byte
    expect(protocol.inventory.parseSet(read(set))).toEqual({ slot: 6, item: { id: 2120 } });

    const clear = new OutputPacket();
    clear.addU8(4);
    expect(protocol.inventory.parseClear(read(clear))).toEqual({ slot: 4 });
  });

  it('parses a trade offer item list', () => {
    const out = new OutputPacket();
    out.addString('Seller');
    out.addU8(2);
    out.addU16(2120);
    out.addU16(2148); // gold coin: stackable, count byte follows
    out.addU8(25);
    const p = read(out);
    expect(protocol.trade.parseOffer(p)).toEqual({
      name: 'Seller',
      items: [{ id: 2120 }, { id: 2148, count: 25 }],
    });
  });
});
