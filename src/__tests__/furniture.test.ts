import { describe, expect, it } from 'vitest';
import { DatAttr } from '../lib/dat';
import { isFurniture } from '../lib/items/furniture';

const thing = (...attrs: number[]) => new Map(attrs.map(attr => [attr, true] as const));

describe('isFurniture (#759)', () => {
  it('is a container that stands in the way and stays where it is: a depot locker, a chest', () => {
    expect(isFurniture(thing(DatAttr.Container, DatAttr.NotWalkable, DatAttr.NotMoveable))).toBe(true);
    expect(isFurniture(thing(DatAttr.Container, DatAttr.NotWalkable))).toBe(true);
  });

  it('is not what lies on the floor: a body, a bag, or a box someone can carry', () => {
    expect(isFurniture(thing(DatAttr.Container, DatAttr.LyingCorpse))).toBe(false);
    expect(isFurniture(thing(DatAttr.Container))).toBe(false); // Many bodies have no flag of their own.
    expect(isFurniture(thing(DatAttr.Container, DatAttr.Pickupable))).toBe(false);
    expect(isFurniture(thing(DatAttr.Container, DatAttr.NotWalkable, DatAttr.Pickupable))).toBe(false);
  });

  it('is not a thing without a container, or an unknown thing', () => {
    expect(isFurniture(thing(DatAttr.NotWalkable, DatAttr.NotMoveable))).toBe(false);
    expect(isFurniture(undefined)).toBe(false);
  });
});
