/**
 * The living town behind the login (#779), drawn ahead of time from the
 * private game files by `npm run assets:login-scene` and stored next to them.
 * Neither this repository nor the public page has any of its pictures.
 * Everything is in game pixels, 32 to a tile.
 */
export const LOGIN_SCENE = 'login-scene.json';

export interface LoginSceneFile {
  format: 'otc-web-login-1';
  width: number;
  height: number;
  /** What the slow camera shows, and between which corners it goes. */
  view: { width: number; height: number; from: [number, number]; to: [number, number] };
  /** The ground with all that nobody walks behind. */
  ground: string;
  /** Roofs, over everyone. */
  roof: string;
  /** The night with its lamps, multiplied over the rest; smaller than the scene. */
  light: string;
  /** People and things, cut out by `at`. */
  sprites: string;
  props: LoginProp[];
  people: LoginPerson[];
  /** Where the selected character stands: the middle of its feet. */
  stage?: { x: number; y: number; order: number };
}

/** A place in the sprite picture. */
export type Cut = [x: number, y: number];

/** A thing people walk behind or that moves. */
export interface LoginProp {
  x: number; y: number; width: number; height: number;
  /** Drawn before everything of a higher order. */
  order: number;
  frames: Cut[];
  frameMs: number;
}

export interface LoginPerson {
  width: number; height: number;
  /** From the corner of the tile to that of the picture. */
  dx: number; dy: number;
  /** North, east, south, west: standing first, then a stride. */
  poses: Cut[][];
  /** The tiles of the way, walked to the end and back. */
  path: [number, number][];
  /** The direction of someone whose way is one tile. */
  face: number;
  stepMs: number;
  /** Standing at either end. */
  restMs: number;
  /** How far along they are at the start. */
  startMs: number;
}

/** The order of whoever stands on a tile, between what lies there and the next tile. */
export const orderAt = (x: number, y: number): number => (y * 1000 + x) * 2 + 1;
