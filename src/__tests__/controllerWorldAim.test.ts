import { expect, it } from 'vitest';
import { chooseInteractionTile } from '../lib/gamepad/worldAim';
import type { TileActions } from '../lib/jamera/interactions';
import { Direction } from '../lib/player';

const self = {x:100,y:80,z:7};
const ground: TileActions = {inReach:true,use:null,canPickUp:false,canUseWith:false,canLook:true,creatureId:null};
const ladder = {use:'use', useVerb:'Climb'} as const;
const rope = {...ladder, ropeSpot:true};
const door = {use:'use', useVerb:'Open'} as const;
const open = {...door, useVerb:'Close'} as const;
const lever = {...door, useVerb:'Use'} as const;
const body = {use:'open', useVerb:'Open'} as const;
const chest = {...body, furniture:true};
const food = {use:'use', useVerb:'Eat'} as const;
const looseRope = {canPickUp:true, canUseWith:true};
const gold = {canPickUp:true};
const sign = {readable:true};
const blackboard = {use:'use', useVerb:'Read'} as const;
const npc = {creatureId:77};
const wall = {use:'use', useVerb:null} as const;
const far = {id:78, name:'Sam', position:{...self,x:102}, canHear:true, distance:2};
const spots = {
  here:[0,0], ahead:[0,-1], left:[-1,0], right:[1,0], behind:[0,1],
  aheadLeft:[-1,-1], aheadRight:[1,-1], backRight:[1,1], further:[2,0],
};
type Spot = keyof typeof spots;
type Row = [string, Partial<Record<Spot, Partial<TileActions>>>, string | null, Spot?, boolean?];
const cases: Row[] = [
  ['beside a ladder, facing away', {left:ladder}, 'Climb','left'],
  ['a door beside the player', {right:open}, 'Close','right'],
  ['a door behind', {behind:open}, 'Close','behind'],
  ['a fixed door directly underfoot', {here:open}, null],
  ['a closed door ahead', {ahead:door}, 'Open','ahead'],
  ['ladder underfoot before another ahead', {here:ladder,ahead:ladder}, 'Climb','here'],
  ['a rope at hand', {here:rope,ahead:door}, 'Climb','here'],
  ['a climb beside with an NPC on it', {right:{...ladder,...npc},left:door}, 'Climb','right'],
  ['a rope spot beside', {left:rope,right:door}, 'Climb','left'],
  ['no rope', {here:{ropeSpot:true},ahead:food}, 'Eat','ahead'],
  ['a body on a ladder', {left:{...ladder,body:{thingId:8,stackPos:2}}}, 'Climb','left'],
  ['lever ahead and ladder beside', {ahead:lever,left:ladder}, 'Use','ahead'],
  ['door ahead and ladder beside', {ahead:door,right:ladder}, 'Open','ahead'],
  ['fixed chest ahead', {ahead:chest,left:ladder}, 'Open','ahead'],
  ['a loose usable item ahead', {ahead:{...lever,moveableUse:true},right:door}, 'Open','right'],
  ['loose bag ahead', {ahead:body,left:ladder}, 'Climb','left'],
  ['NPC ahead', {ahead:npc,left:ladder}, 'Talk','ahead'],
  ['NPC beside', {left:npc,ahead:body}, 'Talk','left'],
  ['a sign ahead', {ahead:sign,behind:ladder}, 'Read','ahead'],
  ['a sign beside', {ahead:food,left:sign}, 'Read','left'],
  ['an open door behind and a blackboard nearer', {backRight:blackboard,behind:open}, 'Close','behind'],
  ['a sign beside and a door behind', {left:sign,behind:door}, 'Open','behind'],
  ['a sign beside and an NPC behind', {right:sign,behind:npc}, 'Talk','behind'],
  ['a sign beside and a lever behind', {right:sign,behind:lever}, 'Use','behind'],
  ['a sign ahead and a door beside', {ahead:sign,right:door}, 'Read','ahead'],
  ['a sign beside and a body ahead', {left:sign,ahead:body}, 'Read','left'],
  ['two signs beside', {left:sign,right:blackboard}, 'Read','right'],
  ['a lever behind', {here:body,behind:lever}, 'Use','behind'],
  ['ladder behind a nearer lever', {aheadRight:lever,behind:ladder}, 'Climb','behind'],
  ['several ways out', {left:ladder,aheadLeft:ladder,behind:ladder}, 'Climb','aheadLeft'],
  ['several fixed things', {right:door,aheadLeft:lever,behind:open}, 'Use','aheadLeft'],
  ['equal angles turn right first', {left:door,right:lever}, 'Use','right'],
  ['body beside', {left:body}, 'Open','left'],
  ['two bodies', {left:body,right:body}, 'Open','right'],
  ['body ahead before underfoot', {ahead:body,here:body}, 'Open','ahead'],
  ['food ahead before body underfoot', {here:body,ahead:food}, 'Eat','ahead'],
  ['food underfoot before a body beside', {here:food,right:body}, 'Eat','here'],
  ['food beside', {backRight:food}, 'Eat','backRight'],
  ['unreachable and unknown', {ahead:{...door,inReach:false},left:wall,right:{...ladder,loaded:false}}, null],
  ['a missing tile cannot hide known food', {ahead:{loaded:false},here:food}, 'Eat','here'],
  ['a player and a wall', {ahead:{creatureId:17},right:wall}, null],
  ['a further NPC', {ahead:wall}, 'Talk','further',true],
  ['a further NPC waits for food', {left:food}, 'Eat','left',true],
  ['door ahead before rope underfoot', {ahead:door,here:looseRope}, 'Open','ahead'],
  ['rope ahead before gold underfoot', {ahead:looseRope,here:gold}, 'Pick up','ahead'],
  ['underfoot before a diagonal', {here:gold,aheadRight:looseRope}, 'Pick up','here'],
  ['gold diagonally, right on ties', {aheadLeft:looseRope,aheadRight:gold,right:gold}, 'Pick up','aheadRight'],
  ['a further NPC before gold', {ahead:gold}, 'Talk','further',true],
  ['eat before picking up', {ahead:{...food,...gold},here:looseRope}, 'Eat','ahead'],
  ['open a bag beside before picking up', {ahead:gold,left:{...body,...gold}}, 'Open','left'],
  ['only loaded items in reach', {ahead:{...gold,inReach:false},here:{...gold,loaded:false}}, null],
  ['nothing', {}, null],
];

for (const monsters of [false,true]) {
  it.each(cases)('%s ' + (monsters ? 'with monsters' : 'without monsters'), (_, tiles, verb, where, hears) => {
    const aim = chooseInteractionTile(self, Direction.North, p => {
      const spot = (Object.keys(spots) as Spot[]).find(key => spots[key][0] === p.x-self.x && spots[key][1] === p.y-self.y)!;
      // Include a monster on the ladder itself and one in front. NPCs keep their own tile.
      return {...ground, creatureId:monsters && (spot === 'left' || spot === 'ahead') ? 42 : null, ...tiles[spot]};
    }, id => id === 77, hears ? far : null);
    expect(aim.verb).toBe(verb);
    if (where) expect(aim.position).toEqual({x:self.x+spots[where][0],y:self.y+spots[where][1],z:self.z});
    if (verb) expect(aim.hint).toEqual({binding:'action:use',label:verb});
  });
}

it.each([[Direction.North,100,79],[Direction.East,101,80],[Direction.South,100,81],[Direction.West,99,80],[4,101,79],[5,101,81],[6,99,81],[7,99,79]] as const)(
  'aims in facing %d without changing floor or player position', (face,x,y) => {
    const aim = chooseInteractionTile(self, face, () => ({...ground,...body}), () => false);
    expect(aim.position).toEqual({x,y,z:7});
    expect(aim.other?.position).toEqual(self);
  });

it('keeps the hold menu ahead when a press uses a ladder beside the player', () => {
  const aim = chooseInteractionTile(self, Direction.West, p => p.x === self.x && p.y > self.y ? {...ground,...ladder} : ground, () => false);
  expect(aim.menu.position).toEqual({x:99,y:80,z:7});
  expect(aim.position).toEqual({x:100,y:81,z:7});
});

it('holding shows the thing ahead, also with a body underfoot', () => {
  const book = {...ground,use:'use' as const,useVerb:'Read' as const,moveableUse:true,canPickUp:true};
  const aim = chooseInteractionTile(self, Direction.North, p => p.y < self.y ? book : p === self ? {...ground,...body} : ground, () => false);
  expect(aim.verb).toBe('Open');
  expect(aim.menu.position).toEqual({x:100,y:79,z:7});
  expect(aim.other?.position).toEqual(self);
});
