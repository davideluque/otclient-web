import { Direction } from '../player';
import type { WirePosition } from '../net/common/types';
import type { TileActions, UseVerb } from '../jamera/interactions';

export function facingTile(self: WirePosition, direction: Direction): WirePosition {
  const dx = direction === Direction.East ? 1 : direction === Direction.West ? -1 : 0;
  const dy = direction === Direction.South ? 1 : direction === Direction.North ? -1 : 0;
  return { x:self.x + dx, y:self.y + dy, z:self.z };
}

/** What a short R3 press does. The prompt names exactly this verb. */
export type Verb = 'Attack' | 'Talk' | UseVerb | 'Look';
/** How the verb reaches the server. */
export type Method = 'attack' | 'talk' | 'use' | 'look';

/**
 * The R3 rule (#703). Lower rank wins; front ranks 1–5, underfoot 6, and a
 * guess (fixed scenery with no known server action) ranks 7 and only Looks.
 * A monster near you comes before all of these (#946), one further away only before a guess: see `decide` in worldControls.
 * An NPC close enough to hear but not in front (#694) talks at 6.5: it never
 * takes R3 from a door, ladder, sign or food, only from a guess or nothing.
 */
export const Rank = { Attack:1, Talk:2, Certain:3, Read:4, Eat:5, Underfoot:6, NearbyTalk:6.5, FarAttack:6.8, Guess:7, None:99 } as const;

export interface TileChoice {
  position: WirePosition;
  tile: TileActions;
  verb: Verb | null;
  method: Method | null;
  rank: number;
  monsterId: number | null;
  npcId: number | null;
}

export interface InteractionAim extends TileChoice {
  hint: { binding:'action:interact' | 'action:tile-options'; label:Verb | 'Pick up' | 'Use with…' } | null;
  /** The other tile's tap action, offered by the hold sheet. */
  other: TileChoice | null;
  /** Identity of the decision: a press acts only while it still matches the prompt. */
  key: string;
}

export interface AimRules {
  isMonster: (id: number) => boolean;
  /** NPCs are creatures that are neither monsters nor players. */
  isNpc?: (id: number) => boolean;
  /** The current attack target; with a ladder underfoot it lets R3 escape. */
  targetId?: number;
}

function inspectTile(position: WirePosition, tile: TileActions, rules: AimRules, underfoot: boolean): TileChoice {
  const choice: TileChoice = { position, tile, verb:null, method:null, rank:Rank.None, monsterId:null, npcId:null };
  // Only the character itself stands underfoot; it is never a target.
  const creature = underfoot ? null : tile.creatureId;
  if (creature !== null && rules.isMonster(creature)) choice.monsterId = creature;
  else if (creature !== null && rules.isNpc?.(creature)) choice.npcId = creature;
  if (!tile.inReach) return choice;
  const set = (verb: Verb, method: Method, rank: number) => Object.assign(choice, { verb, method, rank });
  if (choice.monsterId !== null) return set('Attack', 'attack', Rank.Attack);
  if (choice.npcId !== null) return set('Talk', 'talk', Rank.Talk);
  const useVerb = tile.useVerb ?? (tile.use === 'open' ? 'Open' : null);
  if (useVerb && useVerb !== 'Eat') return set(useVerb, 'use', underfoot ? Rank.Underfoot : Rank.Certain);
  if (tile.readable) return set('Read', 'look', underfoot ? Rank.Underfoot + .1 : Rank.Read);
  if (useVerb === 'Eat') return set('Eat', 'use', underfoot ? Rank.Underfoot + .2 : Rank.Eat);
  if (tile.use) return set('Look', 'look', underfoot ? Rank.Guess + .1 : Rank.Guess);
  return choice;
}

function holdHint(choice: TileChoice): InteractionAim['hint'] {
  if (choice.verb) return {binding:'action:interact',label:choice.verb};
  if (choice.tile.inReach && choice.tile.canPickUp) return {binding:'action:tile-options',label:'Pick up'};
  if (choice.tile.canUseWith) return {binding:'action:tile-options',label:'Use with…'};
  return null;
}

export function choiceKey(choice: TileChoice): string {
  const {x,y,z} = choice.position;
  const item = choice.method === 'look' && choice.tile.lookTarget ? choice.tile.lookTarget : choice.tile.useTarget;
  const target = choice.method === 'attack' ? 'c' + choice.monsterId
    : choice.method === 'talk' ? 'c' + choice.npcId
    : item ? item.thingId + '@' + item.stackPos : '';
  return [x,y,z,choice.verb ?? '-',target].join(':');
}

/**
 * One rule for R3 on the faced tile and the tile underfoot:
 * 1 monster in front (Attack), 2 NPC in front (Talk), 3 a certain Use in
 * front (Open, Close, Climb, Use, Read by Use), 4 a sign in front (Read by
 * Look), 5 food in front (Eat), 6 the same three underfoot, 7 a guess (Look).
 * A monster that is already the target yields to a ladder underfoot, and so
 * does a body or chest in front.
 */
export function chooseInteractionTile(self: WirePosition, direction: number,
  describe: (position: WirePosition) => TileActions, rules: AimRules | ((id: number) => boolean)): InteractionAim {
  const aimRules: AimRules = typeof rules === 'function' ? { isMonster: rules } : rules;
  const finish = (chosen: TileChoice, other: TileChoice | null): InteractionAim =>
    ({ ...chosen, hint:holdHint(chosen), other:other?.verb ? other : null, key:choiceKey(chosen) });
  // This client turns in four directions. After a noncardinal server facing,
  // underfoot is unambiguous until the next turn or movement update.
  if (direction !== Direction.North && direction !== Direction.East &&
      direction !== Direction.South && direction !== Direction.West) {
    return finish(inspectTile(self, describe(self), aimRules, true), null);
  }
  const frontPosition = facingTile(self, direction);
  const front = inspectTile(frontPosition, describe(frontPosition), aimRules, false);
  // Before the faced tile arrives, R3 waits rather than guessing from underfoot.
  if (front.tile.loaded === false) return finish({...front, verb:null, method:null, rank:Rank.None}, null);
  const underfoot = inspectTile(self, describe(self), aimRules, true);
  if (front.verb === 'Attack') {
    const escape = underfoot.verb === 'Climb' && front.monsterId === aimRules.targetId;
    return escape ? finish(underfoot, front) : finish(front, underfoot);
  }
  if (underfoot.rank < front.rank || underfoot.verb === 'Climb' && front.method === 'use' && front.tile.use === 'open') return finish(underfoot, front);
  if (front.verb) return finish(front, underfoot);
  // Neither tile has a tap action: keep the old hold hints, front first.
  return holdHint(front) || !holdHint(underfoot) ? finish(front, null) : finish(underfoot, null);
}
