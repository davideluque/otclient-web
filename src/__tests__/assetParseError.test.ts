import { expect, it } from 'vitest';
import { readAsset } from '../lib/assetParseError';

it('preserves allocation errors so the renderer can fall back on valid assets', () => {
  const exhausted = new RangeError('allocation failed');
  expect(() => readAsset(new ArrayBuffer(0), 'Tibia.spr', () => { throw exhausted; })).toThrow(RangeError);
});
