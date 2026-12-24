import { describe, expect, it } from 'vitest';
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

  it('does nothing in a menu or a pane, also not when it closes during the tap', () => {
    for (const mode of ['ui', 'pane'] as const) {
      const frame = pad();
      frame(10, ['l1'], {mode});
      expect(frame(60, [], {mode})).toEqual([]);
      frame(70, ['l1'], {mode}); frame(80, ['l1']);
      expect(frame(100, [])).toEqual([]);
    }
  });
});
