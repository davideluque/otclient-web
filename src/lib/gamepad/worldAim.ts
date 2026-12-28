import type { WirePosition } from '../net/common/types';
import type { TileActions, UseVerb } from '../jamera/interactions';
import type { NearbyNpc } from '../npcNearby';

// Wire directions list the four cardinal directions first, then the four diagonals.
const clockwise = [[0,-1], [1,-1], [1,0], [1,1], [0,1], [-1,1], [-1,0], [-1,-1]];
const facing = [0,2,4,6,1,3,5,7];
export function facingTile(self: WirePosition, direction: number, turn = 0): WirePosition {
  const [dx,dy] = clockwise[(facing[direction] + turn + 8) % 8] ?? [0,0];
  return {x:self.x + dx, y:self.y + dy, z:self.z};
}

export interface TileChoice {
  position: WirePosition;
  tile: TileActions;
  verb: UseVerb | 'Talk' | null;
  method: 'talk' | 'use' | 'look' | null;
  npcId: number | null;
}

export interface InteractionAim extends TileChoice {
  hint: { binding:'action:use' | 'action:tile-options'; label:UseVerb | 'Talk' | 'Pick up' | 'Use with…' } | null;
  /** Holding still inspects the tile ahead or underfoot, even when a press reaches to the side. */
  menu: TileChoice;
  other: TileChoice | null;
  key: string;
}

export function choiceKey(choice: TileChoice): string {
  if (choice.method === 'talk') return 'Talk:' + choice.npcId;
  const {x,y,z} = choice.position;
  const item = choice.method === 'look' ? choice.tile.lookTarget : choice.tile.useTarget;
  return [x,y,z,choice.verb ?? '-',item?.thingId ?? ''].join(':');
}

/** From ahead to behind, turning right before left at equal angles. */
const around = [1,-1,2,-2,3,-3,4];

/** One decision for both the prompt and the press (#1155). Only known actions in reach count. */
export function chooseInteractionTile(self: WirePosition, direction: number,
  describe: (position: WirePosition) => TileActions, isNpc: (id: number) => boolean, nearby?: NearbyNpc | null): InteractionAim {
  function inspect(position: WirePosition): TileChoice {
    const tile = describe(position);
    const choice: TileChoice = { position, tile, verb:null, method:null, npcId:null };
    if (!tile.inReach || tile.loaded === false) return choice;
    const id = tile.creatureId;
    if (tile.useVerb !== 'Climb' && position !== self && id != null && isNpc(id)) return {...choice, verb:'Talk', method:'talk', npcId:id};
    const verb = tile.use === 'open' ? 'Open' : tile.use && tile.useVerb;
    if (tile.moveableUse && (verb === 'Read' || verb === 'Use')) return choice;
    if (verb) return {...choice, verb, method:'use'};
    if (tile.readable) return {...choice, verb:'Read', method:'look'};
    return choice;
  }
  const loose = ({verb,tile,method}: TileChoice) => verb === 'Eat' || method === 'use' && tile.use === 'open' && !tile.furniture;
  const hold = ({tile}: TileChoice) => tile.inReach && tile.loaded !== false &&
    (tile.canPickUp ? 'Pick up' : tile.canUseWith ? 'Use with…' : null);

  const under = inspect(self);
  const front = facing[direction] === undefined ? under : inspect(facingTile(self, direction));
  const something = (choice: TileChoice) => choice.verb || hold(choice);
  const menu = under.verb === 'Climb' || !something(front) && something(under) ? under : front;
  const other = menu === under ? front : under;
  function finish(choice: TileChoice): InteractionAim {
    const label = hold(menu);
    return { ...choice, menu, other:other !== menu && other.verb ? other : null, key:choiceKey(choice),
      hint:choice.verb ? {binding:'action:use', label:choice.verb} : label ? {binding:'action:tile-options', label} : null };
  }

  if (under.verb === 'Climb') return finish(under);
  if (front !== under && front.verb && !loose(front)) return finish(front);
  let fixed: TileChoice | undefined, sign: TileChoice | undefined;
  let floor = loose(front) ? front : loose(under) ? under : undefined;
  if (front !== under) for (const turn of around) {
    const tile = inspect(facingTile(self, direction, turn));
    if (tile.verb === 'Climb') return finish(tile);
    if (!tile.verb) continue;
    if (loose(tile)) floor ??= tile;
    else if (tile.verb === 'Read') sign ??= tile; // It must not take the press from a door to flee through.
    else fixed ??= tile;
  }
  const beside = fixed ?? sign;
  if (beside) return finish(beside);
  if (floor) return finish(floor);
  if (nearby?.canHear && nearby.distance > 1) {
    return finish({position:nearby.position, tile:describe(nearby.position), verb:'Talk', method:'talk', npcId:nearby.id});
  }
  return finish({...menu, verb:null, method:null, npcId:null});
}
