import { describe, expect, it } from 'vitest';
import { idle, mapFrame, type Button, type Mode } from '../lib/gamepad/mapping';
import { Direction } from '../lib/player';

const bindings = Array.from({length: 24}, (_, i) => String(i));
function driver(repeatSlots?: boolean[]) {
  let state = idle();
  return (buttons: Button[] | null, mode: Mode = 'game', now = 0, x = 0) => {
    state = mapFrame(state, buttons && { pressed: new Set(buttons), left: [x, 0], right: [0, 0] }, mode, bindings, now, repeatSlots);
    return state;
  };
}
describe('controller mapping', () => {
  it.each([[[], '0'], [['l1'], '6'], [['l2'], '12'], [['l1','l2'], '18']] as [Button[], string][])(
    'casts once on a new press with modifiers %j', (mods, words) => {
      const frame = driver();
      frame([]);
      expect(frame([...mods, 'cross']).actions).toEqual([{cast: words}]);
      expect(frame(['cross']).actions).toEqual([]);
      expect(frame(['l1', 'cross']).actions).toEqual([]);
    });
  it('requires release after activation, mode changes and reconnection', () => {
    const frame = driver();
    expect(frame(['cross','up']).held).toBeNull();
    frame([]);
    expect(frame(['up','cross']).held).toBe(Direction.North);
    expect(frame(['up','cross'], 'ui').actions).toEqual([]);
    expect(frame(['up','cross'], 'game').held).toBeNull();
    expect(frame(null).held).toBeNull();
    expect(frame(['cross','up']).actions).toEqual([]);
    expect(frame([], 'game', 0, .1).held).toBeNull();
    expect(frame([], 'game', 0, .6).held).toBe(Direction.East);
  });
  it('repeats UI navigation after a delay and suppresses game actions', () => {
    const frame = driver();
    frame([], 'ui');
    expect(frame(['right','r3'], 'ui').actions).toEqual([{focus: Direction.East}]);
    expect(frame(['right'], 'ui', 250).actions).toEqual([]);
    // A held direction is marked as a repeat, so Settings can tell it from a new press.
    expect(frame(['right'], 'ui', 380).actions).toEqual([{focus: Direction.East, repeat: true}]);
    expect(frame(['cross'], 'ui').actions).toEqual(['activate']);
    expect(frame(['circle'], 'ui').actions).toEqual(['back']);
    frame([], 'ui');
    expect(frame(['options'], 'ui').actions).toEqual(['menu']);
    expect(frame(['options','circle'], 'ui').actions).toEqual(['back']);
  });
});

it('retries an opted-in cast until release and disarms on layer, mode or device changes', () => {
  const options = Array<boolean>(24).fill(false);
  options[0] = true; options[6] = true;
  const frame = driver(options);
  frame([]);
  expect(frame(['cross']).actions).toEqual([{cast:'0'}]);
  expect(frame(['cross'],'game',60).actions).toEqual([]);
  expect(frame(['cross'],'game',120).actions).toEqual([{cast:'0'}]);
  expect(frame(['cross','l1'],'game',300).actions).toEqual([]);
  expect(frame(['cross'],'game',500).actions).toEqual([]);
  frame([]); expect(frame(['cross','l1']).actions).toEqual([{cast:'6'}]);
  frame(['cross','l1'],'ui'); expect(frame(['cross','l1'],'game',900).actions).toEqual([]);
  frame(null); expect(frame(['cross'],'game',1200).actions).toEqual([]);
});

it('opens phrases on L1 + Create once and releases movement', () => {
  const frame = driver();
  frame([]);
  expect(frame(['l1','create','up']).actions).toEqual(['phrases']);
  expect(frame(['l1','create']).actions).toEqual([]);
});

it('follows the newly pressed cardinal when rolling a shared hat across a diagonal', () => {
  let state = idle();
  const frame = (names: Button[]) => {
    state = mapFrame(state, {pressed:new Set(names),left:[0,0],right:[0,0],hatDiagonal:names.length === 2}, 'ui', [], 0);
    return state.actions;
  };
  frame([]);
  expect(frame(['up'])).toEqual([{focus:Direction.North}]);
  expect(frame(['up','right'])).toEqual([{focus:Direction.East}]);
  expect(frame(['up','right'])).toEqual([]);
  expect(frame(['right'])).toEqual([]);
  expect(frame(['up','right'])).toEqual([{focus:Direction.North}]);
});

it('dispatches a named slot action once and never casts or repeats it', () => {
  const bindings = ['action:next', 'action:stop'];
  const repeats = [true, true];
  let state = idle();
  const frame = (buttons: Button[], time: number) => {
    state = mapFrame(state, {pressed:new Set(buttons), left:[0,0],right:[0,0]}, 'game', bindings, time, repeats);
    return state.actions;
  };
  frame([],0);
  expect(frame(['cross'],50)).toEqual(['next']);
  expect(frame(['cross'],500)).toEqual([]);
  expect(frame(['circle'],700)).toEqual(['stop']);
});

describe('right stick turning', () => {
  function stick(initial: Mode = 'game') {
    let state = idle();
    const frame = (right: [number, number], mode: Mode = initial) => {
      state = mapFrame(state, {pressed:new Set(), left:[0,0], right}, mode, [], 0);
      return state.actions;
    };
    frame([0, 0]);
    return frame;
  }
  it('turns once per push and not again while held', () => {
    const frame = stick();
    expect(frame([1, 0])).toEqual([{turn: Direction.East}]);
    expect(frame([1, 0])).toEqual([]);
    expect(frame([.8, .1])).toEqual([]);
  });
  it('turns again after centring or changing direction', () => {
    const frame = stick();
    frame([1, 0]);
    expect(frame([0, 0])).toEqual([]);
    expect(frame([0, -1])).toEqual([{turn: Direction.North}]);
    expect(frame([1, 0])).toEqual([{turn: Direction.East}]);
  });
  it('picks the dominant axis for a diagonal and ignores a deadzone wobble', () => {
    const frame = stick();
    expect(frame([.2, .2])).toEqual([]);
    expect(frame([.7, -.9])).toEqual([{turn: Direction.North}]);
    expect(frame([.9, -.8])).toEqual([]);
  });
  it('keeps the latch between the release and push thresholds', () => {
    const frame = stick();
    frame([1, 0]);
    expect(frame([.45, 0])).toEqual([]);
    expect(frame([1, 0])).toEqual([]);
  });
  it('does not turn in UI mode, nor when the mode returns to game with the stick held', () => {
    const frame = stick('ui');
    expect(frame([1, 0], 'ui')).toEqual([]);
    expect(frame([1, 0], 'game')).toEqual([]);
    expect(frame([1, 0], 'game')).toEqual([]);
    frame([0, 0], 'game');
    expect(frame([0, 1], 'game')).toEqual([{turn: Direction.South}]);
  });
});

it('waits for the default L3 tap to end before selecting the next monster', () => {
  const frame = driver();
  frame([]);
  expect(frame(['l3'], 'game', 20).actions).toEqual([]);
  expect(frame([], 'game', 120).actions).toEqual(['next']);
});

it('dispatches a Quick chat slot once and stops the walk, leaving Create unchanged', () => {
  const bindings = Array<string>(24).fill('');
  bindings[8] = 'action:quick-chat';
  let state = idle();
  const frame = (buttons: Button[], time = 0) => {
    state = mapFrame(state, {pressed:new Set(buttons), left:[0,0],right:[0,0]}, 'game', bindings, time);
    return state;
  };
  frame([]);
  const press = frame(['l1','square','up']);
  expect(press.actions).toEqual(['quick-chat']);
  expect(press.held).toBeNull();
  expect(frame(['l1','square','up'],500).actions).toEqual([]);
  frame([]);
  expect(frame(['create']).actions).toEqual(['sheet']);
  frame([]);
  expect(frame(['l1','create']).actions).toEqual(['phrases']);
});
