/**
 * With safety on, a strike must not hit a player by accident (#846).
 *
 * The server's safety mode stops a direct attack on an unmarked player, but not a spell: a strike
 * cast at the tile in front hits whoever stands there and gives a skull. So the client looks before
 * it sends the words.
 */
import type { GameWorld, WorldCreature } from '../GameWorld';
import type { SpellDef } from '../spells';

export interface StrikeView {
  world: GameWorld;
  /** Safety (secure mode) is on. */
  safety: boolean;
  /** The creature under attack, 0 for none. */
  targetId: number;
  isPlayerId: (id: number) => boolean;
  /** This server sends a strike to the attack target when there is one, else to the tile in front. */
  strikeFollowsTarget: boolean;
  /** Where the character will face when the cast arrives, when a turn is on its way. */
  facing?: number;
}

/** The few words that say why nothing was cast. */
export const heldBackText = (player: WorldCreature): string => `Secure mode: ${player.name} is in the way.`;

/** North, east, south, west, as on the wire. */
const AHEAD = [[0, -1], [1, 0], [0, 1], [-1, 0]] as const;

/**
 * Players the server lets anybody fight keep no protection here: a yellow skull attacked me, the
 * others are marked. A green skull is a party member, who counts as a player like any other.
 */
const protectedBySafety = (player: WorldCreature): boolean => player.skull === undefined || player.skull === 'Green';

/** The player this strike would hit although safety is on, or null when it may be cast. */
export function playerInTheWay(view: StrikeView, spell: SpellDef): WorldCreature | null {
  const { world } = view;
  if (!view.safety || !spell.strike) return null;
  if (view.strikeFollowsTarget && (world.getCreature(view.targetId)?.health ?? 0) > 0) return null;
  const self = world.getCreature(world.playerCreatureId);
  const ahead = AHEAD[view.facing ?? self?.direction ?? -1];
  if (!self || !ahead) return null;
  const x = self.x + ahead[0], y = self.y + ahead[1];
  return world.getAllCreatures().find((c) => c.id !== self.id && c.id !== view.targetId
    && c.x === x && c.y === y && c.z === self.z
    && c.health > 0 && view.isPlayerId(c.id) && protectedBySafety(c)) ?? null;
}
