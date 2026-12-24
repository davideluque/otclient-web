import { describe, expect, it } from 'vitest';
import { Direction } from '../lib/player';
import { mapFrame, idle, type Button, type Mode, type Snapshot } from '../lib/gamepad/mapping';

function driver() {
  let state = idle();
  return (buttons: Button[], mode: Mode, now: number, left: Snapshot['left'] = [0,0]) => {
    state = mapFrame(state,{pressed:new Set(buttons),left,right:[0,0]},mode,Array(24).fill('exura'),now);
    return state;
  };
}
it('keeps left-stick walking and fighting spells while D-pad selects a slot', () => {
  const frame = driver();
  frame([],'pane',0);
  const state = frame(['right','square','l2'],'pane',100,[-1,0]);
  expect(state.held).toBe(Direction.West);
  expect(state.actions).toEqual(expect.arrayContaining([{paneMove:Direction.East},{cast:'exura'}]));
  expect(state.layer).toBe(2);
});
it('uses cross/circle taps and holds exclusively, and consumes input on pane transitions', () => {
  const frame = driver();
  frame([],'game',0);
  frame(['cross','right'],'pane',10);
  expect(frame(['cross','right'],'pane',600).actions).toEqual([]);
  expect(frame([],'pane',650).actions).toEqual([]);
  expect(frame(['cross'],'pane',700).actions).toEqual([]);
  expect(frame([],'pane',800).actions).toEqual(['pane:use']);
  frame(['circle'],'pane',900);
  expect(frame(['circle'],'pane',1400).actions).toEqual(['pane:close']);
  expect(frame(['circle'],'game',1450).actions).toEqual([]);
  expect(frame([],'game',1500).actions).toEqual([]);
});
it('a button without a hold in this window acts on the press and shows no ring', () => {
  const pad = (buttons: Button[]): Snapshot => ({pressed:new Set(buttons),left:[0,0],right:[0,0]});
  const words = Array(24).fill('exura'), only = (button: 'cross' | 'circle') => button === 'cross';
  const step = (prev: ReturnType<typeof idle>, buttons: Button[], now: number) =>
    mapFrame(prev,pad(buttons),'pane',words,now,undefined,undefined,false,500,only);
  let state = step(step(idle(),[],0),['circle'],10);
  expect(state.actions).toEqual(['pane:leave']);
  state = step(state,['circle'],300);
  expect([state.actions,state.holding]).toEqual([[],[]]);
  state = step(state,[],320);
  expect(state.actions).toEqual([]);
  state = step(step(state,['cross'],400),['cross'],620);
  expect(state.holding).toEqual([{button:'cross',binding:'pane:move',since:400}]);
});
it('shows every hold on its way when two buttons are held', () => {
  const frame = driver();
  frame([],'game',0);
  frame(['l3','r3'],'game',10);
  expect(frame(['l3','r3'],'game',250).holding?.map(hold => hold.button).sort()).toEqual(['l3','r3']);
});
it('shows no ring in a container for a hold that only works in the world', () => {
  const frame = driver();
  frame([],'pane',0);
  frame(['l3','r3'],'pane',10);
  expect(frame(['l3','r3'],'pane',250).holding?.map(hold => hold.button)).toEqual(['l3']);
});
it('keeps combat on L3 and uses Create for Take all while a container is focused', () => {
  const frame = driver();
  frame([],'pane',0);
  expect(frame(['create'],'pane',100).actions).toEqual(['pane:take-all']);
  frame(['l3'],'pane',200);
  expect(frame([],'pane',300).actions).toEqual(['next']);
  frame(['cross'],'pane',500);
  expect(frame(['cross'],'pane',1000).actions).toEqual(['pane:move']);
  expect(frame([],'pane',1100).actions).toEqual([]);
});
it('takes with square and lists everything with triangle, both on the press; L1 and L2 still cast (#832)', () => {
  const frame = driver();
  frame([],'pane',0);
  expect([frame(['square'],'pane',10).actions,frame([],'pane',900).actions]).toEqual([['pane:take'],[]]);
  expect([frame(['triangle'],'pane',910).actions,frame([],'pane',1800).actions]).toEqual([['pane:options'],[]]);
  for (const set of ['l1','l2'] as const) {
    frame([set],'pane',2000);
    expect(frame([set,'square'],'pane',2010).actions).toEqual([{cast:'exura'}]);
    frame([],'pane',2300);
  }
  // Damage gives the controls back: the next press heals.
  expect(frame(['square'],'game',2400).actions).toEqual([{cast:'exura'}]);
});

describe('leaving a container window for a fight', () => {
  const frame = (state: ReturnType<typeof idle>, buttons: string[], mode: 'game' | 'pane' | 'ui', now: number) =>
    mapFrame(state, {pressed: new Set(buttons) as never, left: [0, 0], right: [0, 0]}, mode, Array(24).fill('exura'), now);

  it('casts a hotkey pressed in the very frame the window lets go', () => {
    const inWindow = frame(frame(idle(), [], 'pane', 0), [], 'pane', 16);
    expect(frame(inWindow, ['circle'], 'game', 32).actions).toContainEqual({cast: 'exura'});
  });

  it('casts nothing for a button that was already down there or in a menu', () => {
    const held = frame(frame(idle(), [], 'pane', 0), ['circle'], 'pane', 16);
    expect(frame(held, ['circle'], 'game', 32).actions).toEqual([]);
    // Create meant taking everything there, not opening the list of controls.
    expect(frame(frame(idle(), [], 'pane', 0), ['create'], 'game', 16).actions).toEqual([]);
    const menu = frame(frame(idle(), [], 'ui', 0), [], 'ui', 16);
    expect(frame(menu, ['circle'], 'game', 32).actions).toEqual([]);
  });
});
