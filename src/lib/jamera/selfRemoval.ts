import type { GameWorld } from '../GameWorld';

/**
 * How long the player's own creature may stay off the map before the
 * session is treated as over. Teleports and the surface-to-underground
 * step send the removal and the re-add in the same server message, so a
 * legitimate re-add lands within milliseconds; the margin covers split
 * TCP frames and a slow TV parsing a large map description.
 */
export const REAPPEAR_GRACE_MS = 3000;

/**
 * Ends the session when the server removes the player's creature and it
 * does not come back within REAPPEAR_GRACE_MS (issue #474: an idle kick
 * that removed the player but left the socket open). Returns a teardown.
 */
export function bindSelfRemoval(world: GameWorld, endSession: () => void): () => void {
  let deadline: ReturnType<typeof setTimeout> | undefined;
  world.onSelfRemoved = () => {
    clearTimeout(deadline);
    deadline = setTimeout(() => {
      if (!world.getCreature(world.playerCreatureId)) endSession();
    }, REAPPEAR_GRACE_MS);
  };
  return () => {
    clearTimeout(deadline);
    world.onSelfRemoved = null;
  };
}
