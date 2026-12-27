/**
 * With safety on, a strike must not hit a player by accident (#846).
 *
 * The server's safety mode stops a direct attack on an unmarked player, but not a spell: a strike
 * cast at the tile in front hits whoever stands there and gives a skull. So the client looks before
 * it sends the words. A server that spares players by itself (secureSparesPlayers) needs none of this.
 */
import type { GameWorld, WorldCreature } from '../GameWorld';
import type { SpellDef } from '../spells';

export interface StrikeView {
  world: GameWorld;
  /** Safety (secure mode) is on. */
  safety: boolean;
  /** Secure mode is off for the fight with this player alone: everybody else keeps the protection. */
  foe?: number;
  /** The creature the server was told to attack, 0 for none or while a new choice is still on its way. */
  targetId: number;
  isPlayerId: (id: number) => boolean;
  /** This server sends a strike to the attack target when there is one, else to the tile in front. */
  strikeFollowsTarget: boolean;
  /** Where the character will face when the cast arrives, when a turn is on its way. */
  facing?: number;
}

/** The few words that say why nothing was cast. */
export const heldBackText = (player: WorldCreature): string => `Secure mode: ${player.name} is in the way.`;

/** Settings → Combat → Secure mode, as it is now. `spares`: the server's area spells respect it too. */
export function secureModeHint(on: boolean, spares: boolean): string {
  if (!on) return 'You can hit every player except your party and guild, also with area spells. You get a skull.';
  return spares ? 'You hit only players who attacked you first.'
    : 'You cannot attack players without a skull. But your area spells still hit them, and you get a skull.';
}

/** North, east, south, west, as on the wire. */
const AHEAD = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

/**
 * Players the server lets anybody fight keep no protection here: a yellow skull attacked me, the
 * others are marked. A green skull is a party member, who counts as a player like any other.
 */
export const protectedBySafety = (player: Pick<WorldCreature, 'skull'>): boolean => player.skull === undefined || player.skull === 'Green';

/** The player this strike would hit although safety is on, or null when it may be cast. */
export function playerInTheWay(view: StrikeView, spell: SpellDef): WorldCreature | null {
  const { world } = view;
  if (!view.safety || !spell.strike) return null;
  const protectedPlayer = (c: WorldCreature): boolean => view.isPlayerId(c.id) && c.id !== view.foe && protectedBySafety(c);
  // With secure mode on the server refuses to attack a protected player, so such a target is none.
  const target = world.getCreature(view.targetId);
  if (view.strikeFollowsTarget && target && target.health > 0 && !protectedPlayer(target)) return null;
  const self = world.getCreature(world.playerCreatureId);
  const ahead = AHEAD[view.facing ?? self?.direction ?? -1];
  if (!self || !ahead) return null;
  const x = self.x + ahead[0], y = self.y + ahead[1];
  return world.getAllCreatures().find((c) => c.id !== self.id && c.x === x && c.y === y && c.z === self.z
    && c.health > 0 && protectedPlayer(c)) ?? null;
}
