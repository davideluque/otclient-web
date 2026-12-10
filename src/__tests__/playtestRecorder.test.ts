// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLUSH_INTERVAL_MS, createPlaytestRecorder, playtestEndpoint, sanitizeData } from '../lib/playtest/recorder';
import {
  createFastwalkTracker, createFollowTracker, createTapTracker, percentile, summarizeBattle, summarizeBlack, summarizeFrames,
} from '../lib/playtest/instruments';
import { PLAYTEST_CHANNEL_ID, startPlaytest } from '../lib/playtest/session';
import { ChatManager } from '../lib/chat/ChatManager';
import { parseCommand } from '../lib/chat/ChatUI';
import { GameProtocol } from '../lib/net/7.6/GameProtocol';
import { ChannelId } from '../lib/net/common/types';
import type { GameWorld } from '../lib/GameWorld';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const okFetch = () => vi.fn<typeof fetch>(() => Promise.resolve(new Response(null, { status: 204 })));
const batches = (f: ReturnType<typeof okFetch>) => f.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));

describe('playtest recorder', () => {
  it('derives the sink from the proxy url', () => {
    expect(playtestEndpoint('ws://10.0.0.2:8090')).toBe('http://10.0.0.2:8090/playtest');
    expect(playtestEndpoint('wss://host/game?x=1')).toBe('https://host/playtest');
    expect(playtestEndpoint('not a url')).toBeNull();
  });

  it('keeps only numbers, booleans and short labels', () => {
    expect(sanitizeData({ a: 1.23456, b: true, c: 'x'.repeat(50), note: 'y'.repeat(300), d: NaN,
      e: { nested: 1 } as unknown as number })).toEqual({ a: 1.23, b: true, c: 'x'.repeat(32), note: 'y'.repeat(200) });
  });

  it('batches events and flushes on the timer as one text/plain POST', () => {
    const fetchImpl = okFetch();
    const rec = createPlaytestRecorder('http://h/playtest', { fetchImpl, session: 'abcd' });
    rec.record('tap', 'tap', { holdMs: 90 });
    rec.record('turn', 'turn', { match: 3 });
    expect(fetchImpl).not.toHaveBeenCalled();
    vi.advanceTimersByTime(FLUSH_INTERVAL_MS);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://h/playtest');
    expect(init).toMatchObject({ method: 'POST', keepalive: true, headers: { 'content-type': 'text/plain;charset=UTF-8' } });
    expect(batches(fetchImpl)[0]).toMatchObject([
      { session: 'abcd', check: 'tap', kind: 'tap', data: { holdMs: 90 } },
      { session: 'abcd', check: 'turn', kind: 'turn', data: { match: 3 } },
    ]);
    vi.advanceTimersByTime(FLUSH_INTERVAL_MS * 3);
    expect(fetchImpl).toHaveBeenCalledTimes(1); // nothing buffered, nothing sent
    rec.destroy();
  });

  it('swallows upload failures', async () => {
    const fetchImpl = vi.fn(() => Promise.reject(new Error('offline')));
    const rec = createPlaytestRecorder('http://h/playtest', { fetchImpl });
    rec.record('tap', 'tap');
    expect(() => rec.flush()).not.toThrow();
    await Promise.resolve();
    rec.destroy();
  });
});

describe('playtest instruments', () => {
  it('reports one event per press with its sends and confirmed steps', () => {
    let steps = 0;
    const events: Array<Record<string, unknown>> = [];
    const tracker = createTapTracker({ steps: () => steps, emit: (d) => events.push(d) });
    tracker.sample(null, 'key', 0);
    tracker.sample(1, 'key', 10);
    tracker.sent();
    tracker.sample(1, 'key', 60);
    tracker.sample(null, 'key', 110);
    expect(events).toEqual([]); // released, its step not confirmed yet
    steps = 1;
    tracker.sample(null, 'key', 800);
    expect(events).toEqual([{ dir: 'e', source: 'key', holdMs: 100, sends: 1, steps: 1, gate: 'none' }]);
    // A direction change ends the press at the change, not at 0 ms.
    tracker.sample(2, 'pad', 1200);
    tracker.sent();
    tracker.blocked('lookahead');
    tracker.sent();
    tracker.sample(3, 'pad', 1500);
    steps = 3;
    tracker.sample(3, 'pad', 1510);
    expect(events[1]).toEqual({ dir: 's', source: 'pad', holdMs: 300, sends: 2, steps: 2, gate: 'lookahead' });
  });

  it('credits a step that lands during the next tap to the tap that sent it', () => {
    let steps = 0;
    const events: Array<Record<string, unknown>> = [];
    const tracker = createTapTracker({ steps: () => steps, emit: (d) => events.push(d) });
    tracker.sample(1, 'pad', 0);
    tracker.sent();
    tracker.sample(null, 'pad', 100);
    // Second tap while the first is still walking; it is held back and
    // released before it could send (the walker owes it the move).
    tracker.sample(1, 'pad', 200);
    tracker.blocked('queued');
    tracker.sample(null, 'pad', 300);
    steps = 1; // the first tap's step
    tracker.sample(null, 'pad', 400);
    tracker.sent(); // the owed move goes out after release
    steps = 2;
    tracker.sample(null, 'pad', 900);
    expect(events).toEqual([
      { dir: 'e', source: 'pad', holdMs: 100, sends: 1, steps: 1, gate: 'none' },
      { dir: 'e', source: 'pad', holdMs: 100, sends: 1, steps: 1, gate: 'queued' },
    ]);
  });

  it('reports a press that never sent, with the gate that held it', () => {
    const events: Array<Record<string, unknown>> = [];
    const tracker = createTapTracker({ steps: () => 0, emit: (d) => events.push(d) });
    tracker.sample(0, 'pad', 0);
    tracker.blocked('suppressed');
    tracker.sample(null, 'pad', 80);
    tracker.sample(null, 'pad', 1000);
    expect(events).toEqual([]);
    tracker.sample(null, 'pad', 1080);
    expect(events).toEqual([{ dir: 'n', source: 'pad', holdMs: 80, sends: 0, steps: 0, gate: 'suppressed' }]);
  });

  it('summarizes frames and battle offsets', () => {
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
    expect(percentile([], 90)).toBe(0);
    expect(summarizeFrames([16, 17, 16, 50], 1000)).toEqual({ fps: 4, frameP50: 16, frameP90: 50, frameMax: 50 });
    expect(summarizeBattle([{ dx: 3, dy: -7, dz: 0 }, { dx: -10, dy: 1, dz: 0 }, { dx: 0, dy: 0, dz: 1 }])).toEqual({
      entries: 3, maxDx: 10, maxDy: 7, maxDist: 10, offFloor: 1, outOfRange: 1,
    });
  });
});

describe('playtest fastwalk and black probes', () => {
  const step = (id: number, at: number, stepMs = 833) => ({
    id, at, stepMs, speed: 180, groundFrom: 150, groundTo: 150, diagonal: false, queued: 1,
  });

  it('reports glides cut below 70% of their computed time, rate-limited', () => {
    const events: Array<Record<string, unknown>> = [];
    const t = createFastwalkTracker((d) => events.push(d));
    t.step(step(1, 0));
    t.step(step(1, 833)); // full glide
    t.step(step(2, 900));
    expect(events).toEqual([]);
    t.step(step(1, 1233)); // 400 of 833 ms
    expect(events).toEqual([{
      stepMs: 833, playedMs: 400, intervalMs: 400, ratio: 400 / 833, speed: 180,
      groundFrom: 150, groundTo: 150, diagonal: false, streak: 1, queued: 1, suppressed: 0,
    }]);
    t.step(step(1, 1300)); // cut again, inside the 2 s gap
    t.step(step(1, 3300)); // full
    t.step(step(1, 3400)); // cut, gap over
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({ playedMs: 100, streak: 1, suppressed: 1 });
  });

  it('reports each follow run: steps, glide time and standing time between glides', () => {
    const events: Array<Record<string, unknown>> = [];
    const t = createFollowTracker((d) => events.push(d));
    t.step(0, 400);
    t.step(400, 400); // seamless
    t.step(900, 400); // stood 100 ms
    t.end(1000, false);
    expect(events).toEqual([]);
    t.end(3000, false); // idle past the run gap
    expect(events).toEqual([{ steps: 3, stepMs: 400, gapMaxMs: 100, gapMeanMs: 50 }]);
    t.step(5000, 400);
    t.end(5100, true); // a lone step is not a run
    expect(events).toHaveLength(1);
  });

  it('splits black cells into unpainted and missing with offset ranges', () => {
    expect(summarizeBlack([
      { dx: 0, dy: 0, painted: true, known: true },
      { dx: -8, dy: 2, painted: false, known: true },
      { dx: -8, dy: -1, painted: false, known: true },
      { dx: 5, dy: 7, painted: false, known: false },
    ])).toEqual({
      unpainted: 2, missing: 1,
      uMinDx: -8, uMaxDx: -8, uMinDy: -1, uMaxDy: 2,
      mMinDx: 5, mMaxDx: 5, mMinDy: 7, mMaxDy: 7,
    });
    expect(summarizeBlack([{ dx: 0, dy: 0, painted: true, known: false }])).toEqual({ unpainted: 0, missing: 0 });
  });
});

function fakeWorld(): GameWorld {
  return {
    playerX: 100, playerY: 100, playerZ: 7, selfSteps: 0, playerCreatureId: 1,
    worldLight: { level: 250, color: 0xd7 },
    getAllCreatures: () => [],
    getCreature: () => undefined,
    canSee: () => true,
  } as unknown as GameWorld;
}

describe('playtest session', () => {
  it('stays completely off without ?playtest=1', () => {
    const fetchImpl = okFetch();
    const timers = vi.getTimerCount();
    expect(startPlaytest(new URLSearchParams(''), { proxyUrl: 'ws://h:8090', tv: false, gamepad: false, fetchImpl })).toBeNull();
    expect(startPlaytest(new URLSearchParams('playtest=1'), { proxyUrl: null, tv: false, gamepad: false, fetchImpl })).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(timers);
  });

  it('posts the checklist and keeps /pt verdicts local', () => {
    const fetchImpl = okFetch();
    const pt = startPlaytest(new URLSearchParams('playtest=1'), { proxyUrl: 'ws://h:8090', tv: false, gamepad: false, fetchImpl })!;
    const manager = new ChatManager();
    const overlay: string[] = [];
    pt.enterGame({
      world: fakeWorld(),
      chat: { manager, showGameMessage: (_c, text) => overlay.push(text) },
      battleVisible: () => false,
      metricsParam: false,
      metricsOverlayVisible: false,
    });
    expect(manager.activeChannelId).toBe(ChannelId.Default);
    const lines = manager.getChannel(PLAYTEST_CHANNEL_ID)!.messages.map((m) => m.text);
    expect(lines.some((l) => l.startsWith('[tap] '))).toBe(true);
    expect(overlay[0]).toContain('.local/playtest/results.jsonl');

    // /pt stays local even from Default, and is never sent.
    expect(manager.handleLocalCommand('/pt tap ok')).toBe(true);
    expect(manager.getChannel(PLAYTEST_CHANNEL_ID)!.messages.at(-1)!.text).toBe('Saved: tap ok');

    // In the Playtest tab a check id works bare; other text is speech.
    manager.setActiveChannel(PLAYTEST_CHANNEL_ID);
    const playtestLines = (): string[] => manager.getChannel(PLAYTEST_CHANNEL_ID)!.messages.map((m) => m.text);
    expect(manager.handleLocalCommand('hi')).toBe(false);
    const noteCount = (): number => playtestLines().filter((l) => l.startsWith('Plain text typed here is spoken')).length;
    expect(noteCount()).toBe(1);
    expect(manager.handleLocalCommand('hi again')).toBe(false);
    expect(noteCount()).toBe(1);
    const verdictsBefore = batches(fetchImpl).flat().filter((e) => e.kind === 'verdict').length;
    expect(manager.handleLocalCommand('tap ok')).toBe(true);
    expect(playtestLines().at(-1)).toBe('Saved: tap ok');
    expect(batches(fetchImpl).flat().filter((e) => e.kind === 'verdict').length).toBeGreaterThan(verdictsBefore);
    const protocol = new GameProtocol();
    expect(parseCommand('hi', manager.activeChannelId, protocol)!.toUint8Array())
      .toEqual(protocol.chat.buildSay('hi').toUint8Array());

    // The chat views ask the manager first; a consumed line is never sent.
    expect(manager.handleLocalCommand('/pt tap bad took two steps')).toBe(true);
    expect(manager.getChannel(PLAYTEST_CHANNEL_ID)!.messages.at(-1)!.text).toBe('Saved: tap bad (took two steps)');
    const verdict = batches(fetchImpl).flat().filter((e) => e.kind === 'verdict').at(-1);
    expect(verdict).toMatchObject({ check: 'tap', data: { ok: false, note: 'took two steps' } });

    // Ordinary chat in Default still goes to the server.
    manager.setActiveChannel(ChannelId.Default);
    expect(manager.handleLocalCommand('hello')).toBe(false);
    expect(manager.handleLocalCommand('/pt')).toBe(true);

    pt.leaveGame();
    expect(manager.handleLocalCommand('/pt tap ok')).toBe(false);
    pt.recorder.destroy();
  });
});
