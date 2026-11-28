import { OtbmAttr, OtbmNode } from '../../lib/otbm';
import { ESCAPE_CHAR, NODE_END, NODE_START } from '../../lib/nodeTree';

function u16(value: number): number[] { return [value & 255, value >>> 8]; }

function node(data: number[], children: number[][] = []): number[] {
  const escaped = data.flatMap(byte => byte >= ESCAPE_CHAR ? [ESCAPE_CHAR, byte] : [byte]);
  return [NODE_START, ...escaped, ...children.flat(), NODE_END];
}

export function spawnMap(names: string[], floors: number[] = [], templeZ = 7): ArrayBuffer {
  const towns = names.map((name, i) => {
    const bytes = new TextEncoder().encode(name);
    return node([
      OtbmNode.Town, i + 1, 0, 0, 0, ...u16(bytes.length), ...bytes,
      ...u16(20 + i), ...u16(30), templeZ,
    ]);
  });
  const areas = floors.map(z => node([OtbmNode.TileArea, ...u16(0), ...u16(0), z], [
    node([OtbmNode.Tile, 20, 30, OtbmAttr.Item, ...u16(102)]),
  ]));
  const root = node([OtbmNode.RootV1, 2, 0, 0, 0, ...u16(256), ...u16(256), 3, 0, 0, 0, ...u16(760), 0, 0], [
    node([OtbmNode.MapData], [node([OtbmNode.Towns], towns), ...areas]),
  ]);
  return Uint8Array.from([0, 0, 0, 0, ...root]).buffer;
}
