import { expect, it } from 'vitest';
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
