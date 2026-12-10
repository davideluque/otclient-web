import { describe, expect, it } from 'vitest';
import {
  STEER_PUSH, STEER_RELEASE, diagonalOf, idle, mapFrame, steerSide, type Button, type Mode,
} from '../lib/gamepad/mapping';
import { defaultGestures } from '../lib/gamepad/gestures';
import { Direction } from '../lib/player';

const NE = 4, SE = 5, SW = 6, NW = 7;

/** Drives mapFrame one frame at a time with buttons, the left stick and the right stick. */
function pad(gestures = defaultGestures(false)) {
  let state = mapFrame(idle(), { pressed: new Set(), left: [0, 0], right: [0, 0] }, 'game', [], 0, undefined, gestures);
  return (buttons: Button[], right: [number, number] = [0, 0], left: [number, number] = [0, 0], mode: Mode = 'game') => {
    state = mapFrame(state, { pressed: new Set(buttons), left, right }, mode, [], 0, undefined, gestures);
    return state;
  };
}

describe('diagonalOf', () => {
  it('combines a walk with a perpendicular side, in either order', () => {
    expect(diagonalOf(Direction.North, Direction.East)).toBe(NE);
    expect(diagonalOf(Direction.East, Direction.North)).toBe(NE);
    expect(diagonalOf(Direction.South, Direction.East)).toBe(SE);
    expect(diagonalOf(Direction.West, Direction.South)).toBe(SW);
    expect(diagonalOf(Direction.North, Direction.West)).toBe(NW);
    expect(diagonalOf(Direction.North, Direction.South)).toBeNull();
  });
});

describe('steerSide', () => {
  it.each([
    [Direction.North, [1, 0], Direction.East], [Direction.North, [-1, 0], Direction.West],
    [Direction.South, [1, 0], Direction.East], [Direction.South, [-1, 0], Direction.West],
    [Direction.East, [0, 1], Direction.South], [Direction.East, [0, -1], Direction.North],
    [Direction.West, [0, 1], Direction.South], [Direction.West, [0, -1], Direction.North],
  ] as const)('walking %i with the stick at %j steers to %i', (walk, right, side) => {
    expect(steerSide(walk, right, null)).toBe(side);
  });

  it('ignores a push along the walking axis', () => {
    expect(steerSide(Direction.North, [0, -1], null)).toBeNull();
    expect(steerSide(Direction.North, [0, 1], null)).toBeNull();
    expect(steerSide(Direction.East, [1, 0], null)).toBeNull();
  });

  it('only counts the sideways part, wherever the stick is on the other axis', () => {
    expect(steerSide(Direction.North, [STEER_PUSH, -1], null)).toBe(Direction.East);
    expect(steerSide(Direction.North, [STEER_PUSH - .01, 0], null)).toBeNull();
  });

  it('holds between the release and push margins and lets go below the release', () => {
    const between = (STEER_PUSH + STEER_RELEASE) / 2;
    expect(steerSide(Direction.North, [between, 0], null)).toBeNull();
    expect(steerSide(Direction.North, [between, 0], Direction.East)).toBe(Direction.East);
    expect(steerSide(Direction.North, [STEER_RELEASE - .01, 0], Direction.East)).toBeNull();
    // The latch is per side: a push the other way must reach the full margin.
    expect(steerSide(Direction.North, [-between, 0], Direction.East)).toBeNull();
  });
});

describe('right-stick steering in mapFrame', () => {
  it('bends a D-pad walk to the diagonal and returns straight when released', () => {
    const frame = pad();
    expect(frame(['up']).held).toBe(Direction.North);
    expect(frame(['up'], [1, 0]).held).toBe(NE);
    expect(frame(['up'], [-1, 0]).held).toBe(NW);
    expect(frame(['up'], [0, 0]).held).toBe(Direction.North);
    expect(frame(['right'], [0, 1]).held).toBe(SE);
    expect(frame(['left'], [0, 1]).held).toBe(SW);
  });

  it('bends a left-stick walk the same way', () => {
    const frame = pad();
    expect(frame([], [1, 0], [0, -1]).held).toBe(NE);
  });

  it('does not turn the character while it steers a walk, nor when the walk ends with the stick held', () => {
    const frame = pad();
    frame(['up']);
    expect(frame(['up'], [1, 0]).actions).toEqual([]);
    expect(frame([], [1, 0]).actions).toEqual([]);
    expect(frame([], [1, 0]).held).toBeNull();
    frame([], [0, 0]);
    // Standing, the stick turns again.
    expect(frame([], [1, 0]).actions).toEqual([{ turn: Direction.East }]);
  });

  it('turns first and then steps diagonally when the stick comes before the walk', () => {
    const frame = pad();
    expect(frame([], [1, 0]).actions).toEqual([{ turn: Direction.East }]);
    const walking = frame(['up'], [1, 0]);
    expect(walking.actions).toEqual([]);
    expect(walking.held).toBe(NE);
  });

  it('keeps walking straight with the stick centred', () => {
    const frame = pad();
    for (let i = 0; i < 3; i++) expect(frame(['up']).held).toBe(Direction.North);
  });

  it('does not steer when a stick gesture is bound to something other than turning', () => {
    const gestures = defaultGestures(false);
    gestures.stickEast = { press: 'exura', hold: '' };
    const frame = pad(gestures);
    frame(['up']);
    const state = frame(['up'], [1, 0]);
    expect(state.held).toBe(Direction.North);
    expect(state.actions).toEqual([{ cast: 'exura' }]);
  });

  it('does not steer in UI mode', () => {
    const frame = pad();
    frame([], [0, 0], [0, 0], 'ui');
    expect(frame(['up'], [1, 0], [0, 0], 'ui').held).toBeNull();
  });
});
