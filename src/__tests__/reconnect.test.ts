import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ATTEMPT_TIMEOUT_MS, AWAY_MS, createReconnector, describeClose, reconnectDelay, type ReconnectStatus,
} from '../lib/net/common/reconnect';

it('tries at once, every 8 seconds during a restart, and then every 15', () => {
  expect([0, 1, 2, 3, 4, 5, 6, 7, 9].map(reconnectDelay)).toEqual([0, 1000, 2000, 4000, 8000, 8000, 8000, 15_000, 15_000]);
});

it('leaves three players in one home below the proxy\'s 30 connections a minute, with room to get back in', () => {
  let at = 0, tries = 0;
  while ((at += reconnectDelay(tries)) < 60_000) tries++;
  expect(3 * (tries + 1)).toBeLessThanOrEqual(30); // Getting in takes a login and a game connection.
});

it('puts the proxy close codes in plain words', () => {
  expect(describeClose(1013)).toMatchObject({ refusal: 'turnedAway', text: expect.stringContaining('Too many') });
  expect(describeClose(1013, 'server full, try again soon')?.text).toBe('Server full, try again soon.');
  expect(describeClose(1011)).toMatchObject({ refusal: 'later', text: expect.stringContaining('not available') });
  expect(describeClose(1012)).toMatchObject({ refusal: 'later', text: expect.stringContaining('restarting') });
  expect(describeClose(1008)).toMatchObject({ refusal: 'final' });
  expect(describeClose(1006)).toBeNull();
});

describe('createReconnector', () => {
  let idle = 0;
  let status: ReconnectStatus;
  const attempt = vi.fn();
  const abort = vi.fn();
  function make() {
    return createReconnector({ attempt, abort, changed: (next) => { status = next; }, idleMs: () => idle });
  }
  beforeEach(() => { vi.useFakeTimers(); idle = 0; attempt.mockReset(); abort.mockReset(); });
  afterEach(() => { vi.useRealTimers(); });

  it('starts after the drop is handled, counts down, and stops after about two minutes', () => {
    const r = make();
    r.lost();
    expect(attempt).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(attempt).toHaveBeenCalledTimes(1);
    r.failed();
    r.failed(); // a second report of the same failure
    expect(status).toMatchObject({ phase: 'waiting', attempt: 2, seconds: 1 });
    vi.advanceTimersByTime(1000);
    r.failed();
    expect(status).toMatchObject({ attempt: 3, seconds: 2 });
    vi.advanceTimersByTime(1000);
    expect(status.seconds).toBe(1);
    const begin = Date.now() - 2000;
    for (let i = 0; i < 40 && status.phase !== 'stopped'; i++) {
      vi.advanceTimersByTime(15_000);
      r.failed();
    }
    expect(status).toMatchObject({ phase: 'stopped', stopped: 'exhausted' });
    expect(Date.now() - begin).toBeGreaterThan(90_000);
    expect(Date.now() - begin).toBeLessThanOrEqual(125_000);
    const made = attempt.mock.calls.length;
    vi.advanceTimersByTime(600_000);
    expect(attempt).toHaveBeenCalledTimes(made);
    r.tryNow();
    expect(attempt).toHaveBeenCalledTimes(made + 1);
    r.failed();
    expect(status).toMatchObject({ phase: 'waiting', attempt: 2 });
  });

  it('two devices kicking each other out run out of attempts', () => {
    const r = make();
    for (let i = 0; i < 50 && status?.phase !== 'stopped'; i++) {
      r.lost();
      vi.advanceTimersByTime(15_000);
      if (status.phase === 'trying') { r.entered(); vi.advanceTimersByTime(2000); }
    }
    expect(status.stopped).toBe('exhausted');
    expect(attempt.mock.calls.length).toBeLessThan(15);
  });

  it('a stable session starts the count afresh', () => {
    const r = make();
    r.lost(); vi.advanceTimersByTime(0); r.failed(); vi.advanceTimersByTime(1000);
    r.entered();
    vi.advanceTimersByTime(30_000);
    r.lost();
    expect(status).toMatchObject({ phase: 'waiting', attempt: 1, seconds: 0 });
  });

  it('leaves an idle player and a login block to the button', () => {
    const r = make();
    idle = AWAY_MS + 1;
    r.lost();
    expect(status).toMatchObject({ phase: 'stopped', stopped: 'away' });
    r.wake();
    expect(attempt).not.toHaveBeenCalled();
    idle = 0;
    r.tryNow();
    r.failed('blocked');
    expect(status.stopped).toBe('blocked');
    r.wake();
    vi.advanceTimersByTime(300_000);
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('waits at least 5 seconds after it was turned away at a limit, and keeps trying', () => {
    const reconnector = make();
    reconnector.lost();
    vi.advanceTimersByTime(0);
    for (const seconds of [5, 5, 5, 8, 8]) {
      const tries = attempt.mock.calls.length;
      reconnector.failed('turnedAway');
      expect(status).toMatchObject({ phase: 'waiting', seconds });
      vi.advanceTimersByTime(seconds * 1000 - 1);
      expect(attempt).toHaveBeenCalledTimes(tries);
      vi.advanceTimersByTime(1);
      expect(attempt).toHaveBeenCalledTimes(tries + 1);
    }
  });

  it('keeps those 5 seconds when the network or the page comes back, but not when the player asks', () => {
    const reconnector = make();
    reconnector.lost();
    vi.advanceTimersByTime(0);
    for (let i = 0; i < 4; i++) { reconnector.failed('later'); vi.advanceTimersByTime(8000); }
    expect(status.phase).toBe('trying');
    reconnector.failed('turnedAway'); // The next try would be in 8 seconds.
    const tries = attempt.mock.calls.length;
    vi.advanceTimersByTime(1000);
    reconnector.wake(); reconnector.wake();
    expect(status).toMatchObject({ phase: 'waiting', seconds: 4 });
    vi.advanceTimersByTime(3999);
    expect(attempt).toHaveBeenCalledTimes(tries);
    vi.advanceTimersByTime(1);
    expect(attempt).toHaveBeenCalledTimes(tries + 1);
    reconnector.failed('turnedAway');
    reconnector.tryNow();
    expect(attempt).toHaveBeenCalledTimes(tries + 2);
  });

  it('tries at once when the network returns, never on top of a running attempt', () => {
    const r = make();
    r.wake();
    expect(attempt).not.toHaveBeenCalled();
    r.lost(); vi.advanceTimersByTime(0);
    r.wake(); r.tryNow();
    expect(attempt).toHaveBeenCalledTimes(1);
    r.failed(); vi.advanceTimersByTime(1000); r.failed(); vi.advanceTimersByTime(2000); r.failed();
    r.wake();
    expect(attempt).toHaveBeenCalledTimes(4);
    vi.advanceTimersByTime(10_000);
    expect(attempt).toHaveBeenCalledTimes(4);
  });

  it('checks the window and the player again when a suspended page fires the timer late', () => {
    const r = make();
    r.lost(); vi.advanceTimersByTime(0); r.failed();
    vi.setSystemTime(Date.now() + 180_000);
    vi.advanceTimersByTime(1000);
    expect(status).toMatchObject({ phase: 'stopped', stopped: 'exhausted' });
    expect(attempt).toHaveBeenCalledTimes(1);
    r.wake(); // the player looks at the page again
    expect(attempt).toHaveBeenCalledTimes(2);

    r.failed();
    idle = AWAY_MS + 1;
    vi.advanceTimersByTime(1000);
    expect(status).toMatchObject({ phase: 'stopped', stopped: 'away' });
    expect(attempt).toHaveBeenCalledTimes(2);
    r.tryNow();
    expect(attempt).toHaveBeenCalledTimes(3);
  });

  it('gives up a hung attempt, but not one in the waiting list', () => {
    const r = make();
    r.lost(); vi.advanceTimersByTime(0);
    vi.advanceTimersByTime(ATTEMPT_TIMEOUT_MS - 1);
    r.progress();
    vi.advanceTimersByTime(ATTEMPT_TIMEOUT_MS - 1);
    expect(abort).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(abort).toHaveBeenCalledTimes(1);
    r.failed(); vi.advanceTimersByTime(1000);
    r.queued();
    vi.advanceTimersByTime(600_000);
    expect(abort).toHaveBeenCalledTimes(1);
  });

  it('cancel and entering the game stop every timer', () => {
    const r = make();
    r.lost(); r.cancel();
    vi.advanceTimersByTime(60_000);
    expect(attempt).not.toHaveBeenCalled();
    r.lost(); vi.advanceTimersByTime(0); r.entered();
    vi.advanceTimersByTime(60_000);
    expect(abort).not.toHaveBeenCalled();
    expect(status.phase).toBe('idle');
  });
});
