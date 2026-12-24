import { describe, expect, it } from 'vitest';
import {
  CORNER_HOLD, STEER_PUSH, STEER_RELEASE, diagonalOf, idle, mapFrame, steerSide, walkFromStick,
  type Button, type Mapping, type Mode,
} from '../lib/gamepad/mapping';
import { defaultGestures } from '../lib/gamepad/gestures';
import { Direction } from '../lib/player';
import type { WalkDirection } from '../lib/net/common/types';

const NE = 4, SE = 5, SW = 6, NW = 7;
const N = Direction.North, E = Direction.East, S = Direction.South, W = Direction.West;
type Stick = [number, number];

/** Drives mapFrame one frame at a time with buttons, the right stick and the left stick. `clock.now` is the time. */
function pad(gestures = defaultGestures(false), bend = false, clock = { now: 0 }) {
  let state = mapFrame(idle(), { pressed: new Set(), left: [0, 0], right: [0, 0] }, 'game', [], 0, undefined, gestures, bend);
  return (buttons: Button[], right: Stick = [0, 0], left: Stick = [0, 0], mode: Mode = 'game', words: string[] = []) => {
    state = mapFrame(state, { pressed: new Set(buttons), left, right }, mode, words, clock.now, undefined, gestures, bend);
    return state;
  };
}
const polar = (degrees: number, size = 1): Stick => {
  const r = degrees * Math.PI / 180;
  return [Math.sin(r) * size, -Math.cos(r) * size];
};
const turns = (state: Mapping) => state.actions.filter(a => typeof a === 'object' && 'turn' in a);
/** The left stick pushed toward each walk direction. */
const four: [WalkDirection, Stick][] = [[N, [0, -1]], [E, [1, 0]], [S, [0, 1]], [W, [-1, 0]]];
/** Two neighbouring D-pad directions and the diagonal they mean. */
const corners: [WalkDirection, Button[]][] = [
  [NE, ['up', 'right']], [SE, ['down', 'right']], [SW, ['down', 'left']], [NW, ['up', 'left']],
];

describe('diagonalOf', () => {
  it('combines a walk with a perpendicular side, in either order', () => {
    expect(diagonalOf(N, E)).toBe(NE);
    expect(diagonalOf(E, N)).toBe(NE);
    expect(diagonalOf(S, E)).toBe(SE);
    expect(diagonalOf(W, S)).toBe(SW);
    expect(diagonalOf(N, W)).toBe(NW);
    expect(diagonalOf(N, S)).toBeNull();
  });
});

describe('walkFromStick: the left stick walks in four directions', () => {
  it.each(four)('walks %i with the stick at %j', (walk, stick) => {
    expect(walkFromStick(stick, null)).toBe(walk);
  });

  it('never walks diagonally, wherever the stick is and whatever it did before', () => {
    for (const before of [null, N, E, S, W]) {
      for (const size of [.36, .6, 1]) {
        for (let degrees = 0; degrees < 360; degrees++) {
          expect([N, E, S, W]).toContain(walkFromStick(polar(degrees, size), before));
        }
      }
    }
  });

  it('rests inside the dead zone, so a worn stick off centre neither walks nor keeps walking', () => {
    expect(walkFromStick([.2, -.2], null)).toBeNull();
    expect(walkFromStick([.2, 0], N)).toBeNull();
  });

  it('a light push does not flicker between walking and standing', () => {
    let walk: Direction | null = null;
    const seen: (Direction | null)[] = [];
    for (const size of [.3, .36, .33, .36, .3, .34]) { walk = walkFromStick([0, -size], walk); seen.push(walk); }
    expect(seen).toEqual([null, N, N, N, N, N]);
  });

  it('stays steady with a thumb that wobbles across the corner', () => {
    let walk: Direction | null = N;
    for (let i = 0; i < 40; i++) {
      walk = walkFromStick(polar(i % 2 ? 53 : 35, .8), walk);
      expect(walk).toBe(N);
    }
  });

  it('a quick flick past the middle turns, even toward a corner', () => {
    expect(walkFromStick([.8, .6], N)).toBe(E);
    expect(walkFromStick([.6, .8], N)).toBe(S);
    expect(walkFromStick([-.6, -.7], E)).toBe(N);
  });

  it('a stick pushed in a menu and eased back does not walk when the menu closes', () => {
    const frame = pad();
    frame([], [0, 0], [0, -1], 'ui');
    frame([], [0, 0], [0, -.3], 'ui');
    expect(frame([], [0, 0], [0, -.3]).held).toBeNull();
    expect(frame([], [0, 0], [0, -.3]).held).toBeNull();
    frame([]);
    expect(frame([], [0, 0], [0, -1]).held).toBe(N);
  });

  it('rolling a full circle turns exactly once per side, in order', () => {
    const seen: (Direction | null)[] = [];
    let walk: Direction | null = N;
    for (let degrees = 0; degrees <= 360; degrees += 3) {
      const next = walkFromStick(polar(degrees), walk);
      if (next !== walk) seen.push(next);
      walk = next;
    }
    expect(seen).toEqual([E, S, W, N]);
  });
});

describe('the D-pad walks diagonally with two directions held together', () => {
  it.each(corners)('walks %i with %j', (walk, buttons) => {
    const clock = { now: 0 }, frame = pad(undefined, false, clock);
    expect(frame([buttons[0]]).held).toBeLessThan(4);
    const first = frame([buttons[0]]).held;
    clock.now = 1000;
    expect(frame(buttons).held).toBe(first);
    clock.now += CORNER_HOLD - 1;
    expect(frame(buttons).held).toBe(first);
    clock.now += 1;
    expect(frame(buttons).held).toBe(walk);
    clock.now += 5000;
    expect(frame(buttons).held).toBe(walk);
  });

  it('starts diagonally at once when both are pressed together from standing', () => {
    expect(pad()(['up', 'right']).held).toBe(NE);
  });

  it('a thumb rolling from up to right turns without a diagonal step', () => {
    const clock = { now: 0 }, frame = pad(undefined, false, clock);
    const seen: (WalkDirection | null)[] = [];
    for (const buttons of [['up'], ['up', 'right'], ['up', 'right'], ['right'], ['right']] as Button[][]) {
      seen.push(frame(buttons).held);
      clock.now += 30;
    }
    expect(seen).toEqual([N, N, N, E, E]);
  });

  it('releasing both, one a moment later, ends the diagonal without a straight step', () => {
    const clock = { now: 0 }, frame = pad(undefined, false, clock);
    frame(['up', 'right']);
    clock.now = 500;
    expect(frame(['up']).held).toBe(NE);
    clock.now = 530;
    expect(frame([]).held).toBeNull();
  });

  it('keeping one of them walks straight on', () => {
    const clock = { now: 0 }, frame = pad(undefined, false, clock);
    frame(['up', 'right']);
    clock.now = 500;
    frame(['up']);
    clock.now += CORNER_HOLD;
    expect(frame(['up']).held).toBe(N);
  });

  it('an unrelated press turns at once', () => {
    const clock = { now: 0 }, frame = pad(undefined, false, clock);
    expect(frame(['up', 'right']).held).toBe(NE);
    clock.now = 500;
    expect(frame(['down']).held).toBe(S);
    clock.now = 1000;
    frame(['up']);
    clock.now = 1500;
    expect(frame(['down', 'left']).held).toBe(SW);
  });

  it('opposite directions on a worn pad keep the walk that was going', () => {
    const clock = { now: 0 }, frame = pad(undefined, false, clock);
    frame(['right']);
    clock.now = 500;
    expect(frame(['left', 'right']).held).toBe(E);
  });
});

describe('each stick has one job (#705)', () => {
  it.each(four)('rolling the right stick in full circles does not change a %i walk', (walk, left) => {
    const frame = pad();
    for (let turn = 0; turn < 2; turn++) {
      for (let degrees = 0; degrees < 360; degrees += 15) {
        const state = frame([], polar(degrees), left);
        expect(state.held).toBe(walk);
        expect(turns(state)).toEqual([]);
      }
    }
    // A wavering stick around half way changes nothing either.
    for (let i = 0; i < 20; i++) expect(frame([], [i % 2 ? .55 : .45, 0], left).held).toBe(walk);
  });

  it('rolls the right stick while the D-pad walks, too', () => {
    const frame = pad();
    for (let degrees = 0; degrees < 720; degrees += 15) expect(frame(['up'], polar(degrees)).held).toBe(N);
  });

  it('walks with the left stick alone and turns in place with the right stick alone', () => {
    const frame = pad();
    expect(frame([], [0, 0], [0, -1]).held).toBe(N);
    frame([]);
    const turning = frame([], [1, 0]);
    expect(turning.held).toBeNull();
    expect(turning.actions).toEqual([{ turn: E }]);
  });

  it('left first, then right: walks straight, then faces the right stick when the walk stops', () => {
    const frame = pad();
    frame([], [0, 0], [0, -1]);
    const looking = frame([], [1, 0], [0, -1]);
    expect(looking.held).toBe(N);
    expect(looking.actions).toEqual([]);
    const stopped = frame([], [1, 0]);
    expect(stopped.held).toBeNull();
    expect(stopped.actions).toEqual([{ turn: E }]);
    // Still held, the stick has turned once; it does not repeat.
    expect(frame([], [1, 0]).actions).toEqual([]);
    // Standing with the stick held, pushing another way faces that way.
    expect(frame([], [0, 1]).actions).toEqual([{ turn: S }]);
    frame([]);
    expect(frame([], [-1, 0]).actions).toEqual([{ turn: W }]);
  });

  it('right first, then left: turns, walks along the left stick, and faces right again when it stops', () => {
    const frame = pad();
    expect(frame([], [1, 0]).actions).toEqual([{ turn: E }]);
    const walking = frame([], [1, 0], [0, -1]);
    expect(walking.held).toBe(N);
    expect(walking.actions).toEqual([]);
    expect(frame([], [1, 0]).actions).toEqual([{ turn: E }]);
  });

  it('both at once, and both released at once', () => {
    const frame = pad();
    const both = frame([], [-1, 0], [0, 1]);
    expect(both.held).toBe(S);
    expect(both.actions).toEqual([]);
    const released = frame([]);
    expect(released.held).toBeNull();
    expect(released.actions).toEqual([{ turn: W }]);
    expect(frame([]).actions).toEqual([]);
  });

  it('right released first: keeps walking without a jump, then faces the remembered side', () => {
    const frame = pad();
    frame([], [1, 0], [0, -1]);
    for (let i = 0; i < 3; i++) {
      const state = frame([], [0, 0], [0, -1]);
      expect(state.held).toBe(N);
      expect(state.actions).toEqual([]);
    }
    expect(frame([]).actions).toEqual([{ turn: E }]);
  });

  it('a walk without touching the right stick ends without a turn', () => {
    const frame = pad();
    frame([], [0, 0], [0, -1]);
    expect(frame([]).actions).toEqual([]);
  });

  it('the D-pad and the right stick work the same way as the left stick', () => {
    const frame = pad();
    frame(['up']);
    expect(frame(['up'], [0, 1]).held).toBe(N);
    expect(frame([]).actions).toEqual([{ turn: S }]);
  });

  it('the D-pad wins over the left stick', () => {
    const frame = pad();
    expect(frame(['up'], [0, 0], [1, 0]).held).toBe(N);
  });

  it('turns to the remembered side just before a spell aimed where you face', () => {
    const frame = pad();
    frame([], [1, 0], [0, -1]);
    const wave = frame(['cross'], [1, 0], [0, -1], 'game', ['exevo flam hur']);
    expect(wave.held).toBe(N);
    expect(wave.actions).toEqual([{ turn: E }, { cast: 'exevo flam hur' }]);
  });

  it('does not turn before a spell that ignores facing', () => {
    const frame = pad();
    frame([], [1, 0], [0, -1]);
    expect(frame(['cross'], [1, 0], [0, -1], 'game', ['exura']).actions).toEqual([{ cast: 'exura' }]);
  });

  it('does not turn while R3 is clicked, even if the stick slips', () => {
    const frame = pad();
    frame(['r3']);
    expect(turns(frame(['r3'], [1, 0]))).toEqual([]);
    // Still pushed after the click: nothing until the stick is let go.
    expect(turns(frame([], [1, 0]))).toEqual([]);
    frame([]);
    expect(frame([], [1, 0]).actions).toEqual([{ turn: E }]);
  });

  it('clicking L3 does not start a walk nor change its direction', () => {
    const frame = pad();
    expect(frame(['l3'], [0, 0], [1, 0]).held).toBeNull();
    frame([]);
    frame([], [0, 0], [0, -1]);
    expect(frame(['l3'], [0, 0], [1, 0]).held).toBe(N);
  });

  it('a right stick bound to another job keeps it while walking', () => {
    const gestures = defaultGestures(false);
    gestures.stickEast = { press: 'exura', hold: '' };
    const frame = pad(gestures);
    frame(['up']);
    const state = frame(['up'], [1, 0]);
    expect(state.held).toBe(N);
    expect(state.actions).toEqual([{ cast: 'exura' }]);
    expect(frame([]).actions).toEqual([]);
  });

  it('does not walk or turn in UI mode', () => {
    const frame = pad();
    frame([], [0, 0], [0, 0], 'ui');
    const state = frame(['up'], [1, 0], [0, 0], 'ui');
    expect(state.held).toBeNull();
    expect(turns(state)).toEqual([]);
  });

  it('forgets the look when a menu takes over', () => {
    const frame = pad();
    frame([], [1, 0], [0, -1]);
    expect(turns(frame([], [1, 0], [0, -1], 'ui'))).toEqual([]);
    frame([], [0, 0], [0, 0], 'ui');
    expect(frame([]).actions).toEqual([]);
  });
});

describe('steerSide ("Walk diagonally with the right stick")', () => {
  it.each([
    [N, [1, 0], E], [N, [-1, 0], W], [S, [1, 0], E], [S, [-1, 0], W],
    [E, [0, 1], S], [E, [0, -1], N], [W, [0, 1], S], [W, [0, -1], N],
  ] as const)('walking %i with the stick at %j steers to %i', (walk, right, side) => {
    expect(steerSide(walk, right, null)).toBe(side);
  });

  it('ignores a push along the walking axis', () => {
    expect(steerSide(N, [0, -1], null)).toBeNull();
    expect(steerSide(N, [0, 1], null)).toBeNull();
    expect(steerSide(E, [1, 0], null)).toBeNull();
  });

  it('only counts the sideways part, wherever the stick is on the other axis', () => {
    expect(steerSide(N, [STEER_PUSH, -1], null)).toBe(E);
    expect(steerSide(N, [STEER_PUSH - .01, 0], null)).toBeNull();
  });

  it('holds between the release and push margins and lets go below the release', () => {
    const between = (STEER_PUSH + STEER_RELEASE) / 2;
    expect(steerSide(N, [between, 0], null)).toBeNull();
    expect(steerSide(N, [between, 0], E)).toBe(E);
    expect(steerSide(N, [STEER_RELEASE - .01, 0], E)).toBeNull();
    // The latch is per side: a push the other way must reach the full margin.
    expect(steerSide(N, [-between, 0], E)).toBeNull();
  });
});

describe('bending the walk in mapFrame (opt-in)', () => {
  it('is off by default', () => {
    const frame = pad();
    frame(['up']);
    expect(frame(['up'], [1, 0]).held).toBe(N);
  });

  it('bends a D-pad walk to the diagonal and returns straight when released', () => {
    const frame = pad(undefined, true);
    expect(frame(['up']).held).toBe(N);
    expect(frame(['up'], [1, 0]).held).toBe(NE);
    expect(frame(['up'], [-1, 0]).held).toBe(NW);
    expect(frame(['up'], [0, 0]).held).toBe(N);
    expect(frame(['right'], [0, 1]).held).toBe(SE);
    expect(frame(['left'], [0, 1]).held).toBe(SW);
  });

  it('bends a left-stick walk the same way', () => {
    const frame = pad(undefined, true);
    expect(frame([], [1, 0], [0, -1]).held).toBe(NE);
  });

  it('does not turn the character while it steers a walk, nor when the walk ends with the stick held', () => {
    const frame = pad(undefined, true);
    frame(['up']);
    expect(frame(['up'], [1, 0]).actions).toEqual([]);
    expect(frame([], [1, 0]).actions).toEqual([]);
    expect(frame([], [1, 0]).held).toBeNull();
    frame([], [0, 0]);
    expect(frame([], [1, 0]).actions).toEqual([{ turn: E }]);
  });

  it('turns first and then steps diagonally when the stick comes before the walk', () => {
    const frame = pad(undefined, true);
    expect(frame([], [1, 0]).actions).toEqual([{ turn: E }]);
    const walking = frame(['up'], [1, 0]);
    expect(walking.actions).toEqual([]);
    expect(walking.held).toBe(NE);
  });

  it('does not steer when a stick gesture is bound to something other than turning', () => {
    const gestures = defaultGestures(false);
    gestures.stickEast = { press: 'exura', hold: '' };
    const frame = pad(gestures, true);
    frame(['up']);
    const state = frame(['up'], [1, 0]);
    expect(state.held).toBe(N);
    expect(state.actions).toEqual([{ cast: 'exura' }]);
  });
});
