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
it('keeps combat on L3 and uses Create for Take all while a container is focused', () => {
  const frame = driver();
  frame([],'pane',0);
  expect(frame(['create'],'pane',100).actions).toEqual(['pane:take-all']);
  frame(['l3'],'pane',200);
  expect(frame([],'pane',300).actions).toEqual(['next']);
  frame(['cross'],'pane',500);
  expect(frame(['cross'],'pane',1000).actions).toEqual(['pane:options']);
  expect(frame([],'pane',1100).actions).toEqual([]);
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
