import { describe, expect, it } from 'vitest';
import {
  CORNER_HOLD, DIAGONAL_CLAIM, DIAGONAL_DEAD, DIAGONAL_KEEP, DIAGONAL_PUSH, diagonalFromStick, diagonalOf, idle, mapFrame,
  type Button, type Mapping, type Mode,
} from '../lib/gamepad/mapping';
import { defaultGestures } from '../lib/gamepad/gestures';
import { Direction } from '../lib/player';
import type { WalkDirection } from '../lib/net/common/types';

const NE = 4, SE = 5, SW = 6, NW = 7;
const N = Direction.North, E = Direction.East, S = Direction.South, W = Direction.West;
type Stick = [number, number];

/** Drives mapFrame one frame at a time with buttons, the right stick and the left stick. `clock.now` is the time. */
function pad(gestures = defaultGestures(), clock = { now: 0 }) {
  let state = mapFrame(idle(), { pressed: new Set(), left: [0, 0], right: [0, 0] }, 'game', [], 0, undefined, gestures);
  return (buttons: Button[], right: Stick = [0, 0], left: Stick = [0, 0], mode: Mode = 'game', words: string[] = []) => {
    state = mapFrame(state, { pressed: new Set(buttons), left, right }, mode, words, clock.now, undefined, gestures);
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

describe('the left stick walks in eight directions', () => {
  /** The walks while the stick goes from place to place, one frame of 16 ms at each. */
  function walks(...places: Stick[]) {
    const clock = { now: 0 }, frame = pad(undefined, clock), seen: (WalkDirection | null)[] = [];
    for (const left of places) {
      clock.now += 16;
      const { held } = frame([], [0, 0], left);
      if (held !== (seen.at(-1) ?? null)) seen.push(held);
    }
    return seen;
  }
  const stay = (stick: Stick, frames = 10) => Array<Stick>(frames).fill(stick);

  it.each(four)('walks %i with the stick at %j', (walk, stick) => {
    expect(walks(...stay(stick))).toEqual([walk]);
  });

  it.each([[NE, 45], [SE, 135], [SW, 225], [NW, 315]])('walks %i in the corner at %i degrees, without a straight step first', (walk, degrees) => {
    expect(walks(polar(degrees, .2), polar(degrees, .5), polar(degrees, .8), ...stay(polar(degrees)))).toEqual([walk]);
  });

  it('rests inside the dead zone, so a worn stick off centre neither walks nor keeps walking', () => {
    expect(walks(...stay([.2, -.2]))).toEqual([]);
    expect(walks([0, -1], ...stay([.2, 0]))).toEqual([N, null]);
  });

  it('a light push does not flicker between walking and standing', () => {
    expect(walks(...[.3, .36, .33, .36, .3, .34].map((size): Stick => [0, -size]))).toEqual([N]);
  });

  it('a quick flick past the middle turns', () => {
    expect(walks([0, -1], [.9, .3])).toEqual([N, E]);
    expect(walks([1, 0], [-.2, -.7])).toEqual([E, N]);
  });

  it('a click of the stick starts no walk, also not afterwards', () => {
    const clock = { now: 0 }, frame = pad(undefined, clock);
    for (let i = 0; i < 10; i++) { clock.now += 16; expect(frame(['l3'], [0, 0], polar(45, .5)).held).toBeNull(); }
    clock.now += 16;
    expect(frame([]).held).toBeNull();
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
    const circle = Array.from({ length: 31 }, (_, i) => polar(i * 12));
    expect(walks(...circle)).toEqual([N, E, S, W, N]);
  });
});

describe('the D-pad walks diagonally with two directions held together', () => {
  it.each(corners)('walks %i with %j', (walk, buttons) => {
    const clock = { now: 0 }, frame = pad(undefined, clock);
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
    const clock = { now: 0 }, frame = pad(undefined, clock);
    const seen: (WalkDirection | null)[] = [];
    for (const buttons of [['up'], ['up', 'right'], ['up', 'right'], ['right'], ['right']] as Button[][]) {
      seen.push(frame(buttons).held);
      clock.now += 30;
    }
    expect(seen).toEqual([N, N, N, E, E]);
  });

  it('releasing both, one a moment later, ends the diagonal without a straight step', () => {
    const clock = { now: 0 }, frame = pad(undefined, clock);
    frame(['up', 'right']);
    clock.now = 500;
    expect(frame(['up']).held).toBe(NE);
    clock.now = 530;
    expect(frame([]).held).toBeNull();
  });

  it('keeping one of them walks straight on', () => {
    const clock = { now: 0 }, frame = pad(undefined, clock);
    frame(['up', 'right']);
    clock.now = 500;
    frame(['up']);
    clock.now += CORNER_HOLD;
    expect(frame(['up']).held).toBe(N);
  });

  it('an unrelated press turns at once', () => {
    const clock = { now: 0 }, frame = pad(undefined, clock);
    expect(frame(['up', 'right']).held).toBe(NE);
    clock.now = 500;
    expect(frame(['down']).held).toBe(S);
    clock.now = 1000;
    frame(['up']);
    clock.now = 1500;
    expect(frame(['down', 'left']).held).toBe(SW);
  });

  it('opposite directions on a worn pad keep the walk that was going', () => {
    const clock = { now: 0 }, frame = pad(undefined, clock);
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
    const gestures = defaultGestures();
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

/** The compass angle of each diagonal, clockwise from north. */
const angles: [WalkDirection, number][] = [[NE, 45], [SE, 135], [SW, 225], [NW, 315]];

describe('diagonalFromStick: the nearest diagonal, or nothing near a straight direction', () => {
  it('chooses the right one of the four in every direction, and never the wrong one', () => {
    for (let degrees = 0; degrees < 360; degrees++) {
      const [walk, middle] = angles[Math.floor(degrees / 90)];
      const clear = Math.abs(degrees - middle) < 45 - DIAGONAL_DEAD;
      const straight = Math.abs(degrees - middle) > 45 - DIAGONAL_DEAD;
      const chosen = diagonalFromStick(polar(degrees), null);
      if (clear) expect(chosen).toBe(walk);
      if (straight) expect(chosen).toBeNull();
    }
  });

  it('needs a real push to start, not a resting thumb', () => {
    expect(diagonalFromStick(polar(45, DIAGONAL_PUSH - .01), null)).toBeNull();
    expect(diagonalFromStick(polar(45, DIAGONAL_PUSH + .01), null)).toBe(NE);
  });

  it('keeps the chosen diagonal through a wobble at its border, and lets go when almost straight', () => {
    const between = (DIAGONAL_DEAD + DIAGONAL_KEEP) / 2;
    expect(diagonalFromStick(polar(between), null)).toBeNull();
    expect(diagonalFromStick(polar(between), NE)).toBe(NE);
    expect(diagonalFromStick(polar(DIAGONAL_KEEP - 1), NE)).toBeNull();
    // Past the straight direction the next diagonal has to be clear again.
    expect(diagonalFromStick(polar(-between), NE)).toBeNull();
    expect(diagonalFromStick(polar(-DIAGONAL_DEAD - 1), NE)).toBe(NW);
  });
});

describe('L2 and the right stick walk diagonally (#778)', () => {
  it.each(angles)('walks %i with the stick at %i degrees, and stops when it is let go', (walk, degrees) => {
    const frame = pad();
    frame(['l2']);
    for (let i = 0; i < 5; i++) {
      const state = frame(['l2'], polar(degrees));
      expect(state.held).toBe(walk);
      expect(state.actions).toEqual([]);
    }
    expect(frame(['l2']).held).toBeNull();
    expect(frame([]).actions).toEqual([]);
  });

  it('waits while the stick is almost straight, without turning', () => {
    const frame = pad();
    frame(['l2']);
    for (const degrees of [0, 90, 180, 270]) {
      const state = frame(['l2'], polar(degrees + 10));
      expect(state.held).toBeNull();
      expect(state.actions).toEqual([]);
    }
    expect(frame(['l2'], polar(45)).held).toBe(NE);
  });

  it('wins over the left stick and the D-pad, which walk on after it', () => {
    const frame = pad();
    for (const [buttons, left] of [[[], [0, 1]], [['down'], [0, 0]]] as [Button[], Stick][]) {
      expect(frame([...buttons, 'l2'], [0, 0], left).held).toBe(S);
      expect(frame([...buttons, 'l2'], polar(45), left).held).toBe(NE);
      // Almost straight: nothing is chosen, so the other walk goes on.
      expect(frame([...buttons, 'l2'], polar(0), left).held).toBe(S);
      expect(frame([...buttons, 'l2'], [0, 0], left).held).toBe(S);
      frame([]);
    }
  });

  it('letting go of L2 with the stick still pushed stops, and neither turns nor casts', () => {
    const frame = pad(), words = Array(24).fill('exura') as string[];
    frame(['l2']);
    expect(frame(['l2'], polar(45)).held).toBe(NE);
    for (const right of [polar(45), polar(90), polar(180)]) {
      const state = frame([], right, [0, 0], 'game', words);
      expect(state.held).toBeNull();
      expect(state.actions).toEqual([]);
    }
    // Let go once, the stick aims again.
    frame([]);
    expect(frame([], [1, 0]).actions).toEqual([{ turn: E }]);
  });

  it('casts the L2 spells as before, standing and while walking diagonally', () => {
    const words = Array.from({ length: 24 }, (_, i) => 'spell ' + i);
    const frame = pad();
    frame(['l2'], [0, 0], [0, 0], 'game', words);
    expect(frame(['l2', 'cross'], [0, 0], [0, 0], 'game', words).actions).toEqual([{ cast: 'spell 12' }]);
    frame(['l2'], [0, 0], [0, 0], 'game', words);
    const both = frame(['l2', 'r1'], polar(135), [0, 0], 'game', words);
    expect(both.actions).toEqual([{ cast: 'spell 16' }]);
    expect(both.held).toBe(SE);
    // L2 up first, the spell button still down: nothing more is cast.
    expect(frame(['r1'], polar(135), [0, 0], 'game', words).actions).toEqual([]);
    expect(frame([], [0, 0], [0, 0], 'game', words).actions).toEqual([]);
  });

  it('a stick that was aiming before L2 keeps its aim and walks nowhere until it is let go', () => {
    const clock = { now: 0 }, frame = pad(undefined, clock);
    expect(frame([], polar(80)).actions).toEqual([{ turn: E }]);
    clock.now = DIAGONAL_CLAIM;
    for (const right of [polar(80), polar(45), polar(180)]) {
      const state = frame(['l2'], right);
      expect(state.held).toBeNull();
      expect(state.actions).toEqual([]);
    }
    expect(frame([], polar(180)).actions).toEqual([]);
    frame(['l2']);
    expect(frame(['l2'], polar(45)).held).toBe(NE);
  });

  it('still turns to the remembered side before an L2 spell aimed where you face', () => {
    const clock = { now: 0 }, frame = pad(undefined, clock);
    frame([], [1, 0], [0, -1]);
    clock.now = 1000;
    const words = Array(24).fill('exevo flam hur') as string[];
    const wave = frame(['l2', 'cross'], [1, 0], [0, -1], 'game', words);
    expect(wave.held).toBe(N);
    expect(wave.actions).toEqual([{ turn: E }, { cast: 'exevo flam hur' }]);
  });

  it('counts a stick that moved a moment before L2 was down, and forgets where it seemed to look', () => {
    const clock = { now: 0 }, frame = pad(undefined, clock);
    frame([], [0, 0], [0, -1]);
    frame([], polar(50), [0, -1]);
    clock.now = DIAGONAL_CLAIM - 1;
    expect(frame(['l2'], polar(50), [0, -1]).held).toBe(NE);
    expect(frame([], [0, 0]).actions).toEqual([]);
  });

  it('does nothing in a menu, nor when the game comes back with the stick still pushed', () => {
    const mode = 'ui';
    const frame = pad();
    frame(['l2'], [0, 0], [0, 0], mode);
    expect(frame(['l2'], polar(45), [0, 0], mode).held).toBeNull();
    expect(frame(['l2'], polar(45)).held).toBeNull();
    expect(frame(['l2'], polar(45)).held).toBeNull();
    frame(['l2']);
    expect(frame(['l2'], polar(45)).held).toBe(NE);
    // A walk cut short by a screen needs a new push, too.
    expect(frame(['l2'], polar(45), [0, 0], mode).held).toBeNull();
    const back = frame(['l2'], polar(45));
    expect(back.held).toBeNull();
    expect(turns(back)).toEqual([]);
  });

  it('does not walk when the stick slips while R3 is clicked', () => {
    const frame = pad();
    frame(['l2', 'r3']);
    expect(frame(['l2', 'r3'], polar(45)).held).toBeNull();
    expect(frame(['l2'], polar(45)).held).toBeNull();
    // Also when it had begun to move just before the click.
    frame([]);
    expect(frame(['l2'], [.32, -.32]).held).toBeNull();
    expect(frame(['l2', 'r3'], [.65, -.65]).held).toBeNull();
    // A walk that had begun goes on.
    frame([]);
    expect(frame(['l2'], polar(45)).held).toBe(NE);
    expect(frame(['l2', 'r3'], polar(45)).held).toBe(NE);
  });

  it('works when the stick is bound to spells, and casts none of them', () => {
    const gestures = defaultGestures();
    gestures.stickNorth = { press: 'exura', hold: 'exura gran' };
    gestures.stickEast = { press: 'exura', hold: '' };
    const clock = { now: 0 }, frame = pad(gestures, clock);
    // The stick a moment ahead of L2 has not chosen its spell yet: it will not.
    frame([], polar(30));
    clock.now = 50;
    const state = frame(['l2'], polar(45));
    expect(state.held).toBe(NE);
    expect(state.actions).toEqual([]);
    clock.now = 2000;
    expect(frame(['l2'], polar(45)).actions).toEqual([]);
    expect(frame([], polar(45)).actions).toEqual([]);
    expect(frame([]).actions).toEqual([]);
    expect(frame([], [1, 0]).actions).toEqual([{ cast: 'exura' }]);
  });

  it('a push that already cast its spell does not become a diagonal as well', () => {
    const gestures = defaultGestures();
    gestures.stickEast = { press: 'exura', hold: '' };
    const clock = { now: 0 }, frame = pad(gestures, clock);
    expect(frame([], polar(60)).actions).toEqual([{ cast: 'exura' }]);
    clock.now = 16;
    const state = frame(['l2'], polar(60));
    expect(state.held).toBeNull();
    expect(state.actions).toEqual([]);
    frame(['l2']);
    expect(frame(['l2'], polar(60)).held).toBe(NE);
  });

  it.each(['l2', 'r3'] as const)('%s taking the push cancels the binding it was holding for', button => {
    const gestures = defaultGestures();
    gestures.r3 = { press: '', hold: '' };
    gestures.stickEast = { press: 'exura', hold: 'exura gran' };
    const clock = { now: 0 }, frame = pad(gestures, clock);
    frame([], [1, 0]);
    clock.now = 200;
    expect(frame([button], [1, 0]).actions).toEqual([]);
    clock.now = 600;
    expect(frame([button], [1, 0]).actions).toEqual([]);
    expect(frame([], [1, 0]).actions).toEqual([]);
    expect(frame([]).actions).toEqual([]);
  });

  it('claiming a push for a diagonal leaves the other gestures alone', () => {
    const clock = { now: 0 }, frame = pad(undefined, clock);
    frame(['l3']);
    clock.now = 400;
    frame(['l3'], polar(45));
    clock.now = 416;
    // The touchpad goes down on the very frame that L2 claims the push.
    const claim = frame(['l3', 'l2', 'touchpad'], polar(45));
    expect(claim.walk).toBe(NE);
    clock.now = 500;
    expect(frame(['l3', 'l2', 'touchpad'], polar(45)).actions).toEqual(['stop']);
    clock.now = 540;
    expect(frame(['l3', 'l2'], polar(45)).actions).toEqual(['inventory']);
  });
});
