import { expect, it, vi } from 'vitest';
import { chooseInteractionTile } from '../lib/gamepad/worldAim';
import { Direction } from '../lib/player';

const self = {x:100,y:80,z:7};
const ground = {inReach:true,use:null,canPickUp:false,canUseWith:false,canLook:true,creatureId:null} as const;
const isMonster = (id: number) => id === 42;

it.each([[Direction.North,100,79],[Direction.East,101,80],[Direction.South,100,81],[Direction.West,99,80]] as const)(
  'aims in facing %d without changing floor or player position', (face,x,y) => {
    const describe = vi.fn(() => ({...ground,use:'open' as const}));
    const aim = chooseInteractionTile(self, face, describe, isMonster);
    expect(aim.position).toEqual({x,y,z:7});
    expect(aim.verb).toBe('Open');
    // Front and underfoot are both read; the hold sheet offers the other one.
    expect(describe.mock.calls).toEqual([[{x,y,z:7}],[self]]);
  });

it('falls back to a useable thing underfoot when a player is in front; never attacks the player', () => {
  const aim = chooseInteractionTile(self,Direction.North,p => p.y === self.y ? {...ground,use:'use',useVerb:'Use'} : {...ground,creatureId:17},isMonster);
  expect(aim.position).toEqual(self);
  expect(aim.verb).toBe('Use');
  const player = chooseInteractionTile(self,Direction.North,() => ({...ground,creatureId:17}),isMonster);
  expect(player.verb).toBeNull();
  expect(player.monsterId).toBeNull();
});

it('prioritizes a monster on a useable tile like a tap and leaves distant items untouched', () => {
  const target = chooseInteractionTile(self,Direction.North,() => ({...ground,creatureId:42,use:'use'}),isMonster);
  expect(target.verb).toBe('Attack');
  expect(target.monsterId).toBe(42);
  const distant = chooseInteractionTile(self,Direction.North,() => ({...ground,inReach:false,use:'open'}),isMonster);
  expect(distant.verb).toBeNull();
  expect(distant.tile.inReach).toBe(false);
});

it('keeps ordinary ground inspectable in front when there is no default interaction', () => {
  const aim = chooseInteractionTile(self,Direction.West,() => ground,isMonster);
  expect(aim.verb).toBeNull();
  expect(aim.position).toEqual({x:99,y:80,z:7});
});

it('offers the hold sheet for a movable item without making a short press pick it up', () => {
  const aim = chooseInteractionTile(self,Direction.North,() => ({...ground,canPickUp:true}),isMonster);
  expect(aim.verb).toBeNull();
  expect(aim.hint).toEqual({binding:'action:tile-options',label:'Pick up'});
});

it('uses only the tile underfoot when the server has not supplied a cardinal facing', () => {
  const describe = vi.fn(() => ({...ground,use:'open' as const}));
  const aim = chooseInteractionTile(self,7,describe,isMonster);
  expect(aim.position).toEqual(self);
  expect(describe.mock.calls).toEqual([[self]]);
});

it('waits while the faced tile is not loaded instead of falling back to food underfoot', () => {
  const aim = chooseInteractionTile(self,Direction.North,p => p.y === self.y
    ? {...ground,use:'use',useVerb:'Eat',useTarget:{thingId:3588,stackPos:1}} : {...ground,loaded:false},isMonster);
  expect(aim.verb).toBeNull();
});
