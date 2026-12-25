import type { GameWorld } from './GameWorld';

/** The players a spell such as Heal Friend can be for: the party members in view, others nearby, and friends. */
export function playersFor(world: GameWorld, isPlayer: (id: number) => boolean, vip: { name: string; online: boolean }[]) {
  const near = (c: { x: number; y: number }) => Math.max(Math.abs(c.x - world.playerX), Math.abs(c.y - world.playerY));
  const players = world.getAllCreatures()
    .filter(c => c.id !== world.playerCreatureId && !!c.name && c.z === world.playerZ && isPlayer(c.id))
    .sort((a, b) => near(a) - near(b));
  const inParty = players.filter(c => c.shield === 'Member' || c.shield === 'Leader');
  return {
    party: inParty.map(c => c.name),
    nearby: players.filter(c => !inParty.includes(c)).map(c => c.name),
    vip: [...vip].sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name)),
  };
}
