// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CONTROLLER_AWAKE_MS, PAD_POLL_MS, createPadActivity, padSnapshot, shouldKeepAwake, startTVKeepAwake,
} from '../lib/tv/keepAwake';

function pad(pressed: boolean[] = [false, false], axes: number[] = [0, 0]) {
  return { connected: true, buttons: pressed.map(p => ({ pressed: p })), axes };
}

describe('shouldKeepAwake', () => {
  const base = { inGame: true, visible: true, padConnected: true, lastPadInputAt: 1000, now: 1000 };

  it('keeps the TV awake in game with recent controller input', () => {
    expect(shouldKeepAwake(base)).toBe(true);
    expect(shouldKeepAwake({ ...base, now: 1000 + CONTROLLER_AWAKE_MS - 1 })).toBe(true);
  });

  it('lets the TV idle once the controller has been untouched for five minutes', () => {
    expect(CONTROLLER_AWAKE_MS).toBe(5 * 60_000);
    expect(shouldKeepAwake({ ...base, now: 1000 + CONTROLLER_AWAKE_MS })).toBe(false);
  });

  it('lets the TV idle outside the game, while hidden, without a pad or before any input', () => {
    expect(shouldKeepAwake({ ...base, inGame: false })).toBe(false);
    expect(shouldKeepAwake({ ...base, visible: false })).toBe(false);
    expect(shouldKeepAwake({ ...base, padConnected: false })).toBe(false);
    expect(shouldKeepAwake({ ...base, lastPadInputAt: -Infinity })).toBe(false);
  });
});

describe('pad activity', () => {
  it('ignores stick noise inside the deadzone and disconnected pads', () => {
    expect(padSnapshot([pad([false], [0.1, -0.2])])?.held).toBe(false);
    expect(padSnapshot([pad([false], [0.9, 0])])?.held).toBe(true);
    expect(padSnapshot([null, { ...pad([true]), connected: false }])).toBeNull();
  });

  it('counts held input and releases, but not a connection or a pad at rest', () => {
    const activity = createPadActivity();
    expect(activity.sample([pad()], 0)).toEqual({ connected: true, lastInputAt: -Infinity });
    expect(activity.sample([pad()], 100).lastInputAt).toBe(-Infinity);
    expect(activity.sample([pad([true, false])], 200).lastInputAt).toBe(200);
    expect(activity.sample([pad()], 300).lastInputAt).toBe(300);
    expect(activity.sample([pad()], 400).lastInputAt).toBe(300);
    expect(activity.sample([pad([false, false], [0, -1])], 500).lastInputAt).toBe(500);
    expect(activity.sample([pad([false, false], [0, -1])], 600).lastInputAt).toBe(600);
    expect(activity.sample([], 700)).toEqual({ connected: false, lastInputAt: 600 });
  });
});

describe('startTVKeepAwake', () => {
  afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

  function setup() {
    vi.useFakeTimers();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    let clock = 0;
    let pads: ReturnType<typeof pad>[] = [];
    const stop = startTVKeepAwake({ getGamepads: () => pads, now: () => clock });
    const advance = (ms: number) => { clock += ms; vi.advanceTimersByTime(ms); };
    const video = () => document.querySelector<HTMLVideoElement>('video.tv-keep-awake');
    return { stop, advance, video, setPads: (next: ReturnType<typeof pad>[]) => { pads = next; } };
  }

  it('plays a muted looping clip only in game after controller input, and stops after five idle minutes', () => {
    const { stop, advance, video, setPads } = setup();
    try {
      setPads([pad([true, false])]);
      advance(PAD_POLL_MS);
      expect(video()).toBeNull();

      window.dispatchEvent(new Event('tv-world-ready'));
      expect(video()).not.toBeNull();
      expect(video()?.muted).toBe(true);
      expect(video()?.loop).toBe(true);
      expect(video()?.querySelectorAll('source')).toHaveLength(2);

      setPads([pad()]);
      advance(PAD_POLL_MS);
      advance(CONTROLLER_AWAKE_MS - PAD_POLL_MS);
      expect(video()).not.toBeNull();
      advance(PAD_POLL_MS);
      expect(video()).toBeNull();

      setPads([pad([false, true])]);
      advance(PAD_POLL_MS);
      expect(video()).not.toBeNull();

      window.dispatchEvent(new Event('tv-world-left'));
      expect(video()).toBeNull();
    } finally { stop(); }
  });

  it('never creates the clip without a controller, and removes it when stopped', () => {
    const { stop, advance, video, setPads } = setup();
    window.dispatchEvent(new Event('tv-world-ready'));
    advance(CONTROLLER_AWAKE_MS);
    expect(video()).toBeNull();
    setPads([pad([true, false])]);
    advance(PAD_POLL_MS);
    expect(video()).not.toBeNull();
    stop();
    expect(video()).toBeNull();
  });

  it('never creates the clip when it is not started (TV flag off)', () => {
    vi.useFakeTimers();
    window.dispatchEvent(new Event('tv-world-ready'));
    vi.advanceTimersByTime(CONTROLLER_AWAKE_MS);
    expect(document.querySelector('video')).toBeNull();
  });
});
