/** The player's own marks on the large map (#856), saved on this device per character. */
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

function valid(value: unknown): value is MapMarker {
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

/** `owner`: the character, as an id that no other character has. */
export function openMarkers(owner: string): MarkerStore {
  const key = 'otclient.map.markers:' + owner;
  let list: MapMarker[] = [];
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) || '[]');
    if (Array.isArray(saved)) list = saved.filter(valid);
  } catch { /* Without storage the marks last until the page closes. */ }
  function save(): boolean {
    try { localStorage.setItem(key, JSON.stringify(list)); return true; } catch { return false; }
  }
  return {
    get list() { return list; },
    set({ x, y, z, icon, text }) {
      const marker = { x, y, z, icon, text: text.trim().slice(0, MARKER_TEXT_MAX) };
      list = [...list.filter(other => !same(other, marker)), marker];
      return save();
    },
    remove(at) {
      list = list.filter(other => !same(other, at));
      return save();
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
