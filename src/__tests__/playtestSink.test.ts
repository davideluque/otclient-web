import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { handlePlaytest, parsePlaytestBatch, playtestFile, validatePlaytestEvent } from '../../proxy/playtest';
// @ts-expect-error -- plain ESM helper script without type declarations
import { filterSince, parseLines, summarize } from '../../scripts/playtest-report.mjs';

const ok = { session: 'ab12cd34', t: 5, check: 'tap', kind: 'tap', data: { holdMs: 90, source: 'key', steps: 1 } };

describe('playtest sink validation', () => {
  it('stores valid events with a received stamp', () => {
    expect(validatePlaytestEvent(ok, 9)).toEqual({ received: 9, ...ok });
    expect(validatePlaytestEvent({ ...ok, data: undefined }, 9)).toMatchObject({ data: {} });
  });

  it('rejects anything outside the fixed shape', () => {
    const bad = [
      null, [], 'x',
      { ...ok, session: 'has space' },
      { ...ok, t: 'now' },
      { ...ok, check: '../etc' },
      { ...ok, kind: 'x'.repeat(40) },
      { ...ok, data: { stack: 'Error: boom\n at http://host/a.js:1' } },
      { ...ok, data: { url: 'http://host/jamera.html' } },
      { ...ok, data: { nested: { a: 1 } } },
      { ...ok, data: { n: Infinity } },
      { ...ok, data: { note: 'free text outside a verdict' } },
      { ...ok, kind: 'verdict', data: { ok: false, note: 'y'.repeat(201) } },
      { ...ok, data: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, i])) },
    ];
    for (const e of bad) expect(validatePlaytestEvent(e, 1)).toBeNull();
  });

  it('keeps the player note on verdicts', () => {
    const v = { ...ok, kind: 'verdict', data: { ok: false, note: 'two steps: on grass\tsometimes' } };
    expect(validatePlaytestEvent(v, 1)?.data).toEqual({ ok: false, note: 'two steps: on grass sometimes' });
  });

  it('drops invalid events from a batch and refuses non-arrays', () => {
    expect(parsePlaytestBatch(JSON.stringify([ok, { nope: 1 }]), 1)).toHaveLength(1);
    expect(parsePlaytestBatch('{"a":1}', 1)).toBeNull();
    expect(parsePlaytestBatch('not json', 1)).toBeNull();
  });

  it('defaults to .local/playtest/results.jsonl under the proxy cwd', () => {
    expect(playtestFile({}, '/repo')).toBe('/repo/.local/playtest/results.jsonl');
    expect(playtestFile({ PLAYTEST_FILE: 'out/x.jsonl' }, '/repo')).toBe('/repo/out/x.jsonl');
  });
});

describe('POST /playtest', () => {
  let server: Server | null = null;
  let dir = '';
  afterEach(() => {
    server?.close();
    server = null;
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  async function start(allowed: string[], maxBytes?: number): Promise<{ url: string; file: string }> {
    dir = mkdtempSync(join(tmpdir(), 'playtest-'));
    const file = join(dir, 'nested', 'results.jsonl');
    server = createServer((req, res) => void handlePlaytest(req, res, allowed, file, maxBytes));
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    return { url: `http://127.0.0.1:${port}/playtest`, file };
  }

  it('appends valid lines (creating the folder) and enforces the origin allowlist', async () => {
    const { url, file } = await start(['http://game']);
    const post = (origin: string | null, body: string) => fetch(url, {
      method: 'POST', body, headers: { 'content-type': 'text/plain', ...(origin ? { origin } : {}) },
    });
    expect((await post('http://evil', JSON.stringify([ok]))).status).toBe(403);
    expect((await post(null, JSON.stringify([ok]))).status).toBe(403);
    const res = await post('http://game', JSON.stringify([ok, { bad: true }]));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('http://game');
    expect((await post('http://game', 'oops')).status).toBe(400);
    expect((await post('http://game', JSON.stringify(['x'.repeat(70 * 1024)]))).status).toBe(413);
    const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(lines).toHaveLength(1);
    expect(Object.keys(lines[0])).toEqual(['received', 'session', 't', 'check', 'kind', 'data']);
  });

  it('refuses to grow the file past the size cap with 507', async () => {
    const { url, file } = await start([], 50);
    const post = () => fetch(url, { method: 'POST', body: JSON.stringify([ok]), headers: { 'content-type': 'text/plain' } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await post()).status).toBe(204); // missing file counts as empty
    const size = readFileSync(file).length;
    expect(size).toBeGreaterThan(50);
    expect((await post()).status).toBe(507);
    expect((await post()).status).toBe(507);
    expect(readFileSync(file).length).toBe(size);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('playtest report', () => {
  const fixture = [
    { received: 1000, session: 'old1', t: 1, check: 'session', kind: 'start', data: { tv: false } },
    { received: 1100, session: 'old1', t: 2, check: 'tap', kind: 'verdict', data: { ok: true } },
    { received: 1200, session: 'old1', t: 2, check: 'items', kind: 'verdict', data: { ok: false, note: 'bag opened a new window' } },
    { received: 600_000, session: 'new2', t: 3, check: 'session', kind: 'start', data: { tv: true, gamepad: true, w: 1280, h: 720 } },
    { received: 600_001, session: 'new2', t: 3, check: 'metrics', kind: 'boot', data: { tv: true, metricsParam: false, overlayVisible: false } },
    ...[1, 1, 2, 0].map((steps, i) => ({ received: 600_010 + i, session: 'new2', t: 4, check: 'tap', kind: 'tap',
      data: { dir: 'e', source: 'pad', holdMs: 100, sends: steps || 1, steps } })),
    { received: 600_020, session: 'new2', t: 5, check: 'tap', kind: 'tap', data: { dir: 'e', source: 'pad', holdMs: 2400, sends: 5, steps: 5 } },
    { received: 600_030, session: 'new2', t: 6, check: 'turn', kind: 'turn', data: { match: 10, replaced: 2, flush: 1 } },
    { received: 600_031, session: 'new2', t: 6, check: 'turn', kind: 'turn', data: { match: 4, replaced: 0, glide: 3, flush: 0, expire: 1 } },
    { received: 600_032, session: 'new2', t: 6, check: 'tap', kind: 'tap',
      data: { dir: 'n', source: 'pad', holdMs: 60, sends: 0, steps: 0, gate: 'queued' } },
    { received: 600_040, session: 'new2', t: 7, check: 'idle', kind: 'idle',
      data: { fps: 58, frameP50: 16.7, frameP90: 18, frameMax: 40, animated: 6, animating: true } },
    { received: 600_050, session: 'new2', t: 8, check: 'battle', kind: 'battle',
      data: { entries: 3, maxDx: 8, maxDy: 5, maxDist: 8, offFloor: 0, outOfRange: 0, visible: true } },
    { received: 600_060, session: 'new2', t: 9, check: 'blood', kind: 'fluid', data: { itemId: 2886, subtype: 5, pattern: 5 } },
    { received: 600_070, session: 'new2', t: 10, check: 'night', kind: 'light', data: { level: 40, color: 215, mode: 'follow', brightness: 50, ambient: 0x203050 } },
    { received: 600_080, session: 'new2', t: 11, check: 'blood', kind: 'verdict', data: { ok: false, note: 'water looked red' } },
    { received: 600_090, session: 'new2', t: 12, check: 'hud', kind: 'verdict', data: { ok: true, note: '2' } },
  ];
  const text = fixture.map((e) => JSON.stringify(e)).join('\n') + '\nnot json\n';

  it('summarizes each check, newest session first', () => {
    const out: string = summarize(parseLines(text));
    expect(out.indexOf('Session new2')).toBeLessThan(out.indexOf('Session old1'));
    expect(out).toContain('5 taps (held ≤ 300 ms, via pad): 2 one-step, 1 two-or-more-step, 2 no-step');
    expect(out).toContain('taps that sent nothing: 1 (held back by: queued 1); presses with a send the server never walked: 1');
    expect(out).toContain('1 longer holds');
    expect(out).toContain('14 matched, 2 replaced-queued-step glides, 3 one-tile-off glides (were snaps), 1 flushes (snap), 1 predicted steps never walked');
    expect(out).toContain('fps median 58');
    expect(out).toContain('max distance 8 (x 8, y 5); off-floor entries 0, beyond 9x/7y 0');
    expect(out).toMatch(/2886\s+5\s+5/);
    expect(out).toContain('ambient #203050');
    expect(out).toContain('verdict: BAD — "water looked red"');
    expect(out).toContain('readout visible false');
    // TV-only checks stay out of a desktop session's block.
    const old = out.slice(out.indexOf('Session old1'));
    expect(old).not.toContain('[metrics]');
    expect(old).not.toContain('[hud]');
    expect(old).toMatch(/\[items\][^\n]*\n {4}verdict: BAD — "bag opened a new window"/);
    expect(out).toMatch(/\[hud\][^\n]*\n {4}verdict: OK — "2"/);
    expect(out).toMatch(/\[padaction\][^\n]*\n {4}verdict: \(none yet\)/);
    expect(old).toContain('verdict: OK');
  });

  it('filters by minutes or by session', () => {
    const events = parseLines(text);
    expect(filterSince(events, 'new2').every((e: { session: string }) => e.session === 'new2')).toBe(true);
    expect(filterSince(events, '1', 600_100)).toHaveLength(fixture.length - 3);
    expect(filterSince(events, 'missing')).toEqual([]);
  });
});
