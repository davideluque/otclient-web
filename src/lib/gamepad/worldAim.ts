import { Direction } from '../player';
import type { WirePosition } from '../net/common/types';
import type { TileActions } from '../jamera/interactions';

export function facingTile(self: WirePosition, direction: Direction): WirePosition {
  const dx = direction === Direction.East ? 1 : direction === Direction.West ? -1 : 0;
  const dy = direction === Direction.South ? 1 : direction === Direction.North ? -1 : 0;
  return { x:self.x + dx, y:self.y + dy, z:self.z };
}

type Verb = 'Open' | 'Use' | 'Attack';
export interface InteractionAim {
  position: WirePosition;
  tile: TileActions;
  verb: Verb | null;
  hint: { binding:'action:interact' | 'action:tile-options'; label:Verb | 'Pick up' | 'Use with…' } | null;
  monsterId: number | null;
}

/** Prefer the tile in front for direct use. Ordinary walkable ground always
 * supports Look, so it must not hide actionable scenery under the character. */
export function chooseInteractionTile(self: WirePosition, direction: number,
  describe: (position: WirePosition) => TileActions, isMonster: (id: number) => boolean): InteractionAim {
  function inspect(position: WirePosition): InteractionAim {
    const tile = describe(position);
    const monsterId = tile.creatureId !== null && isMonster(tile.creatureId) ? tile.creatureId : null;
    let verb: Verb | null = null;
    if (tile.inReach) {
      if (monsterId !== null) verb = 'Attack';
      else if (tile.use) verb = tile.use === 'open' ? 'Open' : 'Use';
    }
    const hint: InteractionAim['hint'] = verb ? {binding:'action:interact',label:verb}
      : tile.inReach && tile.canPickUp ? {binding:'action:tile-options',label:'Pick up'}
      : tile.canUseWith ? {binding:'action:tile-options',label:'Use with…'} : null;
    return { position, tile, monsterId, verb, hint };
  }
  // This client turns in four directions. After a noncardinal server facing,
  // underfoot is unambiguous until the next turn or movement update.
  if (direction !== Direction.North && direction !== Direction.East &&
      direction !== Direction.South && direction !== Direction.West) return inspect(self);
  const front = inspect(facingTile(self,direction));
  if (front.hint) return front;
  const underfoot = inspect(self);
  return underfoot.hint ? underfoot : front;
}
