// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createBattleList } from '../lib/battleList';
import { idle, mapFrame, type Button, type Mode } from '../lib/gamepad/mapping';
import { defaultGestures, TAP_MS } from '../lib/gamepad/gestures';

const words = Array<string>(24).fill('');
words[0] = 'exura'; words[6] = 'exura gran'; words[12] = 'exura vita';

function pad() {
  const gestures = defaultGestures(false);
  let state = mapFrame(idle(), {pressed: new Set(), left: [0, 0], right: [0, 0]}, 'game', words, 0, undefined, gestures);
  return (now: number, pressed: Button[], {left = [0, 0], right = [0, 0], mode = 'game'}:
    {left?: [number, number]; right?: [number, number]; mode?: Mode} = {}) => {
    state = mapFrame(state, {pressed: new Set(pressed), left, right}, mode, words, now, undefined, gestures);
    return state.actions;
  };
}

describe('a short tap on L1 or L2 (#811, #821)', () => {
  it('fires once, on release', () => {
    for (const [button, action] of [['l1', 'previous'], ['l2', 'next']] as const) {
      const frame = pad();
      expect(frame(10, [button])).toEqual([]);
      expect(frame(100, [button])).toEqual([]);
      expect(frame(150, [])).toEqual([action]);
      expect(frame(160, [])).toEqual([]);
    }
  });

  it('does nothing when held longer', () => {
    const frame = pad();
    frame(10, ['l1']);
    expect(frame(10 + TAP_MS + 1, [])).toEqual([]);
  });

  it('casts only the spell in a quick combo, whichever button is let go first', () => {
    for (const release of [['l1'], ['cross'], []] as Button[][]) {
      const frame = pad();
      frame(10, ['l1']);
      expect(frame(30, ['l1', 'cross'])).toEqual([{cast: 'exura gran'}]);
      expect(frame(60, release)).toEqual([]);
      expect(frame(80, [])).toEqual([]);
    }
  });

  it('stays quiet when both are pressed together, or when another button is already down', () => {
    let frame = pad();
    frame(10, ['l1']); frame(20, ['l1', 'l2']);
    expect(frame(40, ['l2'])).toEqual([]);
    expect(frame(60, [])).toEqual([]);
    frame = pad();
    frame(10, ['cross']); frame(20, ['cross', 'l2']);
    expect(frame(60, ['cross'])).toEqual([]);
    expect(frame(80, [])).toEqual([]);
  });

  it('counts both of two taps that follow each other without a pause', () => {
    const frame = pad();
    frame(10, ['l1']);
    expect(frame(60, ['l2'])).toEqual(['previous']);
    expect(frame(110, [])).toEqual(['next']);
  });

  it('stays quiet when L2 was used with the right stick', () => {
    const frame = pad();
    frame(10, ['l2']); frame(30, ['l2'], {right: [.9, .9]}); frame(60, ['l2']);
    expect(frame(80, [])).not.toContain('next');
  });

  it('works while walking', () => {
    const frame = pad();
    frame(10, [], {left: [1, 0]}); frame(20, ['l2'], {left: [1, 0]});
    expect(frame(90, [], {left: [1, 0]})).toEqual(['next']);
  });

  it('does nothing in a menu, also not when it closes during the tap', () => {
    const frame = pad();
    frame(5, [], {mode: 'ui'}); frame(10, ['l1'], {mode: 'ui'});
    expect(frame(60, [], {mode: 'ui'})).toEqual([]);
    frame(70, ['l1'], {mode: 'ui'}); frame(80, ['l1']);
    expect(frame(100, [])).toEqual([]);
  });

  it('goes on beside a selected pane, but not as part of the pane\'s own combination', () => {
    const frame = pad();
    frame(5, [], {mode: 'pane'}); frame(10, ['l2'], {mode: 'pane'});
    expect(frame(60, [], {mode: 'pane'})).toEqual(['next']);
    frame(100, ['l1'], {mode: 'pane'});
    expect(frame(110, ['l1', 'circle'], {mode: 'pane'})).toEqual(['pane:up']);
    expect(frame(140, ['l1'], {mode: 'pane'})).toEqual([]);
    expect(frame(160, [], {mode: 'pane'})).toEqual([]);
  });
});

describe('the Battle header', () => {
  it('draws the short button names around the title and leaves long ones out', () => {
    const list = createBattleList({onSelect: () => {}});
    const title = () => [...list.el.querySelector('.battle-title')!.childNodes].map(n => n.textContent);
    list.setKeys({previous: 'L1', next: 'L2'});
    expect(title()).toEqual(['L1', 'Battle', 'L2']);
    list.setKeys({previous: 'Right stick ←', next: 'L3'});
    expect(title()).toEqual(['Battle', 'L3']);
    list.setKeys(null);
    expect(title()).toEqual(['Battle']);
    list.destroy();
  });
});
