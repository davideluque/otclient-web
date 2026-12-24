import {expect, it} from 'vitest';
import {ExploredMap, chunkKey, decodeChunk, encodeChunk, exploredMapKey} from '../lib/exploredMap';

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

it('trims only clean chunks, farthest from the player first', () => {
  const map = new ExploredMap();
  for (let cx = 0; cx < 5; cx++) map.set(cx * 256, 0, 7, 10);
  map.takeChanges();
  map.set(4 * 256, 0, 7, 11); // dirty: awaiting a write, must survive
  const dropped = map.trim(2, chunkKey(0, 0, 7));
  expect(dropped).toEqual([chunkKey(3 * 256, 0, 7), chunkKey(2 * 256, 0, 7), chunkKey(256, 0, 7)]);
  expect(map.get(0, 0, 7)).toBe(10);
  expect(map.get(4 * 256, 0, 7)).toBe(11);
  expect(map.trim(2, chunkKey(0, 0, 7))).toEqual([]);
});

it('keys maps per proxy, world and character, and returns nothing when it cannot', () => {
  const c = { name: 'Ann', worldName: 'W', worldIp: '1.2.3.4', worldPort: 7172 };
  const key = exploredMapKey('wss://a.example/x', c);
  expect(key).toBeDefined();
  expect(exploredMapKey('wss://b.example/x', c)).not.toBe(key);
  expect(exploredMapKey('wss://a.example/x', { ...c, name: 'Bob' })).not.toBe(key);
  expect(exploredMapKey('wss://a.example/x', { ...c, worldIp: '5.6.7.8' })).not.toBe(key);
  expect(exploredMapKey('wss://a.example/x', null)).toBeUndefined();
  expect(exploredMapKey('not a url', c)).toBeUndefined();
});

it('keeps what is on screen, however far from the player', () => {
  const map = new ExploredMap();
  const far = chunkKey(9000,0,7), near = chunkKey(0,0,7), middle = chunkKey(3000,0,7);
  for (const key of [far,near,middle]) map.load(key,new Uint8Array(65536));
  expect(map.trim(1,near,new Set([far]))).toEqual([middle,near]);
});
