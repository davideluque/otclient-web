import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatAttr, type DatFile } from '../../lib/dat';
import { resetItemWireFlags, setItemWireFlags } from '../../lib/net/common/itemFlags';
import { InputPacket } from '../../lib/net/common/InputPacket';
import { OutputPacket } from '../../lib/net/common/OutputPacket';
import { GameProtocol } from '../../lib/net/7.6/GameProtocol';

const protocol = new GameProtocol();
const read = (out: OutputPacket): InputPacket => new InputPacket(out.toArrayBuffer());

beforeAll(() => setItemWireFlags({
  items: [{ id: 2148, attrs: new Map([[DatAttr.Stackable, true]]) }],
} as unknown as DatFile));
afterAll(() => resetItemWireFlags());

function creatureKnown(out: OutputPacket, id: number): void {
  out.addU16(0x62);
  out.addU32(id);
  out.addU8(100); // health
  out.addU8(2); // direction
  out.addU8(128); // lookType
  out.addU8(1); out.addU8(2); out.addU8(3); out.addU8(4);
  out.addU8(0); out.addU8(215); // light
  out.addU16(220); // speed
  out.addU8(0); out.addU8(0); // skull, shield
}

describe('7.6 world read parsers', () => {
  it('parses a tile-add item', () => {
    const out = new OutputPacket();
    out.addU16(2148);
    out.addU8(5);
    const p = read(out);
    expect(protocol.map.parseTileAdd(p)).toEqual({ thing: { kind: 'item', item: expect.objectContaining({ id: 2148, count: 5 }) } });
    expect(p.bytesLeft).toBe(0);
  });

  it('parses a tile-add known-creature marker', () => {
    const out = new OutputPacket();
    creatureKnown(out, 0x40000001);
    const p = read(out);
    const { thing } = protocol.map.parseTileAdd(p);
    expect(thing.kind).toBe('creature');
    if (thing.kind === 'creature') expect(thing.creature.id).toBe(0x40000001);
    expect(p.bytesLeft).toBe(0);
  });

  it('parses a tile-add unknown-creature marker (0x61, with name)', () => {
    const out = new OutputPacket();
    out.addU16(0x61);
    out.addU32(0); out.addU32(77); out.addString('Rat');
    out.addU8(50); out.addU8(1); out.addU8(21); out.addU8(1); out.addU8(2); out.addU8(3); out.addU8(4);
    out.addU8(0); out.addU8(215); out.addU16(100); out.addU8(0); out.addU8(0);
    const { thing } = protocol.map.parseTileAdd(read(out));
    expect(thing.kind).toBe('creature');
    if (thing.kind === 'creature') expect(thing.creature).toMatchObject({ id: 77, name: 'Rat', health: 50 });
  });

  it('parses a tile-transform item with its stack position', () => {
    const out = new OutputPacket();
    out.addU8(3);
    out.addU16(2148);
    out.addU8(9);
    const r = protocol.map.parseTileTransform(read(out));
    expect(r.stackPos).toBe(3);
    expect(r.change).toEqual({ kind: 'item', item: expect.objectContaining({ id: 2148, count: 9 }) });
  });

  it('parses a tile-transform 0x63 creature turn', () => {
    const out = new OutputPacket();
    out.addU8(1);
    out.addU16(0x63);
    out.addU32(1234);
    out.addU8(3);
    const p = read(out);
    expect(protocol.map.parseTileTransform(p)).toEqual({
      stackPos: 1,
      change: { kind: 'turn', creatureId: 1234, direction: 3 },
    });
    expect(p.bytesLeft).toBe(0);
  });

  it('parses a tile-replace empty marker as null', () => {
    const out = new OutputPacket();
    out.addU16(0xff00);
    const p = read(out);
    expect(protocol.map.parseTileReplace(p, { x: 1, y: 2, z: 7 })).toBeNull();
    expect(p.bytesLeft).toBe(0);
  });

  it('parses a tile-replace full tile', () => {
    const out = new OutputPacket();
    out.addU16(2148); out.addU8(2);
    out.addU16(0xff00);
    const tile = protocol.map.parseTileReplace(read(out), { x: 1, y: 2, z: 7 });
    expect(tile).toMatchObject({ x: 1, y: 2, z: 7 });
    expect(tile?.items).toHaveLength(1);
    expect(tile?.things).toHaveLength(1);
  });

  it('parses world light', () => {
    const out = new OutputPacket();
    out.addU8(250); out.addU8(0xd7);
    expect(protocol.map.parseWorldLight(read(out))).toEqual({ level: 250, color: 0xd7 });
  });

  it('parses cancel-walk direction', () => {
    const out = new OutputPacket();
    out.addU8(2);
    expect(protocol.player.parseCancelWalk(read(out))).toEqual({ direction: 2 });
  });

  it('parses self-appear and skips draw speed + canReportBugs', () => {
    const out = new OutputPacket();
    out.addU32(0x10000005); out.addU16(220); out.addU8(0);
    const p = read(out);
    expect(protocol.player.parseSelfAppear(p)).toEqual({ creatureId: 0x10000005 });
    expect(p.bytesLeft).toBe(0);
  });
});
