import {expect, it} from 'vitest';
import {ExploredMap, decodeChunk, encodeChunk} from '../lib/exploredMap';

it('separates adjacent chunks and floors, including a black observed tile', () => {
  const map = new ExploredMap();
  map.set(255,255,7,0); map.set(256,255,7,11); map.set(255,256,7,87); map.set(255,255,8,90);
  expect([map.get(255,255,7),map.get(256,255,7),map.get(255,256,7),map.get(255,255,8),map.get(0,0,7)]).toEqual([0,11,87,90,null]);
});
it('compresses a mostly empty chunk and rejects truncated or oversized runs', () => {
  const bytes = new Uint8Array(65536); bytes.fill(255); bytes[26000]=45;
  const data = encodeChunk(bytes);
  expect(data.byteLength).toBeLessThan(32);
  expect(decodeChunk(data)).toEqual(bytes);
  expect(decodeChunk(data.slice(0,-1))).toBeNull();
  expect(decodeChunk(new Uint8Array([0,0,42]))).toBeNull();
});
