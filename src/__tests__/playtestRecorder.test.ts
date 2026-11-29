// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FLUSH_INTERVAL_MS, createPlaytestRecorder, playtestEndpoint, sanitizeData } from '../lib/playtest/recorder';
import { createTapTracker, percentile, summarizeBattle, summarizeFrames } from '../lib/playtest/instruments';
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
    steps = 1;
    tracker.sample(null, 'key', 800);
    expect(events).toEqual([]);
    tracker.sample(null, 'key', 1110);
    expect(events).toEqual([{ dir: 'e', source: 'key', holdMs: 100, sends: 1, steps: 1 }]);
    // A new press closes the previous one early.
    tracker.sample(2, 'pad', 1200);
    tracker.sent();
    tracker.sent();
    steps = 3;
    tracker.sample(3, 'pad', 1500);
    expect(events[1]).toEqual({ dir: 's', source: 'pad', holdMs: 0, sends: 2, steps: 2 });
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
    expect(manager.handleLocalCommand('hi')).toBe(false);
    expect(manager.handleLocalCommand('tap ok')).toBe(true);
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
