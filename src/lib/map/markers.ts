/** The player's own marks on the large map (#856), for each character. */
import { asciiJson, type KeptParts } from '../characterStore';
import type { WirePosition } from '../net/common/types';

export const markerIcons = ['star', 'flag', 'house', 'coin', 'bag', 'sword', 'skull', 'cross', 'question', 'exclamation'] as const;
export type MarkerIcon = typeof markerIcons[number];
export interface MapMarker extends WirePosition {
  icon: MarkerIcon;
  text: string;
}
export const MARKER_TEXT_MAX = 40;

const same = (a: WirePosition, b: WirePosition) => a.x === b.x && a.y === b.y && a.z === b.z;
const coordinate = (value: unknown, max: number) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max;

function validMarker(value: unknown): value is MapMarker {
  if (typeof value !== 'object' || value === null) return false;
  const { x, y, z, icon, text } = value as Record<string, unknown>;
  return coordinate(x, 65535) && coordinate(y, 65535) && coordinate(z, 15)
    && markerIcons.includes(icon as MarkerIcon) && typeof text === 'string';
}

export interface MarkerStore {
  readonly list: readonly MapMarker[];
  /** One mark a tile: a new one takes the place of the old. False when it could not be saved for the next start. */
  set(marker: MapMarker): boolean;
  remove(at: WirePosition): boolean;
}

const keyOf = (owner: string): string => 'jamera.map.markers:' + owner;
function load(owner: string): MapMarker[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(keyOf(owner)) || '[]');
    return Array.isArray(saved) ? saved.filter(validMarker) : [];
  } catch { return []; }
}
function save(owner: string, list: readonly MapMarker[]): boolean {
  try { localStorage.setItem(keyOf(owner), JSON.stringify(list)); return true; } catch { return false; }
}

/** Counts how often the server's marks took the place of the ones here: the map can be open then. */
let replaced = 0;
const PARTS = 4;
const partOf = ({ x, y, z }: WirePosition): number => (x + y + z) % PARTS;
/**
 * The marks of a character as the server keeps them (#965): in four parts, because one is short. The place decides
 * the part, so a change is one part only. No part needs another: a newer one from the server leaves the others alone.
 */
export const keptMarkers = (owner: string): KeptParts[] => Array.from({ length: PARTS }, (_, part): KeptParts => ({
  tooLong: 'You have more marks on the map than the server can keep, so some stay on this device only.',
  read() {
    const marks = load(owner).filter(mark => partOf(mark) === part).map(({ x, y, z, icon, text }) => [x, y, z, icon, text]);
    return { ['markers' + (part + 1)]: marks.length ? asciiJson(marks) : '' };
  },
  write(texts) {
    try {
      const marks = JSON.parse(texts['markers' + (part + 1)] || '[]') as unknown[][];
      const theirs = marks.map(([x, y, z, icon, text]) => ({ x, y, z, icon, text })).filter(validMarker).filter(mark => partOf(mark) === part);
      save(owner, [...load(owner).filter(mark => partOf(mark) !== part), ...theirs]);
      replaced++;
    } catch { /* The ones from here stay. */ }
  },
}));

/** `owner`: the character, as an id that no other character has. */
export function openMarkers(owner: string): MarkerStore {
  // Without storage the marks last until the page closes.
  let list = load(owner), seen = replaced;
  function current(): MapMarker[] {
    if (seen !== replaced) { seen = replaced; list = load(owner); }
    return list;
  }
  function keep(marks: MapMarker[]): boolean {
    list = marks;
    return save(owner, list);
  }
  return {
    get list() { return current(); },
    set({ x, y, z, icon, text }) {
      const marker = { x, y, z, icon, text: text.trim().slice(0, MARKER_TEXT_MAX) };
      return keep([...current().filter(other => !same(other, marker)), marker]);
    },
    remove(at) {
      return keep(current().filter(other => !same(other, at)));
    },
  };
}

/** The mark nearest to a place, no further than `reach` tiles from it. */
export function markerNear(list: readonly MapMarker[], x: number, y: number, z: number, reach: number): MapMarker | null {
  let nearest: MapMarker | null = null, best = reach;
  for (const marker of list) {
    const away = Math.hypot(marker.x + .5 - x, marker.y + .5 - y);
    if (marker.z === z && away <= best) { nearest = marker; best = away; }
  }
  return nearest;
}
