// @vitest-environment happy-dom
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { handleTVReport, sanitizeTVEvent } from '../../proxy/tvDiagnostics';
import { errorLabel, startTVLogs } from '../lib/tv/logs';

const ORIGIN = 'http://tv.local';
const MARKER = 'MARKER_7f3a';
const LEAKS = [MARKER, 'fake-file.js', 'at secretFunction'];
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tv-diag-'));
  vi.stubEnv('TV_REPORT_DIR', dir);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await rm(dir, { recursive: true, force: true });
});

async function post(body: unknown): Promise<number> {
  const req = Object.assign((async function* () { yield Buffer.from(JSON.stringify(body)); })(),
    { method: 'POST', url: '/tv/log', headers: { origin: ORIGIN } }) as unknown as IncomingMessage;
  let status = 0;
  const res = { setHeader() {}, writeHead(code: number) { status = code; return { end() {} }; } } as unknown as ServerResponse;
  await handleTVReport(req, res, [ORIGIN]);
  return status;
}

const stored = () => readFile(join(dir, 'device-events.jsonl'), 'utf8');

it('stores only known labels and finite numbers', async () => {
  const status = await post({
    kind: 'startup-error', errorName: 'TypeError', line: 42, column: 8, build: 'abcdef1 · 2026-11-29T10:00:00.000Z',
    message: MARKER, stack: 'at secretFunction (fake-file.js:1:1)', source: 'fake-file.js',
  });
  expect(status).toBe(204);
  const text = await stored();
  expect(JSON.parse(text).event).toEqual({ kind: 'startup-error', errorName: 'TypeError', line: 42, column: 8, build: 'abcdef1 · 2026-11-29T10:00:00.000Z' });
  for (const leak of LEAKS) expect(text).not.toContain(leak);
});

it('drops unknown labels and non-finite numbers, and rejects an unknown kind', async () => {
  expect(sanitizeTVEvent({ kind: 'boot', errorName: MARKER, line: '7', column: null, build: MARKER })).toEqual({ kind: 'boot' });
  expect(sanitizeTVEvent({ kind: MARKER })).toBeNull();
  expect(await post({ kind: MARKER })).toBe(400);
  expect(await post({ message: MARKER })).toBe(400);
  await expect(stored()).rejects.toThrow();
});

it('labels error names from a fixed allowlist', () => {
  expect(errorLabel('RangeError')).toBe('RangeError');
  expect(errorLabel(MARKER)).toBe('Other');
  expect(errorLabel(undefined)).toBe('Other');
});

it('forwards a renderer error as a label without its message or stack', () => {
  const fetchMock = vi.fn(() => Promise.resolve(new Response()));
  vi.stubGlobal('fetch', fetchMock);
  startTVLogs('ws://127.0.0.1:8090');
  window.dispatchEvent(new CustomEvent('tv-render-error', { detail: {
    name: 'TypeError', message: MARKER, stack: 'at secretFunction (fake-file.js:1:1)' } }));
  const bodies = fetchMock.mock.calls.map((c) => (c as unknown as [string, RequestInit])[1].body as string);
  expect(JSON.parse(bodies[bodies.length - 1])).toMatchObject({ kind: 'renderer-error', errorName: 'TypeError' });
  for (const body of bodies) for (const leak of LEAKS) expect(body).not.toContain(leak);
});

it('posts TV logs to the proxy host root when the proxy sits behind a path', () => {
  const fetchMock = vi.fn(() => Promise.resolve(new Response()));
  vi.stubGlobal('fetch', fetchMock);
  startTVLogs('wss://game.example/ws');
  expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe('https://game.example/tv/log');
});
