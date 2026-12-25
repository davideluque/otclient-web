import { describe, expect, it } from 'vitest';
import { idle, mapFrame, type Button, type Mode, type Snapshot } from '../lib/gamepad/mapping';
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

it('opens the list of controls on L1 + Create once and releases movement', () => {
  const frame = driver();
  frame([]);
  expect(frame(['l1','create','up']).actions).toEqual(['sheet']);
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

it('dispatches a quick phrases slot once and stops the walk', () => {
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
});

describe('Create (#508)', () => {
  function create(mode: 'game' | 'pane' | 'ui' = 'game') {
    let state = idle();
    const frame = (buttons: Button[], time: number, now = mode) => {
      state = mapFrame(state, {pressed:new Set(buttons), left:[0,0],right:[0,0]}, now, Array<string>(24).fill(''), time);
      return state;
    };
    frame([], 0);
    return frame;
  }
  it('opens the chat with a tap and the quick phrases with a hold', () => {
    const frame = create();
    expect(frame(['create'], 10).actions).toEqual([]);
    expect(frame([], 100).actions).toEqual(['full-chat']);
    frame(['create'], 200);
    const ring = frame(['create'], 450);
    expect(ring.actions).toEqual([]);
    expect(ring.holding).toEqual([{button:'create', binding:'action:quick-chat', since:200}]);
    expect(frame(['create'], 1200).actions).toEqual(['quick-chat']);
    expect(frame(['create'], 1300, 'ui').actions).toEqual([]);
    expect(frame([], 1400, 'ui').actions).toEqual([]);
  });
  it('takes everything in a container, at once and only once', () => {
    const frame = create('pane');
    expect(frame(['create'], 10).actions).toEqual(['pane:take-all']);
    expect(frame(['create'], 2000).actions).toEqual([]);
    expect(frame([], 2100).actions).toEqual([]);
    expect(frame(['l1','create'], 2200).actions).toEqual(['sheet']);
  });
  it('does nothing when a container opens or closes under a pressed Create', () => {
    const opens = create();
    opens(['create'], 10);
    expect(opens(['create'], 20, 'pane').actions).toEqual([]);
    expect(opens([], 30, 'pane').actions).toEqual([]);
    const closes = create('pane');
    closes(['create'], 10); // Took everything, and the empty body closes.
    expect(closes(['create'], 20, 'game').actions).toEqual([]);
    expect(closes(['create'], 1500, 'game').actions).toEqual([]);
    expect(closes([], 1600, 'game').actions).toEqual([]);
  });
});

describe('a panel where cross has a second job (#832)', () => {
  const pad = (buttons: Button[]): Snapshot => ({pressed:new Set(buttons),left:[0,0],right:[0,0]});
  function panel(second: () => boolean = () => true) {
    let state = mapFrame(idle(),pad([]),'ui',[],0);
    return (buttons: Button[], now: number) => {
      state = mapFrame(state,pad(buttons),'ui',[],now,undefined,undefined,false,500,button => button === 'cross' && second());
      return state.actions;
    };
  }
  it('taps on release, holds at 500 ms, and does nothing in between', () => {
    const frame = panel();
    expect([frame(['cross'],10),frame([],90)]).toEqual([[],['activate']]);
    expect([frame(['cross'],100),frame(['cross'],320),frame([],400)]).toEqual([[],[],[]]);
    expect([frame(['cross'],500),frame(['cross'],1000),frame([],1100)]).toEqual([[],['hold-cross'],[]]);
  });
  it('circle, with one job, still acts on the press', () => {
    const frame = panel();
    expect([frame(['circle'],10),frame([],900)]).toEqual([['back'],[]]);
  });
  it('the press that picked something up never also puts it down', () => {
    let carrying = false;
    const frame = panel(() => !carrying);
    frame(['cross'],0);
    expect(frame(['cross'],500)).toEqual(['hold-cross']);
    carrying = true;
    expect([frame(['cross'],520),frame([],540)]).toEqual([[],[]]);
    expect(frame(['cross'],560)).toEqual(['activate']);
  });
  it('moving on before the button is up uses what it went down on, then moves', () => {
    const frame = panel();
    frame(['cross'],0);
    expect(frame(['cross','right'],80)).toEqual(['activate',{focus:Direction.East}]);
    expect(frame(['right'],120)).toEqual([]);
    frame([],130);
    frame(['cross'],200); frame(['cross'],450);
    expect(frame(['cross','right'],470)).toEqual([{focus:Direction.East}]); // The ring showed: cancelled.
    expect(frame(['cross','right'],720)).toEqual([]);
  });
  it('a direction in the very frame of the press or the release loses neither of them', () => {
    const frame = panel();
    expect(frame(['cross','right'],0)).toEqual(['activate',{focus:Direction.East}]);
    expect(frame(['cross','right'],600)).toEqual([{focus:Direction.East,repeat:true}]); // No hold: it is used up.
    frame([],620);
    frame(['cross'],700);
    expect(frame(['left'],760)).toEqual(['activate',{focus:Direction.West}]);
  });
  it('circle wins over cross in the same frame, and cross then does nothing', () => {
    const frame = panel(() => false);
    expect(frame(['circle','cross'],0)).toEqual(['back']);
    expect([frame(['circle','cross'],600),frame([],620)]).toEqual([[],[]]);
    const both = panel();
    both(['cross'],700);
    expect(both(['circle'],760)).toEqual(['back']);
  });
  it('cross does nothing while circle is on its way, which has a hold when something is in hand', () => {
    let state = mapFrame(idle(),pad([]),'ui',[],0);
    const frame = (buttons: Button[], now: number) =>
      (state = mapFrame(state,pad(buttons),'ui',[],now,undefined,undefined,false,500,button => button === 'circle')).actions;
    expect([frame(['circle','cross'],10),frame([],90)]).toEqual([[],['back']]);
    expect([frame(['circle'],200),frame(['circle','cross'],260),frame(['cross'],300),frame([],340)]).toEqual([[],[],['back'],[]]);
    expect(frame(['cross'],400)).toEqual(['activate']);
  });
  it('a press from the game or from another panel does nothing here', () => {
    let state = mapFrame(idle(),pad([]),'game',[],0);
    const holds = () => true;
    for (const [mode,buttons,now] of [['game',['cross'],10],['ui',['cross'],20],['ui',['cross'],700],['ui',[],720]] as const) {
      state = mapFrame(state,pad([...buttons]),mode,[],now,undefined,undefined,false,500,holds);
      expect(state.actions).toEqual([]);
    }
  });
});

describe('circle with a container open while playing (#832)', () => {
  const pad = (buttons: Button[]): Snapshot => ({pressed:new Set(buttons),left:[0,0],right:[0,0]});
  const words = Array.from({length:24}, (_, i) => 'spell ' + i), heal = {cast:'spell 1'};
  function play({calm = (): boolean => true, window = (): number | null => 3, repeat = false, circle = 'spell 1'} = {}) {
    const slots = words.map((_, i) => repeat && i === 1), own = words.map((word, i) => i === 1 ? circle : word);
    let state = mapFrame(idle(),pad([]),'game',own,0,slots);
    return (buttons: Button[], now: number, mode: Mode = 'game') => {
      state = mapFrame(state,pad(buttons),mode,own,now,slots,undefined,false,500,undefined,{calm:calm(),window:window()});
      return state.actions;
    };
  }
  it('taps on release and closes with a hold; a ring that is let go does neither', () => {
    const frame = play();
    expect([frame(['circle'],10),frame(['circle'],150),frame([],208)]).toEqual([[],[],[heal]]);
    expect([frame(['circle'],220),frame(['circle'],720),frame(['circle'],1300),frame([],1400)]).toEqual([[],['close-container'],[],[]]);
    expect([frame(['circle'],1410),frame([],1500)]).toEqual([[],[heal]]); // Right after a hold.
    expect([frame(['circle'],1600),frame(['circle'],1850),frame([],1900)]).toEqual([[],[],[]]);
  });
  it('is the hotkey at once when something is wrong, and every time', () => {
    const frame = play({calm:() => false});
    for (let now = 10; now < 400; now += 40) expect([frame(['circle'],now),frame([],now + 20)]).toEqual([[heal],[]]);
  });
  it('casts at once, and once, when the trouble starts in the middle of a press', () => {
    for (const at of [100, 300]) { // Before and after the ring.
      let calm = true;
      const frame = play({calm:() => calm});
      frame(['circle'],10); frame(['circle'],at - 16);
      calm = false;
      expect([frame(['circle'],at),frame(['circle'],at + 600),frame([],at + 700)]).toEqual([[heal],[],[]]);
      expect(frame(['circle'],at + 800)).toEqual([heal]);
    }
  });
  it('a window that goes away takes the hold with it: nothing after the ring, the hotkey before it', () => {
    for (const [at, after] of [[300,[]],[100,[heal]]] as const) {
      let window: number | null = 3;
      const frame = play({window:() => window});
      frame(['circle'],10); frame(['circle'],at - 16);
      window = null;
      expect([frame(['circle'],at),frame(['circle'],at + 600),frame([],at + 700)]).toEqual([after,[],[]]);
    }
  });
  it('a tap counts also when the window goes away in the frame of the release', () => {
    let window: number | null = 3;
    const frame = play({window:() => window});
    frame(['circle'],10); window = null;
    expect(frame([],60)).toEqual([heal]);
  });
  it('never closes another window than the one its ring filled for', () => {
    let window = 3;
    const frame = play({window:() => window});
    frame(['circle'],10); frame(['circle'],300);
    window = 2;
    expect([frame(['circle'],320),frame(['circle'],600),frame([],700)]).toEqual([[],[],[]]);
    frame(['circle'],800); window = 1; // Before the ring the player has not seen a window yet.
    expect([frame(['circle'],820),frame(['circle'],1310)]).toEqual([[],['close-container']]);
  });
  it('a hotkey that repeats while held never waits', () => {
    const frame = play({repeat:true});
    expect([frame(['circle'],10),frame(['circle'],700)]).toEqual([[heal],[heal]]);
  });
  it('leaves the other sets and buttons alone, and changing the set in the middle fires nothing', () => {
    const frame = play();
    expect(frame(['square'],10)).toEqual([{cast:'spell 2'}]);
    frame([],20); frame(['l1'],30);
    expect(frame(['l1','circle'],40)).toEqual([{cast:'spell 7'}]);
    frame([],400); frame(['circle'],410);
    expect([frame(['circle','l1'],450),frame(['circle'],480),frame(['circle'],1200),frame([],1300)]).toEqual([[],[],[],[]]);
  });
  it('without a hotkey on it only the hold does something', () => {
    const frame = play({circle:''});
    expect([frame(['circle'],10),frame([],60),frame(['circle'],100),frame(['circle'],600)]).toEqual([[],[],[],['close-container']]);
  });
  it('a menu or a container window that comes in the middle ends the press', () => {
    for (const mode of ['ui','pane'] as const) {
      const frame = play();
      frame(['circle'],10);
      expect([frame(['circle'],50,mode),frame(['circle'],700,mode),frame([],720,mode)]).toEqual([[],[],[]]);
    }
  });
});
