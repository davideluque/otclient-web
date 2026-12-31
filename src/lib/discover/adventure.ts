import type { Point } from './state';

export interface Player {
  /** Where the character is; null where nobody knows. */
  city: string | null;
  level: number | null;
  /** The id shown before. It comes again only when it is the last one left. */
  last: string | null;
  /** From 0 up to, but not including, 1. */
  random: () => number;
}

const CHANCE: Record<number, number> = { 1: 6, 2: 2, 3: 1 };
/** Below this level, places called deadly wait. */
const STRONG = 50;
const NEEDS = new Set(['key', 'tool', 'pick', 'level', 'quest', 'group', 'unknown']);

/** One place for somebody who feels adventurous, or null when everything is discovered. */
export function pick(entries: Iterable<Point>, { city, level, last, random }: Player): Point | null {
  let left = [...entries].filter(entry => !entry.been);
  // A trail goes on where the player left it.
  const next = new Map<string, number>();
  for (const { trail, step } of left) if (trail) next.set(trail, Math.min(step!, next.get(trail) ?? Infinity));
  left = left.filter(({ trail, step }) => !trail || step === next.get(trail));
  if (left.length > 1) left = left.filter(entry => entry.id !== last);

  // The first rule is given up first, when nothing is left with all of them.
  const rules: ((entry: Point) => boolean)[] = [
    entry => city === null || entry.town === city,
    entry => level === null || level >= STRONG || !entry.marks?.includes('danger'),
    entry => !entry.marks?.some(mark => NEEDS.has(mark)),
    entry => !entry.when,
    entry => entry.level > 1 && !entry.locked,
  ];
  let fits: Point[] = [];
  for (let from = 0; !fits.length && from <= rules.length; from++)
    fits = left.filter(entry => rules.slice(from).every(rule => rule(entry)));

  const chance = (entry: Point) => CHANCE[entry.weight ?? 2] ?? 1;
  let at = random() * fits.reduce((sum, entry) => sum + chance(entry), 0);
  return fits.find(entry => (at -= chance(entry)) < 0) ?? fits[fits.length - 1] ?? null;
}
