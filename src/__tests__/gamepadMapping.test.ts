import { describe, expect, it } from 'vitest';
import { idle, mapFrame, type Button, type LootPad, type Mode, type Snapshot } from '../lib/gamepad/mapping';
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

it('uses an item once, even if repeat was on or a repeating spell was replaced while held', () => {
  let state = idle();
  const frame = (held: boolean, word: string, time: number) => {
    state = mapFrame(state, { pressed: new Set<Button>(held ? ['cross'] : []), left: [time ? 1 : 0, 0], right: [0, 0] }, 'game', [word], time, [true]);
    return state.actions;
  };
  const potion = 'item:self:266';
  frame(false, potion, 0);
  expect(frame(true, potion, 50)).toEqual([{ cast: potion }]);
  expect(state.held).toBe(Direction.East);
  expect(frame(true, potion, 500)).toEqual([]);
  frame(false, 'exura', 600);
  frame(true, 'exura', 700);
  expect(frame(true, potion, 1000)).toEqual([]);
});

it('opens the inventory on L1 + Create once and releases movement', () => {
  const frame = driver();
  frame([]);
  expect(frame(['l1','create','up']).actions).toEqual(['inventory']);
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
  function create(mode: 'game' | 'ui' = 'game') {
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
});

describe('a panel where cross has a second job (#832)', () => {
  const pad = (buttons: Button[]): Snapshot => ({pressed:new Set(buttons),left:[0,0],right:[0,0]});
  function panel(second: () => boolean = () => true) {
    let state = mapFrame(idle(),pad([]),'ui',[],0);
    return (buttons: Button[], now: number) => {
      state = mapFrame(state,pad(buttons),'ui',[],now,undefined,undefined,null,500,button => button === 'cross' && second());
      return state.actions;
    };
  }
  it('taps on release, holds at 500 ms, and does nothing in between', () => {
    const frame = panel();
    expect([frame(['cross'],10),frame([],90)]).toEqual([[],['activate']]);
    expect([frame(['cross'],100),frame(['cross'],320),frame([],400)]).toEqual([[],[],[]]);
    expect([frame(['cross'],500),frame(['cross'],1000),frame([],1100)]).toEqual([[],['hold-cross'],[]]);
  });
  it('square taps only on release, holds once and cancels when the cursor moves', () => {
    let state = mapFrame(idle(),pad([]),'ui',[],0);
    const frame = (buttons: Button[], now: number) =>
      (state = mapFrame(state,pad(buttons),'ui',[],now,undefined,undefined,null,500,button => button === 'square')).actions;
    expect([frame(['square'],10),frame([],60)]).toEqual([[],['square']]);
    expect([frame(['square'],100),frame(['square'],350),frame([],400)]).toEqual([[],[],[]]);
    expect([frame(['square'],500),frame(['square'],1000),frame([],1100)]).toEqual([[],['hold-square'],[]]);
    frame(['square'],1200);
    expect(frame(['square','right'],1250)).toEqual([{focus:Direction.East}]);
    expect(frame([],1300)).toEqual([]);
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
      (state = mapFrame(state,pad(buttons),'ui',[],now,undefined,undefined,null,500,button => button === 'circle')).actions;
    expect([frame(['circle','cross'],10),frame([],90)]).toEqual([[],['back']]);
    expect([frame(['circle'],200),frame(['circle','cross'],260),frame(['cross'],300),frame([],340)]).toEqual([[],[],['back'],[]]);
    expect(frame(['cross'],400)).toEqual(['activate']);
  });
  it('a press from the game or from another panel does nothing here', () => {
    let state = mapFrame(idle(),pad([]),'game',[],0);
    const holds = () => true;
    for (const [mode,buttons,now] of [['game',['cross'],10],['ui',['cross'],20],['ui',['cross'],700],['ui',[],720]] as const) {
      state = mapFrame(state,pad([...buttons]),mode,[],now,undefined,undefined,null,500,holds);
      expect(state.actions).toEqual(mode === 'game' ? [{empty:'cross'}] : []);
    }
  });
});

describe('the loot button (#766)', () => {
  const words = Array.from({length:24}, (_, i) => 'spell ' + i);
  function play(loot: LootPad | null) {
    let state = mapFrame(idle(),{pressed:new Set(),left:[0,0],right:[0,0]},'game',words,0);
    const frame = (buttons: Button[], now: number, next = loot, left: [number,number] = [0,0]) =>
      (state = mapFrame(state,{pressed:new Set(buttons),left,right:[0,0]},'game',words,now,undefined,undefined,next));
    return frame;
  }
  const none: LootPad = {button:'cross',press:'none',dpad:false}, take: LootPad = {button:'cross',press:'take',dpad:true};
  it('only hints for a fresh empty hotkey, leaving walking and looting alone', () => {
    let state = idle();
    const frame = (buttons: Button[], loot: LootPad) =>
      (state = mapFrame(state,{pressed:new Set(buttons),left:[0,0],right:[0,0]},'game',[''],0,[true],undefined,loot));
    frame([],none);
    expect(frame(['up','cross'],none)).toMatchObject({ actions: [{empty:'cross'}], held: Direction.North, repeatingSlots: 0 });
    expect(frame(['up','cross'],none).actions).toEqual([]);
    frame([],take);
    expect(frame(['cross'],take).actions).toEqual(['loot-take']);
    expect(frame(['circle'],take).actions).toEqual(['loot-close']);
  });
  it('acts on the way down, once, and only without L1 and L2', () => {
    const frame = play({...none,press:'loot'});
    expect([frame(['cross'],10).actions,frame(['cross'],900).actions,frame([],910).actions]).toEqual([['loot'],[],[]]);
    frame(['l2'],920);
    expect(frame(['l2','cross'],930).actions).toEqual([{cast:'spell 12'}]);
  });
  it('a press never changes its job, whichever way the moment turns', () => {
    const frame = play(none);
    expect(frame(['cross'],10).actions).toEqual([{cast:'spell 0'}]);
    expect(frame(['cross'],20,take).actions).toEqual([]);
    frame([],30,take);
    expect(frame(['cross'],40,take).actions).toEqual(['loot-take']);
    expect(frame(['cross'],50,none).actions).toEqual([]);
  });
  it('circle closes, or cross where circle loots', () => {
    expect(play(take)(['circle'],10).actions).toEqual(['loot-close']);
    const other = play({...take,button:'circle'});
    expect(other(['circle'],10).actions).toEqual(['loot-take']);
    expect(other(['circle','cross'],20).actions).toEqual(['loot-close']);
  });
  it('the D-pad steps once, then repeats, and the left stick walks meanwhile', () => {
    const frame = play(take);
    const moves = [10,200,350,365,480,495].map(now => frame(['right'],now,take,[0,1]).actions);
    expect(moves).toEqual([[{lootMove:Direction.East}],[],[],[{lootMove:Direction.East}],[],[{lootMove:Direction.East}]]);
    expect(frame(['right'],500,take,[0,1]).held).toBe(Direction.South);
    expect(frame(['right'],510,none).held).toBeNull(); // Closed meanwhile: it does not walk off.
    frame([],520,none);
    expect(frame(['right'],530,none).held).toBe(Direction.East);
  });
});
