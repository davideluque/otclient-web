import { describe, expect, it } from 'vitest';
import { findMapSpawn } from '../lib/mapSpawn';
import { spawnMap } from './fixtures/spawnMap';

describe('offline map spawn', () => {
  it('prefers an exact case-insensitive Rookgaard over a partial match', () => {
    expect(findMapSpawn(spawnMap(['East Rookgaard', 'ROOKGAARD']))).toEqual({ x: 21, y: 30, z: 7 });
  });
  it('prefers a partial match to an unrelated first town', () => {
    expect(findMapSpawn(spawnMap(['Thais', 'Rookgaard East']))).toEqual({ x: 21, y: 30, z: 7 });
  });
  it('uses the first declared town without either match', () => {
    expect(findMapSpawn(spawnMap(['Thais', 'Carlin']))).toEqual({ x: 20, y: 30, z: 7 });
  });
  it('reads temple coordinates after a multibyte town name', () => {
    expect(findMapSpawn(spawnMap(['São Paulo']))).toEqual({ x: 20, y: 30, z: 7 });
  });
  it('scans for a surface tile when there are no towns', () => {
    expect(findMapSpawn(spawnMap([], [8, 7]))).toEqual({ x: 20, y: 30, z: 7 });
  });
  it('falls back to the origin on an empty map', () => {
    expect(findMapSpawn(spawnMap([]))).toEqual({ x: 0, y: 0, z: 7 });
  });
});
